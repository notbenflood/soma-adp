import { readFile } from "node:fs/promises";

const policyUrl = new URL(
  import.meta.url.endsWith(".ts")
    ? "../../../skills/soma-adp/soma-personality.md"
    : "../soma-personality.md",
  import.meta.url,
);

/** Soma owns the policy content. Adapters choose how to send it to their provider. */
export async function loadSharedCommunicationPolicy(): Promise<string> {
  return (await readFile(policyUrl, "utf8")).trim();
}
