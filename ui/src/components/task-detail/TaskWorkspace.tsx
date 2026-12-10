import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Columns2, EllipsisVertical, Globe, ListTodo, MessageSquareText, MousePointer2, Plus, RefreshCw, Scan, X } from "lucide-react";
import { issuesApi } from "@/api/issues";
import { playwrightBrowserApi, type PlaywrightBrowserAction, type PlaywrightBrowserView } from "@/api/playwright-browser";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CommentSubmissionUnknownError } from "@/lib/comment-submit-result";
import { cn } from "@/lib/utils";

function navigationUrl(value: string): string {
  const address = value.trim();
  if (!address || /^(?:https?:\/\/|about:)/i.test(address)) return address;
  if (/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[^:\s]+:\d+(?:[/?#]|$)/.test(address)) return address;
  if (/\s/.test(address) || !address.includes(".")) return `https://www.google.com/search?q=${encodeURIComponent(address)}`;
  return `https://${address}`;
}
type Selection = { x: number; y: number; width: number; height: number };

const emptyBrowser: PlaywrightBrowserView = { available: false, tabs: [] };
const primaryTab = "primary";
const browserTab = (pageId: string) => `browser:${pageId}`;

export function TaskWorkspace({ companyId, issueId, mobile, enabled = true, primaryLabel = "Task", children }: {
  companyId: string;
  issueId: string;
  mobile: boolean;
  enabled?: boolean;
  primaryLabel?: "Task" | "Chat";
  children: ReactNode;
}) {
  const [view, setView] = useState(emptyBrowser);
  const [browserSelected, setBrowserSelected] = useState(false);
  const [split, setSplit] = useState(false);
  const [address, setAddress] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typingOpen, setTypingOpen] = useState(false);
  const [pageTextOpen, setPageTextOpen] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [annotationOpen, setAnnotationOpen] = useState(false);
  const [annotation, setAnnotation] = useState("");
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const resizeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSize = useRef("");
  const operationRef = useRef(0);
  const inFlight = useRef(false);
  const selectionRef = useRef(0);
  const tabListRef = useRef<HTMLDivElement>(null);
  const closedTabControl = useRef<HTMLElement | null>(null);
  const browserVisible = browserSelected && !!view.pageId;
  const showSplit = browserVisible && split && !mobile;
  const selected = browserVisible ? browserTab(view.pageId!) : primaryTab;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const sequence = operationRef.current;
    void playwrightBrowserApi.tabs(issueId, controller.signal).then((state) => {
      if (!controller.signal.aborted && sequence === operationRef.current) setView(state);
    }).catch(() => {
      // Keep the thread usable even when the browser service is offline.
    });
    return () => {
      controller.abort();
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

  const loadPage = useCallback(async (state: PlaywrightBrowserView, pageId: string): Promise<PlaywrightBrowserView> => {
    // Keep the tab list in sync even when its preview cannot be captured.
    const [screenshot, snapshot] = await Promise.allSettled([
      playwrightBrowserApi.action(issueId, { action: "screenshot", pageId }),
      playwrightBrowserApi.action(issueId, { action: "snapshot", pageId }),
    ]);
    const page = state.tabs?.find((tab) => tab.pageId === pageId);
    const details = snapshot.status === "fulfilled" ? snapshot.value : page;
    return { ...state, ...details, pageId, png: screenshot.status === "fulfilled" ? screenshot.value.png : undefined };
  }, [issueId]);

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
      setAddress(next.url ?? "");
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
        if (pageId) return loadPage(initial, pageId);
      }
      const created = await playwrightBrowserApi.createTab(issueId);
      if (!created.pageId) throw new Error("The browser service did not return a new tab.");
      return loadPage(created, created.pageId);
    }, true);
  }

  function showPrimaryPane() {
    selectionRef.current += 1;
    setBrowserSelected(false);
  }

  function selectTab(value: string) {
    if (value === primaryTab) {
      showPrimaryPane();
      return;
    }
    const tab = view.tabs?.find(({ pageId }) => browserTab(pageId) === value);
    if (tab) void run(async () => {
      const current = await playwrightBrowserApi.tabs(issueId);
      if (!current.tabs?.some(({ pageId }) => pageId === tab.pageId)) return current;
      return loadPage(current, tab.pageId);
    }, true);
  }

  function closeTab(pageId: string, control: HTMLElement) {
    closedTabControl.current = control;
    void run(async () => {
      const state = await playwrightBrowserApi.closeTab(issueId, pageId);
      const tabs = state.tabs ?? [];
      const index = view.tabs?.findIndex((tab) => tab.pageId === pageId) ?? 0;
      if (pageId !== view.pageId && tabs.some((tab) => tab.pageId === view.pageId)) return { ...view, tabs };
      const next = tabs[Math.max(0, Math.min(index, tabs.length - 1))];
      if (browserVisible && next) return loadPage(state, next.pageId);
      return { available: state.available, tabs };
    });
  }

  const act = useCallback(async (input: PlaywrightBrowserAction) => {
    await run(async () => {
      const next = await playwrightBrowserApi.action(issueId, input);
      if (input.action === "close") return emptyBrowser;
      return view.pageId ? loadPage({ ...view, ...next }, view.pageId) : next;
    });
  }, [issueId, loadPage, run, view]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !browserVisible || busy || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box?.width || !box.height) return;
      const width = Math.max(320, Math.min(3840, Math.round(box.width)));
      const height = Math.max(240, Math.min(2160, Math.round(box.height)));
      const dimensions = `${width}x${height}:${view.pageId}`;
      if (lastSize.current === dimensions) return;
      if (resizeTimer.current) clearTimeout(resizeTimer.current);
      resizeTimer.current = setTimeout(() => {
        if (inFlight.current) return;
        lastSize.current = dimensions;
        void act({ action: "resize", pageId: view.pageId, width, height });
      }, 220);
    });
    observer.observe(viewport);
    return () => { observer.disconnect(); if (resizeTimer.current) clearTimeout(resizeTimer.current); };
  }, [act, browserVisible, busy, view.pageId]);

  function coordinates(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)), y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)), width: bounds.width, height: bounds.height };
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
    if (!image || !selected || !annotation.trim() || !view.png) return;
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

  const pageReady = view.available && !!view.pageId;
  const shownSelection = selection && imageRef.current ? {
    left: `${selection.x / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    top: `${selection.y / Math.max(1, imageRef.current.clientHeight) * 100}%`,
    width: `${selection.width / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    height: `${selection.height / Math.max(1, imageRef.current.clientHeight) * 100}%`,
  } : null;

  if (!enabled) return children;

  const PrimaryIcon = primaryLabel === "Task" ? ListTodo : MessageSquareText;
  const splitLabel = `Show ${primaryLabel.toLowerCase()} beside browser`;
  return (
    <Tabs value={selected} activationMode="manual" onValueChange={selectTab}
      className={cn("w-full min-w-0 gap-0", !mobile && "h-full min-h-0")}>
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-1">
        <TabsList ref={tabListRef} aria-label="Task workspace" className="min-w-0 justify-start gap-1 bg-transparent px-0">
          <TabsTrigger value={primaryTab} className="shrink-0 flex-none gap-2 rounded-md" onClick={showPrimaryPane}>
            <PrimaryIcon aria-hidden="true" />{primaryLabel}
          </TabsTrigger>
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto p-1">
            {view.tabs?.map(({ pageId, title, url }) => {
              const label = title || (url === "about:blank" ? "" : url) || "New tab";
              return (
                <div key={pageId} className="flex shrink-0 items-center rounded-md data-[selected=true]:bg-accent"
                  data-selected={selected === browserTab(pageId)}>
                  <TabsTrigger value={browserTab(pageId)} title={label} disabled={busy}
                    className="max-w-48 justify-start gap-2 rounded-md data-[state=active]:bg-transparent"
                    onKeyDown={(event) => {
                      if (event.key !== "Delete") return;
                      event.preventDefault();
                      closeTab(pageId, event.currentTarget);
                    }}>
                    <Globe aria-hidden="true" /><span className="truncate">{label}</span>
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
        <Button type="button" size="icon-sm" variant="ghost" className="shrink-0"
          aria-label="New browser tab" title="New browser tab" disabled={busy} onClick={addTab}>
          <Plus aria-hidden="true" />
        </Button>
        {!mobile && browserVisible && <Button type="button" size="icon-sm" variant="ghost" className="ms-auto shrink-0"
          aria-label={splitLabel} title={splitLabel} aria-pressed={showSplit}
          onClick={() => setSplit((value) => !value)}>
          <Columns2 aria-hidden="true" />
        </Button>}
      </div>
      {error && <p role="alert" className="shrink-0 px-2 py-1 text-xs text-destructive">{error}</p>}
      <div className={cn("relative flex min-w-0 flex-col", !mobile && "min-h-0 flex-1 flex-row",
        mobile && browserVisible && "h-(--sz-85vh)")}>
        <TabsContent value={primaryTab} forceMount
          inert={browserVisible && !showSplit}
          className={cn("min-h-0 min-w-0", browserVisible && !showSplit && (mobile ? "hidden" : "invisible"),
            showSplit && "w-1/2 flex-none border-e border-border")}>
          {children}
        </TabsContent>
        {browserVisible && (
          <TabsContent value={selected} className={cn("flex min-h-0 min-w-0 flex-col gap-2 p-2",
            !mobile && !showSplit && "absolute inset-0")}>
            <div data-item-actions className="flex min-h-10 shrink-0 items-center gap-1" role="toolbar" aria-label="Browser">
              <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-1">
                <Button type="button" size="icon" variant="ghost" aria-label="Go back" title="Back" onClick={() => view.pageId && void act({ action: "back", pageId: view.pageId })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowLeft /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Go forward" title="Forward" onClick={() => view.pageId && void act({ action: "forward", pageId: view.pageId })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowRight /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label="Refresh page" title="Refresh" onClick={() => view.pageId && void act({ action: "refresh", pageId: view.pageId })} disabled={busy || !view.available} className="size-8 rounded-full"><RefreshCw /></Button>
              </div>
              <Button type="button" variant={annotating ? "secondary" : "ghost"} aria-pressed={annotating} aria-label="Annotate page" title="Annotate page" onClick={() => { setSelection(null); setAnnotating((value) => !value); }} disabled={busy || !view.png} className="h-10 shrink-0 gap-2 rounded-full px-3">
                <Scan /> <span className="hidden sm:inline">Annotate</span>
              </Button>
              <form className="relative min-w-0 flex-1" onSubmit={(event) => {
                event.preventDefault(); if (!view.pageId) return;
                const url = navigationUrl(address); setAddress(url); void act({ action: "navigate", pageId: view.pageId, url });
              }}>
                <Input aria-label="Browser address" type="text" inputMode="url" value={address} maxLength={4096} autoComplete="off" spellCheck={false} onChange={(event) => setAddress(event.target.value)} disabled={busy || !pageReady} placeholder="Search or enter address" className="h-10 rounded-full bg-muted px-4" />
              </form>
              <DropdownMenu>
                <DropdownMenuTrigger itemActions asChild><Button type="button" size="icon" variant="ghost" aria-label="Browser options" title="Browser options" disabled={busy || !view.available} className="size-10 shrink-0 rounded-full"><EllipsisVertical /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem aria-label={view.takenOver ? "Resume agent control" : "Take control"} onSelect={() => void act({ action: view.takenOver ? "resume" : "takeover" })}><MousePointer2 />{view.takenOver ? "Resume agent control" : "Take control"}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTypingOpen((open) => !open)}>{typingOpen ? "Hide typing controls" : "Type into page…"}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => view.pageId && void act({ action: "press", pageId: view.pageId, key: "Enter" })} disabled={!pageReady}>Press Enter</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setPageTextOpen(true)} disabled={!view.text}><MessageSquareText />View page text</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void act({ action: "close" })} className="text-destructive focus:text-destructive"><X />Close browser session</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div ref={viewportRef} className="relative flex min-h-0 flex-1 items-stretch justify-stretch overflow-hidden rounded-md bg-background" style={{ containerType: "size" }}>
              {view.png ? <div className={`relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden ${annotating ? "cursor-crosshair" : ""}`} onPointerDown={startSelection} onPointerMove={moveSelection} onPointerUp={finishSelection} onClickCapture={(event) => {
                if (suppressNextClickRef.current) { suppressNextClickRef.current = false; event.preventDefault(); event.stopPropagation(); }
              }}>
                <img ref={imageRef} src={`data:image/png;base64,${view.png}`} alt="Playwright browser page. Click the page to interact." draggable={false} className="block h-full w-full select-none object-fill" onClick={(event) => {
                  if (annotating || busy || !view.pageId) return;
                  const image = imageRef.current; if (!image) return;
                  const bounds = image.getBoundingClientRect();
                  if (!bounds.width || !bounds.height) return;
                  const x = Math.floor((event.clientX - bounds.left) * image.naturalWidth / bounds.width);
                  const y = Math.floor((event.clientY - bounds.top) * image.naturalHeight / bounds.height);
                  void act({ action: "click", pageId: view.pageId, x, y });
                }} />
                {shownSelection && <div aria-label="Annotation selection" className="pointer-events-none absolute border-2 border-primary bg-primary/10" style={shownSelection} />}
                {annotating && <div className="pointer-events-none absolute inset-x-0 top-0 bg-background/90 px-3 py-2 text-center text-sm text-foreground">Drag to select the area you want to annotate</div>}
              </div> : <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">{busy ? "Opening browser…" : "Browser preview unavailable. Refresh the page to retry."}</div>}
            </div>
            {typingOpen && view.available && <form className="flex shrink-0 items-center gap-2" aria-label="Page typing controls" onSubmit={(event) => {
              event.preventDefault(); if (view.pageId && text) void act({ action: "type", pageId: view.pageId, text });
            }}><Input aria-label="Text to type in browser" value={text} maxLength={2000} autoComplete="off" spellCheck={false} onChange={(event) => setText(event.target.value)} disabled={busy || !pageReady} placeholder="Text to type…" className="h-9" /><Button size="sm" disabled={busy || !pageReady || !text}>Type</Button></form>}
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
