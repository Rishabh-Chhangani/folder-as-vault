# Folder Vault Opener

Open any folder as an Obsidian vault directly from **inside Obsidian**, the **Windows Explorer context menu**, the **terminal (`obs`)**, or an **`obsidian://open-folder` URI**.

If a target folder is already a registered Obsidian vault, it opens with its existing `.obsidian` configuration untouched. If it is not registered yet, Obsidian opens and initializes it as a vault automatically.

---

## Features

- **In-App Folder Opener (Desktop)**:
  - **Command Palette & Ribbon Icon**: Browse via the native OS folder picker or enter/paste any path with live validation and recent folders history.
  - **URI Protocol Handler**: Open folders via `obsidian://open-folder?path=<encoded-folder-path>`.
- **Windows Explorer Context Menu (Per-User, No Admin Required)**:
  - Right-click any folder -> **Open with Obsidian**
  - Right-click inside a folder's empty background -> **Open current folder with Obsidian**
  - Installed, updated, and uninstalled directly from the plugin Settings tab (zero manual `.reg` editing or hardcoded paths).
- **Terminal Integration (`obs`)**:
  - `obs .` opens the current working directory.
  - `obs "C:\Path\To\Folder"` opens the specified folder.
  - Portable `OpenObsidian.ps1` and `obs.cmd` are generated into a per-user helper directory (`%LOCALAPPDATA%\FolderVaultOpener` by default) and can be registered on your User `PATH` from Settings.
- **Portable Configuration & Validation**:
  - Auto-detects `Obsidian.exe` / `Obsidian.com` across standard installation paths and `PATH`, with optional overrides in Settings.
  - Built-in **Validate configuration** panel and **Reset to defaults** control.
- **Safe Path Handling**:
  - Supports spaces, apostrophes (`'`), `&`, brackets (`[`, `]`), parentheses, Unicode characters, environment variables (`%USERPROFILE%`, `~`), and drive-root trailing-backslash quoting artifacts.
  - Encodes paths as UTF-8 Base64 before invoking Obsidian CLI evaluation.

---

## Platform Support & Limitations

| Capability | Windows | macOS / Linux |
| --- | --- | --- |
| In-app folder picker & path modal | Supported | Supported (Desktop) |
| `obsidian://open-folder?path=...` URI | Supported | Supported (Desktop) |
| Windows Explorer context menu | Supported | Not available (Windows-only) |
| Terminal `obs.cmd` integration | Supported | Not available (Windows-only) |
| Mobile (iOS / Android) | Not supported (`isDesktopOnly: true`) | Not supported |

### Technical Limitations

1. **Desktop Only**: Relies on Node.js (`fs`, `path`, `os`, `child_process`) and Electron desktop APIs (`isDesktopOnly: true` in `manifest.json`).
2. **Internal IPC Dependency (`vault-open`)**: Opening an arbitrary unregistered folder relies on Obsidian's internal desktop Electron IPC channel (`vault-open`), either directly from inside the app or via `Obsidian.com eval` when launched externally from Windows Explorer or the terminal. Future Obsidian versions could alter or restrict this internal IPC channel.
3. **Obsidian CLI Requirement for External Launchers**: Opening folders from Windows Explorer or `obs.cmd` requires **Obsidian CLI** (`Obsidian.com`) to be available and enabled in Obsidian's settings. In-app folder opening works directly via desktop IPC even without `Obsidian.com`.
4. **Brief Console Flash from Explorer**: Launching `powershell.exe -WindowStyle Hidden` from Windows Explorer may briefly flash a console window before hiding it.

---

## Installation

### Option 1: Obsidian Community Plugins (Once Listed)

1. Open **Settings -> Community plugins** in Obsidian.
2. Turn off **Restricted mode** if prompted.
3. Select **Browse**, search for **Folder Vault Opener**, and click **Install** -> **Enable**.

