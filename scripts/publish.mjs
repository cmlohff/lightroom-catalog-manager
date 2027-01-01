#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const fallbackTargetDir = path.resolve(projectRoot, "published");
const defaultTargetDir = process.env.LCM_PUBLISH_DIR?.trim() || fallbackTargetDir;

const isWindows = process.platform === "win32";
const npmBin = isWindows ? "npm.cmd" : "npm";
const npxBin = isWindows ? "npx.cmd" : "npx";

function runCommand(command, args = [], options = {}) {
  const { capture = false } = options;
  const result =
    isWindows && /\.(cmd|bat)$/i.test(command)
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...args], {
          cwd: projectRoot,
          stdio: capture ? "pipe" : "inherit",
          encoding: capture ? "utf-8" : undefined,
        })
      : spawnSync(command, args, {
          cwd: projectRoot,
          stdio: capture ? "pipe" : "inherit",
          encoding: capture ? "utf-8" : undefined,
        });

  if (result.error) {
    throw new Error(`Failed to run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = capture && result.stderr ? `\n${result.stderr.trim()}` : "";
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}${stderr}`);
  }
  return result;
}

// Parse CLI flags
const args = process.argv.slice(2);
let targetDir = defaultTargetDir;
let skipBuild = false;
let skipVerify = false;
let allowDirty = false;
let buildBundle = false;
let createGitTag = false;
let pushGitTag = false;
let bumpType = "patch"; // 'patch' | 'minor' | 'major'
let noBump = false;
let customVersion = null;

function requireFlagValue(flag, index) {
  const val = args[index + 1];
  if (!val || val.startsWith("-")) {
    console.error(`\n[ERROR] Flag '${flag}' requires a value.`);
    process.exit(1);
  }
  return val;
}

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--out" || arg === "--target") {
    targetDir = requireFlagValue(arg, i);
    i++;
  } else if (arg === "--no-build") {
    skipBuild = true;
  } else if (arg === "--skip-verify") {
    skipVerify = true;
  } else if (arg === "--allow-dirty") {
    allowDirty = true;
  } else if (arg === "--bundle") {
    buildBundle = true;
  } else if (arg === "--tag") {
    createGitTag = true;
  } else if (arg === "--push") {
    pushGitTag = true;
  } else if (arg === "--no-bump") {
    noBump = true;
  } else if (arg === "--patch") {
    bumpType = "patch";
  } else if (arg === "--minor") {
    bumpType = "minor";
  } else if (arg === "--major") {
    bumpType = "major";
  } else if (arg === "--bump" || arg === "-b") {
    bumpType = requireFlagValue(arg, i).toLowerCase();
    i++;
    if (!["patch", "minor", "major"].includes(bumpType)) {
      console.error(
        `\n[ERROR] Invalid --bump value '${bumpType}'. Expected patch, minor, or major.`,
      );
      process.exit(1);
    }
  } else if (arg === "--version") {
    customVersion = requireFlagValue(arg, i);
    i++;
    if (!/^\d+\.\d+\.\d+$/.test(customVersion)) {
      console.error(
        `\n[ERROR] Invalid --version '${customVersion}'. Expected semantic version MAJOR.MINOR.PATCH (e.g. 1.9.0).`,
      );
      process.exit(1);
    }
  } else {
    console.error(`\n[ERROR] Unknown flag '${arg}'.`);
    process.exit(1);
  }
}

const manifestPaths = [
  path.join(projectRoot, "package.json"),
  path.join(projectRoot, "package-lock.json"),
  path.join(projectRoot, "src-tauri", "tauri.conf.json"),
  path.join(projectRoot, "src-tauri", "Cargo.toml"),
  path.join(projectRoot, "src-tauri", "Cargo.lock"),
];

function snapshotManifests() {
  return manifestPaths
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => ({ filePath, content: fs.readFileSync(filePath) }));
}

function restoreManifests(snapshots) {
  for (const { filePath, content } of snapshots) {
    fs.writeFileSync(filePath, content);
  }
}

function bumpSemanticVersion(currentVersion, type) {
  const parts = currentVersion.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    throw new Error(`Invalid semantic version string: "${currentVersion}"`);
  }
  let [major, minor, patch] = parts;
  if (type === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (type === "minor") {
    minor += 1;
    patch = 0;
  } else if (type === "patch") {
    patch += 1;
  } else {
    throw new Error(`Unsupported bump type: "${type}". Expected "patch", "minor", or "major".`);
  }
  return `${major}.${minor}.${patch}`;
}

