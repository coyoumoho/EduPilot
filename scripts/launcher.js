"use strict";
/**
 * EduPilot single-executable launcher.
 *
 * This file is embedded as the Node SEA (Single Executable Application)
 * "main" script inside EduPilot.exe. It may only use Node built-in modules.
 *
 * On startup it:
 *   1. finds a writable home (Windows: %LOCALAPPDATA%\EduPilot),
 *   2. extracts the bundled application files from the embedded SEA assets
 *      (first launch or after an update; a build-id marker decides),
 *   3. seeds the SQLite database from the bundled demo snapshot,
 *   4. starts the Next.js standalone server in-process on 127.0.0.1,
 *   5. opens the user's browser at the running address.
 *
 * Development mode: when NOT running inside a SEA (plain `node launcher.js`),
 * the payload is read from EDUPILOT_PAYLOAD_DIR on disk — the exact same
 * code path, used for testing on non-Windows machines.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const net = require("net");
const { exec } = require("child_process");
const { createRequire } = require("module");

process.title = "EduPilot";

// ---------------------------------------------------------------- SEA assets
let sea = null;
try { sea = require("node:sea"); } catch { /* not a SEA or unavailable */ }
const IS_SEA = !!(sea && typeof sea.isSea === "function" && sea.isSea());
const DEV_PAYLOAD_DIR = process.env.EDUPILOT_PAYLOAD_DIR || "";

function assetBuffer(key) {
  if (typeof sea.getAssetAsBuffer === "function") return sea.getAssetAsBuffer(key);
  if (typeof sea.getAsset === "function") return Buffer.from(sea.getAsset(key));
  if (typeof sea.getRawAssetAsBuffer === "function") return sea.getRawAssetAsBuffer(key);
  if (typeof sea.getRawAsset === "function") return Buffer.from(sea.getRawAsset(key));
  throw new Error("node:sea asset API unavailable");
}

function payloadFileBuffer(relPath) {
  if (IS_SEA) {
    const key = MANIFEST.byPath[relPath];
    if (!key) throw new Error("asset not found in manifest: " + relPath);
    return assetBuffer(key);
  }
  return fs.readFileSync(path.join(DEV_PAYLOAD_DIR, relPath));
}

// ------------------------------------------------------------------ manifest
let MANIFEST = null;
function loadManifest() {
  const raw = IS_SEA ? assetBuffer("manifest").toString("utf8")
                    : fs.readFileSync(path.join(DEV_PAYLOAD_DIR, "__manifest.json"), "utf8");
  const m = JSON.parse(raw);
  if (!m || !m.buildId || !Array.isArray(m.files)) throw new Error("invalid payload manifest");
  m.byPath = {};
  for (const f of m.files) m.byPath[f.p] = f.k;
  return m;
}

// --------------------------------------------------------------------- paths
const HOME = process.env.EDUPILOT_HOME || (process.platform === "win32"
  ? (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "EduPilot")
                               : path.join(os.homedir(), "AppData", "Local", "EduPilot"))
  : path.join(os.homedir(), ".edupilot"));
const APP_DIR = path.join(HOME, "app");
const DATA_DIR = path.join(HOME, "data");
const LOCK_FILE = path.join(HOME, "edupilot.lock");

const SEED_DB_REL = "data/edupilot.db";
const DB_FILE = path.join(DATA_DIR, "edupilot", "edupilot.db");

/** Port we own (set once we start a server). Lock removal on exit only
 *  happens when this instance actually owns the lock, so a brief second
 *  instance never deletes the live instance's lock. */
let ownedPort = null;

function log(msg) { console.log("[EduPilot] " + msg); }

// ----------------------------------------------------------- port utilities
function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

async function pickPort() {
  for (const p of [3000, 3001, 3002, 3003, 3004, 3005]) {
    if (await canListen(p)) return p;
  }
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.once("listening", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.listen(0, "127.0.0.1");
  });
}

function isResponding(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode > 0);
    });
    req.once("timeout", () => { req.destroy(); resolve(false); });
    req.once("error", () => resolve(false));
  });
}

async function waitForServer(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isResponding(port)) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

// ------------------------------------------------------------ single instance
async function handleExistingInstance() {
  if (!fs.existsSync(LOCK_FILE)) return null;
  const port = parseInt(fs.readFileSync(LOCK_FILE, "utf8").trim(), 10);
  if (!(port > 0)) {
    try { fs.unlinkSync(LOCK_FILE); } catch { /* corrupt */ }
    return null;
  }
  if (await isResponding(port)) return port; // genuinely running
  // The lock may have been written moments before the server starts
  // listening (first-launch extraction of ~2300 files can take tens of
  // seconds on a slow machine). Wait for a fresh lock before declaring it
  // stale — avoids double-booting during first launch.
  const ageMs = Date.now() - fs.statSync(LOCK_FILE).mtimeMs;
  if (ageMs < 150000) {
    for (let i = 0; i < 240; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await isResponding(port)) return port;
    }
  }
  try { fs.unlinkSync(LOCK_FILE); } catch { /* stale */ }
  return null;
}

