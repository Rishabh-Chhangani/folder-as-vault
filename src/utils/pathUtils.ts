import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { PathValidationResult } from "../types";

export interface PathEnvironmentContext {
	platform?: NodeJS.Platform;
	homeDir?: string;
	env?: NodeJS.ProcessEnv;
	baseDir?: string;
	configDir?: string;
}

function hasControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		if (value.charCodeAt(i) <= 0x1f) {
			return true;
		}
	}
	return false;
}

/**
 * Normalizes a user-supplied filesystem path safely across platforms.
 * Preserves support for quoted paths, trailing Windows backslash-quote artifacts,
 * leading `~` home expansion, and Windows `%VAR%` expansion.
 */
export function normalizeRawPath(
	rawPath: string,
	ctx: PathEnvironmentContext = {}
): { ok: true; value: string } | { ok: false; error: string } {
	if (typeof rawPath !== "string") {
		return { ok: false, error: "Path must be a string." };
	}

	if (hasControlChars(rawPath)) {
		return { ok: false, error: "Path contains invalid control characters." };
	}

	let trimmed = rawPath.trim();
	if (!trimmed) {
		return { ok: false, error: "Path cannot be empty." };
	}

	const platform = ctx.platform ?? process.platform;
	const homeDir = ctx.homeDir ?? os.homedir();
	const env = ctx.env ?? process.env;
	const pathImpl = platform === "win32" ? path.win32 : path.posix;

	// Strip matching wrapping quotes pasted from Explorer ("Copy as path") or terminal
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
	) {
		trimmed = trimmed.slice(1, -1).trim();
	}

	// Windows CommandLineToArgvW turns a trailing `\"` from Explorer (%V on drive roots)
	// into a literal trailing double quote.
	if (platform === "win32" && trimmed.endsWith('"')) {
		trimmed = trimmed.slice(0, -1) + "\\";
	}

	if (!trimmed) {
		return { ok: false, error: "Path cannot be empty." };
	}

	// Expand Windows %ENV_VAR% placeholders when defined
	if (platform === "win32" && trimmed.includes("%")) {
		trimmed = trimmed.replace(/%([A-Za-z_][A-Za-z0-9_()]*)%/g, (full, varName: string) => {
			const exact = env[varName];
			if (typeof exact === "string" && exact.length > 0) {
				return exact;
			}
			const upperMatch = Object.keys(env).find(
				(k) => k.toUpperCase() === varName.toUpperCase()
			);
			const matchedValue = upperMatch ? env[upperMatch] : undefined;
			if (matchedValue) {
				return matchedValue;
			}
			return full;
		});
	}

	// Expand leading ~
	if (trimmed === "~") {
		trimmed = homeDir;
	} else if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
		trimmed = pathImpl.join(homeDir, trimmed.slice(2));
	}

	// Resolve relative paths against baseDir (or homeDir if none)
	const isAbs = pathImpl.isAbsolute(trimmed);
	const resolved = isAbs
		? pathImpl.normalize(trimmed)
		: pathImpl.resolve(ctx.baseDir ?? homeDir, trimmed);

	const finalPath = stripTrailingSeparatorPreservingRoot(resolved, platform);
	return { ok: true, value: finalPath };
}

/**
 * Trims trailing path separators while preserving filesystem roots (`C:\`, `\\server\share\`, `/`).
 */
export function stripTrailingSeparatorPreservingRoot(
	targetPath: string,
	platform: NodeJS.Platform = process.platform
): string {
	if (platform === "win32") {
		// Preserve drive root like "C:\"
		if (/^[A-Za-z]:\\?$/.test(targetPath)) {
			return targetPath.slice(0, 2) + "\\";
		}
		return targetPath.replace(/\\+$/, "");
	}
	if (targetPath === "/") {
		return "/";
	}
	return targetPath.replace(/\/+$/, "");
}

/**
 * Checks whether a directory already contains an Obsidian configuration directory.
 */
export function isExistingObsidianVault(
	folderPath: string,
	configDir = ".obsidian"
): boolean {
	try {
		const trimmed = configDir.trim();
		const normalizedConfigDir =
			trimmed && trimmed !== "." && trimmed !== ".." && !trimmed.includes("/") && !trimmed.includes("\\")
				? trimmed
				: ".obsidian";
		const targetConfigDir = path.join(folderPath, normalizedConfigDir);
		if (fs.existsSync(targetConfigDir) && fs.statSync(targetConfigDir).isDirectory()) {
			return true;
		}
		if (normalizedConfigDir !== ".obsidian") {
			const defaultConfigDir = path.join(folderPath, ".obsidian");
			return fs.existsSync(defaultConfigDir) && fs.statSync(defaultConfigDir).isDirectory();
		}
		return false;
	} catch {
		return false;
	}
}

/**
 * Validates that a user-provided path points to an existing, readable directory.
 */
