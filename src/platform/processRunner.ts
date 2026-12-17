import { execFile } from "child_process";

export interface ProcessRunOptions {
	timeoutMs?: number;
	env?: NodeJS.ProcessEnv;
	cwd?: string;
}

export interface ProcessRunResult {
	exitCode: number;
	stdout: string;
	stderr: string;
	errorMessage?: string;
}

/**
 * Executes an external program directly without invoking a shell (`shell: false`),
 * preventing command injection from special characters or paths.
 */
export function runProcess(
	executable: string,
	args: string[],
	options: ProcessRunOptions = {}
): Promise<ProcessRunResult> {
	return new Promise((resolve) => {
		execFile(
			executable,
			args,
			{
				shell: false,
				windowsHide: true,
				timeout: options.timeoutMs ?? 15000,
				maxBuffer: 1024 * 1024,
				env: options.env ?? process.env,
				cwd: options.cwd,
			},
			(error, stdout, stderr) => {
				const outText = (stdout ?? "").toString().trim();
				const errText = (stderr ?? "").toString().trim();

				if (!error) {
					resolve({
						exitCode: 0,
						stdout: outText,
						stderr: errText,
					});
					return;
				}

				const code =
					typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === "number"
						? ((error as unknown as { code: number }).code)
						: 1;

				resolve({
					exitCode: code,
					stdout: outText,
					stderr: errText,
					errorMessage: error.message,
				});
			}
		);
	});
}
