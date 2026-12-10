import { isDeepStrictEqual } from "node:util";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { agents, companyMemberships, companySkillPolicies, heartbeatRuns, issueAgentRolePins, issues, principalPermissionGrants, type Db } from "@paperclipai/db";
import {
  AGENT_ROLES, PERMISSION_KEYS, isAgentRole, isUuidLike, skillPolicyDocumentSchema,
  lowTrustReviewPresetPolicySchema, trustAuthorizationPolicySchema, trustPresetSchema,
  type AgentRoleBaseline, type AgentRoleConflict, type AgentRoleGrant, type AgentRoleSummary,
} from "@paperclipai/shared";
import { agentRoleCanDelegate, normalizeAgentPermissions } from "../lib/agent-permissions.js";
import { resolveCoreTrustPreset } from "./trust-preset-resolver.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type ReadDb = Db | Tx;
type RoleMember = {
  id: string;
  name: string;
  role: string;
  reportsTo: string | null;
  status: string;
  lifecycleHolds: string[];
  permissions: Record<string, unknown>;
  membershipStatus: string | null;
  grants: Array<{ permissionKey: string; scope: Record<string, unknown> | null }>;
  skillPolicy: { schemaVersion: number; defaultEffect: string; rules: unknown } | null;
};

const supportedGrants = new Set<string>(PERMISSION_KEYS);
const topPolicyKeys = new Set(["trustPreset", "reviewPreset", "authorizationPolicy"]);
const knownPermissions = new Set(["canCreateAgents", "canCreateSkills", "canAssignTasks", ...topPolicyKeys]);
const knownPolicyKeys = new Set([
  "trustPreset", "reviewPreset", "trustBoundary", "agentVisibility", "assignmentPolicy", "protectedAgent", "managedBy",
]);
const grantCategories: Partial<Record<string, AgentRoleConflict>> = {
  "tasks:assign": "delegation", "tasks:assign_scope": "delegation", "tasks:manage_active_checkouts": "delegation",
  "agents:create": "hiring", "skills:create": "skills", "skills:suggest-changes": "skills",
};

function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
}

function normalizeGrant(grant: RoleMember["grants"][number], agentId: string): AgentRoleGrant | null {
  if (!supportedGrants.has(grant.permissionKey)) return null;
  const permissionKey = grant.permissionKey as AgentRoleGrant["permissionKey"];
  const scope = object(grant.scope);
  if (grant.scope !== null && !scope) return null;
  // Only the known self-subtree field is relative. An identical UUID under a
  // project, user, resource or arbitrary metadata key is an absolute reference.
  if (permissionKey === "tasks:assign_scope" && scope?.subtreeRootAgentId === agentId) {
    const { subtreeRootAgentId: _self, ...remaining } = scope;
    return { permissionKey, scope: remaining, selfSubtree: true };
  }
  return { permissionKey, scope: scope && Object.keys(scope).length ? scope : null };
}

export function materializeRoleGrantScope(grant: AgentRoleGrant, agentId: string) {
  return grant.selfSubtree ? { ...grant.scope, subtreeRootAgentId: agentId } : grant.scope;
}

