import { agentAppearanceSchema, isAgentRole, randomAgentAppearance } from "@paperclipai/shared";
import { normalizePaperclipRunnerAdapterConfig } from "@paperclipai/adapter-utils/server-utils";
import { agents, toolConnectionInstalls, principalPermissionGrants, type Db } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import { unprocessable } from "../errors.js";
import { agentRecordQueries, isPlainRecord, configPatchFromApprovalPayload, normalizeRuntimeConfigForNewAgent,
  deduplicateAgentName, type CreateAgentData, type CreateAgentOptions, type AgentConfigurationPatch, type AgentHireRecord } from "../lib/agent-records.js";
import { agentRoleCanDelegate, normalizeAgentPermissions, permissionsImplyLowTrust, standardAgentGrantKeys,
  newStandardAgentGrantScope } from "../lib/agent-permissions.js";
import { readBuiltInAgentMarker } from "../lib/built-in-agent-metadata.js";
import { secretService, assertClaudeOAuthBindingInvariant } from "./secrets.js";
import { agentCredentialService } from "./agent-credentials.js";
import { agentIdentityService } from "./agent-identity.js";
import { initializePrimaryAgent } from "./primary-agent.js";
import { resolveNewAgentRunnerForCompany } from "./agent-runner-selection.js";
import { matchedAgentRole, materializeRoleGrantScope } from "./agent-roles.js";
import { accessService } from "./access.js";

async function initializeCompanyAccess(tx: Db, agent: AgentHireRecord, useRoleDefaults: boolean, explicitAccess?: CreateAgentOptions["companyAccess"]) {
  const { companyId, id: agentId, role } = agent;
  const access = accessService(tx);
  const managed = Boolean(readBuiltInAgentMarker(agent.metadata));
  const original = normalizeAgentPermissions(agent.permissions);
  const standardGrants = !permissionsImplyLowTrust(original) && !managed ? standardAgentGrantKeys(role) : [];
  const baseline = !managed && useRoleDefaults
    ? await matchedAgentRole(tx, companyId, role, agentId) : null;
  const allowedKeys = new Set<string>(standardGrants);
  if (explicitAccess && agentRoleCanDelegate(role)) allowedKeys.add("tasks:assign");
  const hasCompatibleGrants = baseline?.grants.every(grant => {
    if (!allowedKeys.has(grant.permissionKey)) return false;
    if (grant.permissionKey === "tasks:assign_scope") {
      return grant.selfSubtree === true && Object.keys(grant.scope ?? {}).length === 0;
    }
    if (grant.permissionKey === "inbox:manage") {
      return grant.scope?.responsibleUserOnly === true && Object.keys(grant.scope).length === 1;
    }
    return true;
  });

  if (explicitAccess) await access.ensureMembership(companyId, "agent", agentId, "member", "active");
  // Inheritance may narrow a hire's normal defaults. Foreign or additional
  // authority still requires the existing grant and protected-hire workflows.
  if (baseline && hasCompatibleGrants && (!baseline.canCreateAgents || original.canCreateAgents)) {
    const permissions = { ...baseline.policy,
      canCreateAgents: baseline.canCreateAgents, canCreateSkills: baseline.canCreateSkills };
    await tx.update(agents).set({ permissions }).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
    if (baseline.grants.length) {
      await tx.insert(principalPermissionGrants).values(baseline.grants.map(grant => ({
        companyId, principalType: "agent" as const, principalId: agentId, permissionKey: grant.permissionKey,
        scope: materializeRoleGrantScope(grant, agentId),
        grantedByUserId: grant.permissionKey === "tasks:assign" ? explicitAccess?.grantedByUserId : null,
      }))).onConflictDoNothing();
    }
    return;
  }

  if (standardGrants.length) {
    await tx.insert(principalPermissionGrants).values(standardGrants.map(permissionKey => ({
      companyId, principalType: "agent" as const, principalId: agentId, permissionKey,
      scope: newStandardAgentGrantScope(permissionKey, agentId),
    }))).onConflictDoNothing();
  }
  if (explicitAccess && agentRoleCanDelegate(role)) {
    await access.setPrincipalPermission(companyId, "agent", agentId, "tasks:assign", true, explicitAccess.grantedByUserId);
  }
}

