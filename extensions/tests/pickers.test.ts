import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { AutocompleteProvider } from "@earendil-works/pi-tui";
import { createSearchFiles, filterPathsWithFzf } from "../../lib/fuzzy-search";
import { createTokenPickerProvider } from "../../lib/token-picker";
import { transformPromptReference } from "../../lib/prompt-templates";
import registerSkillPicker, { transformSkillReference } from "../skill-picker";
import { createGitSearch, parseChangedFiles } from "../git-picker";
import { createHomeFileSearch, normalizeHomePathQuery } from "../home-file-picker";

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
	test("offers Git file, branch, and commit suggestions for %", async () => {
		const search = createGitSearch(async (_command, args) => ({
			code: 0,
			stdout: args[0] === "status" ? " M src/a.ts\n" : args[0] === "branch" ? "main\n" : "abc123 Fix bug\n",
			stderr: "",
			killed: false,
			truncated: false,
		}), "/repo");
		const items = await search("", signal());
		expect(items).toEqual([
			{ value: "src/a.ts", label: "File: src/a.ts" },
			{ value: "main", label: "Branch: main" },
			{ value: "abc123", label: "Commit: abc123 Fix bug" },
		]);
		const partial = createGitSearch(async (_command, args) => {
			if (args[0] === "status") throw new Error("status unavailable");
			return { code: 0, stdout: args[0] === "branch" ? "main\n" : "abc123 Fix bug\n", stderr: "", killed: false, truncated: false };
		}, "/repo");
		expect(await partial("", signal())).toEqual([
			{ value: "main", label: "Branch: main" },
			{ value: "abc123", label: "Commit: abc123 Fix bug" },
		]);
		expect(parseChangedFiles(" M src/a.ts\n?? new file.ts\nR  old.ts -> src/new.ts\n"))
			.toEqual(["src/a.ts", "new file.ts", "src/new.ts"]);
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

	test("shows only home-level entries before searching inside a selected directory", async () => {
		const home = await mkdtemp(join(tmpdir(), "pi-home-picker-"));
		const documents = join(home, "Documents");
		await mkdir(join(documents, "nested"), { recursive: true });
		await writeFile(join(home, "readme.txt"), "root");
		await writeFile(join(documents, "guide.txt"), "nested");
		const searchedDirectories: string[] = [];
		const search = createHomeFileSearch(async (_command, _args, options) => {
			searchedDirectories.push(options?.cwd ?? "");
			return { code: 0, stdout: "guide.txt\nnested/deep.txt\n", stderr: "", killed: false, truncated: false };
		}, home);
		try {
			expect(await search("", signal())).toEqual(["Documents/", "readme.txt"]);
			expect(searchedDirectories).toEqual([]);
			expect(await search("Documents/guide", signal())).toEqual(["Documents/guide.txt"]);
			expect(searchedDirectories).toEqual([documents]);
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	});

	test("supports spaces in home-path searches", async () => {
		expect(normalizeHomePathQuery("/Documents/My Fi")).toBe("Documents/My Fi");
		const current = createCurrentProvider();
		const searched: string[] = [];
		const provider = createTokenPickerProvider(current, "~", async (query) => {
			searched.push(normalizeHomePathQuery(query));
			return [{ value: "~/Documents/My File.txt", label: "~/Documents/My File.txt" }];
		}, { allowSpaces: true });
		const query = "~/Documents/My Fi";
		const result = await provider.getSuggestions([query], 0, query.length, { signal: signal() });
		expect(searched).toEqual(["Documents/My Fi"]);
		expect(result?.items).toEqual([{ value: "~/Documents/My File.txt", label: "~/Documents/My File.txt" }]);
		expect(result?.prefix).toBe(query);
	});

	test("keeps completed spaced file references from reopening during prose", async () => {
		let searches = 0;
		const provider = createTokenPickerProvider(createCurrentProvider(), "@", async () => {
			searches += 1;
			return [];
		}, { allowSpaces: true });
		const selectedPrefix = "@Documents/My Fi";
		const selected = { value: "@Documents/My File.txt", label: "Documents/My File.txt" };
		provider.applyCompletion([selectedPrefix], 0, selectedPrefix.length, selected, selectedPrefix);
		const query = "@Documents/My File.txt and explain";
		const result = await provider.getSuggestions([query], 0, query.length, { signal: signal() });
		expect(result?.items).toEqual([]);
		expect(searches).toBe(0);
	});

	test("routes to a later % picker after a completed spaced file reference", async () => {
		const current = createCurrentProvider();
		const provider = createTokenPickerProvider(current, "@", async () => [], { allowSpaces: true });
		const selected = "@some path";
		provider.applyCompletion([selected], 0, selected.length, { value: selected, label: selected }, selected);
		const query = "@some path %branch";
		await provider.getSuggestions([query], 0, query.length, { signal: signal() });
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
			expect(await filterPathsWithFzf(["Documents/My File.txt", "Documents/My Folder/file.txt"], "My Fi", cwd))
				.toEqual(["Documents/My File.txt", "Documents/My Folder/file.txt"]);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});
});
