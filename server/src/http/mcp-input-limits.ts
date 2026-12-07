/** Bound work before SDK or capability-schema validation can allocate issues. */
export const MCP_JSON_BODY_LIMIT = "256kb";
const MAX_ELEMENTS = 10_000;
const MAX_DEPTH = 64;

export function mcpInputWithinLimits(value: unknown): boolean {
  const pending = [{ value, depth: 0 }];
  let remaining = MAX_ELEMENTS;
  while (pending.length) {
    const current = pending.pop()!;
    if (current.value === null || typeof current.value !== "object") continue;
    if (current.depth >= MAX_DEPTH) return false;
    const entries = Object.values(current.value);
    remaining -= entries.length;
    if (remaining < 0) return false;
    for (const child of entries) pending.push({ value: child, depth: current.depth + 1 });
  }
  return true;
}
