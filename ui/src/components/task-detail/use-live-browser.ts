import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError } from "@/api/client";
import { playwrightBrowserLiveApi, type BrowserBinding, type BrowserCaptureMode, type BrowserControl, type BrowserInput } from "@/api/playwright-browser";

const VIDEO_TYPE = 'video/webm; codecs="vp9"';
const MAX_RECORD = 2 * 1024 * 1024;
const MAX_INPUTS = 32;

export function videoSupported() {
  return typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(VIDEO_TYPE);
}

export function browserPreference(key: string, value?: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else if (value !== undefined) sessionStorage.setItem(key, value);
    else return sessionStorage.getItem(key);
  } catch { /* The current view still works when storage is disabled. */ }
  return null;
}

function sourceBufferFor(media: MediaSource, signal: AbortSignal): Promise<SourceBuffer> {
  return new Promise((resolve, reject) => {
    function ended() { reject(new Error("Video stream closed")); }
    signal.addEventListener("abort", ended, { once: true });
    media.addEventListener("sourceopen", () => {
      signal.removeEventListener("abort", ended);
      try { resolve(media.addSourceBuffer(VIDEO_TYPE)); }
      catch (error) { reject(error); }
    }, { once: true });
  });
}

function updateSource(buffer: SourceBuffer, update: () => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function detach() {
      signal.removeEventListener("abort", failed);
      buffer.removeEventListener("error", failed);
      buffer.removeEventListener("updateend", completed);
    }
    function failed() { detach(); reject(new Error("Video playback stopped")); }
    function completed() { detach(); resolve(); }
    if (signal.aborted) { failed(); return; }
    signal.addEventListener("abort", failed, { once: true });
    buffer.addEventListener("error", failed, { once: true });
    buffer.addEventListener("updateend", completed, { once: true });
    try { update(); }
    catch { failed(); }
  });
}

type ActiveView = {
  binding: BrowserBinding;
  controller: AbortController;
  control: BrowserControl | null;
  sequence: number;
  queue: BrowserInput[];
  running: boolean;
};

type Preview = { key: string; url: string; mode: BrowserCaptureMode };
type Status = "connecting" | "ready" | "private" | "unavailable" | "ended";

