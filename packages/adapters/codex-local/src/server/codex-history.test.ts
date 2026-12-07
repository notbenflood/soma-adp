import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { importCodexCheckpointRollout, withVerifiedCodexHistoryCheckpoint, codexHistoryFailureMessage, codexHistoryFailureMetadata, withCodexHistory } from "./codex-history.js";

const id = "00000000-0000-4000-8000-000000000001";
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });
async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-test-")); roots.push(root);
  const home = path.join(root, "temporary", "provider"); await fs.mkdir(home, { recursive: true });
  await fixture(home);
  return { root, home, scope: "company:agent:task:cwd:target:grant:epoch", sessionId: null };
}
async function fixture(home: string, upper = false) {
  await fs.mkdir(path.join(home, "sessions", "2026", "11", "05"), { recursive: true });
  const rollout = path.join(home, "sessions", "2026", "11", "05", `rollout-test-${id}.jsonl`);
  await fs.writeFile(rollout, JSON.stringify({ type: "session_meta", payload: { id, history_mode: "legacy" } }) + "\n" + JSON.stringify({ type: "response_item", payload: { content: "history-canary" } }) + "\n");
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  db.exec(`CREATE TABLE ${upper ? "THREADS" : "threads"} (id TEXT PRIMARY KEY, rollout_path TEXT, history_mode TEXT, cli_version TEXT, title TEXT);`);
  db.prepare("INSERT INTO threads VALUES (?,?,?,?,?)").run(id, rollout, "legacy", "0.166.0", "original"); db.close();
  await fs.writeFile(path.join(home, "auth.json"), "credential-must-not-persist");
  await fs.writeFile(path.join(home, "config.toml"), "configuration-must-not-persist");
}
async function allFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  for (const dirent of await fs.readdir(root, { withFileTypes: true })) {
    if (dirent.isDirectory()) result.push(...await allFiles(path.join(root, dirent.name)));
    else result.push(path.join(root, dirent.name));
  }
  return result;
}
describe("managed Codex history checkpoints", () => {
  it.each(["0.166.0", "0.171.0-alpha.13.2"])("restores %s history in a replacement provider home, excluding auth/config", async (cliVersion) => {
    const input = await setup();
    const initial = new DatabaseSync(path.join(input.home, "state_5.sqlite"));
    initial.prepare("UPDATE threads SET cli_version=?").run(cliVersion);
    initial.close();
    await withCodexHistory(input, async state => { expect(state.restored).toBe(false); await state.checkpoint(id); });
    const files = await allFiles(input.root);
    const persisted = files.filter(file => !file.startsWith(path.dirname(input.home)));
    expect(persisted.some(file => /auth\.json|config\.toml/.test(file))).toBe(false);
    for (const file of persisted) expect((await fs.readFile(file)).includes(Buffer.from("credential-must-not-persist"))).toBe(false);
    await fs.rm(path.dirname(input.home), { recursive: true });
    const home = path.join(input.root, "replacement", "provider");
    await withCodexHistory({ ...input, home, sessionId: id }, async state => {
      expect(state.restored).toBe(true);
      const db = new DatabaseSync(path.join(home, "state_5.sqlite"), { readOnly: true });
      const row = db.prepare("SELECT * FROM threads WHERE id=?").get(id)!; db.close();
      expect(String(row.rollout_path).startsWith(home)).toBe(true);
      expect(row.title).toBe("original");
      expect(await fs.readFile(String(row.rollout_path), "utf8")).toContain("history-canary");
      await state.checkpoint(id);
    });
  });

  it("imports only a verified rollout and never overwrites native history", async () => {
    const input = await setup();
    await withCodexHistory(input, state => state.checkpoint(id));
    const nativeHome = path.join(input.root, "native");
    await fs.mkdir(nativeHome);
    const migrate = () => importCodexCheckpointRollout({ ...input, sessionId: id, codexHome: nativeHome });
    const rollout = await migrate();
    expect(await migrate()).toBe(rollout);
    expect(await allFiles(nativeHome)).toEqual([rollout]);
    expect(await fs.readFile(rollout, "utf8")).toContain("history-canary");
    await fs.appendFile(rollout, "new-native-turn");
    expect(await migrate()).toBe(rollout);
    expect(await fs.readFile(rollout, "utf8")).toContain("new-native-turn");
    await fs.writeFile(rollout, "divergent-thread");
    await expect(migrate()).rejects.toThrow();
    expect(await fs.readFile(rollout, "utf8")).toBe("divergent-thread");
  });

  it("retains a first failed unverified snapshot without CURRENT, auth or config, after the temporary home is removed", async () => {
    const input = await setup();
    const db = new DatabaseSync(path.join(input.home, "state_5.sqlite"));
    db.prepare("UPDATE threads SET cli_version=?").run("unsupported-version"); db.close();
    let failure: unknown;
    try { await withCodexHistory(input, state => state.checkpoint(id)); } catch (error) { failure = error; }
    expect(codexHistoryFailureMetadata(failure)).toMatchObject({ phase: "verify_snapshot", reason: "unsupported_cli_version",
      priorCheckpointExists: false, candidateRetained: true, copiedHistoryFiles: 2 });
    await fs.rm(path.dirname(input.home), { recursive: true });
    const files = await allFiles(input.root);
    expect(files.some(file => path.basename(file) === "CURRENT")).toBe(false);
    expect(files.some(file => /auth\.json|config\.toml/.test(file))).toBe(false);
    const receiptFile = files.find(file => path.basename(file) === "failure.json")!;
    expect(receiptFile).toContain("failed-generation-");
    const receipt = JSON.parse(await fs.readFile(receiptFile, "utf8"));
    expect(receipt).toMatchObject({ resumable: false, copiedHistoryFiles: 2, priorCheckpointExists: false });
    expect(JSON.stringify(receipt)).not.toContain(input.home);
    const rollout = files.find(file => file.endsWith(`-${id}.jsonl`))!;
    expect(await fs.readFile(rollout, "utf8")).toContain("history-canary");
    for (const file of files) expect((await fs.readFile(file)).includes(Buffer.from("credential-must-not-persist"))).toBe(false);
    const home = path.join(input.root, "new", "provider");
    await withCodexHistory({ ...input, home, sessionId: id }, state => {
      expect(state.restored).toBe(false);
      return Promise.resolve();
    });
  });

  it("retains copied database evidence after a rollout-copy failure and leaves prior CURRENT byte-for-byte unchanged", async () => {
    const input = await setup();
    await withCodexHistory(input, state => state.checkpoint(id));
    const pointer = (await allFiles(input.root)).find(file => path.basename(file) === "CURRENT")!;
    const before = await fs.readFile(pointer);
    const committed = path.join(path.dirname(pointer), before.toString());
    const committedFiles = await allFiles(committed);
    const original = await Promise.all(committedFiles.map(file => fs.readFile(file)));
    await fs.rm(path.join(input.home, "sessions", "2026", "11", "05", `rollout-test-${id}.jsonl`));
    let failure: unknown;
    try { await withCodexHistory(input, state => state.checkpoint(id)); } catch (error) { failure = error; }
    expect(codexHistoryFailureMetadata(failure)).toMatchObject({ phase: "copy_rollouts", reason: "missing_history_file",
      priorCheckpointExists: true, candidateRetained: true, copiedHistoryFiles: 1 });
    expect(await fs.readFile(pointer)).toEqual(before);
    expect(await Promise.all(committedFiles.map(file => fs.readFile(file)))).toEqual(original);
    const files = await allFiles(path.dirname(pointer));
    expect(files.some(file => file.includes("failed-generation-") && file.endsWith("state_5.sqlite"))).toBe(true);
  });

  it("reports no copied history for a failure before any history file was copied", async () => {
    const input = await setup();
    await fs.rm(path.join(input.home, "state_5.sqlite"));
    let failure: unknown;
    try { await withCodexHistory(input, state => state.checkpoint(id)); } catch (error) { failure = error; }
    expect(codexHistoryFailureMetadata(failure)).toMatchObject({ phase: "snapshot_databases", priorCheckpointExists: false,
      candidateRetained: true, copiedHistoryFiles: 0, copiedHistoryBytes: 0 });
    const receipt = (await allFiles(input.root)).find(file => path.basename(file) === "failure.json")!;
    expect(JSON.parse(await fs.readFile(receipt, "utf8")).copiedHistoryFiles).toBe(0);
  });

  it("never prunes an uncommitted candidate when publication, failure rename and diagnostic writing all fail", async () => {
    const input = await setup();
    await withCodexHistory(input, state => state.checkpoint(id));
    const pointer = (await allFiles(input.root)).find(file => path.basename(file) === "CURRENT")!;
    const before = await fs.readFile(pointer);
    const rename = fs.rename.bind(fs), open = fs.open.bind(fs);
    const noSpace = () => Object.assign(new Error("fixture-only"), { code: "ENOSPC" });
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (path.basename(String(to)) === "CURRENT" || path.basename(String(to)).startsWith("failed-generation-")) throw noSpace();
      return rename(from, to);
    });
    const openSpy = vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (path.basename(String(args[0])) === "failure.json") throw noSpace();
      return open(...args);
    });
    let failure: unknown;
    try { await withCodexHistory(input, state => state.checkpoint(id)); } catch (error) { failure = error; }
    finally { renameSpy.mockRestore(); openSpy.mockRestore(); }
    expect(codexHistoryFailureMetadata(failure)).toMatchObject({ phase: "publish_checkpoint", reason: "storage_full",
      priorCheckpointExists: true, candidateRetained: true, copiedHistoryFiles: 2 });
    expect(await fs.readFile(pointer)).toEqual(before);
    const candidates = (await fs.readdir(path.dirname(pointer))).filter(name => name.startsWith("generation-") && name !== before.toString());
    expect(candidates).toHaveLength(1);
    const retained = path.join(path.dirname(pointer), candidates[0]!);
    await expect(fs.stat(path.join(retained, "published.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await withCodexHistory(input, state => state.checkpoint(id));
    await withCodexHistory(input, state => state.checkpoint(id));
    expect(await fs.readFile(path.join(retained, "sessions", "2026", "11", "05", `rollout-test-${id}.jsonl`), "utf8")).toContain("history-canary");
  });

  it("never claims a prior checkpoint or copied history when neither was confirmed", () => {
    const failure = { ...codexHistoryFailureMetadata(new Error("private-error /secret/path")),
      priorCheckpointExists: false, candidateRetained: true, copiedHistoryFiles: 0, copiedHistoryBytes: 0 };
    expect(codexHistoryFailureMessage(failure)).toContain("No earlier provider checkpoint exists");
    expect(codexHistoryFailureMessage(failure)).toContain("No copied history could be confirmed");
    expect(codexHistoryFailureMessage(failure)).not.toContain("history copy is retained");
    expect(JSON.stringify(codexHistoryFailureMetadata(new Error("private-error /secret/path")))).not.toContain("secret");
    expect(codexHistoryFailureMessage({ ...failure, priorCheckpointExists: true, copiedHistoryFiles: 1, copiedHistoryBytes: 12 }))
      .toContain("The previous checkpoint is unchanged. An unverified attempted history copy is retained");
  });

  it("does not restore on explicit fresh execution or a different scope", async () => {
    const input = await setup();
    await withCodexHistory(input, state => state.checkpoint(id));
    for (const [scope, sessionId] of [[input.scope, null], ["different-account-epoch", id]] as const) {
      const home = path.join(input.root, `new-${Math.random()}`, "provider");
      await withCodexHistory({ ...input, scope, sessionId, home }, async state => { expect(state.restored).toBe(false); expect(await fs.readdir(home)).toEqual([]); });
    }
  });

  it("preserves the old committed checkpoint when a new rollout is foreign", async () => {
    const input = await setup(); await withCodexHistory(input, state => state.checkpoint(id));
    const pointer = (await allFiles(input.root)).find(file => path.basename(file) === "CURRENT")!;
    const before = await fs.readFile(pointer, "utf8");
    const db = new DatabaseSync(path.join(input.home, "state_5.sqlite")); db.prepare("UPDATE threads SET rollout_path=?").run("/foreign/sessions/rollout.jsonl"); db.close();
    await expect(withCodexHistory(input, state => state.checkpoint(id))).rejects.toThrow();
    expect(await fs.readFile(pointer, "utf8")).toBe(before);
  });

  it("rejects a symlinked rollout ancestor and hard-linked rollout", async () => {
    for (const kind of ["ancestor", "hardlink"]) {
      const input = await setup();
      const year = path.join(input.home, "sessions", "2026");
      if (kind === "ancestor") {
        const foreign = path.join(input.root, "foreign"); await fs.rename(year, foreign); await fs.symlink(foreign, year);
      } else {
        const rollout = path.join(year, "11", "05", `rollout-test-${id}.jsonl`); await fs.link(rollout, path.join(input.root, "linked.jsonl"));
      }
      await expect(withCodexHistory(input, state => state.checkpoint(id))).rejects.toThrow();
    }
  });

  it("rejects uppercase-table triggers that could modify fields besides rollout_path", async () => {
    const input = await setup(); await fs.rm(path.join(input.home, "state_5.sqlite")); await fixture(input.home, true);
    const db = new DatabaseSync(path.join(input.home, "state_5.sqlite"));
    db.exec("CREATE TRIGGER unsafe AFTER UPDATE ON THREADS BEGIN UPDATE THREADS SET title='changed'; END;"); db.close();
    await expect(withCodexHistory(input, state => state.checkpoint(id))).rejects.toThrow();
  });

  it("serializes same-scope writers and keeps only current plus previous generations", async () => {
    const input = await setup(); const order: string[] = [];
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const first = withCodexHistory(input, async state => { order.push("first"); await hold; await state.checkpoint(id); });
    while (!order.length) await new Promise(resolve => setTimeout(resolve, 5));
    const second = withCodexHistory(input, async state => { order.push("second"); await state.checkpoint(id); });
    await new Promise(resolve => setTimeout(resolve, 30)); expect(order).toEqual(["first"]); release();
    await Promise.all([first, second]);
    await withCodexHistory(input, state => state.checkpoint(id));
    const receipts = (await allFiles(input.root)).filter(file => path.basename(file) === "receipt.json");
    expect(receipts).toHaveLength(2);
  });
});


