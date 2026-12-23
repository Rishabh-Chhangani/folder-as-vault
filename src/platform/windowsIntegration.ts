import * as fs from "fs";
import * as path from "path";
import type { WindowsIntegrationStatus } from "../types";
import { validateCreatableDirectoryPath } from "../utils/pathUtils";
import { runProcess } from "./processRunner";
import {
	generateHelperConfigJson,
	generateObsCmdScript,
	generateOpenObsidianPowerShellScript,
	type HelperScriptConfig,
} from "./windowsScripts";
import {
	MODERN_MENU_DLL_BASE64,
	MODERN_MENU_HOST_BASE64,
	MODERN_MENU_ICON_BASE64,
	MODERN_MENU_LOGO_BASE64,
	MODERN_MENU_MANIFEST,
} from "./modernMenuAssets";

const REG_KEY_DIRECTORY = "HKCU\\Software\\Classes\\Directory\\shell\\OpenWithObsidian";
const REG_KEY_BACKGROUND = "HKCU\\Software\\Classes\\Directory\\Background\\shell\\OpenWithObsidian";
const REG_KEY_DIRECTORY_CMD = `${REG_KEY_DIRECTORY}\\command`;
const REG_KEY_BACKGROUND_CMD = `${REG_KEY_BACKGROUND}\\command`;
const MODERN_PACKAGE_NAME = "FolderVaultOpener.ModernMenu";

function escapePowerShell(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Installs the Windows 11 IExplorerCommand via a per-user sparse package.
 * The classic HKCU shell verbs are deliberately left untouched.
 */
export async function installModernExplorerContextMenu(
	rawHelperDir: string,
	config: HelperScriptConfig
): Promise<{ helperDir: string }> {
	assertWindows();
	const { helperDir } = syncHelperScripts(rawHelperDir, config);
	fs.writeFileSync(path.win32.join(helperDir, "ModernVaultCommand.dll"), Buffer.from(MODERN_MENU_DLL_BASE64, "base64"));
	fs.writeFileSync(path.win32.join(helperDir, "ModernVaultHost.exe"), Buffer.from(MODERN_MENU_HOST_BASE64, "base64"));

	const assetsDir = path.win32.join(helperDir, "Assets");
	fs.mkdirSync(assetsDir, { recursive: true });
	fs.writeFileSync(path.win32.join(assetsDir, "Logo.png"), Buffer.from(MODERN_MENU_LOGO_BASE64, "base64"));
	fs.writeFileSync(path.win32.join(assetsDir, "Logo.ico"), Buffer.from(MODERN_MENU_ICON_BASE64, "base64"));

	const manifestPath = path.win32.join(helperDir, "AppxManifest.xml");
	fs.writeFileSync(manifestPath, MODERN_MENU_MANIFEST, "utf8");
	const installCommand = `$ErrorActionPreference='Stop'; Get-AppxPackage -Name ${escapePowerShell(MODERN_PACKAGE_NAME)} | Remove-AppxPackage; Add-AppxPackage -Register -Path ${escapePowerShell(manifestPath)} -ExternalLocation ${escapePowerShell(helperDir)}`;
	const install = await runProcess("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", installCommand]);
	if (install.exitCode !== 0) throw new Error(`Failed to register modern context menu: ${install.stderr || install.stdout || install.errorMessage}`);
	return { helperDir };
}

/** Removes only the modern sparse-package registration. */
export async function uninstallModernExplorerContextMenu(): Promise<void> {
	assertWindows();
	const command = `$ErrorActionPreference='Stop'; Get-AppxPackage -Name ${escapePowerShell(MODERN_PACKAGE_NAME)} | Remove-AppxPackage`;
	const result = await runProcess("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]);
	if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout || result.errorMessage || "Failed to remove modern context menu.");
}

function assertWindows(): void {
	if (process.platform !== "win32") {
		throw new Error("Windows Explorer and terminal integration is only supported on Windows.");
	}
}

export function getHelperFilePaths(helperDir: string): {
	launcherScriptPath: string;
	cmdWrapperPath: string;
	configPath: string;
} {
	return {
		launcherScriptPath: path.win32.join(helperDir, "OpenObsidian.ps1"),
		cmdWrapperPath: path.win32.join(helperDir, "obs.cmd"),
		configPath: path.win32.join(helperDir, "config.json"),
	};
}

/**
 * Writes portable OpenObsidian.ps1, obs.cmd, and config.json into the user's helper directory.
 */
