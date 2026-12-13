// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {expect,it,vi} from "vitest";
import {NativeProjectNavigationMenu,NativeProjectNewTaskButton} from "./TaskNavigationMenus";
const state=vi.hoisted(()=>({company:"company",create:vi.fn(),navigate:vi.fn()}));
vi.mock("@/context/CompanyContext",()=>({useCompany:()=>({selectedCompanyId:state.company})}));
vi.mock("@/context/DialogContext",()=>({useDialogActions:()=>({openNewIssue:state.create})}));
vi.mock("@/plugins/bridge",async original=>({...await original<any>(),useHostNavigation:()=>({navigate:state.navigate})}));
vi.mock("./ui/dropdown-menu",async original=>{const actual=await original<any>();const Container=({children}:any)=><div>{children}</div>;return {...actual,DropdownMenu:Container,DropdownMenuTrigger:Container,DropdownMenuContent:Container,DropdownMenuItem:({children,onSelect,disabled}:any)=><button disabled={disabled} onClick={onSelect}>{children}</button>};});
it("opens project settings, offers Archive/Restore, and guards the project task composer",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host),client=new QueryClient(),toggle=vi.fn(),create=vi.fn(()=>state.create({projectId:"project"}));
 const project={id:"project",name:"Project",companyId:"company",archivedAt:null};
 async function render(row:any){await act(async()=>root.render(<QueryClientProvider client={client}><div onClick={toggle}><NativeProjectNewTaskButton project={row} create={create} disabled={false}/><NativeProjectNavigationMenu project={row} canManage={true}/></div></QueryClientProvider>));}
 await render(project);expect(host.textContent).toContain("Archive project");expect(host.textContent).not.toMatch(/Remove from sidebar|Open project|Move project up|Move project down|Pin/);
 const editProject = [...host.querySelectorAll("button")].find(button => button.textContent === "Edit project");
 expect(editProject?.querySelector(".lucide-pencil")).not.toBeNull();
 await act(async () => editProject!.click());
 expect(state.navigate).toHaveBeenCalledWith("/projects/project/configuration");
 toggle.mockClear();
 await act(async()=>(host.querySelector('[aria-label="New task in Project"]') as HTMLElement).click());expect(state.create).toHaveBeenCalledWith({projectId:"project"});expect(toggle).not.toHaveBeenCalled();
 expect(host.querySelector('[aria-label="New task in Project"] .lucide-plus')).not.toBeNull();
 const newTaskMenuItem = [...host.querySelectorAll("button")].find(button => button.textContent === "New task");
 expect(newTaskMenuItem?.querySelector(".lucide-plus")).toBeTruthy();
 state.company="other";await render(project);expect((host.querySelector('[aria-label="New task in Project"]') as HTMLButtonElement).disabled).toBe(true);
 state.company="company";await render({...project,archivedAt:new Date()});expect(host.textContent).toContain("Restore project");
 await act(async()=>root.unmount());host.remove();client.clear();
});
