import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerOmarchyAwakeExtension from "../omarchy-awake";

type RegisteredHandler = (event: unknown, context: unknown) => unknown;
type TestExec = (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

function registerExtension(exec: TestExec): Map<string, RegisteredHandler> {
	const handlers = new Map<string, RegisteredHandler>();
	const pi = {
		exec,
		on(event: string, handler: RegisteredHandler) {
			handlers.set(event, handler);
		},
	} as unknown as ExtensionAPI;

	registerOmarchyAwakeExtension(pi);
	return handlers;
}

describe("Omarchy awake lifecycle", () => {
	test("stays awake during agent work and restores idle after settling", async () => {
		let stayAwakeEnabled = false;
		const calls: string[] = [];
		const handlers = registerExtension(async (command, args) => {
			expect(command).toBe("omarchy-toggle-idle");
			const action = args[0] ?? "";
			calls.push(action);
			if (action === "status") {
				return { code: 0, stdout: JSON.stringify({ enabled: stayAwakeEnabled }), stderr: "" };
			}
			if (action === "stay-awake") stayAwakeEnabled = true;
			if (action === "allow-idle") stayAwakeEnabled = false;
			return { code: 0, stdout: "", stderr: "" };
		});
		const agentStart = handlers.get("agent_start");
		const agentSettled = handlers.get("agent_settled");
		if (!agentStart || !agentSettled) throw new Error("Missing Pi agent lifecycle handlers");

		await agentStart({}, {});
		expect(stayAwakeEnabled).toBe(true);
		expect(calls).toEqual(["status", "stay-awake"]);
		expect(handlers.has("agent_end")).toBe(false);

		await agentStart({}, {});
		expect(calls).toEqual(["status", "stay-awake"]);
		await agentSettled({}, {});
		expect(stayAwakeEnabled).toBe(false);
		expect(calls).toEqual(["status", "stay-awake", "allow-idle"]);
	});

	test("preserves a stay-awake state that predates the agent run", async () => {
		const calls: string[] = [];
		const handlers = registerExtension(async (command, args) => {
			expect(command).toBe("omarchy-toggle-idle");
			calls.push(args[0] ?? "");
			return { code: 0, stdout: JSON.stringify({ enabled: true }), stderr: "" };
		});
		const agentStart = handlers.get("agent_start");
		const agentSettled = handlers.get("agent_settled");
		if (!agentStart || !agentSettled) throw new Error("Missing Pi agent lifecycle handlers");

		await agentStart({}, {});
		await agentSettled({}, {});
		expect(calls).toEqual(["status"]);
	});

	test("restores idle on session shutdown during work", async () => {
		let stayAwakeEnabled = false;
		const calls: string[] = [];
		const handlers = registerExtension(async (command, args) => {
			expect(command).toBe("omarchy-toggle-idle");
			const action = args[0] ?? "";
			calls.push(action);
			if (action === "status") {
				return { code: 0, stdout: JSON.stringify({ enabled: stayAwakeEnabled }), stderr: "" };
			}
			if (action === "stay-awake") stayAwakeEnabled = true;
			if (action === "allow-idle") stayAwakeEnabled = false;
			return { code: 0, stdout: "", stderr: "" };
		});
		const agentStart = handlers.get("agent_start");
		const sessionShutdown = handlers.get("session_shutdown");
		if (!agentStart || !sessionShutdown) throw new Error("Missing Pi shutdown lifecycle handlers");

		await agentStart({}, {});
		await sessionShutdown({}, {});
		expect(stayAwakeEnabled).toBe(false);
		expect(calls).toEqual(["status", "stay-awake", "allow-idle"]);
	});

	test("ignores unavailable Omarchy commands", async () => {
		const handlers = registerExtension(async () => {
			throw new Error("command not found");
		});
		const agentStart = handlers.get("agent_start");
		const agentSettled = handlers.get("agent_settled");
		if (!agentStart || !agentSettled) throw new Error("Missing Pi agent lifecycle handlers");

		await expect(agentStart({}, {})).resolves.toBeUndefined();
		await expect(agentSettled({}, {})).resolves.toBeUndefined();
	});
});
