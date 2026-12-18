#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const fallbackTargetDir = path.resolve(projectRoot, 'published');
const defaultTargetDir = process.env.LCM_PUBLISH_DIR?.trim() || fallbackTargetDir;

// Parse CLI flags
const args = process.argv.slice(2);
let targetDir = defaultTargetDir;
let skipBuild = false;
let buildBundle = false;
let bumpType = 'patch'; // 'patch' | 'minor' | 'major'
let noBump = false;
let customVersion = null;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if ((arg === '--out' || arg === '--target') && args[i + 1]) {
    targetDir = args[++i];
  } else if (arg === '--no-build') {
    skipBuild = true;
  } else if (arg === '--bundle') {
    buildBundle = true;
  } else if (arg === '--no-bump') {
    noBump = true;
  } else if (arg === '--patch') {
    bumpType = 'patch';
  } else if (arg === '--minor') {
    bumpType = 'minor';
  } else if (arg === '--major') {
    bumpType = 'major';
  } else if ((arg === '--bump' || arg === '-b') && args[i + 1]) {
    bumpType = args[++i].toLowerCase();
  } else if (arg === '--version' && args[i + 1]) {
    customVersion = args[++i];
  }
}

function bumpSemanticVersion(currentVersion, type) {
  const parts = currentVersion.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some(isNaN)) {
    throw new Error(`Invalid semantic version string: "${currentVersion}"`);
  }
  let [major, minor, patch] = parts;
  if (type === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (type === 'minor') {
    minor += 1;
    patch = 0;
  } else if (type === 'patch') {
    patch += 1;
  } else {
    throw new Error(`Unsupported bump type: "${type}". Expected "patch", "minor", or "major".`);
  }
  return `${major}.${minor}.${patch}`;
}

function syncVersionAcrossManifests(newVersion) {
  // 1. package.json
  const pkgPath = path.join(projectRoot, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  pkg.version = newVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');

  // 2. package-lock.json
  const pkgLockPath = path.join(projectRoot, 'package-lock.json');
  if (fs.existsSync(pkgLockPath)) {
    try {
      const pkgLock = JSON.parse(fs.readFileSync(pkgLockPath, 'utf-8'));
      pkgLock.version = newVersion;
      if (pkgLock.packages && pkgLock.packages['']) {
        pkgLock.packages[''].version = newVersion;
      }
      fs.writeFileSync(pkgLockPath, JSON.stringify(pkgLock, null, 2) + '\n', 'utf-8');
    } catch (_) {}
  }

  // 3. src-tauri/tauri.conf.json
  const tauriConfPath = path.join(projectRoot, 'src-tauri', 'tauri.conf.json');
  if (fs.existsSync(tauriConfPath)) {
    const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf-8'));
    tauriConf.version = newVersion;
    fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + '\n', 'utf-8');
  }

  // 4. src-tauri/Cargo.toml
  const cargoTomlPath = path.join(projectRoot, 'src-tauri', 'Cargo.toml');
  if (fs.existsSync(cargoTomlPath)) {
    let cargoContent = fs.readFileSync(cargoTomlPath, 'utf-8');
    cargoContent = cargoContent.replace(
      /(^\[package\][\s\S]*?^version\s*=\s*)"[^"]+"/m,
      `$1"${newVersion}"`
    );
    fs.writeFileSync(cargoTomlPath, cargoContent, 'utf-8');
  }
}

function calculateSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const buffer = fs.readFileSync(filePath);
  hash.update(buffer);
  return hash.digest('hex');
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

console.log('\n========================================');
console.log(' Lightroom Catalog Manager — Build & Publish');
console.log('========================================\n');

// 1. Version Resolution & Bumping
const pkgPath = path.join(projectRoot, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
const currentVersion = pkg.version || '1.0.0';
let activeVersion = currentVersion;

if (customVersion) {
  activeVersion = customVersion;
  console.log(`==> Setting explicit version: ${currentVersion} -> ${activeVersion}`);
  syncVersionAcrossManifests(activeVersion);
} else if (!noBump) {
  activeVersion = bumpSemanticVersion(currentVersion, bumpType);
  console.log(`==> Bumping ${bumpType.toUpperCase()} version: ${currentVersion} -> ${activeVersion}`);
  syncVersionAcrossManifests(activeVersion);
} else {
  console.log(`==> Using current version (no-bump): ${activeVersion}`);
}

// 2. Compile
if (!skipBuild) {
  console.log('\n==> [1/3] Building frontend assets (tsc && vite build)...');
  execSync('npm run build:frontend', { stdio: 'inherit', cwd: projectRoot });

  console.log('\n==> [2/3] Compiling release executable via Tauri CLI...');
  const tauriCmd = buildBundle
    ? 'npx tauri build'
    : 'npx tauri build --no-bundle';
  execSync(tauriCmd, { stdio: 'inherit', cwd: projectRoot });
} else {
  console.log('\n==> Skipping compilation (--no-build specified)...');
}

// 3. Identify built binaries and target filename with version
const sourceExeName = 'lightroom-catalog-manager.exe';
const publishedExeName = `lightroom-catalog-manager_${activeVersion}.exe`;

const releaseDir = path.resolve(projectRoot, 'src-tauri', 'target', 'release');
const sourceExe = path.join(releaseDir, sourceExeName);

if (!fs.existsSync(sourceExe)) {
  console.error(`\nError: Compiled executable not found at: ${sourceExe}`);
  process.exit(1);
}

// 4. Validate Destination Directory
console.log('\n==> [3/3] Publishing executable...');
let activeTarget = targetDir;

try {
  if (!fs.existsSync(activeTarget)) {
    console.log(`Directory does not exist. Creating: ${activeTarget}`);
    fs.mkdirSync(activeTarget, { recursive: true });
  }
  // Test write access
  const testFile = path.join(activeTarget, `.write-test-${Date.now()}`);
  fs.writeFileSync(testFile, 'ok');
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
const bundleDir = path.join(releaseDir, 'bundle', 'nsis');
const publishedFiles = [{ name: publishedExeName, path: destExe, size: stats.size, sha256 }];

if (fs.existsSync(bundleDir)) {
  const installers = fs.readdirSync(bundleDir).filter((f) => f.endsWith('.exe'));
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
const releaseFilePattern = /^(lightroom-catalog-manager(_\d+\.\d+\.\d+)?\.exe|lightroom catalog manager_\d+\.\d+\.\d+.*\.(exe|msi))$/i;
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
console.log('\n========================================');
console.log(' Publication Succeeded!');
console.log('========================================');
console.log(`Published Location: ${activeTarget}`);
publishedFiles.forEach((file) => {
  console.log(` - File:   ${file.name}`);
  console.log(`   Size:   ${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)`);
  console.log(`   SHA256: ${file.sha256}`);
});
if (removedFiles.length > 0) {
  console.log(`Cleared ${removedFiles.length} older release(s):`);
  removedFiles.forEach((name) => console.log(` - Removed: ${name}`));
}
console.log('========================================\n');
