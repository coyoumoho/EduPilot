#!/usr/bin/env node
/**
 * EduPilot — Reference Remote Auth / Entitlement Server (Upgrade 0007)
 * =====================================================================
 *
 * This is the SERVER side of the desktop app's online-first authentication.
 * Deploy it on your backend (e.g. Hostinger — Node hosting, or behind
 * nginx/Apache as a reverse proxy; a MySQL/Prisma mapping is documented in
 * the upgrade report). The desktop EduPilot.exe talks to it through exactly
 * two endpoints, configured on the desktop side via the file
 *   <data>/remote-url.txt   (or the EDUPILOT_REMOTE_URL environment
 *                            variable, e.g. https://api.your-domain.tld)
 *
 * Endpoints (the exact contract EduPilot.exe expects):
 *
 *   POST /api/entitlement/verify   { username, password, deviceId }
 *     → { ok:true, data:{ user:{ username, email, password_hash, role,
 *                                 full_name, must_change_password,
 *                                 school_id },
 *                         token:"EDU1.<b64url(payload)>.<b64url(sig)>",
 *                         publicKeyPem:"<SPKI PEM>" } }
 *     or { ok:false, code:"invalid_credentials" | "account_revoked" | ... }
 *
 *   POST /api/entitlement/check    { token }
 *     → { ok:true, data:{ valid:true, token?:<rotated>, status:"active" } }
 *     or { ok:true, data:{ valid:false, status:"revoked"|"suspended"|... } }
 *
 *   GET  /api/entitlement/pubkey  → { ok:true, data:{ publicKeyPem } }
 *
 * Super Admin management API (guard with ADMIN_TOKEN below):
 *   POST /admin/users              { username, password, role, full_name,
 *                                    email, school_id }   → provision
 *   POST /admin/users/:username/status { status }         → active|revoked|
 *                                                            suspended|inactive
 *   GET  /admin/users              → roster with statuses
 *   GET  /                         → minimal HTML console for the above
 *
 * Storage: users.json + ed25519 keypair (keys/ed25519.pem) in the server
 * directory. Passwords are bcrypt hashes (bcryptjs; `npm i bcryptjs`).
 *
 * Security model: only users PROVISIONED here (by the Super Admin) and
 * with status "active" ever receive a signed entitlement. Revoking a user
 * here cuts their desktop access at the next connectivity check
 * (app launch / browser reconnect / 5-minute interval / sync).
 */
"use strict";

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const PORT = parseInt(process.env.PORT || "3100", 10);
const HOST = process.env.HOST || "127.0.0.1";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);
const STORE = process.env.STORE_DIR || path.join(HERE, "remote-store");
fs.mkdirSync(STORE, { recursive: true });
const USERS_FILE = path.join(STORE, "users.json");
const KEY_FILE = path.join(STORE, "keys", "ed25519.pem");
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "change-me-admin-token";

let bcryptFn = null;
try {
  // resolves when the app's node_modules is reachable (sandbox tests) or
  // bcryptjs was installed next to this file (npm i bcryptjs)
  const candidates = [
    path.join(HERE, "node_modules", "bcryptjs"),
    "/home/z/my-project/edupilot/node_modules/bcryptjs",
    "/tmp/e2e/app/node_modules/bcryptjs",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) { bcryptFn = nodeRequire(c); break; }
  }
} catch { /* optional */ }
if (!bcryptFn) {
  console.error("[remote] FATAL: bcryptjs not found. Run `npm i bcryptjs` next to this " +
    "file (or place the app's node_modules within reach).");
  process.exit(1);
}