export function syncHelperScripts(
	rawHelperDir: string,
	config: HelperScriptConfig
): { helperDir: string; filesWritten: string[] } {
	const validation = validateCreatableDirectoryPath(rawHelperDir);
	if (!validation.valid) {
		throw new Error(validation.error ?? "Invalid helper scripts directory.");
	}

	const helperDir = validation.normalizedPath;
	fs.mkdirSync(helperDir, { recursive: true });

	const files = getHelperFilePaths(helperDir);
	fs.writeFileSync(files.launcherScriptPath, generateOpenObsidianPowerShellScript(), "utf8");
	fs.writeFileSync(files.cmdWrapperPath, generateObsCmdScript(), "utf8");
	fs.writeFileSync(files.configPath, generateHelperConfigJson(config), "utf8");

	return {
		helperDir,
		filesWritten: [files.launcherScriptPath, files.cmdWrapperPath, files.configPath],
	};
}

/**
 * Builds the HKCU Explorer command line pointing to the portable launcher script.
 */
export function buildContextMenuCommand(launcherScriptPath: string, targetArg: "%1" | "%V"): string {
	return `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${launcherScriptPath}" -Gui -FolderPath "${targetArg}"`;
}

/**
 * Installs or updates the per-user Windows Explorer context menu entries via HKCU (no admin required).
 */
export async function installExplorerContextMenu(
	rawHelperDir: string,
	obsidianExePath: string | null,
	config: HelperScriptConfig
): Promise<{ helperDir: string }> {
	assertWindows();
	const { helperDir } = syncHelperScripts(rawHelperDir, config);
	const { launcherScriptPath } = getHelperFilePaths(helperDir);

	const regOperations: Array<string[]> = [
		["add", REG_KEY_DIRECTORY, "/ve", "/t", "REG_SZ", "/d", "Open with Obsidian", "/f"],
		[
			"add",
			REG_KEY_DIRECTORY_CMD,
			"/ve",
			"/t",
			"REG_SZ",
			"/d",
			buildContextMenuCommand(launcherScriptPath, "%1"),
			"/f",
		],
		["add", REG_KEY_BACKGROUND, "/ve", "/t", "REG_SZ", "/d", "Open current folder with Obsidian", "/f"],
		[
			"add",
			REG_KEY_BACKGROUND_CMD,
			"/ve",
			"/t",
			"REG_SZ",
			"/d",
			buildContextMenuCommand(launcherScriptPath, "%V"),
			"/f",
		],
	];

	if (obsidianExePath && fs.existsSync(obsidianExePath)) {
		const iconValue = `${obsidianExePath},0`;
		regOperations.push(
			["add", REG_KEY_DIRECTORY, "/v", "Icon", "/t", "REG_SZ", "/d", iconValue, "/f"],
			["add", REG_KEY_BACKGROUND, "/v", "Icon", "/t", "REG_SZ", "/d", iconValue, "/f"]
		);
	}

	for (const args of regOperations) {
		const res = await runProcess("reg.exe", args);
		if (res.exitCode !== 0) {
			throw new Error(
				`Failed to update Windows Registry (${args[1]}): ${res.stderr || res.errorMessage || "Unknown error"}`
			);
		}
	}

	return { helperDir };
}

/**
 * Removes the per-user Windows Explorer context menu entries cleanly.
 */
export async function uninstallExplorerContextMenu(): Promise<void> {
	assertWindows();
	for (const key of [REG_KEY_DIRECTORY, REG_KEY_BACKGROUND]) {
		const query = await runProcess("reg.exe", ["query", key]);
		if (query.exitCode === 0) {
			const del = await runProcess("reg.exe", ["delete", key, "/f"]);
			if (del.exitCode !== 0) {
				throw new Error(
					`Failed to remove registry key (${key}): ${del.stderr || del.errorMessage || "Unknown error"}`
				);
			}
		}
	}
}

/**
 * Checks whether a directory is already listed in the persisted User PATH environment variable.
 */
export function parsePathEntries(rawPathValue: string): string[] {
	return rawPathValue
		.split(";")
		.map((entry) => entry.trim().replace(/\\+$/, ""))
		.filter(Boolean);
}

export function isDirInPathList(dirPath: string, rawPathValue: string): boolean {
	const target = dirPath.trim().replace(/\\+$/, "").toLowerCase();
	if (!target) {
		return false;
	}
	return parsePathEntries(rawPathValue).some((entry) => entry.toLowerCase() === target);
}

