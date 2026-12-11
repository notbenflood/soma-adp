// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessApi } from "@/api/access";
import { api } from "@/api/client";
import { LocalAppUpdateNotice } from "./LocalAppUpdateNotice";

vi.mock("@/api/access", () => ({ accessApi: { getCurrentBoardAccess: vi.fn() } }));
vi.mock("@/api/client", () => ({ api: { get: vi.fn() } }));

const commit = "b".repeat(40);
const reviewUrl = `https://github.com/notbenflood/soma-adp/compare/${"a".repeat(40)}...${commit}`;
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(
    <QueryClientProvider client={client}><LocalAppUpdateNotice rail={false} /></QueryClientProvider>,
  ));
}

function unmount() {
  act(() => root.unmount());
  client.clear();
  container.remove();
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

afterEach(() => unmount());

describe("sidebar update prompt", () => {
  it("links to the exact review and remembers Later until the next check", async () => {
    const nextCheckAt = Date.now() + 86_400_000;
    vi.mocked(accessApi.getCurrentBoardAccess).mockResolvedValue({ source: "local_implicit", isInstanceAdmin: true } as Awaited<ReturnType<typeof accessApi.getCurrentBoardAccess>>);
    vi.mocked(api.get).mockResolvedValue({ nextCheckAt, update: { commit, reviewUrl } });
    mount();
    await vi.waitFor(() => expect(container.querySelector("a")?.getAttribute("href")).toBe(reviewUrl));
    act(() => container.querySelector("button")?.click());
    expect(container.textContent).toBe("");
    unmount();

    mount();
    await vi.waitFor(() => expect(client.getQueryState(["instance", "local-app-update"])?.status).toBe("success"));
    expect(container.textContent).toBe("");
    await act(async () => {
      client.setQueryData(["instance", "local-app-update"], {
        nextCheckAt: nextCheckAt + 86_400_000, update: { commit, reviewUrl },
      });
    });
    await vi.waitFor(() => expect(container.textContent).toContain("Update available"));
  });

  it("does not check for members who cannot manage the instance", async () => {
    vi.mocked(accessApi.getCurrentBoardAccess).mockResolvedValue({ source: "session", isInstanceAdmin: false } as Awaited<ReturnType<typeof accessApi.getCurrentBoardAccess>>);
    mount();
    await vi.waitFor(() => expect(client.getQueryState(["access", "current-board-access"])?.status).toBe("success"));
    expect(api.get).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });
});
