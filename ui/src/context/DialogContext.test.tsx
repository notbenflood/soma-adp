// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DialogProvider, useDialogActions, useDialogState } from "./DialogContext";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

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
      const { openNewIssue } = useDialogActions();
      return <button onClick={() => openNewIssue()}>Open issue</button>;
    }

    function StateConsumer() {
      stateRenderCount += 1;
      const { newIssueOpen } = useDialogState();
      return <span>{newIssueOpen ? "open" : "closed"}</span>;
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
 it("delivers native project creation to the caller and clears the callback on close",()=>{
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host),created=vi.fn();
  function Fixture(){const actions=useDialogActions(),state=useDialogState();return <><button onClick={()=>actions.openNewProject({onCreated:created})}>Open project</button><button onClick={()=>{state.newProjectOnCreated?.({id:"project",companyId:"company"} as never);actions.closeNewProject();}}>Finish project</button><span>{state.newProjectOpen?"open":"closed"}:{state.newProjectOnCreated?"callback":"none"}</span></>;}
  act(()=>root.render(<DialogProvider><Fixture/></DialogProvider>));act(()=>host.querySelector("button")!.click());expect(host.textContent).toContain("open:callback");act(()=>host.querySelectorAll("button")[1].click());expect(created).toHaveBeenCalledWith(expect.objectContaining({id:"project"}));expect(host.textContent).toContain("closed:none");act(()=>root.unmount());
 });

});
