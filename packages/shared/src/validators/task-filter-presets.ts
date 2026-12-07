import { z } from "zod";

export const taskFilterCollectionKeySchema = z.string().trim().min(1).max(200);
const builtinId = z.enum(["builtin:all", "builtin:active", "builtin:inbox", "builtin:needs-input"]);
const id = z.union([z.string().uuid(), builtinId]);
const name = z.string().trim().min(1).max(80);
const filters = z.record(z.string(), z.unknown()).refine(
  (value) => JSON.stringify(value).length <= 50_000,
  "Filter snapshot is too large",
);
const common = { collectionKey: taskFilterCollectionKeySchema };

export const mutateTaskFilterPresetSchema = z.discriminatedUnion("operation", [
  z.object({ ...common, operation: z.literal("save"), id, name, filters }),
  z.object({ ...common, operation: z.literal("rename"), id, name, filters: filters.optional() }),
  z.object({
    ...common,
    operation: z.literal("setDefault"),
    id: id.nullable(),
    name: name.optional(),
    filters: filters.optional(),
  }),
  z.object({ ...common, operation: z.literal("remove"), id }),
]);
export type MutateTaskFilterPreset = z.infer<typeof mutateTaskFilterPresetSchema>;
