import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { HttpError } from "../errors.js";

export type BrowserTransport = {
  token: string;
  /** Definitive transport closure. A failed request alone does not close the transport. */
  closed?: AbortSignal;
  request(path: string, init: RequestInit): Promise<Response>;
};

export type BrowserHost = {
  key: string;
  connect(): Promise<BrowserTransport>;
};

export function playwrightToolRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.PAPERCLIP_PLAYWRIGHT_TOOL_ROOT?.trim() || null;
}

let localRuntime: Promise<BrowserTransport> | undefined;

function unavailable() {
  return new HttpError(503, "The browser host is unavailable");
}

export function localBrowserHost(): BrowserHost {
  return {
    key: "local",
    connect() {
      if (localRuntime) return localRuntime;
      const startup = startLocal(clear).catch((error: unknown) => {
        clear();
        throw error;
      });
      function clear() {
        if (localRuntime === startup) localRuntime = undefined;
      }
      localRuntime = startup;
      return startup;
    },
  };
}

async function startLocal(onClose: () => void): Promise<BrowserTransport> {
  const root = playwrightToolRoot();
  if (!root) throw new HttpError(503, "Shared Playwright service is not configured");
  const script = join(root, "service.cjs");
  // Require the matching tool revision. The legacy service uses a fixed port
  // and has no viewer authorization or ready handshake.
  if (!await stat(join(root, "live.cjs")).then((file) => file.isFile(), () => false)) throw unavailable();
  const token = randomBytes(32).toString("base64url");
  const child = spawn(process.execPath, [script], {
    cwd: root,
    env: {
      PATH: process.env.PAPERCLIP_PLAYWRIGHT_TOOL_PATH ?? process.env.PATH ?? "/usr/bin:/bin",
      PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN: token,
      PLAYWRIGHT_ALLOWED_HOSTS: process.env.PLAYWRIGHT_ALLOWED_HOSTS ?? "",
      PLAYWRIGHT_SERVICE_PORT: "0",
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
  });
  const lifetime = new AbortController();
  function close() {
    onClose();
    lifetime.abort();
  }
  child.once("exit", close);
  child.once("error", close);
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(unavailable());
    }, 10_000);
    function fail() {
      clearTimeout(timer);
      reject(unavailable());
    }
    child.once("error", fail);
    child.once("exit", fail);
    child.once("message", (message: { port?: number }) => {
      clearTimeout(timer);
      const port = message?.port;
      if (typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65_535) resolve(port);
      else { child.kill("SIGTERM"); reject(unavailable()); }
    });
  });
  child.unref();
  child.channel?.unref();
  return {
    token,
    closed: lifetime.signal,
    request: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
  };
}

export async function localPlaywrightAdapterToken(): Promise<string> {
  return (await localBrowserHost().connect()).token;
}
