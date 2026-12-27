<#
.SYNOPSIS
  Prepare self-contained payload directory (packaging/stage) for the Windows Tauri 2 installer.
.DESCRIPTION
  Copies backend, studio-preview frontend, vendor inference sources, FFmpeg binaries,
  and optionally portable Python CUDA runtimes (py-core + py-tts + py-rvc) while excluding
  caches, tests, and multi-GB model weights (downloaded on demand via ModelScope/HF).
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
$StageDir = Join-Path $PSScriptRoot "stage"

Write-Host "[1/5] Cleaning staging directory: $StageDir"
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

function Copy-CleanTree {
  param([string]$Src, [string]$Dst, [string[]]$ExcludeDirs = @("__pycache__", ".git", ".venv", ".pytest_cache", "node_modules"))
  if (-not (Test-Path $Src)) { return }
  New-Item -ItemType Directory -Force -Path $Dst | Out-Null
  $xdArgs = @()
  foreach ($d in $ExcludeDirs) { $xdArgs += $d }
  & robocopy $Src $Dst /E /NFL /NDL /NJH /NJS /NC /NS /XD $xdArgs /XF "*.pyc" "*.pyo" "*.log" | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE): $Src -> $Dst" }
}

Write-Host "[2/5] Staging backend & built React frontend (frontend/dist)"
Copy-CleanTree -Src (Join-Path $RepoRoot "backend") -Dst (Join-Path $StageDir "backend") -ExcludeDirs @("__pycache__", ".venv", "vendor", "tests")
$frontendDist = Join-Path $RepoRoot "frontend\dist"
if (-not (Test-Path (Join-Path $frontendDist "index.html"))) {
  throw "frontend/dist/index.html not found. Run Vite build inside frontend/ first."
}
Copy-CleanTree -Src $frontendDist -Dst (Join-Path $StageDir "frontend")

Write-Host "[3/5] Staging vendor inference sources (Seed-VC & CosyVoice)"
$cosySrc = Join-Path $RepoRoot "backend\vendor\cosyvoice"
if (Test-Path $cosySrc) {
  Copy-CleanTree -Src $cosySrc -Dst (Join-Path $StageDir "vendor\cosyvoice") -ExcludeDirs @("__pycache__", ".git", ".venv", "pretrained_models", "asset", "examples")
}
if (-not $SeedVcSourceDir) {
  $candidates = @(
    $env:SONG_VOICE_SEED_VC_SOURCE,
    (Join-Path $RepoRoot "vendor\seed-vc"),
    (Join-Path $RepoRoot "backend\vendor\seed-vc")
  ) | Where-Object { $_ }
  foreach ($c in $candidates) {
    if (Test-Path (Join-Path $c "inference.py")) { $SeedVcSourceDir = $c; break }
  }
}
if ($SeedVcSourceDir -and (Test-Path $SeedVcSourceDir)) {
  Write-Host "  - Seed-VC source: $SeedVcSourceDir"
  Copy-CleanTree -Src $SeedVcSourceDir -Dst (Join-Path $StageDir "vendor\seed-vc") -ExcludeDirs @("__pycache__", ".git", ".venv", "examples", "runs", "checkpoints")
} else {
  Write-Warning "Seed-VC source directory not found. Pass -SeedVcSourceDir to include it."
}

Write-Host "[4/5] Staging FFmpeg binaries"
if (-not $FfmpegBinDir) {
  $ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($ff) { $FfmpegBinDir = Split-Path -Parent $ff.Source }
}
if ($FfmpegBinDir -and (Test-Path (Join-Path $FfmpegBinDir "ffmpeg.exe"))) {
  $ffDst = Join-Path $StageDir "ffmpeg"
  New-Item -ItemType Directory -Force -Path $ffDst | Out-Null
  Get-ChildItem -Path $FfmpegBinDir -Include "ffmpeg.exe","ffprobe.exe","*.dll" -File -Recurse -Depth 1 | ForEach-Object {
    Copy-Item $_.FullName -Destination $ffDst -Force
  }
  Write-Host "  - Bundled FFmpeg from: $FfmpegBinDir"
} else {
  Write-Warning "ffmpeg.exe not found; pass -FfmpegBinDir to bundle FFmpeg."
}

Write-Host "[5/5] Staging portable Python CUDA runtimes"
if ($SkipPythonRuntimes) {
  Write-Host "  - Skipped (-SkipPythonRuntimes set)."
} else {
  if ($PythonCoreDir -and (Test-Path $PythonCoreDir)) {
    Write-Host "  - Copying py-core from $PythonCoreDir ..."
    Copy-CleanTree -Src $PythonCoreDir -Dst (Join-Path $StageDir "runtime\py-core") -ExcludeDirs @("__pycache__", "tests", "test", "pip", "setuptools", "wheel")
  } else {
    Write-Warning "PythonCoreDir not provided. For a standalone installer, pass -PythonCoreDir <portable-cuda-python-dir>."
  }
  if ($PythonTtsDir -and (Test-Path $PythonTtsDir)) {
    Write-Host "  - Copying py-tts from $PythonTtsDir ..."
    Copy-CleanTree -Src $PythonTtsDir -Dst (Join-Path $StageDir "runtime\py-tts") -ExcludeDirs @("__pycache__", "tests", "test", "pip", "setuptools", "wheel")
  } else {
    Write-Warning "PythonTtsDir not provided. Pass -PythonTtsDir <portable-cosyvoice-python-dir> for offline CosyVoice3 support."
  }
  if ($PythonRvcDir -and (Test-Path $PythonRvcDir)) {
    Write-Host "  - Copying py-rvc from $PythonRvcDir ..."
    Copy-CleanTree -Src $PythonRvcDir -Dst (Join-Path $StageDir "runtime\py-rvc") -ExcludeDirs @("__pycache__", "tests", "test", "pip", "setuptools", "wheel")
  } else {
    Write-Warning "PythonRvcDir not provided. Pass -PythonRvcDir <portable-rvc-python-dir> for offline RVC support."
  }
}

$totalBytes = (Get-ChildItem -Path $StageDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
$totalMb = [math]::Round($totalBytes / 1MB, 1)
Write-Host "[DONE] Staging complete: $StageDir ($totalMb MB)"
