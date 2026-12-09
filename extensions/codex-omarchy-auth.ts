import { isModelType, type Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ProviderConfig, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CODEX_TOKEN_URL = "https://auth.openai.com/oauth/token";
const CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex";
const MODEL_CATALOG_TTL_MS = 4 * 60 * 60 * 1000;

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

type CodexProviderModel = Extract<ProviderModelConfig, { reasoning: boolean }>;

interface CodexRemoteModel {
  slug: string;
  display_name?: string;
  supported_reasoning_levels?: unknown[];
  input_modalities?: string[];
  context_window?: number;
  max_context_window?: number;
  max_tokens?: number;
}

const isCodexRemoteModel = (value: unknown): value is CodexRemoteModel =>
  typeof value === "object" && value !== null && "slug" in value && typeof value.slug === "string";

async function fetchCodexModels(baseUrl: string, accessToken: string, signal: AbortSignal): Promise<CodexRemoteModel[]> {
  const modelUrl = baseUrl.endsWith("/") ? baseUrl + "models" : baseUrl + "/models";
  const url = modelUrl + "?client_version=0.274.0";

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      signal,
    });
    if (!response.ok) {
      console.warn(`[codex-omarchy-auth] Model discovery failed: HTTP ${response.status}`);
      return [];
    }
    const data: unknown = await response.json();
    const candidate = Array.isArray(data)
      ? data
      : typeof data === "object" && data !== null && "data" in data && Array.isArray(data.data)
        ? data.data
        : typeof data === "object" && data !== null && "models" in data && Array.isArray(data.models)
          ? data.models
          : null;
    if (!candidate) {
      console.warn("[codex-omarchy-auth] Model discovery returned an unexpected response shape");
      return [];
    }
    return candidate.filter(isCodexRemoteModel);
  } catch (error) {
    console.warn("[codex-omarchy-auth] Model discovery request failed", error);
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
    // WARNING: Swallow JSON parse / fs errors; manual refresh or extension reload retries.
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

function getCodexModelsFallback(): CodexProviderModel[] {
  return [
    { id: "gpt-6-luna", name: "GPT-6 Luna", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
  ];
}

export default function(pi: ExtensionAPI): void {
  let active = true;
  pi.on("session_shutdown", () => { active = false; });

  const unregister = () => {
    if (active) pi.unregisterProvider("openai-codex");
  };

  async function resolveAndRegisterProvider() {
    const result = await getOmarchyCodexHome();
    if (!active) return;
    const { home, accountId } = result;

    if (!home || !accountId) { unregister(); return; }

    const auth = await readCodexAuth(home);
    if (!active) return;
    if (!auth?.tokens?.access_token) { unregister(); return; }

    const accessToken = await resolveAccessToken(auth.tokens);
    if (!active) return;
    if (!accessToken) { unregister(); return; }

    const models = getCodexModelsFallback();

    const config: ProviderConfig = {
      name: "OpenAI Codex (Omarchy)",
      baseUrl: CODEX_BASE_URL,
      apiKey: accessToken,
      api: "openai-responses",
      authHeader: true,
      models,
      refreshModels: async (context) => {
        const storedModels = (context.stored?.models ?? []).flatMap((model) => {
          if (!isModelType(model, "chat") || model.provider !== "openai-codex" || model.api !== "openai-responses") return [];
          return [{
            id: model.id,
            name: model.name,
            reasoning: model.reasoning,
            input: model.input,
            cost: model.cost,
            contextWindow: model.contextWindow,
            maxTokens: model.maxTokens,
          } satisfies ProviderModelConfig];
        });
        const fallbackModels = storedModels.length > 0 ? storedModels : models;
        if (!context.allowNetwork || context.signal.aborted) return fallbackModels;
        if (
          !context.force &&
          storedModels.length > 0 &&
          context.stored?.checkedAt !== undefined &&
          Date.now() - context.stored.checkedAt < MODEL_CATALOG_TTL_MS
        ) return fallbackModels;

        const signal = AbortSignal.any([context.signal, AbortSignal.timeout(8000)]);
        const discovered = await fetchCodexModels(CODEX_BASE_URL, accessToken, signal);
        const refreshedModels: CodexProviderModel[] = discovered.map((model) => ({
          id: model.slug,
          name: model.display_name || model.slug,
          reasoning: (model.supported_reasoning_levels?.length ?? 0) > 0,
          input: model.input_modalities?.includes("image") ? ["text", "image"] : ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: model.context_window ?? model.max_context_window ?? 128000,
          maxTokens: model.max_tokens ?? model.max_context_window ?? 16384,
        }));
        if (refreshedModels.length === 0) return fallbackModels;

        const persistedModels: Model<"openai-responses">[] = refreshedModels.map((model) => ({
          id: model.id,
          name: model.name,
          provider: "openai-codex",
          api: "openai-responses",
          baseUrl: CODEX_BASE_URL,
          input: model.input,
          cost: model.cost,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          reasoning: model.reasoning,
        }));
        try {
          await context.publish({ persist: { models: persistedModels, checkedAt: Date.now() } });
        } catch (error) {
          console.warn("[codex-omarchy-auth] Could not persist discovered models", error);
        }
        return refreshedModels;
      },
    };

    if (active) pi.registerProvider("openai-codex", config);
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

  // NOTE: Pi invokes refreshModels for catalog discovery after registration.
  safe(resolveAndRegisterProvider());

  pi.registerCommand("codex-auth-refresh", {
    description: "Force refresh Codex auth from Omarchy",
    handler: async (_args, ctx) => {
      await resolveAndRegisterProvider();
      if (active) ctx.ui.notify("Codex auth refreshed from Omarchy", "info");
    },
  });
}
