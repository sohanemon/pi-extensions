import type { Message } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ModelRoute, ModelRouteRequest } from "@earendil-works/pi-coding-agent";

type RouterPhase = "planning" | "writing" | "review" | "quick" | "research" | "broad";
type RouterState = { phase: RouterPhase; model: string };
type RouterRequest = ModelRouteRequest<RouterState>;

const ROUTER_PROVIDER = "oneman";
const MODELS = {
  plan: "openai-codex:gpt-6-luna",
  write: "opencode-free:deepseek-v4.1-flash-free",
  quick: "opencode-free:hy4-flash-free",
  research: "opencode-free:mimo-v2.6-flash-free",
  review: "nvidia:nvidia/nemotron-3.5-bolt-e4b",
  broad: "opencode-free:big-pickle",
} as const;
const EDIT_TOOLS = new Set(["edit", "write"]);

function routeTo(
  request: RouterRequest,
  ctx: ExtensionContext,
  modelRef: string,
  state: RouterState,
): ModelRoute<RouterState> {
  const separator = modelRef.indexOf(":");
  if (separator <= 0 || separator === modelRef.length - 1) {
    throw new Error(`Invalid model reference: ${modelRef}`);
  }
  const provider = modelRef.slice(0, separator);
  const id = modelRef.slice(separator + 1);
  const model = ctx.modelRegistry.find(provider, id);
  if (!model) throw new Error(`Model ${modelRef} is not in the catalog`);
  return { model, thinkingLevel: request.thinkingLevel, state };
}

export function classifyJob(prompt: string): RouterState {
  const text = prompt.toLowerCase();
  if (/\b(review|audit|critique|second opinion|code review)\b/.test(text)) {
    return { phase: "review", model: MODELS.review };
  }
  if (/\b(explain|what is|what's|how does|summari[sz]e|compare|research|look up)\b/.test(text)) {
    return { phase: "research", model: MODELS.research };
  }
  if (/\b(quick|simple|tiny|minor|small|typo|format|rename)\b/.test(text)) {
    return { phase: "quick", model: MODELS.quick };
  }
  if (/\b(plan|planning|architect|architecture|design|strategy|implement|build|create|fix|debug|refactor|add|change|update|modify|write|edit)\b/.test(text)) {
    return { phase: "planning", model: MODELS.plan };
  }
  return { phase: "broad", model: MODELS.broad };
}

function latestUserText(messages: readonly Message[]): string {
  const user = messages.findLast((message) => message.role === "user");
  if (!user || user.role !== "user") return "";
  return typeof user.content === "string"
    ? user.content
    : user.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

function editedThisTurn(messages: readonly Message[]) {
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  return messages.slice(lastUser + 1).some(
    (message) => message.role === "toolResult" && EDIT_TOOLS.has(message.toolName) && !message.isError,
  );
}

export default function (pi: ExtensionAPI) {
  pi.registerVirtualModel<RouterState>({
    provider: ROUTER_PROVIDER,
    id: "oneman-default",
    name: "Oneman Default",
    thinkingLevels: ["low", "medium", "high", "xhigh"],
    route(request, ctx) {
      if (request.reason === "user") {
        const state = classifyJob(latestUserText(request.messages));
        return routeTo(request, ctx, state.model, state);
      }

      if (request.reason === "direct") {
        const state = { phase: "planning", model: MODELS.plan } satisfies RouterState;
        return routeTo(request, ctx, state.model, state);
      }

      if (request.reason === "continuation" && request.state?.phase === "planning" && editedThisTurn(request.messages)) {
        const state = { phase: "writing", model: MODELS.write } satisfies RouterState;
        return routeTo(request, ctx, state.model, state);
      }

      const sticky = request.reason === "retry" ? request.failed : request.previous;
      if (sticky) {
        const state = request.state ?? { phase: "broad", model: MODELS.broad };
        return { model: sticky.model, thinkingLevel: sticky.thinkingLevel ?? request.thinkingLevel, state };
      }

      const state = request.state ?? classifyJob(latestUserText(request.messages));
      return routeTo(request, ctx, state.model, state);
    },
  });
}
