import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { agents, applyPendingMigrations, companies, companySkills, createDb, getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import express, { type Request } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { companySkillRoutes } from "../../routes/company-skills.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { resolveExternalTestDatabaseUrl } from "../../__tests__/helpers/external-test-database.js";
import { companySkillService } from "../company-skills.js";
import { PaperclipRunnerToolAuthority } from "./paperclip-runner-tool-authority.js";

const external = resolveExternalTestDatabaseUrl("PAPERCLIP_IMPORT_SKILLS_TEST_DATABASE_URL");
const supported = external !== undefined && external !== null || (await getEmbeddedPostgresTestSupport()).supported;
const markdown = "---\nname: review-sources\ndescription: Check sources.\n---\n\nReview each citation.\n";

describe.skipIf(!supported)("Skill authoring through the mounted company routes", () => {
  let home: string;
  let root: string;
  let db: ReturnType<typeof createDb>;
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | undefined;
  let app: ReturnType<typeof express>;
  const companyId = randomUUID();
  const agentId = randomUUID();
  const skillId = randomUUID();
  const skillKey = `company/${companyId}/review-sources`;
  const base = `/api/companies/${companyId}/skills`;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paperclip-import-only-"));
    root = join(home, "shared");
    await mkdir(root);
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "default");
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
    if (external) await applyPendingMigrations(external);
    else temporary = await startEmbeddedPostgresTestDatabase("paperclip-import-only-");
    db = createDb(external ?? temporary!.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Skill import fixture", issuePrefix: "SIM" });
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const otherCompany = req.get("x-fixture-company");
      (req as Request).actor = otherCompany
        ? { type: "agent", source: "agent_jwt", agentId, companyId: otherCompany }
        : { type: "board", source: "local_implicit", userId: "board", isInstanceAdmin: true };
      next();
    });
    app.use("/api", companySkillRoutes(db));
    app.use(errorHandler);
  }, 90_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await temporary?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  it("retires the direct creation, fork and rename routes for stale clients without creating hidden files", async () => {
    for (const url of [base, `${base}/${skillId}/fork`, `${base}/${skillId}/rename`]) {
      const res = await request(app).post(url).send({ name: "review-sources", markdown });
      expect(res.status, JSON.stringify(res.body)).toBe(410);
      expect(res.body).toMatchObject({ code: "skill_import_required", error: expect.stringContaining("Skills → Import") });
    }
    expect((await request(app).post(base).set("x-fixture-company", randomUUID()).send({})).status).toBe(403);
    const authority = new PaperclipRunnerToolAuthority(db, {
      companyId, agentId, issueId: randomUUID(), runId: randomUUID(), apiToolsEnabled: true,
    });
    expect(authority.definitions().map(tool => tool.name)).not.toContain("create_skill");
    expect(await db.select().from(companySkills).where(eq(companySkills.companyId, companyId))).toHaveLength(0);
    await expect(stat(join(root, ".paperclip"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a legacy record readable and imports its visible canonical source in place", async () => {
    const legacy = join(root, ".paperclip", companyId, "review-sources");
    await db.insert(companySkills).values({
      id: skillId, companyId, key: skillKey, slug: "review-sources", name: "review-sources", markdown,
      sourceType: "local_path", sourceLocator: legacy,
      fileInventory: [{ path: "SKILL.md", kind: "skill" }], metadata: { sourceKind: "managed_local" },
    });
    await db.insert(agents).values({ id: agentId, companyId, name: "Fixture agent", adapterType: "codex_local",
      adapterConfig: { paperclipSkillSync: { desiredSkills: [{ key: skillKey, versionId: null }] } } });
    const service = companySkillService(db);
    const version = await service.createVersion(companyId, skillId, {}, { type: "system" });
    await db.update(agents).set({ adapterConfig: { paperclipSkillSync: { desiredSkills: [{ key: skillKey, versionId: version.id }] } } }).where(eq(agents.id, agentId));
    const before = (await db.select().from(agents).where(eq(agents.id, agentId)))[0]!.adapterConfig;
    const read = await request(app).get(`${base}/${skillId}/files?path=SKILL.md`);
    expect(read.body).toMatchObject({ content: markdown, editable: false });
    const staleWrite = await request(app).patch(`${base}/${skillId}/files`).send({ path: "SKILL.md", content: "stale draft" });
    expect(staleWrite.status, JSON.stringify(staleWrite.body)).toBe(422);
    expect(staleWrite.body.error).toContain("Skills → Import");
    await expect(readFile(join(legacy, "SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });

    const selected = await service.listRuntimeSkillEntries(companyId, {
      onlyKeys: new Set([skillKey]), versionSelections: new Map([[skillKey, version.id]]),
    });
    const cached = selected[0]!;
    const expectedSkillsData = await realpath(join(home, "instances"));
    const relativePath = relative(expectedSkillsData, await realpath(cached.source));
    expect(relativePath.startsWith("..") || isAbsolute(relativePath)).toBe(false);
    expect(await readFile(join(cached.source, "SKILL.md"), "utf8")).toBe(markdown);

    const visibleDirectory = join(root, "engineering", "review-sources");
    const visible = join(visibleDirectory, "SKILL.md");
    await mkdir(join(visibleDirectory, "references"), { recursive: true });
    const authored = markdown.replace("name: review-sources", "name: Review Source Quality").replace("description: Check sources.", `description: Check sources.\nskillKey: ${skillKey}`);
    await writeFile(visible, authored);
    await writeFile(join(visibleDirectory, "README.md"), "Top-level guidance");
    const reference = join(visibleDirectory, "references", "examples.md");
    await writeFile(reference, "First reference version");
    const imported = await request(app).post(`${base}/import`).send({ source: visible });
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    expect(imported.body.imported).toMatchObject([{ id: skillId, key: skillKey, slug: "review-sources", sourceLocator: visibleDirectory }]);
    const importVersion = imported.body.imported[0].currentVersionId as string;
    expect(importVersion).toBeTruthy();
    expect(importVersion).not.toBe(version.id);
    const repeated = await request(app).post(`${base}/import`).send({ source: visibleDirectory });
    expect(repeated.body.imported).toMatchObject([{ id: skillId, currentVersionId: importVersion }]);
    const versions = await request(app).get(`${base}/${skillId}/versions`);
    expect(versions.body).toMatchObject([{ id: importVersion }, { id: version.id }]);
    const [checked] = await service.listRuntimeSkillEntries(companyId, {
      onlyKeys: new Set([skillKey]), versionSelections: new Map([[skillKey, importVersion]]),
    });
    expect(await readFile(join(checked!.source, "README.md"), "utf8")).toBe("Top-level guidance");
    expect(await readFile(join(checked!.source, "references", "examples.md"), "utf8")).toBe("First reference version");
    await writeFile(reference, "Changed reference only");
    const refreshed = await request(app).post(`${base}/import`).send({ source: visibleDirectory }).expect(201);
    expect(refreshed.body.imported[0].currentVersionId).not.toBe(importVersion);
    await request(app).patch(`${base}/${skillId}/files`)
      .send({ path: "SKILL.md", content: "# Stale draft", expectedVersionId: version.id }).expect(409);
    expect((await db.select().from(agents).where(eq(agents.id, agentId)))[0]!.adapterConfig).toEqual(before);
    expect(await readFile(visible, "utf8")).toBe(authored);
    await expect(readFile(join(legacy, "SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("skips hidden descendants and denies hidden asset writes on a regular imported skill", async () => {
    const domain = join(root, "product");
    const publicSkill = join(domain, "public-fixture");
    const hidden = join(domain, ".hidden", "only-hidden");
    await mkdir(publicSkill, { recursive: true });
    await mkdir(hidden, { recursive: true });
    await writeFile(join(publicSkill, "SKILL.md"), markdown.replace("review-sources", "public-fixture"));
    await writeFile(join(publicSkill, ".notes.md"), "existing notes");
    await mkdir(join(publicSkill, "references", ".git"), { recursive: true });
    await writeFile(join(publicSkill, "references", "listed.md"), "listed bytes");
    await writeFile(join(publicSkill, "references", ".git", "keep"), "hidden bytes");
    await writeFile(join(hidden, "SKILL.md"), markdown.replace("review-sources", "only-hidden"));
    const result = await request(app).post(`${base}/import`).send({ source: domain }).expect(201);
    expect(result.body.imported).toHaveLength(1);
    const imported = result.body.imported[0];
    expect(imported).toMatchObject({ slug: "public-fixture", currentVersionId: expect.any(String) });
    const endpoint = `${base}/${imported.id}/files`;
    await request(app).patch(endpoint).send({ path: ".hidden/notes.md", content: "stale draft" }).expect(403);
    await expect(stat(join(publicSkill, ".hidden"))).rejects.toMatchObject({ code: "ENOENT" });
    await request(app).delete(endpoint).send({ path: ".notes.md", target: "file" }).expect(403);
    expect(await readFile(join(publicSkill, ".notes.md"), "utf8")).toBe("existing notes");
    await request(app).delete(endpoint).send({ path: "references", target: "folder" }).expect(403);
    expect(await readFile(join(publicSkill, "references", "listed.md"), "utf8")).toBe("listed bytes");
    expect(await readFile(join(publicSkill, "references", ".git", "keep"), "utf8")).toBe("hidden bytes");
    await request(app).patch(endpoint).send({ path: "references/review.md", content: "Visible reference" }).expect(200);
    await request(app).post(`${base}/import`).send({ source: join(hidden, "SKILL.md") }).expect(403);
  });

  it("does not register generated skills from a fallback runtime root directory", async () => {
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", undefined);
    try {
      const runtime = join(home, "instances", "default", "skills", companyId);
      const materialized = join(runtime, "__runtime__", "generated");
      const local = join(runtime, "ordinary");
      await mkdir(materialized, { recursive: true });
      await mkdir(local, { recursive: true });
      await writeFile(join(materialized, "SKILL.md"), markdown.replace("review-sources", "generated"));
      await writeFile(join(local, "SKILL.md"), markdown.replace("review-sources", "ordinary"));
      const result = await request(app).post(`${base}/import`).send({ source: runtime }).expect(201);
      expect(result.body.imported.map((skill: { slug: string }) => skill.slug)).toEqual(["ordinary"]);
    } finally {
      vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
    }
  });

  it("excludes another company's generated skill even when configured roots overlap", async () => {
    const instanceSkills = join(home, "instances", "default", "skills");
    const importer = randomUUID();
    const otherCompany = randomUUID();
    await db.insert(companies).values([
      { id: importer, name: "Overlapping root import fixture", issuePrefix: "OVR" },
      { id: otherCompany, name: "Sibling skill fixture", issuePrefix: "SIB" },
    ]);
    const endpoint = `/api/companies/${importer}/skills/import`;
    const sibling = join(instanceSkills, otherCompany);
    const generated = join(sibling, "__catalog__", "generated");
    await mkdir(generated, { recursive: true });
    await writeFile(join(generated, "SKILL.md"), markdown.replace("review-sources", "sibling-copy"));
    vi.stubEnv("PAPERCLIP_SKILLS_ROOT", instanceSkills);
    try {
      const direct = await request(app).post(endpoint).send({ source: join(generated, "SKILL.md") }).expect(403);
      expect(direct.body).toMatchObject({ code: "skill_import_required" });
      const scan = await request(app).post(endpoint).send({ source: sibling }).expect(422);
      expect(scan.body.error).toContain("No SKILL.md");
      expect((await db.select().from(companySkills).where(eq(companySkills.companyId, importer))).some(skill =>
        skill.slug === "sibling-copy")).toBe(false);
    } finally {
      vi.stubEnv("PAPERCLIP_SKILLS_ROOT", root);
    }
  });
});
