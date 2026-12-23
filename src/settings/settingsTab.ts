import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	type SettingDefinitionItem,
} from "obsidian";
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
	installModernExplorerContextMenu,
	removeHelperDirFromUserPath,
	syncHelperScripts,
	uninstallExplorerContextMenu,
	uninstallModernExplorerContextMenu,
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

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (key === "openMethod") {
			this.plugin.settings.openMethod = value as OpenMethod;
			await this.plugin.saveSettings();
			void this.refreshValidationChecks();
			return;
		}
		if (key === "confirmNewVault") {
			this.plugin.settings.confirmNewVault = Boolean(value);
			await this.plugin.saveSettings();
			return;
		}
		await super.setControlValue(key, value);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		this.containerEl?.addClass("fvo-settings");

		const detected = detectObsidianPaths();
		const defaultHelperDir = getDefaultHelperScriptsDir();
		const configDir = this.app.vault.configDir;

		return [
			this.buildOpeningBehaviorGroup(configDir),
			this.buildPathsGroup(detected, defaultHelperDir),
			this.buildValidationGroup(),
			this.buildWindowsIntegrationGroup(),
			this.buildResetGroup(),
		];
	}

	private buildOpeningBehaviorGroup(configDir: string): SettingDefinitionItem {
		const isObsidianRibbonHidden = this.isObsidianRibbonHidden();

		return {
			type: "group",
			id: "opening-behavior",
			heading: "Opening behavior",
			items: [
				{
					id: "showRibbonIcon",
					name: "Show ribbon icon",
					desc: isObsidianRibbonHidden
						? 'Display a folder opener icon in the left ribbon. Obsidian\'s "Show ribbon" setting (Settings -> Interface) is currently off, which hides the left ribbon.'
						: "Display a folder opener icon in the left ribbon.",
					render: (setting: Setting) => {
						setting.addToggle((toggle) =>
							toggle
								.setValue(this.plugin.settings.showRibbonIcon)
								.onChange(async (value) => {
									this.plugin.settings.showRibbonIcon = value;
									await this.plugin.saveSettings();
									this.plugin.syncRibbonIcon();
								})
						);

						if (isObsidianRibbonHidden) {
							setting.addButton((btn) =>
								btn
									.setButtonText("Show Obsidian ribbon")
									.setTooltip('Enable Obsidian\'s "Show ribbon" Interface setting')
									.onClick(() => {
										const vault = this.app.vault as {
											setConfig?: (key: string, value: unknown) => void;
										};
										vault.setConfig?.("showRibbon", true);
										this.plugin.syncRibbonIcon();
										this.update();
									})
							);
						}
					},
				},
				{
					id: "openMethod",
					name: "Open method",
					desc: "How folders are opened from inside the app. Auto uses desktop IPC with CLI fallback.",
					control: {
						type: "dropdown",
						key: "openMethod",
						options: {
							auto: "Auto (IPC with CLI fallback)",
							ipc: "Desktop IPC only",
							cli: "Obsidian CLI only",
						},
					},
				},
				{
					id: "confirmNewVault",
					name: "Confirm before opening non-vault folders",
					desc: `Prompt for confirmation when opening a folder that does not yet contain a ${configDir} directory.`,
					control: {
						type: "toggle",
						key: "confirmNewVault",
					},
				},
				{
					id: "defaultBrowseDir",
					name: "Default browse folder",
					desc: "Optional starting directory when opening the folder picker or path modal.",
					render: (setting: Setting) => {
						setting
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
										defaultPath:
											this.plugin.settings.defaultBrowseDir || undefined,
									});
									if (!picked.available) {
										new Notice(
											"System folder picker is unavailable in this environment."
										);
										return;
									}
									if (!picked.canceled && picked.selectedPath) {
										this.plugin.settings.defaultBrowseDir = picked.selectedPath;
										await this.plugin.saveSettings();
										this.update();
									}
								})
							);
					},
				},
				{
					id: "maxRecentFolders",
					name: "Recent folders history limit",
					desc: "Maximum number of recently opened folders to remember (0 to disable).",
					render: (setting: Setting) => {
						setting
							.addText((text) =>
								text
									.setPlaceholder("10")
									.setValue(String(this.plugin.settings.maxRecentFolders))
									.onChange(async (value) => {
										const parsed = Number.parseInt(value, 10);
										if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 50) {
											this.plugin.settings.maxRecentFolders = parsed;
											this.plugin.settings.recentFolders =
												this.plugin.settings.recentFolders.slice(0, parsed);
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
										this.update();
									})
							);
					},
				},
			],
		};
	}

	private buildPathsGroup(
		detected: ReturnType<typeof detectObsidianPaths>,
		defaultHelperDir: string
	): SettingDefinitionItem {
		return {
			type: "group",
			id: "paths-and-executables",
			heading: "Paths and executables",
			items: [
				{
					id: "obsidianExecutablePath",
					name: "Obsidian executable path",
					desc: detected.executablePath
						? `Optional override. Auto-detected: ${detected.executablePath}`
						: "Optional override. Leave blank to auto-detect.",
					render: (setting: Setting) => {
						setting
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
										this.plugin.settings.obsidianExecutablePath =
											picked.selectedPath;
										await this.plugin.saveSettings();
										this.update();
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
										this.update();
									})
							);
					},
				},
				{
					id: "obsidianCliPath",
					name: "Obsidian CLI path",
					desc: detected.cliPath
						? `Optional override for Obsidian.com. Auto-detected: ${detected.cliPath}`
						: "Optional override for Obsidian.com. Leave blank to auto-detect.",
					render: (setting: Setting) => {
						setting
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
											this.plugin.settings.obsidianCliPath ||
											detected.cliPath ||
											undefined,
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
										this.update();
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
										this.update();
									})
							);
					},
				},
				{
					id: "helperScriptsDir",
					name: "Helper scripts directory",
					desc: `Folder where portable launcher scripts (OpenObsidian.ps1, obs.cmd) are stored. Default: ${defaultHelperDir}`,
					render: (setting: Setting) => {
						setting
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
											this.plugin.settings.helperScriptsDir ||
											defaultHelperDir,
									});
									if (!picked.available) {
										new Notice("Folder picker is unavailable in this environment.");
										return;
									}
									if (!picked.canceled && picked.selectedPath) {
										this.plugin.settings.helperScriptsDir = picked.selectedPath;
										await this.plugin.saveSettings();
										this.update();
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
										this.update();
									})
							);
					},
				},
				{
					id: "cliTimeoutSeconds",
					name: "CLI startup timeout (seconds)",
					desc: "How long external scripts wait for Obsidian CLI readiness after launch (5–120 seconds).",
					render: (setting: Setting) => {
						setting.addText((text) =>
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
					},
				},
			],
		};
	}

	private buildValidationGroup(): SettingDefinitionItem {
		return {
			type: "group",
			id: "configuration-validation",
			heading: "Configuration validation",
			items: [
				{
					id: "validateConfiguration",
					name: "Validate configuration",
					desc: "Verify OS support, desktop IPC, executable/CLI paths, helper directory, and Windows integration.",
					render: (setting: Setting) => {
						setting.addButton((btn) =>
							btn
								.setButtonText("Validate configuration")
								.setCta()
								.onClick(async () => {
									await this.refreshValidationChecks();
									new Notice("Configuration validation completed.");
								})
						);
					},
				},
				{
					id: "validationResults",
					name: "Validation status",
					searchable: false,
					render: (setting: Setting) => {
						setting.settingEl.addClass("fvo-status-row");
						setting.infoEl.remove();
						setting.controlEl.remove();
						this.validationListEl = setting.settingEl.createDiv({
							cls: "fvo-validation-list",
						});
						void this.refreshValidationChecks();

						return () => {
							this.validationListEl?.remove();
							this.validationListEl = null;
						};
					},
				},
			],
		};
	}

	private buildWindowsIntegrationGroup(): SettingDefinitionItem {
		if (!isWindows()) {
			return {
				type: "group",
				id: "windows-integration",
				heading: "Windows Explorer and terminal integration",
				items: [
					{
						id: "platformNote",
						name: "Platform support",
						searchable: false,
						desc: `Current platform: ${getPlatformDisplayName()}. Windows Explorer context menu and obs.cmd terminal integration are available on Windows only. In-app folder opening and obsidian://open-folder URIs remain available here.`,
						render: (setting: Setting) => {
							setting.settingEl.addClass("fvo-platform-note");
						},
					},
				],
			};
		}

		return {
			type: "group",
			id: "windows-integration",
			heading: "Windows Explorer and terminal integration",
			items: [
				{
					id: "windowsIntegrationStatus",
					name: "Windows integration status",
					searchable: false,
					render: (setting: Setting) => {
						setting.settingEl.addClass("fvo-status-row");
						setting.infoEl.remove();
						setting.controlEl.remove();
						this.windowsStatusEl = setting.settingEl.createDiv({
							cls: "fvo-windows-status",
						});
						void this.refreshWindowsStatus();

						return () => {
							this.windowsStatusEl?.remove();
							this.windowsStatusEl = null;
						};
					},
				},
				{
					id: "windows11ModernContextMenu",
					name: "Windows 11 modern context menu",
					desc: "Adds “Open as vault in Obsidian” to the new File Explorer menu. Keeps the classic menu entry available.",
					render: (setting: Setting) => {
						setting
							.addButton((btn) =>
								btn.setButtonText("Install / update").setCta().onClick(async () => {
									try {
										const effective = resolveEffectiveConfig(this.plugin.settings);
										const res = await installModernExplorerContextMenu(
											effective.helperScriptsDir,
											this.buildValidatedScriptConfig()
										);
										new Notice(`Windows 11 modern menu installed using ${res.helperDir}`);
										await this.refreshWindowsStatus();
										await this.refreshValidationChecks();
									} catch (err) {
										new Notice(`Modern context menu install failed: ${err instanceof Error ? err.message : String(err)}`, 8000);
									}
								})
							)
							.addButton((btn) =>
								btn.setButtonText("Remove").onClick(async () => {
									try {
										await uninstallModernExplorerContextMenu();
										new Notice("Windows 11 modern menu removed.");
										await this.refreshWindowsStatus();
										await this.refreshValidationChecks();
									} catch (err) {
										new Notice(`Modern context menu removal failed: ${err instanceof Error ? err.message : String(err)}`, 8000);
									}
								})
							);
					},
				},
				{
					id: "windowsExplorerContextMenu",
					name: "Windows Explorer context menu",
					desc: 'Adds per-user "Open with Obsidian" and "Open current folder with Obsidian" entries under HKCU (no admin required).',
					render: (setting: Setting) => {
						setting
							.addButton((btn) =>
								btn
									.setButtonText("Install / update")
									.setCta()
									.onClick(async () => {
										try {
											const latestEffective = resolveEffectiveConfig(
												this.plugin.settings
											);
											const latestConfig = this.buildValidatedScriptConfig();
											const res = await installExplorerContextMenu(
												latestEffective.helperScriptsDir,
												latestEffective.executablePath,
												latestConfig
											);
											new Notice(
												`Explorer context menu installed using scripts in ${res.helperDir}`
											);
											await this.refreshWindowsStatus();
											await this.refreshValidationChecks();
										} catch (err) {
											const message =
												err instanceof Error ? err.message : String(err);
											new Notice(
												`Failed to install context menu: ${message}`
											);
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
										const message =
											err instanceof Error ? err.message : String(err);
										new Notice(
											`Failed to uninstall context menu: ${message}`
										);
									}
								})
							);

						return () => {};
					},
				},
				{
					id: "terminalCommandObs",
					name: "Terminal command (`obs`)",
					desc: "Generates portable OpenObsidian.ps1 and obs.cmd scripts and optionally registers the helper folder on your User PATH.",
					render: (setting: Setting) => {
						setting.settingEl.addClass("fvo-setting-stacked");
						setting
							.addButton((btn) =>
								btn.setButtonText("Write scripts").onClick(async () => {
									try {
										const latestEffective = resolveEffectiveConfig(
											this.plugin.settings
										);
										const res = syncHelperScripts(
											latestEffective.helperScriptsDir,
											this.buildValidatedScriptConfig()
										);
										new Notice(`Helper scripts updated in ${res.helperDir}`);
										await this.refreshWindowsStatus();
										await this.refreshValidationChecks();
									} catch (err) {
										const message =
											err instanceof Error ? err.message : String(err);
										new Notice(`Failed to write helper scripts: ${message}`);
									}
								})
							)
							.addButton((btn) =>
								btn.setButtonText("Add to User PATH").onClick(async () => {
									try {
										const latestEffective = resolveEffectiveConfig(
											this.plugin.settings
										);
										syncHelperScripts(
											latestEffective.helperScriptsDir,
											this.buildValidatedScriptConfig()
										);
										const res = await addHelperDirToUserPath(
											latestEffective.helperScriptsDir
										);
										new Notice(
											res.added
												? "Added helper directory to User PATH. Open a new terminal to use `obs`."
												: "Helper directory is already in User PATH."
										);
										await this.refreshWindowsStatus();
										await this.refreshValidationChecks();
									} catch (err) {
										const message =
											err instanceof Error ? err.message : String(err);
										new Notice(`Failed to update User PATH: ${message}`);
									}
								})
							)
							.addButton((btn) =>
								btn.setButtonText("Remove from PATH").onClick(async () => {
									try {
										const latestEffective = resolveEffectiveConfig(
											this.plugin.settings
										);
										const res = await removeHelperDirFromUserPath(
											latestEffective.helperScriptsDir
										);
										new Notice(
											res.removed
												? "Removed helper directory from User PATH."
												: "Helper directory was not present in User PATH."
										);
										await this.refreshWindowsStatus();
										await this.refreshValidationChecks();
									} catch (err) {
										const message =
											err instanceof Error ? err.message : String(err);
										new Notice(`Failed to remove from User PATH: ${message}`);
									}
								})
							)
							.addButton((btn) =>
								btn.setButtonText("Open folder").onClick(async () => {
									try {
										const latestEffective = resolveEffectiveConfig(
											this.plugin.settings
										);
										syncHelperScripts(
											latestEffective.helperScriptsDir,
											this.buildValidatedScriptConfig()
										);
										const opened = await openPathInSystemFileManager(
											latestEffective.helperScriptsDir
										);
										if (!opened) {
											new Notice(
												`Helper directory: ${latestEffective.helperScriptsDir}`
											);
										}
									} catch (err) {
										const message =
											err instanceof Error ? err.message : String(err);
										new Notice(`Unable to open helper folder: ${message}`);
									}
								})
							);
					},
				},
			],
		};
	}

	private buildResetGroup(): SettingDefinitionItem {
		return {
			type: "group",
			id: "reset",
			heading: "Reset",
			items: [
				{
					id: "resetSettings",
					name: "Reset settings to defaults",
					desc: "Restore all plugin settings, custom paths, and history to their default values.",
					render: (setting: Setting) => {
						setting.addButton((btn) =>
							btn
								.setButtonText("Reset to defaults")
								.setDestructive()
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
									this.update();
								})
						);
					},
				},
			],
		};
	}

	private isObsidianRibbonHidden(): boolean {
		const vault = this.app.vault as {
			getConfig?: (key: string) => unknown;
		};
		return vault.getConfig?.("showRibbon") === false;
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
}
