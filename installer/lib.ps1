# Raccoon Studio installer - shared progress/log helpers (mirror of lib.sh).
if (-not $env:RACCOON_ROOT) { $env:RACCOON_ROOT = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
# Started from a PowerShell 7 window, Windows PowerShell 5.1 inherits pwsh's PSModulePath and auto-loads pwsh's
# modules: its Expand-Archive then fails ("ExtractToDirectory ... 3 arguments"), which left buffalo_l empty and every
# face swap without a detector (2.2.0 release test, 2026-12-18). Back to 5.1's own module folders.
if ($PSVersionTable.PSVersion.Major -lt 6) {
    $env:PSModulePath = (@((Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'WindowsPowerShell\Modules'),
        [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine')) | Where-Object { $_ }) -join ';'
}
$script:LogFile = if ($env:LOG_FILE) { $env:LOG_FILE } else { Join-Path $env:RACCOON_ROOT ("logs/install-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss')) }
function Write-RsLog([string]$m) { $d = Split-Path $script:LogFile; if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }; Add-Content -Path $script:LogFile -Value ("{0} {1}" -f (Get-Date -Format 'HH:mm:ss'), $m) -ErrorAction SilentlyContinue }
function Emit-Progress([int]$step,[int]$total,[string]$msg) { $p=[int]($step*100/$total); Write-Output "PROGRESS|$step|$total|$p|$msg"; Write-RsLog "[STEP $step/$total] $msg" }
function Emit-Warn([string]$m){ Write-Output "WARN|$m"; Write-RsLog "[WARN] $m" }
function Emit-Done([string]$v){ Write-Output "DONE|$v"; Write-RsLog "[DONE] $v" }
function Emit-Fail([string]$v,[string]$m){ Write-Output "FAIL|$v|$m"; Write-RsLog "[FAIL] ${v}: $m" }

# Pinned upstream revision for a dependency, or '' when unpinned (caller then
# follows the default branch). See installer/pinned-versions.txt for why.
function Get-PinnedRev([string]$Name) {
    $file = Join-Path $env:RACCOON_ROOT 'installer/pinned-versions.txt'
    if (-not (Test-Path $file)) { return '' }
    foreach ($line in (Get-Content $file)) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#')) { continue }
        $parts = $t -split '\s+', 2
        if ($parts[0] -eq $Name) { return $parts[1].Trim() }
    }
    return ''
}

# --- SageAttention (optional extra) -----------------------------------------
# INT8 attention kernels. Optional because it is 190 MB on disk for a speed-up
# that only video really feels, and because it is NVIDIA-only.
#
# Pinned to a woct0rdho build rather than PyPI's `sageattention`: PyPI ships
# source that needs CUDA toolkit + MSVC to compile, which no end user has. These
# are prebuilt.
#
# PIN THE .postN, not just the version. post6 exists because earlier builds had
# an out-of-bounds bug that produced black or noise output - a silent wrong-image
# failure, the worst kind to ship.
#
# One wheel covers every card we support: it is ABI3 (cp310-abi3, so any Python
# >=3.10) and built against the libtorch stable ABI, hence "torch2.10.0andhigher"
# - which is what makes it survive torch moving under it. That matters here
# because the CUDA install line is deliberately unpinned (`uv pip install torch
# --extra-index-url .../cu128`), so the torch minor drifts with whatever that
# index serves. Kernel coverage: sm_86 (RTX 30xx, INT8 QK + FP16 PV), sm_89
# (40xx) and sm_120 (50xx) both INT8 + FP8.
$script:SageWheelUrl = 'https://github.com/woct0rdho/SageAttention/releases/download/v2.2.0-windows.post6/sageattention-2.2.0%2Bcu128torch2.10.0andhigher.post6-cp310-abi3-win_amd64.whl'
# SageAttention 2's CUDA kernels are reached through Triton, so this is a hard
# dependency and not a nice-to-have. A sageattention that imports while triton
# does not is WORSE than neither being present: ComfyUI re-raises rather than
# exiting, so --use-sage-attention takes the whole launch down. reserve-vram.py
# does a real import for exactly this reason.
$script:SageTritonPkg = 'triton-windows'

# True when the first NVIDIA card can use SageAttention's kernels: RTX 30 series and
# newer (compute capability 8.0+). Only then is "yes" the default (owner, 2026-12-19).
function Test-SageCard([string]$Smi = 'nvidia-smi') {
    try {
        $cap = & $Smi --query-gpu=compute_cap --format=csv,noheader 2>$null | Select-Object -First 1
        return ("$cap" -match '^\s*(\d+)\.\d+\s*$') -and ([int]$Matches[1] -ge 8)
    } catch { return $false }
}

# True when sageattention is present in the ComfyUI venv. Reads the dist-info
# directory name like Get-InstalledGpuVendor does - free, and it needs no Python
# process. This answers "has the user opted in", which is what decides whether an
# update reinstalls it; whether it actually WORKS is reserve-vram.py's question,
# asked at launch with a real import.
function Test-SageInstalled {
    $sp = Join-Path $env:RACCOON_ROOT 'comfyui\ComfyUI\.venv\Lib\site-packages'
    if (-not (Test-Path $sp)) { return $false }
    return [bool](Get-ChildItem $sp -Filter 'sageattention-*.dist-info' -Directory -ErrorAction SilentlyContinue |
                  Select-Object -First 1)
}

# --- GPU detection ----------------------------------------------------------
# AMD cards AMD's own Windows ROCm 7.2.1 matrix covers: gfx1100/1101 (discrete
# RDNA3) and gfx1200/1201 (RDNA4). Everything else Radeon - RX 6000/5000
# (RDNA2/RDNA1), Vega, and the Ryzen iGPUs - has NO Windows ROCm support, so we
# refuse instead of installing a stack that cannot work.
#
# Matching on the marketing name is a pre-flight gate only. The authoritative
# check is gcnArchName from torch after install, which the AMD diagnostics report.
function Test-AmdRocmSupported([string]$Name) {
    if (-not $Name) { return $false }
    return ($Name -match '(?i)\bRX\s*(9\d{3}|7\d{3})') -or
           ($Name -match '(?i)\bPRO\s+W7\d{3}')        -or
           ($Name -match '(?i)\bAI\s+PRO\s+R9\d{3}')
}

# AMD ships Windows ROCm for Windows 11 only. Build 22000 is the 10-to-11
# boundary; an unreadable build counts as OK, so a CIM failure can never be the
# reason an install is refused.
function Test-Windows11 {
    $build = 0
    try { $build = [int](Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).BuildNumber } catch {}
    return ($build -eq 0 -or $build -ge 22000)
}

# The acceleration stack the existing venv was built with, read from the torch
# dist-info directory name (torch-2.9.1+rocm7.2.1.dist-info -> amd). Returns
# $null when nothing is installed yet.
#
# This exists so `update` re-runs the installer with the SAME stack: without it,
# an update would reinstall CUDA wheels straight over a working ROCm venv and
# silently break every AMD user. Reading a directory name is free; importing
# torch to ask would cost ~1.5s.
function Get-InstalledGpuVendor {
    $sp = Join-Path $env:RACCOON_ROOT 'comfyui\ComfyUI\.venv\Lib\site-packages'
    if (-not (Test-Path $sp)) { return $null }
    $d = Get-ChildItem $sp -Filter 'torch-*.dist-info' -Directory -ErrorAction SilentlyContinue |
         Select-Object -First 1
    if (-not $d) { return $null }
    if ($d.Name -match 'rocm')     { return 'amd' }
    if ($d.Name -match '\+cu\d')   { return 'nvidia' }
    return 'cpu'
}

# The most capable Radeon adapter present, or $null when there isn't one.
#
# Prefers a ROCm-capable card rather than taking the first match: a Ryzen APU
# exposes an integrated "AMD Radeon(TM) Graphics" adapter alongside any discrete
# card, and enumeration order is not guaranteed. Picking blindly would refuse a
# perfectly good RX 9070 XT on the very common Ryzen + Radeon build.
function Get-AmdAdapterName {
    try {
        $all = @(Get-CimInstance Win32_VideoController -ErrorAction Stop |
                 Where-Object { $_.Name -match '(?i)AMD|Radeon' } |
                 ForEach-Object { $_.Name } | Where-Object { $_ })
        if ($all.Count -eq 0) { return $null }
        foreach ($n in $all) { if (Test-AmdRocmSupported $n) { return $n } }
        return $all[0]   # unsupported, but naming it makes the refusal message useful
    } catch {}
    return $null
}

# start-comfyui.* is generated and gitignored, so `git pull` can never update a
# user's copy. Bump this whenever the generated launcher's *shape* changes (new
# flag, new helper call) and the launcher regenerates itself on next start.
# Tuning values must NOT live in the generated script - see installer/reserve-vram.py.
$script:StartScriptVersion = 2

# True when the generated launcher predates $StartScriptVersion (or is absent).
function Test-StartScriptStale([string]$Path) {
    if (-not (Test-Path $Path)) { return $true }
    $m = Select-String -Path $Path -Pattern 'raccoon-start-version:\s*(\d+)' -ErrorAction SilentlyContinue |
         Select-Object -First 1
    if (-not $m) { return $true }   # pre-versioning script
    return [int]$m.Matches[0].Groups[1].Value -lt $script:StartScriptVersion
}

# ── Which commit the installer last applied ───────────────────────────────────
# `update` has to answer "is the installed state behind the checked-out code?",
# and it used to approximate that with "did my own `git pull` move HEAD". That
# proxy is wrong the moment HEAD moves by any other route - a hand-run
# `git pull` (the documented fallback when a blocked one-liner leaves the button
# unusable), a bootstrap re-run, a manual checkout. The pull then finds nothing
# new, `update` reports "already up to date" forever, and the install is left
# permanently half-applied: new code on disk, old vendored node packs and
# dependencies in ComfyUI.
#
# So record the answer instead of inferring it. Every path that applies an
# install runs install-windows.ps1, which writes this on success, so the file
# means exactly "the tree at this commit has been installed".
$script:InstalledRevFile = '.installed-rev'

# The recorded commit, or '' when there is none (an install predating this file,
# or one whose marker could not be written).
function Get-InstalledRev([string]$Root) {
    if (-not $Root) { return '' }
    $f = Join-Path $Root $script:InstalledRevFile
    if (-not (Test-Path $f)) { return '' }
    try { return ((Get-Content $f -TotalCount 1) -as [string]).Trim() } catch { return '' }
}

# Record HEAD as applied. Best-effort on purpose: failing to write must never
# fail an install that otherwise worked, and the cost of a missing marker is
# only that the next `update` re-runs the installer - safe, since it is
# idempotent. Not written for a dry run, which installed nothing.
function Set-InstalledRev([string]$Root) {
    if (-not $Root) { return }
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $head = @(& git -C $Root rev-parse HEAD 2>$null)[0]
        if ($LASTEXITCODE -eq 0 -and $head) {
            Set-Content -Path (Join-Path $Root $script:InstalledRevFile) `
                        -Value "$head".Trim() -Encoding ASCII -ErrorAction Stop
        }
    } catch {
        Write-RsLog "[install] could not record the installed revision: $_"
    } finally { $ErrorActionPreference = $eap }
}

# Up to 2.2.2, npm 10 could write the app into its own dependencies
# ("raccoon-studio-app": "file:", see the npm step in install-windows.ps1). That
# leaves a tracked file changed, and the next release that touches package.json
# cannot be pulled. Only that exact damage is undone: unlike the lockfile this
# file is written by hand, so any other edit in it belongs to somebody.
function Restore-AppPackageJson([string]$Root) {
    $pkg = Join-Path $Root 'app\package.json'
    if (-not (Test-Path -LiteralPath (Join-Path $Root '.git')) -or -not (Test-Path -LiteralPath $pkg)) { return }
    if ((Get-Content -LiteralPath $pkg -Raw) -notmatch '"raccoon-studio-app"\s*:\s*"file:') { return }
    & git -C $Root checkout -q -- app/package.json
    Write-RsLog '[git] restored app/package.json (npm had added the app to its own dependencies)'
}

# Write the generated launcher. Deliberately a stub: it holds no flags and no
# tuning, so a shape bump should never be needed again. `&` runs the core script
# in this same process, keeping the python child in the same process tree that
# stop.ps1's process-group kill relies on.
function Write-StartComfyStub([string]$Path) {
    Set-Content $Path -Encoding UTF8 -Value @"
# Raccoon Studio - Start ComfyUI
# raccoon-start-version: $script:StartScriptVersion
# Generated stub. All logic lives in installer\start-comfyui-core.ps1, which is
# tracked so ``git pull`` updates it. Safe to delete - rebuilt on next launch.
`$Root = Split-Path -Parent `$MyInvocation.MyCommand.Path
& (Join-Path `$Root 'installer\start-comfyui-core.ps1')
"@
}
