import type { AgentRole, PermissionKey } from "../constants.js";
import type { TrustPreset } from "../trust-policy.js";

export type AgentRoleConflict = "delegation" | "hiring" | "skills" | "trust" | "grants" | "unverified";

export interface AgentRoleGrant {
  permissionKey: PermissionKey;
  scope: Record<string, unknown> | null;
  selfSubtree?: true;
}

export interface AgentRoleBaseline {
  canDelegate: boolean;
  canCreateAgents: boolean;
  canCreateSkills: boolean;
  trustPreset: TrustPreset;
  policy: Record<string, unknown>;
  grants: AgentRoleGrant[];
}

export interface AgentRoleMember {
  id: string;
  name: string;
  reportingMismatch: {
    expected: "manager" | "ceo";
    current: { id: string; name: string; role: string } | null;
  } | null;
}

export interface AgentRoleSummary {
  role: AgentRole;
  members: AgentRoleMember[];
  conflicts: AgentRoleConflict[];
  baseline: AgentRoleBaseline | null;
}
