import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { filterPathsWithFzf } from "../lib/fuzzy-search.js";
import { registerTokenPickerExtension } from "../lib/token-picker.js";

const EXCLUDED_HOME_PATHS = ["node_modules", ".cache", ".local/share/mise", ".local/share/waydroid"];

type HomeFileSearch = (query: string, signal: AbortSignal) => Promise<string[] | undefined>;

export function createHomeFileSearch(home: string): HomeFileSearch {
	const homeDirectory = resolve(home);
	return async (query, signal) => {
		if (signal.aborted) return [];
		const slash = query.lastIndexOf("/");
		const directory = resolve(homeDirectory, slash < 0 ? "." : query.slice(0, slash));
		const relativeDirectory = relative(homeDirectory, directory);
		if (relativeDirectory === ".." || relativeDirectory.startsWith(`..${sep}`)) return [];
		const normalizedDirectory = relativeDirectory.split(sep).join("/");
		if (EXCLUDED_HOME_PATHS.some((excluded) => normalizedDirectory === excluded || normalizedDirectory.startsWith(`${excluded}/`))) return [];

		let entries;
		try {
			entries = await readdir(directory, { withFileTypes: true });
		} catch {
			return undefined;
		}
		const paths = entries.flatMap((entry) => {
			const entryPath = normalizedDirectory ? `${normalizedDirectory}/${entry.name}` : entry.name;
			if (EXCLUDED_HOME_PATHS.some((excluded) => entryPath === excluded || entryPath.startsWith(`${excluded}/`))) return [];
			if (entry.isDirectory()) return [`${entry.name}/`];
			return entry.isFile() ? [entry.name] : [];
		}).sort((left, right) => left.localeCompare(right));
		const matches = query.slice(slash + 1);
		let results = paths;
		if (matches) {
			try {
				results = await filterPathsWithFzf(paths, matches, directory, signal);
			} catch {
				return undefined;
			}
		}
		const prefix = normalizedDirectory ? `${normalizedDirectory}/` : "";
		return results.map((path) => `${prefix}${path}`);
	};
}

export function normalizeHomePathQuery(query: string): string {
	return query.replace(/^\/+/, "");
}

export default function registerHomeFilePicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	registerTokenPickerExtension(pi, "~", () => {
		const searchFiles = createHomeFileSearch(homedir());
		return async (query, signal) => {
			const paths = await searchFiles(normalizeHomePathQuery(query), signal);
			return paths?.map((path): AutocompleteItem => ({ value: `~/${path}`, label: `~/${path}` }));
		};
	}, { allowSpaces: true });
}
