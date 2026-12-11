import { createHash } from "node:crypto";
import { agents, environmentLeases, issues, projects, type Db } from "@paperclipai/db";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { HttpError } from "../errors.js";
import { isExecutionForcedToKubernetes } from "./execution-allowlist.js";
import { resolveEnvironmentExecutionTarget } from "./environment-execution-target.js";
import type { EnvironmentRuntimeService } from "./environment-runtime.js";
import { environmentService } from "./environments.js";
import { parseIssueExecutionWorkspaceSettings, resolveExecutionWorkspaceEnvironmentId } from "./execution-workspace-policy.js";
import { executionWorkspaceService } from "./execution-workspaces.js";
import { instanceSettingsService } from "./instance-settings.js";
import { browserRelayCommand, openSshBrowserChannel, remoteBrowserHost } from "./playwright-browser-remote.js";
import { localBrowserHost, type BrowserHost } from "./playwright-browser-runtime.js";
import type { PlaywrightBrowserOwner } from "./playwright-browser.js";

export type BrowserTask = Pick<typeof issues.$inferSelect,
  "projectId" | "executionWorkspaceSettings"
>;

export function createBrowserHostResolver(db: Db, runtime: EnvironmentRuntimeService) {
  const workspaces = executionWorkspaceService(db);
  const environments = environmentService(db);
  const instance = instanceSettingsService(db);

  return async (owner: PlaywrightBrowserOwner, task: BrowserTask): Promise<BrowserHost | null> => {
    const leaseScope = [
      ...(owner.runId ? [eq(environmentLeases.heartbeatRunId, owner.runId)] : []),
      ...(owner.workspaceId ? [eq(environmentLeases.executionWorkspaceId, owner.workspaceId)] : []),
    ];
    const workspace = owner.workspaceId ? await workspaces.getStoredById(owner.companyId, owner.workspaceId) : null;
    if (owner.workspaceId && (!workspace || !["active", "idle"].includes(workspace.status) || workspace.closedAt)) return null;
    const leases = leaseScope.length ? await db.select().from(environmentLeases).where(and(
      eq(environmentLeases.companyId, owner.companyId), eq(environmentLeases.status, "active"),
      isNull(environmentLeases.releasedAt), or(...leaseScope),
    )).orderBy(desc(environmentLeases.acquiredAt)) : [];
    const activeLeases = leases.filter((lease) => !lease.expiresAt || lease.expiresAt.getTime() > Date.now());
    const leaseRow = activeLeases.find((value) => owner.runId && value.heartbeatRunId === owner.runId)
      ?? activeLeases.find((value) => value.executionWorkspaceId === owner.workspaceId);
    const lease = leaseRow ? await environments.getLeaseById(leaseRow.id) : null;
    if (lease && (lease.status !== "active" || lease.releasedAt)) return null;
    const [agent] = owner.agentId ? await db.select({
      adapterType: agents.adapterType, defaultEnvironmentId: agents.defaultEnvironmentId,
    }).from(agents).where(and(eq(agents.id, owner.agentId), eq(agents.companyId, owner.companyId))).limit(1) : [];
    const issueSettings = parseIssueExecutionWorkspaceSettings(task.executionWorkspaceSettings, { includeEnvironmentId: true });
    const [project] = task.projectId ? await db.select({ policy: projects.executionWorkspacePolicy })
      .from(projects).where(and(eq(projects.id, task.projectId), eq(projects.companyId, owner.companyId))).limit(1) : [];
    const projectSelection = project?.policy as { enabled?: boolean; allowIssueOverride?: boolean; environmentId?: string } | null;
    let environmentId = lease?.environmentId ?? workspace?.config?.environmentId;
    if (!environmentId) {
      const [local, settings, experimental] = await Promise.all([
        environments.ensureLocalEnvironment(owner.companyId), instance.get(), instance.getExperimental(),
      ]);
      const managedSandboxOnly = experimental.enableManagedSandboxOnly === true;
      if (isExecutionForcedToKubernetes({ executionMode: settings.general.executionMode, managedSandboxOnly })) {
        environmentId = (await environments.findKubernetesEnvironment(owner.companyId))?.id;
        if (!environmentId) return null;
      } else {
        const explicit = projectSelection?.enabled && projectSelection.allowIssueOverride === false ? null : issueSettings?.environmentId;
        environmentId = resolveExecutionWorkspaceEnvironmentId({
          lowTrustIssueEnvironmentId: explicit ?? (projectSelection?.enabled ? projectSelection.environmentId : null),
          agentDefaultEnvironmentId: agent?.defaultEnvironmentId ?? null,
          instanceDefaultEnvironmentId: settings.defaultEnvironmentId ?? null,
          localDefaultEnvironmentId: local.id,
          managedSandboxOnly,
          managedSandboxEnvironmentId: managedSandboxOnly
            ? (await environments.findManagedSandboxEnvironment(owner.companyId))?.id : null,
        }).environmentId;
      }
    }
    const environment = await environments.getById(environmentId);
    if (!environment || environment.status !== "active") return null;
    const owners = await environments.listBoundCompanyIds(environment.id);
    if (owners.length && !owners.includes(owner.companyId)) return null;
    const allowHosts = issueSettings?.networkEgress?.allowFqdns;
    if (issueSettings?.networkEgress?.allowCidrs?.length) return null;
    if (environment.driver === "local") {
      // The shared local launcher cannot expand a task-specific egress grant.
      if (allowHosts?.length) return null;
      const host = localBrowserHost();
      return { ...host, key: environment.id };
    }

    const fingerprint = createHash("sha256").update(JSON.stringify([
      environment.id, environment.updatedAt, environment.driver === "ssh" ? null : lease?.providerLeaseId,
      issueSettings?.networkEgress ?? null,
    ])).digest("hex");

    if (environment.driver === "ssh") {
      return remoteBrowserHost(fingerprint, async () => {
        const target = await resolveEnvironmentExecutionTarget({
          db, companyId: owner.companyId, adapterType: agent?.adapterType ?? "paperclip_runner", environment,
          leaseId: lease?.id, leaseMetadata: lease?.metadata ?? null, lease, environmentRuntime: runtime,
        });
        if (target?.kind !== "remote" || target.transport !== "ssh") throw new HttpError(503, "The selected SSH host is unavailable");
        return openSshBrowserChannel(target.spec);
      }, allowHosts);
    }
    if ((environment.driver === "sandbox" || environment.driver === "plugin") && lease?.environmentId === environment.id && lease.id) {
      return remoteBrowserHost(fingerprint, () => runtime.openDuplexChannel({
        environment, lease, command: browserRelayCommand(),
      }), allowHosts);
    }
    return null;
  };
}
