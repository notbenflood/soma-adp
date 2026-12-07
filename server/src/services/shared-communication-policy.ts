import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const guidanceReference = /^Read `([^`\r\n]+)` for the single maintained communication and execution guidance\./;

function presentationFrom(source: string): string {
  // The heading names whoever the operator addresses ("## Communicating with the user" or a
  // personal name); any "## Communicating with ..." section is accepted.
  const section = /^## Communicating with [^\r\n]+\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(source)?.[1]?.trim();
  const presentation = section?.replace(/^[ \t]*<!-- soma:caveman-ultra:(?:start|end) -->[ \t]*$/gm, "").trim();
  if (!presentation) {
    throw new Error("shared_communication_policy_section_missing: restore the Communicating-with section (## Communicating with ...) in the configured canonical source");
  }
  return presentation;
}

function sourceIdentity(label: string, source: string, sourcePath: string): string {
  return `${label}: ${JSON.stringify(sourcePath)}; revision sha256:${createHash("sha256").update(source).digest("hex")}`;
}

function renderPolicy(presentation: string, identities: string[]): string {
  return [
    "## Shared communication policy",
    ...identities,
    presentation,
  ].join("\n\n");
}

/** Operator-selected canonical source; no per-agent copies or cached policy. */
export async function loadSharedCommunicationPolicy(
  sourcePath = process.env.PAPERCLIP_SHARED_COMMUNICATION_POLICY_PATH,
): Promise<string> {
  if (!sourcePath?.trim()) return "";
  let source: string;
  try {
    source = await readFile(sourcePath, "utf8");
  } catch {
    throw new Error("shared_communication_policy_unreadable: check PAPERCLIP_SHARED_COMMUNICATION_POLICY_PATH and its read permissions");
  }
  const presentation = presentationFrom(source);
  const reference = guidanceReference.exec(presentation);
  if (!reference) return extractSharedCommunicationPolicy(source, sourcePath);

  // One documented reference, relative to the operator-selected entrypoint.
  // Do not turn policy loading into a general file-inclusion mechanism.
  const guidancePath = path.resolve(path.dirname(sourcePath), "skills/shared-guidance.md");
  if (path.resolve(path.dirname(sourcePath), reference[1]!) !== guidancePath) {
    throw new Error("shared_communication_policy_reference_invalid: reference skills/shared-guidance.md beside the canonical entrypoint");
  }
  let guidance: string;
  try {
    guidance = await readFile(guidancePath, "utf8");
  } catch {
    throw new Error("shared_communication_policy_reference_unreadable: check the canonical skills/shared-guidance.md and its read permissions");
  }
  const guidancePresentation = presentationFrom(guidance);
  if (guidanceReference.test(guidancePresentation)) {
    throw new Error("shared_communication_policy_reference_nested: shared-guidance.md must contain the communication section directly");
  }
  return renderPolicy(guidancePresentation, [
    sourceIdentity("Source", source, sourcePath),
    sourceIdentity("Guidance", guidance, guidancePath),
  ]);
}

export function extractSharedCommunicationPolicy(source: string, sourcePath: string): string {
  return renderPolicy(presentationFrom(source), [sourceIdentity("Source", source, sourcePath)]);
}
