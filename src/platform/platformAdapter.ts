import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { DetectedObsidianPaths, PlatformId } from "../types";
import { stripTrailingSeparatorPreservingRoot } from "../utils/pathUtils";

export interface PlatformEnv {
	platform?: NodeJS.Platform;
	homeDir?: string;
	env?: NodeJS.ProcessEnv;
	execPath?: string;
}

export function getPlatformId(platform: NodeJS.Platform = process.platform): PlatformId {
	if (platform === "win32" || platform === "darwin" || platform === "linux") {
		return platform;
	}
	return "unsupported";
}

export function isWindows(platform: NodeJS.Platform = process.platform): boolean {
	return platform === "win32";
}

export function getPlatformDisplayName(platform: NodeJS.Platform = process.platform): string {
	switch (platform) {
		case "win32":
			return "Windows";
		case "darwin":
			return "macOS";
		case "linux":
			return "Linux";
		default:
			return `Unsupported (${platform})`;
	}
}

/**
 * Returns the portable, per-user default directory for helper scripts (no hardcoded username or drive assumptions).
 */
export function getDefaultHelperScriptsDir(ctx: PlatformEnv = {}): string {
	const platform = ctx.platform ?? process.platform;
	const homeDir = ctx.homeDir ?? os.homedir();
	const env = ctx.env ?? process.env;

	if (platform === "win32") {
		const localAppData =
			env.LOCALAPPDATA && env.LOCALAPPDATA.trim().length > 0
				? env.LOCALAPPDATA.trim()
				: path.win32.join(homeDir, "AppData", "Local");
		return stripTrailingSeparatorPreservingRoot(
			path.win32.join(localAppData, "FolderVaultOpener"),
			"win32"
		);
	}

	if (platform === "darwin") {
		return path.posix.join(homeDir, "Library", "Application Support", "FolderVaultOpener");
	}

	const xdgDataHome =
		env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim().length > 0
			? env.XDG_DATA_HOME.trim()
			: path.posix.join(homeDir, ".local", "share");
	return path.posix.join(xdgDataHome, "folder-vault-opener");
}

