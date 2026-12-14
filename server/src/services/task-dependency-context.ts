import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { issueRelations, issues, type Db } from "@soma-adp/db";
import { issueService } from "./issues.js";
import { hasPendingTaskDecision } from "./task-status-reconciliation.js";

type Edge = { blockerId: string; dependentId: string };

export function analyzeTaskDependencies(nodeIds: readonly string[], edges: readonly Edge[]) {
  const dependents = new Map(nodeIds.map(id => [id, [] as string[]]));
  for (const { blockerId, dependentId } of edges) {
    if (dependents.has(dependentId)) dependents.get(blockerId)?.push(dependentId);
  }
  const active = new Map<string, number>();
  const path: string[] = [];
  const longestFrom = new Map<string, string[]>();
  const cycles: string[][] = [];
  function visit(id: string): string[] {
    const cycleStart = active.get(id);
    if (cycleStart !== undefined) {
      cycles.push([...path.slice(cycleStart), id]);
      return [];
    }
    const previous = longestFrom.get(id);
    if (previous) return previous;
    active.set(id, path.length);
    path.push(id);
    let suffix: string[] = [];
    for (const dependentId of dependents.get(id) ?? []) {
      const candidate = visit(dependentId);
      if (candidate.length > suffix.length) suffix = candidate;
    }
    path.pop();
    active.delete(id);
    const chain = [id, ...suffix];
    longestFrom.set(id, chain);
    return chain;
  }
  let longestChain: string[] = [];
  for (const id of nodeIds) {
    const chain = visit(id);
    if (chain.length > longestChain.length) longestChain = chain;
  }
  return { cycles, longestChain: cycles.length ? null : longestChain };
}

const TASK_LIMIT = 16;
const EDGE_LIMIT = 126;
const GRAPH_DEPTH = 5;

export async function getTaskDependencyContext(input: {
  db: Db;
  companyId: string;
  issueId: string;
  impactIssueId?: string;
}) {
  const { db, companyId, issueId } = input;
  const impactIssueId = input.impactIssueId ?? issueId;
  const source = alias(issues, "blocker");
  const target = alias(issues, "dependent");
  const [children, directEdges] = await Promise.all([
    db.select({
      id: issues.id,
      label: issues.identifier,
      title: issues.title,
      status: issues.status,
      assigneeAgentId: issues.assigneeAgentId,
    }).from(issues).where(and(
      eq(issues.companyId, companyId),
      eq(issues.parentId, issueId),
      isNull(issues.hiddenAt),
      isNull(issues.harnessKind),
      isNull(issues.conversationAgentId),
    )).orderBy(asc(issues.createdAt), asc(issues.id)).limit(TASK_LIMIT + 1),
    db.select({
      blockerId: issueRelations.issueId,
      dependentId: issueRelations.relatedIssueId,
      label: target.identifier,
      title: target.title,
      status: target.status,
      assigneeAgentId: target.assigneeAgentId,
    }).from(issueRelations).innerJoin(source, and(
      eq(source.id, issueRelations.issueId),
      eq(source.companyId, companyId),
      isNull(source.hiddenAt),
      isNull(source.harnessKind),
    )).innerJoin(target, and(
      eq(target.id, issueRelations.relatedIssueId),
      eq(target.companyId, companyId),
      isNull(target.hiddenAt),
      isNull(target.harnessKind),
      isNull(target.conversationAgentId),
    )).where(and(
      eq(issueRelations.companyId, companyId),
      eq(issueRelations.type, "blocks"),
      eq(issueRelations.issueId, impactIssueId),
    )).orderBy(asc(target.createdAt), asc(target.id)).limit(TASK_LIMIT + 1),
  ]);
  const candidates = new Map(children.slice(0, TASK_LIMIT).map(child => [child.id, child]));
  for (const edge of directEdges.slice(0, TASK_LIMIT)) {
    candidates.set(edge.dependentId, { ...edge, id: edge.dependentId });
  }
  const actionable = [...candidates.values()].filter(task =>
    task.assigneeAgentId && (task.status === "up_next" || task.status === "blocked"));
  const readiness = await issueService(db).listDependencyReadiness(
    companyId, [issueId, impactIssueId, ...actionable.map(task => task.id)],
  );
  const blockerIds = [...new Set([...readiness.values()].flatMap(state => state.blockerIssueIds))];
  const [visibleBlockers, pendingDecision, summaries] = await Promise.all([
    blockerIds.length === 0 ? [] : db.select({ id: issues.id }).from(issues).where(and(
      eq(issues.companyId, companyId),
      inArray(issues.id, blockerIds),
      isNull(issues.hiddenAt),
      isNull(issues.harnessKind),
      isNull(issues.conversationAgentId),
    )),
    hasPendingTaskDecision(db, companyId, issueId, null),
    Promise.all(actionable.map(async task => {
      const state = readiness.get(task.id);
      const pendingDecision = await hasPendingTaskDecision(db, companyId, task.id, null);
      return {
        id: task.id,
        label: task.label ?? task.title,
        ready: state?.isDependencyReady === true && !pendingDecision &&
          (task.status === "up_next" || state.blockerIssueIds.length > 0),
        waitingOn: state?.unresolvedBlockerIssueIds ?? [],
        waitingForWorkspace: state?.pendingFinalizeBlockerIssueIds ?? [],
        pendingDecision,
      };
    })),
  ]);
  const visibleBlockerIds = new Set(visibleBlockers.map(blocker => blocker.id));
  const visible = (ids: string[]) => ids.filter(id => visibleBlockerIds.has(id));
  const waitingOn = readiness.get(issueId)?.unresolvedBlockerIssueIds ?? [];
  const waitingForWorkspace = readiness.get(issueId)?.pendingFinalizeBlockerIssueIds ?? [];
  const dependentIds = new Set(directEdges.map(edge => edge.dependentId));
  const wouldUnlock = summaries.filter(task =>
    dependentIds.has(task.id) &&
    !task.pendingDecision &&
    task.waitingOn.length === 1 &&
    task.waitingOn[0] === impactIssueId);
  return {
    prerequisites: visible([...new Set([issueId, impactIssueId].flatMap(id => readiness.get(id)?.blockerIssueIds ?? []))]),
    waitingOn: visible(waitingOn),
    waitingForWorkspace: visible(waitingForWorkspace),
    pendingDecision,
    canStart: summaries.filter(task => task.ready && children.some(child => child.id === task.id)),
    held: summaries.filter(task => !task.ready).map(task => ({
      ...task,
      waitingOn: visible(task.waitingOn),
      waitingForWorkspace: visible(task.waitingForWorkspace),
    })),
    wouldUnlock,
    truncated: children.length > TASK_LIMIT || directEdges.length > TASK_LIMIT,
  };
}