function syncVersionAcrossManifests(newVersion) {
  // 1. package.json
  const pkgPath = path.join(projectRoot, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  pkg.version = newVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf-8");

  // 2. package-lock.json
  const pkgLockPath = path.join(projectRoot, "package-lock.json");
  if (fs.existsSync(pkgLockPath)) {
    const pkgLock = JSON.parse(fs.readFileSync(pkgLockPath, "utf-8"));
    pkgLock.version = newVersion;
    if (pkgLock.packages?.[""]) {
      pkgLock.packages[""].version = newVersion;
    }
    fs.writeFileSync(pkgLockPath, `${JSON.stringify(pkgLock, null, 2)}\n`, "utf-8");
  }

  // 3. src-tauri/tauri.conf.json
  const tauriConfPath = path.join(projectRoot, "src-tauri", "tauri.conf.json");
  if (fs.existsSync(tauriConfPath)) {
    const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf-8"));
    tauriConf.version = newVersion;
    fs.writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, "utf-8");
  }

  // 4. src-tauri/Cargo.toml
  const cargoTomlPath = path.join(projectRoot, "src-tauri", "Cargo.toml");
  if (fs.existsSync(cargoTomlPath)) {
    let cargoContent = fs.readFileSync(cargoTomlPath, "utf-8");
    cargoContent = cargoContent.replace(
      /(^\[package\][\s\S]*?^version\s*=\s*)"[^"]+"/m,
      `$1"${newVersion}"`,
    );
    fs.writeFileSync(cargoTomlPath, cargoContent, "utf-8");
  }
}

