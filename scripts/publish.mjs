#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const defaultTargetDir = 'Z:\\Tools\\lightroom-catalog-manager';
const fallbackTargetDir = path.resolve(projectRoot, 'published');

// Parse CLI flags
const args = process.argv.slice(2);
let targetDir = defaultTargetDir;
let skipBuild = false;
let buildBundle = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--target' && args[i + 1]) {
    targetDir = args[++i];
  } else if (args[i] === '--no-build') {
    skipBuild = true;
  } else if (args[i] === '--bundle') {
    buildBundle = true;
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

// 1. Compile
if (!skipBuild) {
  console.log('==> [1/3] Building frontend assets (tsc && vite build)...');
  execSync('npm run build:frontend', { stdio: 'inherit', cwd: projectRoot });

  console.log('\n==> [2/3] Compiling release executable via Tauri CLI...');
  const tauriCmd = buildBundle
    ? 'npx tauri build'
    : 'npx tauri build --no-bundle';
  execSync(tauriCmd, { stdio: 'inherit', cwd: projectRoot });
} else {
  console.log('==> Skipping compilation (--no-build specified)...');
}

// 2. Identify built binaries and target filename with version
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8'));
const version = pkg.version || '1.0.0';
const sourceExeName = 'lightroom-catalog-manager.exe';
const publishedExeName = `lightroom-catalog-manager_${version}.exe`;

const releaseDir = path.resolve(projectRoot, 'src-tauri', 'target', 'release');
const sourceExe = path.join(releaseDir, sourceExeName);

if (!fs.existsSync(sourceExe)) {
  console.error(`\nError: Compiled executable not found at: ${sourceExe}`);
  process.exit(1);
}

// 3. Validate Destination Directory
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

// 4. Copy Executable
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

// 5. Completion Banner
console.log('\n========================================');
console.log(' Publication Succeeded!');
console.log('========================================');
console.log(`Published Location: ${activeTarget}`);
publishedFiles.forEach((file) => {
  console.log(` - File:   ${file.name}`);
  console.log(`   Size:   ${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)`);
  console.log(`   SHA256: ${file.sha256}`);
});
console.log('========================================\n');
