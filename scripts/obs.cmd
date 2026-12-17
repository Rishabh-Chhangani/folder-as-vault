@echo off
setlocal

if "%~1"=="" goto :usage
if /i "%~1"=="-h" goto :usage
if /i "%~1"=="--help" goto :usage
if "%~1"=="/?" goto :usage

if not "%~2"=="" (
    echo Error: Unexpected argument "%~2". Wrap folder paths containing spaces in double quotes.
    exit /b 1
)

if not exist "%~dp0OpenObsidian.ps1" (
    echo Error: Helper script "%~dp0OpenObsidian.ps1" not found. Re-install terminal integration from Obsidian Settings.
    exit /b 1
)

set "TARGET=%~1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0OpenObsidian.ps1" -FolderPath "%TARGET%"
exit /b %ERRORLEVEL%

:usage
echo Usage: obs ^<folder_path^>
echo        obs .
echo.
echo Opens the specified folder (or current directory with ".") as an Obsidian vault.
exit /b 0
