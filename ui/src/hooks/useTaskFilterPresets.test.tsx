// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { useTaskFilterPresets, hasExplicitTaskFilterUrl, type TaskFilterPresetContext } from "./useTaskFilterPresets";
import { defaultIssueFilterState } from "../lib/issue-filters";
import { taskFilterPresetsApi, type FilterPresetCollection } from "../api/taskFilterPresets";
vi.mock("../api/taskFilterPresets", () => ({
  taskFilterPresetsApi: {
    list: vi.fn(),
    mutate: vi.fn()
  }
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement, client: QueryClient;
let controller: ReturnType<typeof useTaskFilterPresets>;
const context: TaskFilterPresetContext = {
  companyId: "c1",
  collectionKey: '["inbox",null,"mine"]',
  allowDefault: true
};
const chosen: FilterPresetCollection = {
  presets: [{
    id: "custom",
    name: "Work",
    filters: {
      ...defaultIssueFilterState,
      statuses: ["up_next"],
      showChildTasks: true
    }
  }],
  defaultPresetId: "custom"
};
const change = vi.fn();
function Fixture({
  scope = context,
  user = "u1",
  state = defaultIssueFilterState
}) {
  controller = useTaskFilterPresets(scope, user, state, change);
  return null;
}
async function render(props = {}) {
  await act(async () => root.render(<QueryClientProvider client={client}><Fixture {...props} /></QueryClientProvider>));
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false
      }
    }
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
});
it("applies an explicit default on fresh mount over last-view filters and preserves them when no default exists", async () => {
  vi.mocked(taskFilterPresetsApi.list).mockResolvedValue(chosen);
  await render({
    state: {
      ...defaultIssueFilterState,
      statuses: ["blocked"]
    }
  });
  expect(change).toHaveBeenCalledWith(expect.objectContaining({
    statuses: ["up_next"],
    showChildTasks: true
  }));
  change.mockClear();
  vi.mocked(taskFilterPresetsApi.list).mockResolvedValue({
    presets: [],
    defaultPresetId: null
  });
  await render({
    scope: {
      ...context,
      companyId: "c2"
    }
  });
  expect(change).not.toHaveBeenCalled();
  expect(taskFilterPresetsApi.list).toHaveBeenCalledWith("c2", context.collectionKey);
});
it("does not clobber manual choice while the default response is delayed", async () => {
  let resolve!: (data: FilterPresetCollection) => void;
  vi.mocked(taskFilterPresetsApi.list).mockReturnValue(new Promise(done => {
    resolve = done;
  }));
  await render();
  expect(controller.enabled).toBe(false);
  await act(async () => controller.change({
    statuses: ["blocked"]
  }));
  change.mockClear();
  await act(async () => resolve(chosen));
  await render();
  expect(change).not.toHaveBeenCalled();
  expect(controller.enabled).toBe(true);
});
it("preserves explicit URL values including empty search and allows view-only routing", async () => {
  expect(hasExplicitTaskFilterUrl("?q=")).toBe(true);
  expect(hasExplicitTaskFilterUrl("?status=up_next")).toBe(true);
  expect(hasExplicitTaskFilterUrl("?view=mine")).toBe(false);
  vi.mocked(taskFilterPresetsApi.list).mockResolvedValue(chosen);
  await render({
    scope: {
      ...context,
      allowDefault: false
    }
  });
  expect(change).not.toHaveBeenCalled();
});
it("does not revive hidden Creator filters from a saved preset", async () => {
  vi.mocked(taskFilterPresetsApi.list).mockResolvedValue({
    ...chosen,
    presets: [{
      ...chosen.presets[0]!,
      filters: {
        ...chosen.presets[0]!.filters,
        creators: ["user:old"]
      }
    }]
  });
  await render();
  expect(change).toHaveBeenCalledWith(expect.objectContaining({
    creators: []
  }));
});
it("keeps a delayed mutation in its original user/company cache", async () => {
  vi.mocked(taskFilterPresetsApi.list).mockResolvedValue({
    presets: [],
    defaultPresetId: null
  });
  await render();
  let resolve!: (data: FilterPresetCollection) => void;
  vi.mocked(taskFilterPresetsApi.mutate).mockReturnValue(new Promise(done => {
    resolve = done;
  }));
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = controller.save({
      operation: "setDefault",
      id: null
    });
  });
  await render({
    scope: {
      ...context,
      companyId: "c2"
    },
    user: "u2"
  });
  await act(async () => {
    resolve(chosen);
    await pending;
  });
  expect(client.getQueryData(["task-filter-presets", "c1", "u1", context.collectionKey])).toEqual(chosen);
  expect(client.getQueryData(["task-filter-presets", "c2", "u2", context.collectionKey])).toEqual({
    presets: [],
    defaultPresetId: null
  });
});
it("exposes load failure without applying or fabricating a default", async () => {
  vi.mocked(taskFilterPresetsApi.list).mockRejectedValue(new Error("Unavailable"));
  await render();
  expect(controller.error).toBeInstanceOf(Error);
  expect(change).not.toHaveBeenCalled();
});
