export type OpenMethod = "auto" | "ipc" | "cli";

export type PlatformId = "win32" | "darwin" | "linux" | "unsupported";

export interface RecentFolderEntry {
	path: string;
	lastOpenedAt: number;
	isExistingVault: boolean;
}

export interface FolderVaultOpenerSettings {
	/** Optional override path to the Obsidian desktop executable (e.g., Obsidian.exe). Empty = auto-detect. */
	obsidianExecutablePath: string;
	/** Optional override path to the Obsidian CLI executable (e.g., Obsidian.com). Empty = auto-detect. */
	obsidianCliPath: string;
	/** Directory where portable Windows integration scripts are written. Empty = OS per-user default. */
	helperScriptsDir: string;
	/** Maximum seconds to wait for Obsidian CLI readiness when launching externally. */
	cliTimeoutSeconds: number;
	/** Method used to open folders from within Obsidian. */
	openMethod: OpenMethod;
	/** Prompt for confirmation before opening a folder that does not already have a .obsidian folder. */
	confirmNewVault: boolean;
	/** Show a ribbon icon for quick access to the Folder Opener modal. */
	showRibbonIcon: boolean;
	/** Maximum number of recent folders to store (0 disables tracking). */
	maxRecentFolders: number;
	/** Optional initial directory for folder browsing or path suggestions. */
	defaultBrowseDir: string;
	/** Recently opened folder paths. */
	recentFolders: RecentFolderEntry[];
}

export const DEFAULT_SETTINGS: FolderVaultOpenerSettings = {
	obsidianExecutablePath: "",
	obsidianCliPath: "",
	helperScriptsDir: "",
	cliTimeoutSeconds: 30,
	openMethod: "auto",
	confirmNewVault: false,
	showRibbonIcon: true,
	maxRecentFolders: 10,
	defaultBrowseDir: "",
	recentFolders: [],
};

export interface PathValidationResult {
	valid: boolean;
	normalizedPath: string;
	exists: boolean;
	isDirectory: boolean;
	isFile: boolean;
	isExistingVault: boolean;
	error?: string;
}

export interface DetectedObsidianPaths {
	executablePath: string | null;
	cliPath: string | null;
	searchedPaths: string[];
}

export interface ValidationCheckItem {
	id: string;
	label: string;
	ok: boolean;
	severity: "ok" | "warning" | "error" | "info";
	detail: string;
	resolvedPath?: string;
}

export interface WindowsIntegrationStatus {
	supported: boolean;
	helperDir: string;
	helperDirExists: boolean;
	launcherScriptExists: boolean;
	cmdWrapperExists: boolean;
	configFileExists: boolean;
	contextMenuFolderInstalled: boolean;
	contextMenuBackgroundInstalled: boolean;
	contextMenuPointsToCurrentHelper: boolean;
	inUserPath: boolean;
}
