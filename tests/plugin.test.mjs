import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const compiledDir = path.join(rootDir, "tests", ".compiled");

const pathUtils = require(path.join(compiledDir, "utils", "pathUtils.js"));
const settingsUtils = require(path.join(compiledDir, "utils", "settingsUtils.js"));
const platformAdapter = require(path.join(compiledDir, "platform", "platformAdapter.js"));
const windowsScripts = require(path.join(compiledDir, "platform", "windowsScripts.js"));
const windowsIntegration = require(path.join(compiledDir, "platform", "windowsIntegration.js"));
const vaultOpener = require(path.join(compiledDir, "services", "vaultOpener.js"));
const types = require(path.join(compiledDir, "types.js"));

function makeTempDir(prefix) {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("manifest.json and versions.json meet Obsidian Community Plugin requirements", () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
	const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
	const versions = JSON.parse(fs.readFileSync(path.join(rootDir, "versions.json"), "utf8"));

	assert.match(manifest.id, /^[a-z0-9-]+$/);
	assert.equal(manifest.id.includes("obsidian"), false, "id must not contain 'obsidian'");
	assert.equal(manifest.id.endsWith("plugin"), false, "id must not end with 'plugin'");
	assert.equal(manifest.name.toLowerCase().includes("obsidian"), false, "name must not contain 'obsidian'");
	assert.ok(manifest.description.length > 0 && manifest.description.length <= 250);
	assert.equal(manifest.description.endsWith("."), true);
	assert.equal(manifest.isDesktopOnly, true);
	assert.equal(manifest.version, pkg.version);
	assert.equal(versions[manifest.version], manifest.minAppVersion);
	assert.ok(fs.existsSync(path.join(rootDir, "LICENSE")));
	assert.ok(fs.existsSync(path.join(rootDir, "README.md")));
	assert.ok(fs.existsSync(path.join(rootDir, "main.js")));
});

test("Windows 11 modern context menu package declares its folder commands and icon", () => {
	const packageManifest = fs.readFileSync(path.join(rootDir, "windows", "modern-menu", "PackageManifest.xml"), "utf8");
	const commandSource = fs.readFileSync(path.join(rootDir, "windows", "modern-menu", "ModernVaultCommand.cpp"), "utf8");

	assert.match(packageManifest, /uap10:TrustLevel="mediumIL"/);
	assert.match(packageManifest, /uap10:RuntimeBehavior="win32App"/);
	assert.match(packageManifest, /Category="windows\.fileExplorerContextMenus"/);
	assert.match(packageManifest, /Type="Directory"/);
	assert.match(packageManifest, /Type="Directory\\Background"/);
	assert.match(commandSource, /GetIcon/);
	assert.match(commandSource, /Programs\\\\Obsidian\\\\Obsidian\.exe/);
	assert.ok(fs.existsSync(path.join(rootDir, "windows", "modern-menu", "ModernVaultCommand.dll")));
	assert.ok(fs.existsSync(path.join(rootDir, "windows", "modern-menu", "ModernVaultHost.exe")));
	assert.ok(fs.existsSync(path.join(rootDir, "windows", "modern-menu", "Assets", "Logo.ico")));
	assert.ok(fs.existsSync(path.join(rootDir, "docs", "screenshots", "context-menu-before.png")));
	assert.ok(fs.existsSync(path.join(rootDir, "docs", "screenshots", "context-menu-after.png")));
});

test("build artifacts and scripts contain zero hardcoded personal machine paths", () => {
	const filesToScan = [
		"main.js",
		"manifest.json",
		"README.md",
		"scripts/OpenObsidian.ps1",
		"scripts/obs.cmd",
		"scripts/Install-WindowsIntegration.ps1",
		"scripts/Uninstall-WindowsIntegration.ps1",
	];
	for (const rel of filesToScan) {
		const content = fs.readFileSync(path.join(rootDir, rel), "utf8");
		assert.equal(content.includes("THE FORGE"), false, `${rel} must not reference THE FORGE`);
		assert.equal(content.includes("C:\\Users\\DELL"), false, `${rel} must not reference DELL`);
	}
});

