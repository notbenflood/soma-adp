import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";

// Real local Board UI, upload storage, comment HTTP routes, and disposable DB.
// Only the interface flag and explicit transport/upload rejection faults are mocked.
// Tasks have no recipient: no agent, runner, or provider is contacted.
type Attachment = {
  id: string;
  issueCommentId: string | null;
  contentPath: string;
};
type Comment = { id: string; body: string; clientRequestId?: string | null };

async function body<T>(
  response: Awaited<ReturnType<APIRequestContext["get"]>>,
): Promise<T> {
  expect(response.ok(), `${response.status()}: ${await response.text()}`).toBe(
    true,
  );
  return response.json() as Promise<T>;
}

async function setup(page: Page, request: APIRequestContext) {
  // Announcements can appear after navigation or reload and cover the
  // composer's attachment button. Dismiss through the same UI as a Board user.
  await page.addLocatorHandler(
    page.getByRole("complementary", { name: "Paperclip announcements", exact: true })
      .getByRole("button", { name: "Dismiss announcement", exact: true }),
    async (dismiss) => { await dismiss.click(); },
  );
  const company = await body<{ id: string; issuePrefix: string }>(
    await request.post("/api/companies", {
      data: { name: `Board receipt browser ${randomUUID()}` },
    }),
  );
  const issue = await body<{ id: string; identifier: string }>(
    await request.post(`/api/companies/${company.id}/issues`, {
      data: {
        title: "Inspect the newly uploaded Board files",
        status: "up_next",
        // Keep attachment sends on the comment route. A task assigned to the
        // current human now suggests an empty recipient and sends a reassignment.
        assigneeUserId: null,
      },
    }),
  );

  await page.goto(`/${company.issuePrefix}/issues/${issue.identifier}`);
  await expect(
    page.getByRole("heading", {
      name: "Inspect the newly uploaded Board files",
      exact: true,
    }),
  ).toBeVisible();
  const composer = page.locator(".paperclip-task-chat-composer");
  const editor = composer.getByRole("textbox", {
    name: "editable markdown",
    exact: true,
  });
  const send = page.getByTestId("task-chat-composer-send");
  await expect(editor).toBeVisible();
  return {
    company,
    issue,
    composer,
    editor,
    send,
    sendComment: () => send.click(),
    attachments: () =>
      request
        .get(`/api/issues/${issue.id}/attachments`)
        .then(body<Attachment[]>),
    comments: () =>
      request.get(`/api/issues/${issue.id}/comments`).then(body<Comment[]>),
  };
}

const files = [
  {
    name: "board-fresh.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Object: cat\nAccent: teal\nCount: 3\n"),
  },
  {
    name: "board-fresh.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfFoAAAAASUVORK5CYII=",
      "base64",
    ),
  },
];

