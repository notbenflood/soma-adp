import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout } from "node:timers/promises";
import { apiPath, resolveCommandContext } from "../../cli/src/commands/client/common.js";
import { resolveInlineSourceFromPath } from "../../cli/src/commands/client/company.js";

interface ImportPreview {
  errors: string[];
  manifest: { agents: Array<{ slug: string; name: string }>; skills: unknown[] };
}
interface ImportResult {
  company: { id: string };
  warnings: string[];
  agents: Array<{ slug: string; id: string | null }>;
}
interface InstalledAgent {
  id: string;
  name: string;
  adapterType: string;
  status: string;
  lifecycleState: string;
  lifecycleError?: string | null;
  adapterConfig: { instructionsBundleMode?: string };
}
interface StudioSettings {
  pausedAgents: string[];
  experimental: Record<string, boolean>;
}

const { values } = parseArgs({
  options: {
    "api-base": { type: "string", default: "http://127.0.0.1:3100" },
    "resume-company": { type: "string" },
    "activate": { type: "boolean" },
  },
});
const { api } = resolveCommandContext({ apiBase: values["api-base"] });
const settings: StudioSettings = JSON.parse(await readFile(new URL("./studio-settings.json", import.meta.url), "utf8"));
const companyDir = fileURLToPath(new URL("./company", import.meta.url));
const source = { type: "inline", ...await resolveInlineSourceFromPath(companyDir) };
const request = {
  source,
  target: { mode: "new_company" },
  include: { company: true, agents: true, skills: true, projects: false, issues: false },
  pauseAutomations: true,
};

try {
  const preview = await api.post<ImportPreview>("/api/companies/import/preview", request);
  if (!preview || preview.errors.length > 0 || preview.manifest.agents.length !== 44 || preview.manifest.skills.length !== 77) {
    throw new Error("The portable package did not validate as 44 agents and 77 supplemental skills.");
  }

  let companyId = values["resume-company"];
  if (!companyId) {
    const companies = await api.get<Array<{ id: string; name: string }>>("/api/companies");
    const existing = companies?.find((company) => company.name === "Soma Studio");
    if (existing) {
      throw new Error(`Soma Studio already exists. To finish activating that import, use --resume-company ${existing.id}.`);
    }
    await api.patch("/api/instance/settings/experimental", settings.experimental);
    const result = await api.post<ImportResult>("/api/companies/import", request);
    if (!result) throw new Error("The import returned no company.");
    companyId = result.company.id;
    console.log(`Imported Soma Studio company ${companyId}.`);
    if (result.warnings.some((warning) => warning.startsWith("Failed to materialize instructions bundle"))) {
      throw new Error("Agent instructions could not be saved. Check the server's data directory before activating the agents.");
    }
  }

  const installed = await api.get<InstalledAgent[]>(apiPath`/api/companies/${companyId}/agents`);
  const byName = new Map(installed?.map((agent) => [agent.name, agent]));
  const skills = await api.get<Array<{ slug: string }>>(apiPath`/api/companies/${companyId}/skills`);
  if (!skills?.some((skill) => skill.slug === "soma-adp")) {
    throw new Error("The Soma ADP operating skill is missing. Check the configured skill library.");
  }
  const plan = preview.manifest.agents.map((expected) => {
    const agent = byName.get(expected.name);
    if (!agent || agent.adapterType !== "codex_local" || agent.adapterConfig.instructionsBundleMode !== "managed") {
      throw new Error(`Missing Direct Codex profile or managed instructions for ${expected.name}.`);
    }
    return { ...agent, expectedPaused: settings.pausedAgents.includes(expected.slug) };
  });
  if (byName.size !== plan.length) throw new Error("The selected company contains a different roster.");

  if (values.activate || values["resume-company"]) {
    for (const agent of plan) {
      if (agent.expectedPaused && agent.status !== "paused") {
        await api.post(apiPath`/api/agents/${agent.id}/pause`, {});
      } else if (!agent.expectedPaused && agent.lifecycleError) {
        await api.post(apiPath`/api/agents/${agent.id}/lifecycle/retry`, {});
      } else if (!agent.expectedPaused && agent.lifecycleState === "paused") {
        await api.post(apiPath`/api/agents/${agent.id}/resume`, {});
      }
    }

    const activeIds = new Set(plan.filter((agent) => !agent.expectedPaused).map((agent) => agent.id));
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const current = await api.get<InstalledAgent[]>(apiPath`/api/companies/${companyId}/agents`);
      const remaining = current?.filter((agent) => activeIds.has(agent.id) && agent.status !== "idle") ?? [];
      const expectedPaused = current?.filter((agent) => !activeIds.has(agent.id) && agent.status === "paused");
      if (current && remaining.length === 0 && expectedPaused?.length === settings.pausedAgents.length) {
        console.log("Verified 43 available agents and one paused profile.");
        break;
      }
      if (attempt === 29 || remaining.some((agent) => agent.lifecycleError)) {
        throw new Error(`Some agents are awaiting runtime verification. Connect Codex and retry with --resume-company ${companyId}.`);
      }
      await setTimeout(2_000);
    }
  } else {
    console.log(`Agent setup verified. Connect Codex and activate the roster with --resume-company ${companyId}.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