async function loadRoster(db: ReadDb, companyId: string, role?: string, assigneeId?: string): Promise<RoleMember[]> {
  const selectedRole = assigneeId
    ? sql<string>`(select a.role from ${agents} a where a.id = ${assigneeId} and a.company_id = ${companyId})`
    : role;
  // One statement gives the comparison a coherent MVCC view of the roster,
  // grants, membership and skill policy even while those rows are being edited.
  return db.select({
    id: agents.id, name: agents.name, role: agents.role, reportsTo: agents.reportsTo, status: agents.status,
    lifecycleHolds: agents.lifecycleHolds, permissions: agents.permissions,
    membershipStatus: companyMemberships.status,
    grants: sql<RoleMember["grants"]>`coalesce((
      select jsonb_agg(jsonb_build_object('permissionKey', g.permission_key, 'scope', g.scope) order by g.permission_key)
      from ${principalPermissionGrants} g
      where g.company_id = ${agents.companyId} and g.principal_type = 'agent' and g.principal_id = ${agents.id}::text
    ), '[]'::jsonb)`,
    skillPolicy: { schemaVersion: companySkillPolicies.schemaVersion, defaultEffect: companySkillPolicies.defaultEffect, rules: companySkillPolicies.rules },
  }).from(agents)
    .leftJoin(companyMemberships, and(eq(companyMemberships.companyId, agents.companyId),
      eq(companyMemberships.principalType, "agent"), eq(companyMemberships.principalId, sql`${agents.id}::text`)))
    .leftJoin(companySkillPolicies, eq(companySkillPolicies.companyId, agents.companyId))
    .where(and(eq(agents.companyId, companyId), ne(agents.status, "terminated"),
      selectedRole ? eq(agents.role, selectedRole) : undefined))
    .orderBy(agents.name, agents.id);
}

function isRoleMember(row: RoleMember) {
  return row.status !== "pending_approval" && !row.lifecycleHolds.includes("setup");
}

function profile(companyId: string, member: RoleMember) {
  const permissions = normalizeAgentPermissions(member.permissions);
  const invalidFlags = ["canCreateAgents", "canCreateSkills", "canAssignTasks"].some(key =>
    member.permissions[key] !== undefined && typeof member.permissions[key] !== "boolean");
  const policy = Object.fromEntries(Object.entries(permissions).filter(([key]) => topPolicyKeys.has(key)));
  const authorizationPolicy = object(policy.authorizationPolicy);
  if (authorizationPolicy && !Object.keys(authorizationPolicy).length) delete policy.authorizationPolicy;
  if (policy.trustPreset === "standard" && policy.reviewPreset === undefined && policy.authorizationPolicy === undefined) {
    delete policy.trustPreset;
  }
  const trust = resolveCoreTrustPreset({ companyId, agent: { companyId, permissions: policy } });
  const parsedPolicy = trustAuthorizationPolicySchema.safeParse(authorizationPolicy ?? {});
  const validPolicy = (trust.kind !== "denied" || trust.reason === "missing_low_trust_boundary_scope") && parsedPolicy.success &&
    (policy.authorizationPolicy === undefined || authorizationPolicy !== undefined) &&
    (policy.trustPreset === undefined || trustPresetSchema.safeParse(policy.trustPreset).success) &&
    (policy.reviewPreset === undefined || lowTrustReviewPresetPolicySchema.safeParse(policy.reviewPreset).success) &&
    !Object.keys(authorizationPolicy ?? {}).some(key => !knownPolicyKeys.has(key));

  const grants = member.grants.map(grant => normalizeGrant(grant, member.id));
  const hasGrant = (key: string) => grants.some(grant => grant?.permissionKey === key);
  const baseline: AgentRoleBaseline = {
    canDelegate: agentRoleCanDelegate(member.role),
    canCreateAgents: permissions.canCreateAgents,
    canCreateSkills: permissions.canCreateSkills,
    trustPreset: trust.kind === "low_trust_review" || (trust.kind === "denied" && trust.reason === "missing_low_trust_boundary_scope")
      ? "low_trust_review" : "standard",
    policy,
    grants: grants.filter((grant): grant is AgentRoleGrant => grant !== null),
  };
  const skillPolicy = member.skillPolicy && skillPolicyDocumentSchema.safeParse(member.skillPolicy);
  // Individual rules stay live. A role with agent-specific differences has no
  // baseline to inherit, even when its coarse create/import flags agree.
  const individualSkillRules = skillPolicy && skillPolicy.success
    ? skillPolicy.data.rules.filter(rule => rule.subject.type === "agents" && rule.subject.agentIds.includes(member.id))
    : [];
  const categories = {
    delegation: [baseline.canDelegate, baseline.grants.filter(g => grantCategories[g.permissionKey] === "delegation")],
    hiring: [baseline.canCreateAgents, hasGrant("agents:create"), baseline.grants.filter(g => grantCategories[g.permissionKey] === "hiring")],
    skills: [baseline.canCreateSkills, baseline.grants.filter(g => grantCategories[g.permissionKey] === "skills"), individualSkillRules],
    trust: policy,
    grants: [grants.length ? member.membershipStatus : null, baseline.grants.filter(g => !grantCategories[g.permissionKey])],
  };
  const proved = !invalidFlags && validPolicy && grants.every(Boolean) &&
    !Object.keys(permissions).some(key => !knownPermissions.has(key)) && (!skillPolicy || skillPolicy.success);
  return { baseline, categories, proved, individualSkillRules };
}