export function validateFolderPath(
	rawPath: string,
	ctx: PathEnvironmentContext = {}
): PathValidationResult {
	const normalized = normalizeRawPath(rawPath, ctx);
	if (!normalized.ok) {
		return {
			valid: false,
			normalizedPath: "",
			exists: false,
			isDirectory: false,
			isFile: false,
			isExistingVault: false,
			error: normalized.error,
		};
	}

	const candidate = normalized.value;
	try {
		if (!fs.existsSync(candidate)) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: false,
				isDirectory: false,
				isFile: false,
				isExistingVault: false,
				error: `Folder does not exist: ${candidate}`,
			};
		}

		const stat = fs.statSync(candidate);
		if (stat.isFile()) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: true,
				isDirectory: false,
				isFile: true,
				isExistingVault: false,
				error: `Target path is a file, not a folder: ${candidate}`,
			};
		}

		if (!stat.isDirectory()) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: true,
				isDirectory: false,
				isFile: false,
				isExistingVault: false,
				error: `Target path is not a folder: ${candidate}`,
			};
		}

		fs.accessSync(candidate, fs.constants.R_OK);
		return {
			valid: true,
			normalizedPath: candidate,
			exists: true,
			isDirectory: true,
			isFile: false,
			isExistingVault: isExistingObsidianVault(candidate, ctx.configDir),
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			valid: false,
			normalizedPath: candidate,
			exists: false,
			isDirectory: false,
			isFile: false,
			isExistingVault: false,
			error: `Unable to access folder "${candidate}": ${message}`,
		};
	}
}

/**
 * Validates that a user-provided path points to an existing executable file.
 */
export function validateExecutablePath(
	rawPath: string,
	ctx: PathEnvironmentContext = {}
): PathValidationResult {
	const normalized = normalizeRawPath(rawPath, ctx);
	if (!normalized.ok) {
		return {
			valid: false,
			normalizedPath: "",
			exists: false,
			isDirectory: false,
			isFile: false,
			isExistingVault: false,
			error: normalized.error,
		};
	}

	const candidate = normalized.value;
	try {
		if (!fs.existsSync(candidate)) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: false,
				isDirectory: false,
				isFile: false,
				isExistingVault: false,
				error: `Executable not found: ${candidate}`,
			};
		}

		const stat = fs.statSync(candidate);
		if (stat.isDirectory()) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: true,
				isDirectory: true,
				isFile: false,
				isExistingVault: false,
				error: `Expected an executable file, got a folder: ${candidate}`,
			};
		}

		if (!stat.isFile()) {
			return {
				valid: false,
				normalizedPath: candidate,
				exists: true,
				isDirectory: false,
				isFile: false,
				isExistingVault: false,
				error: `Target path is not a regular file: ${candidate}`,
			};
		}

		const platform = ctx.platform ?? process.platform;
		if (platform === "win32") {
			const ext = path.win32.extname(candidate).toLowerCase();
			if (![".exe", ".com", ".cmd", ".bat"].includes(ext)) {
				return {
					valid: false,
					normalizedPath: candidate,
					exists: true,
					isDirectory: false,
					isFile: true,
					isExistingVault: false,
					error: `Expected a Windows executable (.exe, .com, .cmd, or .bat): ${candidate}`,
				};
			}
		} else {
			fs.accessSync(candidate, fs.constants.X_OK);
		}

		return {
			valid: true,
			normalizedPath: candidate,
			exists: true,
			isDirectory: false,
			isFile: true,
			isExistingVault: false,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			valid: false,
			normalizedPath: candidate,
			exists: false,
			isDirectory: false,
			isFile: false,
			isExistingVault: false,
			error: `Executable is not accessible "${candidate}": ${message}`,
		};
	}
}

/**
 * Validates a directory path that may not exist yet (used for helper scripts output directory).
 */
export function validateCreatableDirectoryPath(
	rawPath: string,
	ctx: PathEnvironmentContext = {}
): { valid: boolean; normalizedPath: string; error?: string } {
	const normalized = normalizeRawPath(rawPath, ctx);
	if (!normalized.ok) {
		return { valid: false, normalizedPath: "", error: normalized.error };
	}

	const candidate = normalized.value;
	try {
		if (fs.existsSync(candidate)) {
			const stat = fs.statSync(candidate);
			if (!stat.isDirectory()) {
				return {
					valid: false,
					normalizedPath: candidate,
					error: `Path exists and is not a folder: ${candidate}`,
				};
			}
			fs.accessSync(candidate, fs.constants.W_OK);
			return { valid: true, normalizedPath: candidate };
		}

		// Walk up to nearest existing ancestor to verify it's a writable directory
		const pathImpl = (ctx.platform ?? process.platform) === "win32" ? path.win32 : path.posix;
		let current = pathImpl.dirname(candidate);
		while (current && current !== pathImpl.dirname(current)) {
			if (fs.existsSync(current)) {
				const stat = fs.statSync(current);
				if (!stat.isDirectory()) {
					return {
						valid: false,
						normalizedPath: candidate,
						error: `Parent path is not a folder: ${current}`,
					};
				}
				fs.accessSync(current, fs.constants.W_OK);
				return { valid: true, normalizedPath: candidate };
			}
			current = pathImpl.dirname(current);
		}

		if (fs.existsSync(current) && fs.statSync(current).isDirectory()) {
			return { valid: true, normalizedPath: candidate };
		}

		return {
			valid: false,
			normalizedPath: candidate,
			error: `Drive or parent directory does not exist for: ${candidate}`,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			valid: false,
			normalizedPath: candidate,
			error: `Directory is not writable "${candidate}": ${message}`,
		};
	}
}

/**
 * Encodes a string as UTF-8 Base64 so paths with spaces, quotes, ampersands,
 * or non-ASCII characters are passed safely into CLI evaluation scripts.
 */
export function encodeUtf8Base64(value: string): string {
	return Buffer.from(value, "utf8").toString("base64");
}
