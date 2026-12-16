<#
.SYNOPSIS
  Bootstraps a fresh Windows PC for the Demiurg repository.

.DESCRIPTION
  Sets up all machine-local toolchains and ignored dependencies required to build,
  flash, and run Demiurg tools:
    1. %LOCALAPPDATA%\Demiurg\esp32-tools
       - arduino-cli 1.6.0
       - esp-rv32 (2512 / GCC 15.2.0) RISC-V toolchain for ESP32-C5
       - esp32 core 4.0.0 + esp32c5-libs 4.0.0 (for demiurg-diagnostics & tests)
       - Python venv with esptool, pyserial, websockets (for flashing & Demiurg Bridge)
    2. add_repos\ESP32Marauder
       - Clones justcallmekoko/ESP32Marauder at pinned base commit d693a13 (v1.21.1)
       - Creates/checks out local branch 'demiurg'
       - Applies firmware\demiurg-marauder\demiurg-marauder.patch
    3. %LOCALAPPDATA%\Demiurg\marauder-tools
       - Runs firmware\demiurg-marauder\setup-toolchain.ps1 (esp32@3.3.4 + libraries)
    4. tools\demiurg-studio
       - Installs npm dependencies if Node.js/npm is available

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\scripts\bootstrap-pc.ps1
#>
param(
  [switch]$SkipMarauderTools,
  [switch]$SkipDiagnosticsCore,
  [switch]$SkipStudio,
  [switch]$ForceReapplyPatch
)

$ErrorActionPreference = 'Stop'

$repoRoot    = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$baseTools   = Join-Path $env:LOCALAPPDATA 'Demiurg\esp32-tools'
$dataDir     = Join-Path $baseTools 'data'
$dlDir       = Join-Path $baseTools 'downloads'
$sketchDir   = Join-Path $baseTools 'sketchbook'
$venvDir     = Join-Path $baseTools 'venv'
$arduinoCli  = Join-Path $baseTools 'arduino-cli.exe'
$configFile  = Join-Path $baseTools 'arduino-cli.yaml'

$marauderUrl  = 'https://github.com/justcallmekoko/ESP32Marauder.git'
$marauderBase = 'd693a13' # upstream tag v1.21.1
$marauderRepo = Join-Path $repoRoot 'add_repos\ESP32Marauder'
$patchFile    = Join-Path $repoRoot 'firmware\demiurg-marauder\demiurg-marauder.patch'
$setupScript  = Join-Path $repoRoot 'firmware\demiurg-marauder\setup-toolchain.ps1'
$studioDir    = Join-Path $repoRoot 'tools\demiurg-studio'

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Require-Command([string]$Name, [string]$Hint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required tool '$Name' not found in PATH. $Hint"
  }
}

function Download-File([string]$Url, [string]$OutPath, [long]$MinBytes = 1024) {
  if ((Test-Path $OutPath) -and ((Get-Item $OutPath).Length -ge $MinBytes)) {
    Write-Host "    Using cached $(Split-Path -Leaf $OutPath)"
    return
  }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutPath) | Out-Null
  Write-Host "    Downloading $Url ..."
  & curl.exe -L --fail --retry 5 --retry-delay 3 -C - -o $OutPath $Url
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to download $Url"
  }
}

function Extract-SingleRootZip([string]$ZipPath, [string]$TargetDir, [string]$MarkerRelPath) {
  if (Test-Path (Join-Path $TargetDir $MarkerRelPath)) {
    Write-Host "    Already extracted: $TargetDir"
    return
  }
  $tmpDir = Join-Path $baseTools ("tmp-extract-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  try {
    New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
    Write-Host "    Extracting $(Split-Path -Leaf $ZipPath)..."
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $tmpDir)
    $inner = Get-ChildItem -Path $tmpDir -Directory | Select-Object -First 1
    if (-not $inner) { throw "Unexpected archive layout in $ZipPath (expected single root folder)" }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $TargetDir) | Out-Null
    if (Test-Path $TargetDir) { Remove-Item -Recurse -Force $TargetDir }
    Move-Item -Path $inner.FullName -Destination $TargetDir
  } finally {
    if (Test-Path $tmpDir) { Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue }
  }
}

Write-Host '=== Demiurg PC Bootstrap ==='
Require-Command 'git' 'Install Git for Windows.'
Require-Command 'curl.exe' 'curl.exe is built into Windows 10/11.'