function compareRole(companyId: string, members: RoleMember[]) {
  if (!members.length) return { baseline: null, conflicts: [] as AgentRoleConflict[], individuallyScoped: false };
  const profiles = members.map(member => profile(companyId, member));
  const [first, ...peers] = profiles;
  const conflicts: AgentRoleConflict[] = (Object.keys(first.categories) as Array<keyof typeof first.categories>)
    .filter(category => peers.some(peer => !isDeepStrictEqual(first.categories[category], peer.categories[category])));
  if (profiles.some(entry => !entry.proved)) conflicts.push("unverified");
  return { baseline: conflicts.length ? null : first.baseline, conflicts,
    individuallyScoped: first.individualSkillRules.length > 0 };
}

export async function listAgentRoles(db: Db, companyId: string): Promise<AgentRoleSummary[]> {
  const roster = await loadRoster(db, companyId);
  const byId = new Map(roster.map(agent => [agent.id, agent]));
  return AGENT_ROLES.map(role => {
    const members = roster.filter(agent => agent.role === role && isRoleMember(agent));
    const { baseline, conflicts } = compareRole(companyId, members);
    return { role, baseline, conflicts, members: members.map(agent => {
      const expected = role === "worker" ? "manager" : role === "manager" ? "ceo" : null;
      const parent = agent.reportsTo ? byId.get(agent.reportsTo) : null;
      const current = parent ? { id: parent.id, name: parent.name, role: parent.role } : null;
      return { id: agent.id, name: agent.name, reportingMismatch: expected && (current?.role !== expected || !parent || !isRoleMember(parent))
        ? { expected, current } : null };
    }) };
  });
}

export async function matchedAgentRole(db: ReadDb, companyId: string, role: string, excludeAgentId?: string) {
  if (!isAgentRole(role)) return null;
  const members = (await loadRoster(db, companyId, role)).filter(agent => agent.id !== excludeAgentId && isRoleMember(agent));
  const match = compareRole(companyId, members);
  if (excludeAgentId && match.individuallyScoped) return null;
  return match.baseline;
}

export type IssueRolePin = AgentRoleBaseline & { version: 1; role: string };

async function captureAssignment(db: ReadDb, companyId: string, agentId: string): Promise<IssueRolePin | null> {
  const members = (await loadRoster(db, companyId, undefined, agentId)).filter(isRoleMember);
  const agent = members.find(member => member.id === agentId);
  if (!agent || !isAgentRole(agent.role)) return null;
  const { baseline } = compareRole(companyId, members);
  return baseline && { ...baseline, version: 1, role: agent.role };
}

type AssignmentIssue = Pick<typeof issues.$inferSelect, "id" | "companyId" | "assigneeAgentId" | "assigneeUserId">;

export async function initializeIssueRolePin(tx: Tx, issue: AssignmentIssue) {
  if (issue.assigneeUserId) return;
  const snapshot = issue.assigneeAgentId ? await captureAssignment(tx, issue.companyId, issue.assigneeAgentId) : null;
  if (issue.assigneeAgentId && !snapshot) return;
  await tx.insert(issueAgentRolePins).values({
    issueId: issue.id, companyId: issue.companyId, agentId: issue.assigneeAgentId, snapshot: snapshot ? { ...snapshot } : null,
  });
}