describe("operator checkpoint verification", () => {
  it("checks hashes/schema on scratch only, preserving committed files and refusing mismatches", async () => {
    const input = await setup(); input.scope = JSON.stringify(["company", "agent", "task", input.home, [], null, "epoch"]);
    await withCodexHistory(input, async state => { await state.checkpoint(id); });
    const { createHash } = await import("node:crypto");
    const scopeId = createHash("sha256").update(input.scope).digest("hex");
    const store = path.join(input.root, scopeId), generation = await fs.readFile(path.join(store, "CURRENT"), "utf8");
    const receiptPath = path.join(store, generation, "receipt.json");
    const before = await fs.readFile(receiptPath);
    let release!: () => void, ready!: () => void;
    const entered = new Promise<void>(resolve => { ready = resolve; });
    const hold = withCodexHistory(input, async () => { ready(); await new Promise<void>(resolve => { release = resolve; }); });
    await entered;
    let verificationEntered = false;
    const waiting = withVerifiedCodexHistoryCheckpoint({ root: input.root, scopeId, scope: JSON.parse(input.scope), sessionId: id }, async () => { verificationEntered = true; });
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(verificationEntered).toBe(false);
    release(); await hold; await waiting; expect(verificationEntered).toBe(true);
    const seen = await withVerifiedCodexHistoryCheckpoint({ root: input.root, scopeId, scope: JSON.parse(input.scope), sessionId: id }, async verified => verified);
    expect(seen.scope.slice(0, 3)).toEqual(["company", "agent", "task"]);
    expect(await fs.readFile(receiptPath)).toEqual(before);
    expect(await fs.readFile(path.join(store, "CURRENT"), "utf8")).toBe(generation);
    expect((await fs.readdir(input.root)).some(name => name.startsWith(".verify-"))).toBe(false);
    await expect(withVerifiedCodexHistoryCheckpoint({ root: input.root, scopeId, scope: JSON.parse(input.scope), sessionId: "00000000-0000-4000-8000-000000000002" }, async () => true)).rejects.toThrow();
    const receipt = JSON.parse(before.toString());
    await fs.appendFile(path.join(store, generation, receipt.files[0].name), "tampered");
    await expect(withVerifiedCodexHistoryCheckpoint({ root: input.root, scopeId, scope: JSON.parse(input.scope), sessionId: id }, async () => true)).rejects.toThrow();
    const absent = "b".repeat(64);
    await expect(withVerifiedCodexHistoryCheckpoint({ root: input.root, scopeId: absent, scope: JSON.parse(input.scope), sessionId: id }, async () => true)).rejects.toThrow();
    expect(await fs.stat(path.join(input.root, absent)).catch(() => null)).toBeNull();
  });
});
