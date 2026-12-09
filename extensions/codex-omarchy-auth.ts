import type { ExtensionAPI, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CODEX_TOKEN_URL = "https://auth.openai.com/oauth/token";

const NO_ACCOUNT = { home: null as string | null, accountId: null as string | null, isPrimary: false } as const;

interface CodexAuth {
  OPENAI_API_KEY?: string;
  auth_mode?: string;
  last_refresh?: string;
  tokens: {
    access_token: string;
    refresh_token: string;
    id_token?: string;
    account_id?: string;
    login_owner_id?: string;
    oauth_provenance?: string;
    expires_at?: number;
    client_id?: string;
  };
}

interface CodexHomeResult {
  home: string | null;
  accountId: string | null;
  isPrimary: boolean;
}

async function fetchCodexModels(baseUrl: string, accessToken: string, signal?: AbortSignal): Promise<any[]> {
  const modelUrl = baseUrl.endsWith("/") ? baseUrl + "models" : baseUrl + "/models";

  try {
    const response = await fetch(modelUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      signal,
    });
    if (!response.ok) return [];
    const data = await response.json() as any;
    const items = Array.isArray(data) ? data : data?.data ?? [];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

async function getOmarchyCodexHome(): Promise<CodexHomeResult> {
  const stateHome = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const registryPath = join(stateHome, "omarchy", "agents", "accounts", "codex.json");

  if (!existsSync(registryPath)) return NO_ACCOUNT;

  try {
    const registry = JSON.parse(readFileSync(registryPath, "utf8")) as { active?: string; accounts?: unknown[] };
    const activeId = registry.active || "main";
    const activeAccount = registry.accounts?.find((a) => {
      if (typeof a !== "object" || a === null) return false;
      return (a as Record<string, unknown>).id === activeId;
    });

    if (!activeAccount) return NO_ACCOUNT;

    const accountId = (activeAccount as { id: string }).id;
    const isPrimary = (activeAccount as { primary?: boolean }).primary;
    const homeVal = (activeAccount as { home?: string }).home;

    const home: string | null = homeVal && homeVal.length > 0
      ? homeVal
      : isPrimary ? join(homedir(), ".codex") : null;

    return { home, accountId, isPrimary: !!isPrimary };
  } catch {
    // WARNING: swallow JSON parse / fs errors — provider retries on next poll
    return NO_ACCOUNT;
  }
}

async function readCodexAuth(codexHome: string): Promise<CodexAuth | null> {
  const authPath = join(codexHome, "auth.json");
  if (!existsSync(authPath)) return null;
  try {
    return JSON.parse(await readFile(authPath, "utf8")) as CodexAuth;
  } catch {
    // WARNING: swallow malformed auth.json — provider unregistered if token missing
    return null;
  }
}

async function refreshCodexToken(refreshToken: string): Promise<{ access_token: string; refresh_token: string; id_token?: string; expires_in?: number } | null> {
  try {
    const response = await fetch(CODEX_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: CODEX_CLIENT_ID,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: "openid profile email offline_access api.connectors.read api.connectors.invoke",
      }),
    });
    if (!response.ok) return null;
    // SAFETY: OpenAI OAuth token response shape matches this interface; pi types are not vendored.
    return response.json() as unknown as { access_token: string; refresh_token: string; id_token?: string; expires_in?: number };
  } catch {
    // WARNING: swallow OAuth refresh failures — stale token will 401 on next API call
    return null;
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split(".")[1];
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getExpiryFromToken(accessToken: string): number | null {
  const payload = decodeJwtPayload(accessToken);
  const exp = payload?.exp;
  return typeof exp === "number" ? exp * 1000 : null;
}

function getCodexModels() {
  const models: any[] = [
    { id: "gpt-6-luna", name: "GPT-6 Luna", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6-sol", name: "GPT-6 Sol", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6-astra", name: "GPT-6 Astra", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.1-luna", name: "GPT-6.1 Luna", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.2-luna", name: "GPT-6.2 Luna", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
    { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
  ];
  // SAFETY: pi `ProviderModelConfig` type is not vendored; model fixture matches runtime API contract.
  return models;
}

export default function(pi: ExtensionAPI): void {
  const unregister = () => pi.unregisterProvider("openai-codex");

  async function resolveAndRegisterProvider() {
    const result = await getOmarchyCodexHome();
    const { home, accountId } = result;

    if (!home || !accountId) { unregister(); return; }

    const auth = await readCodexAuth(home);
    if (!auth?.tokens?.access_token) { unregister(); return; }

    const accessToken = await resolveAccessToken(auth.tokens);
    if (!accessToken) { unregister(); return; }

    const models = getCodexModels();

    const config: ProviderConfig = {
      name: "OpenAI Codex (Omarchy)",
      baseUrl: "https://chatgpt.com/backend-api/codex",
      apiKey: accessToken,
      api: "openai-responses",
      authHeader: true,
      models,
      refreshModels: async (context) => {
        if (!context.allowNetwork || context.signal.aborted) return models;

        const discovered = await fetchCodexModels(
          config.baseUrl ?? "https://chatgpt.com/backend-api/codex",
          accessToken,
          context.signal,
        );
        if (discovered.length > 0) {
          return discovered.map((m: any) => ({
            id: m.id,
            name: m.name || m.id,
            reasoning: false,
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: m.context_window ?? m.contextWindow ?? 128000,
            maxTokens: m.max_tokens ?? m.maxTokens ?? 16384,
          }));
        }

        return models;
      },
    };

    pi.registerProvider("openai-codex", config as any);
  }

  async function resolveAccessToken(tokens: CodexAuth["tokens"]): Promise<string | null> {
    const now = Date.now();
    const expiry = getExpiryFromToken(tokens.access_token);

    // No valid token and no refresh token — do not register.
    if ((!expiry || expiry <= now) && !tokens.refresh_token) return null;

    if (expiry && expiry < now + 60000 && tokens.refresh_token) {
      const refreshed = await refreshCodexToken(tokens.refresh_token);
      return refreshed?.access_token ?? tokens.access_token;
    }

    return tokens.access_token;
  }

  const safe = (p: Promise<void>) => void p.catch((err) => console.error("[codex-omarchy-auth]", err));

  // Register on startup (safe to fail — provider will retry on poll).
  safe(resolveAndRegisterProvider());

  // Poll every 30s to detect account changes and refresh tokens.
  setInterval(() => safe(resolveAndRegisterProvider()), 30000);

  pi.registerCommand("codex-auth-refresh", {
    description: "Force refresh Codex auth from Omarchy",
    handler: async (_args, ctx) => {
      await resolveAndRegisterProvider();
      ctx.ui.notify("Codex auth refreshed from Omarchy", "info");
    },
  });
}
