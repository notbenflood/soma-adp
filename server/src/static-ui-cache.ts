import path from "node:path";

/**
 * Cache-Control override for non-hashed UI static files (everything outside
 * /assets, which is content-hashed and immutable). These files must always be
 * revalidated:
 *
 * - `index.html` must never outlive the asset hashes it points at.
 * - `sw.js` is the browser's only channel for updating an installed service
 *   worker: clients re-fetch this exact URL to discover new worker code, so
 *   any cache TTL here delays every client's update by that long on top of
 *   the browser's own update timer.
 *
 * - `site.webmanifest` describes the installed app and must follow the current
 *   release rather than keep an obsolete launch mode for the default TTL.
 *
 * Returns undefined for files where the middleware's default TTL applies.
 */
export function staticUiCacheControl(filePath: string): "no-cache" | undefined {
  const basename = path.basename(filePath);
  return ["index.html", "sw.js", "site.webmanifest"].includes(basename) ? "no-cache" : undefined;
}