async function openAttachmentChooser(page: Page, composer: Locator) {
  await composer.getByRole("button", { name: "Add to composer" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Files and images", exact: true }).click();
  return chooser;
}

async function upload(
  page: Page,
  fixture: Awaited<ReturnType<typeof setup>>,
  file: (typeof files)[number],
) {
  const chooser = await openAttachmentChooser(page, fixture.composer);
  const response = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      new URL(res.url()).pathname.endsWith(
        `/issues/${fixture.issue.id}/attachments`,
      ),
  );
  await chooser.setFiles(file);
  const receipt = await body<Attachment>(await response);
  await expect
    .poll(async () =>
      (await fixture.attachments()).some((item) => item.id === receipt.id),
    )
    .toBe(true);
  return receipt;
}

test(`uploaded file and image receipts survive reload and bind exactly once`, async ({
  page,
  request,
}, testInfo) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill(
    "Inspect only these fresh Board attachments. Keep this internal.",
  );
  const receipts = [];
  for (const file of files) receipts.push(await upload(page, fixture, file));
  const draftKey = `paperclip:issue-comment-draft:${fixture.issue.id}`;
  await expect
    .poll(() =>
      page.evaluate(
        (key) =>
          JSON.parse(localStorage.getItem(`${key}:attachments:v1`) ?? "null")
            ?.attachments?.length,
        draftKey,
      ),
    )
    .toBe(2);
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), draftKey))
    .toContain("Inspect only these fresh Board attachments.");
  await testInfo.attach("before-reload-draft", {
    body: JSON.stringify(
      await page.evaluate(
        (key) => ({
          text: localStorage.getItem(key),
          receipts: localStorage.getItem(`${key}:attachments:v1`),
        }),
        draftKey,
      ),
    ),
    contentType: "application/json",
  });
  await page.reload();
  await expect(fixture.editor).toContainText(
    "Inspect only these fresh Board attachments.",
  );
  await expect(
    fixture.composer.getByText("board-fresh.txt", { exact: true }),
  ).toBeVisible();
  await expect(fixture.composer.locator("img")).toHaveCount(1);
  const outbound = page.waitForRequest(
    (req) =>
      req.method() === "POST" &&
      new URL(req.url()).pathname.endsWith("/comments"),
  );
  await fixture.sendComment();
  expect((await outbound).postDataJSON().attachmentIds.sort()).toEqual(
    receipts.map((row) => row.id).sort(),
  );
  await expect.poll(async () => (await fixture.comments()).length).toBe(1);
  const [comment] = await fixture.comments();
  const savedBubble = page.getByTestId("task-chat-human-bubble").filter({
        hasText:
          "Inspect only these fresh Board attachments. Keep this internal.",
      });
  await expect(savedBubble).toHaveCount(1);
  expect(comment.body).toContain(receipts[0]!.contentPath);
  expect(comment.body).toContain(receipts[1]!.contentPath);
  expect(
    (await fixture.attachments()).map((item) => item.issueCommentId),
  ).toEqual([comment.id, comment.id]);
  for (let index = 0; index < receipts.length; index++) {
    const downloaded = await request.get(receipts[index]!.contentPath);
    expect(downloaded.ok()).toBe(true);
    expect(await downloaded.body()).toEqual(files[index]!.buffer);
  }
  await expect
    .poll(() =>
      page.evaluate(
        (key) => localStorage.getItem(`${key}:attachments:v1`),
        draftKey,
      ),
    )
    .toBeNull();
  await page.reload();
  await expect(fixture.editor).toBeEmpty();
  expect(await fixture.comments()).toHaveLength(1);
  await expect(savedBubble).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath("bound-board-attachments.png"),
    fullPage: true,
  });
});

test(`lost accepted response settles from its exact receipt without replay`, async ({
  page,
  request,
}, testInfo) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill("Accepted once: inspect this exact file.");
  const receipt = await upload(page, fixture, files[0]!);
  let accepted = false;
  let attempts = 0;
  let acceptedRequestId: string | undefined;
  await page.route("**/api/issues/*/comments", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    if (accepted) return route.continue();
    acceptedRequestId = route.request().postDataJSON().clientRequestId;
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    accepted = true;
    await route.abort("connectionreset");
  });
  await fixture.sendComment();
  await expect.poll(() => accepted).toBe(true);
  expect(await fixture.comments()).toHaveLength(1);
  expect(acceptedRequestId).toEqual(expect.any(String));
  expect((await fixture.comments())[0]!.clientRequestId).toBe(acceptedRequestId);
  expect(
    (await fixture.attachments()).find((row) => row.id === receipt.id)
      ?.issueCommentId,
  ).toBeTruthy();
  await page.reload();
  // The durable request receipt proves delivery even though the POST reply
  // was lost. No manual Review/Discard bookkeeping or blind replay remains.
  await expect(fixture.editor).toBeEmpty();
  await expect(fixture.composer.getByRole("alert")).toHaveCount(0);
  await expect(fixture.composer.getByText("board-fresh.txt", { exact: true })).toHaveCount(0);
  await expect(fixture.send).toBeDisabled();
  await fixture.editor.press("Control+Enter");
  expect(attempts).toBe(1);
  expect(await fixture.comments()).toHaveLength(1);
  await page.screenshot({
    path: testInfo.outputPath("accepted-response-lost.png"),
    fullPage: true,
  });
  expect(
    (await fixture.attachments()).find((row) => row.id === receipt.id)
      ?.issueCommentId,
  ).toBeTruthy();
  await page.reload();
  await expect(fixture.composer.getByRole("alert")).toHaveCount(0);
  await fixture.editor.fill(
    "A deliberately new comment after the original receipt settled.",
  );
  await fixture.sendComment();
  await expect.poll(async () => (await fixture.comments()).length).toBe(2);
});

