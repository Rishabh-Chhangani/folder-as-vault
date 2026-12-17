<#
.SYNOPSIS
    Installs portable Windows Explorer context menu entries (and optionally User PATH)
    pointing to this scripts directory, without hardcoded paths or admin privileges.
#>
[CmdletBinding()]
param(
    [switch]$AddToUserPath
)

$ErrorActionPreference = "Stop"

$scriptDir = $PSScriptRoot
$launcherPath = Join-Path $scriptDir "OpenObsidian.ps1"
if (-not (Test-Path -LiteralPath $launcherPath -PathType Leaf)) {
    throw "OpenObsidian.ps1 was not found in $scriptDir"
}

$exeCandidates = @(
    (Join-Path $env:ProgramFiles "Obsidian\Obsidian.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\Obsidian\Obsidian.exe"),
    (Join-Path $env:LOCALAPPDATA "Obsidian\Obsidian.exe")
)
$exePath = $exeCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1

$dirKey = "HKCU:\Software\Classes\Directory\shell\OpenWithObsidian"
$dirCmdKey = "$dirKey\command"
$bgKey = "HKCU:\Software\Classes\Directory\Background\shell\OpenWithObsidian"
$bgCmdKey = "$bgKey\command"

New-Item -Path $dirCmdKey -Force | Out-Null
New-Item -Path $bgCmdKey -Force | Out-Null

Set-Item -Path $dirKey -Value "Open with Obsidian"
Set-Item -Path $bgKey -Value "Open current folder with Obsidian"

if ($exePath) {
    Set-ItemProperty -Path $dirKey -Name "Icon" -Value "$exePath,0"
    Set-ItemProperty -Path $bgKey -Name "Icon" -Value "$exePath,0"
}

Set-Item -Path $dirCmdKey -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcherPath`" -Gui -FolderPath `"%1`""
Set-Item -Path $bgCmdKey -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcherPath`" -Gui -FolderPath `"%V`""

Write-Host "Installed Windows Explorer context menu entries using: $launcherPath" -ForegroundColor Green

if ($AddToUserPath) {
    $currentPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $parts = @()
    if ($currentPath) {
        $parts = $currentPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    }
    $alreadyPresent = $parts | Where-Object { $_.Trim().TrimEnd('\').ToLowerInvariant() -eq $scriptDir.TrimEnd('\').ToLowerInvariant() }
    if (-not $alreadyPresent) {
        $updated = if ($parts.Count -gt 0) { ($parts + $scriptDir) -join ';' } else { $scriptDir }
        [Environment]::SetEnvironmentVariable("Path", $updated, "User")
        Write-Host "Added $scriptDir to User PATH. Open a new terminal to use 'obs'." -ForegroundColor Green
    }
    else {
        Write-Host "$scriptDir is already in User PATH." -ForegroundColor Yellow
    }
}
