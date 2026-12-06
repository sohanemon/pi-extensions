import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type CommandResult = { code: number; stdout: string; stderr?: string; truncated?: boolean };
type SearchFiles = (query: string, signal: AbortSignal) => Promise<string[] | undefined>;

const FILE_LIST_CACHE_TTL_MS = 1_000;

export async function filterPathsWithFzf(
	paths: readonly string[],
	query: string,
	cwd: string,
	signal?: AbortSignal,
): Promise<string[]> {
	if (paths.length === 0) return [];

	return new Promise((resolve, reject) => {
		const child = spawn("fzf", ["--scheme=path", `--filter=${query}`], {
			cwd,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		let settled = false;
		const finish = (result?: string[], error?: Error): void => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", abort);
			if (error) reject(error);
			else resolve(result ?? []);
		};
		const abort = (): void => { child.kill("SIGTERM"); };

		if (signal?.aborted) abort();
		else signal?.addEventListener("abort", abort, { once: true });
		child.on("error", (error) => finish(undefined, error));
		child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
		child.on("close", (code) => {
			if (signal?.aborted) finish([]);
			else if (code === 0 || code === 1) finish(Buffer.concat(stdout).toString("utf8").split("\n").filter(Boolean));
			else finish(undefined, new Error(Buffer.concat(stderr).toString("utf8") || `fzf exited with code ${code}`));
		});
		child.stdin.on("error", () => undefined);
		child.stdin.end(paths.join("\n"));
	});
}

export function createSearchFiles(
	exec: ExtensionAPI["exec"],
	cwd: string,
	now: () => number = Date.now,
	excludeGlobs: string[] = [],
): SearchFiles {
	let filesPromise: Promise<string[] | undefined> | undefined;
	let filesCachedAt = 0;
	return async (query, signal) => {
		if (!filesPromise || now() - filesCachedAt >= FILE_LIST_CACHE_TTL_MS) {
			filesCachedAt = now();
			filesPromise = exec("rg", ["--files", "--hidden", "-g", "!.git", ...excludeGlobs.flatMap((glob) => ["-g", glob])], {
				cwd,
				signal,
				timeout: 15_000,
				maxBuffer: 64 * 1024 * 1024,
			}).then((result: CommandResult) => {
				if (result.code === 1) return [];
				if (result.code !== 0 || result.truncated) return undefined;
				return result.stdout.split("\n").filter(Boolean);
			}).catch(() => undefined);
		}

		const files = await filesPromise;
		if (files === undefined) {
			filesPromise = undefined;
			return undefined;
		}
		try {
			return await filterPathsWithFzf(files, query, cwd, signal);
		} catch {
			return undefined;
		}
	};
}
