import type { Result, RunEvent, Step } from "@flawly/core";
import { expect, test } from "vitest";
import { applyMapEvent, applyRunEvent, bestCheck, type LiveRun } from "../src/lib/live.ts";
import { compare } from "../src/ui/report.tsx";

const check = { flowId: "buy", device: "desktop" } as const;
const step = (extra: Partial<Step> = {}): Step => ({
  position: 1, action: "click", target: { role: "button", name: "Buy", nth: 0 }, value: null, reasoning: "Buy it", expectation: "", pageUrl: "http://shop/", outcome: "changed",
  message: "The page changed", problems: [], screenshotPath: "s/step-01.jpg", box: { x: 0, y: 0, width: 1, height: 1 }, source: "ai", createdAt: "", ...extra,
});
const start: RunEvent = {
  type: "run", runId: "r", origin: "http://shop", ai: "scripted", flows: [{ id: "buy", name: "Buy", startUrl: "http://shop/", successCondition: "bought" }],
  checks: [check, { flowId: "buy", device: "mobile" }],
};
const aim: RunEvent = { type: "aim", ...check, action: "click", target: { role: "button", name: "Buy", nth: 0 }, value: null, reasoning: "Buy it", source: "ai", screenshotPath: "s/aim-01.jpg", box: { x: 0.5, y: 0.5, width: 0.1, height: 0.1 } };
const playAll = (...events: RunEvent[]) => events.reduce<LiveRun | null>(applyRunEvent, null)!;

test("a step replaces the action that was announced for it, and only on its own check", () => {
  const during = playAll(start, { type: "attempt", attempt: 1, ...check }, aim);
  expect(during.checks[0]).toMatchObject({ phase: "running", picture: "s/aim-01.jpg", box: { x: 0.5 }, steps: [{ done: null }] });
  const after = applyRunEvent(during, { type: "step", ...check, step: step() })!;
  expect(after.checks[0]).toMatchObject({ picture: "s/step-01.jpg", box: null, steps: [{ done: { outcome: "changed" } }] });
  expect(after.checks[0]!.steps).toHaveLength(1);
  expect(after.checks[1]).toMatchObject({ phase: "waiting", steps: [] });
});

test("a failed step keeps its circle, and a second attempt starts clean", () => {
  const failed = playAll(start, aim, { type: "step", ...check, step: step({ problems: ["Request failed"] }) });
  expect(failed.checks[0]!.box).not.toBeNull();
  const again = applyRunEvent(failed, { type: "attempt", attempt: 2, ...check })!;
  // The failure stays on screen until the second attempt has something to show.
  expect(again.checks[0]).toMatchObject({ attempt: 2, held: true, box: { x: 0 }, steps: [{}] });
  const opened = applyRunEvent(again, { type: "step", ...check, step: step({ action: "goto" }) })!;
  expect(opened.checks[0]).toMatchObject({ held: false, box: null, steps: [{ action: "goto" }] });
});

test("the screen stays on a running check and moves on when it is done", () => {
  const phone = { flowId: "buy", device: "mobile" } as const;
  const both = playAll(start, { type: "attempt", attempt: 1, ...check }, { type: "attempt", attempt: 1, ...phone }, aim);
  expect(bestCheck(both.checks, null)).toBe("buy/desktop");
  expect(bestCheck(both.checks, "buy/mobile")).toBe("buy/mobile");
  const retry = applyRunEvent(both, { type: "attempt", attempt: 2, ...check })!;
  expect(bestCheck(retry.checks, "buy/desktop")).toBe("buy/mobile");
  const done = applyRunEvent(both, { type: "result", result: { ...check, status: "pass", stoppedBy: null, summary: "" } })!;
  expect(bestCheck(done.checks, "buy/desktop")).toBe("buy/mobile");
});

test("a page that is read twice keeps its place in the map", () => {
  const events = [
    { type: "map", appId: "a", name: "Shop", origin: "http://shop", ai: "scripted" },
    { type: "page", path: "/", title: "Home", picture: "1" },
    { type: "page", path: "/cart", title: "Cart", picture: "2" },
    { type: "page", path: "/", title: "Home", picture: "3" },
  ] as const;
  const map = events.reduce<ReturnType<typeof applyMapEvent>>(applyMapEvent, null)!;
  expect(map.pages.map((page) => page.picture)).toEqual(["3", "2"]);
  expect(map.at).toBe(0);
});

test("compares two runs by flow, and does not call a half-fixed flow fixed", () => {
  const result = (flowId: string, device: Result["device"], status: Result["status"]): Result => ({ flowId, device, status, stoppedBy: status === "blocked" ? "app" : null, summary: "" });
  const flows = ["buy", "search", "read", "new"].map((id) => ({ id, name: id, startUrl: "http://a.test/", steps: ["Try it"], successCondition: "It works" }));
  const before = { flows, results: [result("buy", "desktop", "blocked"), result("search", "desktop", "blocked"), result("search", "mobile", "blocked"), result("read", "desktop", "pass")] };
  const after = { flows, results: [result("buy", "desktop", "pass"), result("search", "desktop", "pass"), result("search", "mobile", "blocked"), result("read", "desktop", "blocked"), result("new", "desktop", "blocked")] };
  expect(compare(before, after)).toEqual({ fixed: ["buy"], broke: ["read"] });
  // With another goal, a different result says nothing about the app.
  const edited = { ...after, flows: flows.map((flow) => (flow.id === "read" ? { ...flow, successCondition: "Something else" } : flow)) };
  expect(compare(before, edited)).toEqual({ fixed: ["buy"], broke: [] });
});
