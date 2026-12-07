import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, EllipsisVertical, Layers2, MessageSquareText, MousePointer2, Plus, RefreshCw, Scan, X } from "lucide-react";
import { issuesApi } from "@/api/issues";
import { playwrightBrowserApi, type PlaywrightBrowserAction, type PlaywrightBrowserView } from "@/api/playwright-browser";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CommentSubmissionUnknownError } from "@/lib/comment-submit-result";

function navigationUrl(value: string): string {
  const address = value.trim();
  if (!address || /^(?:https?:\/\/|about:)/i.test(address)) return address;
  if (/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[^:\s]+:\d+(?:[/?#]|$)/.test(address)) return address;
  if (/\s/.test(address) || !address.includes(".")) return `https://www.google.com/search?q=${encodeURIComponent(address)}`;
  return `https://${address}`;
}
type Selection = { x: number; y: number; width: number; height: number };

export function TaskPlaywrightBrowserPanel({ companyId, issueId, active = true }: { companyId: string; issueId: string; active?: boolean }) {
  const [view, setView] = useState<PlaywrightBrowserView>({ available: false, tabs: [] });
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

  const loadSession = useCallback(async (preferredPageId?: string): Promise<PlaywrightBrowserView> => {
    const state = await playwrightBrowserApi.tabs(issueId);
    if (!state.available) return { available: false, tabs: [] };
    const tabs = state.tabs ?? [];
    const pageId = tabs.some((tab) => tab.pageId === preferredPageId) ? preferredPageId : tabs[0]?.pageId;
    if (!pageId) return { ...state, tabs };
    const [screenshot, snapshot] = await Promise.all([
      playwrightBrowserApi.action(issueId, { action: "screenshot", pageId }),
      playwrightBrowserApi.action(issueId, { action: "snapshot", pageId }),
    ]);
    return { ...state, ...snapshot, pageId, tabs: snapshot.tabs ?? tabs, png: screenshot.png };
  }, [issueId]);

  const run = useCallback(async (operation: () => Promise<PlaywrightBrowserView>) => {
    const sequence = ++operationRef.current;
    setBusy(true); setError(null);
    try {
      const next = await operation();
      if (operationRef.current !== sequence) return;
      setView(next); setAddress(next.url ?? "");
    } catch (cause) {
      if (operationRef.current === sequence) setError(cause instanceof Error ? cause.message : "Browser request failed.");
    } finally {
      if (operationRef.current === sequence) setBusy(false);
    }
  }, []);

  const act = useCallback(async (input: PlaywrightBrowserAction) => {
    await run(async () => {
      const next = await playwrightBrowserApi.action(issueId, input);
      if (input.action === "close") return { available: false, tabs: [] };
      return { ...await loadSession("pageId" in input ? input.pageId : view.pageId), ...(next.takenOver === undefined ? {} : { takenOver: next.takenOver }) };
    });
  }, [issueId, loadSession, run, view.pageId]);

  useEffect(() => {
    if (!active) return;
    setView({ available: false, tabs: [] }); setAddress("");
    void run(async () => {
      const existing = await loadSession();
      if (existing.available) return existing;
      await playwrightBrowserApi.action(issueId, { action: "open" });
      return loadSession();
    });
    return () => { operationRef.current += 1; };
  }, [active, issueId, loadSession, run]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !view.available || !view.pageId || !active || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      const width = Math.max(320, Math.min(3840, Math.round(box.width)));
      const height = Math.max(240, Math.min(2160, Math.round(box.height)));
      const dimensions = `${width}x${height}:${view.pageId}`;
      if (lastSize.current === dimensions) return;
      if (resizeTimer.current) clearTimeout(resizeTimer.current);
      resizeTimer.current = setTimeout(() => {
        lastSize.current = dimensions;
        void act({ action: "resize", pageId: view.pageId, width, height });
      }, 220);
    });
    observer.observe(viewport);
    return () => { observer.disconnect(); if (resizeTimer.current) clearTimeout(resizeTimer.current); };
  }, [active, act, view.available, view.pageId]);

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
  const tabs = view.tabs ?? [];
  const selectedTab = tabs.find((tab) => tab.pageId === view.pageId);
  const shownSelection = selection && imageRef.current ? {
    left: `${selection.x / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    top: `${selection.y / Math.max(1, imageRef.current.clientHeight) * 100}%`,
    width: `${selection.width / Math.max(1, imageRef.current.clientWidth) * 100}%`,
    height: `${selection.height / Math.max(1, imageRef.current.clientHeight) * 100}%`,
  } : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <div data-item-actions className="flex min-h-10 shrink-0 items-center gap-2" role="toolbar" aria-label="Browser">
        <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-muted p-1">
          <Button type="button" size="icon" variant="ghost" aria-label="Go back" title="Back" onClick={() => view.pageId && void act({ action: "back", pageId: view.pageId })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowLeft /></Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Go forward" title="Forward" onClick={() => view.pageId && void act({ action: "forward", pageId: view.pageId })} disabled={busy || !pageReady} className="size-8 rounded-full"><ArrowRight /></Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Refresh page" title="Refresh" onClick={() => view.pageId && void act({ action: "refresh", pageId: view.pageId })} disabled={busy || !view.available} className="size-8 rounded-full"><RefreshCw /></Button>
        </div>
        <Button type="button" variant={annotating ? "secondary" : "ghost"} aria-pressed={annotating} aria-label="Annotate page" title="Annotate page" onClick={() => { setSelection(null); setAnnotating((value) => !value); }} disabled={busy || !view.png} className="h-10 shrink-0 gap-2 rounded-full px-3">
          <Scan /> <span className="hidden sm:inline">Annotate</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" aria-label={`Switch browser tab, ${tabs.length} open`} disabled={!view.available || busy} className="h-10 max-w-32 shrink-0 gap-1 rounded-full px-2"><Layers2 /><span className="truncate">{selectedTab?.title || "Tab"}</span><ChevronDown /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
            {tabs.map((tab, index) => <DropdownMenuItem key={tab.pageId} aria-label={`Select browser tab ${tab.title || tab.url || index + 1}`} onSelect={() => void run(() => loadSession(tab.pageId))} className="max-w-64">
              <span className="truncate">{tab.title || tab.url || `Tab ${index + 1}`}</span>{tab.pageId === view.pageId && <span className="ml-auto text-muted-foreground">Current</span>}
            </DropdownMenuItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuItem aria-label="New browser tab" onSelect={() => void run(async () => { const created = await playwrightBrowserApi.createTab(issueId); return loadSession(created.pageId); })}><Plus />New tab</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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
            <DropdownMenuItem onSelect={() => view.pageId && void run(async () => { await playwrightBrowserApi.closeTab(issueId, view.pageId!); return loadSession(); })} disabled={!pageReady}><X />Close current tab</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void act({ action: "close" })} className="text-destructive focus:text-destructive"><X />Close browser session</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <p role="alert" className="shrink-0 truncate text-xs text-destructive" title={error}>{error}</p>}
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
        </div> : <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">{busy ? "Opening browser…" : view.available ? "Create a tab to browse." : "Browser unavailable. Reopen this tab to retry."}</div>}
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
    </div>
  );
}
