<#
.SYNOPSIS
    Opens any folder as an Obsidian vault (registered or unregistered).

.DESCRIPTION
    Resolves a folder path, ensures Obsidian is running and its CLI is ready,
    and opens the folder as a vault without modifying existing vault settings.

.PARAMETER FolderPath
    Path to the folder to open as an Obsidian vault. Supports relative paths,
    spaces, apostrophes, and other valid Windows path characters.

.PARAMETER Gui
    Displays errors in a Windows message box instead of only writing to the console.
    Intended for Windows Explorer context menu invocations.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$FolderPath,

    [Parameter()]
    [switch]$Gui
)

$ErrorActionPreference = "Stop"

function Show-ErrorAndExit {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Message,

        [switch]$UseGui
    )

    Write-Host "Error: $Message" -ForegroundColor Red

    if ($UseGui) {
        try {
            Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
            [System.Windows.Forms.MessageBox]::Show(
                $Message,
                "Open with Obsidian",
                [System.Windows.Forms.MessageBoxButtons]::OK,
                [System.Windows.Forms.MessageBoxIcon]::Error
            ) | Out-Null
        }
        catch {
            # Fallback if WinForms is unavailable
        }
    }

    exit 1
}

function Normalize-InputFolderPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RawPath
    )

    $trimmed = $RawPath.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) {
        throw "Folder path cannot be empty."
    }

    # Windows CommandLineToArgvW turns a trailing \" from Explorer (%V on drive roots)
    # or quoted paths ending in \ into a literal trailing double quote.
    if ($trimmed.EndsWith('"')) {
        $trimmed = $trimmed.Substring(0, $trimmed.Length - 1) + '\'
    }

    if (Test-Path -LiteralPath $trimmed -PathType Leaf) {
        throw "Target path is a file, not a folder: $trimmed"
    }

    if (-not (Test-Path -LiteralPath $trimmed -PathType Container)) {
        throw "Folder does not exist: $trimmed"
    }

    $resolved = (Resolve-Path -LiteralPath $trimmed).ProviderPath
    if ($resolved.Length -gt 3 -and $resolved.EndsWith('\')) {
        $resolved = $resolved.TrimEnd('\')
    }

    return $resolved
}

function Find-ObsidianPaths {
    $cliPath = $null
    $exePath = $null

    $cmd = Get-Command "Obsidian.com" -ErrorAction SilentlyContinue
    if (-not $cmd) {
        $cmd = Get-Command "obsidian" -ErrorAction SilentlyContinue | Where-Object { $_.Source -like "*.com" } | Select-Object -First 1
    }
    if ($cmd -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
        $cliPath = $cmd.Source
    }

    $candidateDirs = @(
        (Join-Path $env:ProgramFiles "Obsidian"),
        (Join-Path $env:LOCALAPPDATA "Programs\Obsidian"),
        (Join-Path $env:LOCALAPPDATA "Obsidian")
    )
    if (${env:ProgramFiles(x86)}) {
        $candidateDirs += (Join-Path ${env:ProgramFiles(x86)} "Obsidian")
    }

    if (-not $cliPath) {
        foreach ($dir in $candidateDirs) {
            if ([string]::IsNullOrWhiteSpace($dir)) { continue }
            $candidate = Join-Path $dir "Obsidian.com"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                $cliPath = $candidate
                break
            }
        }
    }

    if (-not $cliPath) {
        throw "Obsidian CLI (Obsidian.com) was not found. Ensure Obsidian is installed with CLI support and available in PATH."
    }

    $cliDir = Split-Path -Path $cliPath -Parent
    $siblingExe = Join-Path $cliDir "Obsidian.exe"
    if (Test-Path -LiteralPath $siblingExe -PathType Leaf) {
        $exePath = $siblingExe
    }
    else {
        foreach ($dir in $candidateDirs) {
            if ([string]::IsNullOrWhiteSpace($dir)) { continue }
            $candidate = Join-Path $dir "Obsidian.exe"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                $exePath = $candidate
                break
            }
        }
    }

    return [PSCustomObject]@{
        CliPath = $cliPath
        ExePath = $exePath
    }
}

function Invoke-ObsidianCli {
    param(
        [Parameter(Mandatory = $true)]
        [string]$CliPath,

        [Parameter(Mandatory = $true)]
        [string[]]$Arguments
    )

    # Temporarily relax ErrorActionPreference so stderr lines captured via 2>&1
    # do not trigger a terminating NativeCommandError in Windows PowerShell 5.1.
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $raw = & $CliPath @Arguments 2>&1
        $exitCode = $LASTEXITCODE
        $text = (($raw | ForEach-Object { $_.ToString() }) -join "`n").Trim()
        return [PSCustomObject]@{
            ExitCode = $exitCode
            Output   = $text
        }
    }
    finally {
        $ErrorActionPreference = $previousEap
    }
}

