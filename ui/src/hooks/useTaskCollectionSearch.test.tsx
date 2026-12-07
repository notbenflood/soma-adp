// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTaskCollectionSearch } from "./useTaskCollectionSearch";
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let container: HTMLDivElement;
type Input = Parameters<typeof useTaskCollectionSearch>[0];
const defaults: Input = { companyId: "c1", userId: "u1", collectionKey: "tasks" };
function Fixture(props: Input) {
  const [search, setSearch] = useTaskCollectionSearch(props);
  return <><output>{search}</output><button onClick={() => setSearch("Engineering")}>Search</button><button onClick={() => setSearch("")}>Clear</button></>;
}
async function render(overrides: Partial<Input> = {}) { await act(async () => root.render(<Fixture {...defaults} {...overrides} />)); }
async function click(text: string) { await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === text)!.click()); }
const value = () => container.querySelector("output")!.textContent;
beforeEach(() => { localStorage.clear(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
it("restores typed search after navigation/reload and preserves explicit clearing", async () => {
  await render(); await click("Search"); await act(async () => root.unmount()); root = createRoot(container); await render(); expect(value()).toBe("Engineering");
  await click("Clear"); await act(async () => root.unmount()); root = createRoot(container); await render(); expect(value()).toBe("");
});
it.each([{ companyId: "c2" }, { userId: "u2" }, { collectionKey: "active" }, { projectId: "p2" }])("isolates scope %j without remounting", async other => {
  await render({ projectId: "p1" }); await click("Search"); await render({ projectId: "p1", ...other }); expect(value()).toBe("");
  await render({ projectId: "p1" }); expect(value()).toBe("Engineering");
});
it("explicit URL queries and empty q override saved text; missing q restores without overwriting", async () => {
  await render(); await click("Search"); await render({ initialSearch: "URL" }); expect(value()).toBe("URL");
  await render(); expect(value()).toBe("URL"); await render({ initialSearch: "" }); expect(value()).toBe("");
  await render(); expect(value()).toBe("");
});
it("waits for identity before reading or writing and keeps existing preferences during hydration", async () => {
  await render(); await click("Search"); const before = JSON.stringify(localStorage);
  await render({ userId: null }); expect(value()).toBe(""); expect(JSON.stringify(localStorage)).toBe(before);
  await render(); expect(value()).toBe("Engineering");
});
it("keeps in-memory edits usable if persistence is unavailable", async () => {
  await render(); vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
  await click("Search"); expect(value()).toBe("Engineering"); await click("Clear"); expect(value()).toBe("");
});
