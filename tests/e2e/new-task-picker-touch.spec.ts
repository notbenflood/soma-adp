import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";

async function json(response: APIResponse) {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function swipeToLastOption(page: Page, picker: Locator, list = picker.getByRole("listbox"), last = list.getByRole("option").last()) {
  // The shared picker animates its height between views. Native touch
  // coordinates must use the settled sheet rather than its clipped first frame.
  await expect.poll(() => picker.evaluate((element) => {
    const body = element.querySelector(".composer-run-settings-height");
    return [...element.getAnimations(), ...(body?.getAnimations() ?? [])]
      .every((animation) => animation.playState !== "running");
  })).toBe(true);
  // visualViewport resize updates React state after the browser viewport changes.
  await expect.poll(async () => {
    const bounds = (await picker.boundingBox())!;
    return bounds.y + bounds.height;
  }).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect((await picker.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  const session = await page.context().newCDPSession(page);
  const targetHandle = await last.elementHandle();
  expect(targetHandle).not.toBeNull();
  try {
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      // Momentum can finish between protocol round trips. Observe geometry and
      // scrollTop together so a stale target cannot trigger a swipe at the end.
      const { bounds, target, before } = await list.evaluate((element, option) => {
        const container = element.getBoundingClientRect();
        const item = option!.getBoundingClientRect();
        return {
          bounds: { x: container.x, y: container.y, width: container.width, height: container.height },
          target: { y: item.y, height: item.height },
          before: element.scrollTop,
        };
      }, targetHandle);
      if (target.y >= bounds.y && target.y + target.height <= bounds.y + bounds.height) break;
      // Start at the scroll container edge, outside sliders and selectable rows.
      const x = bounds.x + 2;
      const y = bounds.y + bounds.height - 20;
      const distance = Math.min(180, bounds.height - 40);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let step = 1; step <= 12; step += 1) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove", touchPoints: [{ x, y: y - distance * step / 12 }],
        });
        // Pace native finger movement across compositor frames.
        await page.waitForTimeout(20);
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);
      // A drag must not choose a row or dismiss the picker.
      await expect(picker).toBeVisible();
    }
    const bounds = (await list.boundingBox())!;
    const target = (await last.boundingBox())!;
    expect(target.y).toBeGreaterThanOrEqual(bounds.y);
    expect(target.y + target.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
  } finally {
    await targetHandle?.dispose();
    await session.detach();
  }
  return last;
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("touch scroll observation stays valid when momentum finishes between browser reads", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Native touch drags use Chromium's input protocol.");
  await page.setContent(`<div role="dialog" style="position:absolute;top:20px;left:20px;width:300px">
    <div role="listbox" style="height:150px;overflow-y:auto;touch-action:pan-y">
      ${Array.from({ length: 12 }, (_, index) => `<div role="option" style="height:40px">Option ${index}</div>`).join("")}
    </div></div>`);
  const picker = page.getByRole("dialog"), list = picker.getByRole("listbox"), last = list.getByRole("option").last();
  const boundingBox = last.boundingBox.bind(last);
  // Reproduce the observed compositor interleaving: a returned target rectangle
  // is stale by the next scrollTop read because inertia reached the list end.
  last.boundingBox = async (options) => {
    const beforeMomentum = await boundingBox(options);
    await list.evaluate((element) => { element.scrollTop = element.scrollHeight - element.clientHeight; });
    return beforeMomentum;
  };
  await swipeToLastOption(page, picker, list, last);
  await expect(picker).toBeVisible();
});

