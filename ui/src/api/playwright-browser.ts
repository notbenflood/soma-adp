import { api, requestResponse } from "./client";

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
  ended?: boolean;
  unavailable?: boolean;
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
  closeTab: (issueId: string, pageId: string, viewer?: string) =>
    api.delete<PlaywrightBrowserView>(`${path(issueId)}/tabs/${encodeURIComponent(pageId)}`, undefined, viewer ? { headers: viewerHeaders(viewer) } : undefined),
  action: (issueId: string, input: PlaywrightBrowserAction, signal?: AbortSignal) =>
    api.post<PlaywrightBrowserView>(`${path(issueId)}/actions`, input, { signal }),
};

export type BrowserCaptureMode = "frames" | "video";

export type BrowserControl = { epoch: number; control: "mine" | "other" | "free"; private: boolean };

export type BrowserInput =
  | { action: "takeover" | "release" | "back" | "forward" | "refresh" }
  | { action: "privacy"; enabled: boolean }
  | { action: "pointer"; x: number; y: number; button: "left" | "middle" | "right"; count: number }
  | { action: "wheel"; x: number; y: number }
  | { action: "key"; key: string }
  | { action: "text"; text: string }
  | { action: "navigate"; url: string };

export type BrowserBinding = { sessionId: string; pageId: string; connection: string };

function viewerHeaders(viewer: string) {
  return { "X-Paperclip-Browser-Viewer": viewer };
}

export const playwrightBrowserLiveApi = {
  watch: (issueId: string, binding: BrowserBinding, mode: BrowserCaptureMode, viewer: string, signal: AbortSignal) =>
    requestResponse(`${path(issueId)}/live?${new URLSearchParams({ ...binding, mode })}`, {
      headers: viewerHeaders(viewer), cache: "no-store", signal,
    }),
  input: (issueId: string, binding: BrowserBinding, input: BrowserInput, guard: { epoch: number; sequence: number }, viewer: string, signal: AbortSignal) =>
    api.post<BrowserControl>(`${path(issueId)}/input`, { ...binding, ...input, ...guard }, { signal, headers: viewerHeaders(viewer) }),
};
