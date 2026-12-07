/** Filter snapshots are data, normalized by the owning task collection UI. */
export interface TaskFilterPreset {
  id: string;
  name: string;
  filters: Record<string, unknown>;
}
export interface TaskFilterPresetCollection {
  presets: TaskFilterPreset[];
  defaultPresetId: string | null;
}
export interface TaskFilterPresetStore {
  version: 1;
  collections: Record<string, TaskFilterPresetCollection>;
}