export type RegistryPathValueType = "REG_SZ" | "REG_EXPAND_SZ";

export interface ParsedRegistryPathResult {
	exists: boolean;
	regType: RegistryPathValueType;
	value: string;
}

/**
 * Parses `reg.exe query HKCU\Environment /v Path` output while preserving
 * whether the existing value is `REG_SZ` or `REG_EXPAND_SZ`.
 */
export function parseRegistryPathQueryOutput(stdout: string): ParsedRegistryPathResult {
	const match = stdout.match(/^\s*Path\s+(REG_EXPAND_SZ|REG_SZ)\s*(.*)$/im);
	if (!match) {
		return {
			exists: false,
			regType: "REG_EXPAND_SZ",
			value: "",
		};
	}
	const regType = match[1].toUpperCase() === "REG_SZ" ? "REG_SZ" : "REG_EXPAND_SZ";
	return {
		exists: true,
		regType,
		value: match[2].trim(),
	};
}

/**
 * Computes the updated User PATH string when adding `helperDir`,
 * preserving all existing entries verbatim and avoiding duplicates.
 */
export function computeUpdatedUserPathForAdd(
	rawPathValue: string,
	helperDir: string
): { changed: boolean; nextValue: string } {
	const normalizedTarget = helperDir.trim().replace(/\\+$/, "");
	if (!normalizedTarget) {
		throw new Error("Helper directory path cannot be empty.");
	}
	if (isDirInPathList(normalizedTarget, rawPathValue)) {
		return { changed: false, nextValue: rawPathValue };
	}
	const existingEntries = rawPathValue
		.split(";")
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	return {
		changed: true,
		nextValue: [...existingEntries, normalizedTarget].join(";"),
	};
}

/**
 * Computes the updated User PATH string when removing `helperDir`,
 * removing only matching entries and preserving all other entries verbatim.
 */
export function computeUpdatedUserPathForRemove(
	rawPathValue: string,
	helperDir: string
): { changed: boolean; nextValue: string } {
	const normalizedTarget = helperDir.trim().replace(/\\+$/, "").toLowerCase();
	if (!normalizedTarget || !rawPathValue.trim()) {
		return { changed: false, nextValue: rawPathValue };
	}
	const existingEntries = rawPathValue
		.split(";")
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	const filtered = existingEntries.filter(
		(entry) => entry.replace(/\\+$/, "").toLowerCase() !== normalizedTarget
	);
	if (filtered.length === existingEntries.length) {
		return { changed: false, nextValue: rawPathValue };
	}
	return {
		changed: true,
		nextValue: filtered.join(";"),
	};
}

async function getPersistedUserPathInfo(): Promise<ParsedRegistryPathResult> {
	const res = await runProcess("reg.exe", ["query", "HKCU\\Environment", "/v", "Path"]);
	if (res.exitCode !== 0 || !res.stdout) {
		return {
			exists: false,
			regType: "REG_EXPAND_SZ",
			value: "",
		};
	}
	return parseRegistryPathQueryOutput(res.stdout);
}

async function getPersistedUserPath(): Promise<string> {
	const info = await getPersistedUserPathInfo();
	return info.value;
}

/**
 * Best-effort broadcast of WM_SETTINGCHANGE ("Environment") with a short timeout
 * so Windows Explorer and newly opened shells pick up HKCU\Environment changes.
 */
async function notifyWindowsEnvironmentChanged(): Promise<void> {
	const psNotify =
		"Add-Type -Namespace Win32 -Name NativeMethods -MemberDefinition " +
		"'[DllImport(\"user32.dll\", SetLastError = true, CharSet = CharSet.Auto)] " +
		"public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'; " +
		"$result = [UIntPtr]::Zero; " +
		"[void][Win32.NativeMethods]::SendMessageTimeout([IntPtr]0xffff, 0x001A, [UIntPtr]::Zero, 'Environment', 0x0002, 1000, [ref]$result)";

	await runProcess(
		"powershell.exe",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psNotify],
		{ timeoutMs: 5000 }
	);
}

/**
 * Adds the helper directory to persisted User PATH (`HKCU\Environment\Path`),
 * preserving existing entries and REG_SZ / REG_EXPAND_SZ value type.
 */
