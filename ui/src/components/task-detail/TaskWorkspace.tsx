import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Columns2, EllipsisVertical, Globe, ListTodo, MessageSquareText, MousePointer2, Plus, RefreshCw, Scan, X } from "lucide-react";
import { issuesApi } from "@/api/issues";
import { playwrightBrowserApi, type BrowserCaptureMode, type PlaywrightBrowserView } from "@/api/playwright-browser";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CommentSubmissionUnknownError } from "@/lib/comment-submit-result";
import { cn } from "@/lib/utils";
import { browserPreference, useLiveBrowser } from "./use-live-browser";

function navigationUrl(value: string): string {
  const address = value.trim();
  if (!address || /^(?:https?:\/\/|about:)/i.test(address)) return address;
  if (/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[^:\s]+:\d+(?:[/?#]|$)/.test(address)) return address;
  if (/\s/.test(address) || !address.includes(".")) return `https://www.google.com/search?q=${encodeURIComponent(address)}`;
  return `https://${address}`;
}
type Selection = { x: number; y: number; width: number; height: number };

const emptyBrowser: PlaywrightBrowserView = { available: false, tabs: [] };
const browserRefreshMs = 2000;
const primaryTab = "primary";
const browserTab = (pageId: string) => `browser:${pageId}`;

export function TaskWorkspace({ companyId, issueId, mobile, enabled = true, primaryLabel = "Task", desktopHeader, children }: {
  companyId: string;
  issueId: string;
  mobile: boolean;
  enabled?: boolean;
  primaryLabel?: "Task" | "Chat";
  desktopHeader?: { target: HTMLElement | null; details: ReactNode };
  children: ReactNode;
}) {
  const [view, setView] = useState(emptyBrowser);
  const selectionKey = `soma-browser-tab:${companyId}:${issueId}`;
  const [browserSelected, setBrowserSelected] = useState(() => Boolean(browserPreference(selectionKey)));
  const [captureModes, setCaptureModes] = useState<Record<string, BrowserCaptureMode>>({});
  const [visible, setVisible] = useState(() => !document.hidden);
  const [viewer] = useState(() => {
    const previous = browserPreference("soma-browser-viewer");
    const value = previous ?? crypto.randomUUID();
    browserPreference("soma-browser-viewer", value);
    return value;
  });
  const [split, setSplit] = useState(false);
  const [addressDraft, setAddressDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hostUnavailable, setHostUnavailable] = useState(false);
  const [pageTextOpen, setPageTextOpen] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [annotationOpen, setAnnotationOpen] = useState(false);
  const [annotation, setAnnotation] = useState("");
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const keyboardRef = useRef<HTMLTextAreaElement>(null);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const operationRef = useRef(0);
  const inFlight = useRef(false);
  const selectionRef = useRef(0);
  const tabListRef = useRef<HTMLDivElement>(null);
  const browserTabsRef = useRef<HTMLDivElement>(null);
  const closedTabControl = useRef<HTMLElement | null>(null);
  const activePageId = browserSelected ? view.pageId : undefined;
  const browserVisible = !!activePageId;
  const captureKey = `${selectionKey}:${activePageId}`;
  const preference = captureModes[captureKey] ?? (browserPreference(captureKey) === "video" ? "video" : "frames");
  const live = useLiveBrowser({
    issueId, sessionId: view.sessionId, pageId: activePageId, viewer,
    preference: annotating ? "frames" : preference,
    visible: enabled && visible, frozen: annotationOpen, videoRef,
  });

  function toggleCapture() {
    const mode = preference === "video" ? "frames" : "video";
    browserPreference(captureKey, mode);
    setCaptureModes((modes) => ({ ...modes, [captureKey]: mode }));
  }
  const address = addressDraft ?? view.url ?? "";
  const showSplit = browserVisible && split && !mobile;
  const selected = activePageId ? browserTab(activePageId) : primaryTab;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let refreshing = false;
    async function refreshBrowser() {
      setVisible(!document.hidden);
      if (document.hidden || inFlight.current || refreshing) return;
      refreshing = true;
      const sequence = operationRef.current;
      const selection = selectionRef.current;
      try {
        const state = await playwrightBrowserApi.tabs(issueId, controller.signal);
        if (controller.signal.aborted || document.hidden || sequence !== operationRef.current || selection !== selectionRef.current) return;
        const { available, sessionId, tabs = [], ended } = state;
        setHostUnavailable(Boolean(state.unavailable));
        setView((previous) => {
          const lastPage = previous.sessionId === sessionId ? previous.pageId ?? browserPreference(selectionKey) : browserPreference(selectionKey);
          const listedPage = tabs.find(({ pageId }) => pageId === lastPage);
          return { available, sessionId, tabs, ended: ended || Boolean(!available && !state.unavailable && (previous.sessionId || previous.ended)), ...listedPage };
        });
      } catch {
        if (!controller.signal.aborted && !document.hidden) setHostUnavailable(true);
      } finally {
        refreshing = false;
      }
    }

    void refreshBrowser();
    const timer = window.setInterval(refreshBrowser, browserRefreshMs);
    document.addEventListener("visibilitychange", refreshBrowser);
    window.addEventListener("focus", refreshBrowser);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshBrowser);
      window.removeEventListener("focus", refreshBrowser);
    };
  }, [enabled, issueId, selectionKey]);

  useEffect(() => {
    if (activePageId) browserPreference(selectionKey, activePageId);
  }, [activePageId, selectionKey]);

  useEffect(() => {
    return () => {
      operationRef.current += 1;
      inFlight.current = false;
    };
  }, [enabled, issueId]);

  useEffect(() => {
    const control = closedTabControl.current;
    if (!control || control.isConnected) return;
    closedTabControl.current = null;
    if (document.activeElement === document.body) {
      tabListRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    }
  }, [view]);

  useEffect(() => {
    const strip = browserTabsRef.current;
    const card = strip?.querySelector('[data-selected="true"]');
    if ((!mobile && !desktopHeader) || !strip || !card) return;
    const viewport = strip.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    strip.scrollLeft += Math.min(0, bounds.left - viewport.left) + Math.max(0, bounds.right - viewport.right);
  }, [mobile, desktopHeader?.target, selected]);

  const run = useCallback(async (operation: () => Promise<PlaywrightBrowserView>, selectPage = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const sequence = ++operationRef.current;
    const selection = selectionRef.current;
    setBusy(true);
    setError(null);
    try {
      const next = await operation();
      if (operationRef.current !== sequence) return;
      setView(next);
      setAddressDraft(null);
      if (!next.pageId) setBrowserSelected(false);
      else if (selectPage && selectionRef.current === selection) setBrowserSelected(true);
    } catch (cause) {
      if (operationRef.current === sequence) setError(cause instanceof Error ? cause.message : "Browser request failed.");
    } finally {
      if (operationRef.current === sequence) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }, []);

  function addTab() {
    void run(async () => {
      const state = await playwrightBrowserApi.tabs(issueId);
      if (!state.available) {
        const opened = await playwrightBrowserApi.action(issueId, { action: "open" });
        const startingPage = opened.pageId ?? opened.tabs?.[0]?.pageId;
        const initial = startingPage ? opened : await playwrightBrowserApi.tabs(issueId);
        const pageId = startingPage ?? initial.tabs?.[0]?.pageId;
        if (pageId) return { ...initial, ...initial.tabs?.find((tab) => tab.pageId === pageId), pageId };
      }
      const created = await playwrightBrowserApi.createTab(issueId);
      if (!created.pageId) throw new Error("The browser service did not return a new tab.");
      return created;
    }, true);
  }

  function showPrimaryPane() {
    selectionRef.current += 1;
    setBrowserSelected(false);
    browserPreference(selectionKey, null);
  }

  function selectTab(value: string) {
    if (value === primaryTab) {
      showPrimaryPane();
      return;
    }
    const tab = view.tabs?.find(({ pageId }) => browserTab(pageId) === value);
    if (!tab) return;
    selectionRef.current += 1;
    setView((previous) => ({ ...previous, ...tab }));
    setAddressDraft(null);
    setAnnotating(false);
    setSelection(null);
    setBrowserSelected(true);
  }

  function closeTab(pageId: string, control: HTMLElement) {
    closedTabControl.current = control;
    void run(async () => {
      const state = await playwrightBrowserApi.closeTab(issueId, pageId, viewer);
      const tabs = state.tabs ?? [];
      const index = view.tabs?.findIndex((tab) => tab.pageId === pageId) ?? 0;
      if (pageId !== view.pageId && tabs.some((tab) => tab.pageId === view.pageId)) return { ...view, tabs };
      const next = tabs[Math.max(0, Math.min(index, tabs.length - 1))];
      if (browserVisible && next) return { ...state, ...next };
      return { available: state.available, sessionId: state.sessionId, tabs };
    });
  }

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !browserVisible || annotating) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport!.clientHeight : 1;
      live.send({ action: "wheel", x: Math.max(-4000, Math.min(4000, event.deltaX * scale)), y: Math.max(-4000, Math.min(4000, event.deltaY * scale)) });
    }
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => viewport.removeEventListener("wheel", wheel);
  }, [annotating, browserVisible, live.send]);

  function pageKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { viewportRef.current?.focus(); return; }
    const modifiers = [event.ctrlKey && "Control", event.metaKey && "Meta", event.altKey && "Alt", event.shiftKey && "Shift"].filter(Boolean);
    const special = /^(?:Enter|Tab|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Backspace|Delete|PageUp|PageDown|Home|End)$/;
    const command = event.ctrlKey || event.metaKey || event.altKey;
    if (command ? !/^[a-z0-9]$/i.test(event.key) : !special.test(event.key)) return;
    // A second Tab can leave the remote viewport after Esc restores local focus.
    event.preventDefault();
    live.send({ action: "key", key: [...modifiers, command ? event.key.toLowerCase() : event.key].join("+") });
  }

  function pageClick(event: React.MouseEvent<HTMLElement>, button: "left" | "middle" | "right" = "left") {
    if (annotating || annotationOpen || busy || touch.current?.moved) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    keyboardRef.current?.focus({ preventScroll: true });
    live.send({ action: "pointer", x, y, button, count: Math.max(1, Math.min(3, event.detail)) });
  }

  function coordinates(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    };
  }

  function startSelection(event: PointerEvent<HTMLDivElement>) {
    if (!annotating || busy) return;
    suppressNextClickRef.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = coordinates(event); dragRef.current = { x: point.x, y: point.y };
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 });
  }
  function moveSelection(event: PointerEvent<HTMLDivElement>) {
    if (!annotating || !dragRef.current) return;
    const point = coordinates(event); const start = dragRef.current;
    setSelection({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) });
  }
  function finishSelection(event: PointerEvent<HTMLDivElement>) {
    if (!annotating || !dragRef.current) return;
    moveSelection(event); dragRef.current = null; setAnnotating(false); setAnnotationOpen(true);
    suppressNextClickRef.current = true;
  }

  async function submitAnnotation() {
    const image = imageRef.current; const selected = selection;
    if (!image || !selected || !annotation.trim() || live.control?.private) return;
    setSavingAnnotation(true); setError(null);
    let uploadedId: string | undefined;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare the annotated screenshot.");
      context.drawImage(image, 0, 0);
      const scaleX = image.naturalWidth / image.getBoundingClientRect().width;
      const scaleY = image.naturalHeight / image.getBoundingClientRect().height;
      const sx = selected.x * scaleX; const sy = selected.y * scaleY;
      const sw = selected.width * scaleX; const sh = selected.height * scaleY;
      context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--ring").trim() || "currentColor"; context.lineWidth = Math.max(3, image.naturalWidth / 500); context.setLineDash([context.lineWidth * 2, context.lineWidth]);
      context.strokeRect(sx, sy, sw, sh);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not create annotated screenshot.")), "image/png"));
      const file = new File([blob], "browser-annotation.png", { type: "image/png" });
      const uploaded = await issuesApi.uploadAttachment(companyId, issueId, file);
      uploadedId = uploaded.id;
      const details = `Browser annotation on ${view.title || view.url || "current page"}${view.url ? ` (${view.url})` : ""}.`;
      await issuesApi.addComment(issueId, `${details}\n\n${annotation.trim()}`, false, false, [uploaded.id], crypto.randomUUID());
      setAnnotationOpen(false); setAnnotation(""); setSelection(null);
    } catch (cause) {
      if (uploadedId && !(cause instanceof CommentSubmissionUnknownError)) await issuesApi.deleteAttachment(uploadedId).catch(() => undefined);
      setError(cause instanceof CommentSubmissionUnknownError
        ? "The comment may have been saved. The screenshot was kept; check the task conversation before trying again."
        : cause instanceof Error ? cause.message : "Could not add the browser annotation.");
    } finally { setSavingAnnotation(false); }
  }

  const pageReady = view.available && !!view.pageId && !!live.control;
  const shownSelection = selection && imageRef.current ? {
    left: `${selection.x / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    top: `${selection.y / Math.max(1, imageRef.current.clientHeight) * 100}%`,
    width: `${selection.width / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    height: `${selection.height / Math.max(1, imageRef.current.clientHeight) * 100}%`,
  } : null;

  if (!enabled) return children;

  const PrimaryIcon = primaryLabel === "Task" ? ListTodo : MessageSquareText;
  const splitLabel = `Show ${primaryLabel.toLowerCase()} beside browser`;
  const tabStrip = (
      <div data-slot="task-workspace-tab-strip" className={cn(
        "flex items-center gap-1",
        desktopHeader ? "min-w-0 flex-1" : "w-full shrink-0 border-b border-border px-1",
      )}>
        <TabsList ref={tabListRef} aria-label="Task workspace" className={cn(
          "min-w-0 justify-start gap-1 bg-transparent px-0",
          mobile && "py-0 group-data-[orientation=horizontal]/tabs:h-auto",
          desktopHeader && "h-9",
        )}>
          <div className={cn(mobile ? "task-workspace-mobile-tab side-panel-tab-card ml-1 shrink-0" : "contents",
            mobile && (selected === primaryTab ? "side-panel-tab-card-selected" : "side-panel-tab-card-idle"))}>
            <TabsTrigger value={primaryTab} title={desktopHeader ? primaryLabel : undefined}
              className="shrink-0 flex-none gap-2 rounded-md" onClick={showPrimaryPane}>
              <PrimaryIcon aria-hidden="true" />{desktopHeader
                ? <span className="@max-sm/task-header:sr-only">{primaryLabel}</span>
                : primaryLabel}
            </TabsTrigger>
          </div>
          <div ref={browserTabsRef} className={cn("flex min-w-0 items-center gap-1 overflow-x-auto p-1",
            mobile && "py-2 overscroll-x-contain scrollbar-none")}>
            {view.tabs?.map(({ pageId, title, url }) => {
              const label = title || (url === "about:blank" ? "" : url) || "New tab";
              return (
                <div key={pageId} className={cn("shrink-0", mobile
                  ? cn("task-workspace-mobile-tab side-panel-tab-card max-w-full", selected === browserTab(pageId)
                    ? "side-panel-tab-card-selected" : "side-panel-tab-card-idle")
                  : "flex items-center rounded-md data-[selected=true]:bg-accent")}
                  data-selected={selected === browserTab(pageId)}>
                  <TabsTrigger value={browserTab(pageId)} title={label} disabled={busy}
                    className={cn("max-w-48 justify-start gap-2 rounded-md data-[state=active]:bg-transparent", mobile && "min-w-0")}
                    onKeyDown={(event) => {
                      if (event.key !== "Delete") return;
                      event.preventDefault();
                      closeTab(pageId, event.currentTarget);
                    }}>
                    <Globe aria-hidden="true" /><span className={cn("truncate", desktopHeader && "@max-sm/task-header:sr-only")}>{label}</span>
                  </TabsTrigger>
                  <Button type="button" size="icon-sm" variant="ghost" disabled={busy}
                    className="size-6 shrink-0 text-muted-foreground"
                    aria-label={`Close tab: ${label}`} title={`Close tab: ${label}`}
                    onClick={(event) => closeTab(pageId, event.currentTarget)}>
                    <X aria-hidden="true" />
                  </Button>
                </div>
              );
            })}
          </div>
        </TabsList>
        <Button type="button" size="icon-sm" variant="ghost" className={cn("shrink-0", desktopHeader && "@max-sm/task-header:size-7")}
          aria-label="New browser tab" title="New browser tab" disabled={busy} onClick={addTab}>
          <Plus aria-hidden="true" />
        </Button>
        {!mobile && browserVisible && <Button type="button" size="icon-sm" variant="ghost" className={cn(
          "shrink-0",
          desktopHeader ? "@max-sm/task-header:hidden" : "ms-auto",
        )}
          aria-label={splitLabel} title={splitLabel} aria-pressed={showSplit}
          onClick={() => setSplit((value) => !value)}>
          <Columns2 aria-hidden="true" />
        </Button>}
      </div>
  );
  return (
    <Tabs value={selected} activationMode="manual" onValueChange={selectTab}
      className="h-full min-h-0 w-full min-w-0 gap-0">
      {desktopHeader?.target
        ? createPortal(<>{tabStrip}{desktopHeader.details}</>, desktopHeader.target)
        : !desktopHeader && tabStrip}
      {view.ended && !browserVisible && <p role="status" className="shrink-0 px-2 py-1 text-xs text-muted-foreground">The browser session ended.</p>}
      {hostUnavailable && !error && <p role="status" className="shrink-0 px-2 py-1 text-xs text-muted-foreground">Browser host unavailable.</p>}
      {error && <p role="alert" className="shrink-0 px-2 py-1 text-xs text-destructive">{error}</p>}
      <div className={cn("relative flex min-h-0 min-w-0 flex-1", mobile ? "flex-col" : "flex-row")}>
        <TabsContent value={primaryTab} forceMount
          inert={browserVisible && !showSplit}
          className={cn("min-h-0 min-w-0", browserVisible && !showSplit && (mobile ? "hidden" : "invisible"),
            showSplit && "w-1/2 flex-none border-e border-border")}>
          {children}
        </TabsContent>
        {browserVisible && (
          <TabsContent value={selected} className={cn("flex min-h-0 min-w-0 flex-col gap-2 p-2",
            !mobile && !showSplit && "absolute inset-0",
            desktopHeader && "@container/browser-toolbar")}>
            <div data-item-actions className="flex min-h-10 shrink-0 items-center gap-1 @max-sm/browser-toolbar:flex-wrap" role="toolbar" aria-label="Browser">
              <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-1">
                <Button type="button" size="icon" variant="ghost" aria-label="Go back" title="Back" onClick={() => live.send({ action: "back" })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowLeft /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Go forward" title="Forward" onClick={() => live.send({ action: "forward" })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowRight /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Refresh page" title="Refresh" onClick={() => live.send({ action: "refresh" })} disabled={busy || !pageReady} className="size-8 rounded-full"><RefreshCw /></Button>
              </div>
              <Button type="button" variant={annotating ? "secondary" : "ghost"} aria-pressed={annotating} aria-label="Annotate page" title="Annotate page" onClick={() => { setSelection(null); setAnnotating((value) => !value); }} disabled={busy || !live.preview || live.control?.private} className="h-10 shrink-0 gap-2 rounded-full px-3">
                <Scan /> <span className="hidden sm:inline @max-sm/browser-toolbar:sr-only">Annotate</span>
              </Button>
              <form className="relative min-w-0 flex-1 @max-sm/browser-toolbar:order-last @max-sm/browser-toolbar:basis-full" onSubmit={(event) => {
                event.preventDefault(); if (!view.pageId) return;
                const url = navigationUrl(address); if (url) { setAddressDraft(null); live.send({ action: "navigate", url }); }
              }}>
                <Input aria-label="Browser address" type="text" inputMode="url" value={address} maxLength={4096} autoComplete="off" spellCheck={false} onChange={(event) => setAddressDraft(event.target.value)} disabled={busy || !pageReady} placeholder="Search or enter address" className="h-10 rounded-full bg-muted px-4" />
              </form>
              <DropdownMenu>
                <DropdownMenuTrigger itemActions asChild><Button type="button" size="icon" variant="ghost" aria-label="Browser options" title="Browser options" disabled={busy || !view.available} className="size-10 shrink-0 rounded-full"><EllipsisVertical /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {desktopHeader && <DropdownMenuItem role="menuitemcheckbox" aria-checked={showSplit}
                    onSelect={() => setSplit((value) => !value)}>
                    <Columns2 />{splitLabel}
                  </DropdownMenuItem>}
                  <DropdownMenuItem disabled={!live.control} onSelect={() => live.send({ action: live.control?.control === "mine" ? "release" : "takeover" })}>
                    <MousePointer2 />{live.control?.control === "mine" ? "Release control" : "Take control"}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!live.control || live.control.control === "other"} onSelect={() => live.send({ action: "privacy", enabled: !live.control?.private })}>
                    {live.control?.private ? "End private sign-in" : "Private sign-in"}
                  </DropdownMenuItem>
                  <DropdownMenuItem role="menuitemcheckbox" aria-checked={preference === "video"} onSelect={toggleCapture}>Encoded video</DropdownMenuItem>
                  <DropdownMenuItem disabled={!pageReady || live.control?.private} onSelect={() => {
                    if (!view.pageId) return;
                    void run(async () => {
                      const result = await playwrightBrowserApi.action(issueId, { action: "snapshot", pageId: view.pageId });
                      setPageTextOpen(true);
                      return { ...view, text: result.text };
                    });
                  }}><MessageSquareText />View page text</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void run(() => playwrightBrowserApi.action(issueId, { action: "close" }))} className="text-destructive focus:text-destructive"><X />Close browser session</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {live.inputError && <p role="status" className="text-xs text-muted-foreground">{live.inputError}</p>}
            {live.control?.private && <p role="status" className="text-xs text-muted-foreground">Private sign-in is on.</p>}
            {live.fallback && <p role="status" className="text-xs text-muted-foreground">Showing live frames. Encoded video is unavailable.</p>}
            <div ref={viewportRef} tabIndex={0} aria-label="Browser preview. Press Enter to type into the page, or Escape to return."
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && event.key === "Enter") {
                  event.preventDefault();
                  keyboardRef.current?.focus();
                }
              }}
              className="relative flex min-h-0 flex-1 items-stretch justify-stretch overflow-hidden rounded-md bg-background">
              {live.preview ? <div className={cn("relative flex min-h-0 min-w-0 flex-1 touch-none items-center justify-center overflow-hidden", annotating && "cursor-crosshair")}
                onPointerDown={(event) => {
                  if (event.pointerType === "touch" && !annotating) touch.current = { x: event.clientX, y: event.clientY, moved: false };
                  else { touch.current = null; startSelection(event); }
                }}
                onPointerMove={(event) => {
                  const current = touch.current;
                  if (!current || annotating) { moveSelection(event); return; }
                  const x = current.x - event.clientX;
                  const y = current.y - event.clientY;
                  if (!current.moved && Math.abs(x) + Math.abs(y) < 4) return;
                  touch.current = { x: event.clientX, y: event.clientY, moved: true };
                  live.send({ action: "wheel", x, y });
                }}
                onPointerUp={finishSelection}
                onClickCapture={(event) => {
                  if (suppressNextClickRef.current || touch.current?.moved) {
                    suppressNextClickRef.current = false;
                    touch.current = null;
                    event.preventDefault();
                    event.stopPropagation();
                  }
                }}>
                {live.preview.mode === "video"
                  ? <video ref={videoRef} src={live.preview.url} aria-label="Browser page" muted playsInline
                      className="block h-full w-full select-none object-fill" onClick={(event) => pageClick(event)} onContextMenu={(event) => { event.preventDefault(); pageClick(event, "right"); }} />
                  : <img ref={imageRef} src={live.preview.url} alt="Browser page" draggable={false}
                      className="block h-full w-full select-none object-fill" onClick={(event) => pageClick(event)} onContextMenu={(event) => { event.preventDefault(); pageClick(event, "right"); }} />}
                {shownSelection && <div aria-label="Annotation selection" className="pointer-events-none absolute border-2 border-primary bg-primary/10" style={shownSelection} />}
                {annotating && <div className="pointer-events-none absolute inset-x-0 top-0 bg-background/90 px-3 py-2 text-center text-sm text-foreground">Drag to select the area you want to annotate</div>}
              </div> : <div role="status" className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">{{
                private: "This tab is in private sign-in.",
                unavailable: "Browser host unavailable.",
                ended: "The browser session ended.",
                ready: "Waiting for a browser frame…",
                connecting: "Connecting to browser…",
              }[live.status]}</div>}
              <textarea ref={keyboardRef} aria-label="Type into browser page" tabIndex={-1} autoComplete="off" autoCapitalize="off" spellCheck={false}
                className="sr-only"
                onKeyDown={pageKey}
                onCompositionEnd={(event) => {
                  if (event.data) live.send({ action: "text", text: event.data.slice(0, 2000) });
                  event.currentTarget.value = "";
                }}
                onInput={(event) => {
                  if ((event.nativeEvent as InputEvent).isComposing) return;
                  const target = event.currentTarget;
                  if (target.value) live.send({ action: "text", text: target.value.slice(0, 2000) });
                  target.value = "";
                }} />
            </div>
            <Dialog open={annotationOpen} onOpenChange={(open) => { if (!savingAnnotation) { setAnnotationOpen(open); if (!open) { setSelection(null); setAnnotation(""); } } }}>
              <DialogContent>
                <DialogHeader><DialogTitle>Annotate page</DialogTitle><DialogDescription className="truncate">{view.title || view.url || "Selected browser area"}</DialogDescription></DialogHeader>
                <Textarea aria-label="Annotation note" value={annotation} onChange={(event) => setAnnotation(event.target.value)} placeholder="What should the team notice here?" maxLength={4000} />
                <DialogFooter><Button variant="ghost" disabled={savingAnnotation} onClick={() => { setAnnotationOpen(false); setSelection(null); setAnnotation(""); }}>Cancel</Button><Button onClick={() => void submitAnnotation()} disabled={savingAnnotation || !annotation.trim() || !selection?.width || !selection?.height}>{savingAnnotation ? "Adding…" : "Add comment"}</Button></DialogFooter>
              </DialogContent>
            </Dialog>
            <Dialog open={pageTextOpen} onOpenChange={setPageTextOpen}>
              <DialogContent className="max-h-(--sz-85vh) overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>Page text</DialogTitle><DialogDescription className="truncate">{view.title || view.url}</DialogDescription></DialogHeader><pre className="max-h-(--sz-60vh) overflow-auto whitespace-pre-wrap rounded-md border p-3 text-xs">{view.text || "No page text available."}</pre></DialogContent>
            </Dialog>
          </TabsContent>
        )}
      </div>
    </Tabs>
  );
}
