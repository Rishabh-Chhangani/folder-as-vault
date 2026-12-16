# Obsidian Folder Opener for Windows

Open any folder as an Obsidian vault directly from **Windows Explorer** or the **terminal** (`obs .`).

If the target folder is already a registered Obsidian vault, it opens without altering its existing `.obsidian` configuration. If it is not registered yet, Obsidian opens and registers it as a new vault automatically.

---

## Features

- **Windows Explorer Context Menu**:
  - Right-click any folder -> **Open with Obsidian**
  - Right-click inside a folder's empty background -> **Open current folder with Obsidian**
- **Terminal Integration (`obs`)**:
  - `obs .` opens the current working directory
  - `obs "C:\Path\To\Folder"` opens the specified folder
- **Automatic Startup & Readiness Wait**:
  - Uses the existing Obsidian instance if already running
  - Launches `Obsidian.exe` and waits up to 30 seconds for Obsidian CLI (`Obsidian.com`) readiness if Obsidian is closed
- **Safe Path Handling**:
  - Supports spaces, apostrophes (`'`), `&`, brackets (`[`, `]`), parentheses, Unicode characters, and trailing backslashes
  - Encodes paths as UTF-8 Base64 before passing them to Obsidian CLI to avoid Windows PowerShell 5.1 quote-stripping issues
- **Per-User, Reversible Setup**:
  - Uses `HKEY_CURRENT_USER\Software\Classes` (no administrator privileges required)

---

## Files

- [`OpenObsidian.ps1`](OpenObsidian.ps1) — Main PowerShell launcher script
- [`obs.cmd`](obs.cmd) — Terminal command wrapper (`obs .` / `obs <folder_path>`)
- [`InstallContextMenu.reg`](InstallContextMenu.reg) — Adds per-user Explorer context menu entries
- [`UninstallContextMenu.reg`](UninstallContextMenu.reg) — Removes the Explorer context menu entries
- [`README.md`](README.md) — Documentation

---

## Prerequisites

- **Windows 10** (with Windows PowerShell)
- **Obsidian** installed with **Obsidian CLI enabled** in Obsidian's settings (`Obsidian.com` available, e.g. `C:\Program Files\Obsidian\Obsidian.com`)

---

## Installation

### 1. Windows Explorer Context Menu (Per-User, No Admin Required)

1. If you placed this repository somewhere other than `C:\THE FORGE\Tools\ObsidianFolderOpener`, update the path to `OpenObsidian.ps1` inside [`InstallContextMenu.reg`](InstallContextMenu.reg). (Also update the `Icon` path if `Obsidian.exe` is installed in a different location.)
2. Double-click [`InstallContextMenu.reg`](InstallContextMenu.reg) and confirm the prompt, **or** run:
   ```cmd
   reg import "C:\THE FORGE\Tools\ObsidianFolderOpener\InstallContextMenu.reg"
   ```

### 2. Terminal Command (`obs`)

Add this folder (`C:\THE FORGE\Tools\ObsidianFolderOpener`) to your **User `PATH`** environment variable:

- **GUI method**:
  1. Press `Win + R`, run `rundll32 sysdm.cpl,EditEnvironmentVariables`.
  2. Under **User variables**, select **Path** -> **Edit** -> **New**.
  3. Add `C:\THE FORGE\Tools\ObsidianFolderOpener` and click **OK**.
  4. Open a new terminal window.

- **PowerShell method**:
  ```powershell
  $toolDir = "C:\THE FORGE\Tools\ObsidianFolderOpener"
  $currentPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (($currentPath -split ';') -notcontains $toolDir) {
      $newPath = if ([string]::IsNullOrWhiteSpace($currentPath)) { $toolDir } else { "$currentPath;$toolDir" }
      [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  }
  ```
  Restart your terminal after updating `PATH`.

---

## Usage

### From Windows Explorer
- Right-click a folder and choose **Open with Obsidian**.
- Open a folder, right-click empty space inside it, and choose **Open current folder with Obsidian**.

### From Terminal (`cmd.exe` or PowerShell)
```cmd
obs .
obs "C:\Users\Example\Documents\Bob's Notes"
obs --help
```

### Direct PowerShell Invocation
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\THE FORGE\Tools\ObsidianFolderOpener\OpenObsidian.ps1" -FolderPath "C:\Path\To\Folder"
```
Use `-Gui` when invoking without an interactive console so errors appear in a Windows message box.

---

## Limitations & Technical Notes

1. **Undocumented Internal IPC Dependency (`vault-open`)**:
   - Investigation of Obsidian 1.15.1 CLI (`Obsidian.com help`) and the `obsidian://open` URI scheme confirmed that neither provides a supported public command to open an arbitrary unregistered folder as a vault (`obsidian://open` and CLI vault targeting only work for vaults already listed in `%APPDATA%\obsidian\obsidian.json`).
   - To support opening unregistered folders cleanly without editing `obsidian.json` while Obsidian is running, [`OpenObsidian.ps1`](OpenObsidian.ps1) isolates this dependency inside `Invoke-ObsidianVaultOpen`, which calls `Obsidian.com eval` to run:
     ```js
     window.electron.ipcRenderer.sendSync('vault-open', p, false)
     ```
   - **Limitation**: `vault-open` is an undocumented internal Electron IPC API and `eval` depends on Obsidian CLI being enabled. Future Obsidian updates could rename, restrict, or remove `vault-open`.

2. **Obsidian CLI Requirement**:
   - Obsidian CLI must be enabled in Obsidian settings. If Obsidian starts up with CLI disabled or fails to initialize within 30 seconds, the launcher exits with an error.

3. **Fixed Paths in `.reg` Files**:
   - Windows `.reg` files do not support relative paths. [`InstallContextMenu.reg`](InstallContextMenu.reg) points to `C:\THE FORGE\Tools\ObsidianFolderOpener\OpenObsidian.ps1` and `C:\Program Files\Obsidian\Obsidian.exe,0`. Update those values if you relocate either file.

4. **Brief Console Flash from Explorer**:
   - Launching `powershell.exe -WindowStyle Hidden` directly from Explorer avoids extra helper binaries/dependencies, though Windows may briefly flash a console window before hiding it.

---

## Uninstallation

1. Remove the Explorer context menu entries by double-clicking [`UninstallContextMenu.reg`](UninstallContextMenu.reg) or running:
   ```cmd
   reg import "C:\THE FORGE\Tools\ObsidianFolderOpener\UninstallContextMenu.reg"
   ```
2. Remove `C:\THE FORGE\Tools\ObsidianFolderOpener` from your **User `PATH`** environment variable if you added it.
3. Optionally delete the repository directory. No existing Obsidian vaults or `.obsidian` settings are deleted.