// ------------------------------------------------------------------ keys
function loadOrCreateKeys() {
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  let priv;
  const envKey = process.env.EDUPILOT_SIGNING_KEY;
  if (envKey && envKey.includes("PRIVATE KEY")) {
    priv = envKey.replace(/\\n/g, "\n").trim();
  } else if (fs.existsSync(KEY_FILE)) {
    priv = fs.readFileSync(KEY_FILE, "utf8");
  } else {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    priv = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    fs.writeFileSync(KEY_FILE, priv, { mode: 0o600 });
  }
  const privKey = crypto.createPrivateKey(priv);
  const pubPem = crypto.createPublicKey(privKey).export({ type: "spki", format: "pem" }).toString();
  return { privKey, pubPem };
}
const { privKey, pubPem } = loadOrCreateKeys();

// ------------------------------------------------------------------ store
function loadUsers() {
  try { return JSON.parse(fs.readFileSync(USERS_FILE, "utf8")); } catch { return {}; }
}
function saveUsers(u) { fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2)); }

function hashPassword(plain) {
  return { password_hash: bcryptFn.hashSync(plain, 10) };
}

function provisionUser({ username, password, role, full_name, email, school_id }) {
  const users = loadUsers();
  if (!username || !password || !role) return { error: "bad_request" };
  if (users[username]) return { error: "user_exists" };
  const uid = users.__seq ? users.__seq + 1 : 1;
  users.__seq = uid;
  users[username] = {
    id: uid, username, role, full_name: full_name || username,
    email: email || (username + "@edupilot.remote"), school_id: school_id ?? 1,
    must_change_password: 0,
    ...hashPassword(password),
    status: "active",
    created_at: new Date().toISOString(),
  };
  saveUsers(users);
  return { ok: true, user: publicUser(users[username]) };
}

function publicUser(u) {
  const { plain_stash, ...rest } = u;
  return rest;
}

function setStatus(username, status) {
  const users = loadUsers();
  if (!users[username]) return { error: "not_found" };
  users[username].status = status;
  saveUsers(users);
  return { ok: true, user: publicUser(users[username]) };
}

// ---------------------------------------------------------------- tokens
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.sign(null, Buffer.from(body, "utf8"), privKey);
  return "EDU1." + body + "." + sig.toString("base64url");
}

function verifyToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== "EDU1") return null;
    const ok = crypto.verify(null, Buffer.from(parts[1], "utf8"),
      crypto.createPublicKey(privKey), Buffer.from(parts[2], "base64url"));
    if (!ok) return null;
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { return null; }
}

function issueFor(u, deviceId) {
  const now = new Date().toISOString();
  return signToken({
    v: 1,
    userId: u.id, username: u.username, role: u.role,
    permProfile: null, schoolId: u.school_id,
    status: u.status, deviceId: deviceId || "",
    issuedAt: now, lastVerifiedAt: now,
  });
}

