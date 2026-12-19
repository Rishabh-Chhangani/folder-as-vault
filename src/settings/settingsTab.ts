import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import {
	detectObsidianPaths,
	getDefaultHelperScriptsDir,
	getPlatformDisplayName,
	isWindows,
	openPathInSystemFileManager,
	pickFileDialog,
	pickFolderDialog,
} from "../platform/platformAdapter";
import {
	addHelperDirToUserPath,
	getWindowsIntegrationStatus,
	installExplorerContextMenu,
	removeHelperDirFromUserPath,
	syncHelperScripts,
	uninstallExplorerContextMenu,
} from "../platform/windowsIntegration";
import {
	resolveEffectiveConfig,
	validateConfiguration,
} from "../services/vaultOpener";
import type FolderVaultOpenerPlugin from "../main";
import type { OpenMethod, ValidationCheckItem } from "../types";
import { validateExecutablePath } from "../utils/pathUtils";
import { ConfirmModal } from "../ui/confirmModal";

export class FolderVaultOpenerSettingTab extends PluginSettingTab {
	private readonly plugin: FolderVaultOpenerPlugin;
	private validationListEl: HTMLElement | null = null;
	private windowsStatusEl: HTMLElement | null = null;

	constructor(app: App, plugin: FolderVaultOpenerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("fvo-settings");

		this.renderGeneralSection(containerEl);
		this.renderPathsSection(containerEl);
		this.renderValidationSection(containerEl);
		this.renderWindowsIntegrationSection(containerEl);
		this.renderResetSection(containerEl);

		void this.refreshValidationChecks();
		void this.refreshWindowsStatus();
	}

	private renderGeneralSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Opening behavior").setHeading();

