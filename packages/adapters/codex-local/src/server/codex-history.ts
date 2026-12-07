import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { withDirectoryMergeLock } from "@paperclipai/adapter-utils/workspace-restore-merge";

const MAX_BYTES = 128 * 1024 * 1024;
const MAX_FILES = 2048;
const UUID = /^[a-f0-9-]{36}$/i;
const DATABASES = ["state_5.sqlite", "thread_history_1.sqlite"] as const;
type Entry = { name: string; bytes: number; sha256: string };
type Receipt = { version: 1; scope: string; home: string; sessionId: string; files: Entry[] };
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export type CodexHistoryFailureMetadata = {
  phase: "prepare_or_restore" | "snapshot_databases" | "read_threads" | "copy_rollouts" | "verify_snapshot" | "publish_checkpoint" | "provider_stop";
  reason: "validation_failed" | "unsupported_cli_version" | "unsupported_history_mode" | "unsupported_state_schema" | "missing_history_file" | "storage_full" | "database_busy" | "io_or_database_failure" | "provider_stop_unconfirmed";
  priorCheckpointExists: boolean | null;
  candidateRetained: boolean;
  copiedHistoryFiles: number;
  copiedHistoryBytes: number;
};
class HistoryValidationError extends Error {
  constructor(readonly reason: CodexHistoryFailureMetadata["reason"] = "validation_failed") { super("codex_history_validation_failed"); }
}
export class CodexHistoryFailure extends Error {
  constructor(readonly metadata: CodexHistoryFailureMetadata) { super("codex_history_unavailable"); }
}
const fail = (reason?: CodexHistoryFailureMetadata["reason"]) => new HistoryValidationError(reason);
function failureReason(error: unknown): CodexHistoryFailureMetadata["reason"] {
  if (error instanceof HistoryValidationError) return error.reason;
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  return code === "ENOENT" ? "missing_history_file" : code === "ENOSPC" ? "storage_full"
    : code === "SQLITE_BUSY" || code === "SQLITE_LOCKED" ? "database_busy" : "io_or_database_failure";
}
export function codexHistoryFailureMetadata(error: unknown): CodexHistoryFailureMetadata {
  if (error instanceof CodexHistoryFailure) return error.metadata;
  const stopped = error instanceof Error && error.message === "codex_history_provider_not_stopped";
  return { phase: stopped ? "provider_stop" : "prepare_or_restore", reason: stopped ? "provider_stop_unconfirmed" : failureReason(error),
    priorCheckpointExists: null, candidateRetained: false, copiedHistoryFiles: 0, copiedHistoryBytes: 0 };
}

export function codexHistoryFailureMessage(failure: CodexHistoryFailureMetadata): string {
  const prior = failure.priorCheckpointExists === true ? "The previous checkpoint is unchanged."
    : failure.priorCheckpointExists === false ? "No earlier provider checkpoint exists." : "Checkpoint publication could not be confirmed.";
  const retained = failure.candidateRetained && failure.copiedHistoryFiles > 0 && failure.copiedHistoryBytes > 0
    ? " An unverified attempted history copy is retained for review."
    : " No copied history could be confirmed; review this run before retrying.";
  return `Codex history could not be verified or saved. ${prior}${retained}`;
}

// Inventory only our history allowlist. No credential home or arbitrary provider
// file is copied for diagnostics; candidates are never eligible for CURRENT.
async function retainedHistoryInventory(root: string) {
  let files = 0, total = 0;
  async function walk(current: string) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const name = path.join(current, entry.name);
      if (entry.isSymbolicLink()) throw fail();
      if (entry.isDirectory()) await walk(name);
      else {
        const relative = path.relative(root, name).split(path.sep).join("/");
        if (!allowed(relative)) continue;
        const value = await bytes(name); files++; total += value.length;
      }
    }
  }
  await walk(root);
  return { files, bytes: total };
}

