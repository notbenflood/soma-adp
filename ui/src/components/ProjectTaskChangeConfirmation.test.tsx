// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RequestConfirmationInteraction } from "@soma-adp/shared";
import { ThemeProvider } from "@/context/ThemeContext";
import { projectTaskChangeConfirmationFixture as fixture } from "@/fixtures/projectTaskChangeConfirmationFixture";
import { IssueThreadInteractionCard } from "./IssueThreadInteractionCard";
import { TaskChatInteractionCard } from "./task-chat/TaskChatInteractionCard";
import { TooltipProvider } from "./ui/tooltip";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe.each(["compact", "classic"] as const)("%s project task confirmation", (surface) => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(interaction: RequestConfirmationInteraction, onAccept = vi.fn()) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const cardProps = { currentUserId: "requesting-user", onAcceptInteraction: onAccept };
    act(() => root.render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TooltipProvider>
            {surface === "compact" ? (
              <TaskChatInteractionCard
                item={{ id: interaction.id, kind: "interaction", interaction }}
                presentation={interaction.status === "pending" ? "takeover" : "timeline"}
                {...cardProps}
              />
            ) : <IssueThreadInteractionCard interaction={interaction} {...cardProps} />}
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    ));
    return [...container.querySelectorAll("button")].find((button) => button.textContent === interaction.payload.acceptLabel);
  }

  it.each(["promote", "create"] as const)("shows the exact %s review before approval", async (action) => {
    const interaction = fixture(action);
    const onAccept = vi.fn();
    const approve = render(interaction, onAccept)!;
    const review = container.querySelector('[aria-label="Project task changes to review"]')!;
    expect(review.closest("details")).toBeNull();
    expect(review.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(approve.disabled).toBe(false);
    for (const change of interaction.payload.projectTaskChanges!.changes) {
      expect(review.textContent).toContain(change.projectName);
      expect(review.textContent).toContain(change.projectId);
      if (change.action === "promote") {
        expect(review.textContent).toContain(change.issueId);
        expect(review.textContent).toContain(change.expectedParentId);
      } else {
        expect(review.textContent).toContain(change.title);
        expect(review.textContent).toContain(change.description);
      }
    }
    if (action === "promote") {
      expect(review.textContent?.match(/To: Top level in "Workshop"/g)).toHaveLength(8);
      expect(review.textContent?.match(/To: Top level in "Field Notes"/g)).toHaveLength(2);
    }
    await act(async () => approve.click());
    expect(onAccept).toHaveBeenCalledWith(interaction);
  });

  it.each(["promote", "create"] as const)("uses saved %s receipt IDs and projects on a fresh mount", (action) => {
    const interaction = JSON.parse(JSON.stringify(fixture(action, "accepted"))) as RequestConfirmationInteraction;
    render(interaction);
    const receipt = container.querySelector('ol[aria-label="Applied project task changes"]')!;
    const links = [...receipt.querySelectorAll("a")];
    const ids = interaction.result!.projectTaskChangeIssueIds!;
    expect(links.map((link) => link.getAttribute("href"))).toEqual(ids.map((id) => `/issues/${id}`));
    interaction.payload.projectTaskChanges!.changes.forEach((change, index) => {
      expect(links[index]?.closest("li")?.textContent).toContain(change.projectName);
      expect(links[index]?.closest("li")?.textContent).toContain(ids[index]);
    });
  });

  it("omits applied tasks for rejection and disables approval if review text is missing", () => {
    render(fixture("create", "rejected"));
    expect(container.querySelector('ol[aria-label="Applied project task changes"]')).toBeNull();
    const pending = fixture("create");
    expect(render({ ...pending, payload: { ...pending.payload, detailsMarkdown: null } })?.disabled).toBe(true);
  });

  it("never guesses task links from the proposal if an accepted receipt is incomplete", () => {
    const accepted = fixture("promote", "accepted");
    render({ ...accepted, result: { version: 1, outcome: "accepted", projectTaskChangeIssueIds: [] } });
    expect(container.querySelector('ol[aria-label="Applied project task changes"]')).toBeNull();
    expect(container.textContent).toContain("Applied task links are unavailable.");
  });
});

it("retains the closed details disclosure on an ordinary compact confirmation", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const input = fixture("create");
  const interaction = { ...input, payload: { ...input.payload, projectTaskChanges: undefined } };
  try {
    act(() => root.render(
      <TooltipProvider>
        <ThemeProvider>
          <TaskChatInteractionCard item={{ id: input.id, kind: "interaction", interaction }} presentation="takeover" />
        </ThemeProvider>
      </TooltipProvider>,
    ));
    expect(host.querySelector("details")?.open).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