function calculateSha256(filePath) {
  const hash = crypto.createHash("sha256");
  const buffer = fs.readFileSync(filePath);
  hash.update(buffer);
  return hash.digest("hex");
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / k ** i).toFixed(2)} ${sizes[i]}`;
}

function assertCleanWorkingTree() {
  const status = runCommand("git", ["status", "--porcelain"], { capture: true });
  const output = (status.stdout || "").trim();
  if (output.length > 0) {
    throw new Error(
      `Git working tree is dirty. Commit or stash changes before publishing (or pass --allow-dirty).\n${output}`,
    );
  }
}

console.log("\n========================================");
console.log(" Lightroom Catalog Manager — Release & Publish");
console.log("========================================\n");

// 0. Pre-flight clean-tree and verification checks (before mutating manifests)
if (!allowDirty) {
  assertCleanWorkingTree();
}

const pkgPath = path.join(projectRoot, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));

if (!skipVerify) {
  console.log("==> [Pre-flight] Running verification suite...");
  if (pkg.scripts?.verify) {
    runCommand(npmBin, ["run", "verify"]);
  } else {
    runCommand(npmBin, ["run", "typecheck"]);
    runCommand(npmBin, ["test"]);
    runCommand("cargo", ["test", "--manifest-path", "src-tauri/Cargo.toml"]);
  }
} else {
  console.log("==> Skipping verification suite (--skip-verify specified)...");
}

// 1. Version Resolution & Bumping (with rollback on build failure)
const currentVersion = pkg.version || "1.0.0";
let activeVersion = currentVersion;
let manifestBackup = null;

if (skipBuild && (!noBump || customVersion) && !createGitTag) {
  console.error(
    "\n[ERROR] --no-build cannot be combined with a version bump (--patch/--minor/--major/--version) unless --tag is specified.",
  );
  console.error(
    "Pass --no-bump alongside --no-build to publish the existing compiled binary under its current version.",
  );
  process.exit(1);
}

try {
  if (customVersion) {
    manifestBackup = snapshotManifests();
    activeVersion = customVersion;
    console.log(`\n==> Setting explicit version: ${currentVersion} -> ${activeVersion}`);
    syncVersionAcrossManifests(activeVersion);
  } else if (!noBump) {
    manifestBackup = snapshotManifests();
    activeVersion = bumpSemanticVersion(currentVersion, bumpType);
    console.log(
      `\n==> Bumping ${bumpType.toUpperCase()} version: ${currentVersion} -> ${activeVersion}`,
    );
    syncVersionAcrossManifests(activeVersion);
  } else {
    console.log(`\n==> Using current version (no-bump): ${activeVersion}`);
  }

  // 2. Compile (tauri.conf.json runs beforeBuildCommand: "npm run build:frontend")
  if (!skipBuild) {
    console.log("\n==> [1/2] Compiling release executable via Tauri CLI...");
    const tauriArgs = buildBundle ? ["tauri", "build"] : ["tauri", "build", "--no-bundle"];
    runCommand(npxBin, tauriArgs);
  } else {
    console.log("\n==> Skipping compilation (--no-build specified)...");
  }
} catch (err) {
  if (manifestBackup) {
    console.warn("\n[WARNING] Release build failed; rolling back version manifest changes...");
    restoreManifests(manifestBackup);
  }
  console.error(`\nError: ${err.message}`);
  process.exit(1);
}

// 2b. Optional Git release commit + annotated tag (triggers .github/workflows/release.yml on push)
if (createGitTag) {
  const tagName = `v${activeVersion}`;
  console.log(`\n==> Creating Git release commit & annotated tag ${tagName}...`);
  const stageFiles = manifestPaths
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => path.relative(projectRoot, filePath));
  runCommand("git", ["add", ...stageFiles]);
  const staged = runCommand("git", ["diff", "--cached", "--name-only"], { capture: true });
  if ((staged.stdout || "").trim().length > 0) {
    runCommand("git", ["commit", "-m", `chore: release ${tagName}`]);
  }
  runCommand("git", ["tag", "-a", tagName, "-m", `Release ${tagName}`]);
  if (pushGitTag) {
    runCommand("git", ["push", "origin", "HEAD", "--follow-tags"]);
    console.log(`Pushed release commit and tag ${tagName} to origin.`);
  } else {
    console.log(`Created local tag ${tagName}. Push with: git push origin main --follow-tags`);
  }
  if (skipBuild) {
    process.exit(0);
  }
}

// 3. Identify built binaries and target filename with version
const sourceExeName = "lightroom-catalog-manager.exe";
const publishedExeName = `lightroom-catalog-manager_${activeVersion}.exe`;

const releaseDir = path.resolve(projectRoot, "src-tauri", "target", "release");
const sourceExe = path.join(releaseDir, sourceExeName);

if (!fs.existsSync(sourceExe)) {
  if (manifestBackup) {
    console.warn(
      "\n[WARNING] Compiled executable missing; rolling back version manifest changes...",
    );
    restoreManifests(manifestBackup);
  }
  console.error(`\nError: Compiled executable not found at: ${sourceExe}`);
  process.exit(1);
}

// 4. Validate Destination Directory
console.log("\n==> [2/2] Publishing executable...");
let activeTarget = targetDir;

try {
  if (!fs.existsSync(activeTarget)) {
    console.log(`Directory does not exist. Creating: ${activeTarget}`);
    fs.mkdirSync(activeTarget, { recursive: true });
  }
  // Test write access
  const testFile = path.join(activeTarget, `.write-test-${Date.now()}`);
  fs.writeFileSync(testFile, "ok");
  fs.unlinkSync(testFile);
} catch (err) {
  console.warn(`\n[WARNING] Failed to access destination target: ${activeTarget}`);
  console.warn(`Reason: ${err.message}`);
  console.warn(`Falling back to local publishing directory: ${fallbackTargetDir}\n`);

  activeTarget = fallbackTargetDir;
  fs.mkdirSync(activeTarget, { recursive: true });
}

// 5. Copy Executable
const destExe = path.join(activeTarget, publishedExeName);
fs.copyFileSync(sourceExe, destExe);

const stats = fs.statSync(destExe);
const sha256 = calculateSha256(destExe);

// Also check for bundle installers if --bundle was requested
const bundleDir = path.join(releaseDir, "bundle", "nsis");
const publishedFiles = [{ name: publishedExeName, path: destExe, size: stats.size, sha256 }];

if (buildBundle && fs.existsSync(bundleDir)) {
  const installers = fs.readdirSync(bundleDir).filter((f) => f.endsWith(".exe"));
  for (const installer of installers) {
    const srcInstaller = path.join(bundleDir, installer);
    const destInstaller = path.join(activeTarget, installer);
    fs.copyFileSync(srcInstaller, destInstaller);
    const iStats = fs.statSync(destInstaller);
    publishedFiles.push({
      name: installer,
      path: destInstaller,
      size: iStats.size,
      sha256: calculateSha256(destInstaller),
    });
  }
}

// 6. Remove older releases from the destination directory (keep only newly published artifacts)
const publishedFileNames = new Set(publishedFiles.map((f) => f.name.toLowerCase()));
const releaseFilePattern =
  /^(lightroom-catalog-manager(_\d+\.\d+\.\d+)?\.exe|lightroom catalog manager_\d+\.\d+\.\d+.*\.(exe|msi))$/i;
const removedFiles = [];

for (const entry of fs.readdirSync(activeTarget)) {
  if (publishedFileNames.has(entry.toLowerCase())) continue;
  if (!releaseFilePattern.test(entry)) continue;
  const oldPath = path.join(activeTarget, entry);
  try {
    if (fs.statSync(oldPath).isFile()) {
      fs.unlinkSync(oldPath);
      removedFiles.push(entry);
    }
  } catch (err) {
    console.warn(`[WARNING] Failed to remove older release "${entry}": ${err.message}`);
  }
}

// 7. Completion Banner
console.log("\n========================================");
console.log(" Publication Succeeded!");
console.log("========================================");
console.log(`Published Location: ${activeTarget}`);
for (const file of publishedFiles) {
  console.log(` - File:   ${file.name}`);
  console.log(`   Size:   ${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)`);
  console.log(`   SHA256: ${file.sha256}`);
}
if (removedFiles.length > 0) {
  console.log(`Cleared ${removedFiles.length} older release(s):`);
  for (const name of removedFiles) {
    console.log(` - Removed: ${name}`);
  }
}
console.log("========================================\n");
