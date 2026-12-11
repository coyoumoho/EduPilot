/**
 * EduPilot — Online-first authentication entitlement layer (upgrade 0006).
 *
 * Role of this module inside the EXISTING architecture (nothing else changes):
 *
 *   LOGIN GATE    — `authorizeLogin()` is called by the existing login route
 *                   right after the existing password/status/subscription
 *                   checks. On the FIRST login of a device it demands an
 *                   online verification against the remote backend (when one
 *                   is configured — the Hostinger deployment); on later
 *                   launches it validates the locally cached, encrypted,
 *                   signed entitlement and lets the user continue offline.
 *
 *   TOKEN FORMAT  — `EDU1.<b64url payload JSON>.<b64url Ed25519 signature>`.
 *                   The payload carries userId, username, role/permissions
 *                   profile, schoolId, status, deviceId, issuedAt and
 *                   lastVerifiedAt. The signature is produced by the issuing
 *                   backend (its private key never leaves the backend); the
 *                   desktop verifies with the backend's pinned public key.
 *
 *   OFFLINE CACHE — never plain text: the token is stored in the
 *                   `entitlements` table as AES-256-GCM ciphertext whose key
 *                   is scrypt-derived from a machine fingerprint, so copying
 *                   the data directory to another machine does not decrypt.
 *
 *   KILL-SWITCH   — `applyRevocation()` (triggered by the Super Admin
 *                   revoking the user on the backend, detected by the
 *                   recheck) sets the local user status to `revoked`,
 *                   deletes the cached entitlement and kills every live
 *                   session of that user. `auth()` refuses `revoked`
 *                   accounts from that moment on.
 *
 * Standalone deployments (no remote backend configured) act as their own
 * backend: the local server signs the entitlement with its own Ed25519 key
 * (generated once, kept in `<data>/keys/entitlement.pem`), which keeps every
 * existing offline workflow intact.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import os from "os";
import { get, run, tx } from "./db";
import { DATA_DIR } from "./db";
import { auditLog } from "./auth";

// ------------------------------------------------------------------ remote url

const KEYS_DIR = path.join(DATA_DIR, "keys");
const REMOTE_URL_FILE = path.join(DATA_DIR, "remote-url.txt");
const SIGNING_KEY_FILE = path.join(KEYS_DIR, "entitlement.pem");
const REMOTE_PUB_FILE = path.join(KEYS_DIR, "remote-public.pem");

/** Configured remote backend base URL (Hostinger deployment), or null.
 *  Sources: EDUPILOT_REMOTE_URL env, else <data>/remote-url.txt (one line).
 *  When null the app is standalone: the local server IS the backend. */
export function getRemoteUrl(): string | null {
  let url = process.env.EDUPILOT_REMOTE_URL?.trim();
  if (!url) {
    try {
      url = fs.readFileSync(REMOTE_URL_FILE, "utf8").split(/\r?\n/)[0]?.trim();
    } catch {
      /* not configured */
    }
  }
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) return null; // only absolute http(s) backends
  return url.replace(/\/+$/, "");
}

/** Strict provisioning mode is active exactly when a remote backend exists. */
export function isStrict(): boolean {
  return getRemoteUrl() !== null;
}

// ------------------------------------------------------------------ key material

let cachedPrivate: string | null = null;

/** This deployment's Ed25519 private key (PEM). Precedence:
 *  EDUPILOT_SIGNING_KEY env (server deployments) → <data>/keys/entitlement.pem
 *  → generated once on first use. Only the backend signs with it; clients and
 *  the desktop exe only need the public key. */
