import {
	DEFAULT_SETTINGS,
	type FolderVaultOpenerSettings,
	type OpenMethod,
	type RecentFolderEntry,
} from "../types";

export function sanitizeLoadedSettings(
	raw: Partial<FolderVaultOpenerSettings> | null | undefined
): FolderVaultOpenerSettings {
	const merged = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
	const validOpenMethods: OpenMethod[] = ["auto", "ipc", "cli"];
	const timeout =
		typeof merged.cliTimeoutSeconds === "number" &&
		Number.isFinite(merged.cliTimeoutSeconds)
			? Math.min(120, Math.max(5, Math.round(merged.cliTimeoutSeconds)))
			: DEFAULT_SETTINGS.cliTimeoutSeconds;

	const maxRecent =
		typeof merged.maxRecentFolders === "number" &&
		Number.isFinite(merged.maxRecentFolders)
			? Math.min(50, Math.max(0, Math.round(merged.maxRecentFolders)))
			: DEFAULT_SETTINGS.maxRecentFolders;

	const recentFolders: RecentFolderEntry[] = Array.isArray(merged.recentFolders)
		? merged.recentFolders
				.filter(
					(item): item is RecentFolderEntry =>
						Boolean(item) &&
						typeof item.path === "string" &&
						item.path.trim().length > 0
				)
				.slice(0, maxRecent)
				.map((item) => ({
					path: item.path,
					lastOpenedAt:
						typeof item.lastOpenedAt === "number" ? item.lastOpenedAt : Date.now(),
					isExistingVault: Boolean(item.isExistingVault),
				}))
		: [];

	return {
		obsidianExecutablePath:
			typeof merged.obsidianExecutablePath === "string"
				? merged.obsidianExecutablePath.trim()
				: "",
		obsidianCliPath:
			typeof merged.obsidianCliPath === "string" ? merged.obsidianCliPath.trim() : "",
		helperScriptsDir:
			typeof merged.helperScriptsDir === "string" ? merged.helperScriptsDir.trim() : "",
		cliTimeoutSeconds: timeout,
		openMethod: validOpenMethods.includes(merged.openMethod)
			? merged.openMethod
			: DEFAULT_SETTINGS.openMethod,
		confirmNewVault: Boolean(merged.confirmNewVault),
		showRibbonIcon:
			typeof merged.showRibbonIcon === "boolean"
				? merged.showRibbonIcon
				: DEFAULT_SETTINGS.showRibbonIcon,
		maxRecentFolders: maxRecent,
		defaultBrowseDir:
			typeof merged.defaultBrowseDir === "string" ? merged.defaultBrowseDir.trim() : "",
		recentFolders,
	};
}