$pyCmd = $null
if (Get-Command 'python' -ErrorAction SilentlyContinue) { $pyCmd = 'python' }
elseif (Get-Command 'py' -ErrorAction SilentlyContinue) { $pyCmd = 'py' }
else { throw 'Python 3 not found in PATH. Install Python 3.10+ first.' }

# ------------------------------------------------------------------------------
# 1. Base esp32-tools (%LOCALAPPDATA%\Demiurg\esp32-tools)
# ------------------------------------------------------------------------------
Write-Host "`n[1/4] Setting up esp32-tools in $baseTools ..."
New-Item -ItemType Directory -Force -Path $baseTools, $dataDir, $dlDir, $sketchDir | Out-Null

# 1a. arduino-cli 1.6.0
if (-not (Test-Path $arduinoCli)) {
  $cliZip = Join-Path $dlDir 'arduino-cli_1.6.0_Windows_64bit.zip'
  Download-File 'https://github.com/arduino/arduino-cli/releases/download/v1.6.0/arduino-cli_1.6.0_Windows_64bit.zip' $cliZip 5000000
  $tmpCli = Join-Path $baseTools 'tmp-cli'
  if (Test-Path $tmpCli) { Remove-Item -Recurse -Force $tmpCli }
  [System.IO.Compression.ZipFile]::ExtractToDirectory($cliZip, $tmpCli)
  Copy-Item -Path (Join-Path $tmpCli 'arduino-cli.exe') -Destination $arduinoCli -Force
  Remove-Item -Recurse -Force $tmpCli
} else {
  Write-Host '    arduino-cli.exe already present.'
}

# 1b. arduino-cli.yaml
$yaml = @"
directories:
  data: '$dataDir'
  downloads: '$dlDir'
  user: '$sketchDir'
board_manager:
  additional_urls:
    - https://espressif.github.io/arduino-esp32/package_esp32_index.json
"@
[System.IO.File]::WriteAllText($configFile, $yaml, $utf8NoBom)

# 1c. RISC-V toolchain esp-rv32/2512 (required by BOTH diagnostics and Marauder)
$rv32Target = Join-Path $dataDir 'packages\esp32\tools\esp-rv32\2512'
if (-not (Test-Path (Join-Path $rv32Target 'bin\riscv32-esp-elf-gcc.exe'))) {
  $rv32Zip = Join-Path $dlDir 'riscv32-esp-elf-15.2.0_20251204-x86_64-w64-mingw32.zip'
  Download-File 'https://github.com/espressif/crosstool-NG/releases/download/esp-15.2.0_20251204/riscv32-esp-elf-15.2.0_20251204-x86_64-w64-mingw32.zip' $rv32Zip 100000000
  Extract-SingleRootZip $rv32Zip $rv32Target 'bin\riscv32-esp-elf-gcc.exe'
} else {
  Write-Host '    esp-rv32 (2512) already present.'
}

# 1d. Optional esp32@4.0.0 core + esp32c5-libs@4.0.0 (for demiurg-diagnostics & firmware/tests)
if (-not $SkipDiagnosticsCore) {
  $core4Target = Join-Path $dataDir 'packages\esp32\hardware\esp32\4.0.0'
  if (-not (Test-Path (Join-Path $core4Target 'platform.txt'))) {
    $core4Zip = Join-Path $dlDir 'esp32-core-4.0.0.zip'
    Download-File 'https://github.com/espressif/arduino-esp32/releases/download/4.0.0/esp32-core-4.0.0.zip' $core4Zip 20000000
    Extract-SingleRootZip $core4Zip $core4Target 'platform.txt'
  } else {
    Write-Host '    esp32 core 4.0.0 already present.'
  }

  $libs4Target = Join-Path $dataDir 'packages\esp32\tools\esp32c5-libs\4.0.0'
  if (-not (Test-Path (Join-Path $libs4Target 'flags\cpp_flags'))) {
    $libs4Zip = Join-Path $dlDir 'esp32c5-libs-4.0.0.zip'
    Download-File 'https://github.com/espressif/arduino-esp32/releases/download/4.0.0/esp32c5-libs-4.0.0.zip' $libs4Zip 20000000
    Extract-SingleRootZip $libs4Zip $libs4Target 'flags\cpp_flags'
  } else {
    Write-Host '    esp32c5-libs 4.0.0 already present.'
  }
}

