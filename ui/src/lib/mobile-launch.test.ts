import { expect, it } from "vitest";
import { shouldStartNewThread } from "./mobile-launch";

it("opens a new thread only on the mobile start page", () => {
  expect(shouldStartNewThread("/", 390)).toBe(true);
  expect(shouldStartNewThread("/", 1024)).toBe(false);
  expect(shouldStartNewThread("/DEMO/issues/DEMO-12", 390)).toBe(false);
});
