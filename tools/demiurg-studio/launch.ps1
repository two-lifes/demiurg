$ErrorActionPreference = "Stop"
$studioDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $studioDir

if (-not (Test-Path (Join-Path $studioDir "node_modules"))) {
    Write-Host "[Demiurg Studio] Installing dependencies..."
    npm install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if (-not (Test-Path (Join-Path $studioDir "dist\index.html"))) {
    Write-Host "[Demiurg Studio] Building production bundle..."
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$port = 5178
$url = "http://127.0.0.1:$port"

# Check if already listening
$listening = $false
try {
    $tcp = New-Object System.Net.Sockets.TcpClient
    $tcp.Connect("127.0.0.1", $port)
    $tcp.Close()
    $listening = $true
} catch {
    $listening = $false
}

$serverProc = $null
if (-not $listening) {
    $serverProc = Start-Process -FilePath "node" `
        -ArgumentList @("serve.mjs", "$port") `
        -WorkingDirectory $studioDir `
        -WindowStyle Hidden `
        -PassThru

    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 120
        try {
            $tcp = New-Object System.Net.Sockets.TcpClient
            $tcp.Connect("127.0.0.1", $port)
            $tcp.Close()
            break
        } catch {}
    }
}

$edgeCandidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
)

$browserExe = $edgeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($browserExe) {
    $profileDir = Join-Path $env:LOCALAPPDATA "DemiurgAsciiStudio\WindowProfile"
    New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
    $appArgs = @(
        "--app=$url",
        "--window-size=1420,900",
        "--user-data-dir=$profileDir",
        "--disable-features=msEdgeSidebarV2"
    )
    Start-Process -FilePath $browserExe -ArgumentList $appArgs
} else {
    Start-Process $url
}
