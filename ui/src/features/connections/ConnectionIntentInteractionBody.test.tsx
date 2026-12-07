// @vitest-environment jsdom

import { act as reactAct, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  ConnectionIntentInteraction,
  ToolConnection,
} from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectedConnectionIntentInteraction,
  issueThreadInteractionFixtureMeta,
  pendingConnectionIntentInteraction,
  retryConnectionIntentInteraction,
} from "@/fixtures/issueThreadInteractionFixtures";
import { ConnectionIntentInteractionBody } from "./ConnectionIntentInteractionBody";

const emailConnectMock = vi.hoisted(() => vi.fn());
const emailSetupMock = vi.hoisted(() => vi.fn());
const emailListMock = vi.hoisted(() => vi.fn());
const emailControlMock = vi.hoisted(() => vi.fn());
const emailCredentialsMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/email", () => ({ emailApi: {
  credentials: (...args: unknown[]) => emailCredentialsMock(...args),
  list: (...args: unknown[]) => emailListMock(...args),
  control: (...args: unknown[]) => emailControlMock(...args),
  connect: (...args: unknown[]) => emailConnectMock(...args),
  setup: (...args: unknown[]) => emailSetupMock(...args),
} }));

const credentialRender = vi.hoisted(() => vi.fn());
const routedCredentialRender = vi.hoisted(() => vi.fn());
const setupOptionsMock = vi.hoisted(() => vi.fn());
const completeMock = vi.hoisted(() => vi.fn());
const declineMock = vi.hoisted(() => vi.fn());
const setPhaseMock = vi.hoisted(() => vi.fn());
const getAgentMock = vi.hoisted(() => vi.fn());
const updateAgentMock = vi.hoisted(() => vi.fn());
const setDefaultMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/ai-connections", () => ({ aiConnectionsApi: { setDefault: (...args: unknown[]) => setDefaultMock(...args) } }));
const adoptMock = vi.hoisted(() => vi.fn());
const installMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/tools", () => ({ toolsApi: {
  getConnectionInstalls: async () => ({ installs: [] }),
  putConnectionInstalls: (...args: unknown[]) => installMock(...args),
} }));

vi.mock("@/api/agents", () => ({ agentsApi: {
  adoptAiConnection: (...args: unknown[]) => adoptMock(...args),
  get: (...args: unknown[]) => getAgentMock(...args),
  update: (...args: unknown[]) => updateAgentMock(...args),
} }));

vi.mock("@/api/connection-intents", () => ({
  connectionIntentsApi: {
    setupOptions: (...args: unknown[]) => setupOptionsMock(...args),
    complete: (...args: unknown[]) => completeMock(...args),
    decline: (...args: unknown[]) => declineMock(...args),
    setPhase: (...args: unknown[]) => setPhaseMock(...args),
  },
}));

vi.mock("@/components/ai-connections/AiConnectionCredentialStep", () => ({
  AiConnectionCredentialStep: (props: { connectionId?: string; name: string; hideName?: boolean; fixedMethod?: boolean; onComplete: (result: {connectionId: string; grantId: string; method: "api_key"}) => void; onCancel: () => void }) => { credentialRender(props); return <div data-testid="shared-ai-credentials">
    {!props.hideName && <span>{props.name}</span>}<span>{String(props.fixedMethod)}</span>
    <button onClick={() => props.onComplete({ connectionId: props.connectionId ?? "new-ai-account", grantId: "grant", method: "api_key" })}>Reconnect selected account</button>
    <button onClick={props.onCancel}>Cancel repair</button>
  </div>; },
}));

vi.mock("@/components/ai-connections/AiProviderSetup", () => ({
  AiProviderSetup: (props: { reconnect: { id: string }; onComplete: (binding: { connectionId: string; grantId: string; method: "api_key" }) => void; onCancel: () => void }) => {
    routedCredentialRender(props);
    return <div data-testid="routed-ai-repair">
      <button onClick={() => props.onComplete({ connectionId: props.reconnect.id, grantId: "grant", method: "api_key" })}>Reconnect routed account</button>
      <button onClick={props.onCancel}>Cancel routed repair</button>
    </div>;
  },
}));