// -------------------------------------------------------------- browser open
function openBrowser(url) {
  if (process.env.EDUPILOT_NO_BROWSER) return;
  try {
    if (process.platform === "win32") exec('start "" "' + url + '"');
    else if (process.platform === "darwin") exec('open "' + url + '"');
    else exec('xdg-open "' + url + '" >/dev/null 2>&1');
  } catch { /* non-fatal */ }
}

// ------------------------------------------------------------------ extraction
function extractApp() {
  const marker = path.join(APP_DIR, ".build-id");
  let current = "";
  try { current = fs.readFileSync(marker, "utf8").trim(); } catch { /* none */ }
  if (current === MANIFEST.buildId) {
    log("Application files already up to date (skipping extraction).");
    return;
  }
  log("Preparing application files (first launch or update)…");
  fs.rmSync(APP_DIR, { recursive: true, force: true });
  fs.mkdirSync(APP_DIR, { recursive: true });
  const total = MANIFEST.files.length;
  let done = 0;
  for (const f of MANIFEST.files) {
    if (f.p === SEED_DB_REL) continue; // seed DB handled separately
    const dest = path.join(APP_DIR, f.p);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, payloadFileBuffer(f.p));
    done++;
    if (done % 500 === 0) log("Extracting… " + done + "/" + total + " files");
  }
  fs.writeFileSync(marker, MANIFEST.buildId);
  log("Extracted " + total + " files.");
}

function seedDatabase() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, payloadFileBuffer(SEED_DB_REL));
    log("Seeded SQLite database (demo snapshot).");
  }
}

// ----------------------------------------------------------------------- main
(async function main() {
  if (!IS_SEA && !DEV_PAYLOAD_DIR) {
    console.error("Not a single executable and EDUPILOT_PAYLOAD_DIR is not set.");
    process.exit(1);
  }

  const alreadyPort = await handleExistingInstance();
  if (alreadyPort) {
    const url = "http://127.0.0.1:" + alreadyPort;
    log("EduPilot is already running at " + url + " — opening it in your browser.");
    openBrowser(url);
    await new Promise((r) => setTimeout(r, 1500));
    process.exit(0);
  }

  MANIFEST = loadManifest();
  fs.mkdirSync(HOME, { recursive: true });

  // Reserve the port and take the lock BEFORE the (slow) first-launch
  // extraction: an instance launched while this one is still extracting
  // then sees a fresh lock + port, waits for the server, and exits instead
  // of extracting/booting a second server into the same directory.
  const port = await pickPort();
  ownedPort = port;
  fs.writeFileSync(LOCK_FILE, String(port));

  extractApp();
  seedDatabase();

  process.env.NODE_ENV = "production";
  process.env.DATA_DIR = DATA_DIR;
  process.env.PORT = String(port);
  process.env.HOSTNAME = "127.0.0.1";
  process.chdir(APP_DIR);

  const url = "http://127.0.0.1:" + port;
  log("Starting EduPilot on " + url + " …");

  // Start the Next.js standalone server in-process (it chdir's to its own dir
  // and honors PORT/HOSTNAME from the environment).
  // SEA restriction: the embedded main script may only require built-in
  // modules directly. module.createRequire() builds a standard CommonJS
  // loader anchored at the extracted app dir, through which the on-disk
  // server.js (and its whole dependency tree) loads normally.
  const appRequire = createRequire(path.join(APP_DIR, "server.js"));
  appRequire("./server.js");

  const up = await waitForServer(port, 60000);
  if (up) {
    log("EduPilot is running at " + url);
    log("Demo accounts — admin / teacher / parent, password: demo1234");
    log("Keep this window open while using EduPilot. Close it (or press Ctrl+C) to stop.");
    openBrowser(url);
  } else {
    log("The server did not respond in time — it may still be warming up.");
    log("Try opening " + url + " in your browser in a few seconds.");
  }
})().catch((err) => {
  console.error("[EduPilot] fatal: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});

function removeLock() {
  if (ownedPort === null) return; // we never owned a lock
  try { fs.unlinkSync(LOCK_FILE); } catch { /* gone */ }
}
process.on("SIGINT", () => { removeLock(); process.exit(0); });
process.on("SIGTERM", () => { removeLock(); process.exit(0); });
process.on("exit", removeLock);
process.on("uncaughtException", (err) => {
  console.error("[EduPilot] unexpected error: " + (err && err.stack ? err.stack : err));
});
