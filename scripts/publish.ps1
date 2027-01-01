<#
.SYNOPSIS
    Builds and publishes Lightroom Catalog Manager via scripts/publish.mjs.
.DESCRIPTION
    Thin PowerShell wrapper around scripts/publish.mjs so version bumping across
    package.json, tauri.conf.json, and Cargo.toml stays strictly in sync.
    Publish destination resolves in order: -Out / -TargetDir, $env:LCM_PUBLISH_DIR,
    or ./published/ if unset or unreachable.
.PARAMETER Out
    Destination directory for the published executable (alias: -TargetDir).
.PARAMETER Bump
    Semantic version bump: patch (default), minor, major, or none.
.PARAMETER SkipBuild
    Skip compilation and publish the existing release binary.
.PARAMETER Bundle
    Build installers (NSIS/MSI) in addition to the standalone executable.
.PARAMETER AllowDirty
    Allow publishing even when the Git working tree has uncommitted changes.
.PARAMETER SkipVerify
    Skip the pre-flight verification suite.
#>
param(
    [Alias("TargetDir")]
    [string]$Out = "",
    [ValidateSet("patch", "minor", "major", "none")]
    [string]$Bump = "patch",
    [switch]$SkipBuild,
    [switch]$Bundle,
    [switch]$AllowDirty,
    [switch]$SkipVerify
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$ProjectRoot = Resolve-Path "$ScriptDir\.."

$nodeArgs = @("$ProjectRoot\scripts\publish.mjs")

if (-not [string]::IsNullOrWhiteSpace($Out)) {
    $nodeArgs += @("--out", $Out)
}
if ($Bump -eq "none") {
    $nodeArgs += "--no-bump"
} else {
    $nodeArgs += "--$Bump"
}
if ($SkipBuild) {
    $nodeArgs += "--no-build"
}
if ($Bundle) {
    $nodeArgs += "--bundle"
}
if ($AllowDirty) {
    $nodeArgs += "--allow-dirty"
}
if ($SkipVerify) {
    $nodeArgs += "--skip-verify"
}

& node @nodeArgs
exit $LASTEXITCODE
