import type { Db } from "@paperclipai/db";
import {
  aiRuntimeConnectionBindingSchema,
  type AiConnectionBinding,
  type AiConnectionUsage,
} from "@paperclipai/shared";
import { aiConnectionService } from "./ai-connections.js";

/**
 * Global Codex -> Claude fallback, decided once at the start of a run.
 *
 * When an agent on `codex_local` would start a run while its OpenAI account is
 * out of usage, the run starts on `claude_local` instead, with the Claude
 * default account of the responsible user and the model mapped by tier. Nothing
 * is stored on the agent; the next run re-evaluates and returns to Codex as soon
 * as usage resets.
 */
export const CODEX_TO_CLAUDE_FALLBACK_MODELS = {
  astra: "claude-fable-5-1",
  sol: "claude-opus-5-5",
  terra: "claude-sonnet-5-5",
  luna: "claude-haiku-4-5",
} as const;

/** Settings that only mean something to the Codex harness or its model. */
const CODEX_ONLY_CONFIG_KEYS = [
  "model", "modelReasoningEffort", "reasoningEffort", "effort", "variant", "provider", "acpxAgent",
  "fastMode", "serviceTier", "dangerouslyBypassApprovalsAndSandbox", "dangerouslyBypassSandbox",
  "search", "codexHome", "engine",
] as const;

const USAGE_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 10_000;

export function claudeFallbackModelForCodex(model: unknown): string | null {
  const match = /-(astra|sol|terra|luna)$/i.exec(typeof model === "string" ? model.trim() : "");
  return match ? CODEX_TO_CLAUDE_FALLBACK_MODELS[match[1]!.toLowerCase() as keyof typeof CODEX_TO_CLAUDE_FALLBACK_MODELS] : null;
}

/** True only when the provider reports the account-wide allowance as used up and no paid overage can cover it. */
export function isAiUsageExhausted(usage: Pick<AiConnectionUsage, "status" | "limits" | "overage"> | undefined | null): boolean {
  if (!usage || usage.status !== "ok") return false;
  if (usage.overage?.enabled && (usage.overage.unlimited || usage.overage.available)) return false;
  return usage.limits.some((limit) =>
    limit.scope === null &&
    (limit.limitReached === true || limit.allowed === false || (limit.usedPercent !== null && limit.usedPercent >= 100)),
  );
}

export function stripCodexOnlyConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !(CODEX_ONLY_CONFIG_KEYS as readonly string[]).includes(key)));
}

export interface CodexClaudeFallback {
  adapterType: "claude_local";
  adapterConfig: Record<string, unknown>;
  runtimeConfig: Record<string, unknown>;
  binding: AiConnectionBinding;
  model: string;
  fromModel: string;
}

const usageCache = new Map<string, { expires: number; exhausted: boolean }>();
const usageInFlight = new Map<string, Promise<boolean>>();

export async function resolveCodexClaudeFallback(
  db: Db,
  input: {
    companyId: string;
    userId: string | null;
    adapterType: string;
    adapterConfig: Record<string, unknown>;
    runtimeConfig: Record<string, unknown>;
    /** A model chosen for this task (issue assignee override), if any. */
    modelOverride?: unknown;
  },
  now: () => number = Date.now,
): Promise<CodexClaudeFallback | null> {
  if (input.adapterType !== "codex_local" || !input.userId) return null;
  const parsed = aiRuntimeConnectionBindingSchema.safeParse(input.runtimeConfig.aiConnection);
  // Unmanaged logins and pools keep their own behavior.
  if (!parsed.success || parsed.data.mode === "router" || parsed.data.provider !== "openai") return null;
  const fromModel = typeof input.modelOverride === "string" && input.modelOverride ? input.modelOverride : String(input.adapterConfig.model ?? "");
  const model = claudeFallbackModelForCodex(fromModel);
  if (!model) return null;

  const service = aiConnectionService(db);
  const accounts = await service.list(input.companyId, input.userId);
  const binding = parsed.data;
  const codex = accounts.find((a) => a.provider === "openai" && a.status === "connected" &&
    (binding.mode === "responsible_user" ? a.isDefault : a.id === binding.connectionId && a.grantId === binding.grantId));
  const claude = accounts.find((a) => a.provider === "anthropic" && a.isDefault && a.status === "connected");
  if (!codex || !claude || !codex.usageProbeSupported) return null;

  const key = `${input.companyId}:${input.userId}:${codex.id}:${codex.grantId}`;
  const cached = usageCache.get(key);
  let exhausted: boolean;
  if (cached && cached.expires > now()) exhausted = cached.exhausted;
  else {
    let pending = usageInFlight.get(key);
    if (!pending) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      pending = Promise.race([
        service.probeUsage(input.companyId, input.userId, codex.id, codex.grantId).then(isAiUsageExhausted),
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS); }),
      ]).catch(() => false).then((value) => {
        usageCache.set(key, { exhausted: value, expires: now() + USAGE_TTL_MS });
        return value;
      }).finally(() => { if (timer) clearTimeout(timer); usageInFlight.delete(key); });
      usageInFlight.set(key, pending);
    }
    exhausted = await pending;
  }
  if (!exhausted) return null;

  const claudeBinding: AiConnectionBinding = { provider: "anthropic", method: claude.method, mode: "responsible_user" };
  return {
    adapterType: "claude_local",
    adapterConfig: { ...stripCodexOnlyConfig(input.adapterConfig), model },
    runtimeConfig: { ...input.runtimeConfig, aiConnection: claudeBinding },
    binding: claudeBinding,
    model,
    fromModel,
  };
}

export function resetCodexClaudeFallbackCache() {
  usageCache.clear();
  usageInFlight.clear();
}
