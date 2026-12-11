import { agents, environmentLeases, projects, type Db } from "@paperclipai/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserHostResolver } from "./playwright-browser-host.js";
import type { EnvironmentRuntimeService } from "./environment-runtime.js";

const fixtures = vi.hoisted(() => ({
  workspace: vi.fn(),
  environment: vi.fn(),
  lease: vi.fn(),
  instance: vi.fn(),
  experimental: vi.fn(),
  bound: vi.fn(),
  target: vi.fn(),
  ssh: vi.fn(),
}));

vi.mock("./environments.js", () => ({
  environmentService: () => ({
    getById: fixtures.environment,
    getLeaseById: fixtures.lease,
    listBoundCompanyIds: fixtures.bound,
    ensureLocalEnvironment: async () => ({ id: "local" }),
  }),
}));
vi.mock("./execution-workspaces.js", () => ({
  executionWorkspaceService: () => ({ getStoredById: fixtures.workspace }),
}));
vi.mock("./instance-settings.js", () => ({
  instanceSettingsService: () => ({ get: fixtures.instance, getExperimental: fixtures.experimental }),
}));
vi.mock("./environment-execution-target.js", () => ({
  resolveEnvironmentExecutionTarget: fixtures.target,
}));
vi.mock("./playwright-browser-remote.js", () => ({
  openSshBrowserChannel: fixtures.ssh,
  browserRelayCommand: () => ["node", "/fixture/relay.cjs"],
  remoteBrowserHost: (key: string, connect: () => Promise<unknown>) => ({ key, connect }),
}));

describe("task browser execution host", () => {
  const owner = { companyId: "company", issueId: "task", agentId: "agent", workspaceId: null, runId: null };
  const emptyTask = { projectId: null, executionWorkspaceSettings: null };
  const openDuplexChannel = vi.fn();
  const runtime = { openDuplexChannel } as unknown as EnvironmentRuntimeService;
  let rows: Map<unknown, unknown[]>;
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: async () => rows.get(table) ?? [],
          orderBy: async () => rows.get(table) ?? [],
        }),
      }),
    }),
  } as unknown as Db;
  const resolve = createBrowserHostResolver(db, runtime);

  beforeEach(() => {
    vi.clearAllMocks();
    rows = new Map();
    fixtures.instance.mockResolvedValue({ defaultEnvironmentId: null, general: { executionMode: "local" } });
    fixtures.experimental.mockResolvedValue({ enableManagedSandboxOnly: false });
    fixtures.bound.mockResolvedValue([]);
    fixtures.environment.mockImplementation(async (id: string) => ({ id, driver: id, status: "active", updatedAt: new Date(0) }));
    fixtures.workspace.mockResolvedValue({ id: "workspace", status: "active", config: null });
    fixtures.lease.mockImplementation(async (id: string) => ({
      id, status: "active", companyId: owner.companyId, environmentId: id, providerLeaseId: `provider-${id}`,
    }));
    fixtures.target.mockResolvedValue({ kind: "remote", transport: "ssh", spec: { host: "fixture-host" } });
  });

  it("uses Local when no environment is selected", async () => {
    expect((await resolve(owner, emptyTask))?.key).toBe("local");
  });

  it("resolves an SSH project default with the native execution target", async () => {
    rows.set(projects, [{ policy: { enabled: true, environmentId: "ssh" } }]);
    rows.set(agents, [{ defaultEnvironmentId: "local", adapterType: "paperclip_runner" }]);
    const host = await resolve(owner, { ...emptyTask, projectId: "project" });
    await host?.connect();
    expect(fixtures.target).toHaveBeenCalledWith(expect.objectContaining({
      environment: expect.objectContaining({ driver: "ssh" }), companyId: owner.companyId,
    }));
    expect(fixtures.ssh).toHaveBeenCalledWith({ host: "fixture-host" });
  });

  it("follows explicit choice until the task has a reused workspace binding", async () => {
    rows.set(projects, [{ policy: { enabled: true, environmentId: "ssh" } }]);
    const task = { ...emptyTask, projectId: "project", executionWorkspaceSettings: { environmentId: "local" } };
    expect((await resolve(owner, task))?.key).toBe("local");
    fixtures.workspace.mockResolvedValue({ status: "idle", config: { environmentId: "ssh" } });
    expect((await resolve({ ...owner, workspaceId: "workspace" }, task))?.key).not.toBe("local");
    expect(fixtures.environment).toHaveBeenLastCalledWith("ssh");
  });

  it.each(["sandbox", "plugin"])("opens %s through the admitted lease channel", async (driver) => {
    rows.set(environmentLeases, [{ id: driver, heartbeatRunId: "run", executionWorkspaceId: "workspace", environmentId: driver }]);
    const host = await resolve({ ...owner, workspaceId: "workspace", runId: "run" }, emptyTask);
    await host?.connect();
    expect(openDuplexChannel).toHaveBeenCalledWith({
      command: ["node", "/fixture/relay.cjs"],
      environment: expect.objectContaining({ driver }),
      lease: expect.objectContaining({ id: driver, environmentId: driver }),
    });
  });

  it("refuses a missing remote lease, a closed workspace, and another company's managed host", async () => {
    expect(await resolve(owner, { ...emptyTask, executionWorkspaceSettings: { environmentId: "plugin" } })).toBeNull();
    fixtures.workspace.mockResolvedValue({ status: "closed", config: { environmentId: "local" } });
    expect(await resolve({ ...owner, workspaceId: "workspace" }, emptyTask)).toBeNull();
    fixtures.bound.mockResolvedValue(["other-company"]);
    expect(await resolve(owner, emptyTask)).toBeNull();
  });
});
