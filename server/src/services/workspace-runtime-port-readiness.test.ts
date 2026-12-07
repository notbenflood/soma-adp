import type { ChildProcess } from "node:child_process";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { owner, ownedBy, facts } = vi.hoisted(() => ({
  owner: vi.fn(), ownedBy: vi.fn(), facts: vi.fn(),
}));
vi.mock("./local-service-supervisor.js", async importOriginal => ({
  ...await importOriginal<typeof import("./local-service-supervisor.js")>(),
  readLocalServicePortOwner: owner,
  isLocalServiceProcessOwnedBy: ownedBy,
}));
vi.mock("./runtime-exposure/loopback-listener.js", async importOriginal => ({
  ...await importOriginal<typeof import("./runtime-exposure/loopback-listener.js")>(),
  readListenerBindFacts: facts,
}));
vi.mock("node:timers/promises", async importOriginal => ({
  ...await importOriginal<typeof import("node:timers/promises")>(),
  // Route the existing readiness delays through the controlled fake clock.
  setTimeout: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
}));

import { waitForAllocatedPortBind } from "./workspace-runtime.js";

describe("allocated guest port readiness", () => {
  const child = { pid: 321, exitCode: null, signalCode: null } as ChildProcess;
  const input = { service: {}, port: 52000, child };

  beforeEach(() => {
    vi.useFakeTimers();
    owner.mockReset().mockResolvedValue(null);
    ownedBy.mockReset().mockImplementation(async pid => pid === child.pid);
    facts.mockReset().mockResolvedValue(null);
    vi.spyOn(net, "createServer").mockImplementation(() => {
      throw new Error("readiness must not open a listener on the guest port");
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("never binds while the guest is pending without proc facts, then accepts stable guest ownership", async () => {
    const pending = waitForAllocatedPortBind(input);
    const completed = pending.then(() => null, error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(facts).toHaveBeenCalledWith(input.port);
    expect(net.createServer).not.toHaveBeenCalled();
    owner.mockResolvedValue(child.pid);
    await vi.advanceTimersByTimeAsync(300);
    expect(await completed).toBeNull();
    expect(ownedBy).toHaveBeenCalledWith(child.pid, child.pid);
    expect(net.createServer).not.toHaveBeenCalled();
  });

  it("rejects a foreign listener instead of accepting a bound port", async () => {
    owner.mockResolvedValue(999);
    await expect(waitForAllocatedPortBind(input)).rejects.toThrow("Runtime service could not bind allocated port 52000");
    expect(ownedBy).toHaveBeenCalledWith(999, child.pid);
    expect(net.createServer).not.toHaveBeenCalled();
  });

  it("rejects ownership lost during the existing stability window", async () => {
    owner.mockResolvedValueOnce(child.pid).mockResolvedValue(999);
    const completed = expect(waitForAllocatedPortBind(input)).rejects.toThrow("Runtime service could not bind allocated port 52000");
    await vi.advanceTimersByTimeAsync(250);
    await completed;
    expect(ownedBy).toHaveBeenCalledWith(999, child.pid);
    expect(net.createServer).not.toHaveBeenCalled();
  });

  it("fails closed at the deadline when listener facts and ownership remain unavailable", async () => {
    const completed = expect(waitForAllocatedPortBind(input)).rejects.toThrow(/bind/);
    await vi.runAllTimersAsync();
    await completed;
    expect(ownedBy).not.toHaveBeenCalled();
    expect(net.createServer).not.toHaveBeenCalled();
  });
});
