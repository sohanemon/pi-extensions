import type { Message } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ModelRoute, ModelRouteRequest } from "@earendil-works/pi-coding-agent";

type RouterState = { phase: "planning" | "writing"; model: string };
type RouterRequest = ModelRouteRequest<RouterState>;

const ROUTER_PROVIDER = "oneman";
const PLAN_MODEL = "openai-codex:gpt-6-luna";
const WRITE_MODEL = "opencode-free:deepseek-v4.1-flash-free";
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

function editedThisTurn(messages: readonly Message[]) {
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  return messages.slice(lastUser + 1).some(
    (message) => message.role === "toolResult" && EDIT_TOOLS.has(message.toolName) && !message.isError,
  );
}

export default function (pi: ExtensionAPI) {
  pi.registerVirtualModel<RouterState>({
    provider: ROUTER_PROVIDER,
    id: "plan-write",
    name: "Plan → Write (GPT-6 Luna + DeepSeek Flash)",
    thinkingLevels: ["low", "medium", "high", "xhigh"],
    route(request, ctx) {
      if (request.reason === "direct" || request.reason === "user" || !request.state) {
        return routeTo(request, ctx, PLAN_MODEL, {
          phase: "planning",
          model: PLAN_MODEL,
        });
      }

      if (request.state.phase === "planning" && editedThisTurn(request.messages)) {
        return routeTo(request, ctx, WRITE_MODEL, {
          phase: "writing",
          model: WRITE_MODEL,
        });
      }

      return routeTo(request, ctx, request.state.model, request.state);
    },
  });
}
