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

const REG_KEY_DIRECTORY = "HKCU\\Software\\Classes\\Directory\\shell\\OpenWithObsidian";
const REG_KEY_BACKGROUND = "HKCU\\Software\\Classes\\Directory\\Background\\shell\\OpenWithObsidian";
const REG_KEY_DIRECTORY_CMD = `${REG_KEY_DIRECTORY}\\command`;
const REG_KEY_BACKGROUND_CMD = `${REG_KEY_BACKGROUND}\\command`;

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

async function getPersistedUserPath(): Promise<string> {
	const res = await runProcess("reg.exe", ["query", "HKCU\\Environment", "/v", "Path"]);
	if (res.exitCode !== 0 || !res.stdout) {
		return "";
	}
	// Format: `    Path    REG_EXPAND_SZ    C:\foo;C:\bar`
	const match = res.stdout.match(/Path\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
	return match ? match[1].trim() : "";
}

/**
 * Adds the helper directory to User PATH without interpolating paths into a shell command string.
 */
export async function addHelperDirToUserPath(rawHelperDir: string): Promise<{ added: boolean; helperDir: string }> {
	assertWindows();
	const validation = validateCreatableDirectoryPath(rawHelperDir);
	if (!validation.valid) {
		throw new Error(validation.error ?? "Invalid helper scripts directory.");
	}
	const helperDir = validation.normalizedPath;

	const psCommand =
		"$target = $env:FVO_TARGET_DIR.TrimEnd('\\'); " +
		"$current = [Environment]::GetEnvironmentVariable('Path', 'User'); " +
		"$parts = @(); if ($current) { $parts = $current -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } }; " +
		"$exists = $parts | Where-Object { $_.Trim().TrimEnd('\\').ToLowerInvariant() -eq $target.ToLowerInvariant() }; " +
		"if ($exists) { Write-Output 'ALREADY_PRESENT'; exit 0 }; " +
		"$updated = if ($parts.Count -gt 0) { ($parts + $target) -join ';' } else { $target }; " +
		"[Environment]::SetEnvironmentVariable('Path', $updated, 'User'); " +
		"Write-Output 'ADDED'";

	const res = await runProcess(
		"powershell.exe",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCommand],
		{
			env: { ...process.env, FVO_TARGET_DIR: helperDir },
			timeoutMs: 15000,
		}
	);

	if (res.exitCode !== 0) {
		throw new Error(`Failed to update User PATH: ${res.stderr || res.errorMessage || "Unknown error"}`);
	}

	return {
		added: res.stdout.includes("ADDED"),
		helperDir,
	};
}

/**
 * Removes the helper directory from User PATH safely.
 */
export async function removeHelperDirFromUserPath(rawHelperDir: string): Promise<{ removed: boolean; helperDir: string }> {
	assertWindows();
	const validation = validateCreatableDirectoryPath(rawHelperDir);
	if (!validation.valid) {
		throw new Error(validation.error ?? "Invalid helper scripts directory.");
	}
	const helperDir = validation.normalizedPath;

	const psCommand =
		"$target = $env:FVO_TARGET_DIR.TrimEnd('\\').ToLowerInvariant(); " +
		"$current = [Environment]::GetEnvironmentVariable('Path', 'User'); " +
		"if ([string]::IsNullOrWhiteSpace($current)) { Write-Output 'NOT_PRESENT'; exit 0 }; " +
		"$parts = $current -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }; " +
		"$filtered = @($parts | Where-Object { $_.Trim().TrimEnd('\\').ToLowerInvariant() -ne $target }); " +
		"if ($filtered.Count -eq $parts.Count) { Write-Output 'NOT_PRESENT'; exit 0 }; " +
		"[Environment]::SetEnvironmentVariable('Path', ($filtered -join ';'), 'User'); " +
		"Write-Output 'REMOVED'";

	const res = await runProcess(
		"powershell.exe",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCommand],
		{
			env: { ...process.env, FVO_TARGET_DIR: helperDir },
			timeoutMs: 15000,
		}
	);

	if (res.exitCode !== 0) {
		throw new Error(`Failed to remove directory from User PATH: ${res.stderr || res.errorMessage || "Unknown error"}`);
	}

	return {
		removed: res.stdout.includes("REMOVED"),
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