test(`known rejection retains the same uploaded receipt for explicit retry`, async ({
  page,
  request,
}) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill("Known rejection, then retry the same file.");
  const receipt = await upload(page, fixture, files[0]!);
  let rejected = false;
  await page.route("**/api/issues/*/comments", async (route) => {
    if (route.request().method() !== "POST" || rejected)
      return route.continue();
    rejected = true;
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({ error: "Fixture policy rejected this attempt" }),
    });
  });
  await fixture.sendComment();
  await expect(fixture.editor).toContainText("Known rejection,");
  await expect(fixture.send).toBeEnabled();
  expect(await fixture.comments()).toHaveLength(0);
  await page.reload();
  await expect(fixture.editor).toContainText("Known rejection,");
  await expect(fixture.composer.getByRole("alert")).toHaveCount(0);
  await fixture.sendComment();
  await expect.poll(async () => (await fixture.comments()).length).toBe(1);
  expect(
    (await fixture.attachments()).find((row) => row.id === receipt.id)
      ?.issueCommentId,
  ).toBeTruthy();
});

test(`reload during a pending save settles its receipt and preserves a newer draft`, async ({
  page,
  request,
}) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill("One text-only save interrupted by reload.");
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let accepted = false;
  let attempts = 0;
  let acceptedRequestId: string | undefined;
  await page.route("**/api/issues/*/comments", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    acceptedRequestId ??= route.request().postDataJSON().clientRequestId;
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    accepted = true;
    await held;
    // Reload cancels the original browser request; the owned server response
    // has already been observed and must never be replayed by the fixture.
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await fixture.sendComment();
    await expect.poll(() => accepted).toBe(true);
    expect(await fixture.comments()).toHaveLength(1);
    await fixture.editor.fill("A newer draft written while delivery was pending.");
    await page.reload();
    release();
    await expect(fixture.editor).toHaveText(
      "A newer draft written while delivery was pending.",
    );
    await expect(fixture.composer.getByRole("alert")).toHaveCount(0);
    await expect(fixture.send).toBeEnabled();
    expect(attempts).toBe(1);
    expect(await fixture.comments()).toHaveLength(1);
    expect(acceptedRequestId).toEqual(expect.any(String));
    expect((await fixture.comments())[0]!.clientRequestId).toBe(acceptedRequestId);
    await fixture.sendComment();
    await expect.poll(async () => (await fixture.comments()).length).toBe(2);
    expect(attempts).toBe(2);
    expect((await fixture.comments()).map((comment) => comment.body).sort()).toEqual([
      "A newer draft written while delivery was pending.",
      "One text-only save interrupted by reload.",
    ]);
  } finally {
    release();
  }
});