function isReadableFile(filePath: string): boolean {
	try {
		return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function findExecutableOnPath(names: string[], envPath: string | undefined, platform: NodeJS.Platform): string | null {
	if (!envPath) {
		return null;
	}
	const delimiter = platform === "win32" ? ";" : ":";
	const pathImpl = platform === "win32" ? path.win32 : path.posix;
	const dirs = envPath.split(delimiter).map((d) => d.trim()).filter(Boolean);

	for (const dir of dirs) {
		for (const name of names) {
			const candidate = pathImpl.join(dir, name);
			if (isReadableFile(candidate)) {
				return candidate;
			}
		}
	}
	return null;
}

/**
 * Auto-detects Obsidian executable and CLI paths portably without hardcoded machine paths.
 */
export function detectObsidianPaths(ctx: PlatformEnv = {}): DetectedObsidianPaths {
	const platform = ctx.platform ?? process.platform;
	const homeDir = ctx.homeDir ?? os.homedir();
	const env = ctx.env ?? process.env;
	const execPath = ctx.execPath ?? process.execPath;

	const searchedPaths: string[] = [];
	let executablePath: string | null = null;
	let cliPath: string | null = null;

	if (platform === "win32") {
		// 1. Check current running Electron executable if it is Obsidian.exe
		if (execPath && path.win32.basename(execPath).toLowerCase() === "obsidian.exe") {
			searchedPaths.push(execPath);
			if (isReadableFile(execPath)) {
				executablePath = execPath;
				const siblingCli = path.win32.join(path.win32.dirname(execPath), "Obsidian.com");
				searchedPaths.push(siblingCli);
				if (isReadableFile(siblingCli)) {
					cliPath = siblingCli;
				}
			}
		}

		// 2. Check PATH for Obsidian.com / Obsidian.exe
		if (!cliPath) {
			const onPathCli = findExecutableOnPath(["Obsidian.com", "obsidian.com"], env.PATH ?? env.Path, "win32");
			if (onPathCli) {
				cliPath = onPathCli;
				searchedPaths.push(onPathCli);
			}
		}
		if (!executablePath) {
			const onPathExe = findExecutableOnPath(["Obsidian.exe", "obsidian.exe"], env.PATH ?? env.Path, "win32");
			if (onPathExe) {
				executablePath = onPathExe;
				searchedPaths.push(onPathExe);
			}
		}

		// 3. Check standard Windows installation directories from environment variables
		const candidateDirs: string[] = [];
		if (env.ProgramFiles) {
			candidateDirs.push(path.win32.join(env.ProgramFiles, "Obsidian"));
		}
		if (env.LOCALAPPDATA) {
			candidateDirs.push(path.win32.join(env.LOCALAPPDATA, "Programs", "Obsidian"));
			candidateDirs.push(path.win32.join(env.LOCALAPPDATA, "Obsidian"));
		} else {
			candidateDirs.push(path.win32.join(homeDir, "AppData", "Local", "Programs", "Obsidian"));
			candidateDirs.push(path.win32.join(homeDir, "AppData", "Local", "Obsidian"));
		}
		if (env["ProgramFiles(x86)"]) {
			candidateDirs.push(path.win32.join(env["ProgramFiles(x86)"], "Obsidian"));
		}

		for (const dir of candidateDirs) {
			if (!cliPath) {
				const candidateCli = path.win32.join(dir, "Obsidian.com");
				searchedPaths.push(candidateCli);
				if (isReadableFile(candidateCli)) {
					cliPath = candidateCli;
				}
			}
			if (!executablePath) {
				const candidateExe = path.win32.join(dir, "Obsidian.exe");
				searchedPaths.push(candidateExe);
				if (isReadableFile(candidateExe)) {
					executablePath = candidateExe;
				}
			}
		}

		// 4. If CLI was found first, verify sibling Obsidian.exe
		if (cliPath && !executablePath) {
			const siblingExe = path.win32.join(path.win32.dirname(cliPath), "Obsidian.exe");
			searchedPaths.push(siblingExe);
			if (isReadableFile(siblingExe)) {
				executablePath = siblingExe;
			}
		}
	} else if (platform === "darwin") {
		const candidates = [
			execPath && execPath.includes("Obsidian.app") ? execPath : "",
			"/Applications/Obsidian.app/Contents/MacOS/Obsidian",
			path.posix.join(homeDir, "Applications", "Obsidian.app", "Contents", "MacOS", "Obsidian"),
		].filter(Boolean);

		for (const candidate of candidates) {
			searchedPaths.push(candidate);
			if (!executablePath && isReadableFile(candidate)) {
				executablePath = candidate;
			}
		}
	} else if (platform === "linux") {
		const candidates = [
			execPath && path.posix.basename(execPath).toLowerCase().includes("obsidian") ? execPath : "",
			"/usr/bin/obsidian",
			"/usr/local/bin/obsidian",
			"/opt/Obsidian/obsidian",
			path.posix.join(homeDir, ".local", "bin", "obsidian"),
		].filter(Boolean);

		const onPath = findExecutableOnPath(["obsidian"], env.PATH, "linux");
		if (onPath) {
			candidates.unshift(onPath);
		}

		for (const candidate of candidates) {
			searchedPaths.push(candidate);
			if (!executablePath && isReadableFile(candidate)) {
				executablePath = candidate;
			}
		}
	}

	return {
		executablePath,
		cliPath,
		searchedPaths: Array.from(new Set(searchedPaths)),
	};
}

interface ElectronDialogLike {
	showOpenDialog: (options: {
		title?: string;
		defaultPath?: string;
		properties: string[];
		filters?: Array<{ name: string; extensions: string[] }>;
	}) => Promise<{ canceled: boolean; filePaths: string[] }>;
}

function getElectronRemoteDialog(): ElectronDialogLike | null {
	try {
		const req = (window as unknown as { require?: (id: string) => unknown }).require;
		if (typeof req !== "function") {
			return null;
		}
		const electron = req("electron") as {
			remote?: { dialog?: ElectronDialogLike };
			dialog?: ElectronDialogLike;
		};
		return electron?.remote?.dialog ?? electron?.dialog ?? null;
	} catch {
		return null;
	}
}

export async function pickFolderDialog(options?: {
	title?: string;
	defaultPath?: string;
}): Promise<{ selectedPath: string | null; canceled: boolean; available: boolean }> {
	const dialog = getElectronRemoteDialog();
	if (!dialog) {
		return { selectedPath: null, canceled: true, available: false };
	}

	try {
		const result = await dialog.showOpenDialog({
			title: options?.title ?? "Select Folder",
			defaultPath: options?.defaultPath || undefined,
			properties: ["openDirectory", "dontAddToRecent"],
		});
		if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
			return { selectedPath: null, canceled: true, available: true };
		}
		return { selectedPath: result.filePaths[0], canceled: false, available: true };
	} catch {
		return { selectedPath: null, canceled: true, available: false };
	}
}

export async function pickFileDialog(options?: {
	title?: string;
	defaultPath?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
}): Promise<{ selectedPath: string | null; canceled: boolean; available: boolean }> {
	const dialog = getElectronRemoteDialog();
	if (!dialog) {
		return { selectedPath: null, canceled: true, available: false };
	}

	try {
		const result = await dialog.showOpenDialog({
			title: options?.title ?? "Select File",
			defaultPath: options?.defaultPath || undefined,
			properties: ["openFile", "dontAddToRecent"],
			filters: options?.filters,
		});
		if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
			return { selectedPath: null, canceled: true, available: true };
		}
		return { selectedPath: result.filePaths[0], canceled: false, available: true };
	} catch {
		return { selectedPath: null, canceled: true, available: false };
	}
}

export async function openPathInSystemFileManager(targetPath: string): Promise<boolean> {
	try {
		const req = (window as unknown as { require?: (id: string) => unknown }).require;
		if (typeof req !== "function") {
			return false;
		}
		const electron = req("electron") as {
			shell?: { openPath?: (p: string) => Promise<string> };
		};
		if (!electron?.shell?.openPath) {
			return false;
		}
		const errMsg = await electron.shell.openPath(targetPath);
		return errMsg === "";
	} catch {
		return false;
	}
}
