import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { applyPendingMigrations, createDb, inspectMigrations } from "../../packages/db/src/index.js";
import { requireIsolatedDatabaseUrl } from "./test-database.js";

// Supply an isolated copy of the base revision's fully migrated PostgreSQL
// schema. The production migrator itself upgrades the seeded old records.
it("requires explicit classification before enforcing roles and retains existing work", async () => {
  const url = requireIsolatedDatabaseUrl(process.env.MANAGER_LOOP_LEGACY_DATABASE_URL);
  const before = await inspectMigrations(url);
  expect(before).toMatchObject({ status: "needsMigrations", reason: "pending-migrations" });
  if (before.status === "needsMigrations") expect(before.pendingMigrations).toContain("0380_gray_tattoo.sql");
  const db = createDb(url);
  const sql = db.$client;
  try {
    const preexistingColumn = await sql`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'companies' and column_name = 'investigation_manager_agent_id'`;
    expect(preexistingColumn).toEqual([]);
    const company = randomUUID();
    const ceo = randomUUID();
    const cto = randomUUID();
    const cfo = randomUUID();
    const nestedCmo = randomUUID();
    const engineer = randomUUID();
    const dot = randomUUID();
    const parent = randomUUID();
    const child = randomUUID();
    const run = randomUUID();
    const receipt = randomUUID();
    const session = randomUUID();
    const grant = randomUUID();
    await sql`insert into companies (id, name, issue_prefix) values (${company}, 'Legacy synthetic company', ${`U${company.slice(0, 6)}`})`;
    await sql`insert into agents (id, company_id, name, role, title, reports_to) values
      (${ceo}, ${company}, 'Legacy CEO', 'ceo', 'CEO', null),
      (${cto}, ${company}, 'Legacy CTO', 'cto', 'Engineering Chief', ${ceo}),
      (${cfo}, ${company}, 'Legacy CFO', 'cfo', null, null),
      (${nestedCmo}, ${company}, 'Nested legacy profile', 'cmo', 'Campaign specialist', ${cto}),
      (${engineer}, ${company}, 'Legacy Agentic Systems Engineer', 'engineer', 'Specialist', ${cto})`;
    await sql`insert into agents (id, company_id, name, role, title, reports_to, adapter_type, adapter_config)
      values (${dot}, ${company}, 'Legacy Dot', 'cto', 'Technical advisor', ${ceo}, 'paperclip_runner', '{"provider":"openai_dot"}')`;
    await sql`insert into issues (id, company_id, title, status, status_version, assignee_agent_id, parent_id) values
      (${parent}, ${company}, 'Existing engineering work', 'in_progress', 2, ${cto}, null),
      (${child}, ${company}, 'Existing result awaiting review', 'in_review', 3, ${engineer}, ${parent})`;
    await sql`insert into heartbeat_runs (id, company_id, agent_id, issue_id, status, invocation_source)
      values (${run}, ${company}, ${engineer}, ${child}, 'succeeded', 'assignment')`;
    await sql`insert into activity_log (id, company_id, actor_type, actor_id, agent_id, run_id, action, entity_type, entity_id, details)
      values (${receipt}, ${company}, 'agent', ${engineer}, ${engineer}, ${run}, 'issue.result_ready', 'issue', ${child}, jsonb_build_object('statusVersion', 3))`;
    await sql`insert into agent_task_sessions (id, company_id, agent_id, adapter_type, task_key, session_display_id, session_params_json, last_run_id)
      values (${session}, ${company}, ${engineer}, 'process', ${child}, 'synthetic-legacy-session', jsonb_build_object('sessionId', 'synthetic-legacy-session'), ${run})`;
    await sql`insert into principal_permission_grants (id, company_id, principal_type, principal_id, permission_key)
      values (${grant}, ${company}, 'agent', ${engineer}, 'tasks:assign')`;

    const snapshot = async () => ({
      issues: Array.from(await sql`select * from issues where company_id = ${company} order by id`),
      run: await sql`select * from heartbeat_runs where id = ${run}`,
      receipt: await sql`select * from activity_log where id = ${receipt}`,
      session: await sql`select * from agent_task_sessions where id = ${session}`,
      grant: await sql`select * from principal_permission_grants where id = ${grant}`,
    });
    const legacy = await snapshot();
    await expect(applyPendingMigrations(url)).rejects.toThrow(/agents_canonical_role_check/);
    expect(await inspectMigrations(url)).toMatchObject({
      status: "needsMigrations", pendingMigrations: expect.arrayContaining(["0382_outgoing_charles_xavier.sql"]),
    });
    const upgraded = await sql`select id, role, title, reports_to from agents where company_id = ${company}`;
    expect(upgraded).toHaveLength(6);
    expect(upgraded).toEqual(expect.arrayContaining([
      { id: ceo, role: "ceo", title: "CEO", reports_to: null },
      { id: cto, role: "manager", title: "Engineering Chief", reports_to: ceo },
      { id: cfo, role: "manager", title: "Chief Financial Officer", reports_to: null },
      { id: nestedCmo, role: "cmo", title: "Campaign specialist", reports_to: cto },
      { id: engineer, role: "engineer", title: "Specialist", reports_to: cto },
      { id: dot, role: "cto", title: "Technical advisor", reports_to: ceo },
    ]));
    expect(await snapshot()).toEqual(legacy);
    const [settings] = await sql`select investigation_manager_agent_id from companies where id = ${company}`;
    expect(settings?.investigation_manager_agent_id).toBeNull();
    await sql`update agents set role = 'worker' where id in (${nestedCmo}, ${engineer})`;
    await sql`update agents set role = 'advisor' where id = ${dot}`;
    await applyPendingMigrations(url);
    expect(await inspectMigrations(url)).toMatchObject({ status: "upToDate" });
    expect(await sql`select id, role, title, reports_to from agents where id in (${nestedCmo}, ${engineer}, ${dot})`)
      .toEqual(expect.arrayContaining([
        { id: nestedCmo, role: "worker", title: "Campaign specialist", reports_to: cto },
        { id: engineer, role: "worker", title: "Specialist", reports_to: cto },
        { id: dot, role: "advisor", title: "Technical advisor", reports_to: ceo },
      ]));
    await applyPendingMigrations(url);
    expect(await snapshot()).toEqual({
      ...legacy,
      issues: legacy.issues.map(task => task.id === child ? { ...task, status: "ready_for_review" } : task),
    });
  } finally {
    await sql.end({ timeout: 0 });
  }
});
