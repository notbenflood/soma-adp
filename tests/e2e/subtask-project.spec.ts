import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse } from "@playwright/test";

async function json(response: APIResponse) {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("the board subtask composer follows its parent project and shows a blocked tree move", async ({ page, request }) => {
  const company = await json(await request.post("/api/companies", { data: { name: `Hierarchy ${randomUUID()}` } }));
  const issues = `/api/companies/${company.id}/issues`;
  const createProject = async (name: string) => json(await request.post(`/api/companies/${company.id}/projects`, { data: { name } }));
  const project = await createProject("Inherited project");
  const other = await createProject("Other project");

  for (const parentProject of [project, null]) {
    const parent = await json(await request.post(issues, {
      data: { title: parentProject ? "Project parent" : "Projectless parent", projectId: parentProject?.id ?? null, status: "inbox" },
    }));
    await page.goto(`/${company.issuePrefix}/issues/${parent.identifier}`);
    await page.getByRole("button", { name: "More task actions", exact: true }).click();
    await page.getByRole("button", { name: "Add subtask", exact: true }).click();
    const inherited = page.locator('[title="Inherited from parent task"]');
    await expect(inherited).toHaveText(parentProject?.name ?? "No project");
    await expect(page.getByRole("button", { name: "Select project" })).toHaveCount(0);
    await page.getByRole("textbox", { name: "editable markdown" }).fill("Created under the selected parent");
    const childResponse = page.waitForResponse(response =>
      response.url().endsWith(issues) && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create sub-task" }).click();
    const saved = await childResponse;
    expect(saved.status(), await saved.text()).toBe(201);
    const child = await saved.json();
    const persisted = await json(await request.get(`/api/issues/${child.id}`));
    expect(persisted).toMatchObject({ parentId: parent.id, projectId: parentProject?.id ?? null });
    expect(await json(await request.get(`/api/issues/${child.id}/runs`))).toEqual([]);

    if (parentProject) {
      await page.goto(`/${company.issuePrefix}/issues/${parent.identifier}`);
      await page.getByRole("button", { name: `Actions for ${parent.identifier}`, exact: true }).first().press("ArrowDown");
      await page.getByRole("menuitem", { name: "Move to project", exact: true }).press("ArrowRight");
      const moveResponse = page.waitForResponse(response =>
        response.url().endsWith(`/api/issues/${parent.id}`) && response.request().method() === "PATCH");
      await page.getByRole("menuitem", { name: other.name, exact: true }).click();
      const move = await moveResponse;
      expect(move.status()).toBe(422);
      expect(await move.json()).toMatchObject({
        error: expect.stringContaining(child.identifier),
        details: { code: "issue_child_project_mismatch" },
      });
      await expect(page.getByRole("alert").filter({ hasText: child.identifier })).toBeVisible();
      expect(await json(await request.get(`/api/issues/${parent.id}`))).toMatchObject({ projectId: project.id });
    }
  }
});
