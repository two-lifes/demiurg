$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$marauderRepo = Join-Path $repoRoot 'add_repos\ESP32Marauder'
$baseTools = Join-Path $env:LOCALAPPDATA 'Demiurg\esp32-tools'
$arduinoCli = Join-Path $baseTools 'arduino-cli.exe'
$rv32Dir = Join-Path $baseTools 'data\packages\esp32\tools\esp-rv32\2512'

$marauderTools = Join-Path $env:LOCALAPPDATA 'Demiurg\marauder-tools'
$dataDir = Join-Path $marauderTools 'data'
$downloadsDir = Join-Path $marauderTools 'downloads'
$pkgDlDir = Join-Path $downloadsDir 'packages'
$sketchDir = Join-Path $marauderTools 'sketchbook'
$libsDir = Join-Path $sketchDir 'libraries'
$configFile = Join-Path $marauderTools 'arduino-cli.yaml'

$coreVer = '3.3.4'
$libsVer = 'idf-release_v5.5-8410210c-v2'
$coreTarget = Join-Path $dataDir "packages\esp32\hardware\esp32\$coreVer"
$libsTarget = Join-Path $dataDir "packages\esp32\tools\esp32-arduino-libs\$libsVer"

if (-not (Test-Path $arduinoCli)) { throw "arduino-cli.exe not found at $arduinoCli" }
if (-not (Test-Path $rv32Dir)) { throw "RISC-V toolchain not found at $rv32Dir" }
if (-not (Test-Path $marauderRepo)) { throw "ESP32Marauder repo not found at $marauderRepo" }

New-Item -ItemType Directory -Force -Path $dataDir, $pkgDlDir, $libsDir | Out-Null

$yaml = @"
board_manager:
  additional_urls:
    - https://espressif.github.io/arduino-esp32/package_esp32_index.json
