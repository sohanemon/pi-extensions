import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export function isModelPickerAlias(text: string): boolean {
	return text.trim() === "%";
}

function getAvailableModels(ctx: ExtensionContext) {
	const models = ctx.scopedModels.length > 0
		? ctx.scopedModels.map(({ model }) => model)
		: ctx.modelRegistry.getAvailable();
	return [...new Map(models.map((model) => [`${model.provider}/${model.id}`, model])).entries()];
}

export default function registerModelPicker(pi: ExtensionAPI): void {
	pi.on("input", async (event, ctx) => {
		if (!isModelPickerAlias(event.text) || !ctx.hasUI) return;
		const models = getAvailableModels(ctx);
		if (models.length === 0) {
			ctx.ui.notify("No models available", "warning");
			return { action: "handled" };
		}

		const labels = models.map(([id, model]) => `${id} — ${model.name}`);
		const selected = await ctx.ui.select("Select model", labels);
		const model = selected === undefined ? undefined : models[labels.indexOf(selected)]?.[1];
		if (model && !(await pi.setModel(model))) {
			ctx.ui.notify(`No API key for ${model.provider}/${model.id}`, "warning");
		}
		return { action: "handled" };
	});
}