function privateKeyPem(): string {
  if (cachedPrivate) return cachedPrivate;
  const env = process.env.EDUPILOT_SIGNING_KEY?.replace(/\\n/g, "\n").trim();
  if (env && env.includes("PRIVATE KEY")) {
    cachedPrivate = env;
    return env;
  }
  try {
    const pem = fs.readFileSync(SIGNING_KEY_FILE, "utf8");
    if (pem.includes("PRIVATE KEY")) {
      cachedPrivate = pem;
      return pem;
    }
  } catch {
    /* generate below */
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  fs.writeFileSync(SIGNING_KEY_FILE, pem, { mode: 0o600 });
  void publicKey; // exported through publicKeyPem() below
  cachedPrivate = pem;
  return pem;
}

/** This deployment's Ed25519 public key (PEM) — served by /api/entitlement/pubkey. */
export function publicKeyPem(): string {
  return crypto.createPublicKey(privateKeyPem()).export({ type: "spki", format: "pem" }).toString();
}

/** The remote backend's pinned public key (PEM), or null before first contact. */
function pinnedRemoteKey(): string | null {
  try {
    return fs.readFileSync(REMOTE_PUB_FILE, "utf8");
  } catch {
    return null;
  }
}

function pinRemoteKey(pem: string): void {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  fs.writeFileSync(REMOTE_PUB_FILE, pem, { mode: 0o600 });
}

// ------------------------------------------------------------------ token model

export interface EntitlementPayload {
  v: 1;
  userId: number;
  username: string;
  role: string;
  permProfile: string | null;
  schoolId: number;
  status: string;
  deviceId: string;
  issuedAt: string;
  lastVerifiedAt: string;
}

function b64url(s: string): string {
  return Buffer.from(s, "utf8").toString("base64url");
}
function unb64url(s: string): string {
  return Buffer.from(s, "base64url").toString("utf8");
}

/** Sign an entitlement with THIS deployment's private key (backend side). */
export function signEntitlement(payload: EntitlementPayload): string {
  const priv = crypto.createPrivateKey(privateKeyPem());
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(body, "utf8"), priv);
  return `EDU1.${body}.${sig.toString("base64url")}`;
}

/** Verify a token against a public key; returns the payload or null. */
export function verifyToken(token: string, publicPem: string): EntitlementPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== "EDU1") return null;
    const ok = crypto.verify(null, Buffer.from(parts[1], "utf8"), crypto.createPublicKey(publicPem), Buffer.from(parts[2], "base64url"));
    if (!ok) return null;
    const payload = JSON.parse(unb64url(parts[1])) as EntitlementPayload;
    if (payload?.v !== 1 || typeof payload.userId !== "number") return null;
    return payload;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ encrypted cache

/** Machine-bound key for the local entitlement cache: the token is stored as
 *  ciphertext that only decrypts on the machine that saved it. */
function cacheKey(): Buffer {
  const fingerprint = JSON.stringify({
    h: os.hostname(),
    p: process.platform,
    u: os.userInfo().username || "",
    d: DATA_DIR,
  });
  return crypto.scryptSync(fingerprint, "edupilot-entitlement-cache-v1", 32);
}

function encryptToken(token: string): { nonce: string; blob: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", cacheKey(), iv);
  const blob = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { nonce: iv.toString("hex"), blob: blob.toString("base64") };
}

