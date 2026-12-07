// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppLogo } from "./AppLogo";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AppLogo exact local branding",()=>{
 let container:HTMLDivElement,root:ReturnType<typeof createRoot>;
 let fetchMock:ReturnType<typeof vi.fn>;
 beforeEach(()=>{container=document.createElement("div");document.body.appendChild(container);root=createRoot(container);fetchMock=vi.fn();vi.stubGlobal("fetch",fetchMock);});
 afterEach(()=>{act(()=>root.unmount());container.remove();vi.unstubAllGlobals();});
 async function render(element:React.ReactNode){await act(async()=>{root.render(element);await Promise.resolve();});}
 it.each([undefined,"https://remote.example/stale-dark.svg"])("keeps same-artwork saved branding authoritative over a caller dark logo (%s)",async(darkLogoUrl)=>{
  await render(<AppLogo name="Notion" size={28} className="border" logoUrl="https://remote.example/light.svg" darkLogoUrl={darkLogoUrl}/>);
  const images=Array.from(container.querySelectorAll("img"));
  expect(images.map(image=>image.getAttribute("src"))).toEqual(["/brands/apps/notion.svg"]);
  expect(images[0].alt).toBe("");expect(images[0].parentElement?.className).toContain("border");expect(images[0].parentElement?.style.width).toBe("28px");
  await act(async()=>{images[0].dispatchEvent(new Event("error"));});
  expect(container.querySelector("img")).toBeNull();expect(container.textContent).toBe("N");expect(fetchMock).not.toHaveBeenCalled();
 });
 it("renders exact light and dark artwork without requesting a provider catalog",async()=>{
  await render(<AppLogo name="GitHub" logoUrl="https://remote.example/github.svg"/>);
  const images=Array.from(container.querySelectorAll("img"));
  expect(images.map(image=>image.getAttribute("src"))).toEqual(["/brands/apps/github.svg","/brands/apps/github-dark.svg"]);
  expect(images[0].className).toContain("dark:hidden");expect(images[1].className).toContain("dark:block");expect(fetchMock).not.toHaveBeenCalled();
 });
 it.each([{index:0,asset:"/brands/apps/github-dark.svg",theme:"dark:block",fallback:"dark:hidden"},{index:1,asset:"/brands/apps/github.svg",theme:"dark:hidden",fallback:"dark:flex"}])("retains the other theme when artwork $index fails",async({index,asset,theme,fallback})=>{
  await render(<AppLogo name="GitHub"/>);await act(async()=>{container.querySelectorAll("img")[index].dispatchEvent(new Event("error",{bubbles:true}));});
  const images=container.querySelectorAll("img");expect(images).toHaveLength(1);expect(images[0].getAttribute("src")).toBe(asset);expect(images[0].className).toContain(theme);
  const tile=container.querySelector("span > span");expect(tile?.textContent).toBe("G");expect(tile?.className).toContain(fallback);
 });
 it("does not request a remote logo during the first render",async()=>{
  act(()=>root.render(<AppLogo name="GitHub" logoUrl="https://remote.example/github.svg"/>));expect(container.querySelector("img")).toBeNull();
  await act(async()=>{await Promise.resolve();});expect(container.querySelector("img")?.getAttribute("src")).toBe("/brands/apps/github.svg");expect(fetchMock).not.toHaveBeenCalled();
 });
 it("uses the stable provider key for an owner-qualified label",async()=>{
  await render(<AppLogo name="Dotta's GitHub" brandKey="github" logoUrl="https://remote.example/github.svg"/>);expect(container.querySelector("img")?.getAttribute("src")).toBe("/brands/apps/github.svg");
 });
 it("keeps remote fallback disabled until a stable key arrives",async()=>{
  await render(<AppLogo name="Dotta's source control" logoUrl="https://remote.example/github.svg" allowRemoteFallback={false}/>);expect(container.querySelector("img")).toBeNull();
  await render(<AppLogo name="Dotta's source control" brandKey="github" logoUrl="https://remote.example/github.svg"/>);expect(container.querySelector("img")?.getAttribute("src")).toBe("/brands/apps/github.svg");
 });
 it("retains an explicit custom logo after an unknown exact lookup",async()=>{
  await render(<AppLogo name="Custom MCP" logoUrl="https://remote.example/custom.svg"/>);expect(container.querySelector("img")?.getAttribute("src")).toBe("https://remote.example/custom.svg");expect(fetchMock).not.toHaveBeenCalled();
 });
 it("accepts only safe explicit local artwork when remote fallback is disabled",async()=>{
  await render(<AppLogo name="Custom MCP" logoUrl="/brands/apps/api-key-generic.svg" allowRemoteFallback={false}/>);expect(container.querySelector("img")?.getAttribute("src")).toBe("/brands/apps/api-key-generic.svg");
  await render(<AppLogo name="Custom MCP" logoUrl="/brands/apps/../../outside.svg" allowRemoteFallback={false}/>);expect(container.querySelector("img")).toBeNull();
 });
});