# 1e. Python venv (esptool + pyserial + websockets)
$venvPython = Join-Path $venvDir 'Scripts\python.exe'
if (-not (Test-Path $venvPython)) {
  Write-Host '    Creating Python venv...'
  if ($pyCmd -eq 'py') { & py -3 -m venv $venvDir } else { & python -m venv $venvDir }
  if ($LASTEXITCODE -ne 0) { throw 'Failed to create Python venv.' }
}
Write-Host '    Ensuring Python packages (esptool, pyserial, websockets)...'
& $venvPython -m pip install --upgrade --quiet esptool pyserial websockets
if ($LASTEXITCODE -ne 0) { throw 'Failed to install Python packages into venv.' }

# ------------------------------------------------------------------------------
# 2. ESP32Marauder checkout + demiurg-marauder.patch
# ------------------------------------------------------------------------------
Write-Host "`n[2/4] Setting up add_repos\ESP32Marauder (base $marauderBase) ..."
if (-not (Test-Path $patchFile)) { throw "Patch file not found at $patchFile" }

$freshClone = $false
if (-not (Test-Path (Join-Path $marauderRepo '.git'))) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $marauderRepo) | Out-Null
  Write-Host "    Cloning $marauderUrl ..."
  & git clone $marauderUrl $marauderRepo
  if ($LASTEXITCODE -ne 0) { throw 'Failed to clone ESP32Marauder.' }
  $freshClone = $true
}

if ($freshClone -or $ForceReapplyPatch) {
  Write-Host "    Checking out pinned base $marauderBase on branch 'demiurg'..."
  & git -C $marauderRepo reset --hard
  & git -C $marauderRepo clean -fd
  & git -C $marauderRepo checkout -B demiurg $marauderBase
  if ($LASTEXITCODE -ne 0) { throw "Failed to checkout base commit $marauderBase." }

  Write-Host '    Applying firmware\demiurg-marauder\demiurg-marauder.patch ...'
  & git -C $marauderRepo apply --check $patchFile
  if ($LASTEXITCODE -ne 0) { throw 'Patch check failed against base commit.' }
  & git -C $marauderRepo apply $patchFile
  if ($LASTEXITCODE -ne 0) { throw 'Failed to apply demiurg-marauder.patch.' }
  Write-Host '    Patch applied cleanly.'
} else {
  Write-Host '    add_repos\ESP32Marauder already exists (use -ForceReapplyPatch to reset and re-apply patch).'
}

# ------------------------------------------------------------------------------
# 3. Marauder C5 toolchain (%LOCALAPPDATA%\Demiurg\marauder-tools)
# ------------------------------------------------------------------------------
if (-not $SkipMarauderTools) {
  Write-Host "`n[3/4] Running firmware\demiurg-marauder\setup-toolchain.ps1 ..."
  & powershell -ExecutionPolicy Bypass -File $setupScript
  if ($LASTEXITCODE -ne 0) { throw 'setup-toolchain.ps1 failed.' }
} else {
  Write-Host "`n[3/4] Skipped marauder-tools (-SkipMarauderTools)."
}

# ------------------------------------------------------------------------------
# 4. Demiurg Studio dependencies
# ------------------------------------------------------------------------------
if (-not $SkipStudio) {
  Write-Host "`n[4/4] Setting up tools\demiurg-studio ..."
  if (Get-Command 'npm' -ErrorAction SilentlyContinue) {
    if (-not (Test-Path (Join-Path $studioDir 'node_modules'))) {
      Push-Location $studioDir
      try {
        & npm ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed in tools/demiurg-studio.' }
      } finally {
        Pop-Location
      }
    } else {
      Write-Host '    node_modules already present.'
    }
  } else {
    Write-Host '    Node.js/npm not found in PATH — skipping Demiurg Studio install (optional).'
  }
} else {
  Write-Host "`n[4/4] Skipped Demiurg Studio (-SkipStudio)."
}

Write-Host "`n=== Bootstrap complete! ==="
Write-Host 'Next steps:'
Write-Host '  1. Verify build:  powershell -ExecutionPolicy Bypass -File firmware\demiurg-marauder\build-and-flash.ps1 -CompileOnly'
Write-Host '  2. Flash board:   powershell -ExecutionPolicy Bypass -File firmware\demiurg-marauder\build-and-flash.ps1 -Port COM5'
Write-Host '  3. Run Bridge:    tools\demiurg-bridge\Start-Demiurg-Bridge.bat'
Write-Host '  4. Run Studio:    tools\demiurg-studio\DemiurgStudio.bat'
