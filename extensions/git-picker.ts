import type { AutocompleteItem } from "@earendil-works/pi-tui";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerTokenPickerExtension } from "../lib/token-picker.js";

const MAX_GIT_SUGGESTIONS = 100;

export function parseChangedFiles(status: string): string[] {
	return [...new Set(status.split("\n").flatMap((line) => {
		if (!line) return [];
		const path = line.slice(3).split(" -> ").at(-1)?.replace(/^"|"$/g, "");
		return path ? [path] : [];
	}))];
}

export function createGitSearch(pi: ExtensionAPI["exec"], cwd: string) {
	return async (query: string, signal: AbortSignal): Promise<AutocompleteItem[]> => {
		const commands = await Promise.all([
			pi("git", ["status", "--short", "--untracked-files=all"], { cwd, signal, timeout: 5_000 }).catch(() => undefined),
			pi("git", ["branch", "--format=%(refname:short)"], { cwd, signal, timeout: 5_000 }).catch(() => undefined),
			pi("git", ["log", "-10", "--pretty=format:%h %s"], { cwd, signal, timeout: 5_000 }).catch(() => undefined),
		]);
		if (signal.aborted) return [];

		const candidates: AutocompleteItem[] = [];
		if (commands[0]?.code === 0) {
			candidates.push(...parseChangedFiles(commands[0].stdout).map((path) => ({ value: path, label: `File: ${path}` })));
		}
		if (commands[1]?.code === 0) {
			candidates.push(...commands[1].stdout.split("\n").flatMap((branch) => branch ? [{ value: branch, label: `Branch: ${branch}` }] : []));
		}
		if (commands[2]?.code === 0) {
			candidates.push(...commands[2].stdout.split("\n").flatMap((commit) => commit ? [{ value: commit.split(" ", 1)[0] ?? commit, label: `Commit: ${commit}` }] : []));
		}
		const needle = query.toLocaleLowerCase();
		return candidates
			.filter((item) => `${item.label} ${item.value}`.toLocaleLowerCase().includes(needle))
			.slice(0, MAX_GIT_SUGGESTIONS);
	};
}

export default function registerGitPicker(pi: ExtensionAPI): void {
	registerTokenPickerExtension(pi, "%", (ctx) => createGitSearch((command, args, options) => pi.exec(command, args, options), ctx.cwd));
}