export async function addHelperDirToUserPath(rawHelperDir: string): Promise<{ added: boolean; helperDir: string }> {
	assertWindows();
	const validation = validateCreatableDirectoryPath(rawHelperDir);
	if (!validation.valid) {
		throw new Error(validation.error ?? "Invalid helper scripts directory.");
	}
	const helperDir = validation.normalizedPath;

	const current = await getPersistedUserPathInfo();
	const { changed, nextValue } = computeUpdatedUserPathForAdd(current.value, helperDir);
	if (!changed) {
		return { added: false, helperDir };
	}

	const writeRes = await runProcess("reg.exe", [
		"add",
		"HKCU\\Environment",
		"/v",
		"Path",
		"/t",
		current.regType,
		"/d",
		nextValue,
		"/f",
	]);

	if (writeRes.exitCode !== 0) {
		throw new Error(
			`Failed to update User PATH: ${writeRes.stderr || writeRes.errorMessage || "Unknown error"}`
		);
	}

	await notifyWindowsEnvironmentChanged();

	return {
		added: true,
		helperDir,
	};
}

/**
 * Removes only the helper directory from persisted User PATH (`HKCU\Environment\Path`),
 * preserving all other entries and REG_SZ / REG_EXPAND_SZ value type.
 */
export async function removeHelperDirFromUserPath(rawHelperDir: string): Promise<{ removed: boolean; helperDir: string }> {
	assertWindows();
	const validation = validateCreatableDirectoryPath(rawHelperDir);
	if (!validation.valid) {
		throw new Error(validation.error ?? "Invalid helper scripts directory.");
	}
	const helperDir = validation.normalizedPath;

	const current = await getPersistedUserPathInfo();
	if (!current.exists) {
		return { removed: false, helperDir };
	}

	const { changed, nextValue } = computeUpdatedUserPathForRemove(current.value, helperDir);
	if (!changed) {
		return { removed: false, helperDir };
	}

	const regRes = nextValue
		? await runProcess("reg.exe", [
				"add",
				"HKCU\\Environment",
				"/v",
				"Path",
				"/t",
				current.regType,
				"/d",
				nextValue,
				"/f",
			])
		: await runProcess("reg.exe", ["delete", "HKCU\\Environment", "/v", "Path", "/f"]);

	if (regRes.exitCode !== 0) {
		throw new Error(`Failed to remove directory from User PATH: ${regRes.stderr || regRes.errorMessage || "Unknown error"}`);
	}

	await notifyWindowsEnvironmentChanged();

	return {
		removed: true,
		helperDir,
	};
}

/**
 * Inspects current Windows integration state (helper files, HKCU registry keys, User PATH).
 */
export async function getWindowsIntegrationStatus(helperDir: string): Promise<WindowsIntegrationStatus> {
	const files = getHelperFilePaths(helperDir);
	const helperDirExists = fs.existsSync(helperDir) && fs.statSync(helperDir).isDirectory();
	const launcherScriptExists = fs.existsSync(files.launcherScriptPath);
	const cmdWrapperExists = fs.existsSync(files.cmdWrapperPath);
	const configFileExists = fs.existsSync(files.configPath);

	if (process.platform !== "win32") {
		return {
			supported: false,
			helperDir,
			helperDirExists,
			launcherScriptExists,
			cmdWrapperExists,
			configFileExists,
			contextMenuFolderInstalled: false,
			contextMenuBackgroundInstalled: false,
			contextMenuPointsToCurrentHelper: false,
			inUserPath: false,
		};
	}

	const [dirQuery, bgQuery, userPath] = await Promise.all([
		runProcess("reg.exe", ["query", REG_KEY_DIRECTORY_CMD, "/ve"]),
		runProcess("reg.exe", ["query", REG_KEY_BACKGROUND_CMD, "/ve"]),
		getPersistedUserPath(),
	]);

	const contextMenuFolderInstalled = dirQuery.exitCode === 0;
	const contextMenuBackgroundInstalled = bgQuery.exitCode === 0;
	const normalizedLauncher = files.launcherScriptPath.toLowerCase();
	const pointsToCurrent =
		contextMenuFolderInstalled &&
		contextMenuBackgroundInstalled &&
		dirQuery.stdout.toLowerCase().includes(normalizedLauncher) &&
		bgQuery.stdout.toLowerCase().includes(normalizedLauncher);

	return {
		supported: true,
		helperDir,
		helperDirExists,
		launcherScriptExists,
		cmdWrapperExists,
		configFileExists,
		contextMenuFolderInstalled,
		contextMenuBackgroundInstalled,
		contextMenuPointsToCurrentHelper: pointsToCurrent,
		inUserPath: isDirInPathList(helperDir, userPath),
	};
}