/** Call under the assigning issue write's row lock. Missing rows are historical or already decided. */
export async function settleIssueRolePin(tx: Tx, issue: AssignmentIssue) {
  if (!issue.assigneeAgentId && !issue.assigneeUserId) return;
  const pending = and(eq(issueAgentRolePins.issueId, issue.id), eq(issueAgentRolePins.companyId, issue.companyId),
    isNull(issueAgentRolePins.agentId));
  const [removed] = await tx.delete(issueAgentRolePins).where(pending).returning({ id: issueAgentRolePins.issueId });
  if (removed && issue.assigneeAgentId) await initializeIssueRolePin(tx, issue);
}

// These values were valid when version 1 pins were written. Runtime review
// and skill checks keep the pinned role subject across the roster upgrade.
const historicalPinRoles = new Set([
  "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general",
]);

function parsePin(value: Record<string, unknown> | null | undefined): IssueRolePin | null {
  if (value?.version !== 1 || typeof value.role !== "string" || (!isAgentRole(value.role) && !historicalPinRoles.has(value.role)) ||
      typeof value.canDelegate !== "boolean" || typeof value.canCreateSkills !== "boolean" ||
      typeof value.canCreateAgents !== "boolean" || !object(value.policy) || !Array.isArray(value.grants)) return null;
  const trustPreset = trustPresetSchema.safeParse(value.trustPreset);
  if (!trustPreset.success || value.grants.some(grant => !object(grant) || !supportedGrants.has(grant.permissionKey) ||
    (grant.scope !== null && !object(grant.scope)) ||
    (grant.selfSubtree !== undefined && (grant.selfSubtree !== true || grant.permissionKey !== "tasks:assign_scope")))) return null;
  return {
    version: 1, role: value.role, canDelegate: value.canDelegate, canCreateAgents: value.canCreateAgents,
    canCreateSkills: value.canCreateSkills, trustPreset: trustPreset.data, policy: value.policy as Record<string, unknown>,
    grants: value.grants,
  };
}

type RunActor = {
  source?: string;
  type: string;
  companyId?: string | null;
  agentId?: string | null;
  runId?: string | null;
  keyScope?: { kind: string } | null;
};

export async function loadActorRolePin(db: ReadDb, actor: RunActor): Promise<IssueRolePin | null> {
  if (actor.type !== "agent" || actor.source !== "agent_jwt" ||
      (actor.keyScope && actor.keyScope.kind !== "standard") ||
      !actor.companyId || !actor.agentId || !actor.runId ||
      !isUuidLike(actor.companyId) || !isUuidLike(actor.agentId) || !isUuidLike(actor.runId)) return null;
  const boundIssueId = sql<string>`coalesce(${heartbeatRuns.nativeIssueId}, ${heartbeatRuns.issueId})`;
  const [row] = await db.select({ snapshot: issueAgentRolePins.snapshot }).from(heartbeatRuns)
    .innerJoin(issueAgentRolePins, and(eq(issueAgentRolePins.issueId, boundIssueId),
      eq(issueAgentRolePins.companyId, heartbeatRuns.companyId), eq(issueAgentRolePins.agentId, heartbeatRuns.agentId)))
    .innerJoin(issues, and(eq(issues.id, boundIssueId), eq(issues.companyId, heartbeatRuns.companyId),
      eq(issues.assigneeAgentId, heartbeatRuns.agentId)))
    .where(and(eq(heartbeatRuns.id, actor.runId), eq(heartbeatRuns.companyId, actor.companyId),
      eq(heartbeatRuns.agentId, actor.agentId), eq(heartbeatRuns.scopeKind, "issue")));
  return parsePin(row?.snapshot);
}