test("new-task composer follows a panning visual viewport while typing", async ({ page, request }) => {
  const company = await json(await request.post("/api/companies", {
    data: { name: `Keyboard viewport ${randomUUID()}` },
  }));
  await json(await request.post(`/api/companies/${company.id}/agents`, {
    data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy", runtimeConfig: { heartbeat: { enabled: false } } },
  }));
  await page.goto(`/${company.issuePrefix}/dashboard`);
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await page.getByRole("dialog", { name: "Navigation sidebar" }).getByRole("button", { name: /^new task$/i }).tap();

  const dialog = page.getByRole("dialog", { name: "New task", exact: true });
  const editor = dialog.getByRole("textbox", { name: "editable markdown" });
  const composer = dialog.locator(".paperclip-task-chat-composer");
  await editor.tap();
  await expect(editor).toBeFocused();

  const expectAboveKeyboard = async (top: number, height: number) => {
    await expect.poll(() => dialog.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return [Math.round(top), Math.round(bottom)];
    })).toEqual([top, top + height]);
    const composerBounds = (await composer.boundingBox())!;
    expect(composerBounds.y).toBeGreaterThanOrEqual(top);
    const keyboardGap = top + height - composerBounds.y - composerBounds.height;
    expect(keyboardGap).toBeGreaterThanOrEqual(0);
    expect(keyboardGap).toBeLessThanOrEqual(36);
    await expect(editor).toBeFocused();
  };

  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, value: 360 });
    Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 300 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expectAboveKeyboard(300, 360);

  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 330 });
    viewport.dispatchEvent(new Event("scroll"));
  });
  await expectAboveKeyboard(330, 360);
  await page.keyboard.insertText("Continue typing above the keyboard");
  await expect(editor).toContainText("Continue typing above the keyboard");
  await expect(dialog.getByRole("button", { name: "Create task" })).toBeInViewport();

  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, "height");
    Reflect.deleteProperty(viewport, "offsetTop");
    viewport.dispatchEvent(new Event("resize"));
  });
  await expectAboveKeyboard(0, 844);
  await expect(editor).toContainText("Continue typing above the keyboard");
});

