// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {expect,it,vi} from "vitest";
import {useProjectOrder} from "./useProjectOrder";
const state=vi.hoisted(()=>({saved:{one:["b","a"],two:["c"]} as Record<string,string[]>,update:vi.fn()}));
vi.mock("../api/sidebarPreferences",()=>({sidebarPreferencesApi:{getProjectOrder:async(id:string)=>({orderedIds:state.saved[id]??[]}),updateProjectOrder:async(id:string,{orderedIds}:any)=>{state.update(id,orderedIds);state.saved[id]=orderedIds;return {orderedIds};}}}));
it("reuses native persisted order, appends new projects, and isolates companies",async()=>{
 const host=document.createElement("div"),root=createRoot(host),client=new QueryClient({defaultOptions:{queries:{retry:false}}});let order:ReturnType<typeof useProjectOrder>;
 function Fixture({company,ids}:{company:string;ids:string[]}){order=useProjectOrder({companyId:company,userId:"user",projects:ids.map(id=>({id} as never))});return <span>{order.orderedProjects.map(p=>p.id).join(",")}</span>;}
 async function render(company:string,ids:string[]){await act(async()=>root.render(<QueryClientProvider client={client}><Fixture company={company} ids={ids}/></QueryClientProvider>));await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});}
 await render("one",["a","b","new"]);expect(host.textContent).toBe("b,a,new");
 await act(async()=>order!.persistOrder(["a","b","new"]));await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});expect(state.update).toHaveBeenCalledWith("one",["a","b","new"]);
 await render("two",["c"]);expect(host.textContent).toBe("c");await render("one",["a","b","new"]);expect(host.textContent).toBe("a,b,new");
 await act(async()=>root.unmount());client.clear();
});
