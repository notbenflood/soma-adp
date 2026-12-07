import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ list: vi.fn(), probeUsage: vi.fn() }));
vi.mock("../services/ai-connections.js", () => ({ aiConnectionService: () => service }));

import {
  claudeFallbackModelForCodex,
  isAiUsageExhausted,
  resetCodexClaudeFallbackCache,
  resolveCodexClaudeFallback,
  stripCodexOnlyConfig,
} from "../services/codex-claude-fallback.js";

const limit = (over: Record<string, unknown> = {}) => ({
  id: "primary", label: "5h", scope: null, windowDurationSeconds: null, resetsAt: null, usedPercent: 40,
  remainingPercent: 60, used: null, limit: null, remaining: null, unit: null, limitReached: false, allowed: true, ...over,
});
const usage = (limits: unknown[], overage: unknown = null) => ({ status: "ok", limits, overage }) as never;

const openai = { id: "c-openai", grantId: "g-openai", provider: "openai", method: "subscription", isDefault: true, status: "connected", usageProbeSupported: true };
const anthropic = { id: "c-claude", grantId: "g-claude", provider: "anthropic", method: "subscription", isDefault: true, status: "connected", usageProbeSupported: true };
const input = (over: Record<string, unknown> = {}) => ({
  companyId: "co", userId: "u1", adapterType: "codex_local",
  adapterConfig: { model: "gpt-6.1-sol", modelReasoningEffort: "high", cwd: "/work", fastMode: true },
  runtimeConfig: { heartbeat: { enabled: true }, aiConnection: { provider: "openai", method: "subscription", mode: "responsible_user" } },
  ...over,
});

describe("claudeFallbackModelForCodex", () => {
  it.each([
    ["gpt-6-astra", "claude-fable-5-1"],
    ["gpt-6.1-sol", "claude-opus-5-5"],
    ["gpt-6-sol", "claude-opus-5-5"],
    ["gpt-5.6-terra", "claude-sonnet-5-5"],
    ["gpt-6-luna", "claude-haiku-4-5"],
    ["gpt-5.6-luna", "claude-haiku-4-5"],
  ])("%s -> %s", (model, expected) => expect(claudeFallbackModelForCodex(model)).toBe(expected));

  it.each(["gpt-5.5", "", undefined, null, 5])("has no mapping for %s", (model) => expect(claudeFallbackModelForCodex(model)).toBeNull());
});

describe("isAiUsageExhausted", () => {
  it("is false with headroom, unknown, or failed probes", () => {
    expect(isAiUsageExhausted(usage([limit()]))).toBe(false);
    expect(isAiUsageExhausted(undefined)).toBe(false);
    expect(isAiUsageExhausted({ status: "error", limits: [limit({ limitReached: true })], overage: null })).toBe(false);
  });
  it("is true when the account-wide limit is reached, disallowed, or at 100%", () => {
    expect(isAiUsageExhausted(usage([limit({ limitReached: true })]))).toBe(true);
    expect(isAiUsageExhausted(usage([limit({ allowed: false })]))).toBe(true);
    expect(isAiUsageExhausted(usage([limit({ usedPercent: 100 })]))).toBe(true);
  });
  it("ignores model-scoped limits and usable overage", () => {
    expect(isAiUsageExhausted(usage([limit({ scope: "other-model", limitReached: true })]))).toBe(false);
    expect(isAiUsageExhausted(usage([limit({ limitReached: true })], { enabled: true, available: true, unlimited: false }))).toBe(false);
  });
});

describe("stripCodexOnlyConfig", () => {
  it("drops Codex-only keys and keeps the rest", () => {
    expect(stripCodexOnlyConfig({ model: "x", fastMode: true, modelReasoningEffort: "high", cwd: "/w", env: { A: "1" } })).toEqual({ cwd: "/w", env: { A: "1" } });
  });
});

describe("resolveCodexClaudeFallback", () => {
  beforeEach(() => {
    resetCodexClaudeFallbackCache();
    service.list.mockReset().mockResolvedValue([openai, anthropic]);
    service.probeUsage.mockReset().mockResolvedValue(usage([limit({ limitReached: true })]));
  });

  it("switches an exhausted Codex agent to the mapped Claude model", async () => {
    const result = await resolveCodexClaudeFallback({} as never, input());
    expect(result).toMatchObject({
      adapterType: "claude_local", model: "claude-opus-5-5", fromModel: "gpt-6.1-sol",
      adapterConfig: { model: "claude-opus-5-5", cwd: "/work" },
      binding: { provider: "anthropic", method: "subscription", mode: "responsible_user" },
      runtimeConfig: { heartbeat: { enabled: true }, aiConnection: { provider: "anthropic", mode: "responsible_user" } },
    });
    expect(result!.adapterConfig).not.toHaveProperty("modelReasoningEffort");
    expect(result!.adapterConfig).not.toHaveProperty("fastMode");
  });

  it("uses a task model override for the mapping", async () => {
    expect((await resolveCodexClaudeFallback({} as never, input({ modelOverride: "gpt-6-astra" })))?.model).toBe("claude-fable-5-1");
  });

  it("stays on Codex when usage remains", async () => {
    service.probeUsage.mockResolvedValue(usage([limit()]));
    expect(await resolveCodexClaudeFallback({} as never, input())).toBeNull();
  });

  it("stays on Codex when the probe fails or hangs past errors", async () => {
    service.probeUsage.mockRejectedValue(new Error("provider down"));
    expect(await resolveCodexClaudeFallback({} as never, input())).toBeNull();
  });

  it("does nothing without a connected default Claude account", async () => {
    service.list.mockResolvedValue([openai, { ...anthropic, status: "needs_attention" }]);
    expect(await resolveCodexClaudeFallback({} as never, input())).toBeNull();
    expect(service.probeUsage).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-Codex adapter", { adapterType: "claude_local" }],
    ["no responsible user", { userId: null }],
    ["a pool binding", { runtimeConfig: { aiConnection: { mode: "router", connectionId: "0b3f6e0e-8c0f-4a0b-9d5c-3d2d9f6f0a11" } } }],
    ["an unmanaged login", { runtimeConfig: {} }],
    ["an unmapped model", { adapterConfig: { model: "gpt-5.5" } }],
  ])("does nothing for %s", async (_name, over) => {
    expect(await resolveCodexClaudeFallback({} as never, input(over))).toBeNull();
  });

  it("caches the usage probe between runs", async () => {
    let clock = 1_000;
    await resolveCodexClaudeFallback({} as never, input(), () => clock);
    clock += 30_000;
    await resolveCodexClaudeFallback({} as never, input(), () => clock);
    expect(service.probeUsage).toHaveBeenCalledTimes(1);
    clock += 31_000;
    await resolveCodexClaudeFallback({} as never, input(), () => clock);
    expect(service.probeUsage).toHaveBeenCalledTimes(2);
  });
});
