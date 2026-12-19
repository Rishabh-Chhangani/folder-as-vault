import { Notice, Platform, Plugin } from "obsidian";
import { isWindows, pickFolderDialog } from "./platform/platformAdapter";
import {
	installExplorerContextMenu,
	uninstallExplorerContextMenu,
} from "./platform/windowsIntegration";
import { openFolderAsVault, resolveEffectiveConfig } from "./services/vaultOpener";
import { FolderVaultOpenerSettingTab } from "./settings/settingsTab";
import {
	DEFAULT_SETTINGS,
	type FolderVaultOpenerSettings,
	type RecentFolderEntry,
} from "./types";
import { sanitizeLoadedSettings } from "./utils/settingsUtils";
import { ConfirmModal } from "./ui/confirmModal";
import { FolderOpenerModal } from "./ui/folderOpenerModal";

const RIBBON_ICON_ID = "folder-open";
const RIBBON_ICON_TITLE = "Open folder as vault";

interface LeftRibbonInternal {
	removeRibbonAction?: (id: string) => void;
}

export default class FolderVaultOpenerPlugin extends Plugin {
	settings: FolderVaultOpenerSettings = { ...DEFAULT_SETTINGS };
	private ribbonIconEl: HTMLElement | null = null;

	async onload(): Promise<void> {
		if (!Platform.isDesktopApp) {
			new Notice("Folder Vault Opener requires Obsidian Desktop and is disabled on mobile.");
			return;
		}

		await this.loadSettings();
		this.syncRibbonIcon();

		this.addCommand({
			id: "open-folder-browse",
			name: "Open folder as vault (browse...)",
			callback: async () => {
				await this.browseAndOpenFolder();
			},
		});

		this.addCommand({
			id: "open-folder-path",
			name: "Open folder path as vault",
			callback: () => {
				this.openPathModal();
			},
		});

		this.addCommand({
			id: "install-windows-context-menu",
			name: "Install or update Windows Explorer context menu",
			checkCallback: (checking) => {
				if (!isWindows()) {
					return false;
				}
				if (!checking) {
					void this.installContextMenuFromCommand();
				}
				return true;
			},
		});

		this.addCommand({
			id: "uninstall-windows-context-menu",
			name: "Uninstall Windows Explorer context menu",
			checkCallback: (checking) => {
				if (!isWindows()) {
					return false;
				}
				if (!checking) {
					void this.uninstallContextMenuFromCommand();
				}
				return true;
			},
		});

		this.registerObsidianProtocolHandler("open-folder", async (params) => {
			const rawPath = params.path ?? "";
			if (!rawPath.trim()) {
				new Notice("Missing 'path' parameter in obsidian://open-folder URI.");
				return;
			}
			await this.openFolderWithFeedback(rawPath);
		});

		this.addSettingTab(new FolderVaultOpenerSettingTab(this.app, this));
	}

	onunload(): void {
		this.removeRibbonIcon();
	}

	syncRibbonIcon(): void {
		if (this.settings.showRibbonIcon) {
			if (!this.ribbonIconEl) {
				this.ribbonIconEl = this.addRibbonIcon(
					RIBBON_ICON_ID,
					RIBBON_ICON_TITLE,
					() => {
						this.openPathModal();
					}
				);
			}
			return;
		}

		this.removeRibbonIcon();
	}

	private removeRibbonIcon(): void {
		if (!this.ribbonIconEl) {
			return;
		}
		this.ribbonIconEl.remove();
		const leftRibbon = (
			this.app.workspace as { leftRibbon?: LeftRibbonInternal } | undefined
		)?.leftRibbon;
		const pluginId = this.manifest?.id ?? "folder-vault-opener";
		leftRibbon?.removeRibbonAction?.(`${pluginId}:${RIBBON_ICON_TITLE}`);
		this.ribbonIconEl = null;
	}

	openPathModal(initialPath?: string): void {
		const modal = new FolderOpenerModal(
			this.app,
			this.settings,
			{
				onOpenFolder: (folderPath) => this.openFolderWithFeedback(folderPath),
				onRemoveRecent: async (folderPath) => {
					this.settings.recentFolders = this.settings.recentFolders.filter(
						(item) => item.path.toLowerCase() !== folderPath.toLowerCase()
					);
					await this.saveSettings();
				},
			},
			initialPath
		);
		modal.open();
	}

	async browseAndOpenFolder(): Promise<void> {
		const picked = await pickFolderDialog({
			title: "Select Folder to Open as Vault",
			defaultPath: this.settings.defaultBrowseDir || undefined,
		});

		if (!picked.available) {
			this.openPathModal();
			return;
		}

		if (picked.canceled || !picked.selectedPath) {
			return;
		}

		await this.openFolderWithFeedback(picked.selectedPath);
	}

	async openFolderWithFeedback(rawPath: string): Promise<boolean> {
		const configDir = this.app.vault.configDir;
		const result = await openFolderAsVault(rawPath, this.settings, {
			configDir,
			confirmNewVault: async (validation) =>
				ConfirmModal.prompt(this.app, {
					title: "Open new folder as vault?",
					message: `"${validation.normalizedPath}" does not currently contain a ${configDir} directory. Opening it will register it as an Obsidian vault.`,
					confirmLabel: "Open folder",
				}),
		});

		if (!result.ok || !result.openedPath) {
			if (result.error && result.error !== "Operation cancelled by user.") {
				new Notice(`Unable to open folder: ${result.error}`, 8000);
			}
			return false;
		}

		await this.recordRecentFolder({
			path: result.openedPath,
			lastOpenedAt: Date.now(),
			isExistingVault: Boolean(result.isExistingVault),
		});

		new Notice(`Opened in Obsidian: ${result.openedPath}`);
		return true;
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<FolderVaultOpenerSettings> | null;
		this.settings = sanitizeLoadedSettings(loaded);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	async resetSettingsToDefaults(): Promise<void> {
		this.settings = {
			...DEFAULT_SETTINGS,
			recentFolders: [],
		};
		await this.saveSettings();
		this.syncRibbonIcon();
	}

	private async recordRecentFolder(entry: RecentFolderEntry): Promise<void> {
		const limit = this.settings.maxRecentFolders;
		if (limit <= 0) {
			return;
		}

		const filtered = this.settings.recentFolders.filter(
			(item) => item.path.toLowerCase() !== entry.path.toLowerCase()
		);
		this.settings.recentFolders = [entry, ...filtered].slice(0, limit);
		await this.saveSettings();
	}

	private async installContextMenuFromCommand(): Promise<void> {
		try {
			const effective = resolveEffectiveConfig(this.settings);
			const res = await installExplorerContextMenu(
				effective.helperScriptsDir,
				effective.executablePath,
				{
					cliPath: this.settings.obsidianCliPath.trim(),
					exePath: this.settings.obsidianExecutablePath.trim(),
					timeoutSeconds: this.settings.cliTimeoutSeconds,
				}
			);
			new Notice(`Windows Explorer context menu installed (${res.helperDir}).`);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			new Notice(`Context menu installation failed: ${message}`, 8000);
		}
	}

	private async uninstallContextMenuFromCommand(): Promise<void> {
		try {
			await uninstallExplorerContextMenu();
			new Notice("Windows Explorer context menu uninstalled.");
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			new Notice(`Context menu uninstall failed: ${message}`, 8000);
		}
	}
}
