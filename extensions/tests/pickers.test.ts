import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { AutocompleteProvider } from "@earendil-works/pi-tui";
import { createSearchFiles, filterPathsWithFzf } from "../../lib/fuzzy-search";
import { createTokenPickerProvider } from "../../lib/token-picker";
import { transformPromptReference } from "../../lib/prompt-templates";
import registerSkillPicker, { transformSkillReference } from "../skill-picker";
import registerModelPicker, { isModelPickerAlias } from "../model-picker";

type TestProvider = AutocompleteProvider & { calls: number };

function createCurrentProvider(): TestProvider {
	return {
		calls: 0,
		async getSuggestions() {
			this.calls += 1;
			return { items: [{ value: "builtin", label: "builtin" }], prefix: "" };
		},
		applyCompletion() {
			return { lines: ["completed"], cursorLine: 0, cursorCol: 9 };
		},
	};
}

const signal = () => new AbortController().signal;
type InputHandler = (event: { text: string }, ctx: unknown) => unknown;

function getTransformedText(result: unknown): string {
	return typeof result === "object" && result !== null && "text" in result && typeof result.text === "string"
		? result.text
		: "";
}

function captureInputHandlers(register: (pi: ExtensionAPI) => void, commands: readonly unknown[] = [], extra: Record<string, unknown> = {}): InputHandler[] {
	const handlers: InputHandler[] = [];
	const pi = {
		getCommands: () => commands,
		on(event: string, handler: unknown) {
			if (event === "input") handlers.push(handler as InputHandler);
		},
		...extra,
	} as unknown as ExtensionAPI;
	register(pi);
	return handlers;
}

describe("personal Pi pickers", () => {
	test("opens a model selector for a standalone %", async () => {
		const model = { provider: "test", id: "model-a", name: "Model A" };
		let selected: unknown;
		const handlers = captureInputHandlers(registerModelPicker, [], {
			setModel: async (value: unknown) => { selected = value; return true; },
		});
		const result = await handlers[0]?.({ text: "%" }, {
			hasUI: true,
			scopedModels: [],
			modelRegistry: { getAvailable: () => [model] },
			ui: { select: async (_title: string, labels: string[]) => labels[0], notify: () => undefined },
		});
		expect(isModelPickerAlias(" % ")).toBe(true);
		expect(isModelPickerAlias("%foo")).toBe(false);
		expect(result).toEqual({ action: "handled" });
		expect(selected).toBe(model);
	});

	test("suggests token matches and delegates other tokens", async () => {
		const current = createCurrentProvider();
		const provider = createTokenPickerProvider(current, "#", async () => [
			{ value: "#createWidget", label: "createWidget", description: "src/widget.ts:12" },
		]);
		const result = await provider.getSuggestions(["#create"], 0, 7, { signal: signal() });
		expect(result?.items).toEqual([
			{ value: "#createWidget", label: "createWidget", description: "src/widget.ts:12" },
		]);
		expect(result?.prefix).toBe("#create");
		await provider.getSuggestions(["ordinary text"], 0, 13, { signal: signal() });
		expect(current.calls).toBe(1);
	});

	test("routes to a skill picker after a prompt reference", async () => {
		const current = createCurrentProvider();
		const skillPicker = createTokenPickerProvider(current, "$", async (query) => [
			{ value: `$${query}Skill`, label: `${query}Skill` },
		]);
		const promptPicker = createTokenPickerProvider(skillPicker, ":", async () => []);
		const result = await promptPicker.getSuggestions([":review $bun"], 0, 12, { signal: signal() });
		expect(result?.items).toEqual([{ value: "$bunSkill", label: "bunSkill" }]);
		expect(current.calls).toBe(0);
	});

	test("does not reopen a picker after a completed reference and space", async () => {
		const current = createCurrentProvider();
		const provider = createTokenPickerProvider(current, "$", async () => []);
		const result = await provider.getSuggestions(["$frontend-design "], 0, 17, { signal: signal() });
		expect(result?.items).toEqual([]);
		expect(current.calls).toBe(0);
	});

	test("registers input transformation for a skill reference after prompt text", async () => {
		const commands = [{ name: "skill:frontend-design", source: "skill" }];
		const [handler] = captureInputHandlers(registerSkillPicker, commands);
		const result = await handler?.({ text: "Use :review with $frontend-design" }, {});
		expect(result).toEqual({
			action: "transform",
			text: "/skill:frontend-design Use :review with",
		});
		expect(transformPromptReference(getTransformedText(result), [{ name: "review", body: "Review changes: $@" }]))
			.toBe("/skill:frontend-design Use\n\nReview changes: with");
		expect(transformSkillReference("$unknown", commands)).toBeUndefined();
	});

	test("expands prompt references and preserves arguments", () => {
		const prompts = [{ name: "review", body: "Review changes: $@" }];
		expect(transformPromptReference("Please :review changed files", prompts))
			.toBe("Please\n\nReview changes: changed files");
		expect(transformPromptReference(":missing", prompts)).toBeUndefined();
	});

	test("refreshes cached file lists after expiry", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "pi-picker-cache-"));
		let now = 0;
		let calls = 0;
		let stdout = "src/first.ts";
		const searchFiles = createSearchFiles(async () => {
			calls += 1;
			return { code: 0, stdout, stderr: "", killed: false, truncated: false };
		}, cwd, () => now);
		try {
			expect(await searchFiles("first", signal())).toEqual(["src/first.ts"]);
			stdout = "src/second.ts";
			now += 1_001;
			expect(await searchFiles("second", signal())).toEqual(["src/second.ts"]);
			expect(calls).toBe(2);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("uses path-aware fzf ranking", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "pi-picker-fzf-"));
		try {
			expect(await filterPathsWithFzf(["file-picker/src/index.ts", "src/file-picker.ts"], "fp", cwd))
				.toEqual(["src/file-picker.ts", "file-picker/src/index.ts"]);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});
});
