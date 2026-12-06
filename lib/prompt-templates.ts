import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type PromptTemplate = { name: string; description?: string; body: string };

const PROMPT_REFERENCE = /(?<![A-Za-z0-9_]):([A-Za-z0-9_-]+)(?![A-Za-z0-9_-])/g;

export async function loadPromptTemplates(): Promise<PromptTemplate[]> {
	const agentDirectory = join(homedir(), ".pi", "agent");
	const directories = [
		join(agentDirectory, "prompts"),
		join(agentDirectory, "npm", "node_modules", "pi-subagents", "prompts"),
	];
	const prompts = await Promise.all(directories.map(async (directory) => {
		try {
			const files = await readdir(directory);
			return await Promise.all(files.filter((file) => file.endsWith(".md")).map(async (file) => {
				const content = await readFile(join(directory, file), "utf8");
				const frontmatter = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
				const description = frontmatter?.[1]?.match(/^description:\s*(.+)$/m)?.[1]?.trim();
				return {
					name: file.slice(0, -3),
					...(description ? { description } : {}),
					body: frontmatter ? content.slice(frontmatter[0].length).trim() : content.trim(),
				};
			}));
		} catch {
			return [];
		}
	}));
	return prompts.flat();
}

export function transformPromptReference(text: string, prompts: readonly PromptTemplate[]): string | undefined {
	const byName = new Map(prompts.map((prompt) => [prompt.name, prompt]));
	const matches = [...text.matchAll(PROMPT_REFERENCE)].filter((match) => byName.has(match[1] ?? ""));
	if (matches.length !== 1) return undefined;
	const match = matches[0];
	const prompt = match?.[1] ? byName.get(match[1]) : undefined;
	if (!match || !prompt || match.index === undefined) return undefined;
	const before = text.slice(0, match.index);
	const after = text.slice(match.index + match[0].length).trim();
	const acceptsArguments = /\$@|\$ARGUMENTS/.test(prompt.body);
	const body = prompt.body.replace(/\$@|\$ARGUMENTS/g, after).trimEnd();
	return [before.trimEnd(), body, after && !acceptsArguments ? after : ""].filter(Boolean).join("\n\n");
}
