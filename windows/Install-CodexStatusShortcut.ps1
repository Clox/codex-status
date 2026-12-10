[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'Start-CodexStatus.ps1'
$programs = [Environment]::GetFolderPath('Programs')
$shortcutPath = Join-Path $programs 'Codex Status.lnk'
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
    throw "Codex Status launcher not found: $launcher"
}
if (-not (Test-Path -LiteralPath $powerShell -PathType Leaf)) {
    throw "Windows PowerShell not found: $powerShell"
}

New-Item -ItemType Directory -Path $programs -Force | Out-Null
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $powerShell
$shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $launcher
$shortcut.WorkingDirectory = $repoRoot
$shortcut.Description = 'Open the Codex account and quota status window'
$shortcut.Save()

Write-Output "Start Menu shortcut created: $shortcutPath"