export async function readTaskDependencyDiagnostics(input: {
  db: Db;
  companyId: string;
  issueId: string;
}) {
  const { db, companyId, issueId } = input;
  const source = alias(issues, "blocker");
  const target = alias(issues, "dependent");
  const children = await db.select({ id: issues.id }).from(issues).where(and(
    eq(issues.companyId, companyId),
    eq(issues.parentId, issueId),
    isNull(issues.hiddenAt),
    isNull(issues.harnessKind),
    isNull(issues.conversationAgentId),
  )).orderBy(asc(issues.createdAt), asc(issues.id)).limit(TASK_LIMIT + 1);
  const nodeIds = new Set([issueId, ...children.slice(0, TASK_LIMIT).map(child => child.id)]);
  const edges = new Map<string, Edge>();
  let frontier = [...nodeIds];
  for (let depth = 0; depth < GRAPH_DEPTH && frontier.length && edges.size < EDGE_LIMIT; depth += 1) {
    const rows = await db.select({
      blockerId: issueRelations.issueId,
      dependentId: issueRelations.relatedIssueId,
    }).from(issueRelations).innerJoin(source, and(
      eq(source.id, issueRelations.issueId),
      eq(source.companyId, companyId),
      isNull(source.hiddenAt),
      isNull(source.harnessKind),
      isNull(source.conversationAgentId),
    )).innerJoin(target, and(
      eq(target.id, issueRelations.relatedIssueId),
      eq(target.companyId, companyId),
      isNull(target.hiddenAt),
      isNull(target.harnessKind),
      isNull(target.conversationAgentId),
    )).where(and(
      eq(issueRelations.companyId, companyId),
      eq(issueRelations.type, "blocks"),
      or(inArray(issueRelations.issueId, frontier), inArray(issueRelations.relatedIssueId, frontier)),
    )).orderBy(asc(issueRelations.id)).limit(EDGE_LIMIT + 1);
    frontier = [];
    for (const edge of rows) {
      if (edges.size >= EDGE_LIMIT) break;
      edges.set(`${edge.blockerId}:${edge.dependentId}`, edge);
      for (const id of [edge.blockerId, edge.dependentId]) {
        if (nodeIds.has(id)) continue;
        nodeIds.add(id);
        frontier.push(id);
      }
    }
  }
  return {
    ...analyzeTaskDependencies([...nodeIds], [...edges.values()]),
    truncated: children.length > TASK_LIMIT || edges.size >= EDGE_LIMIT || frontier.length > 0,
  };
}
