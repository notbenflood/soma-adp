import { api } from "./client";

export type PlaywrightBrowserAction =
  | { action: "open" | "takeover" | "resume" | "close" }
  | { action: "snapshot" | "screenshot"; pageId?: string }
  | { action: "resize"; pageId?: string; width: number; height: number }
  | { action: "refresh"; pageId?: string }
  | { action: "navigate"; pageId?: string; url: string }
  | { action: "back" | "forward"; pageId?: string }
  | { action: "click"; pageId?: string; x: number; y: number }
  | { action: "type"; pageId?: string; text: string }
  | { action: "press"; pageId?: string; key: string };

export interface PlaywrightBrowserTab {
  pageId: string;
  url: string;
  title: string;
}

export interface PlaywrightBrowserView {
  available: boolean;
  sessionId?: string;
  expiresInMs?: number;
  pageId?: string;
  tabs?: PlaywrightBrowserTab[];
  png?: string;
  url?: string;
  title?: string;
  text?: string;
  takenOver?: boolean;
}

const path = (issueId: string) =>
  `/issues/${encodeURIComponent(issueId)}/playwright-browser`;

export const playwrightBrowserApi = {
  current: (issueId: string, signal?: AbortSignal, pageId?: string) =>
    api.get<PlaywrightBrowserView>(`${path(issueId)}${pageId ? `?pageId=${encodeURIComponent(pageId)}` : ""}`, { cache: "no-store", signal }),
  tabs: (issueId: string, signal?: AbortSignal) =>
    api.get<PlaywrightBrowserView>(`${path(issueId)}/tabs`, { cache: "no-store", signal }),
  createTab: (issueId: string) =>
    api.post<PlaywrightBrowserView>(`${path(issueId)}/tabs`, {}),
  closeTab: (issueId: string, pageId: string) =>
    api.delete<PlaywrightBrowserView>(`${path(issueId)}/tabs/${encodeURIComponent(pageId)}`),
  action: (issueId: string, input: PlaywrightBrowserAction) =>
    api.post<PlaywrightBrowserView>(`${path(issueId)}/actions`, input),
};
