# One-command setup for Windows.
# Run from the project folder:   powershell -ExecutionPolicy Bypass -File setup.ps1
# It checks Node.js, installs the dependency, creates .env and profile.json from the examples (never overwrites yours),
# runs the offline tests and the setup check, then prints what to do next.

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host 'Node.js is not installed.' -ForegroundColor Yellow
    Write-Host 'Install it with ONE of these, then open a NEW PowerShell window and run setup.ps1 again:'
    Write-Host '  winget install OpenJS.NodeJS.LTS'
    Write-Host '  or download the LTS installer from https://nodejs.org'
    exit 1
}

$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npm) {
    Write-Host 'npm was not found next to Node.js. Reinstall Node.js from https://nodejs.org (LTS) and try again.' -ForegroundColor Yellow
    exit 1
}

& node tools/setup.js
exit $LASTEXITCODE
