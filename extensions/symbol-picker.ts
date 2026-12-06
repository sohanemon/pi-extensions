import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { createSearchSymbols } from "../lib/symbol-search";
import { registerTokenPickerExtension } from "../lib/token-picker";

export default function registerSymbolPicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	registerTokenPickerExtension(pi, "#", (ctx) => {
		const searchSymbols = createSearchSymbols((command, args, options) => pi.exec(command, args, options), ctx.cwd);
		return async (query, signal) => {
			const symbols = await searchSymbols(query, signal);
			return symbols?.map(({ name, description }): AutocompleteItem => ({ value: `#${name}`, label: name, description }));
		};
	});
}
