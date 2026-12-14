import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, createDb, issues, startEmbeddedPostgresTestDatabase } from "@soma-adp/db";
import { allocateIssueIdentifier } from "../services/issue-numbering.js";

describe("durable parent-relative issue numbering", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  const companyId = randomUUID();
  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("paperclip-child-numbering-");
    db = createDb(temporary.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Numbering", issuePrefix: "NUM" });
  }, 120_000);
  afterAll(async () => { await temporary?.cleanup(); });

  async function create(parentId?: string | null) {
    return db.transaction(async (tx) => {
      const allocated = await allocateIssueIdentifier(tx, companyId, parentId);
      const [row] = await tx.insert(issues).values({ companyId, parentId, title: randomUUID(), ...allocated }).returning();
      return row!;
    });
  }

  it("serializes children without consuming root numbers, including nested children", async () => {
    const root = await create();
    const children = await Promise.all(Array.from({ length: 12 }, () => create(root.id)));
    expect(new Set(children.map((row) => row.identifier)).size).toBe(12);
    expect(children.map((row) => row.identifier).sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `${root.identifier}.${i + 1}`).sort(),
    );
    expect(children.every((row) => row.issueNumber === null)).toBe(true);
    expect((await create(children[0]!.id)).identifier).toBe(`${children[0]!.identifier}.1`);
    const fork = await create(null);
    expect(fork.issueNumber).toBe(root.issueNumber! + 1);
  });

  it("retains historical links and never reuses deleted or reparented child numbers", async () => {
    const root = await create();
    const child = await create(root.id);
    await db.update(issues).set({ parentId: null }).where(eq(issues.id, child.id));
    expect((await db.select().from(issues).where(eq(issues.identifier, child.identifier!)))[0]?.id).toBe(child.id);
    const next = await create(root.id);
    expect(next.identifier).toBe(`${root.identifier}.2`);
    await db.delete(issues).where(eq(issues.id, next.id));
    expect((await create(root.id)).identifier).toBe(`${root.identifier}.3`);
    const legacyId = randomUUID();
    await db.insert(issues).values({ id: legacyId, companyId, parentId: root.id, title: "Legacy child", identifier: "NUM-1000", issueNumber: 1000 });
    expect((await create(legacyId)).identifier).toBe("NUM-1000.1");
    expect((await create()).identifier).toBe("NUM-1001");
  });

  it("rejects cross-company parents and rolls back failed allocations", async () => {
    const other = randomUUID();
    await db.insert(companies).values({ id: other, name: "Other", issuePrefix: "OTH" });
    const root = await create();
    await expect(db.transaction((tx) => allocateIssueIdentifier(tx, other, root.id))).rejects.toThrow("Parent issue not found");
    await expect(db.transaction(async (tx) => {
      await allocateIssueIdentifier(tx, companyId, root.id);
      throw new Error("abort");
    })).rejects.toThrow("abort");
    expect((await create(root.id)).identifier).toBe(`${root.identifier}.1`);
  });

  it("creates and imports trees through the real service and preserves the next ordinal", async () => {
    const { issueService } = await import("../services/issues.js");
    const service = issueService(db);
    const root = await service.create(companyId, { title: "Service root" });
    const child = await service.create(companyId, { parentId: root.id, title: "Service child" });
    expect(child.identifier).toBe(`${root.identifier}.1`);
    const importedRoot = randomUUID();
    const importedChild = randomUUID();
    const importedGrandchild = randomUUID();
    await service.importIssues(companyId, [
      { id: importedRoot, title: "Imported root", status: "up_next", priority: "medium" },
      { id: importedChild, parentId: importedRoot, title: "Imported child", status: "up_next", priority: "medium" },
      { id: importedGrandchild, parentId: importedChild, title: "Imported grandchild", status: "up_next", priority: "medium" },
    ]);
    const rows = await db.select().from(issues).where(eq(issues.companyId, companyId));
    const imported = rows.find((row) => row.id === importedRoot)!;
    expect(rows.find((row) => row.id === importedChild)?.identifier).toBe(`${imported.identifier}.1`);
    expect(rows.find((row) => row.id === importedGrandchild)?.identifier).toBe(`${imported.identifier}.1.1`);
    expect((await service.create(companyId, { parentId: importedRoot, title: "Next imported child" })).identifier).toBe(`${imported.identifier}.2`);
    const fork = await service.create(companyId, { parentId: null, title: "Explicit standalone fork" });
    expect(fork.issueNumber).toBe(imported.issueNumber! + 1);
    expect((await service.getByIdentifier(child.identifier!))?.id).toBe(child.id);
  });

  it("serializes concurrent imports and normal creation without lost root or child ordinals", async () => {
    const { issueService } = await import("../services/issues.js");
    const service = issueService(db);
    const root = await service.create(companyId, { title: `Concurrent parent ${randomUUID()}` });
    const importedIds: string[] = [];
    const importedRoots: string[] = [];
    const importedNested = new Map<string, string>();
    const imports = Array.from({ length: 4 }, () => {
      const rootId = randomUUID();
      const nestedId = randomUUID();
      const siblingId = randomUUID();
      importedIds.push(rootId, nestedId, siblingId);
      importedRoots.push(rootId);
      importedNested.set(nestedId, rootId);
      return service.importIssues(companyId, [
        { id: rootId, title: `Concurrent imported root ${rootId}`, status: "up_next", priority: "medium" },
        { id: nestedId, parentId: rootId, title: `Concurrent imported nested ${nestedId}`, status: "up_next", priority: "medium" },
        { id: siblingId, parentId: root.id, title: `Concurrent imported sibling ${siblingId}`, status: "up_next", priority: "medium" },
      ]);
    });
    const normalChildren = Array.from({ length: 8 }, () => service.create(companyId, {
      parentId: root.id, title: `Concurrent normal child ${randomUUID()}`,
    }));
    const normalRoots = Array.from({ length: 4 }, () => service.create(companyId, {
      title: `Concurrent normal root ${randomUUID()}`,
    }));
    const [, children, roots] = await Promise.all([
      Promise.all(imports), Promise.all(normalChildren), Promise.all(normalRoots),
    ]);
    const allRows = await db.select().from(issues).where(eq(issues.companyId, companyId));
    const createdIds = new Set([...importedIds, ...children.map((row) => row.id), ...roots.map((row) => row.id)]);
    const created = allRows.filter((row) => createdIds.has(row.id));
    expect(created).toHaveLength(24);
    expect(new Set(created.map((row) => row.identifier)).size).toBe(24);
    const siblings = created.filter((row) => row.parentId === root.id);
    expect(siblings.map((row) => row.identifier).sort()).toEqual(
      Array.from({ length: 12 }, (_, index) => `${root.identifier}.${index + 1}`).sort(),
    );
    expect(siblings.every((row) => row.issueNumber === null)).toBe(true);
    const rootNumbers = created.filter((row) => !row.parentId).map((row) => row.issueNumber!).sort((a, b) => a - b);
    expect(rootNumbers).toEqual(Array.from({ length: 8 }, (_, index) => root.issueNumber! + index + 1));
    for (const [childId, parentId] of importedNested) {
      const parent = created.find((row) => row.id === parentId)!;
      expect(created.find((row) => row.id === childId)?.identifier).toBe(`${parent.identifier}.1`);
    }
    expect((await service.create(companyId, { parentId: root.id, title: "After concurrent siblings" })).identifier).toBe(`${root.identifier}.13`);
    for (const parentId of importedRoots) {
      const parent = created.find((row) => row.id === parentId)!;
      expect((await service.create(companyId, { parentId, title: `After import ${parentId}` })).identifier).toBe(`${parent.identifier}.2`);
    }
    expect((await service.create(companyId, { title: "After concurrent roots" })).issueNumber).toBe(root.issueNumber! + 9);
  }, 30_000);


  it("assigns an identifierless legacy parent once and rolls it back on failed creation", async () => {
    const legacyId = randomUUID();
    await db.insert(issues).values({ id: legacyId, companyId, title: "Identifierless legacy parent" });
    const [before] = await db.select().from(companies).where(eq(companies.id, companyId));
    await expect(db.transaction(async (tx) => {
      await allocateIssueIdentifier(tx, companyId, legacyId);
      throw new Error("legacy child insert aborted");
    })).rejects.toThrow("legacy child insert aborted");
    const [rolledBack] = await db.select().from(issues).where(eq(issues.id, legacyId));
    expect(rolledBack).toMatchObject({ identifier: null, issueNumber: null, childCounter: 0 });
    const children = await Promise.all([create(legacyId), create(legacyId)]);
    const [parent] = await db.select().from(issues).where(eq(issues.id, legacyId));
    expect(parent?.id).toBe(legacyId);
    expect(parent?.issueNumber).toBe(before!.issueCounter + 1);
    expect(children.map((child) => child.identifier).sort()).toEqual([`${parent!.identifier}.1`, `${parent!.identifier}.2`]);
    expect(children.every((child) => child.issueNumber === null)).toBe(true);
    expect((await create()).issueNumber).toBe(parent!.issueNumber! + 1);
  });

});
