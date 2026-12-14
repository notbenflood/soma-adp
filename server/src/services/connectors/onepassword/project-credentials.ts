import { companyMemberships, connectionGrants, heartbeatRuns, issues, projects, toolConnections, type Db } from "@soma-adp/db";
import { and, eq, isNull, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { readConfigFile } from "../../../config-file.js";
import { HttpError } from "../../../errors.js";
import { resolvePaperclipConfigPath } from "../../../paths.js";
import { resolveConnectionGrantSecret } from "../../connection-credentials.js";
import { boundRunIssueIdSql } from "../../run-task-binding.js";
import { isOnePasswordConnection } from "./catalog.js";
import { resolveOnePasswordProjectFields } from "./client.js";

export const projectCredentialSelectionKey = "paperclipCredentials";
const selectionSchema = z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/), z.object({
  vault: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(100).optional(),
}).strict());

function loadCompanyBindings() {
  const configs = readConfigFile()?.secrets.onePassword ?? [];
  return new Map(configs.map((config) => [config.companyId, config]));
}

let cachedConfig: { path: string; companies: ReturnType<typeof loadCompanyBindings> } | undefined;

export function isProjectCredentialTemplate(companyId: string, templateKey: string) {
  return getCompanyBinding(companyId)?.toolTemplates.includes(templateKey) ?? false;
}

function getCompanyBinding(companyId: string) {
  const path = resolvePaperclipConfigPath();
  if (cachedConfig?.path !== path) cachedConfig = { path, companies: loadCompanyBindings() };
  return cachedConfig.companies.get(companyId);
}

function credentialError(status: number, code: string, message: string, envKeys?: string[]) {
  return new HttpError(status, message, { code, ...(envKeys ? { envKeys } : {}) });
}

type ProjectRun = {
  companyId: string;
  projectId: string | null;
  issueId: string | null;
  runId: string | null;
  agentId: string | null;
};

type OwnerToolRun = ProjectRun & { approvedInvocationId?: string };

export async function runInProject(
  db: Db,
  { companyId, projectId, issueId, runId, agentId }: ProjectRun,
  { requireOpenIssue = false, allowFinishedRun = false } = {},
) {
  if (!projectId || !issueId || !runId || !agentId) return false;
  const [run] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
    .innerJoin(issues, and(sql`${issues.id}::text = ${boundRunIssueIdSql()}`, eq(issues.companyId, companyId), eq(issues.id, issueId)))
    .innerJoin(projects, and(eq(projects.id, issues.projectId), eq(projects.id, projectId), eq(projects.companyId, companyId), isNull(projects.archivedAt)))
    .where(and(eq(heartbeatRuns.id, runId), eq(heartbeatRuns.agentId, agentId), eq(heartbeatRuns.companyId, companyId),
      requireOpenIssue ? notInArray(issues.status, ["complete", "cancelled"]) : undefined,
      allowFinishedRun ? undefined : eq(heartbeatRuns.status, "running")))
    .limit(1);
  return Boolean(run);
}

export function createLocalStdioProjectScope(db: Db) {
  let cache: { path: string; scopes: Record<string, Record<string, string>> } | undefined;
  function assignedProject(companyId: string, templateKey: string) {
    const path = resolvePaperclipConfigPath();
    if (cache?.path !== path) cache = { path, scopes: readConfigFile()?.secrets.localStdioProjectScopes ?? {} };
    const templates = cache.scopes[companyId];
    return templates && Object.hasOwn(templates, templateKey) ? templates[templateKey] : null;
  }

  function matches(context: OwnerToolRun, projectId: string) {
    // The gateway sets the approval marker only after validating a saved approval.
    return context.projectId === projectId && runInProject(db, context, {
      requireOpenIssue: true,
      allowFinishedRun: Boolean(context.approvedInvocationId),
    });
  }

  async function permits(context: OwnerToolRun, templateKey: string) {
    const projectId = assignedProject(context.companyId, templateKey);
    return !projectId || await matches(context, projectId);
  }

  async function check(context: OwnerToolRun, templateKey: string) {
    const projectId = assignedProject(context.companyId, templateKey);
    if (!projectId) return null;
    const assertScope = async () => {
      if (!await matches(context, projectId)) {
        throw credentialError(403, "local_stdio_project_scope_required", "This tool requires an active task in its assigned project.");
      }
    };
    await assertScope();
    return assertScope;
  }

  return { check, permits };
}

