// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {TaskCollectionToolbar,TaskCollectionSearch,TaskToolbarControl} from "./TaskCollectionToolbar";
it("shares create/search geometry and DOM control order while retaining semantic availability",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host),create=vi.fn(),search=vi.fn();
 const controls=<><TaskToolbarControl kind="columns"><button>Columns</button></TaskToolbarControl><><TaskToolbarControl kind="group"><button>Group</button></TaskToolbarControl><TaskToolbarControl kind="filter"><button>Filter</button></TaskToolbarControl></><TaskToolbarControl kind="sort"><button>Sort</button></TaskToolbarControl></>;
 await act(async()=>root.render(<><TaskCollectionToolbar onCreate={create} search={<TaskCollectionSearch value="" onChange={search}/>} controls={controls}/><TaskCollectionToolbar onCreate={create} context={<button>Mine</button>} search={<TaskCollectionSearch value="" onChange={search} placeholder="Search inbox…"/>} controls={controls}/></>));
 const toolbars=[...host.querySelectorAll('[role="toolbar"]')];expect(toolbars).toHaveLength(2);
 for(const toolbar of toolbars){const primary=toolbar.querySelector('[data-slot="task-toolbar-primary"]')!;expect(primary.firstElementChild?.tagName).toBe("BUTTON");expect(primary.children[1].getAttribute("data-slot")).toBe("collection-toolbar-search");expect(toolbar.querySelectorAll("input")).toHaveLength(1);expect([...toolbar.querySelectorAll('[data-task-toolbar-control]')].map(node=>node.getAttribute("data-task-toolbar-control"))).toEqual(["filter","sort","group","columns"]);expect(primary.querySelector(".lucide-square-pen")).not.toBeNull();}
 expect(toolbars[0].querySelector('input')?.className).toBe(toolbars[1].querySelector('input')?.className);expect(toolbars[0].querySelector('input')?.parentElement?.className).toBe(toolbars[1].querySelector('input')?.parentElement?.className);
 await act(async()=>(toolbars[0].querySelector('[aria-label="New Task"]') as HTMLElement).click());expect(create).toHaveBeenCalledOnce();await act(async()=>root.unmount());host.remove();
});
