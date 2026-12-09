import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { companySkillService, PAPERCLIP_CORE_SKILL_KEYS } from "../../server/src/services/company-skills.js";
import { startFixture, type Fixture } from "./fixture.js";

let fixture: Fixture;
beforeAll(async () => { fixture = await startFixture(); });
afterAll(async () => {
  vi.unstubAllEnvs();
  await fixture?.close();
});

it("keeps role families out of the configured shared bundle and imports their exact leaves", async () => {
  const root = join(process.env.PAPERCLIP_HOME!, "skills-fixture");
  vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
  const core = "---\nname: paperclip\n---\nShared workspace procedures.\n";
  const manager = "---\nname: review-task\n---\nManager review procedure.\n";
  const worker = "---\nname: submit-result\n---\nWorker submission procedure.\n";
  const files = {
    "paperclip/SKILL.md": core,
    "paperclip/references/tasks.md": "Shared tasks reference.\n",
    "paperclip/manager/SKILL.md": "---\nname: manager-family\n---\nManager skill family.\n",
    "paperclip/manager/ceo/review-task/SKILL.md": manager,
    "paperclip/manager/ceo/review-task/references/review.md": "Nested review reference.\n",
    "paperclip/worker/submit-result/SKILL.md": worker,
  };
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  const companyId = await fixture.company();
  const service = companySkillService(fixture.db);
  const key = PAPERCLIP_CORE_SKILL_KEYS[0];
  const discovered = await service.listFull(companyId);
  expect(discovered.map(skill => skill.key)).toEqual([key]);
  const shared = discovered[0]!;
  expect(shared.fileInventory.map(entry => entry.path)).toEqual(["references/tasks.md", "SKILL.md"]);
  await expect(service.readFile(companyId, shared.id, "manager/ceo/review-task/SKILL.md")).rejects.toThrow("Skill file not found");

  const latest = async () => (await service.listRuntimeSkillEntries(companyId, { onlyKeys: new Set([key]) }))[0]!;
  const first = await latest();
  expect(first.sourceStatus).toBe("available");
  expect(first.source).not.toBe(join(root, "paperclip"));
  expect(await readdir(first.source!)).toEqual(["SKILL.md", "references"]);
  expect((await latest()).currentVersionId).toBe(first.currentVersionId);

  const historical = await service.createVersion(companyId, shared.id, { label: "Legacy fixture" }, null, {
    skill: shared, skipInventoryRefresh: true, updateCurrentVersion: false,
    fileInventory: [
      { path: "SKILL.md", kind: "skill", content: core },
      { path: "manager/ceo/review-task/SKILL.md", kind: "skill", content: manager },
      { path: "worker/submit-result/SKILL.md", kind: "skill", content: worker },
    ],
  });
  const pinned = async () => (await service.listRuntimeSkillEntries(companyId, {
    materializeMissing: false, onlyKeys: new Set([key]), versionSelections: new Map([[key, historical.id]]),
  }))[0]!;
  const projected = await pinned();
  expect(projected).toMatchObject({ sourceStatus: "available", versionId: historical.id });
  expect(await readdir(projected.source!)).toEqual(["SKILL.md"]);
  const staleFile = join(projected.source!, "manager/ceo/review-task/SKILL.md");
  await mkdir(dirname(staleFile), { recursive: true });
  await writeFile(staleFile, manager);
  expect(await readdir((await pinned()).source!)).toEqual(["SKILL.md"]);
  expect((await service.getVersion(companyId, shared.id, historical.id))?.fileInventory.map(entry => entry.path)).toEqual(["SKILL.md"]);

  const managerImport = await service.importFromSource(companyId, join(root, "paperclip/manager/ceo/review-task"));
  const workerImport = await service.importFromSource(companyId, join(root, "paperclip/worker/submit-result/SKILL.md"));
  const leaves = [...managerImport.imported, ...workerImport.imported];
  expect(leaves.map(skill => skill.slug)).toEqual(["review-task", "submit-result"]);
  expect(new Set([key, ...leaves.map(skill => skill.key)]).size).toBe(3);
  const entries = await service.listRuntimeSkillEntries(companyId, {
    snapshotLatest: true, onlyKeys: new Set(leaves.map(skill => skill.key)),
  });
  const byKey = new Map(entries.map(entry => [entry.key, entry]));
  for (const [leaf, content] of [[leaves[0]!, manager], [leaves[1]!, worker]] as const) {
    const entry = byKey.get(leaf.key);
    expect(entry).toMatchObject({ sourceStatus: "available", versionId: leaf.currentVersionId });
    expect(await readFile(join(entry!.source!, "SKILL.md"), "utf8")).toBe(content);
  }
  expect(await readFile(join(byKey.get(leaves[0]!.key)!.source!, "references/review.md"), "utf8")).toContain("Nested review reference");
});
