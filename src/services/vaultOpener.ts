import type {
	FolderVaultOpenerSettings,
	PathValidationResult,
	ValidationCheckItem,
} from "../types";
import {
	encodeUtf8Base64,
	validateCreatableDirectoryPath,
	validateExecutablePath,
	validateFolderPath,
} from "../utils/pathUtils";
import {
	detectObsidianPaths,
	getDefaultHelperScriptsDir,
	getPlatformDisplayName,
	isWindows,
} from "../platform/platformAdapter";
import { runProcess } from "../platform/processRunner";
import { getWindowsIntegrationStatus } from "../platform/windowsIntegration";

export interface ResolvedEffectiveConfig {
	executablePath: string | null;
	cliPath: string | null;
	helperScriptsDir: string;
	executableSource: "configured" | "auto-detected" | "missing";
	cliSource: "configured" | "auto-detected" | "missing";
	helperDirSource: "configured" | "default";
}

export interface OpenVaultResult {
	ok: boolean;
	openedPath?: string;
	isExistingVault?: boolean;
	methodUsed?: "ipc" | "cli";
	error?: string;
}

export function resolveEffectiveConfig(settings: FolderVaultOpenerSettings): ResolvedEffectiveConfig {
	const detected = detectObsidianPaths();

	let executablePath: string | null = null;
	let executableSource: "configured" | "auto-detected" | "missing" = "missing";
	if (settings.obsidianExecutablePath.trim()) {
		const check = validateExecutablePath(settings.obsidianExecutablePath);
		if (check.valid) {
			executablePath = check.normalizedPath;
			executableSource = "configured";
		}
	} else if (detected.executablePath) {
		executablePath = detected.executablePath;
		executableSource = "auto-detected";
	}

	let cliPath: string | null = null;
	let cliSource: "configured" | "auto-detected" | "missing" = "missing";
	if (settings.obsidianCliPath.trim()) {
		const check = validateExecutablePath(settings.obsidianCliPath);
		if (check.valid) {
			cliPath = check.normalizedPath;
			cliSource = "configured";
		}
	} else if (detected.cliPath) {
		cliPath = detected.cliPath;
		cliSource = "auto-detected";
	}

	const configuredHelper = settings.helperScriptsDir.trim();
	const helperScriptsDir = configuredHelper || getDefaultHelperScriptsDir();

	return {
		executablePath,
		cliPath,
		helperScriptsDir,
		executableSource,
		cliSource,
		helperDirSource: configuredHelper ? "configured" : "default",
	};
}

function getElectronIpcRenderer(): {
	sendSync?: (channel: string, ...args: unknown[]) => unknown;
} | null {
	try {
		const win = window as unknown as {
			electron?: { ipcRenderer?: { sendSync?: (channel: string, ...args: unknown[]) => unknown } };
		};
		return win?.electron?.ipcRenderer ?? null;
	} catch {
		return null;
	}
}

/**
 * Opens a validated folder path via Obsidian's desktop Electron IPC (`vault-open`).
 * Does not modify any existing vault configuration files.
 */
