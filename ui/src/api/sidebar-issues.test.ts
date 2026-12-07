import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { issuesApi } from "./issues";
const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());
it("never joins a sidebar response sent under an earlier account cookie", async () => {
  let resolveOld!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(Response.json([{ id: "task", title: "New account" }]));
  const old = issuesApi.listSidebar("company", { limit: 250 });
  const current = issuesApi.listSidebar("company", { limit: 250 });
  expect((await current)[0].title).toBe("New account");
  resolveOld(Response.json([{ id: "task", title: "Old account" }]));
  expect((await old)[0].title).toBe("Old account");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][1].cache).toBe("no-store");
});
it("forwards cancellation for bounded private sidebar reads", async () => {
  fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))));
  const controller = new AbortController();
  const pending = issuesApi.listSidebar("company", { limit: 250 }, { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
