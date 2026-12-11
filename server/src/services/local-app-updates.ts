import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseBuildCommit } from "../build-commit.js";

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const upstream = "notbenflood/soma-adp";
const apiRoot = `https://api.github.com/repos/${upstream}`;

type CachedCheck = {
  installed: string;
  latest: string | null;
  checkedAt: number;
};

export type LocalAppUpdateCheck = {
  nextCheckAt: number;
  update: { commit: string; reviewUrl: string } | null;
};

export function createLocalAppUpdateChecker(
  cachePath: string,
  options: { fetch?: typeof fetch; now?: () => number } = {},
) {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let cache: CachedCheck | undefined;
  let inFlight: Promise<CachedCheck> | undefined;

  async function github<T>(endpoint: string): Promise<T> {
    const response = await request(`${apiRoot}/${endpoint}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "soma-adp-update-check" },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error("Upstream update check failed");
    return response.json() as Promise<T>;
  }

  async function refresh(installed: string): Promise<CachedCheck> {
    if (!cache) {
      try {
        const saved = JSON.parse(await readFile(cachePath, "utf8")) as CachedCheck | null;
        if (saved && saved.installed === installed && Number.isFinite(saved.checkedAt)
          && (saved.latest === null || typeof saved.latest === "string" && parseBuildCommit(saved.latest))) {
          cache = saved;
        }
      } catch { /* A missing or unreadable cache is a first check. */ }
    }
    const checkedAt = now();
    if (cache?.installed === installed && checkedAt >= cache.checkedAt
      && checkedAt - cache.checkedAt < CHECK_INTERVAL_MS) return cache;

    let latest: string | null = null;
    try {
      const head = await github<{ object?: { sha?: string } }>("git/ref/heads/main");
      const candidate = typeof head.object?.sha === "string" ? parseBuildCommit(head.object.sha) : null;
      if (candidate && candidate !== installed) {
        const compare = await github<{ status?: string }>(`compare/${installed}...${candidate}?per_page=1`);
        if (compare.status === "ahead") latest = candidate;
      }
    } catch { /* Stay quiet offline and try on the next daily check. */ }

    cache = { installed, latest, checkedAt };
    try {
      await mkdir(path.dirname(cachePath), { recursive: true });
      const temporary = `${cachePath}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(cache), { mode: 0o600 });
      await rename(temporary, cachePath);
    } catch { /* The in-process cache still prevents repeated network calls. */ }
    return cache;
  }

  return async (commit: string | null): Promise<LocalAppUpdateCheck | null> => {
    const installed = parseBuildCommit(commit);
    if (!installed) return null;
    if (!inFlight) inFlight = refresh(installed).finally(() => { inFlight = undefined; });
    const result = await inFlight;
    if (result.installed !== installed) return null;
    return {
      nextCheckAt: result.checkedAt + CHECK_INTERVAL_MS,
      update: result.latest ? {
        commit: result.latest,
        reviewUrl: `https://github.com/${upstream}/compare/${installed}...${result.latest}`,
      } : null,
    };
  };
}
