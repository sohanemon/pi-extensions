import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type CommandResult = { code: number; stdout: string; truncated?: boolean };
type SymbolSuggestion = { name: string; description: string };
type SearchSymbols = (query: string, signal: AbortSignal) => Promise<SymbolSuggestion[] | undefined>;

const DECLARATION_PATTERN = "(?:export\\s+)?(?:async\\s+)?(?:function|class|interface|type|enum|const|let)\\s+([A-Za-z_$][\\w$]*)";
const DECLARATION_LINE = /^([^:]+):(\d+):\s*(.*)$/;
const DECLARATION_NAME = /(?:function|class|interface|type|enum|const|let)\s+([A-Za-z_$][\w$]*)/;

export function createSearchSymbols(exec: ExtensionAPI["exec"], cwd: string): SearchSymbols {
	return async (query, signal) => {
		try {
			const result = await exec("rg", [
				"--no-heading", "--line-number", "--color", "never",
				"--glob", "!node_modules", "--glob", "!.git", "--glob", "!dist", "--glob", "!build",
				"-e", DECLARATION_PATTERN, ".",
			], {
				cwd,
				signal,
				timeout: 15_000,
				maxBuffer: 8 * 1024 * 1024,
			});
			if (signal.aborted || result.code > 1 || result.truncated) return undefined;
			const needle = query.toLocaleLowerCase();
			return result.stdout.split("\n").flatMap((line) => {
				const match = line.match(DECLARATION_LINE);
				if (!match) return [];
				const name = match[3]?.match(DECLARATION_NAME)?.[1];
				if (!name || !name.toLocaleLowerCase().includes(needle)) return [];
				return [{ name, description: `${match[1]}:${match[2]}` }];
			});
		} catch {
			return undefined;
		}
	};
}