vi.mock("./ConnectionSetupFlow", () => ({
  ConnectionSetupFlow: (props: {
    requestedAgentId?: string;
    existingConnections?: ToolConnection[];
    onUseExisting?: (id: string) => Promise<void>;
    onComplete?: (completion: { connectionId: string } | { resolvedByCallback: true }) => void;
    onPhaseChange?: (phase: "needs_retry") => void;
    onCancel?: () => void;
  }) => (
    <div data-testid="shared-connection-setup">
      <span data-testid="requested-agent">{props.requestedAgentId}</span>
      <span data-testid="existing-count">
        {props.existingConnections?.length ?? 0}
      </span>
      {props.existingConnections?.map((connection) => (
        <button
          key={connection.id}
          onClick={() => void props.onUseExisting?.(connection.id)}
        >
          Use {connection.name}
        </button>
      ))}
      <button
        onClick={() => props.onComplete?.({ connectionId: "connection-new" })}
      >
        Connect new
      </button>
      <button onClick={() => props.onComplete?.({ resolvedByCallback: true })}>Simulate OAuth callback</button>
      <button onClick={() => props.onPhaseChange?.("needs_retry")}>
        Simulate retry
      </button>
      <button onClick={props.onCancel}>Cancel setup</button>
    </div>
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let queryClient: QueryClient;

async function act(callback: () => void | Promise<void>) {
  await reactAct(callback);
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

async function waitForAssertion(assertion: () => void, attempts = 20) {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await flush();
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function terminal(
  status: ConnectionIntentInteraction["status"],
  outcome: "declined" | "superseded" | "expired",
): ConnectionIntentInteraction {
  return {
    ...pendingConnectionIntentInteraction,
    id: `interaction-${outcome}`,
    status,
    resolvedAt: new Date("2026-08-26T12:00:00.000Z"),
    result: { version: 1, outcome },
  } as ConnectionIntentInteraction;
}

function renderNode(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  void act(() => {
    root?.render(
      <QueryClientProvider client={queryClient}>
        {node}
      </QueryClientProvider>,
    );
  });
  return host;
}

function renderBody(
  interaction: ConnectionIntentInteraction = pendingConnectionIntentInteraction,
  currentUserId:
    string | null = issueThreadInteractionFixtureMeta.currentUserId,
) {
  return renderNode(
    <ConnectionIntentInteractionBody
      interaction={interaction}
      currentUserId={currentUserId}
      addresseeLabel="Carol"
    />,
  );
}

function button(label: string) {
  return Array.from(document.body.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === label || (label === "Connect / Use existing" && candidate.textContent?.trim() === "Connect"),
  ) as HTMLButtonElement | undefined;
}

beforeEach(() => {
  sessionStorage.clear();
  emailCredentialsMock.mockReset().mockResolvedValue([]);
  emailListMock.mockReset().mockResolvedValue([]);
  emailControlMock.mockReset().mockResolvedValue({});
  emailConnectMock.mockReset().mockResolvedValue({ id: "email-account" });
  emailSetupMock.mockReset().mockResolvedValue({ connectionId: "email-inbox" });
  setDefaultMock.mockReset();
  getAgentMock.mockReset();
  updateAgentMock.mockReset();
  installMock.mockReset();
  adoptMock.mockReset();
  setupOptionsMock.mockReset();
  completeMock.mockReset();
  declineMock.mockReset();
  setPhaseMock.mockReset();
  setupOptionsMock.mockResolvedValue({
    requestedAgentId:
      pendingConnectionIntentInteraction.payload.requestingAgentId,
    existingConnections: [],
  });
  completeMock.mockResolvedValue({});
  declineMock.mockResolvedValue({});
  setPhaseMock.mockResolvedValue({});
});

afterEach(async () => {
  if (root) await act(() => root?.unmount());
  await queryClient.cancelQueries();
  queryClient.clear();
  host?.remove();
  document.body
    .querySelectorAll("[data-radix-focus-guard]")
    .forEach((node) => node.remove());
  root = null;
  host = null;
});

describe("retired tool connection cards", () => {
  it("shows a retirement notice without account setup or grant controls", async () => {
    renderBody();
    await flush();
    expect(host?.textContent).toContain("connection request is retired");
    expect(setupOptionsMock).not.toHaveBeenCalled();
    expect(completeMock).not.toHaveBeenCalled();
    expect(host?.querySelector("button")).toBeNull();
  });
});

describe("AI repair inside the card", () => {
  const interaction: ConnectionIntentInteraction = { ...pendingConnectionIntentInteraction, payload: { ...pendingConnectionIntentInteraction.payload, purpose: "ai" } };
  const connection = { id: "selected-account", name: "My Codex account", provider: "openai", method: "api_key", ownership: "personal", ownerName: "Dotta", status: "revoked" };
  it.each(["openrouter", "bedrock", "gateway"] as const)("retains the selected %s route through task-card account repair", async kind => {
    const routing = kind === "bedrock"
      ? { kind, protocol: "bedrock", region: "us-east-1", auth: "bearer", models: [] }
      : { kind, protocol: "responses", auth: "bearer", models: [], ...(kind === "gateway" ? { baseUrl: "https://gateway.example/v1" } : {}) };
    const routedConnection = { ...connection, provider: kind === "bedrock" ? "anthropic" : kind === "openrouter" ? "openrouter" : "openai", routing };
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiRepair: { connection: routedConnection, canReconnect: true } });
    completeMock.mockResolvedValue({ ...interaction, status: "accepted" });
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    expect(document.querySelector('[data-testid="shared-ai-credentials"]')).toBeNull();
    expect(routedCredentialRender.mock.lastCall![0]).toMatchObject({ companyId: interaction.companyId, agentId: interaction.payload.requestingAgentId, reconnect: routedConnection });
    await act(() => button("Reconnect routed account")!.click());
    expect(completeMock).toHaveBeenCalledWith(interaction.id, connection.id);
  });

  it.each([false, true])("requires atomic validated legacy adoption (validation fails: %s)", async (fails) => {
    const binding = { provider: "openai", method: "subscription", mode: "responsible_user" };
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiConnection: binding, aiConnectionRequiresAdoption: true });
    if (fails) adoptMock.mockRejectedValue(new Error("Connection test failed"));
    else adoptMock.mockResolvedValue({ ...interaction, status: "accepted" });
    renderBody(interaction);
    await waitForAssertion(() => expect(button("Connect OpenAI")).toBeDefined());
    await act(() => button("Connect OpenAI")!.click());
    await act(() => button("Reconnect selected account")!.click());
    expect(adoptMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Use your OpenAI account");
    expect(document.body.textContent).toContain("Your account is connected.");
    expect(document.body.textContent).toContain("This replaces the agent’s existing authentication");
    await act(() => button("Use connection and continue")!.click());
    await flush();
    expect(adoptMock).toHaveBeenCalledWith(interaction.payload.requestingAgentId, interaction.id, "new-ai-account", interaction.companyId);
    expect(updateAgentMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(completeMock).not.toHaveBeenCalled();
    if (fails) expect(document.querySelector('[role="alert"]')?.textContent).toContain("Connection test failed");
  });
  it.each(["anthropic", "openai"])("connects a missing %s default directly in the task", async (provider) => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiConnection: { provider, method: "api_key", mode: "responsible_user" } });
    completeMock.mockResolvedValue({ ...interaction, status: "accepted" });
    renderBody(interaction); await flush();
    const providerName = provider === "anthropic" ? "Claude" : "OpenAI";
    await waitForAssertion(() => expect(document.body.textContent).toContain(`Connect your ${providerName} account`));
    expect(document.body.textContent).toContain("needs your own AI connection");
    await act(() => button(`Connect ${providerName}`)!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="shared-connection-setup"]')).toBeNull();
    expect(document.querySelector('[data-testid="shared-ai-credentials"]')).not.toBeNull();
    expect(credentialRender.mock.lastCall![0]).toMatchObject({ provider, hideName: true, ownership: "personal", agentIds: [interaction.payload.requestingAgentId], allAgents: false });
    expect(credentialRender.mock.lastCall![0].connectionId).toBeUndefined();
    expect(credentialRender.mock.lastCall![0].fixedMethod).toBeUndefined();
    expect(document.body.textContent).toContain("the task will resume automatically");
    await act(() => button("Reconnect selected account")!.click());
    expect(completeMock).toHaveBeenCalledWith(interaction.id, "new-ai-account");
  });
  it("reuses authentication inline, preserves the selected account, cancels with focus, and completes", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiRepair: { connection, canReconnect: true } });
    completeMock.mockResolvedValue({ ...interaction, status: "accepted" });
    renderBody(interaction);
    await flush();
    await act(() => button("Fix connection")!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="ai-connection-inline-repair"]')?.textContent).not.toContain("My Codex account");
    expect(credentialRender.mock.lastCall![0]).toMatchObject({ name: "My Codex account", hideName: true, fixedMethod: false, connectionId: "selected-account" });
    await act(() => button("Cancel repair")!.click());
    await waitForAssertion(() => expect(document.activeElement?.getAttribute("data-testid")).toBe("connection-intent-focus-target"));
    expect(completeMock).not.toHaveBeenCalled();
    await act(() => button("Fix connection")!.click());
    await act(() => button("Reconnect selected account")!.click());
    expect(completeMock).toHaveBeenCalledWith(interaction.id, "selected-account");
  });
  it.each(["responsible_user", "delegated", "shared"] as const)("selects a different authentication method for a %s binding before resuming", async (mode) => {
    const binding = { provider: "openai", method: "api_key", mode, ...(mode !== "responsible_user" ? { connectionId: connection.id, grantId: "old-grant" } : {}) };
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiConnection: binding, aiRepair: { connection: { ...connection, grantId: "old-grant" }, canReconnect: true } });
    getAgentMock.mockResolvedValue({ id: interaction.payload.requestingAgentId, runtimeConfig: { aiConnection: binding, heartbeat: { enabled: true } } });
    completeMock.mockResolvedValue({ ...interaction, status: "accepted" });
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    await act(() => credentialRender.mock.lastCall![0].onComplete({ connectionId: "new-subscription", grantId: "new-grant", method: "subscription" }));
    await flush();
    if (mode === "responsible_user") {
      expect(setDefaultMock).toHaveBeenCalledWith(interaction.companyId, "new-grant");
      expect(updateAgentMock).not.toHaveBeenCalled();
    } else {
      expect(updateAgentMock).toHaveBeenCalledWith(interaction.payload.requestingAgentId, { runtimeConfig: { heartbeat: { enabled: true }, aiConnection: { ...binding, method: "subscription", connectionId: "new-subscription", grantId: "new-grant" } } }, interaction.companyId);
      expect(setDefaultMock).not.toHaveBeenCalled();
    }
    expect(completeMock).toHaveBeenCalledWith(interaction.id, "new-subscription");
  });
  it("keeps a failed account switch pending and retries the saved account", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiConnection: { provider: "openai", method: "api_key", mode: "responsible_user" }, aiRepair: { connection, canReconnect: true } });
    setDefaultMock.mockRejectedValueOnce(new Error("Could not select this account"));
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    await act(() => credentialRender.mock.lastCall![0].onComplete({ connectionId: "new-subscription", grantId: "new-grant", method: "subscription" }));
    await flush();
    expect(completeMock).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not select this account");
    await act(() => button("Retry using this connection")!.click());
    await flush();
    expect(completeMock).toHaveBeenCalledWith(interaction.id, "new-subscription");
  });
  it("clears an account-selection retry when its setup is abandoned", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiConnection: { provider: "openai", method: "api_key", mode: "responsible_user" }, aiRepair: { connection, canReconnect: true } });
    setDefaultMock.mockRejectedValueOnce(new Error("Could not select this account"));
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    await act(() => credentialRender.mock.lastCall![0].onComplete({ connectionId: "new-subscription", grantId: "new-grant", method: "subscription" }));
    await flush();
    expect(button("Retry using this connection")).toBeDefined();
    await act(() => button("Cancel repair")!.click());
    await act(() => button("Fix connection")!.click());
    expect(button("Retry using this connection")).toBeUndefined();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(completeMock).not.toHaveBeenCalled();
  });
  it("keeps a late credential save after cancellation from accepting the request", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiRepair: { connection, canReconnect: true } });
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    const abandoned = credentialRender.mock.lastCall![0];
    await act(() => button("Cancel repair")!.click());
    await act(() => button("Fix connection")!.click());
    await act(() => abandoned.onComplete({ connectionId: connection.id, grantId: "grant", method: "api_key" }));
    expect(completeMock).not.toHaveBeenCalled();
  });
  it("offers continuation for the restored account without another login", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [connection], aiRepair: { connection, canReconnect: true } });
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    expect(document.querySelector('[data-testid="shared-ai-credentials"]')).toBeNull();
    await act(() => button("Continue task")!.click());
    expect(completeMock).toHaveBeenCalledWith(interaction.id, connection.id);
  });
  it("does not let another user reconnect the owner's account", async () => {
    setupOptionsMock.mockResolvedValue({ interaction, existingConnections: [], aiRepair: { connection, canReconnect: false } });
    renderBody(interaction); await flush();
    await act(() => button("Fix connection")!.click());
    expect(document.body.textContent).toContain("Dotta must reconnect My Codex account");
    expect(document.querySelector('[data-testid="shared-ai-credentials"]')).toBeNull();
  });
  it("does not promise to run without credentials when declined", () => {
    renderBody({ ...interaction, status: "rejected" });
    expect(document.body.textContent).toContain("The task still needs a working AI connection");
    expect(document.body.textContent).not.toContain("can continue without it");
  });
});
