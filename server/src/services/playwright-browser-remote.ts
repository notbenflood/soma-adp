import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join, isAbsolute } from "node:path";
import type { CommandManagedDuplexChannel } from "@paperclipai/adapter-utils/command-managed-runtime";
import { buildSshSpawnTarget, type SshRemoteExecutionSpec } from "@paperclipai/adapter-utils/ssh";
import { HttpError } from "../errors.js";
import type { BrowserHost, BrowserTransport } from "./playwright-browser-runtime.js";

type Message = {
  id: number;
  ready?: boolean;
  status?: number;
  chunk?: string;
  end?: boolean;
  error?: boolean;
};

type Pending = {
  receive(message: Message): void;
  finish(): void;
};

const hosts = new Map<string, Promise<BrowserTransport>>();
const MAX_WIRE_LINE = 256 * 1024;
const IDLE_MS = 35 * 60 * 1000;

function unavailable() {
  return new HttpError(503, "The selected execution host has no available isolated browser service");
}

export function browserRelayCommand() {
  const root = process.env.PAPERCLIP_PLAYWRIGHT_REMOTE_TOOL_ROOT?.trim();
  if (!root || !isAbsolute(root)) throw unavailable();
  return ["node", join(root, "relay.cjs")] as const;
}

export async function openSshBrowserChannel(spec: SshRemoteExecutionSpec): Promise<CommandManagedDuplexChannel> {
  const [command, script] = browserRelayCommand();
  const target = await buildSshSpawnTarget({ spec, command, args: [script], env: {} });
  const child = spawn(target.command, target.args, { stdio: ["pipe", "pipe", "ignore"] });
  const cleanup = () => { void target.cleanup().catch(() => undefined); };
  child.once("close", cleanup);
  child.stdin.on("error", () => { child.kill(); });
  const stop = () => { child.stdin.end(); child.kill(); };
  return {
    write: (data) => { child.stdin.write(data); },
    onData: (listener) => { child.stdout.on("data", listener); },
    onExit: (listener) => {
      child.once("close", (exitCode) => listener({ exitCode }));
      child.once("error", () => listener({ exitCode: null, transportClosed: true }));
    },
    stop,
    close: async () => { stop(); },
  };
}

export function remoteBrowserHost(key: string, open: () => Promise<CommandManagedDuplexChannel>, allowHosts?: string[]): BrowserHost {
  return {
    key,
    connect() {
      const existing = hosts.get(key);
      if (existing) return existing;
      const startup = (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const opening = open();
        try {
          const channel = await Promise.race([
            opening,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(unavailable()), 12_000);
            }),
          ]);
          return await connectChannel(channel, () => {
            if (hosts.get(key) === startup) hosts.delete(key);
          }, allowHosts);
        } catch {
          void opening.then((channel) => channel.close(), () => undefined).catch(() => undefined);
          throw unavailable();
        } finally {
          clearTimeout(timer);
        }
      })();
      hosts.set(key, startup);
      void startup.catch(() => {
        if (hosts.get(key) === startup) hosts.delete(key);
      });
      return startup;
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

function connectChannel(channel: CommandManagedDuplexChannel, onClose: () => void, allowHosts?: string[]): Promise<BrowserTransport> {
  const token = randomBytes(32).toString("base64url");
  const pending = new Map<number, Pending>();
  let sequence = 0;
  let buffer = "";
  const lifetime = new AbortController();
  let idle: ReturnType<typeof setTimeout> | undefined;
  const send = (message: unknown) => {
    if (!lifetime.signal.aborted) channel.write(Buffer.from(JSON.stringify(message) + "\n"));
  };

  function whenIdle() {
    clearTimeout(idle);
    if (!pending.size && !lifetime.signal.aborted) {
      idle = setTimeout(close, IDLE_MS);
      idle.unref();
    }
  }

  const ready = deferred<BrowserTransport>();
  const deadline = setTimeout(close, 10_000);
  function close() {
    if (lifetime.signal.aborted) return;
    onClose();
    lifetime.abort();
    clearTimeout(deadline);
    clearTimeout(idle);
    channel.stop();
    void channel.close().catch(() => undefined);
    for (const request of pending.values()) request.finish();
    ready.reject(unavailable());
  }

  const transport: BrowserTransport = {
    token,
    closed: lifetime.signal,
    request(path, init) {
      if (lifetime.signal.aborted || pending.size >= 64 || init.signal?.aborted) return Promise.reject(unavailable());
      clearTimeout(idle);
      const id = ++sequence;
      const response = deferred<Response>();
      let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
      let awaitingAck = false;
      function cleanup() {
        if (!pending.delete(id)) return false;
        init.signal?.removeEventListener("abort", cancel);
        whenIdle();
        return true;
      }
      function finish() {
        if (!cleanup()) return;
        streamController?.error(unavailable());
        response.reject(unavailable());
      }
      function cancel() {
        if (!pending.has(id)) return;
        send({ id, cancel: true });
        finish();
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) { streamController = controller; },
        pull() {
          if (awaitingAck) { awaitingAck = false; send({ id, ack: true }); }
        },
        cancel() {
          if (cleanup()) send({ id, cancel: true });
        },
      });
      pending.set(id, {
        receive(message) {
          if (message.error) { finish(); return; }
          if (message.status) response.resolve(new Response(stream, { status: message.status }));
          else if (message.end) { cleanup(); streamController?.close(); }
          else if (message.chunk && streamController) {
            streamController.enqueue(Buffer.from(message.chunk, "base64"));
            awaitingAck = true;
            if ((streamController.desiredSize ?? 0) > 0) { awaitingAck = false; send({ id, ack: true }); }
          }
        },
        finish,
      });
      init.signal?.addEventListener("abort", cancel, { once: true });
      send({ id, path, method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: init.body });
      return response.promise;
    },
  };

  channel.onExit(close);
  channel.onData((chunk) => {
    try {
      buffer += Buffer.from(chunk).toString("utf8");
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        if (newline > MAX_WIRE_LINE) { close(); return; }
        const message = JSON.parse(buffer.slice(0, newline)) as Message;
        buffer = buffer.slice(newline + 1);
        if (message.ready) { clearTimeout(deadline); ready.resolve(transport); whenIdle(); }
        else pending.get(message.id)?.receive(message);
      }
      if (buffer.length > MAX_WIRE_LINE) close();
    } catch {
      close();
    }
  });
  const configuredHosts = (process.env.PLAYWRIGHT_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  // Refuse an empty intersection. An empty tool allowlist means all public DNS.
  const narrowedHosts = allowHosts?.length
    ? (configuredHosts.length ? allowHosts.filter((host) => configuredHosts.includes(host)) : allowHosts)
    : configuredHosts;
  if (allowHosts?.length && !narrowedHosts.length) close();
  else send({ token, allowedHosts: narrowedHosts });
  return ready.promise;
}
