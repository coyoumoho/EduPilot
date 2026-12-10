#!/usr/bin/env node
/**
 * EduPilot single-executable packaging (Node SEA).
 *
 * Produces a standalone EduPilot.exe for Windows (and a Linux test binary
 * with the identical blob so the packaging can be verified end-to-end on
 * the build machine).
 *
 * Steps:
 *   1. payload/   — Next.js standalone build + static assets + demo DB seed,
 *                   stripped of non-target native binaries.
 *   2. manifest   — file list + build id, embedded as a SEA asset.
 *   3. blob       — `node --experimental-sea-config sea-config.json`.
 *   4. inject     — postject the blob into a Windows node.exe copy
 *                   (and into a Linux node copy for local verification).
 *
 * Usage: node scripts/build-exe.mjs [--skip-linux-test]
 * Requires: current `npm run build` output (.next/standalone).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const BUILD = path.join(ROOT, ".exe-build");
const PAYLOAD = path.join(BUILD, "payload");
const STANDALONE = path.join(ROOT, ".next", "standalone");
const STATIC = path.join(ROOT, ".next", "static");
const PUBLIC = path.join(ROOT, "public");
const DB = path.join(ROOT, "data", "edupilot.db");

const SKIP_LINUX_TEST = process.argv.includes("--skip-linux-test");

function sh(cmd, args, opts = {}) {
  console.log("+ " + cmd + " " + args.join(" "));
  execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function die(msg) { console.error("ERROR: " + msg); process.exit(1); }

function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = path.relative(base, full).split(path.sep).join("/");
    const st = fs.statSync(full);
    if (st.isDirectory()) out.push(...walk(full, base));
    else out.push({ rel, size: st.size });
  }
  return out;
}

function rmf(p) { fs.rmSync(p, { recursive: true, force: true }); }

// ------------------------------------------------------------------ 1. payload
function buildPayload() {
  if (!fs.existsSync(path.join(STANDALONE, "server.js"))) {
    die("missing .next/standalone — run `npm run build` first");
  }
  rmf(PAYLOAD);
  fs.mkdirSync(PAYLOAD, { recursive: true });

  // checkpoint the SQLite seed so the WAL is folded into the main db file
  console.log("checkpointing demo database…");
  execFileSync(process.execPath, ["-e",
    "const D=require('better-sqlite3');const db=new D(process.argv[1]);db.pragma('wal_checkpoint(TRUNCATE)');db.close();",
    DB], { cwd: ROOT, stdio: "inherit" });

  console.log("copying standalone build…");
  fs.cpSync(STANDALONE, PAYLOAD, { recursive: true });
  // The traced copy can drag along a stale runtime data dir (a DB read during
  // build-time tracing); the demo seed is installed explicitly below.
  rmf(path.join(PAYLOAD, "data"));

  console.log("copying static assets and public files…");
  fs.cpSync(STATIC, path.join(PAYLOAD, ".next", "static"), { recursive: true });
  fs.cpSync(PUBLIC, path.join(PAYLOAD, "public"), { recursive: true });

  console.log("copying demo database seed…");
  fs.mkdirSync(path.join(PAYLOAD, "data"), { recursive: true });
  fs.copyFileSync(DB, path.join(PAYLOAD, "data", "edupilot.db"));

  // Remove artifacts of the traced build copy.
  rmf(path.join(PAYLOAD, "data", "edupilot.db-wal"));
  rmf(path.join(PAYLOAD, "data", "edupilot.db-shm"));

  // Strip native code that cannot load on the target platforms:
  //  - sharp/@img: image optimization for linux only here; the app does not
  //    use next/image optimization, and Windows would need different binaries.
  //  - better-sqlite3 prebuilds: keep linux-x64 (local test) + win32-x64 (exe).
  //    Turbopack traces a hashed copy under .next/node_modules as well.
  console.log("stripping non-target native binaries…");
  rmf(path.join(PAYLOAD, "node_modules", "@img"));
  rmf(path.join(PAYLOAD, "node_modules", "sharp"));
  const stripPrebuilds = (prebuilds) => {
    for (const f of fs.readdirSync(prebuilds)) {
      if (f !== "linux-x64.node" && f !== "win32-x64.node") rmf(path.join(prebuilds, f));
    }
  };
  stripPrebuilds(path.join(PAYLOAD, "node_modules", "better-sqlite3", "prebuilds"));
  const tracedNM = path.join(PAYLOAD, ".next", "node_modules");
  if (fs.existsSync(tracedNM)) {
    for (const name of fs.readdirSync(tracedNM)) {
      if (name.startsWith("better-sqlite3")) {
        rmf(path.join(tracedNM, name, "prebuilds", "darwin-x64.node"));
        rmf(path.join(tracedNM, name, "prebuilds", "darwin-arm64.node"));
        rmf(path.join(tracedNM, name, "prebuilds", "linuxmusl-x64.node"));
        rmf(path.join(tracedNM, name, "prebuilds", "linuxmusl-arm64.node"));
        rmf(path.join(tracedNM, name, "prebuilds", "linux-arm64.node"));
        rmf(path.join(tracedNM, name, "prebuilds", "win32-arm64.node"));
      }
    }
  }

  // Any remaining native binaries must be loadable on the target platforms.
  for (const f of walk(PAYLOAD)) {
    if (f.rel.endsWith(".node")) console.log("  native binary kept: " + f.rel);
  }
}

// ----------------------------------------------------------------- 2. manifest
function buildManifest() {
  const files = walk(PAYLOAD);
  const hash = crypto.createHash("sha256");
  for (const f of files) hash.update(f.rel + ":" + f.size + ";");
  const buildId = new Date().toISOString().replace(/[:.]/g, "-") + "-" + hash.digest("hex").slice(0, 10);

  const manifest = {
    buildId,
    files: files.map((f, i) => ({ k: "f" + i, p: f.rel })),
  };
  fs.writeFileSync(path.join(PAYLOAD, "__manifest.json"), JSON.stringify(manifest));
  console.log("payload: " + files.length + " files, build id " + buildId);
  return manifest;
}

// --------------------------------------------------------------- 3. sea config
function buildBlob(manifest) {
  const assets = { manifest: path.join(PAYLOAD, "__manifest.json") };
  for (const f of manifest.files) assets[f.k] = path.join(PAYLOAD, f.p);

  const seaConfig = {
    main: path.join(ROOT, "scripts", "launcher.js"),
    output: path.join(BUILD, "sea-prep.blob"),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false, // cross-platform build: no code cache
    assets,
  };
  const cfgPath = path.join(BUILD, "sea-config.json");
  fs.writeFileSync(cfgPath, JSON.stringify(seaConfig, null, 2));
  sh(process.execPath, ["--experimental-sea-config", cfgPath], { cwd: BUILD });
  if (!fs.existsSync(seaConfig.output)) die("blob was not generated");
  const blobSize = fs.statSync(seaConfig.output).size;
  console.log("blob: " + (blobSize / 1048576).toFixed(1) + " MB");
  return seaConfig.output;
}

// ------------------------------------------------------------------ 4. inject
function findFuse(nodeBinary) {
  const buf = fs.readFileSync(nodeBinary);
  const marker = Buffer.from("NODE_SEA_FUSE_");
  let idx = buf.indexOf(marker);
  if (idx === -1) die("sentinel fuse not found in " + nodeBinary);
  // The fuse slot is NUL-terminated: NODE_SEA_FUSE_<32 hex>:0 (disabled).
  let end = idx;
  while (end < buf.length && buf[end] !== 0) end++;
  const slot = buf.toString("latin1", idx, end);
  if (!/^NODE_SEA_FUSE_[0-9a-f]{32}:0$/.test(slot)) {
    die("unexpected fuse format: " + JSON.stringify(slot));
  }
  // postject expects the sentinel WITHOUT the ":0" state suffix; it verifies
  // the byte after the prefix is ":" and patches the state to enabled itself.
  return slot.slice(0, -2);
}

function inject(nodeBinary, outPath, blob) {
  const fuse = findFuse(nodeBinary);
  console.log("fuse: " + fuse);
  fs.copyFileSync(nodeBinary, outPath);
  sh("npx", ["--yes", "postject", outPath, "NODE_SEA_BLOB", blob, "--sentinel-fuse", fuse]);
}

async function main() {
  fs.mkdirSync(BUILD, { recursive: true });
  buildPayload();
  const manifest = buildManifest();
  const blob = buildBlob(manifest);

  // ---- Linux verification binary (same blob, same launcher, same assets).
  if (!SKIP_LINUX_TEST) {
    const linuxNode = process.execPath;
    const st = fs.statSync(linuxNode);
    if (st.size < 10 * 1048576) die("local node is a shim, not a real binary: " + linuxNode);
    const out = path.join(BUILD, "EduPilot-linux-test");
    console.log("building Linux verification binary from " + linuxNode);
    inject(linuxNode, out, blob);
    fs.chmodSync(out, 0o755);
    console.log("Linux test binary: " + out);
  }

  // ---- Windows .exe
  const nodeExe = path.join(BUILD, "node.exe");
  const version = process.versions.node;
  const url = "https://nodejs.org/dist/v" + version + "/win-x64/node.exe";
  if (!fs.existsSync(nodeExe)) {
    console.log("downloading Windows node.exe (" + version + ")…");
    sh("curl", ["-fsSL", "-o", nodeExe, url]);
  }
  const exePath = path.join(BUILD, "EduPilot.exe");
  inject(nodeExe, exePath, blob);

  // Sanity checks on the produced Windows exe.
  const buf = fs.readFileSync(exePath);
  if (buf.readUInt16LE(0) !== 0x5a4d) die("output is not a DOS/PE executable");
  const blobBuf = fs.readFileSync(blob);
  const offset = buf.indexOf(blobBuf.subarray(0, 4096));
  console.log("PE header: OK (MZ), size: " + (buf.length / 1048576).toFixed(1) + " MB, blob embedded: " + (offset !== -1));
  console.log("done: " + exePath);
}

main().catch((e) => { console.error(e); process.exit(1); });
