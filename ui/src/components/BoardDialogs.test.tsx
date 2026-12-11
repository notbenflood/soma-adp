// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BoardDialogs } from "./BoardDialogs";

const state = vi.hoisted(() => ({ newProjectOpen: false, newGoalOpen: false, newAgentOpen: false }));
vi.mock("../context/DialogContext", () => ({ useDialogState: () => state, useDialogActions: () => ({ closeNewProject: vi.fn(), closeNewGoal: vi.fn(), closeNewAgent: vi.fn() }) }));
vi.mock("./NewProjectDialog", () => ({ NewProjectDialog: () => <input aria-label="Project name" /> }));
vi.mock("./NewGoalDialog", () => ({ NewGoalDialog: () => <div>Goal dialog</div> }));
vi.mock("./NewAgentDialog", () => ({ NewAgentDialog: () => <div>Agent dialog</div> }));
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(state, { newProjectOpen: false, newGoalOpen: false, newAgentOpen: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function render() { await act(async () => { root.render(<BoardDialogs />); }); }
it("leaves unopened dialog trees unmounted", async () => {
  await render();
  expect(container.innerHTML).toBe("");
});
it("loads a requested dialog and retains its draft across close and reopen", async () => {
  await render();
  state.newProjectOpen = true;
  await render();
  const draft = container.querySelector("input")!;
  expect(draft).not.toBeNull();
  draft.value = "Keep my draft";
  expect(container.textContent).not.toContain("Goal dialog");
  state.newProjectOpen = false;
  await render();
  state.newProjectOpen = true;
  await render();
  expect(container.querySelector("input")).toBe(draft);
  expect(container.querySelector("input")?.value).toBe("Keep my draft");
});
