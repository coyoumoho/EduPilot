#!/usr/bin/env node
/**
 * EduPilot — rebuild the single Windows executable from an ALREADY PATCHED
 * payload directory (payload2). This is steps 2–4 of scripts/build-exe.mjs
 * (manifest → SEA blob → postject injection); step 1 (assembling the payload
 * from a source build) is skipped because the payload is patched in place.
 *
 * The original packaging script (scripts/build-exe.mjs / npm run package:win)
 * is untouched — this is an additional, additive rebuild path.
 *
 * Output: one unified EduPilot.exe (Windows x64) + EduPilot-linux-test
 * (same blob, for end-to-end verification on the build machine).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const BUILD = path.join(ROOT, ".exe-build");
const PAYLOAD = path.join(BUILD, "payload2");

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

// ---------------------------------------------------------------- manifest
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

// --------------------------------------------------------------- sea config
function buildBlob(manifest) {
  const assets = { manifest: path.join(PAYLOAD, "__manifest.json") };
  for (const f of manifest.files) assets[f.k] = path.join(PAYLOAD, f.p);

  const seaConfig = {
    main: path.join(ROOT, "scripts", "launcher.js"),
    output: path.join(BUILD, "sea-prep-0007.blob"),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false, // cross-platform build: no code cache
    assets,
  };
  const cfgPath = path.join(BUILD, "sea-config-0007.json");
  fs.writeFileSync(cfgPath, JSON.stringify(seaConfig, null, 2));
  sh(process.execPath, ["--experimental-sea-config", cfgPath], { cwd: BUILD });
  if (!fs.existsSync(seaConfig.output)) die("blob was not generated");
  const blobSize = fs.statSync(seaConfig.output).size;
  console.log("blob: " + (blobSize / 1048576).toFixed(1) + " MB");
  return seaConfig.output;
}

// ------------------------------------------------------------------ inject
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
  if (!fs.existsSync(PAYLOAD)) die("missing patched payload: " + PAYLOAD);

  // ---- Linux verification binary (same blob, same launcher, same assets).
  const linuxNode = process.execPath;
  const st = fs.statSync(linuxNode);
  if (st.size < 10 * 1048576) die("local node is a shim, not a real binary: " + linuxNode);
  const linuxOut = path.join(BUILD, "EduPilot-linux-test-0007");
  console.log("building Linux verification binary from " + linuxNode);

  const manifest = buildManifest();
  const blob = buildBlob(manifest);
  inject(linuxNode, linuxOut, blob);
  fs.chmodSync(linuxOut, 0o755);
  console.log("Linux test binary: " + linuxOut);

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
