import { z } from "zod";

export const taskCheckKindSchema = z.enum(["execution", "test", "inspection"]);
export const taskCheckIndexSchema = z.number().int().min(1).max(20);
const criterionText = z.string().trim().min(1).max(500);

export const taskAcceptanceCriterionSchema = z.union([
  criterionText,
  z.object({ description: criterionText, kind: taskCheckKindSchema }).strict(),
]);

export type TaskAcceptanceCriterion = z.infer<typeof taskAcceptanceCriterionSchema>;

export type TaskCheckRequirement = {
  checkIndex: number;
  description: string;
  kind: z.infer<typeof taskCheckKindSchema> | null;
};

const outcome = z.enum(["passed", "failed", "not_run"]);
const executedCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const taskCheckReportSchema = z.object({
  checkIndex: taskCheckIndexSchema,
  artifactRevisionId: z.string().uuid(),
  outcome,
  method: z.enum(["execution", "inspection"]).optional(),
  evidenceRevisionId: z.string().uuid().optional(),
  executedCount: executedCount.optional(),
  observation: z.string().trim().min(1).max(4_000).optional(),
}).strict();

export const taskCheckReportsSchema = z.array(taskCheckReportSchema).max(20)
  .refine(reports => new Set(reports.map(report => report.checkIndex)).size === reports.length,
    "Report each issued check once");

export type TaskCheckReport = z.infer<typeof taskCheckReportSchema>;

export type TaskCheckReview = TaskCheckRequirement & {
  state: "passed" | "missing" | "failed" | "not_run" | "zero_executed" | "wrong_revision" | "invalid_evidence";
  report: TaskCheckReport | null;
  source: "worker" | "manager" | null;
};

export type TaskAcceptanceReview = {
  artifactRevisionId: string | null;
  checks: TaskCheckReview[];
  reason?: string;
};
