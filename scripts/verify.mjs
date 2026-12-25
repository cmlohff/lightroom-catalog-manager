#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const isWindows = process.platform === "win32";
const npmBin = isWindows ? "npm.cmd" : "npm";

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

console.log("\n[PASS] All verification checks passed.\n");
