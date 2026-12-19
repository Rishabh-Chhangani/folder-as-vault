import { App, Modal, Notice, Setting, TextComponent } from "obsidian";
import { pickFolderDialog } from "../platform/platformAdapter";
import type { FolderVaultOpenerSettings, RecentFolderEntry } from "../types";
import { validateFolderPath } from "../utils/pathUtils";

export interface FolderOpenerModalCallbacks {
	onOpenFolder: (folderPath: string) => Promise<boolean>;
	onRemoveRecent: (folderPath: string) => Promise<void>;
}

export class FolderOpenerModal extends Modal {
	private readonly settings: FolderVaultOpenerSettings;
	private readonly callbacks: FolderOpenerModalCallbacks;
	private currentInput = "";
	private pathInputComponent: TextComponent | null = null;
	private statusEl: HTMLElement | null = null;
	private openButtonEl: HTMLButtonElement | null = null;
	private recentContainerEl: HTMLElement | null = null;

	constructor(
		app: App,
		settings: FolderVaultOpenerSettings,
		callbacks: FolderOpenerModalCallbacks,
		initialPath?: string
	) {
		super(app);
		this.settings = settings;
		this.callbacks = callbacks;
		this.currentInput = initialPath ?? settings.defaultBrowseDir ?? "";
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("fvo-modal");

		contentEl.createEl("h2", { text: "Open folder as vault" });
		contentEl.createEl("p", {
			text: "Enter or browse to any folder. Existing vaults open with their current configuration intact; new folders are initialized when opened.",
			cls: "fvo-modal-subtitle",
		});

		const pathSetting = new Setting(contentEl)
			.setName("Folder path")
			.setDesc("Supports absolute paths, quoted paths, spaces, and environment variables.");

		pathSetting.addText((text) => {
			this.pathInputComponent = text;
			text
				.setPlaceholder("Enter folder path or click Browse...")
				.setValue(this.currentInput)
				.onChange((value) => {
					this.currentInput = value;
					this.refreshValidationStatus();
				});
			text.inputEl.addClass("fvo-path-input");
			text.inputEl.addEventListener("keydown", (event: KeyboardEvent) => {
				if (event.key === "Enter") {
					event.preventDefault();
					void this.submitCurrentPath();
				}
			});
		});

		pathSetting.addButton((btn) =>
			btn
				.setButtonText("Browse...")
				.setTooltip("Choose a folder using the system dialog")
				.onClick(async () => {
					const defaultDir =
						this.currentInput.trim() || this.settings.defaultBrowseDir.trim() || undefined;
					const result = await pickFolderDialog({
						title: "Select Folder to Open as Vault",
						defaultPath: defaultDir,
					});
					if (!result.available) {
						new Notice("System folder picker is unavailable in this environment. Paste a path instead.");
						return;
					}
					if (!result.canceled && result.selectedPath) {
						this.currentInput = result.selectedPath;
						this.pathInputComponent?.setValue(result.selectedPath);
						this.refreshValidationStatus();
					}
				})
		);

		this.statusEl = contentEl.createDiv({ cls: "fvo-path-status" });

		const actionsSetting = new Setting(contentEl);
		actionsSetting
			.addButton((btn) =>
				btn.setButtonText("Cancel").onClick(() => {
					this.close();
				})
			)
			.addButton((btn) => {
				btn.setButtonText("Open as vault").setCta();
				this.openButtonEl = btn.buttonEl;
				btn.onClick(() => {
					void this.submitCurrentPath();
				});
			});

		this.recentContainerEl = contentEl.createDiv({ cls: "fvo-recent-section" });
		this.renderRecentFolders();
		this.refreshValidationStatus();

		window.setTimeout(() => {
			this.pathInputComponent?.inputEl.focus();
		}, 10);
	}

	onClose(): void {
		this.contentEl.empty();
		this.pathInputComponent = null;
		this.statusEl = null;
		this.openButtonEl = null;
		this.recentContainerEl = null;
	}

	private refreshValidationStatus(): void {
		if (!this.statusEl || !this.openButtonEl) {
			return;
		}
		this.statusEl.empty();

		const raw = this.currentInput.trim();
		if (!raw) {
			this.statusEl.createSpan({
				text: "Enter a folder path or click Browse to select one.",
				cls: "fvo-status-muted",
			});
			this.openButtonEl.disabled = true;
			return;
		}

		const configDir = this.app.vault.configDir;
		const result = validateFolderPath(raw, { configDir });
		if (!result.valid) {
			this.statusEl.createSpan({
				text: result.error ?? "Invalid folder path.",
				cls: "fvo-status-error",
			});
			this.openButtonEl.disabled = true;
			return;
		}

		this.openButtonEl.disabled = false;
		const badge = this.statusEl.createSpan({
			text: result.isExistingVault ? "Existing vault" : "New folder",
			cls: result.isExistingVault ? "fvo-badge fvo-badge-vault" : "fvo-badge fvo-badge-new",
		});
		badge.setAttr(
			"aria-label",
			result.isExistingVault
				? `This folder already contains a ${configDir} directory`
				: `This folder does not yet contain a ${configDir} directory`
		);
		this.statusEl.createSpan({
			text: ` ${result.normalizedPath}`,
			cls: "fvo-status-ok",
		});
	}

	private renderRecentFolders(): void {
		if (!this.recentContainerEl) {
			return;
		}
		this.recentContainerEl.empty();

		const recents = this.settings.recentFolders;
		if (!recents || recents.length === 0) {
			return;
		}

		this.recentContainerEl.createEl("h4", { text: "Recent folders" });
		const listEl = this.recentContainerEl.createDiv({ cls: "fvo-recent-list" });

		for (const entry of recents) {
			this.renderRecentEntry(listEl, entry);
		}
	}

	private renderRecentEntry(container: HTMLElement, entry: RecentFolderEntry): void {
		const row = container.createDiv({ cls: "fvo-recent-item" });
		const info = row.createDiv({ cls: "fvo-recent-info" });
		info.createDiv({ text: entry.path, cls: "fvo-recent-path" });

		const metaText = entry.isExistingVault ? "Existing vault" : "Folder";
		info.createDiv({ text: metaText, cls: "fvo-recent-meta" });

		const actions = row.createDiv({ cls: "fvo-recent-actions" });
		const openBtn = actions.createEl("button", { text: "Open", cls: "mod-cta" });
		openBtn.addEventListener("click", () => {
			void this.openSelectedPath(entry.path);
		});

		const removeBtn = actions.createEl("button", { text: "Remove" });
		removeBtn.addEventListener("click", () => {
			void (async () => {
				try {
					await this.callbacks.onRemoveRecent(entry.path);
					this.renderRecentFolders();
				} catch (err) {
					console.error("Failed to remove recent folder:", err);
				}
			})();
		});
	}

	private async submitCurrentPath(): Promise<void> {
		const raw = this.currentInput.trim();
		if (!raw) {
			return;
		}
		await this.openSelectedPath(raw);
	}

	private async openSelectedPath(rawPath: string): Promise<void> {
		const opened = await this.callbacks.onOpenFolder(rawPath);
		if (opened) {
			this.close();
		}
	}
}
