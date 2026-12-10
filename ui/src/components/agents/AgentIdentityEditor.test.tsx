// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AGENT_PALETTE_IDS, appearanceForPalette, type Agent } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentsApi } from "@/api/agents";
import { AgentIdentityEditor } from "./AgentIdentityEditor";

function agent(id: string, fields: Partial<Agent> = {}): Agent {
  return {
    id,
    urlKey: id,
    companyId: "company",
    name: id,
    title: "Original title",
    role: "worker",
    status: "idle",
    reportsTo: null,
    appearance: appearanceForPalette("arctic-blue"),
    ...fields,
  } as Agent;
}

const selectOption = async (ariaLabel: string, value: string) => {
  const trigger = document.getElementById(ariaLabel)!;
  const select = trigger.nextElementSibling as HTMLSelectElement;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

function button(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (item) => item.getAttribute("aria-label") === label || item.textContent === label,
  )!;
}

describe("AgentIdentityEditor", () => {
  let container: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    queryClient = new QueryClient();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("searches by manager title, excludes descendants, and saves only the edited identity", async () => {
    const target = agent("builder");
    const manager = agent("Riley", { title: "Delivery lead", role: "manager" });
    const child = agent("direct-report", { reportsTo: target.id });
    const grandchild = agent("nested-report", { reportsTo: child.id });
    const update = vi.spyOn(agentsApi, "update").mockResolvedValue(target as Awaited<ReturnType<typeof agentsApi.update>>);
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AgentIdentityEditor agent={target} companyAgents={[target, manager, child, grandchild]} />
      </QueryClientProvider>,
    ));
    await act(async () => button("Edit agent identity").click());
    expect(button("Save changes").disabled).toBe(true);
    await selectOption("agent-identity-role", "advisor");
    await act(async () => button("Reports to").click());
    expect(document.body.textContent).not.toContain("nested-report");
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Search managers"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Delivery lead");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const options = Array.from(document.querySelectorAll<HTMLElement>('[cmdk-item]'));
    expect(options.map((item) => item.textContent)).toEqual(["RileyDelivery lead"]);
    await act(async () => options[0].click());
    await act(async () => button("Save changes").click());
    expect(update).toHaveBeenCalledWith(target.id, {
      role: "advisor",
      reportsTo: manager.id,
    }, target.companyId);
  });
  it("renders each avatar image before selection and saves the chosen palette", async () => {
    const target = agent("builder");
    const update = vi.spyOn(agentsApi, "update").mockResolvedValue(target as Awaited<ReturnType<typeof agentsApi.update>>);
    await act(async () => root.render(
      <QueryClientProvider client={queryClient}>
        <AgentIdentityEditor agent={target} companyAgents={[target]} />
      </QueryClientProvider>,
    ));
    await act(async () => button("Edit agent identity").click());
    const palette = document.getElementById("agent-identity-palette")!;
    await act(async () => palette.click());
    const choices = document.querySelector('[aria-label="Avatar choices"]')!;
    expect(choices.querySelectorAll("button img")).toHaveLength(AGENT_PALETTE_IDS.length);
    expect(choices.querySelector('[aria-label="arctic blue"]')?.getAttribute("aria-pressed")).toBe("true");
    const golden = choices.querySelector<HTMLButtonElement>('[aria-label="golden hour"]')!;
    expect(golden.querySelector("img")?.getAttribute("src")).toContain("/golden-hour/");
    await act(async () => golden.click());
    expect(palette.querySelector("img")?.getAttribute("src")).toContain("/golden-hour/");
    await act(async () => button("Save changes").click());
    expect(update).toHaveBeenCalledExactlyOnceWith(target.id, { appearance: appearanceForPalette("golden-hour") }, target.companyId);
  });

});