		const isObsidianRibbonHidden = this.isObsidianRibbonHidden();
		const ribbonSetting = new Setting(containerEl)
			.setName("Show ribbon icon")
			.setDesc(
				isObsidianRibbonHidden
					? 'Display a folder opener icon in the left ribbon. Obsidian\'s "Show ribbon" setting (Settings -> Interface) is currently off, which hides the left ribbon.'
					: "Display a folder opener icon in the left ribbon."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showRibbonIcon)
					.onChange(async (value) => {
						this.plugin.settings.showRibbonIcon = value;
						await this.plugin.saveSettings();
						this.plugin.syncRibbonIcon();
					})
			);

		if (isObsidianRibbonHidden) {
			ribbonSetting.addButton((btn) =>
				btn
					.setButtonText("Show Obsidian ribbon")
					.setTooltip('Enable Obsidian\'s "Show ribbon" Interface setting')
					.onClick(() => {
						const vault = this.app.vault as {
							setConfig?: (key: string, value: unknown) => void;
						};
						vault.setConfig?.("showRibbon", true);
						this.plugin.syncRibbonIcon();
						this.display();
					})
			);
		}

		new Setting(containerEl)
			.setName("Open method")
			.setDesc("How folders are opened from inside the app. Auto uses desktop IPC with CLI fallback.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("auto", "Auto (IPC with CLI fallback)")
					.addOption("ipc", "Desktop IPC only")
					.addOption("cli", "Obsidian CLI only")
					.setValue(this.plugin.settings.openMethod)
					.onChange(async (value) => {
						this.plugin.settings.openMethod = value as OpenMethod;
						await this.plugin.saveSettings();
						void this.refreshValidationChecks();
					})
			);

		new Setting(containerEl)
			.setName("Confirm before opening non-vault folders")
			.setDesc("Prompt for confirmation when opening a folder that does not yet contain a .obsidian directory.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.confirmNewVault)
					.onChange(async (value) => {
						this.plugin.settings.confirmNewVault = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Default browse folder")
			.setDesc("Optional starting directory when opening the folder picker or path modal.")
			.addText((text) =>
				text
					.setPlaceholder("Leave empty for system default")
					.setValue(this.plugin.settings.defaultBrowseDir)
					.onChange(async (value) => {
						this.plugin.settings.defaultBrowseDir = value.trim();
						await this.plugin.saveSettings();
						void this.refreshValidationChecks();
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Browse...").onClick(async () => {
					const picked = await pickFolderDialog({
						title: "Select Default Browse Folder",
						defaultPath: this.plugin.settings.defaultBrowseDir || undefined,
					});
					if (!picked.available) {
						new Notice("System folder picker is unavailable in this environment.");
						return;
					}
					if (!picked.canceled && picked.selectedPath) {
						this.plugin.settings.defaultBrowseDir = picked.selectedPath;
						await this.plugin.saveSettings();
						this.display();
					}
				})
			);

		new Setting(containerEl)
			.setName("Recent folders history limit")
			.setDesc("Maximum number of recently opened folders to remember (0 to disable).")
			.addText((text) =>
				text
					.setPlaceholder("10")
					.setValue(String(this.plugin.settings.maxRecentFolders))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 50) {
							this.plugin.settings.maxRecentFolders = parsed;
							this.plugin.settings.recentFolders = this.plugin.settings.recentFolders.slice(0, parsed);
							await this.plugin.saveSettings();
						}
					})
			)
			.addButton((btn) =>
				btn
					.setButtonText("Clear history")
					.setDisabled(this.plugin.settings.recentFolders.length === 0)
					.onClick(async () => {
						this.plugin.settings.recentFolders = [];
						await this.plugin.saveSettings();
						new Notice("Recent folders history cleared.");
						this.display();
					})
			);
	}

	private isObsidianRibbonHidden(): boolean {
		const vault = this.app.vault as {
			getConfig?: (key: string) => unknown;
		};
		return vault.getConfig?.("showRibbon") === false;
	}

	private renderPathsSection(containerEl: HTMLElement): void {
		const detected = detectObsidianPaths();
		const defaultHelperDir = getDefaultHelperScriptsDir();

		new Setting(containerEl).setName("Paths and executables").setHeading();

		new Setting(containerEl)
			.setName("Obsidian executable path")
			.setDesc(
				detected.executablePath
					? `Optional override. Auto-detected: ${detected.executablePath}`
					: "Optional override. Leave blank to auto-detect."
			)
			.addText((text) =>
				text
					.setPlaceholder(detected.executablePath ?? "Auto-detect")
					.setValue(this.plugin.settings.obsidianExecutablePath)
					.onChange(async (value) => {
						this.plugin.settings.obsidianExecutablePath = value.trim();
						await this.plugin.saveSettings();
						void this.refreshValidationChecks();
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Browse...").onClick(async () => {
					const picked = await pickFileDialog({
						title: "Select Obsidian Executable",
						defaultPath:
							this.plugin.settings.obsidianExecutablePath ||
							detected.executablePath ||
							undefined,
						filters: isWindows()
							? [{ name: "Executables", extensions: ["exe"] }]
							: undefined,
					});
					if (!picked.available) {
						new Notice("File picker is unavailable in this environment.");
						return;
					}
					if (!picked.canceled && picked.selectedPath) {
						this.plugin.settings.obsidianExecutablePath = picked.selectedPath;
						await this.plugin.saveSettings();
						this.display();
					}
				})
			)
			.addButton((btn) =>
				btn
					.setButtonText("Auto")
					.setTooltip("Clear override and use automatic detection")
					.onClick(async () => {
						this.plugin.settings.obsidianExecutablePath = "";
						await this.plugin.saveSettings();
						this.display();
					})
			);

		new Setting(containerEl)
			.setName("Obsidian CLI path")
			.setDesc(
				detected.cliPath
					? `Optional override for Obsidian.com. Auto-detected: ${detected.cliPath}`
					: "Optional override for Obsidian.com. Leave blank to auto-detect."
			)
			.addText((text) =>
				text
					.setPlaceholder(detected.cliPath ?? "Auto-detect")
					.setValue(this.plugin.settings.obsidianCliPath)
					.onChange(async (value) => {
						this.plugin.settings.obsidianCliPath = value.trim();
						await this.plugin.saveSettings();
						void this.refreshValidationChecks();
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Browse...").onClick(async () => {
					const picked = await pickFileDialog({
						title: "Select Obsidian CLI (Obsidian.com)",
						defaultPath:
							this.plugin.settings.obsidianCliPath || detected.cliPath || undefined,
						filters: isWindows()
							? [{ name: "CLI Executables", extensions: ["com", "exe"] }]
							: undefined,
					});
					if (!picked.available) {
						new Notice("File picker is unavailable in this environment.");
						return;
					}
					if (!picked.canceled && picked.selectedPath) {
						this.plugin.settings.obsidianCliPath = picked.selectedPath;
						await this.plugin.saveSettings();
						this.display();
					}
				})
			)
			.addButton((btn) =>
				btn
					.setButtonText("Auto")
					.setTooltip("Clear override and use automatic detection")
					.onClick(async () => {
						this.plugin.settings.obsidianCliPath = "";
						await this.plugin.saveSettings();
						this.display();
					})
			);

		new Setting(containerEl)
			.setName("Helper scripts directory")
			.setDesc(
				`Folder where portable launcher scripts (OpenObsidian.ps1, obs.cmd) are stored. Default: ${defaultHelperDir}`
			)
			.addText((text) =>
				text
					.setPlaceholder(defaultHelperDir)
					.setValue(this.plugin.settings.helperScriptsDir)
					.onChange(async (value) => {
						this.plugin.settings.helperScriptsDir = value.trim();
						await this.plugin.saveSettings();
						void this.refreshValidationChecks();
						void this.refreshWindowsStatus();
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Browse...").onClick(async () => {
					const picked = await pickFolderDialog({
						title: "Select Helper Scripts Directory",
						defaultPath:
							this.plugin.settings.helperScriptsDir || defaultHelperDir,
					});
					if (!picked.available) {
						new Notice("Folder picker is unavailable in this environment.");
						return;
					}
					if (!picked.canceled && picked.selectedPath) {
						this.plugin.settings.helperScriptsDir = picked.selectedPath;
						await this.plugin.saveSettings();
						this.display();
					}
				})
			)
			.addButton((btn) =>
				btn
					.setButtonText("Default")
					.setTooltip("Use default per-user directory")
					.onClick(async () => {
						this.plugin.settings.helperScriptsDir = "";
						await this.plugin.saveSettings();
						this.display();
					})
			);

		new Setting(containerEl)
			.setName("CLI startup timeout (seconds)")
			.setDesc("How long external scripts wait for Obsidian CLI readiness after launch (5–120 seconds).")
			.addText((text) =>
				text
					.setPlaceholder("30")
					.setValue(String(this.plugin.settings.cliTimeoutSeconds))
					.onChange(async (value) => {
						const parsed = Number.parseInt(value, 10);
						if (!Number.isNaN(parsed) && parsed >= 5 && parsed <= 120) {
							this.plugin.settings.cliTimeoutSeconds = parsed;
							await this.plugin.saveSettings();
						}
					})
			);
	}

	private renderValidationSection(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Configuration validation")
			.setHeading()
			.addButton((btn) =>
				btn
					.setButtonText("Validate configuration")
					.setCta()
					.onClick(async () => {
						await this.refreshValidationChecks();
						new Notice("Configuration validation completed.");
					})
			);

		this.validationListEl = containerEl.createDiv({ cls: "fvo-validation-list" });
	}

	private async refreshValidationChecks(): Promise<void> {
		if (!this.validationListEl) {
			return;
		}
		this.validationListEl.empty();
		const checks = await validateConfiguration(this.plugin.settings);
		for (const item of checks) {
			this.renderValidationItem(this.validationListEl, item);
		}
	}

	private renderValidationItem(container: HTMLElement, item: ValidationCheckItem): void {
		const row = container.createDiv({ cls: "fvo-validation-item" });
		row.createSpan({
			text: item.severity.toUpperCase(),
			cls: `fvo-badge fvo-badge-${item.severity}`,
		});
		const textWrap = row.createDiv({ cls: "fvo-validation-text" });
		textWrap.createEl("strong", { text: item.label });
		textWrap.createDiv({ text: item.detail, cls: "fvo-validation-detail" });
	}

	private renderWindowsIntegrationSection(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Windows Explorer and terminal integration")
			.setHeading();

		if (!isWindows()) {
			containerEl.createEl("p", {
				text: `Current platform: ${getPlatformDisplayName()}. Windows Explorer context menu and obs.cmd terminal integration are available on Windows only. In-app folder opening and obsidian://open-folder URIs remain available here.`,
				cls: "fvo-platform-note",
			});
			return;
		}

		this.windowsStatusEl = containerEl.createDiv({ cls: "fvo-windows-status" });

		new Setting(containerEl)
			.setName("Windows Explorer context menu")
			.setDesc(
				'Adds per-user "Open with Obsidian" and "Open current folder with Obsidian" entries under HKCU (no admin required).'
			)
			.addButton((btn) =>
				btn
					.setButtonText("Install / update")
					.setCta()
					.onClick(async () => {
						try {
							const latestEffective = resolveEffectiveConfig(this.plugin.settings);
							const latestConfig = this.buildValidatedScriptConfig();
							const res = await installExplorerContextMenu(
								latestEffective.helperScriptsDir,
								latestEffective.executablePath,
								latestConfig
							);
							new Notice(`Explorer context menu installed using scripts in ${res.helperDir}`);
							await this.refreshWindowsStatus();
							await this.refreshValidationChecks();
						} catch (err) {
							const message = err instanceof Error ? err.message : String(err);
							new Notice(`Failed to install context menu: ${message}`);
						}
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Uninstall").onClick(async () => {
					try {
						await uninstallExplorerContextMenu();
						new Notice("Windows Explorer context menu entries removed.");
						await this.refreshWindowsStatus();
						await this.refreshValidationChecks();
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						new Notice(`Failed to uninstall context menu: ${message}`);
					}
				})
			);

		new Setting(containerEl)
			.setName("Terminal command (`obs`)")
			.setDesc(
				"Generates portable OpenObsidian.ps1 and obs.cmd scripts and optionally registers the helper folder on your User PATH."
			)
			.addButton((btn) =>
				btn.setButtonText("Write scripts").onClick(async () => {
					try {
						const latestEffective = resolveEffectiveConfig(this.plugin.settings);
						const res = syncHelperScripts(
							latestEffective.helperScriptsDir,
							this.buildValidatedScriptConfig()
						);
						new Notice(`Helper scripts updated in ${res.helperDir}`);
						await this.refreshWindowsStatus();
						await this.refreshValidationChecks();
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						new Notice(`Failed to write helper scripts: ${message}`);
					}
				})
			)
			.addButton((btn) =>
				btn.setButtonText("Add to User PATH").onClick(async () => {
					try {
						const latestEffective = resolveEffectiveConfig(this.plugin.settings);
						syncHelperScripts(
							latestEffective.helperScriptsDir,
							this.buildValidatedScriptConfig()
						);
						const res = await addHelperDirToUserPath(latestEffective.helperScriptsDir);
						new Notice(
							res.added
								? "Added helper directory to User PATH. Open a new terminal to use `obs`."
								: "Helper directory is already in User PATH."
						);
						await this.refreshWindowsStatus();
						await this.refreshValidationChecks();
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						new Notice(`Failed to update User PATH: ${message}`);
					}
				})
			)
			.addButton((btn) =>
				btn.setButtonText("Remove from PATH").onClick(async () => {
					try {
						const latestEffective = resolveEffectiveConfig(this.plugin.settings);
						const res = await removeHelperDirFromUserPath(latestEffective.helperScriptsDir);
						new Notice(
							res.removed
								? "Removed helper directory from User PATH."
								: "Helper directory was not present in User PATH."
						);
						await this.refreshWindowsStatus();
						await this.refreshValidationChecks();
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						new Notice(`Failed to remove from User PATH: ${message}`);
					}
				})
			)
			.addButton((btn) =>
				btn.setButtonText("Open folder").onClick(async () => {
					try {
						const latestEffective = resolveEffectiveConfig(this.plugin.settings);
						syncHelperScripts(
							latestEffective.helperScriptsDir,
							this.buildValidatedScriptConfig()
						);
						const opened = await openPathInSystemFileManager(latestEffective.helperScriptsDir);
						if (!opened) {
							new Notice(`Helper directory: ${latestEffective.helperScriptsDir}`);
						}
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						new Notice(`Unable to open helper folder: ${message}`);
					}
				})
			);
	}

	private buildValidatedScriptConfig(): {
		cliPath: string;
		exePath: string;
		timeoutSeconds: number;
	} {
		const rawCli = this.plugin.settings.obsidianCliPath.trim();
		if (rawCli) {
			const check = validateExecutablePath(rawCli);
			if (!check.valid) {
				throw new Error(check.error ?? "Configured Obsidian CLI path is invalid.");
			}
		}

		const rawExe = this.plugin.settings.obsidianExecutablePath.trim();
		if (rawExe) {
			const check = validateExecutablePath(rawExe);
			if (!check.valid) {
				throw new Error(check.error ?? "Configured Obsidian executable path is invalid.");
			}
		}

		return {
			cliPath: rawCli,
			exePath: rawExe,
			timeoutSeconds: this.plugin.settings.cliTimeoutSeconds,
		};
	}

	private async refreshWindowsStatus(): Promise<void> {
		if (!this.windowsStatusEl || !isWindows()) {
			return;
		}
		this.windowsStatusEl.empty();
		const effective = resolveEffectiveConfig(this.plugin.settings);
		const status = await getWindowsIntegrationStatus(effective.helperScriptsDir);

		const lines = [
			`Helper directory: ${status.helperDir} (${status.helperDirExists ? "exists" : "not created yet"})`,
			`Scripts: OpenObsidian.ps1 (${status.launcherScriptExists ? "present" : "missing"}), obs.cmd (${status.cmdWrapperExists ? "present" : "missing"})`,
			`Explorer context menu: ${
				status.contextMenuPointsToCurrentHelper
					? "Installed and synced"
					: status.contextMenuFolderInstalled || status.contextMenuBackgroundInstalled
					? "Installed (points to another directory)"
					: "Not installed"
			}`,
			`User PATH: ${status.inUserPath ? "Registered" : "Not registered"}`,
		];

		for (const line of lines) {
			this.windowsStatusEl.createDiv({ text: line, cls: "fvo-status-line" });
		}
	}

	private renderResetSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Reset").setHeading();

		new Setting(containerEl)
			.setName("Reset settings to defaults")
			.setDesc("Restore all plugin settings, custom paths, and history to their default values.")
			.addButton((btn) =>
				btn
					.setButtonText("Reset to defaults")
					.setWarning()
					.onClick(async () => {
						const confirmed = await ConfirmModal.prompt(this.app, {
							title: "Reset Folder Vault Opener settings?",
							message:
								"This resets all configured paths, options, and recent folders back to defaults. Existing vaults and Windows registry entries are not deleted.",
							confirmLabel: "Reset",
							isWarning: true,
						});
						if (!confirmed) {
							return;
						}
						await this.plugin.resetSettingsToDefaults();
						new Notice("Settings reset to defaults.");
						this.display();
					})
			);
	}
}