function tryOpenViaIpc(folderPath: string): { ok: boolean; error?: string } {
	const ipc = getElectronIpcRenderer();
	if (!ipc || typeof ipc.sendSync !== "function") {
		return { ok: false, error: "Desktop Electron IPC is unavailable in this environment." };
	}

	try {
		const result = ipc.sendSync("vault-open", folderPath, false);
		if (result === true) {
			return { ok: true };
		}
		return {
			ok: false,
			error: `Obsidian declined to open the folder (IPC returned ${String(result)}).`,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return { ok: false, error: `IPC vault-open failed: ${message}` };
	}
}

/**
 * Opens a validated folder path via Obsidian CLI (`Obsidian.com eval`).
 */
async function tryOpenViaCli(
	cliPath: string,
	folderPath: string,
	timeoutSeconds: number
): Promise<{ ok: boolean; error?: string }> {
	const encoded = encodeUtf8Base64(folderPath);
	const jsCode = `const p = new TextDecoder().decode(Uint8Array.from(atob('${encoded}'), c => c.charCodeAt(0))); window.electron.ipcRenderer.sendSync('vault-open', p, false)`;

	const res = await runProcess(cliPath, ["eval", `code=${jsCode}`], {
		timeoutMs: Math.max(5, timeoutSeconds) * 1000,
	});

	if (res.exitCode !== 0) {
		return {
			ok: false,
			error: `Obsidian CLI exited with code ${res.exitCode}: ${res.stderr || res.stdout || res.errorMessage || "Unknown CLI error"}`,
		};
	}

	if (/^Error:/m.test(res.stdout) || !/=>\s*true\b/.test(res.stdout)) {
		return {
			ok: false,
			error: `Obsidian CLI failed to open folder. Output: ${res.stdout || "(empty)"}`,
		};
	}

	return { ok: true };
}

/**
 * Validates a target folder and opens it as an Obsidian vault without altering existing `.obsidian` configs.
 */
export async function openFolderAsVault(
	rawPath: string,
	settings: FolderVaultOpenerSettings,
	options?: {
		configDir?: string;
		confirmNewVault?: (validation: PathValidationResult) => Promise<boolean>;
	}
): Promise<OpenVaultResult> {
	const validation = validateFolderPath(rawPath, {
		configDir: options?.configDir,
	});
	if (!validation.valid) {
		return {
			ok: false,
			error: validation.error ?? "Invalid folder path.",
		};
	}

	if (!validation.isExistingVault && settings.confirmNewVault && options?.confirmNewVault) {
		const approved = await options.confirmNewVault(validation);
		if (!approved) {
			return {
				ok: false,
				error: "Operation cancelled by user.",
			};
		}
	}

	const resolved = resolveEffectiveConfig(settings);
	const method = settings.openMethod;

	if (method === "ipc" || method === "auto") {
		const ipcAttempt = tryOpenViaIpc(validation.normalizedPath);
		if (ipcAttempt.ok) {
			return {
				ok: true,
				openedPath: validation.normalizedPath,
				isExistingVault: validation.isExistingVault,
				methodUsed: "ipc",
			};
		}

		if (method === "ipc") {
			return {
				ok: false,
				error: ipcAttempt.error,
			};
		}

		// Auto mode fallback to CLI if configured/detected
		if (resolved.cliPath) {
			const cliAttempt = await tryOpenViaCli(
				resolved.cliPath,
				validation.normalizedPath,
				settings.cliTimeoutSeconds
			);
			if (cliAttempt.ok) {
				return {
					ok: true,
					openedPath: validation.normalizedPath,
					isExistingVault: validation.isExistingVault,
					methodUsed: "cli",
				};
			}
			return {
				ok: false,
				error: `Both desktop IPC (${ipcAttempt.error}) and Obsidian CLI (${cliAttempt.error}) failed.`,
			};
		}

		return {
			ok: false,
			error: ipcAttempt.error,
		};
	}

	// Explicit CLI mode
	if (!resolved.cliPath) {
		return {
			ok: false,
			error:
				"Obsidian CLI (Obsidian.com) could not be found. Configure the CLI path in Folder Vault Opener settings or switch Open Method to Auto/IPC.",
		};
	}

	const cliAttempt = await tryOpenViaCli(
		resolved.cliPath,
		validation.normalizedPath,
		settings.cliTimeoutSeconds
	);
	if (!cliAttempt.ok) {
		return { ok: false, error: cliAttempt.error };
	}

	return {
		ok: true,
		openedPath: validation.normalizedPath,
		isExistingVault: validation.isExistingVault,
		methodUsed: "cli",
	};
}

/**
 * Validates all user-configured and auto-detected paths and environment readiness.
 */
export async function validateConfiguration(
	settings: FolderVaultOpenerSettings
): Promise<ValidationCheckItem[]> {
	const checks: ValidationCheckItem[] = [];
	const detected = detectObsidianPaths();

	checks.push({
		id: "platform",
		label: "Operating system",
		ok: isWindows(),
		severity: isWindows() ? "ok" : "warning",
		detail: isWindows()
			? "Windows detected — all in-app, Explorer context menu, and terminal features are supported."
			: `${getPlatformDisplayName()} detected — in-app folder opening is available; Windows Explorer & cmd integration is disabled on this OS.`,
	});

	// In-app IPC check
	const ipc = getElectronIpcRenderer();
	checks.push({
		id: "ipc",
		label: "In-app desktop IPC",
		ok: Boolean(ipc && typeof ipc.sendSync === "function"),
		severity: ipc && typeof ipc.sendSync === "function" ? "ok" : "warning",
		detail:
			ipc && typeof ipc.sendSync === "function"
				? "Electron ipcRenderer is available for direct vault opening."
				: "Electron ipcRenderer is not available in this context.",
	});

	// Executable path check
	if (settings.obsidianExecutablePath.trim()) {
		const res = validateExecutablePath(settings.obsidianExecutablePath);
		checks.push({
			id: "exe",
			label: "Obsidian executable",
			ok: res.valid,
			severity: res.valid ? "ok" : "error",
			detail: res.valid
				? `Configured path is valid: ${res.normalizedPath}`
				: res.error ?? "Invalid executable path.",
			resolvedPath: res.normalizedPath || undefined,
		});
	} else if (detected.executablePath) {
		checks.push({
			id: "exe",
			label: "Obsidian executable",
			ok: true,
			severity: "ok",
			detail: `Auto-detected: ${detected.executablePath}`,
			resolvedPath: detected.executablePath,
		});
	} else {
		checks.push({
			id: "exe",
			label: "Obsidian executable",
			ok: false,
			severity: "warning",
			detail: "Could not auto-detect Obsidian executable. Set it manually if using external launchers.",
		});
	}

	// CLI path check
	if (settings.obsidianCliPath.trim()) {
		const res = validateExecutablePath(settings.obsidianCliPath);
		checks.push({
			id: "cli",
			label: "Obsidian CLI (Obsidian.com)",
			ok: res.valid,
			severity: res.valid ? "ok" : "error",
			detail: res.valid
				? `Configured CLI path is valid: ${res.normalizedPath}`
				: res.error ?? "Invalid CLI path.",
			resolvedPath: res.normalizedPath || undefined,
		});
	} else if (detected.cliPath) {
		checks.push({
			id: "cli",
			label: "Obsidian CLI (Obsidian.com)",
			ok: true,
			severity: "ok",
			detail: `Auto-detected: ${detected.cliPath}`,
			resolvedPath: detected.cliPath,
		});
	} else {
		checks.push({
			id: "cli",
			label: "Obsidian CLI (Obsidian.com)",
			ok: false,
			severity: isWindows() ? "warning" : "info",
			detail: isWindows()
				? "Obsidian.com was not found. Needed for Windows Explorer & terminal `obs` integration."
				: "Obsidian.com is Windows-specific and not required on this platform.",
		});
	}

	// Default browse directory check (if specified)
	if (settings.defaultBrowseDir.trim()) {
		const browseCheck = validateFolderPath(settings.defaultBrowseDir);
		checks.push({
			id: "defaultBrowse",
			label: "Default browse folder",
			ok: browseCheck.valid,
			severity: browseCheck.valid ? "ok" : "error",
			detail: browseCheck.valid
				? `Valid directory: ${browseCheck.normalizedPath}`
				: browseCheck.error ?? "Invalid default browse directory.",
			resolvedPath: browseCheck.normalizedPath || undefined,
		});
	}

	// Helper scripts directory & Windows integration
	const helperTarget = settings.helperScriptsDir.trim() || getDefaultHelperScriptsDir();
	const helperValidation = validateCreatableDirectoryPath(helperTarget);
	checks.push({
		id: "helperDir",
		label: "Helper scripts directory",
		ok: helperValidation.valid,
		severity: helperValidation.valid ? "ok" : "error",
		detail: helperValidation.valid
			? `Writable location: ${helperValidation.normalizedPath}`
			: helperValidation.error ?? "Helper directory is not writable.",
		resolvedPath: helperValidation.normalizedPath || undefined,
	});

	if (isWindows() && helperValidation.valid) {
		const status = await getWindowsIntegrationStatus(helperValidation.normalizedPath);
		checks.push({
			id: "winExplorer",
			label: "Windows Explorer context menu",
			ok: status.contextMenuPointsToCurrentHelper,
			severity: status.contextMenuPointsToCurrentHelper ? "ok" : "info",
			detail: status.contextMenuPointsToCurrentHelper
				? "Installed and pointing to the current helper scripts directory."
				: status.contextMenuFolderInstalled || status.contextMenuBackgroundInstalled
				? "Installed, but pointing to a different script path. Click 'Install / Update' to sync."
				: "Not installed. Optional — install from settings to right-click folders in Explorer.",
		});
		checks.push({
			id: "winCli",
			label: "Terminal command (`obs`)",
			ok: status.cmdWrapperExists && status.inUserPath,
			severity: status.cmdWrapperExists && status.inUserPath ? "ok" : "info",
			detail:
				status.cmdWrapperExists && status.inUserPath
					? "obs.cmd is installed and helper directory is in User PATH."
					: status.cmdWrapperExists
					? "obs.cmd exists, but helper directory is not in User PATH yet."
					: "Not installed. Optional — install from settings to use `obs .` in terminal.",
		});
	}

	return checks;
}