// ------------------------------------------------------------------ http
function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); } });
  });
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = (req.url || "/").split("?")[0];

  // ---------------- desktop-app endpoints ----------------
  if (req.method === "POST" && url === "/api/entitlement/verify") {
    const { username, password, deviceId } = await readBody(req);
    const users = loadUsers();
    const u = users[username];
    if (!u || !bcryptFn.compareSync(password || "", u.password_hash || "")) {
      return json(res, 200, { ok: false, code: "invalid_credentials" });
    }
    if (u.status !== "active") {
      return json(res, 200, { ok: false, code: u.status === "revoked" ? "account_revoked" : "account_suspended" });
    }
    const token = issueFor(u, deviceId);
    return json(res, 200, {
      ok: true,
      data: {
        user: {
          username: u.username, email: u.email, password_hash: u.password_hash || "",
          role: u.role, full_name: u.full_name, must_change_password: u.must_change_password,
          school_id: u.school_id,
        },
        token,
        publicKeyPem: pubPem,
      },
    });
  }

  if (req.method === "POST" && url === "/api/entitlement/check") {
    const { token } = await readBody(req);
    const payload = verifyToken(token || "");
    if (!payload || typeof payload.userId !== "number") {
      return json(res, 200, { ok: true, data: { valid: false, status: "entitlement_invalid" } });
    }
    const users = loadUsers();
    const u = Object.values(users).find((x) => x && x.id === payload.userId);
    if (!u) return json(res, 200, { ok: true, data: { valid: false, status: "revoked" } });
    if (u.status !== "active") {
      return json(res, 200, { ok: true, data: { valid: false, status: u.status } });
    }
    return json(res, 200, { ok: true, data: { valid: true, token, status: "active" } });
  }

  if (req.method === "GET" && url === "/api/entitlement/pubkey") {
    return json(res, 200, { ok: true, data: { publicKeyPem: pubPem } });
  }

  // ---------------- Super Admin management API ----------------
  const auth = req.headers["x-admin-token"] || "";
  const isAdmin = auth === ADMIN_TOKEN;

  if (url === "/" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(adminPage());
  }

  if (!isAdmin) return json(res, 401, { ok: false, code: "unauthorized" });

  if (req.method === "GET" && url === "/admin/users") {
    const users = loadUsers();
    return json(res, 200, { ok: true, data: { users: Object.values(users).filter((u) => u && u.username).map(publicUser) } });
  }

  if (req.method === "POST" && url === "/admin/users") {
    const body = await readBody(req);
    const r = provisionUser(body);
    if (r.error) return json(res, 400, { ok: false, code: r.error });
    return json(res, 200, r);
  }

  const mStatus = /^\/admin\/users\/([^/]+)\/status$/.exec(url);
  if (req.method === "POST" && mStatus) {
    const body = await readBody(req);
    const r = setStatus(decodeURIComponent(mStatus[1]), body.status || "revoked");
    if (r.error) return json(res, 404, { ok: false, code: r.error });
    return json(res, 200, r);
  }

  json(res, 404, { ok: false, code: "not_found" });
});

function adminPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>EduPilot Remote Auth — Admin</title>
<style>body{font-family:system-ui,sans-serif;background:#0b1220;color:#e2e8f0;max-width:720px;margin:40px auto;padding:0 16px}
h1{font-size:20px}code{background:#0c1526;padding:2px 6px;border-radius:4px}
input,select,button{padding:8px;margin:2px;border-radius:6px;border:1px solid #24344f;background:#111b2e;color:#e2e8f0}
button{cursor:pointer;background:#10b981;color:#04231a;font-weight:700;border-color:#0d9668}
pre{background:#0c1526;padding:12px;border-radius:8px;overflow:auto}</style></head><body>
<h1>EduPilot Remote Auth — Super Admin console (reference)</h1>
<p>Provision desktop-app users and toggle their status. Set header <code>x-admin-token</code> for API calls.</p>
<h3>Provision user</h3>
<form id="f"><input id="u" placeholder="username" required><input id="p" placeholder="password" required>
<select id="r"><option>admin</option><option>teacher</option><option>parent</option></select>
<input id="n" placeholder="full name"><input id="e" placeholder="email"><input id="s" type="number" value="1" title="school id">
<button type="submit">Create</button></form>
<h3>Users</h3><pre id="out">loading…</pre>
<script>
const T=${JSON.stringify(ADMIN_TOKEN)};
async function refresh(){const r=await fetch('/admin/users',{headers:{'x-admin-token':T}});const j=await r.json();
document.getElementById('out').textContent=JSON.stringify(j.data.users.map(u=>({username:u.username,role:u.role,status:u.status})),null,2);}
document.getElementById('f').onsubmit=async(e)=>{e.preventDefault();
const b={username:u.value,password:p.value,role:r.value,full_name:n.value||u.value,email:e2.value||undefined,school_id:Number(s.value)};
await fetch('/admin/users',{method:'POST',headers:{'content-type':'application/json','x-admin-token':T},body:JSON.stringify(b)});refresh();};
let e2=document.getElementById('e');
refresh();setInterval(refresh,5000);
</script></body></html>`;
}

server.listen(PORT, HOST, () => {
  console.log("[remote] EduPilot reference remote-auth server on http://" + HOST + ":" + PORT);
  console.log("[remote] admin console at /  (x-admin-token header; ADMIN_TOKEN env)");
});
