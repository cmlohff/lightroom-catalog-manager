#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const VERSION_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
const CONVENTIONAL_RE = /^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;
const RELEASE_NOISE_RE = /^(?:chore|release)(?:\([^)]+\))?:\s*(?:release\s+v?\d|bump\s+version)/i;

const CATEGORY_ORDER = [
  { key: "breaking", title: "Breaking Changes" },
  { key: "feat", title: "Features" },
  { key: "fix", title: "Bug Fixes" },
  { key: "perf", title: "Performance & Refactoring" },
  { key: "maint", title: "Documentation, CI & Maintenance" },
  { key: "other", title: "Other Changes" },
];

const TYPE_TO_CATEGORY = {
  feat: "feat",
  fix: "fix",
  perf: "perf",
  refactor: "perf",
  docs: "maint",
  ci: "maint",
  chore: "maint",
  build: "maint",
  test: "maint",
  style: "maint",
};

function runGit(args, cwd = projectRoot) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf-8",
  });
  if (result.error) {
    throw new Error(`git ${args.join(" ")} failed: ${result.error.message}`);
  }
  return {
    status: result.status ?? 1,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

export function capitalizeFirst(text) {
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function parseCommit(hash, subject) {
  const trimmed = subject.trim();
  if (!trimmed || RELEASE_NOISE_RE.test(trimmed)) {
    return null;
  }

  const match = trimmed.match(CONVENTIONAL_RE);
  if (!match) {
    return {
      hash,
      category: "other",
      scope: null,
      description: capitalizeFirst(trimmed),
      breaking: false,
    };
  }

  const [, rawType, scope, bang, rawDesc] = match;
  const type = rawType.toLowerCase();
  const breaking = Boolean(bang);
  const category = breaking ? "breaking" : (TYPE_TO_CATEGORY[type] ?? "other");

  return {
    hash,
    category,
    scope: scope?.trim() || null,
    description: capitalizeFirst(rawDesc.trim()),
    breaking,
  };
}

export function formatCommitBullet(entry) {
  const scopePrefix = entry.scope ? `**${entry.scope}:** ` : "";
  const hashSuffix = entry.hash ? ` (\`${entry.hash}\`)` : "";
  return `- ${scopePrefix}${entry.description}${hashSuffix}`;
}

export function resolveRepoUrl(packageJsonPath = path.join(projectRoot, "package.json")) {
  if (process.env.GITHUB_REPOSITORY) {
    const server = (process.env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, "");
    return `${server}/${process.env.GITHUB_REPOSITORY}`;
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"));
    const raw = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    if (raw) {
      return raw.replace(/^git\+/, "").replace(/\.git$/, "");
    }
  } catch {
    // Fall through to empty URL
  }
  return "";
}

export function buildReleaseNotes({ version, currentTag, previousTag, commits, repoUrl }) {
  const buckets = new Map(CATEGORY_ORDER.map((c) => [c.key, []]));

  for (const commit of commits) {
    const parsed = parseCommit(commit.hash, commit.subject);
    if (!parsed) continue;
    buckets.get(parsed.category)?.push(parsed);
  }

  const sections = [];
  sections.push("## What's Changed");

  let hasAnyEntries = false;
  for (const { key, title } of CATEGORY_ORDER) {
    const items = buckets.get(key) ?? [];
    if (items.length === 0) continue;
    hasAnyEntries = true;
    sections.push(`\n### ${title}\n${items.map(formatCommitBullet).join("\n")}`);
  }

  if (!hasAnyEntries) {
    sections.push("\n- Maintenance release.");
  }

  if (previousTag && currentTag && repoUrl) {
    sections.push(`\n**Full Changelog**: ${repoUrl}/compare/${previousTag}...${currentTag}`);
  }

  const cleanVersion = version.replace(/^v/, "");
  const nsisName = cleanVersion
    ? `Lightroom.Catalog.Manager_${cleanVersion}_x64-setup.exe`
    : "Lightroom.Catalog.Manager_*_x64-setup.exe";
  const standaloneName = cleanVersion
    ? `lightroom-catalog-manager_${cleanVersion}.exe`
    : "lightroom-catalog-manager_*.exe";

  sections.push(
    [
      "\n---",
      "\n## Downloads",
      `- **Recommended (Installer with auto-updates):** \`${nsisName}\` (NSIS installer supporting per-user or all-users installation)`,
      `- **Standalone Executable:** \`${standaloneName}\``,
      "- **Checksums:** `SHA256SUMS.txt`",
      "",
      '> **Note on Windows SmartScreen:** Until code signing is added, Windows Defender SmartScreen may display *"Windows protected your PC"* on first run. Click **More info → Run anyway**, and optionally verify the download against `SHA256SUMS.txt`.',
    ].join("\n"),
  );

  return `${sections.join("\n")}\n`;
}

export function findPreviousVersionTag(targetRef, currentTag, cwd = projectRoot) {
  // List version tags reachable from targetRef^ (or targetRef if tag doesn't exist yet)
  const tagExists = currentTag
    ? runGit(["rev-parse", "--verify", "--quiet", `refs/tags/${currentTag}`], cwd).status === 0
    : false;

  const baseRef = tagExists ? `${currentTag}^` : targetRef;
  const result = runGit(["tag", "--merged", baseRef, "--sort=-v:refname", "v*.*.*"], cwd);
  if (result.status !== 0 || !result.stdout) {
    return null;
  }

  const tags = result.stdout
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => VERSION_TAG_RE.test(t) && t !== currentTag);

  return tags[0] ?? null;
}

export function collectCommitsBetween(previousTag, targetRef, cwd = projectRoot) {
  const range = previousTag ? `${previousTag}..${targetRef}` : targetRef;
  const result = runGit(["log", range, "--no-merges", "--format=%h%x1f%s"], cwd);
  if (result.status !== 0 || !result.stdout) {
    return [];
  }

  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash, ...rest] = line.split("\x1f");
      return { hash: hash.trim(), subject: rest.join("\x1f").trim() };
    });
}

function parseCliArgs(argv) {
  const args = {
    tag: null,
    prevTag: null,
    out: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag" && argv[i + 1]) {
      args.tag = argv[++i];
    } else if (arg === "--prev" && argv[i + 1]) {
      args.prevTag = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      args.out = argv[++i];
    }
  }
  return args;
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf-8"));
  const currentTag = cli.tag || `v${pkg.version}`;
  const version = currentTag.replace(/^v/, "");

  const tagExists =
    runGit(["rev-parse", "--verify", "--quiet", `refs/tags/${currentTag}`]).status === 0;
  const targetRef = tagExists ? currentTag : "HEAD";
  const previousTag = cli.prevTag ?? findPreviousVersionTag(targetRef, currentTag);
  const commits = collectCommitsBetween(previousTag, targetRef);
  const repoUrl = resolveRepoUrl();

  const notes = buildReleaseNotes({
    version,
    currentTag,
    previousTag,
    commits,
    repoUrl,
  });

  if (cli.out) {
    const outPath = path.resolve(projectRoot, cli.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, notes, "utf-8");
    console.log(
      `Generated release notes for ${currentTag} (prev: ${previousTag ?? "none"}, ${commits.length} commits) -> ${cli.out}`,
    );
  } else {
    process.stdout.write(notes);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  main();
}
