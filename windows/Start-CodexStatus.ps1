[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$entryPoint = Join-Path $PSScriptRoot 'codex-status.js'
$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    $node = Get-Command node -ErrorAction SilentlyContinue
}
if (-not $node) {
    throw 'Node.js is required. Install Node.js 22 or newer, then run this launcher again.'
}
$nodeVersion = & $node.Source --version
if ($nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
    throw "Node.js 22 or newer is required; found $nodeVersion."
}

# A direct node.exe process gets its own console window, so the status view can
# use raw key input without affecting the PowerShell window that launched it.
Start-Process -FilePath $node.Source `
    -ArgumentList ('"{0}"' -f $entryPoint) `
    -WorkingDirectory $repoRoot
