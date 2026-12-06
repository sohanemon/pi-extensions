import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { filterPathsWithFzf } from "../lib/fuzzy-search";
import { registerTokenPickerExtension } from "../lib/token-picker";

type Skill = { name: string; description?: string };

function getLoadedSkills(commands: readonly unknown[]): Skill[] {
	return commands.flatMap((command) => {
		if (typeof command !== "object" || command === null || !("name" in command) || !("source" in command)) return [];
		if (typeof command.name !== "string" || command.source !== "skill" || !command.name.startsWith("skill:")) return [];
		const name = command.name.slice("skill:".length);
		if (!name) return [];
		const description = "description" in command && typeof command.description === "string" ? command.description : undefined;
		return [{ name, ...(description ? { description } : {}) }];
	});
}

export function transformSkillReference(text: string, commands: readonly unknown[]): string | undefined {
	const names = new Set(getLoadedSkills(commands).map(({ name }) => name));
	const matches = [...text.matchAll(/(?<![A-Za-z0-9_])\$([A-Za-z0-9_-]+)(?![A-Za-z0-9_-])/g)]
		.filter((match) => names.has(match[1] ?? ""));
	if (matches.length !== 1) return undefined;
	const match = matches[0];
	const name = match?.[1];
	if (!match || !name) return undefined;
	const request = text.replace(match[0], "").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([.,!?;)\]])/g, "$1").trim();
	return request ? `/skill:${name} ${request}` : `/skill:${name}`;
}

export default function registerSkillPicker(pi: Parameters<typeof registerTokenPickerExtension>[0]): void {
	pi.on("input", (event) => {
		const text = transformSkillReference(event.text, pi.getCommands());
		return text === undefined ? undefined : { action: "transform", text };
	});
	registerTokenPickerExtension(pi, "$", (ctx) => async (query, signal) => {
		const byName = new Map(getLoadedSkills(pi.getCommands()).map((skill) => [skill.name, skill]));
		try {
			const names = await filterPathsWithFzf([...byName.keys()], query, ctx.cwd, signal);
			return names.map((name): AutocompleteItem => {
				const skill = byName.get(name);
				return { value: `$${name}`, label: name, ...(skill?.description ? { description: skill.description } : {}) };
			});
		} catch {
			return undefined;
		}
	});
}
