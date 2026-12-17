<#
.SYNOPSIS
    Removes per-user Windows Explorer context menu entries and optionally removes
    this directory from User PATH.
#>
[CmdletBinding()]
param(
    [switch]$RemoveFromUserPath
)

$ErrorActionPreference = "Stop"

$keys = @(
    "HKCU:\Software\Classes\Directory\shell\OpenWithObsidian",
    "HKCU:\Software\Classes\Directory\Background\shell\OpenWithObsidian"
)

foreach ($key in $keys) {
    if (Test-Path -LiteralPath $key) {
        Remove-Item -LiteralPath $key -Recurse -Force
        Write-Host "Removed registry key: $key" -ForegroundColor Green
    }
}

if ($RemoveFromUserPath) {
    $scriptDir = $PSScriptRoot.TrimEnd('\').ToLowerInvariant()
    $currentPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not [string]::IsNullOrWhiteSpace($currentPath)) {
        $parts = $currentPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        $filtered = @($parts | Where-Object { $_.Trim().TrimEnd('\').ToLowerInvariant() -ne $scriptDir })
        if ($filtered.Count -ne $parts.Count) {
            [Environment]::SetEnvironmentVariable("Path", ($filtered -join ';'), "User")
            Write-Host "Removed $PSScriptRoot from User PATH." -ForegroundColor Green
        }
    }
}
