import { App, Modal, Setting } from "obsidian";

export interface ConfirmModalOptions {
	title: string;
	message: string;
	confirmLabel?: string;
	cancelLabel?: string;
	isWarning?: boolean;
}

export class ConfirmModal extends Modal {
	private readonly options: ConfirmModalOptions;
	private resolved = false;
	private readonly resolvePromise: (value: boolean) => void;

	private constructor(
		app: App,
		options: ConfirmModalOptions,
		resolvePromise: (value: boolean) => void
	) {
		super(app);
		this.options = options;
		this.resolvePromise = resolvePromise;
	}

	static prompt(app: App, options: ConfirmModalOptions): Promise<boolean> {
		return new Promise((resolve) => {
			const modal = new ConfirmModal(app, options, resolve);
			modal.open();
		});
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl("h3", { text: this.options.title });
		contentEl.createEl("p", {
			text: this.options.message,
			cls: "fvo-confirm-message",
		});

		new Setting(contentEl)
			.addButton((btn) =>
				btn
					.setButtonText(this.options.cancelLabel ?? "Cancel")
					.onClick(() => {
						this.finish(false);
					})
			)
			.addButton((btn) => {
				btn.setButtonText(this.options.confirmLabel ?? "Confirm");
				if (this.options.isWarning) {
					btn.setDestructive();
				} else {
					btn.setCta();
				}
				btn.onClick(() => {
					this.finish(true);
				});
			});
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.resolved) {
			this.resolved = true;
			this.resolvePromise(false);
		}
	}

	private finish(result: boolean): void {
		if (!this.resolved) {
			this.resolved = true;
			this.resolvePromise(result);
		}
		this.close();
	}
}