test("new-task assignee, model, and project sheets scroll by touch and retain the selected values", async ({ page, request, browserName }, testInfo) => {
  test.skip(browserName !== "chromium", "Native touch drags use Chromium's input protocol.");
  const company = await json(await request.post("/api/companies", {
    data: { name: `Touch pickers ${randomUUID()}` },
  }));
  const ceo = await json(await request.post(`/api/companies/${company.id}/agents`, {
    data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy", adapterConfig: { model: "gpt-6-sol" }, runtimeConfig: { heartbeat: { enabled: false } } },
  }));
  for (let index = 1; index <= 22; index += 1) {
    await json(await request.post(`/api/companies/${company.id}/agents`, {
      data: {
        reportsTo: ceo.id, name: `Touch Agent ${String(index).padStart(2, "0")}`, role: "engineer",
        adapterType: "codex_local", runner: "legacy", adapterConfig: { model: "gpt-6-sol" },
        runtimeConfig: { heartbeat: { enabled: false } },
      },
    }));
    await json(await request.post(`/api/companies/${company.id}/projects`, {
      data: { name: `Touch Project ${String(index).padStart(2, "0")}` },
    }));
  }
  // Keep the provider catalog deterministic; task UI, agents, and drafts are real.
  await page.route(`**/api/companies/${company.id}/adapters/codex_local/models*`, (route) => route.fulfill({
    json: Array.from({ length: 24 }, (_, index) => ({
      id: `touch-model-${String(index + 1).padStart(2, "0")}`,
      label: `Touch Model ${String(index + 1).padStart(2, "0")}`,
    })),
  }));
  await page.goto(`/${company.issuePrefix}/dashboard`);
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await page.getByRole("dialog", { name: "Navigation sidebar" }).getByRole("button", { name: /^new task$/i }).tap();
  const draft = page.getByRole("textbox", { name: "editable markdown" });
  await expect(draft).toBeVisible();
  await expect(page.getByRole("dialog", { name: "New task" }).getByRole("button", { name: "Open sidebar" })).toBeFocused();
  await page.setViewportSize({ width: 740, height: 844 });
  expect((await page.getByRole("dialog", { name: "New task" }).boundingBox())?.width).toBe(740);
  await page.setViewportSize({ width: 390, height: 844 });
  await draft.fill("Keep this touch selection draft");
  const assigneeTrigger = page.getByRole("button", { name: "Select assignee", exact: true });
  const modelTrigger = page.getByRole("button", { name: "Select model and effort", exact: true });
  await assigneeTrigger.tap();
  const assigneePicker = page.getByRole("dialog", { name: "Select assignee", exact: true });
  const lastAssignee = await swipeToLastOption(page, assigneePicker);
  await expect(lastAssignee).toContainText("Touch Agent 22");
  await lastAssignee.tap();
  await expect(assigneePicker).toBeHidden();
  await expect(assigneeTrigger).toBeFocused();
  await modelTrigger.tap();
  const picker = page.getByRole("dialog", { name: "Select model and effort", exact: true });
  // The settings view must keep its controls stretched across the mobile sheet.
  await expect.poll(async () => {
    const sheet = (await picker.boundingBox())!;
    const control = (await picker.getByRole("button", { name: "Choose exact model" }).boundingBox())!;
    return control.width / sheet.width;
  }).toBeGreaterThan(0.8);
  // Short screens must also let a finger reach the settings below the fold.
  const speed = picker.getByRole("button", { name: "Fast mode" });
  await expect(picker.getByRole("group", { name: "Thinking" }).getByRole("button", { name: "High", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 200 });
  await swipeToLastOption(page, picker, picker.getByTestId("composer-run-settings-view"), speed);
  await expect(speed).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: testInfo.outputPath("settings-after-touch-scroll.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Choose exact model" }).tap();
  await page.screenshot({ path: testInfo.outputPath("model-before-keyboard.png") });
  // A reduced viewport exercises the space available when a phone keyboard opens.
  await page.setViewportSize({ width: 390, height: 430 });
  const lastModel = await swipeToLastOption(page, picker);
  await expect(lastModel).toContainText("Touch Model 24");
  await page.screenshot({ path: testInfo.outputPath("model-after-touch-scroll.png") });
  await lastModel.tap();
  await page.getByRole("button", { name: "Close picker" }).tap();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(assigneeTrigger).toContainText("Touch Agent 22");
  await expect(modelTrigger).toContainText("Touch Model 24");
  await expect(draft).toHaveText("Keep this touch selection draft");

  const projectTrigger = page.getByRole("button", { name: "Project", exact: true });
  await projectTrigger.tap();
  const projectPicker = page.getByRole("dialog", { name: "Select project", exact: true });
  await page.setViewportSize({ width: 390, height: 430 });
  const projectList = projectPicker.locator("[data-mobile-entity-picker-list]");
  const lastProject = await swipeToLastOption(page, projectPicker, projectList, projectList.getByRole("button").filter({ hasText: "Touch Project 22" }));
  await page.screenshot({ path: testInfo.outputPath("project-after-touch-scroll.png") });
  await lastProject.tap();
  await expect(projectPicker).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-slot="new-issue-compact-control"]').filter({ hasText: "Touch Project 22" })).toBeVisible();
  await expect(draft).toHaveText("Keep this touch selection draft");

  // Closing the nested picker preserves the outer composer draft and choices.
  await modelTrigger.tap();
  await page.getByRole("button", { name: "Choose exact model" }).tap();
  await page.getByRole("searchbox", { name: "Search or paste a model ID" }).press("Escape");
  await expect(picker).toBeHidden();
  await expect(assigneeTrigger).toBeFocused();
  await expect(page.getByRole("button", { name: "Create task", exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("selected-mobile-picker-values.png") });

  // The desktop picker uses the same selected values and supports model search.
  await page.setViewportSize({ width: 1280, height: 900 });
  await modelTrigger.click();
  await page.getByRole("button", { name: "Choose exact model" }).click();
  await page.getByRole("searchbox", { name: "Search or paste a model ID" }).fill("Touch Model 01");
  await page.getByRole("option", { name: "Touch Model 01 touch-model-01", exact: true }).click();
  await page.getByRole("button", { name: "Choose exact model" }).press("Escape");
  await expect(modelTrigger).toContainText("Touch Model 01");
});