export async function prepareAgentHire(db: Db, companyId: string, input: CreateAgentData, options?: CreateAgentOptions): Promise<CreateAgentData> {
  const { runner, ...data } = input;
  const role = data.role ?? "worker";
  if (!isAgentRole(role)) throw unprocessable("Choose a canonical agent role.");
  const selection = options?.runnerResolved
    ? { adapterType: data.adapterType ?? "process", adapterConfig: isPlainRecord(data.adapterConfig) ? data.adapterConfig : {} }
    : await resolveNewAgentRunnerForCompany(db, companyId, {
        ...data, adapterConfig: isPlainRecord(data.adapterConfig) ? data.adapterConfig : {}, runner,
      });
  data.adapterType = selection.adapterType;
  data.adapterConfig = selection.adapterConfig;
  const { ensureManager, assertBuiltInAgentMetadataMutationAllowed } = agentRecordQueries(db);
  if (data.appearance?.customAvatarAssetId) throw unprocessable("Create the agent before uploading its avatar");
  assertBuiltInAgentMetadataMutationAllowed(null, data.metadata, options);
  if (data.reportsTo) {
    await ensureManager(companyId, data.reportsTo);
  }

  const existingAgents = await db
    .select({ id: agents.id, name: agents.name, status: agents.status })
    .from(agents)
    .where(eq(agents.companyId, companyId));
  const uniqueName = deduplicateAgentName(data.name, existingAgents.filter(agent => agent.id !== options?.setupAgentId));

  const normalizedPermissions = normalizeAgentPermissions(data.permissions, { context: "create" });
  const runtimeConfig = normalizeRuntimeConfigForNewAgent(data.runtimeConfig);
  const adapterType = data.adapterType ?? "process";
  const rawAdapterConfig = isPlainRecord(data.adapterConfig)
    ? await secretService(db).normalizeAdapterConfigForPersistence(companyId, data.adapterConfig, { adapterType })
    : {};
  const adapterConfig = normalizePaperclipRunnerAdapterConfig(adapterType, rawAdapterConfig);
  await agentCredentialService(db).enforceClaudeOAuthBindingClaim(db, {
    companyId, consume: true, environmentId: data.defaultEnvironmentId ?? null,
    childAdapterConfig: adapterConfig, claudeLogin: options?.claudeLogin,
    decision: assertClaudeOAuthBindingInvariant({ adapterType, nextConfig: adapterConfig }),
  });
  return { ...data, name: uniqueName,
    appearance: data.appearance == null ? randomAgentAppearance() : agentAppearanceSchema.parse(data.appearance),
    role, adapterType, adapterConfig, permissions: normalizedPermissions, runtimeConfig };
}

export async function initializeAgentHire(txDb: Db, created: AgentHireRecord, options?: CreateAgentOptions, useRoleDefaults = false) {
  const tx = txDb;
  const companyId = created.companyId;
  await agentIdentityService(txDb).ensureAgentIdentity(companyId, created.id);
  // New standard agents receive the standard direct grants at activation.
  // Low-trust and bundled agents keep their explicit, narrower grants.
  if (!options?.setupOnly && created.status !== "pending_approval") {
    await initializeCompanyAccess(tx, created, useRoleDefaults, options?.companyAccess);
  }
  if (options?.aiConnectionInstall) {
    const install = options.aiConnectionInstall;
    const connectionIds = [...new Set([install.connectionId, ...(install.memberConnectionIds ?? [])])];
    await tx.insert(toolConnectionInstalls).values(connectionIds.map(connectionId => ({
      companyId, connectionId,
      targetType: "agent" as const, targetId: created.id,
      createdByUserId: install.createdByUserId,
    }))).onConflictDoNothing();
  }
  await agentCredentialService(txDb).syncAgentSecretBindings(created, txDb);
  if (!options?.setupOnly && options?.createdByUserId && !readBuiltInAgentMarker(created.metadata)) {
    await initializePrimaryAgent(txDb, companyId, options.createdByUserId, created.id);
  }
}

export async function prepareAgentHireApproval(txDb: Db, existing: AgentHireRecord, approvedPayload?: Record<string, unknown> | null): Promise<AgentConfigurationPatch> {
  const approvedPatch = approvedPayload ? configPatchFromApprovalPayload(approvedPayload) : {};
  const patch = { ...approvedPatch } as AgentConfigurationPatch;
  const hasApprovedAdapterConfig = Object.prototype.hasOwnProperty.call(patch, "adapterConfig") && isPlainRecord(patch.adapterConfig);
  if (
    Object.prototype.hasOwnProperty.call(patch, "adapterConfig") &&
    isPlainRecord(patch.adapterConfig)
  ) {
    const normalizedAdapterConfig = await secretService(txDb).normalizeAdapterConfigForPersistence(
      existing.companyId, patch.adapterConfig, { adapterType: (patch.adapterType ?? existing.adapterType) as string },
    );
    patch.adapterConfig = normalizePaperclipRunnerAdapterConfig(
      (patch.adapterType ?? existing.adapterType) as string,
      normalizedAdapterConfig,
    );
  } else if (
    Object.prototype.hasOwnProperty.call(patch, "adapterType")
    && isPlainRecord(existing.adapterConfig)
  ) {
    patch.adapterConfig = normalizePaperclipRunnerAdapterConfig(
      patch.adapterType as string,
      existing.adapterConfig,
    );
  }
  if (patch.permissions !== undefined) {
    // The pending-approval activation replays the original hire
    // request, so the new-agent creation default applies.
    patch.permissions = normalizeAgentPermissions(patch.permissions, { context: "create" });
  }
  if (hasApprovedAdapterConfig) {
    await agentCredentialService(txDb).enforceClaudeOAuthBindingClaim(txDb, {
      companyId: existing.companyId, consume: false, environmentId: null,
      childAdapterConfig: patch.adapterConfig,
      decision: assertClaudeOAuthBindingInvariant({ adapterType: patch.adapterType ?? existing.adapterType,
        nextConfig: patch.adapterConfig, priorConfig: existing.adapterConfig }),
    });
  }
  return patch;
}

export async function completeAgentHireApproval(txDb: Db, updated: AgentHireRecord, existing: AgentHireRecord, useRoleDefaults = false) {
  await agentCredentialService(txDb).syncAgentSecretBindings(updated, txDb, existing.adapterConfig);
  await initializeCompanyAccess(txDb, updated, useRoleDefaults);
}
