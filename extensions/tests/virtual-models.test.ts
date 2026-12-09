import { describe, expect, test } from "bun:test";
import { classifyJob } from "../virtual-models";

describe("classifyJob", () => {
  test("routes work to the intended model roles", () => {
    expect(classifyJob("Review this change").model).toBe("nvidia:nvidia/nemotron-3.5-bolt-e4b");
    expect(classifyJob("Research how this API works").model).toBe("opencode-free:mimo-v2.6-flash-free");
    expect(classifyJob("Quickly rename this variable").model).toBe("opencode-free:hy4-flash-free");
    expect(classifyJob("Implement this feature").model).toBe("openai-codex:gpt-6-luna");
    expect(classifyJob("Brainstorm some options").model).toBe("opencode-free:big-pickle");
    expect(classifyJob("Make a typo fix and review it").model).toBe("nvidia:nvidia/nemotron-3.5-bolt-e4b");
  });
});