test("task model settings preserve the draft and send overrides for the assigned agent", async ({ page, request }) => {
  const company = await json(await request.post("/api/companies", {
    data: { name: `Task model settings ${randomUUID()}` },
  }));
  const agent = await json(await request.post(`/api/companies/${company.id}/agents`, {
    data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy",
      adapterConfig: { model: "gpt-6.2-sol" }, runtimeConfig: { heartbeat: { enabled: false } } },
  }));
  const issue = await json(await request.post(`/api/companies/${company.id}/issues`, {
    data: { title: "Follow-up fixture", status: "backlog", assigneeAgentId: agent.id },
  }));
  await page.goto(`/${company.issuePrefix}/issues/${issue.identifier}`);
  const draft = page.getByRole("textbox", { name: "editable markdown" });
  await draft.fill("Preserve this task follow-up");
  await page.getByRole("button", { name: "Select model and effort" }).tap();

  const sheet = page.getByRole("dialog", { name: "Select model and effort" });
  await expect(sheet.getByRole("button", { name: "Choose assignee" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Choose exact model" }).tap();
  await page.setViewportSize({ width: 390, height: 430 });
  await sheet.getByRole("option", { name: /gpt-6\.2-astra/i }).tap();
  await expect(sheet.getByRole("button", { name: "Choose exact model" })).toContainText("gpt-6.2-astra");
  await sheet.getByRole("button", { name: "Ultra", exact: true }).tap();
  await sheet.getByRole("button", { name: "Fast mode" }).tap();
  await expect(sheet.getByRole("button", { name: "Fast mode" })).toHaveAttribute("aria-pressed", "true");
  await sheet.getByRole("button", { name: "Close picker" }).tap();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(draft).toHaveText("Preserve this task follow-up");

  // Capture the exact follow-up without waking the fixture agent.
  const issuePath = `/api/issues/${issue.identifier}`;
  await page.route(`**${issuePath}`, (route) => route.request().method() === "PATCH"
    ? route.fulfill({ json: issue })
    : route.continue());
  const mutation = page.waitForRequest((request) => request.method() === "PATCH" && new URL(request.url()).pathname === issuePath);
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  const body = (await mutation).postDataJSON();
  expect(body).toMatchObject({
    comment: "Preserve this task follow-up",
    assigneeAdapterOverrides: { adapterConfig: { model: "gpt-6.2-astra", modelReasoningEffort: "ultra", fastMode: true } },
  });
  expect(body).not.toHaveProperty("assigneeAgentId");
  expect(body).not.toHaveProperty("assigneeUserId");
});

test("mobile launch restores the draft, thread, and sidebar without an Inbox screen", async ({ page, request }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  const company = await json(await request.post("/api/companies", {
    data: { name: `Mobile launch ${randomUUID()}` },
  }));
  await json(await request.post(`/api/companies/${company.id}/agents`, {
    data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy",
      adapterConfig: { model: "gpt-6.2-sol" }, runtimeConfig: { heartbeat: { enabled: false } } },
  }));
  const issue = await json(await request.post(`/api/companies/${company.id}/issues`, {
    data: { title: "Existing mobile thread", status: "backlog" },
  }));
  const prefix = `/${company.issuePrefix}`;
  const thread = `${prefix}/issues/${issue.identifier}`;
  const draftPath = `${prefix}/new-thread`;
  const navigation = page.getByRole("dialog", { name: "Navigation sidebar" });
  const composer = page.getByRole("dialog", { name: "New task", exact: true });

  await page.goto(thread);
  await expect(page.getByRole("heading", { name: /Existing mobile thread/ }).first()).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`${draftPath}$`));
  await expect(composer).toBeVisible();
  await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toHaveCount(0);

  const draft = composer.getByRole("textbox", { name: "editable markdown" });
  const header = '[data-slot="mobile-thread-header"]';
  const draftHeader = (await composer.locator(header).boundingBox())!;
  const openSidebar = composer.getByRole("button", { name: "Open sidebar" });
  const draftButton = (await openSidebar.boundingBox())!;
  await expect(openSidebar).toBeFocused();
  await expect(openSidebar).toHaveCSS("outline-style", "none");
  await expect(openSidebar).toHaveCSS("box-shadow", "none");
  await draft.fill("Keep the mobile draft");
  await openSidebar.tap();
  await expect(navigation).toBeVisible();
  await expect(composer).toBeHidden();
  expect(new URL(page.url()).searchParams.get("sidebar")).toBe("1");
  await expect(navigation.getByRole("button", { name: "Open sidebar" })).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "Inbox", exact: true })).toHaveCount(0);
  // The editor remains mounted under the drawer, including during its motion.
  await expect(page.getByRole("dialog", { name: "New task", exact: true, includeHidden: true })).toBeAttached();
  expect(await navigation.evaluate((node) => getComputedStyle(node).animationName)).toBe("mobile-sidebar-enter");
  const close = navigation.getByRole("button", { name: "Close sidebar" });
  await expect.poll(async () => (await close.boundingBox())?.x ?? 0).toBeGreaterThan(300);
  const sidebarHeader = (await navigation.locator(header).boundingBox())!;
  const organization = navigation.locator(header).getByRole("button", { name: /organization switcher/i });
  await expect(organization).toHaveCount(1);
  await organization.focus();
  await expect(organization).toHaveCSS("box-shadow", "none");
  await close.focus();
  await expect(close).toHaveCSS("box-shadow", "none");
  const selectorSize = (await organization.boundingBox())!;
  const closeButton = (await close.boundingBox())!;
  expect(selectorSize.x + selectorSize.width).toBeLessThanOrEqual(closeButton.x);
  expect(selectorSize.y + selectorSize.height / 2).toBeCloseTo(closeButton.y + closeButton.height / 2, 0);
  expect(sidebarHeader.height).toBe(draftHeader.height);
  expect(closeButton.width).toBe(draftButton.width);
  expect(closeButton.height).toBe(draftButton.height);
  await close.tap();
  await expect(navigation).toBeHidden();
  await expect(draft).toHaveText("Keep the mobile draft");
  await expect(page).toHaveURL(new RegExp(`${draftPath}$`));

  await page.emulateMedia({ reducedMotion: "reduce" });
  await composer.getByRole("button", { name: "Open sidebar" }).tap();
  await expect(navigation).toBeVisible();
  expect(await navigation.evaluate((node) => getComputedStyle(node).animationName)).toBe("none");
  await navigation.getByRole("link", { name: /Existing mobile thread/ }).tap();
  await expect(page).toHaveURL(new RegExp(`${thread}$`));
  await expect(composer).toBeHidden();
  const taskHeader = page.locator(header).filter({ has: page.getByRole("heading", { name: /Existing mobile thread/ }) });
  await expect(taskHeader).toBeVisible();
  expect((await taskHeader.boundingBox())!.height).toBe(draftHeader.height);
  await expect(page.getByRole("button", { name: "Open in Browser", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: /Existing mobile thread/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await page.reload();
  await expect(navigation).toBeVisible();
  await close.tap();
  await expect(navigation).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${thread}$`));
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await page.goBack();
  await expect(navigation).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${thread}$`));

  await page.goto(`${prefix}/inbox`);
  await expect(navigation).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === draftPath && url.searchParams.get("sidebar") === "1");
  await navigation.getByRole("link", { name: "Search", exact: true }).tap();
  await expect(navigation).toBeHidden();
  await expect(page).toHaveURL(/\/search/);
  await expect(page.locator(header).getByRole("heading", { name: "Search", exact: true })).toBeVisible();
  expect((await page.locator(header).boundingBox())!.height).toBe(draftHeader.height);
  await expect(page.getByRole("button", { name: "Open in Browser", exact: true })).toHaveCount(0);

  await page.goto(`${prefix}/issues`);
  await expect(page.locator(header).getByRole("button", { name: "Open sidebar" })).toBeVisible();
  expect((await page.locator(header).boundingBox())!.height).toBe(draftHeader.height);
  await expect(page.getByRole("button", { name: "Open in Browser", exact: true })).toHaveCount(0);

  await page.goto(`${prefix}/company/settings/general`);
  await expect(page).toHaveURL(/\/company\/settings\/general$/);
  await expect(composer).toBeHidden();
  const settingsHeader = page.locator(header);
  await expect(settingsHeader.getByRole("heading")).toBeVisible();
  expect((await settingsHeader.boundingBox())!.height).toBe(draftHeader.height);
  await expect(page.locator("select").filter({ has: page.locator('option[value="general"]') })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open in Browser", exact: true })).toHaveCount(0);
  await settingsHeader.getByRole("button", { name: "Open sidebar" }).tap();
  await navigation.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Appearance" }).tap();
  await expect(page).toHaveURL(/\/company\/settings\/appearance$/);
  await expect(navigation).toBeHidden();
  await page.goto(draftPath);
  await expect(draft).toHaveText("Keep the mobile draft");
  await json(await request.post(`/api/companies/${company.id}/projects`, {
    data: { name: "Mobile launch project" },
  }));
  await page.reload();
  await composer.getByRole("button", { name: "Project", exact: true }).tap();
  await page.getByRole("dialog", { name: "Select project" })
    .getByRole("button", { name: "Mobile launch project" }).tap();
  await composer.getByRole("button", { name: "Create task" }).tap();
  await expect(page).toHaveURL(new RegExp(`${prefix}/issues/[^/]+$`));
  await expect(composer).toBeHidden();
});

