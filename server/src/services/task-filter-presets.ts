import { isDeepStrictEqual } from "node:util";
import { and, eq } from "drizzle-orm";
import { userCompanyPreferences, type Db } from "@paperclipai/db";
import {
  mutateTaskFilterPresetSchema,
  type MutateTaskFilterPreset,
  type TaskFilterPresetCollection,
  type TaskFilterPresetStore,
} from "@paperclipai/shared";
import { conflict, notFound } from "../errors.js";

function emptyCollection(): TaskFilterPresetCollection {
  return { presets: [], defaultPresetId: null };
}

function readCollection(store: TaskFilterPresetStore, key: string): TaskFilterPresetCollection {
  if (store.version !== 1) throw conflict("Unsupported filter preference version");
  return Object.hasOwn(store.collections, key) ? store.collections[key]! : emptyCollection();
}

export function taskFilterPresetService(db: Db) {
  const where = (companyId: string, userId: string) => and(
    eq(userCompanyPreferences.companyId, companyId),
    eq(userCompanyPreferences.userId, userId),
  );

  return {
    async get(companyId: string, userId: string, collectionKey: string) {
      const [row] = await db.select({ store: userCompanyPreferences.taskFilterPresets })
        .from(userCompanyPreferences).where(where(companyId, userId));
      return row ? readCollection(row.store, collectionKey) : emptyCollection();
    },

    async mutate(companyId: string, userId: string, input: MutateTaskFilterPreset) {
      const operation = mutateTaskFilterPresetSchema.parse(input);
      return db.transaction(async (tx) => {
        // The unique key arbitrates simultaneous first writes. Lock the winner
        // before merging, so another tab cannot erase a collection or preset.
        await tx.insert(userCompanyPreferences).values({ companyId, userId }).onConflictDoNothing();
        const [row] = await tx.select().from(userCompanyPreferences)
          .where(where(companyId, userId)).for("update");
        if (!row) throw conflict("Preference row unavailable");
        const current = readCollection(row.taskFilterPresets, operation.collectionKey);
        let presets = [...current.presets];
        let defaultPresetId = current.defaultPresetId;
        let existing = presets.find((preset) => preset.id === operation.id);

        // Built-in pills acquire a personal override only when explicitly
        // renamed or made default. Their complete snapshot comes from the UI.
        if ((operation.operation === "rename" || operation.operation === "setDefault")
          && !existing && operation.id?.startsWith("builtin:") && operation.name && operation.filters) {
          existing = { id: operation.id, name: operation.name, filters: operation.filters };
          presets.push(existing);
        }
        if (operation.operation === "save") {
          if (existing) {
            if (existing.name !== operation.name || !isDeepStrictEqual(existing.filters, operation.filters)) {
              throw conflict("Preset ID already exists");
            }
            return current;
          }
          if (presets.length >= 50) throw conflict("This collection has 50 saved presets");
          if (presets.some((preset) => preset.name.toLocaleLowerCase() === operation.name.toLocaleLowerCase())) {
            throw conflict("A preset already has this name");
          }
          presets.push({ id: operation.id, name: operation.name, filters: operation.filters });
        } else if (operation.operation === "rename") {
          if (!existing) throw notFound("Preset not found");
          if (presets.some((preset) => preset.id !== operation.id
            && preset.name.toLocaleLowerCase() === operation.name.toLocaleLowerCase())) {
            throw conflict("A preset already has this name");
          }
          presets = presets.map((preset) => preset.id === operation.id ? { ...preset, name: operation.name } : preset);
        } else if (operation.operation === "remove") {
          if (operation.id.startsWith("builtin:")) throw conflict("Built-in presets cannot be removed");
          if (!existing) throw notFound("Preset not found");
          presets = presets.filter((preset) => preset.id !== operation.id);
          if (defaultPresetId === operation.id) defaultPresetId = null;
        } else {
          if (operation.id !== null && !existing) throw notFound("Preset not found");
          defaultPresetId = operation.id;
        }
        const result = { presets, defaultPresetId };
        const store: TaskFilterPresetStore = {
          version: 1,
          collections: { ...row.taskFilterPresets.collections, [operation.collectionKey]: result },
        };
        if (JSON.stringify(store).length > 1_000_000) throw conflict("Saved filter preferences are too large");
        await tx.update(userCompanyPreferences).set({ taskFilterPresets: store, updatedAt: new Date() })
          .where(where(companyId, userId));
        return result;
      });
    },
  };
}