### Option 2: Manual Installation from GitHub Release

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest GitHub Release](https://github.com/Rishabh-Chhangani/folder-as-vault/releases/latest).
2. Copy those files into your vault's plugin folder:
   ```text
   <YourVault>/.obsidian/plugins/folder-vault-opener/
   ```
3. Restart Obsidian (or reload plugins) and enable **Folder Vault Opener** under **Settings -> Community plugins**.

### Option 3: Build from Source

Prerequisites: Node.js 20+ and npm.

```bash
npm install
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/folder-vault-opener/`.

---

## Prerequisites (External Launchers on Windows)

- **In-app opening** (Ribbon icon, Command Palette, and `obsidian://open-folder`) works out of the box on Obsidian Desktop.
- **Windows Explorer & `obs` terminal commands** require **Obsidian CLI** (`Obsidian.com`) to be enabled in Obsidian:
  1. Open Obsidian **Settings -> General -> Command line interface**.
  2. Enable the CLI and ensure `Obsidian.com` is available (the plugin auto-detects it, or you can set a custom path in **Settings -> Folder Vault Opener**).

---

## Configuration

Open **Settings -> Folder Vault Opener**:

### Opening behavior
- **Show ribbon icon**: Toggle the folder opener button in the left ribbon.
- **Open method**:
  - `Auto (IPC with CLI fallback)` *(default)*: Uses desktop IPC first and falls back to `Obsidian.com` if needed.
  - `Desktop IPC only`: Always uses in-app Electron IPC.
  - `Obsidian CLI only`: Always invokes `Obsidian.com`.
- **Confirm before opening non-vault folders**: Optionally show a confirmation prompt when opening a folder that does not yet contain `.obsidian`.
- **Default browse folder**: Optional starting directory for the folder picker and path modal.
- **Recent folders history limit**: Number of recent folders to remember (`0` disables history).

### Paths and Executables
- **Obsidian executable path**: Leave empty to auto-detect, or browse to a custom/portable `Obsidian.exe`.
- **Obsidian CLI path**: Leave empty to auto-detect `Obsidian.com`, or browse to a custom location.
- **Helper scripts directory**: Where portable Windows scripts (`OpenObsidian.ps1`, `obs.cmd`, `config.json`) are written. Defaults dynamically to `%LOCALAPPDATA%\FolderVaultOpener`.
- **CLI startup timeout (seconds)**: Maximum time external scripts wait for Obsidian CLI readiness (`5`–`120` seconds, default `30`).

### Prerequisites (External Launchers on Windows)

- **In-app opening** (Ribbon icon, Command Palette, and `obsidian://open-folder`) works out of the box on Obsidian Desktop.
- **Windows Explorer & `obs` terminal commands** require **Obsidian CLI** (`Obsidian.com`) to be enabled in Obsidian:
  1. Open Obsidian **Settings -> General -> Command line interface**.
  2. Enable the CLI and ensure `Obsidian.com` is available (the plugin auto-detects it, or you can set a custom path in **Settings -> Folder Vault Opener**).

---

## Configuration Validation & Reset
- Click **Validate configuration** to verify OS support, desktop IPC availability, executable/CLI paths, helper directory writability, Explorer context menu registration, and User `PATH` status.
- Click **Reset to defaults** to restore all plugin settings cleanly (without deleting vaults or Windows registry entries).

### Windows Explorer & Terminal Integration
1. Click **Install / update** under **Windows Explorer context menu** to write portable scripts to your helper directory and register per-user (`HKCU`) Explorer menu entries.
2. Click **Write scripts** and **Add to User PATH** under **Terminal command (`obs`)**, then open a new terminal window to run `obs .` or `obs "C:\Path\To\Folder"`.
3. Use **Uninstall** and **Remove from PATH** at any time to cleanly revert system integration.

> **Standalone Script Install (Optional)**: If you cloned this repository and want Explorer/`obs` integration without opening Obsidian first, run `scripts/Install-WindowsIntegration.ps1` (add `-AddToUserPath` for `obs`).

---

## Usage

### Inside Obsidian
- Click the **Open folder as vault** ribbon icon, or run one of these commands from the Command Palette (`Ctrl+P`):
  - **Folder Vault Opener: Open folder as vault (browse...)**
  - **Folder Vault Opener: Open folder path as vault**
  - **Folder Vault Opener: Install or update Windows Explorer context menu** *(Windows)*
  - **Folder Vault Opener: Uninstall Windows Explorer context menu** *(Windows)*

### URI Scheme
```text
obsidian://open-folder?path=C%3A%5CUsers%5CExample%5CDocuments%5CNotes
```

### From Windows Explorer
- Right-click any folder -> **Open with Obsidian**.
- Right-click inside an open folder's background -> **Open current folder with Obsidian**.

### From Terminal (`cmd.exe` or PowerShell)
```cmd
obs .
obs "C:\Users\Example\Documents\Bob's Notes"
obs --help
```

---

## System Changes & Privacy (Windows Integration)

- **No telemetry or network calls**: The plugin runs entirely locally and makes zero external network requests.
- **Opt-in system integration**: Nothing is written to the Windows Registry or `PATH` until you explicitly click **Install / update** or **Add to User PATH** in Settings (or run the standalone install script).
- **Per-user only (no Admin required)**:
  - Explorer context menu entries are registered under `HKCU\Software\Classes\Directory\shell\FolderVaultOpener` and `HKCU\Software\Classes\Directory\Background\shell\FolderVaultOpener`.
  - Terminal `obs` support updates `HKCU\Environment\Path` and writes `OpenObsidian.ps1`, `obs.cmd`, and `config.json` into your helper scripts directory (`%LOCALAPPDATA%\FolderVaultOpener` by default).
  - All changes can be cleanly reverted from **Settings -> Folder Vault Opener** (**Uninstall** / **Remove from PATH**) or via `scripts/Uninstall-WindowsIntegration.ps1`.

---

## Important Notes

### Justification for Filesystem Access

Folder Vault Opener requires filesystem access because its primary purpose is to open arbitrary filesystem directories as Obsidian vaults and provide native Windows integration.

Filesystem APIs are used for the following purposes:

- **Path validation:** Verify that user-supplied directories and executable paths exist and are accessible.
- **Folder handling:** Resolve and process directory paths before passing them to Obsidian.
- **Windows integration:** Generate portable PowerShell and CMD helper scripts required for Windows Explorer context-menu and terminal integration.
- **Configuration management:** Store the generated helper scripts and configuration files in the user's local application data directory.
- **Executable detection:** Locate Obsidian desktop executables and CLI components.

Windows registry operations are limited to per-user integration under `HKCU`, avoiding machine-wide registry modifications and administrator privileges.

The plugin does not require unrestricted access to user files for unrelated purposes. Filesystem operations are performed to support explicitly configured plugin functionality.

These capabilities are essential to the plugin's intended operation.

---

## Troubleshooting

- **`obs` is not recognized in the terminal**: Click **Write scripts** and **Add to User PATH** in **Settings -> Folder Vault Opener**, then open a **new** terminal window so Windows reloads your User `PATH`.
- **Explorer or `obs` fails with CLI / `Obsidian.com` errors**: Make sure Obsidian CLI is enabled in **Settings -> General -> Command line interface**, and run **Validate configuration** in **Settings -> Folder Vault Opener** to verify detected paths.
- **Portable or custom Obsidian install**: Set **Obsidian executable path** and **Obsidian CLI path** manually in **Settings -> Folder Vault Opener -> Paths and Executables**.
- **Issues & Feature Requests**: Report bugs or ask questions on [GitHub Issues](https://github.com/Rishabh-Chhangani/folder-as-vault/issues).

---

## Development & Testing

```bash
npm install
npm run typecheck
npm run build
npm test
```

### Release Checklist (Obsidian Community Plugins)

1. Update `version` in `manifest.json`, `package.json`, and add the mapping to `versions.json` when `minAppVersion` changes.
2. Run `npm run build` and `npm test`.
3. Create a Git tag matching `manifest.json` `version` exactly (e.g., `1.0.0`, without a `v` prefix).
4. Push the tag; `.github/workflows/release.yml` builds and attaches `main.js`, `manifest.json`, and `styles.css` to the GitHub Release.

---

## License

[MIT](LICENSE)
