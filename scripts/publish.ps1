<#
.SYNOPSIS
    Builds and publishes Lightroom Catalog Manager executable to C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager.
.DESCRIPTION
    Compiles the frontend with Vite, runs Tauri release build, and copies the resulting .exe
    to C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager (or a fallback folder if unavailable).
.PARAMETER TargetDir
    Destination path for the published executable (default: C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager).
.PARAMETER SkipBuild
    Skip compilation and publish the existing release binary.
.PARAMETER Bundle
    Build installers (NSIS/MSI) in addition to the standalone executable.
#>
param(
    [string]$TargetDir = "C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager",
    [switch]$SkipBuild,
    [switch]$Bundle
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$ProjectRoot = Resolve-Path "$ScriptDir\.."

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host " Lightroom Catalog Manager — Publish" -ForegroundColor Cyan
Write-Host "========================================`n" -ForegroundColor Cyan

# 1. Compile
if (-not $SkipBuild) {
    Write-Host "==> [1/3] Building frontend assets..." -ForegroundColor Yellow
    Push-Location $ProjectRoot
    try {
        npm run build:frontend
    } finally {
        Pop-Location
    }

    Write-Host "`n==> [2/3] Compiling release executable via Tauri CLI..." -ForegroundColor Yellow
    Push-Location $ProjectRoot
    try {
        if ($Bundle) {
            npx tauri build
        } else {
            npx tauri build --no-bundle
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "==> Skipping compilation (-SkipBuild specified)..." -ForegroundColor Yellow
}

# 2. Check binary and extract version
$PackageJson = Get-Content "$ProjectRoot\package.json" -Raw | ConvertFrom-Json
$Version = $PackageJson.version
$PublishedExeName = "lightroom-catalog-manager_$Version.exe"

$ReleaseDir = "$ProjectRoot\src-tauri\target\release"
$SourceExe = "$ReleaseDir\lightroom-catalog-manager.exe"

if (-not (Test-Path $SourceExe)) {
    Write-Error "Compiled executable not found at: $SourceExe"
    exit 1
}

# 3. Validate Destination
Write-Host "`n==> [3/3] Publishing executable..." -ForegroundColor Yellow
$ActiveTarget = $TargetDir

try {
    if (-not (Test-Path $ActiveTarget)) {
        New-Item -ItemType Directory -Path $ActiveTarget -Force | Out-Null
    }
    # Test write permission
    $TestFile = Join-Path $ActiveTarget ".write-test-$([Guid]::NewGuid().ToString('N'))"
    Set-Content -Path $TestFile -Value "ok"
    Remove-Item -Path $TestFile -Force
} catch {
    Write-Warning "Failed to write to $TargetDir ($($_.Exception.Message))"
    $ActiveTarget = "$ProjectRoot\published"
    Write-Warning "Falling back to local directory: $ActiveTarget"
    if (-not (Test-Path $ActiveTarget)) {
        New-Item -ItemType Directory -Path $ActiveTarget -Force | Out-Null
    }
}

# 4. Copy Executable
$DestExe = Join-Path $ActiveTarget $PublishedExeName
Copy-Item -Path $SourceExe -Destination $DestExe -Force

$ExeItem = Get-Item $DestExe
$Hash = (Get-FileHash -Path $DestExe -Algorithm SHA256).Hash

Write-Host "`n========================================" -ForegroundColor Green
Write-Host " Publication Succeeded!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host "Published Location: $ActiveTarget"
Write-Host " - File:   $($ExeItem.Name)"
Write-Host "   Size:   $([math]::Round($ExeItem.Length / 1MB, 2)) MB ($($ExeItem.Length) bytes)"
Write-Host "   SHA256: $Hash"
Write-Host "========================================`n"