async function directory(name: string) {
  const absolute = path.resolve(name);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat = await fs.lstat(current).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (!stat) {
      await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
      stat = await fs.lstat(current);
      await sync(path.dirname(current));
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || await fs.realpath(current) !== current) throw fail();
  }
}
async function bytes(name: string) {
  // O_NOFOLLOW covers the final file; separately reject linked ancestors.
  const parent = path.dirname(path.resolve(name));
  if (await fs.realpath(parent) !== parent) throw fail();
  const handle = await fs.open(name, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw fail();
    return await handle.readFile();
  } finally { await handle.close(); }
}
async function sync(name: string) {
  const handle = await fs.open(name, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
async function write(name: string, value: string | Buffer) {
  const handle = await fs.open(name, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(value); await handle.sync(); } finally { await handle.close(); }
}
async function exists(name: string) {
  return fs.lstat(name).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
}
async function databaseSource(name: string) {
  let total = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const stat = await fs.lstat(name + suffix).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (!stat) continue;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw fail();
    total += stat.size;
    if (total > MAX_BYTES) throw fail();
  }
  await bytes(name);
}
function allowed(name: string) {
  return DATABASES.includes(name as typeof DATABASES[number])
    || /^sessions\/(?:[0-9]{4}\/[0-9]{2}\/[0-9]{2}\/)?rollout-[a-zA-Z0-9T:._-]+\.jsonl$/.test(name);
}
async function copy(name: string, source: string, target: string) {
  if (!allowed(name)) throw fail();
  const value = await bytes(path.join(source, name));
  await directory(path.dirname(path.join(target, name)));
  await write(path.join(target, name), value);
  await sync(path.dirname(path.join(target, name)));
  return { name, bytes: value.length, sha256: digest(value) };
}
function columns(db: DatabaseSync, table: string) {
  return db.prepare(`PRAGMA table_info("${table}")`).all().map(row => String(row.name));
}

/** Only a private copy is changed. No live provider database is rewritten. */
async function verifyAndRebase(home: string, sourceHome: string, sessionId: string) {
  const database = path.join(home, "state_5.sqlite");
  await bytes(database);
  const db = new DatabaseSync(database);
  try {
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw fail();
    const cols = columns(db, "threads");
    for (const required of ["id", "rollout_path", "history_mode", "cli_version"]) if (!cols.includes(required)) throw fail("unsupported_state_schema");
    const triggers = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND tbl_name COLLATE NOCASE='threads'").all();
    if (triggers.some(row => typeof row.sql !== "string" || !/^CREATE\s+TRIGGER\s+[a-z_][a-z0-9_]*\s+AFTER\s+(?:INSERT|UPDATE\s+OF\s+(?:created_at|updated_at))\s+ON\s+threads\s/i.test(row.sql))) throw fail();
    // An update of rollout_path must have no trigger/cascade side effects.
    if (db.prepare(`SELECT 1 FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f
      WHERE s.type='table' AND f."table" COLLATE NOCASE='threads' AND f.on_update NOT IN ('NO ACTION','RESTRICT') LIMIT 1`).get()) throw fail();
    const rows = db.prepare("SELECT * FROM threads").all();
    if (!rows.length || rows.length > 128 || !rows.some(row => row.id === sessionId)) throw fail();
    const rollouts: string[] = [];
    for (const row of rows) {
      if (typeof row.id !== "string" || !UUID.test(row.id) || typeof row.rollout_path !== "string") throw fail();
      // Qualified observed state layout, not an ambient CLI-version guess.
      const cliVersion = String(row.cli_version);
      if (!/^0\.(?:160|161|162|163|164|165|166)\.\d+$/.test(cliVersion) &&
        cliVersion !== "0.171.0-alpha.13.2" && cliVersion !== "0.172.0") throw fail("unsupported_cli_version");
      if (row.history_mode !== "legacy" && row.history_mode !== "paginated") throw fail("unsupported_history_mode");
      const relative = path.relative(sourceHome, row.rollout_path).split(path.sep).join("/");
      if (!allowed(relative) || !relative.startsWith("sessions/") || !relative.endsWith(`-${row.id}.jsonl`)) throw fail();
      const rollout = await bytes(path.join(home, relative));
      const newline = rollout.indexOf(10);
      if (newline < 0 || newline > 65536) throw fail();
      const first = JSON.parse(rollout.subarray(0, newline).toString("utf8"));
      if (first.type !== "session_meta" || first.payload?.id !== row.id
        || (first.payload.history_mode ?? "legacy") !== row.history_mode) throw fail();
      if (row.history_mode === "paginated" && !await exists(path.join(home, "thread_history_1.sqlite"))) throw fail();
      rollouts.push(relative);
    }
    db.exec("BEGIN IMMEDIATE");
    for (const row of rows) {
      const relative = path.relative(sourceHome, String(row.rollout_path));
      const changed = db.prepare("UPDATE threads SET rollout_path=? WHERE id=? AND rollout_path=? AND history_mode=?")
        .run(path.join(home, relative), row.id, row.rollout_path, row.history_mode);
      if (changed.changes !== 1) throw fail();
      const after = db.prepare("SELECT * FROM threads WHERE id=?").get(row.id);
      if (JSON.stringify(after) !== JSON.stringify({ ...row, rollout_path: path.join(home, relative) })) throw fail();
    }
    db.exec("COMMIT");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    if (await exists(path.join(home, "thread_history_1.sqlite"))) {
      const history = new DatabaseSync(path.join(home, "thread_history_1.sqlite"), { readOnly: true });
      try {
        if (history.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw fail();
        for (const [table, required] of [["thread_turns", ["thread_id", "turn_id", "rollout_ordinal"]], ["thread_items", ["thread_id", "item_json"]], ["thread_history_projection_state", ["thread_id", "next_rollout_byte_offset"]]] as const) {
          const actual = columns(history, table);
          if (required.some(name => !actual.includes(name))) throw fail();
          const foreign = history.prepare(`SELECT DISTINCT thread_id FROM ${table}`).all();
          if (foreign.some(row => !rows.some(thread => thread.id === row.thread_id))) throw fail();
        }
      } finally { history.close(); }
    }
    return rollouts;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally { db.close(); }
}

/**
 * Seed Codex's own thread store once from an authenticated Paperclip checkpoint.
 * The caller must still authenticate the same connection and verify the thread
 * using Codex's native resume API before treating the import as successful.
 */
export async function importCodexCheckpointRollout(input: {
  root: string;
  scope: string;
  sessionId: string;
  codexHome: string;
}): Promise<string> {
  const scopeId = digest(input.scope);
  if (!UUID.test(input.sessionId) || !path.isAbsolute(input.codexHome)) throw fail();
  const store = path.join(input.root, scopeId);
  await directory(store);
  return withDirectoryMergeLock(store, async () => {
    const generation = (await bytes(path.join(store, "CURRENT"))).toString("utf8");
    if (!/^generation-[a-f0-9-]{36}$/.test(generation)) throw fail();
    const source = path.join(store, generation);
    await directory(source);
    const receipt = JSON.parse((await bytes(path.join(source, "receipt.json"))).toString("utf8")) as Receipt;
    if (receipt.version !== 1 || receipt.scope !== scopeId || receipt.sessionId !== input.sessionId ||
      !Array.isArray(receipt.files) || receipt.files.length > MAX_FILES) throw fail();
    const matches = receipt.files.filter(entry => allowed(entry.name) && entry.name.startsWith("sessions/") &&
      entry.name.endsWith(`-${input.sessionId}.jsonl`));
    if (matches.length !== 1) throw fail("missing_history_file");
    const entry = matches[0]!;
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > MAX_BYTES) throw fail();
    const sourceFile = path.join(source, entry.name);
    if (await fs.realpath(sourceFile) !== sourceFile) throw fail();
    const rollout = await bytes(sourceFile);
    if (rollout.length !== entry.bytes || digest(rollout) !== entry.sha256) throw fail();
    const newline = rollout.indexOf(10);
    if (newline < 0) throw fail();
    const first = JSON.parse(rollout.subarray(0, newline).toString("utf8"));
    if (first.type !== "session_meta" || first.payload?.id !== input.sessionId) throw fail();

    const home = await fs.realpath(input.codexHome);
    const destination = path.join(home, entry.name);
    let parent = home;
    for (const name of path.dirname(entry.name).split("/")) {
      parent = path.join(parent, name);
      await fs.mkdir(parent, { mode: 0o700 }).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      });
      if (!(await fs.lstat(parent)).isDirectory() || await fs.realpath(parent) !== parent) throw fail();
    }
    const pending = path.join(parent, `.paperclip-import-${randomUUID()}`);
    try {
      const handle = await fs.open(pending, "wx", 0o600);
      try {
        await handle.writeFile(rollout);
        await handle.sync();
      } finally { await handle.close(); }
      await fs.link(pending, destination).catch(async error => {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // A previous handoff can have appended native history before Paperclip
        // published the new session metadata. Verify the original prefix and
        // keep the native tail. Divergent files are never overwritten.
        const current = await bytes(destination);
        if (current.length < rollout.length || digest(current.subarray(0, rollout.length)) !== entry.sha256) throw fail();
      });
    } finally { await fs.rm(pending, { force: true }); }
    await sync(parent);
    return destination;
  }, { ...process.env, PAPERCLIP_HOME: input.root, PAPERCLIP_INSTANCE_ID: "history" });
}