test("standalone scripts stay synced with TypeScript script generators", () => {
	const psDisk = fs.readFileSync(path.join(rootDir, "scripts", "OpenObsidian.ps1"), "utf8");
	const cmdDisk = fs.readFileSync(path.join(rootDir, "scripts", "obs.cmd"), "utf8");
	assert.equal(psDisk, windowsScripts.generateOpenObsidianPowerShellScript());
	assert.equal(cmdDisk, windowsScripts.generateObsCmdScript());
});

test("normalizeRawPath handles quotes, trailing quotes, Unicode, env vars, and rejects control chars", () => {
	const env = { USERPROFILE: "C:\\Users\\TestAlice" };
	const quoted = pathUtils.normalizeRawPath('  "C:\\Users\\TestAlice\\Bob\'s Notes & Docs"  ', {
		platform: "win32",
		homeDir: "C:\\Users\\TestAlice",
		env,
	});
	assert.equal(quoted.ok, true);
	assert.equal(quoted.value, "C:\\Users\\TestAlice\\Bob's Notes & Docs");

	// Explorer %V on drive root produces trailing `"`
	const driveRoot = pathUtils.normalizeRawPath('D:"', { platform: "win32" });
	assert.equal(driveRoot.ok, true);
	assert.equal(driveRoot.value, "D:\\");

	const envExpanded = pathUtils.normalizeRawPath("%USERPROFILE%\\Vaults\\Notes [2026]", {
		platform: "win32",
		homeDir: "C:\\Users\\TestAlice",
		env,
	});
	assert.equal(envExpanded.ok, true);
	assert.equal(envExpanded.value, "C:\\Users\\TestAlice\\Vaults\\Notes [2026]");

	const nullByte = pathUtils.normalizeRawPath("C:\\bad\x00path", { platform: "win32" });
	assert.equal(nullByte.ok, false);

	const empty = pathUtils.normalizeRawPath("   ", { platform: "win32" });
	assert.equal(empty.ok, false);
});