export function createProjectOnePasswordCredentials(db: Db) {
  return async function resolve(input: {
    companyId: string;
    projectId: string | null;
    issueId: string | null;
    runId: string | null;
    agentId: string | null;
    templateKey: string;
    envKeys: readonly string[];
    selection?: unknown;
    deadlineAt: number;
    signal?: AbortSignal;
  }) {
    const config = getCompanyBinding(input.companyId);
    if (!config?.toolTemplates.includes(input.templateKey)) return null;

    const scopeError = () => credentialError(403, "onepassword_project_scope_required", "This tool requires an active run in a project with an approved 1Password binding.");
    const { companyId, projectId, issueId, runId, agentId } = input;
    if (!projectId || !issueId || !runId || !agentId) throw scopeError();

    async function assertRunScope() {
      if (!await runInProject(db, input)) throw scopeError();
    }
    await assertRunScope();

    const requested = selectionSchema.safeParse(input.selection ?? {});
    if (!requested.success || Object.keys(requested.data).some((key) => !input.envKeys.includes(key))) {
      throw credentialError(422, "onepassword_project_selection_invalid", "Select credentials by vault and name for environment variables approved for this tool.");
    }
    const privateVault = config.projects[projectId];
    const vaults = privateVault ? [config.shared, privateVault] : [config.shared];
    const selections = new Map<string, { vaultId: string; field: (typeof config.shared.fields)[string][number] }>();
    for (const key of new Set(input.envKeys)) {
      const selection = requested.data[key];
      const candidates = vaults.flatMap((vault) => (vault.fields[key] ?? []).map((field) => ({ vault, field })));
      if (!selection && candidates.length === 0) continue;
      const matches = selection ? candidates.filter(({ vault, field }) =>
        vault.name.toLowerCase() === selection.vault.toLowerCase()
        && (!selection.name || field.name.toLowerCase() === selection.name.toLowerCase())) : candidates;
      if (matches.length === 0) throw credentialError(403, "onepassword_project_selection_unavailable", "The selected credential is unavailable to this project.", [key]);
      if (matches.length > 1) {
        const choices = matches.map(({ vault, field }) => ({ vault: vault.name, name: field.name }));
        throw new HttpError(422, `Choose a 1Password vault and, if needed, a credential name for ${key}. Available choices: ${choices.map(({ vault, name }) => `${vault} / ${name}`).join(", ")}.`, {
          code: "onepassword_project_selection_required", envKeys: [key],
          choices,
        });
      }
      selections.set(key, { vaultId: matches[0]!.vault.vaultId, field: matches[0]!.field });
    }
    const keys = [...selections.keys()];
    if (keys.length === 0) throw credentialError(422, "onepassword_project_field_unavailable", "There are no fields in this project's allowed vaults for the approved tool variables.");

    const unavailable = () => credentialError(422, "onepassword_project_grant_unavailable", "The registered 1Password service-account binding is unavailable.", keys);
    const grantRevision = sql<string>`${connectionGrants.updatedAt}::text`;
    const [record] = await db.select({ grant: connectionGrants, connection: toolConnections, revision: grantRevision }).from(connectionGrants)
      .innerJoin(toolConnections, and(eq(toolConnections.id, connectionGrants.connectionId), eq(toolConnections.companyId, companyId),
        eq(toolConnections.status, "active"), eq(toolConnections.enabled, true)))
      .where(and(eq(connectionGrants.id, config.grantId), eq(connectionGrants.companyId, companyId), eq(connectionGrants.status, "active")))
      .limit(1);
    if (!record || !isOnePasswordConnection(record.connection) || !["user", "organization"].includes(record.grant.kind)) throw unavailable();
    const { connection, grant } = record;
    if (grant.kind === "user") {
      if (!grant.subjectUserId) throw unavailable();
      const [owner] = await db.select({ id: companyMemberships.id }).from(companyMemberships)
        .where(and(eq(companyMemberships.companyId, companyId), eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, grant.subjectUserId), eq(companyMemberships.status, "active"), ne(companyMemberships.membershipRole, "viewer")))
        .limit(1);
      if (!owner) throw unavailable();
    }
    const [ref, duplicate] = grant.credentialSecretRefs.filter((entry) => entry.configPath === "credentials.authorization");
    if (!ref || duplicate) throw unavailable();
    const { value } = await resolveConnectionGrantSecret(db, connection, grant, ref, {
      consumerType: "tool_connection", consumerId: connection.id, actorType: "system", actorId: agentId,
      responsibleUserId: grant.subjectUserId, issueId, heartbeatRunId: runId,
    }).catch(() => { throw unavailable(); });

    const env: Record<string, string> = {};
    for (const { vaultId } of vaults) {
      const selectedKeys = keys.filter((key) => selections.get(key)!.vaultId === vaultId);
      if (selectedKeys.length === 0) continue;
      const values = await resolveOnePasswordProjectFields({
        authorization: `Bearer ${value}`, vaultId, fields: selectedKeys.map((key) => selections.get(key)!.field),
        timeoutMs: input.deadlineAt - Date.now(), signal: input.signal,
      });
      if (!Array.isArray(values) || values.length !== selectedKeys.length) {
        throw credentialError(422, "onepassword_project_lookup_invalid", "1Password did not resolve the project's credential fields.", selectedKeys);
      }
      for (const [index, key] of selectedKeys.entries()) {
        const fieldValue: unknown = values[index];
        if (typeof fieldValue !== "string" || !fieldValue || fieldValue.includes("\0") || fieldValue.includes(value)) {
          throw credentialError(422, "onepassword_project_field_unavailable", "A configured 1Password field is missing, ambiguous, or unusable.", [key]);
        }
        env[key] = fieldValue;
      }
    }
    return {
      env,
      async revalidate() {
        await assertRunScope();
        const [active] = await db.select({ id: connectionGrants.id }).from(connectionGrants)
          .innerJoin(toolConnections, and(eq(toolConnections.id, connectionGrants.connectionId), eq(toolConnections.enabled, true), eq(toolConnections.status, "active")))
          .where(and(eq(connectionGrants.id, grant.id), eq(connectionGrants.status, "active"), eq(grantRevision, record.revision)))
          .limit(1);
        if (!active) throw unavailable();
      },
    };
  };
}
