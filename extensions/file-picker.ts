import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { createSearchFiles } from "../lib/fuzzy-search.js";
import { registerTokenPickerExtension } from "../lib/token-picker.js";

export default function registerFilePicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	registerTokenPickerExtension(pi, "@", (ctx) => {
		const searchFiles = createSearchFiles((command, args, options) => pi.exec(command, args, options), ctx.cwd);
		return async (query, signal) => {
			const paths = await searchFiles(query, signal);
			return paths?.map((path): AutocompleteItem => ({ value: `@${path}`, label: path }));
		};
	}, { allowSpaces: true });
}