function decryptToken(nonce: string, blob: string): string | null {
  try {
    const raw = Buffer.from(blob, "base64");
    const tag = raw.subarray(raw.length - 16);
    const body = raw.subarray(0, raw.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", cacheKey(), Buffer.from(nonce, "hex"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null; // wrong machine / corrupted cache → treated as "no cache"
  }
}

export interface CachedEntitlement {
  token: string;
  payload: EntitlementPayload;
}

/** Load + verify the locally cached entitlement of a user on a device.
 *  Verification uses the pinned remote key in strict mode, this deployment's
 *  key in standalone mode. Signature failures clear the row. */
export function loadEntitlement(userId: number, deviceId: string): CachedEntitlement | null {
  const row = get<{ nonce: string; blob: string }>(
    "SELECT nonce, blob FROM entitlements WHERE user_id = ? AND device_id = ?",
    [userId, deviceId ?? ""]
  );
  if (!row) return null;
  const token = decryptToken(row.nonce, row.blob);
  if (!token) {
    clearEntitlement(userId, deviceId);
    return null;
  }
  const pub = isStrict() ? pinnedRemoteKey() : publicKeyPem();
  if (!pub) return null;
  const payload = verifyToken(token, pub);
  if (!payload || payload.status !== "active") {
    clearEntitlement(userId, deviceId);
    return null;
  }
  return { token, payload };
}

/** Persist (upsert) the signed token, encrypted, for a user+device.
 *  The token is only cached after its signature verifies against the
 *  expected issuer key (pinned remote key in strict mode, this deployment's
 *  key in standalone mode).
 *  `localUserId`: the LOCAL users.id the row is keyed by. In strict mode the
 *  token payload carries the BACKEND's user id — storing that as the row key
 *  would decouple the cache from the local account (and could collide with an
 *  unrelated local user). Every caller passes the local id; the payload id is
 *  the fallback (standalone self-issued tokens already use the local id). */
export function saveEntitlement(token: string, localUserId?: number): void {
  const issuerPub = isStrict() ? pinnedRemoteKey() : publicKeyPem();
  if (!issuerPub) throw new Error("no issuer key to verify the token");
  const payload = verifyToken(token, issuerPub);
  if (!payload) throw new Error("refusing to cache an unverified token");
  const { nonce, blob } = encryptToken(token);
  run(
    `INSERT INTO entitlements (user_id, device_id, nonce, blob, issued_at, last_verified_at, updated_at)
     VALUES (?,?,?,?,?,?,datetime('now'))
     ON CONFLICT (user_id, device_id) DO UPDATE SET
       nonce = excluded.nonce, blob = excluded.blob,
       issued_at = excluded.issued_at, last_verified_at = excluded.last_verified_at,
       updated_at = datetime('now')`,
    [localUserId ?? payload.userId, payload.deviceId ?? "", nonce, blob, payload.issuedAt, payload.lastVerifiedAt]
  );
}

/** Refresh last_verified_at after a successful online re-check. */
function touchVerified(userId: number, deviceId: string): void {
  run("UPDATE entitlements SET last_verified_at = ?, updated_at = datetime('now') WHERE user_id = ? AND device_id = ?", [
    new Date().toISOString(),
    userId,
    deviceId ?? "",
  ]);
}

/** Remove the cached entitlement (one device, or every device). */
export function clearEntitlement(userId: number, deviceId?: string): void {
  if (deviceId === undefined) run("DELETE FROM entitlements WHERE user_id = ?", [userId]);
  else run("DELETE FROM entitlements WHERE user_id = ? AND device_id = ?", [userId, deviceId]);
}

// ------------------------------------------------------------------ kill-switch

/** Super Admin revoked the account: kill it locally — status `revoked`,
 * cached entitlement wiped, every live session of that user deleted. */
export function applyRevocation(userId: number): void {
  const u = get<{ school_id: number }>("SELECT school_id FROM users WHERE id = ?", [userId]);
  auditLog(null, "entitlement_revoked", "user", userId, { revoked: true }, undefined, u?.school_id);
  tx(() => {
    run("DELETE FROM sessions WHERE user_id = ?", [userId]);
    run("DELETE FROM entitlements WHERE user_id = ?", [userId]);
    run("UPDATE users SET status = 'revoked', active = 0, must_change_password = 0, updated_at = datetime('now') WHERE id = ?", [userId]);
  });
}

/** Re-allow after the Super Admin reactivates the user (status back to active). */
export function clearRevocation(userId: number): void {
  run("UPDATE users SET status = 'active', active = 1, updated_at = datetime('now') WHERE id = ? AND status = 'revoked'", [userId]);
}

// ------------------------------------------------------------------ remote calls

export interface RemoteUserSnapshot {
  id: number;
  username: string;
  role: string;
  full_name: string;
  email: string | null;
  school_id: number;
  password_hash: string;
  status: string;
  must_change_password: number;
  is_demo: number;
}

interface RemoteVerifyResponse {
  ok: boolean;
  code?: string;
  data?: { token?: string; publicKeyPem?: string; user?: RemoteUserSnapshot };
}

interface RemoteCheckResponse {
  ok: boolean;
  code?: string;
  data?: { valid?: boolean; status?: string; token?: string };
}

/** Ask the remote backend to authenticate the credentials and issue the
 *  signed entitlement. Timeout: the caller shows `internet_required`. */
async function remoteVerify(username: string, password: string, deviceId: string): Promise<RemoteVerifyResponse | null> {
  const remote = getRemoteUrl();
  if (!remote) return null;
  try {
    const res = await fetch(`${remote}/api/entitlement/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, deviceId }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    return (await res.json()) as RemoteVerifyResponse;
  } catch {
    return null; // unreachable → offline
  }
}

/** Re-check a cached token against the remote backend (revocation probe). */
async function remoteCheck(token: string): Promise<RemoteCheckResponse | null> {
  const remote = getRemoteUrl();
  if (!remote) return null;
  try {
    const res = await fetch(`${remote}/api/entitlement/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    return (await res.json()) as RemoteCheckResponse;
  } catch {
    return null; // unreachable → offline continuity
  }
}

// ------------------------------------------------------------------ login gate

export interface LoginUserContext {
  id: number;
  username: string;
  role: string;
  school_id: number;
  is_demo: number;
}

export interface LoginGate {
  ok: boolean;
  code?: string;
}

/**
 * The 0006 login gate — invoked by the existing login route after its own
 * password / status / subscription checks have passed.
 *
 *   cached entitlement, standalone  → pass (offline continuity).
 *   cached entitlement, strict     → revocation probe (best effort): revoked
 *                                    kills the account; unreachable passes.
 *   no entitlement (first login)   → standalone: self-issue; strict: online
 *                                    verification required, `internet_required`
 *                                    when the backend cannot be reached.
 *   demo account (any mode)      → `demo_disabled` (never provisioned).
 */
export async function authorizeLogin(user: LoginUserContext, password: string, deviceId: string): Promise<LoginGate> {
  const strict = isStrict();

  // Upgrade 0007 — demo accounts can never authenticate, in any mode.
  if (user.is_demo) return { ok: false, code: "demo_disabled" };

  const cached = loadEntitlement(user.id, deviceId);
  if (cached) {
    if (!strict) return { ok: true };
    const probe = await remoteCheck(cached.token);
    if (probe === null) return { ok: true }; // offline continuity
    if (probe.ok && probe.data?.valid && probe.data.token) {
      try {
        saveEntitlement(probe.data.token, user.id); // refreshed lastVerifiedAt
      } catch {
        touchVerified(user.id, deviceId);
      }
      return { ok: true };
    }
    if (probe.ok && probe.data?.valid) {
      touchVerified(user.id, deviceId);
      return { ok: true };
    }
    // revoked / suspended / disabled on the backend
    applyRevocation(user.id);
    return { ok: false, code: "account_revoked" };
  }

  // ---- first login on this device
  if (!strict) {
    const token = signEntitlement({
      v: 1,
      userId: user.id,
      username: user.username,
      role: user.role,
      permProfile: getPermProfile(user.id),
      schoolId: user.school_id,
      status: "active",
      deviceId: deviceId ?? "",
      issuedAt: new Date().toISOString(),
      lastVerifiedAt: new Date().toISOString(),
    });
    saveEntitlement(token, user.id);
    return { ok: true };
  }

  const verdict = await remoteVerify(user.username, password, deviceId);
  if (verdict === null) return { ok: false, code: "internet_required" };
  if (!verdict.ok) return { ok: false, code: verdict.code ?? "invalid_credentials" };

  const token = verdict.data?.token;
  if (!token) return { ok: false, code: "entitlement_invalid" };

  // Trust-on-first-use: pin (or refresh) the backend's public key, delivered
  // over the same HTTPS response, then verify + cache the token it signed.
  if (verdict.data?.publicKeyPem) pinRemoteKey(verdict.data.publicKeyPem);
  const pinned = pinnedRemoteKey();
  if (!pinned || !verifyToken(token, pinned)) return { ok: false, code: "entitlement_invalid" };

  // Keep the local row in sync with the backend (self-healing: the hash the
  // backend verified wins over a possibly stale local hash).
  const snap = verdict.data?.user;
  if (snap && snap.id === user.id) {
    run(
      "UPDATE users SET password_hash = ?, status = 'active', active = 1, must_change_password = ?, updated_at = datetime('now') WHERE id = ?",
      [snap.password_hash, snap.must_change_password ? 1 : 0, user.id]
    );
  }
  try {
    saveEntitlement(token, user.id);
  } catch {
    return { ok: false, code: "entitlement_invalid" };
  }
  return { ok: true };
}

/** Remote-first login for accounts the local database does not know yet:
 *  the backend verdict provisions the local row from the remote snapshot. */
export async function provisionFromRemote(
  username: string,
  password: string,
  deviceId: string
): Promise<{ ok: boolean; code?: string; userId?: number }> {
  const strict = isStrict();
  if (!strict) return { ok: false };
  const verdict = await remoteVerify(username, password, deviceId);
  if (verdict === null) return { ok: false, code: "internet_required" };
  if (!verdict.ok || !verdict.data?.user || !verdict.data.token) {
    return { ok: false, code: verdict.code ?? "invalid_credentials" };
  }
  const snap = verdict.data.user;
  if (verdict.data.publicKeyPem) pinRemoteKey(verdict.data.publicKeyPem);
  const pinned = pinnedRemoteKey();
  if (!pinned || !verifyToken(verdict.data.token, pinned)) return { ok: false, code: "entitlement_invalid" };
  const existing = get<{ id: number }>("SELECT id FROM users WHERE username = ? OR lower(email) = lower(?) LIMIT 1", [snap.username, snap.email ?? snap.username]);
  if (existing) {
    run(
      "UPDATE users SET password_hash = ?, role = ?, full_name = COALESCE(?, full_name), email = ?, school_id = ?, status = 'active', active = 1, must_change_password = ?, updated_at = datetime('now') WHERE id = ?",
      [snap.password_hash, snap.role, snap.full_name, snap.email, snap.school_id, snap.must_change_password ? 1 : 0, existing.id]
    );
    saveEntitlement(verdict.data.token, existing.id);
    return { ok: true, userId: existing.id };
  }
  const res = run(
    `INSERT INTO users (username, password_hash, role, full_name, email, phone, active, must_change_password, school_id, status, is_demo)
     VALUES (?,?,?,?,?,NULL,1,?,?,'active',0)`,
    [snap.username, snap.password_hash, snap.role, snap.full_name, snap.email, snap.must_change_password ? 1 : 0, snap.school_id]
  );
  saveEntitlement(verdict.data.token, Number(res.lastInsertRowid));
  return { ok: true, userId: Number(res.lastInsertRowid) };
}

/** Periodic revocation re-check for a signed-in user (client provider pings
 *  /api/entitlement/recheck, which calls this). Best effort: offline → no-op. */
export async function recheckCurrentUser(userId: number, username: string, deviceId: string): Promise<{ ok: boolean; code?: string; status?: string }> {
  const strict = isStrict();
  const cached = loadEntitlement(userId, deviceId);
  if (!cached) return { ok: true, status: "no_entitlement" };
  if (!strict) return { ok: true, status: "active" };
  const probe = await remoteCheck(cached.token);
  if (probe === null) return { ok: true, status: "offline" };
  if (probe.ok && probe.data?.valid) {
    if (probe.data.token) {
      try {
        saveEntitlement(probe.data.token, userId);
      } catch {
        touchVerified(userId, deviceId);
      }
    } else touchVerified(userId, deviceId);
    return { ok: true, status: "active" };
  }
  const status = probe.data?.status;
  if (status === "revoked" || status === "inactive" || status === "suspended" || !probe.ok) {
    applyRevocation(userId);
    return { ok: false, code: "account_revoked", status };
  }
  return { ok: true, status };
}

function getPermProfile(userId: number): string | null {
  return get<{ perm_profile: string | null }>("SELECT perm_profile FROM users WHERE id = ?", [userId])?.perm_profile ?? null;
}