function Test-ObsidianCliReady {
    param(
        [Parameter(Mandatory = $true)]
        [string]$CliPath
    )

    $probe = Invoke-ObsidianCli -CliPath $CliPath -Arguments @(
        "eval",
        "code=typeof window !== 'undefined' && Boolean(window.electron && window.electron.ipcRenderer)"
    )

    return ($probe.ExitCode -eq 0 -and $probe.Output -match '=>\s*true\b')
}

function Ensure-ObsidianRunning {
    param(
        [Parameter(Mandatory = $true)]
        [string]$CliPath,

        [Parameter()]
        [string]$ExePath,

        [int]$TimeoutSeconds = 30
    )

    if (Test-ObsidianCliReady -CliPath $CliPath) {
        return
    }

    $running = Get-Process -Name "Obsidian" -ErrorAction SilentlyContinue
    if (-not $running) {
        if (-not $ExePath -or -not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
            throw "Obsidian is not running and Obsidian.exe could not be located to launch it."
        }

        try {
            Start-Process -FilePath $ExePath -ErrorAction Stop | Out-Null
        }
        catch {
            throw "Failed to launch Obsidian ($ExePath): $($_.Exception.Message)"
        }
    }

    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $sawProcess = $false

    while ($stopwatch.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
        if (Test-ObsidianCliReady -CliPath $CliPath) {
            return
        }

        $procs = Get-Process -Name "Obsidian" -ErrorAction SilentlyContinue
        if ($procs) {
            $sawProcess = $true
        }
        elseif ($sawProcess) {
            throw "Obsidian exited unexpectedly during startup before its CLI became available."
        }

        Start-Sleep -Milliseconds 300
    }

    throw "Timed out after $TimeoutSeconds seconds waiting for Obsidian CLI to become ready. Ensure Obsidian started cleanly and Obsidian CLI is enabled in Obsidian settings."
}

function Invoke-ObsidianVaultOpen {
    <#
    .SYNOPSIS
        Opens a folder as an Obsidian vault via Obsidian CLI eval and internal IPC.

    .DESCRIPTION
        LIMITATION / ISOLATED DEPENDENCY:
        Obsidian 1.15.1 provides no documented CLI command or URI parameter to open an
        arbitrary unregistered folder as a vault. This function isolates the sole reliance
        on Obsidian's undocumented internal Electron IPC channel ('vault-open') executed
        through `Obsidian.com eval`. Future Obsidian updates could change or remove this
        internal IPC channel.
    #>
    param(
        [Parameter(Mandatory = $true)]
        [string]$CliPath,

        [Parameter(Mandatory = $true)]
        [string]$VaultPath
    )

    # Encode the target path as UTF-8 Base64 so PowerShell 5.1 native-argument quoting
    # and special characters (spaces, apostrophes, quotes, &, Unicode) cannot corrupt JS.
    $pathBytes = [System.Text.Encoding]::UTF8.GetBytes($VaultPath)
    $pathBase64 = [Convert]::ToBase64String($pathBytes)
    $jsCode = "const p = new TextDecoder().decode(Uint8Array.from(atob('$pathBase64'), c => c.charCodeAt(0))); window.electron.ipcRenderer.sendSync('vault-open', p, false)"

    $result = Invoke-ObsidianCli -CliPath $CliPath -Arguments @("eval", "code=$jsCode")

    if ($result.ExitCode -ne 0) {
        throw "Obsidian CLI failed while opening vault (exit code $($result.ExitCode)): $($result.Output)"
    }

    if ($result.Output -match '(?m)^Error:' -or $result.Output -notmatch '=>\s*true\b') {
        throw "Obsidian failed to open the folder '$VaultPath'. CLI output: $($result.Output)"
    }
}

try {
    $resolvedPath = Normalize-InputFolderPath -RawPath $FolderPath
    $obsidian = Find-ObsidianPaths
    Ensure-ObsidianRunning -CliPath $obsidian.CliPath -ExePath $obsidian.ExePath
    Invoke-ObsidianVaultOpen -CliPath $obsidian.CliPath -VaultPath $resolvedPath

    Write-Host "Opened in Obsidian: $resolvedPath" -ForegroundColor Green
}
catch {
    Show-ErrorAndExit -Message $_.Exception.Message -UseGui:$Gui
}