test(`removed pending image upload cannot reappear or submit after its HTTP response`, async ({
  page,
  request,
}) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill("Send without the removed image.");
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrived = false;
  await page.route(
    `**/api/companies/${fixture.company.id}/issues/${fixture.issue.id}/attachments`,
    async (route) => {
      const response = await route.fetch();
      arrived = true;
      await held;
      await route.fulfill({ response });
    },
  );
  const chooser = await openAttachmentChooser(page, fixture.composer);
  await chooser.setFiles(files[1]!);
  await expect.poll(() => arrived).toBe(true);
  await expect(fixture.send).toBeDisabled();
  try {
    await expect(
      fixture.composer.getByText(
        "Uploading…",
        { exact: true },
      ),
    ).toBeVisible();
    const remove = fixture.composer.getByRole("button", {
      name: "Remove board-fresh.png",
    });
    await expect(remove).toBeVisible();
    await remove.click();
    release();
    await expect(fixture.send).toBeEnabled();
    await expect(fixture.composer.locator("img")).toHaveCount(0);
    const outbound = page.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        new URL(req.url()).pathname.endsWith("/comments"),
    );
    await fixture.sendComment();
    expect((await outbound).postDataJSON().attachmentIds).toBeUndefined();
    await expect.poll(async () => (await fixture.comments()).length).toBe(1);
    expect((await fixture.comments())[0]!.body).not.toContain(
      "/api/attachments/",
    );
    expect((await fixture.attachments())[0]!.issueCommentId).toBeNull();
  } finally {
    release();
  }
});

test("failed image upload can be removed before sending the retained text", async ({
  page,
  request,
}) => {
  const fixture = await setup(page, request);
  await fixture.editor.fill("Keep this text after removing the failed file.");
  await page.route(
    `**/api/companies/${fixture.company.id}/issues/${fixture.issue.id}/attachments`,
    (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Fixture upload rejected" }),
      }),
  );
  const chooser = await openAttachmentChooser(page, fixture.composer);
  await chooser.setFiles(files[1]!);
  await expect(
    fixture.composer.getByText("Fixture upload rejected", { exact: true }),
  ).toBeVisible();
  await expect(fixture.send).toBeDisabled();
  const remove = fixture.composer.getByRole("button", {
    name: "Remove board-fresh.png",
  });
  await expect(remove).toBeVisible();
  await remove.click();
  await fixture.sendComment();
  await expect.poll(async () => (await fixture.comments()).length).toBe(1);
  expect((await fixture.comments())[0]!.body).toBe(
    "Keep this text after removing the failed file.",
  );
  expect(await fixture.attachments()).toHaveLength(0);
});

