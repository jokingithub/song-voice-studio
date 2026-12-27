<#
.SYNOPSIS
  Build the standalone Windows NSIS installer for 声音研究中心 (Tauri 2).
#>
param(
  [string]$PythonCoreDir = "",
  [string]$PythonTtsDir = "",
  [string]$PythonRvcDir = "",
  [string]$SeedVcSourceDir = "",
  [string]$FfmpegBinDir = "",
  [switch]$SkipPythonRuntimes
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = Join-Path $RepoRoot "apps\desktop"

Write-Host "=== 声音研究中心 · Windows 独立安装包构建流水线 ==="

$missing = @()
foreach ($tool in @("cargo", "rustc", "node")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $missing += $tool }
}
if ($missing.Count -gt 0) {
  Write-Error "缺少构建工具：$($missing -join ', ')。请先安装 Rust (https://rustup.rs) 与 Node.js LTS (https://nodejs.org)，重启终端后重试。"
  exit 1
}

# 1. Build React frontend (frontend/dist)
Write-Host "[0/3] Building React frontend (tsc + vite build)"
Push-Location (Join-Path $RepoRoot "frontend")
try {
  node .\node_modules\typescript\bin\tsc -b
  node .\node_modules\vite\bin\vite.js build
} finally {
  Pop-Location
}

# 2. Generate desktop icons from frontend/public/assets/brand-logo.jpg
python (Join-Path $PSScriptRoot "generate_icons.py")

# 3. Prepare staging payload
& (Join-Path $PSScriptRoot "prepare_payload.ps1") `
  -PythonCoreDir $PythonCoreDir `
  -PythonTtsDir $PythonTtsDir `
  -PythonRvcDir $PythonRvcDir `
  -SeedVcSourceDir $SeedVcSourceDir `
  -FfmpegBinDir $FfmpegBinDir `
  -SkipPythonRuntimes:$SkipPythonRuntimes

# 3. Install Tauri CLI & build NSIS installer
Push-Location $DesktopDir
try {
  if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    pnpm install
    pnpm run build:nsis
  } else {
    npm install
    npm run build:nsis
  }
} finally {
  Pop-Location
}

$nsisDir = Join-Path $DesktopDir "src-tauri\target\release\bundle\nsis"
if (Test-Path $nsisDir) {
  Get-ChildItem -Path $nsisDir -Filter "*.exe" | ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
    $mb = [math]::Round($_.Length / 1MB, 1)
    Write-Host "[OK] 安装包已生成：$($_.FullName) ($mb MB)"
    Write-Host "     SHA256: $hash"
  }
}
