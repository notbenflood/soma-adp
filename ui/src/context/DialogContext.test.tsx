// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DialogProvider, useDialogActions, useDialogState } from "./DialogContext";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const navigation = vi.hoisted(() => ({ navigate: vi.fn(), pathname: "/PAP/issues" }));
vi.mock("../lib/router", () => ({
  useLocation: () => ({ pathname: navigation.pathname }),
  useNavigate: () => navigation.navigate,
}));
vi.mock("../api/companies-query", () => ({ useAccountIdentity: () => ({ userId: "board-user" }) }));
vi.mock("./CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company" }) }));

describe("DialogContext", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("keeps action-only consumers from rerendering when dialog state changes", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let actionRenderCount = 0;
    let stateRenderCount = 0;

    function ActionOnlyConsumer() {
      actionRenderCount += 1;
      const { openNewGoal } = useDialogActions();
      return <button onClick={() => openNewGoal()}>Open goal</button>;
    }

    function StateConsumer() {
      stateRenderCount += 1;
      const { newGoalOpen } = useDialogState();
      return <span>{newGoalOpen ? "open" : "closed"}</span>;
    }

    act(() => {
      root.render(
        <DialogProvider>
          <ActionOnlyConsumer />
          <StateConsumer />
        </DialogProvider>,
      );
    });

    expect(actionRenderCount).toBe(1);
    expect(stateRenderCount).toBe(1);

    const button = host.querySelector("button");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(host.textContent).toContain("open");
    expect(actionRenderCount).toBe(1);
    expect(stateRenderCount).toBe(2);

    act(() => root.unmount());
  });
  it("routes the create action with its company and project defaults", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    function Fixture() {
      const { openNewIssue } = useDialogActions();
      return <button onClick={() => openNewIssue({ projectId: "project" })}>New task</button>;
    }
    act(() => root.render(<DialogProvider><Fixture /></DialogProvider>));
    act(() => host.querySelector("button")!.click());
    expect(navigation.navigate).toHaveBeenCalledWith("/new-thread", {
      replace: false,
      state: { newIssueDefaults: { projectId: "project" }, draftCompanyId: "company", draftUserId: "board-user", draftId: expect.any(String) },
    });
    act(() => root.unmount());
  });

 it("delivers native project creation to the caller and clears the callback on close",()=>{
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host),created=vi.fn();
  function Fixture(){const actions=useDialogActions(),state=useDialogState();return <><button onClick={()=>actions.openNewProject({onCreated:created})}>Open project</button><button onClick={()=>{state.newProjectOnCreated?.({id:"project",companyId:"company"} as never);actions.closeNewProject();}}>Finish project</button><span>{state.newProjectOpen?"open":"closed"}:{state.newProjectOnCreated?"callback":"none"}</span></>;}
  act(()=>root.render(<DialogProvider><Fixture/></DialogProvider>));act(()=>host.querySelector("button")!.click());expect(host.textContent).toContain("open:callback");act(()=>host.querySelectorAll("button")[1].click());expect(created).toHaveBeenCalledWith(expect.objectContaining({id:"project"}));expect(host.textContent).toContain("closed:none");act(()=>root.unmount());
 });

});