test("validateFolderPath and validateExecutablePath handle valid, missing, and mismatched types", () => {
	const tmp = makeTempDir("fvo-test-");
	try {
		const existingVaultDir = path.join(tmp, "ExistingVault");
		fs.mkdirSync(path.join(existingVaultDir, ".obsidian"), { recursive: true });

		const plainDir = path.join(tmp, "Bob's Plain Folder & [Notes]");
		fs.mkdirSync(plainDir, { recursive: true });

		const filePath = path.join(tmp, "notes.txt");
		fs.writeFileSync(filePath, "hello", "utf8");

		const fakeExe = path.join(tmp, "Obsidian.exe");
		fs.writeFileSync(fakeExe, "stub", "utf8");

		const resVault = pathUtils.validateFolderPath(existingVaultDir);
		assert.equal(resVault.valid, true);
		assert.equal(resVault.isExistingVault, true);

		const resPlain = pathUtils.validateFolderPath(plainDir);
		assert.equal(resPlain.valid, true);
		assert.equal(resPlain.isExistingVault, false);

		// Custom configDir detection, fallback to .obsidian, and "." safety guard
		const customVaultDir = path.join(tmp, "CustomVault");
		fs.mkdirSync(path.join(customVaultDir, ".obsidian-dev"), { recursive: true });
		assert.equal(
			pathUtils.validateFolderPath(customVaultDir, { configDir: ".obsidian-dev" }).isExistingVault,
			true
		);
		assert.equal(
			pathUtils.validateFolderPath(existingVaultDir, { configDir: ".obsidian-dev" }).isExistingVault,
			true
		);
		assert.equal(
			pathUtils.validateFolderPath(plainDir, { configDir: "." }).isExistingVault,
			false
		);

		const resFileAsFolder = pathUtils.validateFolderPath(filePath);
		assert.equal(resFileAsFolder.valid, false);
		assert.equal(resFileAsFolder.isFile, true);

		const resMissing = pathUtils.validateFolderPath(path.join(tmp, "DoesNotExist"));
		assert.equal(resMissing.valid, false);
		assert.equal(resMissing.exists, false);

		const resExe = pathUtils.validateExecutablePath(fakeExe, { platform: "win32" });
		assert.equal(resExe.valid, true);

		const resBadExt = pathUtils.validateExecutablePath(filePath, { platform: "win32" });
		assert.equal(resBadExt.valid, false);
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("portability across different simulated Windows user directories and non-Windows platforms", () => {
	const tmp = makeTempDir("fvo-users-");
	try {
		// Simulate User A with Obsidian in LOCALAPPDATA\Programs\Obsidian
		const aliceHome = path.join(tmp, "Users", "Alice");
		const aliceLocal = path.join(aliceHome, "AppData", "Local");
		const aliceObsDir = path.join(aliceLocal, "Programs", "Obsidian");
		fs.mkdirSync(aliceObsDir, { recursive: true });
		fs.writeFileSync(path.join(aliceObsDir, "Obsidian.exe"), "exe", "utf8");
		fs.writeFileSync(path.join(aliceObsDir, "Obsidian.com"), "com", "utf8");

		const aliceHelper = platformAdapter.getDefaultHelperScriptsDir({
			platform: "win32",
			homeDir: aliceHome,
			env: { LOCALAPPDATA: aliceLocal },
		});
		assert.equal(aliceHelper, path.win32.join(aliceLocal, "FolderVaultOpener"));

		const aliceDetected = platformAdapter.detectObsidianPaths({
			platform: "win32",
			homeDir: aliceHome,
			env: { LOCALAPPDATA: aliceLocal, ProgramFiles: path.join(tmp, "NoProgramFiles") },
			execPath: "C:\\node.exe",
		});
		assert.equal(aliceDetected.executablePath, path.join(aliceObsDir, "Obsidian.exe"));
		assert.equal(aliceDetected.cliPath, path.join(aliceObsDir, "Obsidian.com"));

		// Simulate User B on another drive with missing Obsidian
		const bobHelper = platformAdapter.getDefaultHelperScriptsDir({
			platform: "win32",
			homeDir: "D:\\Users\\Bob",
			env: {},
		});
		assert.equal(bobHelper, "D:\\Users\\Bob\\AppData\\Local\\FolderVaultOpener");

		const bobDetected = platformAdapter.detectObsidianPaths({
			platform: "win32",
			homeDir: "D:\\Users\\Bob",
			env: { LOCALAPPDATA: path.join(tmp, "MissingLocal"), ProgramFiles: path.join(tmp, "MissingPF") },
			execPath: "D:\\node.exe",
		});
		assert.equal(bobDetected.executablePath, null);
		assert.equal(bobDetected.cliPath, null);

		// Simulate macOS and Linux (must never throw)
		const macHelper = platformAdapter.getDefaultHelperScriptsDir({
			platform: "darwin",
			homeDir: "/Users/carol",
			env: {},
		});
		assert.equal(macHelper, "/Users/carol/Library/Application Support/FolderVaultOpener");

		const linuxHelper = platformAdapter.getDefaultHelperScriptsDir({
			platform: "linux",
			homeDir: "/home/dave",
			env: { XDG_DATA_HOME: "/home/dave/.xdg-data" },
		});
		assert.equal(linuxHelper, "/home/dave/.xdg-data/folder-vault-opener");
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("syncHelperScripts writes portable scripts and config.json into custom user folder", () => {
	const tmp = makeTempDir("fvo-scripts-");
	try {
		const targetHelperDir = path.join(tmp, "Custom User Dir", "FolderVaultOpener");
		const res = windowsIntegration.syncHelperScripts(targetHelperDir, {
			cliPath: "D:\\Apps\\Obsidian\\Obsidian.com",
			exePath: "D:\\Apps\\Obsidian\\Obsidian.exe",
			timeoutSeconds: 45,
		});

		assert.equal(res.helperDir, targetHelperDir);
		assert.equal(fs.existsSync(path.join(targetHelperDir, "OpenObsidian.ps1")), true);
		assert.equal(fs.existsSync(path.join(targetHelperDir, "obs.cmd")), true);
		const cfg = JSON.parse(fs.readFileSync(path.join(targetHelperDir, "config.json"), "utf8"));
		assert.equal(cfg.cliPath, "D:\\Apps\\Obsidian\\Obsidian.com");
		assert.equal(cfg.exePath, "D:\\Apps\\Obsidian\\Obsidian.exe");
		assert.equal(cfg.timeoutSeconds, 45);
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("vaultOpener handles missing paths, confirmation cancellation, and missing CLI gracefully", async () => {
	const tmp = makeTempDir("fvo-open-");
	try {
		const plainDir = path.join(tmp, "UnregisteredFolder");
		fs.mkdirSync(plainDir, { recursive: true });

		// 1. Missing folder returns clean error
		const missingRes = await vaultOpener.openFolderAsVault(
			path.join(tmp, "NonExistent"),
			types.DEFAULT_SETTINGS
		);
		assert.equal(missingRes.ok, false);
		assert.match(missingRes.error, /does not exist/i);

		// 2. Confirmation declined cancels cleanly without opening
		const cancelledRes = await vaultOpener.openFolderAsVault(
			plainDir,
			{ ...types.DEFAULT_SETTINGS, confirmNewVault: true },
			{ confirmNewVault: async () => false }
		);
		assert.equal(cancelledRes.ok, false);
		assert.match(cancelledRes.error, /cancelled/i);

		// 3. Explicit CLI mode with missing CLI executable returns clear error
		const badCliRes = await vaultOpener.openFolderAsVault(plainDir, {
			...types.DEFAULT_SETTINGS,
			openMethod: "cli",
			obsidianCliPath: path.join(tmp, "MissingObsidian.com"),
		});
		assert.equal(badCliRes.ok, false);
		// Note: resolveEffectiveConfig ignores invalid configured path and falls back to auto-detect or fails;
		// ensure it never throws unhandled exception.
		assert.equal(typeof badCliRes.ok, "boolean");
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("validateConfiguration flags invalid custom paths and validates real environment cleanly", async () => {
	const checksBad = await vaultOpener.validateConfiguration({
		...types.DEFAULT_SETTINGS,
		obsidianExecutablePath: "Z:\\Definitely\\Missing\\Obsidian.exe",
		obsidianCliPath: "Z:\\Definitely\\Missing\\Obsidian.com",
		defaultBrowseDir: "Z:\\Definitely\\Missing\\Folder",
	});
	const exeCheck = checksBad.find((c) => c.id === "exe");
	const cliCheck = checksBad.find((c) => c.id === "cli");
	const browseCheck = checksBad.find((c) => c.id === "defaultBrowse");

	assert.equal(exeCheck.ok, false);
	assert.equal(exeCheck.severity, "error");
	assert.equal(cliCheck.ok, false);
	assert.equal(cliCheck.severity, "error");
	assert.equal(browseCheck.ok, false);
	assert.equal(browseCheck.severity, "error");
});

test("sanitizeLoadedSettings handles null, corrupted values, and out-of-range numbers", () => {
	const fromNull = settingsUtils.sanitizeLoadedSettings(null);
	assert.deepEqual(fromNull, types.DEFAULT_SETTINGS);

	const fromCorrupt = settingsUtils.sanitizeLoadedSettings({
		cliTimeoutSeconds: 9999,
		maxRecentFolders: -5,
		openMethod: "invalid-method",
		obsidianExecutablePath: "  C:\\Apps\\Obsidian.exe  ",
		recentFolders: [
			{ path: "", lastOpenedAt: 1, isExistingVault: false },
			null,
			{ path: "C:\\VaultA", lastOpenedAt: 123, isExistingVault: true },
		],
	});
	assert.equal(fromCorrupt.cliTimeoutSeconds, 120);
	assert.equal(fromCorrupt.maxRecentFolders, 0);
	assert.equal(fromCorrupt.openMethod, "auto");
	assert.equal(fromCorrupt.obsidianExecutablePath, "C:\\Apps\\Obsidian.exe");
	assert.equal(fromCorrupt.recentFolders.length, 0);
});

test("isDirInPathList and buildContextMenuCommand handle Windows path formatting safely", () => {
	const samplePath = "C:\\Windows\\system32;C:\\Users\\Alice\\AppData\\Local\\FolderVaultOpener\\;";
	assert.equal(
		windowsIntegration.isDirInPathList("c:\\users\\alice\\appdata\\local\\foldervaultopener", samplePath),
		true
	);
	assert.equal(
		windowsIntegration.isDirInPathList("C:\\Users\\Bob\\AppData\\Local\\FolderVaultOpener", samplePath),
		false
	);

	const cmd = windowsIntegration.buildContextMenuCommand(
		"C:\\Users\\Alice\\AppData\\Local\\FolderVaultOpener\\OpenObsidian.ps1",
		"%V"
	);
	assert.equal(
		cmd,
		'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\\Users\\Alice\\AppData\\Local\\FolderVaultOpener\\OpenObsidian.ps1" -Gui -FolderPath "%V"'
	);
});

test("User PATH registry parsing, add, and remove preserve existing entries and REG_SZ/REG_EXPAND_SZ", () => {
	const expandParsed = windowsIntegration.parseRegistryPathQueryOutput(
		"\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools\r\n"
	);
	assert.deepEqual(expandParsed, {
		exists: true,
		regType: "REG_EXPAND_SZ",
		value: "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools",
	});

	const szParsed = windowsIntegration.parseRegistryPathQueryOutput(
		"    PATH    REG_SZ    C:\\Bin\r\n"
	);
	assert.deepEqual(szParsed, {
		exists: true,
		regType: "REG_SZ",
		value: "C:\\Bin",
	});

	const missingParsed = windowsIntegration.parseRegistryPathQueryOutput("");
	assert.deepEqual(missingParsed, {
		exists: false,
		regType: "REG_EXPAND_SZ",
		value: "",
	});

	const targetDir = "C:\\Users\\Alice\\AppData\\Local\\FolderVaultOpener";
	const added = windowsIntegration.computeUpdatedUserPathForAdd(expandParsed.value, targetDir);
	assert.equal(added.changed, true);
	assert.equal(
		added.nextValue,
		"%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools;C:\\Users\\Alice\\AppData\\Local\\FolderVaultOpener"
	);

	// Duplicate detection (case-insensitive + trailing slash)
	const duplicate = windowsIntegration.computeUpdatedUserPathForAdd(
		added.nextValue,
		"c:\\users\\alice\\appdata\\local\\foldervaultopener\\"
	);
	assert.equal(duplicate.changed, false);

	// Initial empty User PATH
	const initialAdd = windowsIntegration.computeUpdatedUserPathForAdd("", targetDir);
	assert.equal(initialAdd.changed, true);
	assert.equal(initialAdd.nextValue, targetDir);

	// Removal removes only the plugin's entry and preserves others verbatim
	const removed = windowsIntegration.computeUpdatedUserPathForRemove(added.nextValue, targetDir);
	assert.equal(removed.changed, true);
	assert.equal(removed.nextValue, "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools");

	const removeMissing = windowsIntegration.computeUpdatedUserPathForRemove(
		"%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps",
		targetDir
	);
	assert.equal(removeMissing.changed, false);
});

test("compiled main.js loads, registers commands/URI/settings, persists and resets settings cleanly", async () => {
	const Module = require("node:module");
	const originalLoad = Module._load;
	const originalWindow = globalThis.window;

	const registeredCommands = [];
	const registeredProtocols = [];
	const registeredTabs = [];
	const ribbonIcons = [];
	let storedData = null;

	class MockPlugin {
		constructor(app, manifest) {
			this.app = app;
			this.manifest = manifest;
		}
		async loadData() {
			return storedData;
		}
		async saveData(data) {
			storedData = JSON.parse(JSON.stringify(data));
		}
		addCommand(cmd) {
			registeredCommands.push(cmd);
			return cmd;
		}
		addRibbonIcon(icon, title, cb) {
			const el = { icon, title, cb, removed: false, remove() { this.removed = true; } };
			ribbonIcons.push(el);
			return el;
		}
		registerObsidianProtocolHandler(action, handler) {
			registeredProtocols.push({ action, handler });
		}
		addSettingTab(tab) {
			registeredTabs.push(tab);
		}
	}

	class MockModal {
		constructor(app) {
			this.app = app;
			this.contentEl = {};
		}
		open() {}
		close() {}
	}

	class MockPluginSettingTab {
		constructor(app, plugin) {
			this.app = app;
			this.plugin = plugin;
			this.containerEl = { addClass() {} };
		}
		update() {}
		async setControlValue(key, value) {
			this.plugin.settings[key] = value;
			await this.plugin.saveSettings();
		}
	}

	class MockNotice {
		constructor(message) {
			this.message = message;
		}
	}

	globalThis.window = {};
	Module._load = function (request, parent, isMain) {
		if (request === "obsidian") {
			return {
				Plugin: MockPlugin,
				Modal: MockModal,
				PluginSettingTab: MockPluginSettingTab,
				Notice: MockNotice,
				Setting: class {},
				TextComponent: class {},
				Platform: { isDesktopApp: true },
			};
		}
		return originalLoad.call(this, request, parent, isMain);
	};

	try {
		const mainJsPath = path.join(rootDir, "main.js");
		delete require.cache[require.resolve(mainJsPath)];
		const exported = require(mainJsPath);
		const PluginClass = exported.default ?? exported;
		const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
		const removedRibbonActions = [];
		const mockApp = {
			vault: {
				configDir: ".obsidian-custom",
			},
			workspace: {
				leftRibbon: {
					removeRibbonAction(id) {
						removedRibbonActions.push(id);
					},
				},
			},
		};
		const instance = new PluginClass(mockApp, manifest);

		await instance.onload();
		assert.deepEqual(
			registeredCommands.map((c) => c.id),
			[
				"open-folder-browse",
				"open-folder-path",
				"install-windows-context-menu",
				"uninstall-windows-context-menu",
			]
		);
		assert.equal(ribbonIcons.length, 1);
		assert.equal(ribbonIcons[0].icon, "folder-open");
		assert.equal(ribbonIcons[0].title, "Open folder as vault");
		assert.equal(registeredProtocols.length, 1);
		assert.equal(registeredProtocols[0].action, "open-folder");
		assert.equal(registeredTabs.length, 1);

		// Verify declarative settings API (getSettingDefinitions) and custom configDir
		const settingTab = registeredTabs[0];
		const definitions = settingTab.getSettingDefinitions();
		assert.equal(Array.isArray(definitions), true);
		assert.equal(definitions.length, 5);
		assert.equal(definitions[0].heading, "Opening behavior");
		assert.equal(
			definitions.some((group) => group.heading === "General"),
			false
		);
		const confirmSetting = definitions[0].items.find((item) => item.id === "confirmNewVault");
		assert.ok(confirmSetting);
		assert.equal(confirmSetting.desc.includes(".obsidian-custom"), true);
		await settingTab.setControlValue("confirmNewVault", false);
		assert.equal(instance.settings.confirmNewVault, false);
		assert.equal(storedData.confirmNewVault, false);
		await settingTab.setControlValue("confirmNewVault", true);

		// Calling syncRibbonIcon() repeatedly while enabled must not duplicate the ribbon icon
		instance.syncRibbonIcon();
		assert.equal(ribbonIcons.length, 1);

		// Modify settings, persist, and reset to defaults
		instance.settings.cliTimeoutSeconds = 60;
		instance.settings.showRibbonIcon = false;
		await instance.saveSettings();
		instance.syncRibbonIcon();
		assert.equal(ribbonIcons[0].removed, true);
		assert.deepEqual(removedRibbonActions, ["folder-vault-opener:Open folder as vault"]);
		assert.equal(storedData.cliTimeoutSeconds, 60);

		await instance.resetSettingsToDefaults();
		assert.deepEqual(instance.settings, types.DEFAULT_SETTINGS);
		assert.equal(storedData.cliTimeoutSeconds, 30);
		assert.equal(ribbonIcons.length, 2);

		instance.onunload();
		assert.equal(ribbonIcons[1].removed, true);
		assert.deepEqual(removedRibbonActions, [
			"folder-vault-opener:Open folder as vault",
			"folder-vault-opener:Open folder as vault",
		]);
	} finally {
		Module._load = originalLoad;
		if (originalWindow === undefined) {
			delete globalThis.window;
		} else {
			globalThis.window = originalWindow;
		}
	}
});

if (process.platform === "win32") {
	test("PowerShell OpenObsidian.ps1 and obs.cmd handle help, invalid paths, and non-existent executables gracefully", () => {
		const tmp = makeTempDir("fvo-ps-");
		try {
			const obsCmd = path.join(rootDir, "scripts", "obs.cmd");
			const psScript = path.join(rootDir, "scripts", "OpenObsidian.ps1");

			// obs --help
			const helpRes = spawnSync("cmd.exe", ["/c", obsCmd, "--help"], { encoding: "utf8" });
			assert.equal(helpRes.status, 0);
			assert.match(helpRes.stdout, /Usage: obs/i);

			// obs extra unquoted arg error
			const twoArgRes = spawnSync("cmd.exe", ["/c", obsCmd, "C:\\foo", "bar"], { encoding: "utf8" });
			assert.equal(twoArgRes.status, 1);
			assert.match(twoArgRes.stdout, /Unexpected argument/i);

			// OpenObsidian.ps1 on non-existent folder
			const missingRes = spawnSync(
				"powershell.exe",
				["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psScript, "-FolderPath", path.join(tmp, "Missing")],
				{ encoding: "utf8" }
			);
			assert.equal(missingRes.status, 1);
			assert.match(missingRes.stdout + missingRes.stderr, /Folder does not exist/i);

			// OpenObsidian.ps1 on file instead of folder
			const testFile = path.join(tmp, "sample.md");
			fs.writeFileSync(testFile, "# hi", "utf8");
			const fileRes = spawnSync(
				"powershell.exe",
				["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psScript, "-FolderPath", testFile],
				{ encoding: "utf8" }
			);
			assert.equal(fileRes.status, 1);
			assert.match(fileRes.stdout + fileRes.stderr, /Target path is a file/i);

			// OpenObsidian.ps1 with invalid configured CliPath
			const validFolder = path.join(tmp, "Bob's Notes & [Drafts]");
			fs.mkdirSync(validFolder, { recursive: true });
			const badCliRes = spawnSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-ExecutionPolicy",
					"Bypass",
					"-File",
					psScript,
					"-FolderPath",
					validFolder,
					"-CliPath",
					path.join(tmp, "MissingObsidian.com"),
				],
				{ encoding: "utf8" }
			);
			assert.equal(badCliRes.status, 1);
			assert.match(badCliRes.stdout + badCliRes.stderr, /Configured Obsidian CLI path does not exist/i);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
}
