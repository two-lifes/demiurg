param(
  [switch]$CompileOnly,
  [switch]$FlashOnly,
  [string]$Port = 'COM5',
  [int]$Baud = 460800
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$marauderRepo = Join-Path $repoRoot 'add_repos\ESP32Marauder'
$sketchPath = Join-Path $marauderRepo 'esp32_marauder'

$baseTools = Join-Path $env:LOCALAPPDATA 'Demiurg\esp32-tools'
$arduinoCli = Join-Path $baseTools 'arduino-cli.exe'
$esptoolDir = Join-Path $baseTools 'venv\Scripts'
$esptoolPy  = Join-Path $esptoolDir 'esptool.exe'
$rv32Dir    = Join-Path $baseTools 'data\packages\esp32\tools\esp-rv32\2512'

$marauderTools = Join-Path $env:LOCALAPPDATA 'Demiurg\marauder-tools'
$configFile = Join-Path $marauderTools 'arduino-cli.yaml'
$libsDir    = Join-Path $marauderTools 'sketchbook\libraries'
$espLibsDir = Join-Path $marauderTools 'data\packages\esp32\tools\esp32-arduino-libs\idf-release_v5.5-8410210c-v2'
$buildPath  = Join-Path $marauderTools 'build\demiurg-marauder'

if (-not (Test-Path $configFile)) {
  throw "Toolchain not initialized. Run setup-toolchain.ps1 first."
}

if (-not $FlashOnly) {
  # Always re-sync User_Setup_demiurg.h before compile so edits take effect immediately.
  $tftDir = Join-Path $libsDir 'TFT_eSPI'
  Copy-Item -Path (Join-Path $marauderRepo 'User_Setup_demiurg.h') -Destination $tftDir -Force
  Copy-Item -Path (Join-Path $marauderRepo 'User_Setup_Select.h') -Destination $tftDir -Force
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $selectPath = Join-Path $tftDir 'User_Setup_Select.h'
  $selectContent = [System.IO.File]::ReadAllText($selectPath).TrimStart([char]0xFEFF)
  $selectContent = $selectContent -replace '//#include <User_Setup_demiurg\.h>', '#include <User_Setup_demiurg.h>'
  [System.IO.File]::WriteAllText($selectPath, $selectContent, $utf8NoBom)

  $fqbn = 'esp32:esp32:esp32c5:FlashSize=16M,PartitionScheme=custom,PSRAM=disabled'

  Write-Host "==> Compiling DEMIURG_MARAUDER ($fqbn, 32MB flash + LittleFS)..."
  & $arduinoCli compile `
    --config-file $configFile `
    --fqbn $fqbn `
    --warnings none `
    --build-property "runtime.tools.esptool_py.path=$esptoolDir" `
    --build-property "runtime.tools.esp-rv32.path=$rv32Dir" `
    --build-property "runtime.tools.esp32-arduino-libs.path=$espLibsDir" `
    --build-property "build.flash_size=32MB" `
    --build-property "upload.maximum_size=4194304" `
    --build-property "compiler.cpp.extra_flags=-DDEMIURG_MARAUDER" `
    --build-path $buildPath `
    --jobs 4 `
    $sketchPath

  if ($LASTEXITCODE -ne 0) {
    throw 'DEMIURG_MARAUDER compile failed'
  }

  Write-Host "==> Build succeeded! Artifacts in: $buildPath"
  Get-ChildItem -Path $buildPath -Filter '*.bin' | Select-Object Name, Length | Format-Table -AutoSize
}

if ($CompileOnly) {
  exit 0
}

$bootloader = Join-Path $buildPath 'esp32_marauder.ino.bootloader.bin'
$partitions = Join-Path $buildPath 'esp32_marauder.ino.partitions.bin'
$appBin     = Join-Path $buildPath 'esp32_marauder.ino.bin'
$bootApp0   = Get-ChildItem -Path (Join-Path $marauderTools 'data\packages\esp32\hardware\esp32') -Filter 'boot_app0.bin' -Recurse | Select-Object -First 1 -ExpandProperty FullName

foreach ($f in @($bootloader, $partitions, $appBin, $bootApp0)) {
  if (-not $f -or -not (Test-Path $f)) {
    throw "Missing flash artifact: $f"
  }
}

Write-Host "==> Flashing DEMIURG_MARAUDER to $Port at $Baud baud..."
& $esptoolPy --chip esp32c5 --port $Port --baud $Baud --before default-reset --after hard-reset write-flash -z `
  --flash-mode dio --flash-freq 40m --flash-size detect `
  0x2000 $bootloader `
  0x8000 $partitions `
  0xe000 $bootApp0 `
  0x10000 $appBin

if ($LASTEXITCODE -ne 0) {
  throw 'Flashing failed'
}

Write-Host '==> Flashing complete!'
