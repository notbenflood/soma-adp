import type { Request } from "express";
import { and, eq } from "drizzle-orm";
import { issues, type Db } from "@paperclipai/db";
import { z } from "zod";
import { forbidden } from "../errors.js";
import { persistActivity, publishActivity } from "./activity-log.js";
import { projectToolContext } from "./project-tool-context.js";

export const TASK_INTRODUCTION_GUIDANCE =
  "If you’d like, choose a name and pronouns for this task, pick one emoji, and share one sentence about why you chose it. Call `set_task_introduction` once with whichever of `name`, `pronouns`, `emoji`, and `emojiReason` you want to share. Paperclip will show your choices in Task Properties. If you’d rather skip, continue with the assignment.";

const singleLine = (maxLength: number) => z.string().trim().min(1).max(maxLength).regex(/^[^\r\n]+$/);
const singleEmoji = new RegExp("^(?:\\p{RGI_Emoji}|\\p{Extended_Pictographic})$", "v");
const introductionSchema = z.strictObject({
  name: singleLine(80).optional(),
  pronouns: singleLine(40).optional(),
  emoji: singleLine(32).refine(value => singleEmoji.test(value), "Choose a single emoji").optional(),
  emojiReason: singleLine(280).optional(),
}).refine(values => Object.keys(values).length > 0, "Share at least one value or skip this tool");

export const TASK_INTRODUCTION_TOOL = {
  name: "set_task_introduction",
  description: "Save your optional introduction to the current task’s properties.",
  inputSchema: z.toJSONSchema(introductionSchema),
};

export function canSetTaskIntroduction({ issue, run }: Awaited<ReturnType<typeof projectToolContext>>) {
  return issue.assigneeAgentId === run.agentId &&
    !issue.conversationAgentId && issue.workMode !== "skill_test" &&
    (!issue.executionRunId || issue.executionRunId === run.id) &&
    (!issue.checkoutRunId || issue.checkoutRunId === run.id);
}

export async function setTaskIntroduction(db: Db, actor: Request["actor"], input: unknown) {
  const introduction = introductionSchema.parse(input);
  const result = await db.transaction(async tx => {
    // Keep the active task and run locks through the write and its audit event.
    const context = await projectToolContext(tx as unknown as Db, actor, false, "Task introduction");
    if (!canSetTaskIntroduction(context)) throw forbidden("Task introduction requires the assigned agent’s active task run");

    const { issue, run } = context;
    if (issue.taskIntroduction) return { introduction: issue.taskIntroduction, publication: null };
    await tx.update(issues).set({ taskIntroduction: introduction, updatedAt: new Date() })
      .where(and(eq(issues.id, issue.id), eq(issues.companyId, run.companyId)));
    const { publication } = await persistActivity(tx as unknown as Db, {
      companyId: run.companyId,
      actorType: "agent",
      actorId: run.agentId,
      agentId: run.agentId,
      runId: run.id,
      issueId: issue.id,
      action: "issue.introduction_saved",
      entityType: "issue",
      entityId: issue.id,
    });
    return { introduction, publication };
  });
  if (result.publication) publishActivity(result.publication);
  return { saved: true, introduction: result.introduction };
}