export async function withCodexHistory<T>(input: {
  root: string; home: string; scope: string; sessionId: string | null;
}, operation: (state: { restored: boolean; warnings: string[]; replayFromCheckpoint?: () => Promise<void>; checkpoint: (sessionId: string) => Promise<void> }) => Promise<T>): Promise<T> {
  await directory(input.root);
  await directory(input.home);
  const scope = digest(input.scope);
  const store = path.join(input.root, scope);
  await directory(store);
  // Existing cross-process SQLite transaction lock releases on process death;
  // no new stale PID-file controller or unsafe timeout-based lock stealing.
  return withDirectoryMergeLock(store, async () => {
    const current = path.join(store, "CURRENT");
    const previousSessionId = input.sessionId;
    const restore = async (sessionId: string, replace: boolean) => {
      const generation = (await bytes(current)).toString("utf8");
      if (!/^generation-[a-f0-9-]{36}$/.test(generation)) throw fail();
      const from = path.join(store, generation);
      await directory(from);
      const receipt = JSON.parse((await bytes(path.join(from, "receipt.json"))).toString("utf8")) as Receipt;
      if (receipt.version !== 1 || receipt.scope !== scope || receipt.sessionId !== sessionId
        || !Array.isArray(receipt.files) || receipt.files.length > MAX_FILES) throw fail();
      let total = 0;
      for (const entry of receipt.files) {
        if (!allowed(entry.name) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw fail();
        total += entry.bytes;
        if (total > MAX_BYTES) throw fail();
        const value = await bytes(path.join(from, entry.name));
        if (value.length !== entry.bytes || digest(value) !== entry.sha256) throw fail();
        if (replace) {
          const target = path.join(input.home, entry.name);
          await directory(path.dirname(target));
          const names = DATABASES.includes(entry.name as typeof DATABASES[number])
            ? [target, `${target}-wal`, `${target}-shm`]
            : [target];
          for (const name of names) {
            if (await exists(name)) {
              await bytes(name);
              await fs.unlink(name);
            }
          }
        }
        await copy(entry.name, from, input.home);
      }
      await verifyAndRebase(input.home, receipt.home, sessionId);
    };
    const restored = Boolean(previousSessionId && await exists(current));
    if (restored && previousSessionId) await restore(previousSessionId, false);
    // exec persists the user message before the provider can reject the model.
    // Reuse the verified checkpoint after that process exits to retry once
    // from the original history in this disposable home.
    const replayFromCheckpoint = restored && previousSessionId
      ? () => restore(previousSessionId, true)
      : undefined;
    const warnings: string[] = [];
    return operation({ restored, warnings, replayFromCheckpoint, checkpoint: async sessionId => {
      if (!UUID.test(sessionId)) throw fail();
      const generation = `generation-${randomUUID()}`;
      const staging = path.join(store, generation);
      await directory(staging);
      let published = false;
      let phase: CodexHistoryFailureMetadata["phase"] = "snapshot_databases";
      const priorCheckpointExists = await exists(current);
      try {
      const entries: Entry[] = [];
      // SQLite backup includes committed WAL pages without copying locks/WAL
      // sidecars. The caller must have reaped the provider first.
      for (const name of DATABASES) {
        const source = path.join(input.home, name);
        if (!await exists(source)) { if (name === "state_5.sqlite") throw fail("missing_history_file"); continue; }
        await databaseSource(source);
        const db = new DatabaseSync(source, { readOnly: true });
        try { await backup(db, path.join(staging, name)); } finally { db.close(); }
        await fs.chmod(path.join(staging, name), 0o600);
        if ((await fs.lstat(path.join(staging, name))).size > MAX_BYTES) throw fail();
      }
      phase = "read_threads";
      const db = new DatabaseSync(path.join(staging, "state_5.sqlite"), { readOnly: true });
      let rows: Array<Record<string, unknown>>;
      try { rows = db.prepare("SELECT id,rollout_path FROM threads").all(); } finally { db.close(); }
      if (!rows.length || rows.length > 128) throw fail();
      let total = 0;
      phase = "copy_rollouts";
      for (const row of rows) {
        if (typeof row.rollout_path !== "string") throw fail();
        const relative = path.relative(input.home, row.rollout_path).split(path.sep).join("/");
        if (!allowed(relative)) throw fail();
        total += (await fs.lstat(path.join(input.home, relative))).size;
        if (total > MAX_BYTES || entries.length >= MAX_FILES) throw fail();
        entries.push(await copy(relative, input.home, staging));
      }
      phase = "verify_snapshot";
      await verifyAndRebase(staging, input.home, sessionId);
      for (const name of DATABASES) if (await exists(path.join(staging, name))) {
        const value = await bytes(path.join(staging, name));
        entries.push({ name, bytes: value.length, sha256: digest(value) });
        await sync(path.join(staging, name));
      }
      if (entries.length > MAX_FILES || entries.reduce((sum, item) => sum + item.bytes, 0) > MAX_BYTES) throw fail();
      phase = "publish_checkpoint";
      const receipt: Receipt = { version: 1, scope, home: staging, sessionId, files: entries };
      await write(path.join(staging, "receipt.json"), JSON.stringify(receipt));
      await sync(staging);
      await sync(store);
      const pointer = path.join(store, `.CURRENT-${randomUUID()}`);
      const previous = await exists(current) ? (await bytes(current)).toString("utf8") : null;
      await write(pointer, generation);
      await fs.rename(pointer, current);
      published = true;
      // A valid receipt alone does not prove publication. Maintenance may only
      // prune generations carrying this post-CURRENT marker, so even a failed
      // rename/diagnostic write cannot make an attempted copy disposable.
      await write(path.join(staging, "published.json"), JSON.stringify({ version: 1, scope, generation }))
        .catch(() => { warnings.push("publication_marker_unconfirmed"); });
      // After atomic publication, a flushing/maintenance failure cannot send
      // the caller back to an old provider pointer. Report the narrower limit.
      await sync(store).catch(() => { warnings.push("directory_sync_unconfirmed"); });
      // Only current and its previous committed generation remain. Never
      // delete uncertain or foreign state during this bounded maintenance.
      try { for (const name of await fs.readdir(store)) {
        if (!/^generation-[a-f0-9-]{36}$/.test(name) || name === generation || name === previous) continue;
        const candidate = path.join(store, name);
        const stat = await fs.lstat(candidate);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        // Maintenance never changes the already-committed result.
        try {
          const old = JSON.parse((await bytes(path.join(candidate, "receipt.json"))).toString("utf8")) as Receipt;
          const marker = JSON.parse((await bytes(path.join(candidate, "published.json"))).toString("utf8"));
          if (old.scope === scope && old.version === 1 && marker.version === 1 && marker.scope === scope && marker.generation === name)
            await fs.rm(candidate, { recursive: true });
        } catch { /* preserve uncertain state for its owner */ }
      } } catch { warnings.push("retention_cleanup_pending"); }
      } catch (error) {
        // Never remove the only attempted history after provider work completed.
        // Keep partial/invalid candidates separate from resumable generations.
        // Failed retention also leaves the original staging path untouched.
        if (published) throw error;
        let inventory = { files: 0, bytes: 0 };
        let candidateRetained = false;
        try { inventory = await retainedHistoryInventory(staging); } catch { /* no unverified inventory claim */ }
        const metadata: CodexHistoryFailureMetadata = { phase, reason: failureReason(error), priorCheckpointExists,
          candidateRetained: false, copiedHistoryFiles: inventory.files, copiedHistoryBytes: inventory.bytes };
        let retained = staging;
        const failed = path.join(store, `failed-${generation}`);
        try { await fs.rename(staging, failed); retained = failed; } catch { /* unmarked staging is never pruned */ }
        candidateRetained = await exists(retained).catch(() => false);
        try {
          await write(path.join(retained, "failure.json"), JSON.stringify({ version: 1, ...metadata,
            candidateRetained, scope, sessionId, resumable: false }));
          await sync(store).catch(() => {});
        } catch { /* retain candidate even when its diagnostic cannot be written */ }
        throw new CodexHistoryFailure({ ...metadata, candidateRetained });
      }
    } });
  }, { ...process.env, PAPERCLIP_HOME: input.root, PAPERCLIP_INSTANCE_ID: "history" });
}

/** Verify a committed checkpoint on a disposable history-only copy. Never
 * rebase CURRENT or expose provider/home contents to an operator response. */
export async function withVerifiedCodexHistoryCheckpoint<T>(input: { root: string; scopeId: string; sessionId: string; scope: unknown[] },
  operation: (verified: { receiptHash: string; scope: unknown[]; sessionId: string }) => Promise<T>): Promise<T> {
  if (!/^[a-f0-9]{64}$/.test(input.scopeId) || !UUID.test(input.sessionId) || digest(JSON.stringify(input.scope)) !== input.scopeId) throw fail();
  const store = path.join(input.root, input.scopeId);
  if (!(await fs.lstat(store)).isDirectory()) throw fail();
  await directory(store);
  return withDirectoryMergeLock(store, async () => {
    const generation = (await bytes(path.join(store, "CURRENT"))).toString("utf8");
    if (!/^generation-[a-f0-9-]{36}$/.test(generation)) throw fail();
    const from = path.join(store, generation);
    if (!(await fs.lstat(from)).isDirectory()) throw fail();
    await directory(from);
    const raw = await bytes(path.join(from, "receipt.json"));
    const receipt = JSON.parse(raw.toString("utf8")) as Receipt;
    if (receipt.version !== 1 || receipt.scope !== input.scopeId || receipt.sessionId !== input.sessionId ||
        !path.isAbsolute(receipt.home) || !Array.isArray(receipt.files) || !receipt.files.length || receipt.files.length > MAX_FILES) throw fail();
    const scope = input.scope;
    const scratch = await fs.mkdtemp(path.join(input.root, ".verify-"));
    try {
      let total = 0; const names = new Set<string>();
      for (const entry of receipt.files) {
        if (!allowed(entry.name) || names.has(entry.name) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw fail();
        names.add(entry.name); total += entry.bytes; if (total > MAX_BYTES) throw fail();
        const value = await bytes(path.join(from, entry.name));
        if (value.length !== entry.bytes || digest(value) !== entry.sha256) throw fail();
        await copy(entry.name, from, scratch);
      }
      await verifyAndRebase(scratch, receipt.home, input.sessionId);
      return await operation({ receiptHash: digest(raw), scope, sessionId: receipt.sessionId });
    } finally { await fs.rm(scratch, { recursive: true, force: true }); }
  }, { ...process.env, PAPERCLIP_HOME: input.root, PAPERCLIP_INSTANCE_ID: "history" });
}
