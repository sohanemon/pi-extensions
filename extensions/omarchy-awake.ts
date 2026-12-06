import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function registerOmarchyAwakeExtension(pi: ExtensionAPI): void {
	let state: "idle" | "enabledByExtension" | "alreadyEnabled" = "idle";

	const enableWhileActive = async (): Promise<void> => {
		if (state !== "idle") return;
		let result: Awaited<ReturnType<ExtensionAPI["exec"]>>;
		try {
			result = await pi.exec("omarchy-toggle-idle", ["status"]);
		} catch {
			return;
		}
		if (result.code !== 0) return;

		let enabled: unknown;
		try {
			enabled = (JSON.parse(result.stdout) as { enabled?: unknown }).enabled;
		} catch {
			return;
		}
		if (enabled !== true && enabled !== false) return;
		if (enabled) {
			state = "alreadyEnabled";
			return;
		}

		try {
			const toggleResult = await pi.exec("omarchy-toggle-idle", ["stay-awake"]);
			if (toggleResult.code === 0) state = "enabledByExtension";
		} catch {
			return;
		}
	};

	const restoreIdle = async (): Promise<void> => {
		if (state === "enabledByExtension") {
			let result: Awaited<ReturnType<ExtensionAPI["exec"]>>;
			try {
				result = await pi.exec("omarchy-toggle-idle", ["allow-idle"]);
			} catch {
				return;
			}
			if (result.code !== 0) return;
		}
		state = "idle";
	};

	pi.on("agent_start", enableWhileActive);
	pi.on("agent_settled", restoreIdle);
	pi.on("session_shutdown", restoreIdle);
}
