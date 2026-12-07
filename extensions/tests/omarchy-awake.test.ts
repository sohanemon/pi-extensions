import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import registerOmarchyAwakeExtension, { resolveStateDir } from "../omarchy-awake";

type RegisteredHandler = (event: unknown, context: unknown) => unknown;
type TestExec = (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

let stateDir: string;

beforeEach(() => {
	stateDir = mkdtempSync(join(tmpdir(), "pi-omarchy-awake-test-"));
	process.env.PI_OMARCHY_AWAKE_DIR = stateDir;
});

afterEach(() => {
	delete process.env.PI_OMARCHY_AWAKE_DIR;
	rmSync(stateDir, { recursive: true, force: true });
});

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

function handler(handlers: Map<string, RegisteredHandler>, event: string): RegisteredHandler {
	const found = handlers.get(event);
	if (!found) throw new Error(`Missing Pi lifecycle handler: ${event}`);
	return found;
}

function createToggle() {
	const system = { stayAwakeEnabled: false, calls: [] as string[] };
	const exec: TestExec = async (command, args) => {
		expect(command).toBe("omarchy-toggle-idle");
		const action = args[0] ?? "";
		system.calls.push(action);
		if (action === "status") {
			return { code: 0, stdout: JSON.stringify({ enabled: system.stayAwakeEnabled }), stderr: "" };
		}
		if (action === "stay-awake") system.stayAwakeEnabled = true;
		if (action === "allow-idle") system.stayAwakeEnabled = false;
		return { code: 0, stdout: "", stderr: "" };
	};
	return { system, exec };
}

function holdFiles(): string[] {
	return readdirSync(stateDir, { recursive: true })
		.map(String)
		.filter((name) => /^\d+\.[\w-]+$/.test(name.split("/").at(-1) ?? ""));
}

describe("Omarchy awake lifecycle", () => {
	test("stays awake during agent work and restores idle after settling", async () => {
		const { system, exec } = createToggle();
		const handlers = registerExtension(exec);
		const agentStart = handler(handlers, "agent_start");
		const agentSettled = handler(handlers, "agent_settled");

		await agentStart({}, {});
		expect(system.stayAwakeEnabled).toBe(true);
		expect(system.calls).toEqual(["status", "stay-awake"]);
		expect(handlers.has("agent_end")).toBe(false);

		await agentStart({}, {});
		expect(system.calls).toEqual(["status", "stay-awake"]);
		await agentSettled({}, {});
		expect(system.stayAwakeEnabled).toBe(false);
		expect(system.calls).toEqual(["status", "stay-awake", "allow-idle"]);
		expect(holdFiles()).toEqual([]);
	});

	test("keeps stay-awake while another Pi session is still working", async () => {
		const { system, exec } = createToggle();
		const first = registerExtension(exec);
		const second = registerExtension(exec);

		await handler(first, "agent_start")({}, {});
		await handler(second, "agent_start")({}, {});
		expect(system.stayAwakeEnabled).toBe(true);
		expect(holdFiles()).toHaveLength(2);

		await handler(first, "agent_settled")({}, {});
		expect(system.stayAwakeEnabled).toBe(true);
		expect(system.calls).toEqual(["status", "stay-awake", "status"]);
		expect(holdFiles()).toHaveLength(1);

		await handler(second, "agent_settled")({}, {});
		expect(system.stayAwakeEnabled).toBe(false);
		expect(system.calls).toEqual(["status", "stay-awake", "status", "allow-idle"]);
		expect(holdFiles()).toEqual([]);
	});

	test("preserves a stay-awake state that predates the agent run", async () => {
		const { system, exec } = createToggle();
		system.stayAwakeEnabled = true;
		const calls: string[] = [];
		const handlers = registerExtension(async (command, args) => {
			calls.push(args[0] ?? "");
			return exec(command, args);
		});
		const agentStart = handler(handlers, "agent_start");
		const agentSettled = handler(handlers, "agent_settled");

		await agentStart({}, {});
		await agentSettled({}, {});
		expect(calls).toEqual(["status"]);
	});

	test("leaves a user toggle alone when the last of several sessions settles", async () => {
		const { system, exec } = createToggle();
		system.stayAwakeEnabled = true;
		const first = registerExtension(exec);
		const second = registerExtension(exec);

		await handler(first, "agent_start")({}, {});
		await handler(second, "agent_start")({}, {});
		await handler(first, "agent_settled")({}, {});
		await handler(second, "agent_settled")({}, {});

		expect(system.stayAwakeEnabled).toBe(true);
		expect(system.calls).toEqual(["status", "status"]);
	});

	test("restores idle on session shutdown during work", async () => {
		const { system, exec } = createToggle();
		const handlers = registerExtension(exec);
		const agentStart = handler(handlers, "agent_start");
		const sessionShutdown = handler(handlers, "session_shutdown");

		await agentStart({}, {});
		await sessionShutdown({}, {});
		expect(system.stayAwakeEnabled).toBe(false);
		expect(system.calls).toEqual(["status", "stay-awake", "allow-idle"]);
	});

	test("ignores a hold left behind by a dead process", async () => {
		mkdirSync(resolveStateDir(), { recursive: true });
		writeFileSync(join(resolveStateDir(), "999999.dead"), "");
		const { system, exec } = createToggle();
		const handlers = registerExtension(exec);

		await handler(handlers, "agent_start")({}, {});
		await handler(handlers, "agent_settled")({}, {});
		expect(system.stayAwakeEnabled).toBe(false);
		expect(system.calls).toEqual(["status", "stay-awake", "allow-idle"]);
	});

	test("ignores unavailable Omarchy commands", async () => {
		const handlers = registerExtension(async () => {
			throw new Error("command not found");
		});
		const agentStart = handler(handlers, "agent_start");
		const agentSettled = handler(handlers, "agent_settled");

		await expect(agentStart({}, {})).resolves.toBeUndefined();
		await expect(agentSettled({}, {})).resolves.toBeUndefined();
	});
});

describe("resolveStateDir", () => {
	test("keeps hold state per user under the runtime dir", () => {
		process.env.PI_OMARCHY_AWAKE_DIR = "/run/user/1000";
		process.env.XDG_RUNTIME_DIR = "/should/not/win";
		const uid = typeof process.getuid === "function" ? process.getuid() : "user";
		expect(resolveStateDir()).toBe(`/run/user/1000/pi-omarchy-awake-${uid}`);
		delete process.env.XDG_RUNTIME_DIR;
	});
});
