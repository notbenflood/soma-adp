import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "../errors.js";

const SERVICE_HEALTH = "http://127.0.0.1:8765/health";

/**
 * Directory of the shared Playwright service (it must contain `service.cjs`).
 * The feature is unavailable until PAPERCLIP_PLAYWRIGHT_TOOL_ROOT names it.
 */
export function playwrightToolRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  const root = env.PAPERCLIP_PLAYWRIGHT_TOOL_ROOT?.trim();
  return root ? root : null;
}

let runtime: { child: ChildProcess; token: string; ready: Promise<string> } | null = null;

process.once("exit", () => { runtime?.child.kill("SIGTERM"); });

/** Launch on first use. The capability exists only in this process and its child. */
export function localPlaywrightAdapterToken(): Promise<string> {
  if (runtime && runtime.child.exitCode === null) return runtime.ready;
  const toolRoot = playwrightToolRoot();
  if (!toolRoot) return Promise.reject(new HttpError(503, "Shared Playwright service is not configured"));
  const serviceScript = join(toolRoot, "service.cjs");
  const privateState = join(toolRoot, "state", "paperclip-local");
  mkdirSync(privateState, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("base64url");
  const child = spawn(process.execPath, [serviceScript], {
    cwd: toolRoot,
    env: {
      PATH: process.env.PAPERCLIP_PLAYWRIGHT_TOOL_PATH ?? process.env.PATH ?? "/usr/bin:/bin",
      HOME: privateState,
      TMPDIR: privateState,
      PLAYWRIGHT_PAPERCLIP_ADAPTER_TOKEN: token,
      PLAYWRIGHT_ALLOWED_HOSTS: process.env.PLAYWRIGHT_ALLOWED_HOSTS ?? "",
      PLAYWRIGHT_SERVICE_PORT: "8765",
    },
    stdio: "ignore",
    windowsHide: true,
  });
  const ready = (async () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (child.exitCode !== null || child.pid === undefined) break;
      try {
        const response = await fetch(SERVICE_HEALTH, {
          headers: { "x-playwright-adapter-token": token },
          signal: AbortSignal.timeout(200),
        });
        if (response.ok) return token;
      } catch { /* The loopback listener may still be starting. */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    child.kill("SIGTERM");
    throw new HttpError(503, "Local Playwright service could not start");
  })();
  runtime = { child, token, ready };
  child.once("error", () => { if (runtime?.child === child) runtime = null; });
  child.once("exit", () => { if (runtime?.child === child) runtime = null; });
  return ready;
}
