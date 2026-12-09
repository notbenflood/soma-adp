import { describe, expect, it } from "vitest";
import { analyzeTaskDependencies } from "./task-dependency-context.js";

describe("task dependency analysis", () => {
  it("finds the longest blocker-to-dependent chain across a diamond", () => {
    const nodes = ["plan", "implementation", "qa", "release", "unrelated"];
    const edges = [
      { blockerId: "plan", dependentId: "implementation" },
      { blockerId: "plan", dependentId: "qa" },
      { blockerId: "implementation", dependentId: "release" },
      { blockerId: "qa", dependentId: "release" },
    ];
    expect(analyzeTaskDependencies(nodes, edges)).toEqual({
      cycles: [],
      longestChain: ["plan", "implementation", "release"],
    });
  });

  it("shows the cycle and defers chain scoring for a cyclic graph", () => {
    const analysis = analyzeTaskDependencies(["a", "b", "c"], [
      { blockerId: "a", dependentId: "b" },
      { blockerId: "b", dependentId: "c" },
      { blockerId: "c", dependentId: "a" },
    ]);
    expect(analysis).toEqual({ cycles: [["a", "b", "c", "a"]], longestChain: null });
  });
});
