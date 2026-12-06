import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

class AutocompleteAboveInputEditor extends CustomEditor {
	render(width: number): string[] {
		const lines = super.render(width);
		// SAFETY: CustomEditor renders autocomplete from these fields before this override rearranges its rows.
		const internals = this as unknown as {
			autocompleteState: unknown | null;
			autocompleteList?: { render(width: number): string[] };
			paddingX: number;
		};

		if (!internals.autocompleteState || !internals.autocompleteList) return lines;

		const maxPadding = Math.max(0, Math.floor((width - 1) / 2));
		const paddingX = Math.min(internals.paddingX, maxPadding);
		const contentWidth = Math.max(1, width - paddingX * 2);
		const menuHeight = internals.autocompleteList.render(contentWidth).length;
		if (menuHeight <= 0 || menuHeight >= lines.length) return lines;

		// WORKAROUND: Keep suggestions in editor flow so they cannot cover the prompt.
		const splitAt = lines.length - menuHeight;
		return [...lines.slice(splitAt), ...lines.slice(0, splitAt)];
	}
}

export default function autocompleteAboveInput(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, keybindings) => new AutocompleteAboveInputEditor(tui, theme, keybindings));
	});
}