test.describe("desktop picker scrolling", () => {
  test.use({ viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false });

  test("desktop launch retains the Inbox destination", async ({ page, request }) => {
    const company = await json(await request.post("/api/companies", {
      data: { name: `Desktop Inbox ${randomUUID()}` },
    }));
    await json(await request.post(`/api/companies/${company.id}/agents`, {
      data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy",
        runtimeConfig: { heartbeat: { enabled: false } } },
    }));
    await page.goto(`/${company.issuePrefix}/dashboard`);
    await page.goto("/");
    await expect(page).toHaveURL((url) => url.pathname.endsWith("/issues") && url.searchParams.get("view") === "mine" && !url.searchParams.has("sidebar"));
    await expect(page.getByRole("dialog", { name: "New task", exact: true })).toBeHidden();
  });

  test("mouse wheels scroll nested model, assignee, and project lists without losing the draft", async ({ page, request }) => {
    const company = await json(await request.post("/api/companies", {
      data: { name: `Wheel pickers ${randomUUID()}` },
    }));
    const ceo = await json(await request.post(`/api/companies/${company.id}/agents`, {
      data: { name: "CEO", role: "ceo", adapterType: "codex_local", runner: "legacy", adapterConfig: { model: "gpt-6-sol" }, runtimeConfig: { heartbeat: { enabled: false } } },
    }));
    for (let index = 1; index <= 22; index += 1) {
      await json(await request.post(`/api/companies/${company.id}/agents`, {
        data: {
          reportsTo: ceo.id, name: `Wheel Agent ${String(index).padStart(2, "0")}`, role: "engineer",
          adapterType: "codex_local", runner: "legacy", adapterConfig: { model: "gpt-6-sol" },
          runtimeConfig: { heartbeat: { enabled: false } },
        },
      }));
      await json(await request.post(`/api/companies/${company.id}/projects`, {
        data: { name: `Wheel Project ${String(index).padStart(2, "0")}` },
      }));
    }
    await page.route(`**/api/companies/${company.id}/adapters/codex_local/models*`, (route) => route.fulfill({
      json: Array.from({ length: 24 }, (_, index) => ({
        id: `wheel-model-${String(index + 1).padStart(2, "0")}`,
        label: `Wheel Model ${String(index + 1).padStart(2, "0")}`,
      })),
    }));
    await page.goto(`/${company.issuePrefix}/dashboard`);
    await page.getByRole("button", { name: "New Task", exact: true }).click();
    const draft = page.getByRole("textbox", { name: "editable markdown" });
    await draft.fill("Keep this mouse wheel selection draft");

    const wheelToBottom = async (list: Locator) => {
      await expect.poll(() => list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      const before = await list.evaluate((element) => element.scrollTop);
      await list.hover();
      await page.mouse.wheel(0, 2000);
      await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);
    };
    const assigneeTrigger = page.getByRole("button", { name: "Select assignee", exact: true });
    const modelTrigger = page.getByRole("button", { name: "Select model and effort", exact: true });
    await assigneeTrigger.click();
    await wheelToBottom(page.getByRole("listbox", { name: "Assignees", exact: true }));
    await page.getByRole("option").filter({ hasText: "Wheel Agent 22" }).click();
    await expect(assigneeTrigger).toContainText("Wheel Agent 22");

    await modelTrigger.click();
    await page.getByRole("button", { name: "Choose exact model" }).click();
    await wheelToBottom(page.getByRole("listbox", { name: "Models", exact: true }));
    await page.getByRole("option").filter({ hasText: "Wheel Model 24" }).click();
    await page.getByRole("button", { name: "Choose exact model" }).press("Escape");
    await expect(modelTrigger).toContainText("Wheel Model 24");

    await page.getByRole("button", { name: "Project", exact: true }).click();
    const projectPicker = page.getByRole("dialog", { name: "Select project", exact: true });
    await wheelToBottom(projectPicker.locator("[data-mobile-entity-picker-list]"));
    await projectPicker.getByRole("button").filter({ hasText: "Wheel Project 22" }).click();
    await expect(projectPicker).toBeHidden();
    await expect(page.locator('[data-slot="new-issue-compact-control"]').filter({ hasText: "Wheel Project 22" })).toBeVisible();
    await expect(draft).toHaveText("Keep this mouse wheel selection draft");
  });
});
