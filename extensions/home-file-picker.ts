import { homedir } from "node:os";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { createSearchFiles } from "../lib/fuzzy-search.js";
import { registerTokenPickerExtension } from "../lib/token-picker.js";

export function normalizeHomePathQuery(query: string): string {
	return query.replace(/^\/+/, "");
}

export default function registerHomeFilePicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	registerTokenPickerExtension(pi, "~", (ctx) => {
		const searchFiles = createSearchFiles((command, args, options) => pi.exec(command, args, options), homedir(), Date.now, ["!node_modules", "!.cache", "!.local/share/mise", "!.local/share/waydroid"]);
		return async (query, signal) => {
			const paths = await searchFiles(normalizeHomePathQuery(query), signal);
			return paths?.map((path): AutocompleteItem => ({ value: `~/${path}`, label: `~/${path}` }));
		};
	}, { allowSpaces: true });
}
