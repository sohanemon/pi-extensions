import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// NOTE: `omarchy-toggle-idle` writes one global stay-awake file, so every Pi
// process in every folder shares it. Each running Pi therefore takes a hold
// file here and only the last hold to go away restores idle; otherwise one
// agent settling would put another agent's stay-awake back to normal mode.

const LOCK_ATTEMPTS = 50;
const LOCK_RETRY_MS = 10;
const HOLD_PATTERN = /^(\d+)\.[\w-]+$/;

type ExecResult = Awaited<ReturnType<ExtensionAPI["exec"]>>;

function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

export function resolveStateDir(): string {
	const base = process.env.PI_OMARCHY_AWAKE_DIR ?? process.env.XDG_RUNTIME_DIR ?? tmpdir();
	const uid = typeof process.getuid === "function" ? process.getuid() : "user";
	return join(base, `pi-omarchy-awake-${uid}`);
}

export function createHoldStore(dir: string) {
	const markerPath = join(dir, "preexisting");

	const holdFiles = (): string[] => {
		try {
			return readdirSync(dir).filter((name) => HOLD_PATTERN.test(name));
		} catch {
			return [];
		}
	};

	// A hold survives a hard kill (SIGKILL, closed terminal), so liveness is
	// re-checked instead of trusting the file.
	const prune = (): void => {
		for (const name of holdFiles()) {
			const pid = Number(HOLD_PATTERN.exec(name)?.[1] ?? 0);
			if (!Number.isInteger(pid) || pid <= 0 || !isProcessAlive(pid)) rmSync(join(dir, name), { force: true });
		}
	};

	const withLock = <T>(fn: () => T): T => {
		const lockPath = join(dir, "lock");
		try {
			mkdirSync(dir, { recursive: true });
		} catch {
			return fn();
		}
		let locked = false;
		for (let attempt = 0; attempt < LOCK_ATTEMPTS && !locked; attempt += 1) {
			try {
				mkdirSync(lockPath);
				locked = true;
			} catch {
				sleepSync(LOCK_RETRY_MS);
			}
		}
		try {
			return fn();
		} finally {
			if (locked) rmSync(lockPath, { recursive: true, force: true });
		}
	};

	const count = (): number => holdFiles().length;

	return {
		/** Take a hold. Returns true when stay-awake has to be switched on. */
		acquire(holdName: string, alreadyAwake: boolean): boolean {
			return withLock(() => {
				prune();
				// Stay-awake that predates every hold is the user's own toggle.
				if (alreadyAwake && count() === 0 && !existsSync(markerPath)) writeFileSync(markerPath, "");
				writeFileSync(join(dir, holdName), "");
				return !alreadyAwake;
			});
		},
		/** Drop a hold. Returns true when this was the last one and idle may return. */
		release(holdName: string): boolean {
			return withLock(() => {
				rmSync(join(dir, holdName), { force: true });
				prune();
				if (count() > 0) return false;
				if (existsSync(markerPath)) {
					rmSync(markerPath, { force: true });
					return false;
				}
				return true;
			});
		},
		/** Idle came back before a new hold arrived: put stay-awake back. */
		hasHolds(): boolean {
			return withLock(() => {
				prune();
				return count() > 0;
			});
		},
	};
}

export default function registerOmarchyAwakeExtension(pi: ExtensionAPI): void {
	const dir = resolveStateDir();
	const store = createHoldStore(dir);
	const holdName = `${process.pid}.${Math.random().toString(36).slice(2, 10)}`;
	let holding = false;

	const toggleIdle = async (action: string): Promise<ExecResult | undefined> => {
		try {
			return await pi.exec("omarchy-toggle-idle", [action]);
		} catch {
			return undefined;
		}
	};

	const enableWhileActive = async (): Promise<void> => {
		if (holding) return;
		const status = await toggleIdle("status");
		if (!status || status.code !== 0) return;

		let enabled: unknown;
		try {
			enabled = (JSON.parse(status.stdout) as { enabled?: unknown }).enabled;
		} catch {
			return;
		}
		if (enabled !== true && enabled !== false) return;

		holding = true;
		if (!store.acquire(holdName, enabled)) return;

		const toggle = await toggleIdle("stay-awake");
		if (toggle?.code === 0) return;
		// No stay-awake means no hold worth keeping.
		holding = false;
		store.release(holdName);
	};

	const restoreIdle = async (): Promise<void> => {
		if (!holding) return;
		holding = false;
		if (!store.release(holdName)) return;

		await toggleIdle("allow-idle");
		// Another agent may have taken a hold between the release and this call.
		if (!store.hasHolds()) return;
		await toggleIdle("stay-awake");
	};

	pi.on("agent_start", enableWhileActive);
	pi.on("agent_settled", restoreIdle);
	pi.on("session_shutdown", restoreIdle);
}
