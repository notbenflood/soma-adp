import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalAppUpdateChecker } from "./local-app-updates.js";

const day = 24 * 60 * 60 * 1000;
const installed = "a".repeat(40);
const candidate = "b".repeat(40);

let cacheDir: string;
let cachePath: string;

beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(os.tmpdir(), "soma-update-test-"));
  cachePath = path.join(cacheDir, "check.json");
});

afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true });
});

describe("local app update check", () => {
  it("coalesces simultaneous checks and remembers the daily result after restart", async () => {
    let time = 100;
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ object: { sha: candidate } }))
      .mockResolvedValueOnce(Response.json({ status: "ahead" }))
      .mockResolvedValueOnce(Response.json({ object: { sha: installed } }));
    const options = { fetch: request, now: () => time };
    const check = createLocalAppUpdateChecker(cachePath, options);
    const expected = {
      nextCheckAt: time + day,
      update: {
        commit: candidate,
        reviewUrl: `https://github.com/notbenflood/soma-adp/compare/${installed}...${candidate}`,
      },
    };
    expect(await Promise.all([check(installed), check(installed)])).toEqual([expected, expected]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([input]) => input)).toEqual([
      "https://api.github.com/repos/notbenflood/soma-adp/git/ref/heads/main",
      `https://api.github.com/repos/notbenflood/soma-adp/compare/${installed}...${candidate}?per_page=1`,
    ]);

    const restarted = createLocalAppUpdateChecker(cachePath, options);
    time += day - 1;
    expect(await restarted(installed)).toEqual(expected);
    expect(request).toHaveBeenCalledTimes(2);
    time += 1;
    expect(await restarted(installed)).toEqual({ nextCheckAt: time + day, update: null });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each(["behind", "diverged"])("does not advertise a %s upstream head as an update", async (status) => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ object: { sha: candidate } }))
      .mockResolvedValueOnce(Response.json({ status }));
    const check = createLocalAppUpdateChecker(cachePath, { fetch: request, now: () => 100 });
    expect(await check(installed)).toEqual({ nextCheckAt: 100 + day, update: null });
  });

  it("stays quiet and avoids repeated requests while offline", async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error("Offline"));
    const check = createLocalAppUpdateChecker(cachePath, { fetch: request, now: () => 100 });
    expect(await check(null)).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(await check(installed)).toEqual({ nextCheckAt: 100 + day, update: null });
    expect(await check(installed)).toEqual({ nextCheckAt: 100 + day, update: null });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
