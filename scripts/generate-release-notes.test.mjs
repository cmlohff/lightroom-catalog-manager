import { describe, expect, it } from "vitest";
import { buildReleaseNotes, formatCommitBullet, parseCommit } from "./generate-release-notes.mjs";

describe("generate-release-notes", () => {
  it("categorizes conventional commits and filters release bump commits", () => {
    expect(parseCommit("26a334f", "feat: add opt-in System Tray Mode")).toEqual({
      hash: "26a334f",
      category: "feat",
      scope: null,
      description: "Add opt-in System Tray Mode",
      breaking: false,
    });

    expect(parseCommit("b55f631", "fix(ui): eliminate TopBar scrollbars")).toEqual({
      hash: "b55f631",
      category: "fix",
      scope: "ui",
      description: "Eliminate TopBar scrollbars",
      breaking: false,
    });

    expect(parseCommit("abc1234", "feat(api)!: replace legacy IPC channel")).toEqual({
      hash: "abc1234",
      category: "breaking",
      scope: "api",
      description: "Replace legacy IPC channel",
      breaking: true,
    });

    expect(parseCommit("77c40f8", "chore: release v1.10.1")).toBeNull();
    expect(parseCommit("8211b67", "chore: bump version to 1.8.6")).toBeNull();
  });

  it("formats commit bullets with optional scope and short hash", () => {
    expect(
      formatCommitBullet({
        hash: "b55f631",
        scope: "ui",
        description: "Eliminate TopBar scrollbars",
      }),
    ).toBe("- **ui:** Eliminate TopBar scrollbars (`b55f631`)");

    expect(
      formatCommitBullet({
        hash: "26a334f",
        scope: null,
        description: "Add System Tray Mode",
      }),
    ).toBe("- Add System Tray Mode (`26a334f`)");
  });

  it("builds grouped markdown with compare link and versioned download names", () => {
    const markdown = buildReleaseNotes({
      version: "1.10.1",
      currentTag: "v1.10.1",
      previousTag: "v1.10.0",
      repoUrl: "https://github.com/cmlohff/lightroom-catalog-manager",
      commits: [
        { hash: "77c40f8", subject: "chore: release v1.10.1" },
        { hash: "b55f631", subject: "fix(ui): eliminate TopBar and SettingsModal scrollbars" },
        { hash: "0e7d010", subject: "ci: pin read-only token permissions" },
      ],
    });

    expect(markdown).toContain("## What's Changed");
    expect(markdown).toContain("### Bug Fixes");
    expect(markdown).toContain(
      "- **ui:** Eliminate TopBar and SettingsModal scrollbars (`b55f631`)",
    );
    expect(markdown).toContain("### Documentation, CI & Maintenance");
    expect(markdown).toContain("- Pin read-only token permissions (`0e7d010`)");
    expect(markdown).not.toContain("### Features");
    expect(markdown).not.toContain("chore: release");
    expect(markdown).toContain(
      "**Full Changelog**: https://github.com/cmlohff/lightroom-catalog-manager/compare/v1.10.0...v1.10.1",
    );
    expect(markdown).toContain("`Lightroom.Catalog.Manager_1.10.1_x64-setup.exe`");
    expect(markdown).toContain("`lightroom-catalog-manager_1.10.1.exe`");
  });

  it("falls back cleanly when there are no non-release commits", () => {
    const markdown = buildReleaseNotes({
      version: "1.10.2",
      currentTag: "v1.10.2",
      previousTag: "v1.10.1",
      repoUrl: "https://github.com/cmlohff/lightroom-catalog-manager",
      commits: [{ hash: "1111111", subject: "chore: release v1.10.2" }],
    });

    expect(markdown).toContain("- Maintenance release.");
  });
});
