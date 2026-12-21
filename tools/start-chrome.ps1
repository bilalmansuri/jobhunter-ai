# Opens the tool's OWN Chrome window (a separate profile, so your normal Chrome is untouched) with a local
# remote-debugging port that the scripts attach to. Sign in to Naukri, LinkedIn and Gmail by hand in this window, once;
# the sign-ins stay in CHROME_PROFILE_DIR. The tool never types a password.
# Usage (from the project folder):   npm run chrome
#    or:   powershell -ExecutionPolicy Bypass -File tools\start-chrome.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# read .env (falls back to .env.example values when .env does not exist yet)
$settings = @{
    CHROME_PATH        = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    CHROME_PROFILE_DIR = './chrome-profile'
    CHROME_DEBUG_PORT  = '9222'
}
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
        $i = $t.IndexOf('=')
        $k = $t.Substring(0, $i).Trim()
        $v = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
        if ($v -ne '' -and $settings.ContainsKey($k)) { $settings[$k] = $v }
    }
}

$chrome = $settings['CHROME_PATH']
if (-not (Test-Path $chrome)) {
    Write-Host "Chrome not found at: $chrome" -ForegroundColor Yellow
    Write-Host 'Install Google Chrome, or set CHROME_PATH in .env (open chrome://version and copy "Executable Path").'
    exit 1
}

$profileDir = $settings['CHROME_PROFILE_DIR']
if (-not [System.IO.Path]::IsPathRooted($profileDir)) { $profileDir = Join-Path $root $profileDir }
$profileDir = [System.IO.Path]::GetFullPath($profileDir)
if (-not (Test-Path $profileDir)) { New-Item -ItemType Directory -Force -Path $profileDir | Out-Null }

$port = $settings['CHROME_DEBUG_PORT']
try {
    $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:$port/json/version"
    Write-Host "A Chrome window is already listening on port $port. Use that window (or close it first to restart)." -ForegroundColor Green
    exit 0
} catch { }

$chromeArgs = @(
    "--remote-debugging-port=$port",
    "--remote-debugging-address=127.0.0.1",
    "--user-data-dir=`"$profileDir`"",
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    'https://www.naukri.com/nlogin/login',
    'https://www.linkedin.com/login',
    'https://mail.google.com/'
)
Start-Process -FilePath $chrome -ArgumentList $chromeArgs | Out-Null

for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:$port/json/version"
        Write-Host "Chrome is ready on port $port (profile: $profileDir)." -ForegroundColor Green
        Write-Host 'Sign in to Naukri, LinkedIn and Gmail in that window yourself, then run:  npm run login-check'
        exit 0
    } catch { }
}
Write-Host "Chrome started but port $port does not answer yet." -ForegroundColor Yellow
Write-Host 'If a normal Chrome window opened instead, close ALL Chrome windows and run this again (Chrome reuses a running instance).'
exit 1
