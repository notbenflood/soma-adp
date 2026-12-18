// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { NativeTaskNavigationLinks, NativeTaskNavigationHeader, NativeNavigationMenu, nativeNavigationProjectIcon } from "./TaskNavigationMenus";
import { PROJECT_TASK_SETTINGS_DESTINATIONS } from "@/lib/project-task-navigation";
vi.mock("@/hooks/useSidebarSectionOpen", () => ({useSidebarSectionOpen: () => [true, vi.fn()]}));
vi.mock("@/context/SidebarContext", () => ({useSidebar: () => ({collapsed:false,peeking:false,isMobile:false,setSidebarOpen:vi.fn()})}));
vi.mock("@/lib/router", async importOriginal => ({...await importOriginal<typeof import("@/lib/router")>(),NavLink: ({to,children,className}:any) => <a href={to} className={typeof className === "function" ? className({isActive:false}) : className}>{children}</a>}));
it("renders original destination icons, configured project tile, and no primary Settings link", async () => {
  const host = document.createElement("div");document.body.append(host); const root=createRoot(host);
  await act(async () => root.render(<><NativeTaskNavigationLinks model={{companyId:"company",workItems:[{label:"Tasks",href:"/issues"},{label:"Approvals",href:"/approvals/pending"},{label:"Routines",href:"/routines"},{label:"Artifacts",href:"/artifacts"},{label:"Audit",href:"/work/audit"}]}} />{nativeNavigationProjectIcon({icon:"rocket",color:null} as never)}{nativeNavigationProjectIcon({icon:"image:green-teal",color:null} as never)}<div data-settings>{PROJECT_TASK_SETTINGS_DESTINATIONS.map(item => <span key={item.value} data-destination={item.value}><item.icon /></span>)}</div></>));
  expect(host.querySelector('a[href="/approvals/pending"] .lucide-clipboard-check')).not.toBeNull();
  expect(host.querySelector('a[href="/routines"]')).toBeNull();
  expect(host.querySelector('a[href="/artifacts"]')).toBeNull();
  expect(host.querySelector('a[href="/work/audit"]')).toBeNull();
  expect(host.querySelector('a[href="/company/settings"]')).toBeNull();
  const tasks = host.querySelectorAll('a[href="/issues"]');
  expect(tasks).toHaveLength(1);
  expect(tasks[0].textContent).toBe("Tasks");
  expect(tasks[0].querySelector(".lucide-circle-check")).not.toBeNull();
  expect(host.querySelector('a[href="/inbox"]')).toBeNull();
  expect(host.querySelector('.lucide-rocket')).not.toBeNull();
  expect(host.querySelector('img[src="/project-images/green-teal.jpg"]')).not.toBeNull();
  expect(host.querySelector('[data-destination="projects"] .lucide-folder-open')).not.toBeNull();
  expect(host.querySelector('[data-destination="skills"] .lucide-boxes')).not.toBeNull();
  expect(host.querySelector('[data-destination="connectors"] .lucide-unplug')).not.toBeNull();
  for (const value of ["timeline", "costs", "activity", "commentary"]) expect(PROJECT_TASK_SETTINGS_DESTINATIONS.some(item => String(item.value) === value)).toBe(false);
  expect(host.querySelector('[aria-label="New project"]')).toBeNull();
  expect(host.querySelector('[aria-label="Collapse Work"] svg')?.getAttribute("class")).toContain("opacity-100");
  expect(host.querySelector('[aria-label="Collapse Work"] svg')?.getAttribute("class")).not.toContain("opacity-0");
  await act(async () => root.unmount());host.remove();
});

it("omits Work when all its destinations moved to the footer", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<NativeTaskNavigationLinks model={{ companyId: "company", workItems: [
    { label: "Audit", href: "/work/audit" },
    { label: "Routines", href: "/routines" },
    { label: "Artifacts", href: "/artifacts" },
  ] }} />));
  expect([...host.querySelectorAll("a")].map(link => link.textContent)).toEqual(["Search", "Tasks"]);
  expect(host.querySelector('[aria-label="Collapse Work"]')).toBeNull();
  await act(async () => root.unmount());
});

it("renders a static Projects header with only a right-aligned create action", async () => {
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
 await act(async () => root.render(<NativeTaskNavigationHeader label="Projects" collapsible={false} open={true} onOpenChange={vi.fn()} count={<span data-count>3</span>} create={vi.fn()} options={<NativeNavigationMenu label="Tree options" items={[]} />} />));
 expect(host.querySelector('[aria-label="Collapse Projects"]')).toBeNull();
 const menu=host.querySelector('[aria-label="Tree options"]');
 const add=host.querySelector('[aria-label="New project"]');expect(add?.parentElement?.className).toBe("project-navigation-controls");
 expect(add?.parentElement?.children).toHaveLength(2);
 expect(add?.nextElementSibling).toBe(menu);
 expect(host.querySelector("[data-count]")).toBeNull();
 for (const control of [menu,add]) { expect(control?.className).toContain("border-0");expect(control?.className).toContain("text-muted-foreground");expect(control?.className).toContain("hover:text-foreground");expect(control?.className).toContain("transition-colors"); }
 expect(host.querySelector('[data-slot="sidebar-group-label"]')?.className).toContain("font-mono");
 await act(async () => root.unmount());host.remove();
});
