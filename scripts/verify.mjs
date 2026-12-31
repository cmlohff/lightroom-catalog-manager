#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const isWindows = process.platform === "win32";
const npmBin = isWindows ? "npm.cmd" : "npm";
const staticOnly = process.argv.includes("--static-only");

// Hard ceiling for `#[allow(clippy::too_many_arguments)]` in src-tauri/src (zero tolerance)
const MAX_TOO_MANY_ARGS_ALLOWS = 0;
const FILE_LINE_WARNING_BUDGET = 450;

function runStep(label, command, args) {
  console.log(`\n==> ${label}`);
  const result =
    isWindows && /\.(cmd|bat)$/i.test(command)
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...args], {
          cwd: projectRoot,
          stdio: "inherit",
        })
      : spawnSync(command, args, {
          cwd: projectRoot,
          stdio: "inherit",
        });

  if (result.error) {
    console.error(`\n[FAIL] ${label}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\n[FAIL] ${label} exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

function collectFiles(dir, extensions, excludeSegments) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(projectRoot, full).replace(/\\/g, "/");
    if (excludeSegments.some((seg) => rel.includes(seg))) continue;
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, extensions, excludeSegments));
    } else if (extensions.includes(path.extname(entry.name))) {
      results.push({ full, rel });
    }
  }
  return results;
}

function runStaticHygieneChecks() {
  console.log("\n==> Static hygiene, guardrail & budget checks");

  const rustSrcFiles = collectFiles(
    path.join(projectRoot, "src-tauri", "src"),
    [".rs"],
    ["src-tauri/vendor/"],
  );
  const tsSrcFiles = collectFiles(
    path.join(projectRoot, "src"),
    [".ts", ".tsx"],
    ["src/types/generated/", "src/styles/ui-kit/", "src/components/ui/", "src/__tests__/"],
  );

  // 1. Hard gate: #[allow(clippy::too_many_arguments)] ceiling
  const tooManyArgsSites = [];
  for (const file of rustSrcFiles) {
    const lines = fs.readFileSync(file.full, "utf-8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (line.includes("allow(clippy::too_many_arguments)")) {
        tooManyArgsSites.push(`${file.rel}:${idx + 1}`);
      }
    });
  }
  if (tooManyArgsSites.length > MAX_TOO_MANY_ARGS_ALLOWS) {
    console.error(
      `\n[FAIL] Found ${tooManyArgsSites.length} #[allow(clippy::too_many_arguments)] attribute(s) (max allowed: ${MAX_TOO_MANY_ARGS_ALLOWS}):`,
    );
    for (const site of tooManyArgsSites) {
      console.error(`  - ${site}`);
    }
    console.error("Use typed option structs instead of adding more function parameters.");
    process.exit(1);
  }

  // 2. Non-blocking warning: file line-count budget
  const oversized = [];
  for (const file of [...tsSrcFiles, ...rustSrcFiles]) {
    const lineCount = fs.readFileSync(file.full, "utf-8").split(/\r?\n/).length;
    if (lineCount > FILE_LINE_WARNING_BUDGET) {
      oversized.push({ rel: file.rel, lineCount });
    }
  }
  oversized.sort((a, b) => b.lineCount - a.lineCount);
  if (oversized.length > 0) {
    console.warn(
      `[WARN] ${oversized.length} source file(s) exceed the ${FILE_LINE_WARNING_BUDGET}-line soft budget (consider decomposing):`,
    );
    for (const { rel, lineCount } of oversized) {
      console.warn(`  - ${rel} (${lineCount} lines)`);
    }
  }

  // 3. Non-blocking warning: ensure all command modules in lib.rs are documented
  const libRsPath = path.join(projectRoot, "src-tauri", "src", "lib.rs");
  const archDocPath = path.join(projectRoot, "docs", "ARCHITECTURE.md");
  const readmePath = path.join(projectRoot, "README.md");
  if (fs.existsSync(libRsPath) && fs.existsSync(archDocPath) && fs.existsSync(readmePath)) {
    const libRs = fs.readFileSync(libRsPath, "utf-8");
    const archDoc = fs.readFileSync(archDocPath, "utf-8");
    const readme = fs.readFileSync(readmePath, "utf-8");
    const cmdModules = [...libRs.matchAll(/use\s+commands::([a-z0-9_]+)::\*/g)].map((m) => m[1]);
    for (const modName of cmdModules) {
      if (!archDoc.includes(modName)) {
        console.warn(
          `[WARN] Command module "${modName}" is not documented in docs/ARCHITECTURE.md`,
        );
      }
      if (!readme.includes(`${modName}.rs`)) {
        console.warn(`[WARN] Command module "${modName}.rs" is not listed in README.md`);
      }
    }
  }
}

if (staticOnly) {
  runStaticHygieneChecks();
  console.log("\n[PASS] Static hygiene & guardrail checks passed.\n");
  process.exit(0);
}

runStep("TypeScript typecheck (tsc --noEmit)", npmBin, ["run", "typecheck"]);
runStep("Biome lint & format check", npmBin, ["run", "lint"]);
runStep("Frontend unit & component tests (Vitest)", npmBin, ["test"]);
runStep("Rust integration tests & DTO drift check (cargo test)", "cargo", [
  "test",
  "--manifest-path",
  "src-tauri/Cargo.toml",
]);
runStep("Rust lint check (cargo clippy -D warnings)", "cargo", [
  "clippy",
  "--manifest-path",
  "src-tauri/Cargo.toml",
  "--all-targets",
  "--",
  "-D",
  "warnings",
]);
runStaticHygieneChecks();

console.log("\n[PASS] All verification checks passed.\n");