for (const width of [1280, 390]) {
  test(`file drop preserves the draft and caret at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await setup(page, request);
    const strip = fixture.composer.getByTestId("task-chat-composer-attachments");
    await fixture.editor.fill("Keep this text");
    await fixture.editor.press("Home");
    await fixture.editor.press("ArrowRight");
    await fixture.editor.press("ArrowRight");
    const selectionBefore = await fixture.editor.evaluate(() => getSelection()?.anchorOffset);

    // Real browser events with synthetic file data so the test can exercise
    // Lexical and React capture without a host OS drag source.
    await fixture.editor.evaluate(async (editor) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1800;
      canvas.height = 1200;
      const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
      const files = new DataTransfer();
      files.items.add(new File([png], "large.png", { type: "image/png" }));
      files.items.add(new File(["notes"], "mixed.txt", { type: "text/plain" }));
      editor.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: files }));
    });
    const thumbnail = strip.locator("img");
    await expect(thumbnail).toHaveCount(1);
    await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1800);
    const bounds = (await thumbnail.boundingBox())!;
    expect(bounds.width).toBeLessThanOrEqual(48);
    expect(bounds.height).toBeLessThanOrEqual(48);
    expect(bounds.y + bounds.height).toBeLessThan((await fixture.editor.boundingBox())!.y);
    await expect(fixture.editor).toBeFocused();
    expect(await fixture.editor.evaluate(() => getSelection()?.anchorOffset)).toBe(selectionBefore);
    await expect(fixture.editor.locator("img")).toHaveCount(0);
    await page.keyboard.insertText("!");
    await expect(fixture.editor).toHaveText("Ke!ep this text");

    await fixture.editor.evaluate((editor) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", " pasted");
      editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
    });
    await expect(fixture.editor).toContainText(" pasted");
    expect((await fixture.editor.textContent())?.replace(" pasted", "")).toBe("Ke!ep this text");
    await fixture.editor.press("Shift+Enter");
    await page.keyboard.insertText("next line");
    expect(await fixture.comments()).toHaveLength(0);
    await fixture.editor.press("Enter");
    await expect.poll(async () => (await fixture.comments()).length).toBe(1);
    const [comment] = await fixture.comments();
    const attached = await fixture.attachments();
    expect(attached).toHaveLength(2);
    for (const receipt of attached) {
      expect(receipt.issueCommentId).toBe(comment.id);
      expect(comment.body.split(receipt.contentPath)).toHaveLength(2);
    }
    expect(comment.body).toContain("![large.png]");
    expect(comment.body).toContain("next line");
    await expect(page.getByRole("button", { name: "Open large.png" }).locator("img")).toBeVisible();
  });
}

test("pasted image thumbnails can be removed and sent without text", async ({ page, request }) => {
  const fixture = await setup(page, request);
  const strip = fixture.composer.getByTestId("task-chat-composer-attachments");
  await fixture.editor.focus();
  await fixture.editor.evaluate((editor, png) => {
    const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], "keep.png", { type: "image/png" }));
    clipboardData.items.add(new File([bytes], "remove.png", { type: "image/png" }));
    editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  }, files[1]!.buffer.toString("base64"));
  await expect(strip.locator("img")).toHaveCount(2);
  await expect(fixture.editor).toBeEmpty();
  const remove = strip.getByRole("button", { name: "Remove remove.png" });
  await remove.focus();
  await remove.press("Enter");
  await expect(strip.locator("img")).toHaveCount(1);
  await expect(fixture.editor).toBeFocused();
  await fixture.sendComment();
  await expect.poll(async () => (await fixture.comments()).length).toBe(1);
  const [comment] = await fixture.comments();
  expect(comment.body).toMatch(/^!\[keep\.png\]\(\/api\/attachments\/[^/]+\/content\)$/);
  expect((await fixture.attachments()).filter((item) => item.issueCommentId === comment.id)).toHaveLength(1);
});

test("New Task keeps pasted draft assets and stages a dropped file once", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page, request);
  await body(await request.post(`/api/companies/${fixture.company.id}/projects`, {
    data: { name: "Attachment verification" },
  }));
  await page.goto(`/${fixture.company.issuePrefix}/new-thread`);
  const draft = page.getByRole("dialog", { name: "New task", exact: true });
  const editor = draft.getByRole("textbox", { name: "editable markdown" });
  await editor.fill("Create with one pasted asset and one staged attachment");
  let draftUploads = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/assets/images")) draftUploads++;
  });
  const png = files[1]!.buffer.toString("base64");
  await editor.evaluate((target, base64) => {
    const clipboardData = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    clipboardData.items.add(new File([bytes], "draft-paste.png", { type: "image/png" }));
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, png);
  await expect(editor.locator("img")).toHaveCount(1);
  await editor.evaluate((target, base64) => {
    const dataTransfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
    dataTransfer.items.add(new File([bytes], "draft-drop.png", { type: "image/png" }));
    target.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }, png);
  await expect(draft.getByText("draft-drop.png", { exact: true })).toHaveCount(1);
  const created = page.waitForResponse((res) =>
    res.request().method() === "POST" &&
    new URL(res.url()).pathname === `/api/companies/${fixture.company.id}/issues`);
  await draft.getByRole("button", { name: "Create task", exact: true }).click();
  const issue = await (await created).json() as { id: string; description: string };
  expect(issue.description).toContain("Create with one pasted asset");
  expect(issue.description.match(/!\[/g)).toHaveLength(1);
  await expect.poll(async () => {
    const list = await body<Array<{ originalFilename: string }>>(
      await request.get(`/api/issues/${issue.id}/attachments`),
    );
    return list.map((attachment) => attachment.originalFilename);
  }).toEqual(["draft-drop.png"]);
  expect(draftUploads).toBe(1);
});
