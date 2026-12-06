import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { filterPathsWithFzf } from "../lib/fuzzy-search";
import { loadPromptTemplates, transformPromptReference } from "../lib/prompt-templates";
import { registerTokenPickerExtension } from "../lib/token-picker";

export { transformPromptReference };

export default function registerPromptPicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	pi.on("input", async (event) => {
		const text = transformPromptReference(event.text, await loadPromptTemplates());
		return text === undefined ? undefined : { action: "transform", text };
	});
	registerTokenPickerExtension(pi, ":", (ctx) => async (query, signal) => {
		const prompts = await loadPromptTemplates();
		const byName = new Map(prompts.map((prompt) => [prompt.name, prompt]));
		try {
			const names = await filterPathsWithFzf([...byName.keys()], query, ctx.cwd, signal);
			return names.map((name): AutocompleteItem => {
				const prompt = byName.get(name);
				return { value: `:${name}`, label: name, ...(prompt?.description ? { description: prompt.description } : {}) };
			});
		} catch {
			return undefined;
		}
	});
}