directories:
  data: $($dataDir.Replace('\', '/'))
  downloads: $($downloadsDir.Replace('\', '/'))
  user: $($sketchDir.Replace('\', '/'))
network:
  connection_timeout: 600s
"@
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($configFile, $yaml, $utf8NoBom)

# 1. Install esp32 core 3.3.4 (26 MB)
$coreZip = Join-Path $pkgDlDir 'esp32-3.3.4.zip'
$coreUrl = 'https://github.com/espressif/arduino-esp32/releases/download/3.3.4/esp32-3.3.4.zip'
if (-not (Test-Path (Join-Path $coreTarget 'platform.txt'))) {
  if (-not (Test-Path $coreZip) -or (Get-Item $coreZip).Length -lt 27299511) {
    Write-Host "==> Downloading esp32-3.3.4.zip (26 MB)..."
    & curl.exe -L --retry 5 --retry-delay 3 -C - -o $coreZip $coreUrl
    if ($LASTEXITCODE -ne 0) { throw 'Failed to download esp32-3.3.4.zip' }
  }
  Write-Host '==> Extracting esp32-3.3.4 core...'
  $tmpExtract = Join-Path $marauderTools 'tmp-core-334'
  if (Test-Path $tmpExtract) { Remove-Item -Recurse -Force $tmpExtract }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($coreZip, $tmpExtract)
  $inner = Get-ChildItem -Path $tmpExtract -Directory | Select-Object -First 1
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $coreTarget) | Out-Null
  if (Test-Path $coreTarget) { Remove-Item -Recurse -Force $coreTarget }
  Move-Item -Path $inner.FullName -Destination $coreTarget
  Remove-Item -Recurse -Force $tmpExtract
} else {
  Write-Host '==> esp32 core 3.3.4 already extracted.'
}

# 2. Extract ONLY esp32c5 from esp32-3.3.4-libs.zip (already cached from download)
$libsZip = Join-Path $pkgDlDir 'esp32-3.3.4-libs.zip'
$libsUrl = 'https://github.com/espressif/esp32-arduino-lib-builder/releases/download/idf-release_v5.5/esp32-3.3.4-libs.zip'
if (-not (Test-Path (Join-Path $libsTarget 'esp32c5\flags\cpp_flags'))) {
  if (-not (Test-Path $libsZip) -or (Get-Item $libsZip).Length -lt 449000000) {
    Write-Host '==> Downloading esp32-3.3.4-libs.zip...'
    & curl.exe -L --retry 5 --retry-delay 3 -C - -o $libsZip $libsUrl
    if ($LASTEXITCODE -ne 0) { throw 'Failed to download esp32-3.3.4-libs.zip' }
  }
  Write-Host '==> Extracting esp32c5 libraries from esp32-3.3.4-libs.zip...'
  New-Item -ItemType Directory -Force -Path $libsTarget | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($libsZip)
  try {
    foreach ($entry in $zip.Entries) {
      $rel = $entry.FullName -replace '^esp32-arduino-libs/', ''
      if (-not $rel) { continue }
      $isC5 = $rel.StartsWith('esp32c5/')
      $isTopFile = (-not $rel.Contains('/')) -and (-not $entry.FullName.EndsWith('/'))
      if (-not ($isC5 -or $isTopFile)) { continue }
      $destPath = Join-Path $libsTarget ($rel.Replace('/', '\'))
      if ($entry.FullName.EndsWith('/')) {
        New-Item -ItemType Directory -Force -Path $destPath | Out-Null
      } else {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destPath) | Out-Null
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
      }
    }
  } finally {
    $zip.Dispose()
  }
} else {
  Write-Host '==> esp32c5 3.3.4 libraries already extracted.'
}

# 3. Patch platform.txt (-Wl,-zmuldefs) and esp32c5 cpp_flags (-fno-exceptions) WITHOUT UTF-8 BOM
Write-Host '==> Patching platform.txt and cpp_flags for ESP32Marauder...'
$pf = Join-Path $coreTarget 'platform.txt'
$pContent = [System.IO.File]::ReadAllText($pf).TrimStart([char]0xFEFF)
if ($pContent -notmatch '-Wl,-zmuldefs') {
  $pContent = $pContent -replace 'compiler\.c\.elf\.extra_flags=', 'compiler.c.elf.extra_flags=-Wl,-zmuldefs '
}
[System.IO.File]::WriteAllText($pf, $pContent, $utf8NoBom)
Write-Host "    Ensured clean $pf"

$cf = Join-Path $libsTarget 'esp32c5\flags\cpp_flags'
$cContent = [System.IO.File]::ReadAllText($cf).TrimStart([char]0xFEFF)
if ($cContent -match '-fexceptions') {
  $cContent = $cContent -replace '-fexceptions', '-fno-exceptions'
}
[System.IO.File]::WriteAllText($cf, $cContent, $utf8NoBom)
Write-Host "    Ensured clean $cf"

# Ensure GCC 15.2 (esp-rv32/2512) selects soft-float ilp32 multilib instead of hard-float rv32imafdc
foreach ($flagName in @('c_flags', 'cpp_flags', 'ld_flags', 'S_flags')) {
  $fp = Join-Path $libsTarget "esp32c5\flags\$flagName"
  if (Test-Path $fp) {
    $fc = [System.IO.File]::ReadAllText($fp).TrimStart([char]0xFEFF)
    $fc = $fc -replace '-march=rv32imac_zicsr_zifencei(?!_zaamo_zalrsc)', '-march=rv32imac_zicsr_zifencei_zaamo_zalrsc -mabi=ilp32'
    [System.IO.File]::WriteAllText($fp, $fc, $utf8NoBom)
    Write-Host "    Ensured ilp32 multilib in $fp"
  }
}

# 4. Clone pinned Marauder libraries
$gitLibs = @(
  @{ Name = 'ESP32Ping';           Repo = 'https://github.com/marian-craciunescu/ESP32Ping.git'; Ref = '1.6' },
  @{ Name = 'AsyncTCP';            Repo = 'https://github.com/ESP32Async/AsyncTCP.git';          Ref = 'v3.4.8' },
  @{ Name = 'MicroNMEA';           Repo = 'https://github.com/stevemarple/MicroNMEA.git';        Ref = 'v2.0.6' },
  @{ Name = 'ESPAsyncWebServer';   Repo = 'https://github.com/ESP32Async/ESPAsyncWebServer.git'; Ref = 'v3.8.1' },
  @{ Name = 'TFT_eSPI';            Repo = 'https://github.com/H4W9/TFT_eSPI.git';                Ref = 'ESP32-C5' },
  @{ Name = 'XPT2046_Touchscreen'; Repo = 'https://github.com/PaulStoffregen/XPT2046_Touchscreen.git'; Ref = 'v1.4' },
  @{ Name = 'lv_arduino';          Repo = 'https://github.com/lvgl/lv_arduino.git';              Ref = '3.0.0' },
  @{ Name = 'JPEGDecoder';         Repo = 'https://github.com/Bodmer/JPEGDecoder.git';           Ref = '1.8.0' },
  @{ Name = 'NimBLE-Arduino';      Repo = 'https://github.com/h2zero/NimBLE-Arduino.git';        Ref = '2.3.8' },
  @{ Name = 'Adafruit_NeoPixel';   Repo = 'https://github.com/adafruit/Adafruit_NeoPixel.git';   Ref = '1.12.0' },
  @{ Name = 'ArduinoJson';         Repo = 'https://github.com/bblanchon/ArduinoJson.git';        Ref = 'v6.18.2' },
  @{ Name = 'LinkedList';          Repo = 'https://github.com/ivanseidel/LinkedList.git';        Ref = 'v1.3.3' },
  @{ Name = 'EspSoftwareSerial';   Repo = 'https://github.com/plerup/espsoftwareserial.git';     Ref = '8.1.0' },
  @{ Name = 'Adafruit_BusIO';      Repo = 'https://github.com/adafruit/Adafruit_BusIO.git';      Ref = '1.15.0' },
  @{ Name = 'Adafruit_MAX1704X';   Repo = 'https://github.com/adafruit/Adafruit_MAX1704X.git';   Ref = '1.0.2' }
)

foreach ($lib in $gitLibs) {
  $dest = Join-Path $libsDir $lib.Name
  if (-not (Test-Path $dest)) {
    Write-Host "==> Cloning $($lib.Name) ($($lib.Ref))..."
    git clone --depth 1 --branch $lib.Ref $lib.Repo $dest
    if ($LASTEXITCODE -ne 0) { throw "Failed to clone $($lib.Name)" }
  } else {
    Write-Host "==> Library $($lib.Name) already present."
  }
}

$tcaSrc = Join-Path $marauderRepo 'libraries\Adafruit_TCA8418'
$tcaDst = Join-Path $libsDir 'Adafruit_TCA8418'
if ((Test-Path $tcaSrc) -and (-not (Test-Path $tcaDst))) {
  Copy-Item -Path $tcaSrc -Destination $tcaDst -Recurse -Force
  Write-Host '==> Copied local Adafruit_TCA8418.'
}

# 5. Sync User_Setup_demiurg.h into TFT_eSPI
Write-Host '==> Syncing User_Setup_demiurg.h into TFT_eSPI...'
$tftDir = Join-Path $libsDir 'TFT_eSPI'
Copy-Item -Path (Join-Path $marauderRepo 'User_Setup*.h') -Destination $tftDir -Force
$selectPath = Join-Path $tftDir 'User_Setup_Select.h'
$selectContent = [System.IO.File]::ReadAllText($selectPath).TrimStart([char]0xFEFF)
$selectContent = $selectContent -replace '//#include <User_Setup_demiurg\.h>', '#include <User_Setup_demiurg.h>'
[System.IO.File]::WriteAllText($selectPath, $selectContent, $utf8NoBom)

# Clean up unused Xtensa partial downloads if present
Get-ChildItem -Path $pkgDlDir -Filter 'xtensa-*' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

Write-Host '==> Marauder C5 toolchain setup complete.'
