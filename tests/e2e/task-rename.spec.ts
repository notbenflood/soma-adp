import path from "node:path";
import { expect, test } from "@playwright/test";
import { preview, type PreviewServer } from "../../ui/node_modules/vite/dist/node/index.js";

// Real built application, DOM, routing, menus, CSS, dialogs and HTTP client.
// The API is a deterministic in-memory fixture; no live task is changed.
// Build first: pnpm --filter @soma-adp/ui build
// Run: playwright test --config tests/e2e/playwright-task-rename.config.ts
// Set SOMA_ADP_PLAYWRIGHT_EXECUTABLE only to select an existing browser binary.
let server: PreviewServer;
let origin: string;
const company = { id: "fixture-company", name: "Rename acceptance", issuePrefix: "RNAME", status: "active", budgetMonthlyCents: 0, spentMonthlyCents: 0, requireBoardApprovalForNewAgents: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
function task(title = "Task rename acceptance") {
  return { id: "fixture-task", companyId: company.id, identifier: "RNAME-1", issueNumber: 1, title,
    description: "Fixture for task-page rename browser acceptance.", status: "up_next", priority: "medium",
    workMode: "standard", parentId: null, conversationAgentId: null, projectId: null, goalId: null,
    assigneeAgentId: null, assigneeUserId: "fixture-user", createdByAgentId: null, createdByUserId: "fixture-user",
    checkoutRunId: null, executionRunId: null, executionWorkspaceId: null, executionWorkspacePreference: null,
    executionWorkspaceSettings: null, assigneeAdapterOverrides: null, requestDepth: 0, billingCode: null,
    startedAt: null, completedAt: null, cancelledAt: null, hiddenAt: null, labels: [], labelIds: [],
    blockedBy: [], blocks: [], ancestors: [], children: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
}

test.beforeAll(async () => {
  server = await preview({ root: path.resolve(import.meta.dirname, "../../ui"), configFile: false, preview: { host: "127.0.0.1", port: 0 } });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture server address");
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>((resolve, reject) => server?.httpServer.close((error) => error ? reject(error) : resolve())); });

for (const viewport of [{ name: "desktop", width: 1440, height: 1000 }, { name: "mobile", width: 390, height: 844 }]) {
  test(`${viewport.name}: task-page rename saves, cancels, reloads and recovers from errors`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    let saved = task();
    let failNextSave = false;
    let saves = 0;
    let reviewAttention: unknown = null;
    let blockerAttention: unknown = null;
    let interactions: Array<Record<string, unknown>> = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.routeWebSocket("**/api/**", () => {});
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const pathname = url.pathname;
      let body: unknown = [];
      if (pathname === "/api/health") body = { status: "ok", deploymentMode: "local_trusted", deploymentExposure: "private", authReady: true, bootstrapStatus: "ready" };
      else if (pathname === "/api/auth/get-session") body = { user: { id: "fixture-user", name: "Test user", email: "fixture@example.test" }, session: { id: "fixture-session", userId: "fixture-user" } };
      else if (pathname === "/api/companies") body = [company];
      else if (pathname === `/api/companies/${company.id}`) body = company;
      else if (pathname.endsWith("/dashboard")) body = { companyId: company.id, agents: { active: 0, running: 0, paused: 0, error: 0 }, tasks: { open: 1, inProgress: 0, blocked: 0, done: 0 }, costs: { monthSpendCents: 0, monthBudgetCents: 0, monthUtilizationPercent: 0 }, pendingApprovals: 0, budgets: { activeIncidents: 0, pendingApprovals: 0, pausedAgents: 0, pausedProjects: 0 }, runActivity: [] };
      else if (pathname.endsWith("/primary-agent/me")) body = { agentId: null };
      else if (pathname.endsWith("/access/current") || pathname === "/api/cli-auth/me") body = { companyIds: [company.id], isInstanceAdmin: true, source: "session", userId: "fixture-user" };
      else if (pathname.includes("/instance/settings/experimental")) body = { enableTaskChatRedesign: true, enableStreamlinedTaskDetail: true };
      else if (pathname.includes("/instance/settings/general")) body = { feedbackDataSharingPreference: "declined" };
      else if (/\/issues\/(RNAME-1|fixture-task)$/.test(pathname)) {
        if (route.request().method() === "PATCH") {
          saves += 1;
          if (failNextSave) { failNextSave = false; return route.fulfill({ status: 500, json: { error: "Fixture save failed" } }); }
          saved = { ...saved, ...route.request().postDataJSON(), updatedAt: new Date().toISOString() };
        }
        body = { ...saved, reviewAttention, blockerAttention };
      } else if (pathname.endsWith("/interactions")) body = interactions;
      else if (pathname.includes("/email/tasks/")) body = { messages: [], publications: [] };
      else if (pathname.endsWith("/documents/plan")) return route.fulfill({ status: 404, json: { error: "Document not found" } });
      else if (pathname.endsWith("/runner-goal")) body = { issueId: saved.id, agentId: null, capability: { supported: false }, goal: null, workingNow: false, activeRunId: null, pendingAction: null, revision: 0, observedAt: null };
      else if (pathname.endsWith("/queued-comments")) body = { queueId: null, state: null, targetRunId: null, entries: [] };
      else if (pathname.endsWith("/tree-control/state")) body = { activePauseHold: null };
      else if (pathname.endsWith("/active-run")) body = null;
      else if (pathname.endsWith("/user-directory")) body = { users: [] };
      else if (pathname.includes("/resource-memberships")) body = { projectMemberships: {}, agentMemberships: {}, starredDocumentIds: [], documentStarredAt: {} };
      else if (pathname.endsWith("/issues")) body = [];
      await route.fulfill({ json: body });
    });
    await page.goto(`${origin}/RNAME/issues/RNAME-1`);
    const header = page.getByTestId("task-chat-thread-header").getByTestId("issue-detail-header");
    await expect(header).toBeVisible({ timeout: 20_000 });
    await expect(header).toContainText(saved.title);
    async function openRename() {
      await expect(page.getByTestId("task-chat-history-loading")).not.toBeVisible({ timeout: 20_000 });
      await expect(header).toBeVisible();
      if (viewport.name === "desktop") {
        const more = page.getByRole("button", { name: "More task actions", exact: true });
        await more.focus();
        await more.press("Enter");
      }
      await expect(page.getByRole("button", { name: "Rename task", exact: true })).toBeVisible({ timeout: 3_000 });
      await page.getByRole("button", { name: "Rename task", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Rename task" })).toBeVisible();
    }
    await openRename();
    const input = page.getByRole("textbox", { name: "Task name", exact: true });
    const cancelBox = await page.getByRole("button", { name: "Cancel", exact: true }).boundingBox();
    const saveBox = await page.getByRole("button", { name: "Save", exact: true }).boundingBox();
    expect(cancelBox!.x).toBeLessThan(saveBox!.x);
    expect(Math.abs(cancelBox!.y - saveBox!.y)).toBeLessThan(2);
    await input.fill("Saved browser name");
    await input.press("Enter");
    await expect(page.getByRole("dialog", { name: "Rename task" })).not.toBeVisible();
    await expect(header).toContainText("Saved browser name");
    expect(saves).toBe(1);
    await page.reload();
    await expect(header).toContainText("Saved browser name");
    await openRename();
    await input.fill("Cancelled edit");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(saves).toBe(1);
    await openRename();
    await expect(input).toHaveValue("Saved browser name");
    await input.fill("Retry browser name");
    failNextSave = true;
    await input.press("Enter");
    await expect(page.getByRole("alert")).toContainText("Try Save again");
    await expect(input).toHaveValue("Retry browser name");
    const errorScreenshot = testInfo.outputPath("rename-error-retains-edit.png");
    await page.screenshot({ path: errorScreenshot });
    await testInfo.attach("rename-error-retains-edit", { path: errorScreenshot, contentType: "image/png" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(header).toContainText("Retry browser name");
    expect(saves).toBe(3);
    const savedScreenshot = testInfo.outputPath("renamed-task-page.png");
    await page.screenshot({ path: savedScreenshot });
    await testInfo.attach("renamed-task-page", { path: savedScreenshot, contentType: "image/png" });
    // GET detail supplies reviewAttention, not blockedInboxAttention. Exercise
    // the real header against that production response shape after a fresh load.
    saved.status = "ready_for_review";
    interactions = [{
      id: "fixture-question", companyId: company.id, issueId: saved.id,
      kind: "request_confirmation", title: "Fixture review", status: "pending",
      addresseeUserId: "fixture-user", addresseeAgentId: null,
      continuationPolicy: "wake_assignee", resolverPolicy: "human_only",
      requestedResolverPolicy: "human_only", effectiveResolverPolicy: "human_only",
      resolverPolicyProvenance: "explicit", effectiveResolverPolicySource: "requested",
      legacyResolverPolicyAliases: { requested: "board_only", effective: "board_only" },
      createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
      payload: { version: 1, prompt: "Review fixture", acceptLabel: "Accept", rejectLabel: "Continue" }, result: null,
    }];
    reviewAttention = { state: "covered", reason: null, paths: [{ kind: "interaction", ref: "fixture-question", responder: "Board", label: "Pending confirmation", since: null }] };
    await page.reload();
    await expect(header).toContainText("Needs your decision");
    interactions[0]!.addresseeAgentId = "fixture-manager";
    interactions[0]!.effectiveResolverPolicy = "anyone";
    await page.reload();
    await expect(header).toContainText("Retry browser name");
    await expect(header).not.toContainText("Needs your decision");
    saved.status = "blocked";
    reviewAttention = null;
    blockerAttention = { state: "covered", reason: "active_child", unresolvedBlockerCount: 1, coveredBlockerCount: 1, attentionBlockerCount: 0, stalledBlockerCount: 0, sampleBlockerIdentifier: "RNAME-1.1", sampleStalledBlockerIdentifier: null };
    await page.reload();
    await expect(header).toContainText("Waiting on team");
    await expect(header).not.toContainText("Needs your decision");
    expect(errors).toEqual([]);
  });
}