export function useLiveBrowser({
  issueId, sessionId, pageId, viewer, preference, visible, frozen, videoRef,
}: {
  issueId: string; sessionId?: string; pageId?: string; viewer: string;
  preference: BrowserCaptureMode; visible: boolean; frozen: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const viewKey = `${issueId}/${sessionId}/${pageId}`;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState<Status>("connecting");
  const [control, setControl] = useState<BrowserControl | null>(null);
  const [inputError, setInputError] = useState("");
  const [fallback, setFallback] = useState(false);
  const current = useRef<ActiveView | null>(null);
  const previewUrl = useRef<string | null>(null);
  const mode = preference === "video" && videoSupported() && !fallback ? "video" : "frames";

  useEffect(() => setFallback(false), [preference, viewKey]);
  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);

  useEffect(() => {
    if (!visible || !pageId || !sessionId || frozen) return;
    let active = true;
    const view = { sessionId, pageId };
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    function clearPreview() {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
      setPreview(null);
    }
    function show(url: string, mode: BrowserCaptureMode) {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = url;
      setPreview({ key: viewKey, url, mode });
      setStatus("ready");
    }

    async function watch() {
      const binding = { ...view, connection: crypto.randomUUID() };
      const controller = new AbortController();
      const attached: ActiveView = { binding, controller, control: null, sequence: 0, queue: [], running: false };
      current.current = attached;
      setControl(null);
      setInputError("");
      if (attempts === 0) setStatus("connecting");
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await playwrightBrowserLiveApi.watch(issueId, binding, mode, viewer, controller.signal);
        if (!response.body) throw new Error("Browser preview is unavailable");
        const reader = response.body.getReader();
        let source: SourceBuffer | undefined;
        if (mode === "video") timeout = setTimeout(() => {
          if (!active) return;
          setFallback(true);
          controller.abort();
        }, 6500);
        let pending = new Uint8Array();
        while (active) {
          const { value, done } = await reader.read();
          if (done) break;
          const bytes = new Uint8Array(pending.length + value.length);
          bytes.set(pending);
          bytes.set(value, pending.length);
          let index = 0;
          while (index + 5 <= bytes.length) {
            const type = bytes[index];
            const length = new DataView(bytes.buffer).getUint32(index + 1);
            if (length > MAX_RECORD) throw new Error("Browser preview is too large");
            if (index + 5 + length > bytes.length) break;
            const payload = bytes.slice(index + 5, index + 5 + length);
            index += 5 + length;
            if (!active) return;
            if (type === 1) {
              const update = JSON.parse(new TextDecoder().decode(payload)) as BrowserControl;
              attached.control = update;
              setControl(update);
            } else if (type === 2) {
              attempts = 0;
              show(URL.createObjectURL(new Blob([payload], { type: "image/jpeg" })), "frames");
            } else if (type === 3 && mode === "video") {
              const media = new MediaSource();
              show(URL.createObjectURL(media), "video");
              source = await sourceBufferFor(media, controller.signal);
              await updateSource(source, () => source!.appendBuffer(payload), controller.signal);
            } else if (type === 4 && source) {
              clearTimeout(timeout);
              attempts = 0;
              const video = videoRef.current;
              const buffered = source.buffered;
              if (buffered.length && video) {
                const start = buffered.start(0);
                const end = buffered.end(buffered.length - 1);
                if (video.currentTime < start || end - video.currentTime > 1) video.currentTime = Math.max(start, end - 0.25);
                if (end - start > 3) {
                  await updateSource(source, () => source!.remove(start, end - 2), controller.signal);
                }
                void video.play().catch(() => { if (active && !controller.signal.aborted) setFallback(true); });
              }
              await updateSource(source, () => source!.appendBuffer(payload), controller.signal);
            } else if (type === 5 && mode === "video") {
              setFallback(true);
              return;
            }
          }
          pending = bytes.slice(index);
        }
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 409 || error.status === 404) { clearPreview(); setStatus("ended"); return; }
          if (error.status === 423) { clearPreview(); setStatus("private"); }
          else setStatus("unavailable");
        } else if (mode === "video") { setFallback(true); return; }
        else setStatus("unavailable");
      } finally {
        clearTimeout(timeout);
        controller.abort();
        if (current.current === attached) current.current = null;
      }
      if (active) {
        // The app periodically renews authorization for a live connection.
        reconnect = setTimeout(() => void watch(), Math.min(5000, 250 * 2 ** Math.min(attempts++, 5)));
      }
    }

    clearPreview();
    void watch();
    return () => {
      active = false;
      clearTimeout(reconnect);
      current.current?.controller.abort();
      current.current = null;
    };
  }, [frozen, issueId, mode, pageId, sessionId, videoRef, viewKey, viewer, visible]);

  function send(input: BrowserInput) {
    const attached = current.current;
    if (!attached?.control) return;
    if (attached.queue.length >= MAX_INPUTS) {
      setInputError("Browser input is busy. Try again in a moment.");
      return;
    }
    const tail = attached.queue.at(-1);
    if (input.action === "wheel" && tail?.action === "wheel") {
      tail.x = Math.max(-4000, Math.min(4000, tail.x + input.x));
      tail.y = Math.max(-4000, Math.min(4000, tail.y + input.y));
    } else attached.queue.push(input);
    if (attached.running) return;
    attached.running = true;
    void (async () => {
      try {
        while (attached.queue.length && attached === current.current && attached.control) {
          const next = attached.queue.shift()!;
          const updated = await playwrightBrowserLiveApi.input(issueId, attached.binding, next, {
            epoch: attached.control.epoch, sequence: ++attached.sequence,
          }, viewer, attached.controller.signal);
          if (attached !== current.current) return;
          if (!attached.control || updated.epoch >= attached.control.epoch) {
            attached.control = updated;
            setControl(updated);
          }
          setInputError("");
        }
      } catch (error) {
        attached.queue.length = 0;
        if (attached === current.current) setInputError(error instanceof ApiError && error.status === 423
          ? "Another viewer controls this tab. Use Take control to interact."
          : "The browser did not accept input. Try again after it reconnects.");
      } finally { attached.running = false; }
    })();
  }

  return {
    preview: preview?.key === viewKey && (preview.mode === mode || frozen) ? preview : null,
    status, control, send, inputError, fallback: preference === "video" && mode === "frames",
  };
}
