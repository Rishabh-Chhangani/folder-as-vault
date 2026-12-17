import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(__dirname, ".compiled");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

try {
	await esbuild.build({
		entryPoints: [
			path.join(rootDir, "src/utils/pathUtils.ts"),
			path.join(rootDir, "src/utils/settingsUtils.ts"),
			path.join(rootDir, "src/platform/platformAdapter.ts"),
			path.join(rootDir, "src/platform/processRunner.ts"),
			path.join(rootDir, "src/platform/windowsScripts.ts"),
			path.join(rootDir, "src/platform/windowsIntegration.ts"),
			path.join(rootDir, "src/services/vaultOpener.ts"),
			path.join(rootDir, "src/types.ts"),
		],
		outdir: outDir,
		outbase: path.join(rootDir, "src"),
		bundle: true,
		platform: "node",
		format: "cjs",
		target: "node20",
		external: ["obsidian", "electron"],
	});

	const testResult = spawnSync(
		process.execPath,
		["--test", path.join(__dirname, "plugin.test.mjs")],
		{
			stdio: "inherit",
			cwd: rootDir,
		}
	);

	process.exitCode = testResult.status ?? 1;
} finally {
	fs.rmSync(outDir, { recursive: true, force: true });
}
