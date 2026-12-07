/** Codex sums Unicode scalar counts across text items. Structured media and skills are excluded. */
export function assertCodexInputSize(items: readonly object[]) {
  let actual = 0;
  for (const item of items) {
    if (!("type" in item) || item.type !== "text" || !("text" in item) || typeof item.text !== "string") continue;
    for (const _character of item.text) actual++;
  }
  const max = 1_048_576;
  if (actual > max) {
    throw Object.assign(
      new Error(`codex_input_too_large: Request too large: ${actual.toLocaleString("en-US")} characters. Codex allows ${max.toLocaleString("en-US")}. Shorten the task brief or move supporting text into a file.`),
      { code: "codex_input_too_large" },
    );
  }
}
