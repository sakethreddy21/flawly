import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunEvent } from "@flawly/core";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { JobEvent, RunRequest, Timed } from "../src/lib/api.ts";
import { checkCaller } from "../src/server/get.ts";
import { Studio } from "../src/server/studio.ts";

/** The real browser and the sample shop, with the scripted demo AI and no waiting. */
let home: string;
let studio: Studio;
beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "flawly-studio-"));
  studio = await Studio.open({ home, shopPort: 0, pace: 0 });
});
afterEach(async () => {
  await studio.close();
  rmSync(home, { recursive: true, force: true });
});

const follow = (id: string) =>
  new Promise<{ events: Timed<JobEvent>[]; error: string | null }>((done) => {
    const events: Timed<JobEvent>[] = [];
    studio.watch(id, { event: (event) => events.push(event), end: (error) => done({ events, error }) });
  });
async function mapShop() {
  const { origin, appId } = studio.overview().sample;
  const { events, error } = await follow(studio.startMap({ url: origin, ai: "scripted", permission: true }).jobId);
  expect(error).toBeNull();
  return { appId, events };
}
async function run(request: Partial<RunRequest> & { appId: string }) {
  const { runId } = await studio.startRun({ flowIds: ["buy-a-tea", "search-for-a-tea"], devices: ["desktop", "mobile"], ai: "scripted", replay: true, ...request });
  const { events, error } = await follow(runId);
  expect(error).toBeNull();
  const view = studio.run(runId);
  if (view.state !== "done") throw new Error("still running");
  return { view, events };
}

test("finds both bugs, then shows them as fixed after they are switched off", { timeout: 90_000 }, async () => {
  const { appId, events: mapped } = await mapShop();
  expect(mapped.at(-1)).toMatchObject({ type: "flows", added: 4 });

  const first = await run({ appId });
  expect(first.view.run.ai).toBe("scripted");
  expect(first.view.run.issues.map(({ title, severity, devices }) => [title, severity, devices])).toEqual([
    ["“Place order” fails and tells the customer nothing", "critical", ["desktop", "mobile"]],
    ["On phones, the suggestions cover the Search button", "medium", ["mobile"]],
  ]);
  expect(first.view.run.results.find((r) => r.flowId === "search-for-a-tea" && r.device === "desktop")?.status).toBe("pass");
  const aims = first.events.filter((event): event is Timed<Extract<RunEvent, { type: "aim" }>> => event.type === "aim");
  expect(aims.every((event) => event.screenshotPath && event.box)).toBe(true);
  expect(studio.events(first.view.run.id)).toHaveLength(first.events.length);

  studio.setBugs({ checkout: false, phoneSearch: false });
  const second = await run({ appId });
  expect(second.view.run.results.map((result) => result.status)).toEqual(["pass", "pass", "pass", "pass"]);
  expect(second.view.previous?.id).toBe(first.view.run.id);
  // The search on desktop had worked before, so it was repeated without AI.
  const desktopSearch = second.view.run.sessions.find((s) => s.flowId === "search-for-a-tea" && s.device === "desktop")!;
  expect(desktopSearch.steps.every((step) => step.source === "replay")).toBe(true);

  // A bug that comes back is caught, although the steps are saved now.
  studio.setBugs({ checkout: true, phoneSearch: false });
  const third = await run({ appId, flowIds: ["buy-a-tea"], devices: ["desktop"] });
  expect(third.view.run.results[0]).toMatchObject({ status: "blocked", stoppedBy: "app" });
  expect(third.view.run.issues[0]?.severity).toBe("critical");
});

test("stops a run, and keeps other jobs out while it goes on", { timeout: 40_000 }, async () => {
  const { appId } = await mapShop();
  const { runId } = await studio.startRun({ appId, flowIds: ["buy-a-tea"], devices: ["desktop"], ai: "scripted", replay: true });
  expect(() => studio.startMap({ url: studio.overview().sample.origin, ai: "scripted", permission: true })).toThrow(/still being tested/);
  expect(() => studio.resetDemo()).toThrow(/Wait/);
  studio.stop(runId);
  await follow(runId);
  const view = studio.run(runId);
  expect(view.state === "done" && view.run).toMatchObject({ stopped: true, results: [{ status: "error" }] });
  expect(studio.app(appId).lastRun).toBeNull();
  studio.resetDemo();
  expect(studio.overview().apps[0]).toMatchObject({ mapped: false, lastRun: null });
});

test("edits, deletes and restores a flow, and forgets saved steps when the goal changes", { timeout: 40_000 }, async () => {
  const { appId } = await mapShop();
  await run({ appId, flowIds: ["read-about-a-tea"], devices: ["desktop"] });
  const flow = () => studio.app(appId).allFlows.find((candidate) => candidate.id === "read-about-a-tea")!;
  expect(flow().saved).toEqual(["desktop"]);
  studio.updateFlow(appId, flow().id, { name: "Read" });
  expect(flow()).toMatchObject({ name: "Read", saved: ["desktop"] });
  studio.updateFlow(appId, flow().id, { successCondition: "something else" });
  // Neither the saved steps nor the old result count for the new goal.
  expect(flow()).toMatchObject({ saved: [], latest: {} });
  studio.updateFlow(appId, flow().id, { deleted: true });
  expect(studio.app(appId).flows).toBe(3);
  await expect(studio.startRun({ appId, flowIds: ["read-about-a-tea"], devices: ["desktop"], ai: "scripted", replay: true })).rejects.toThrow(/at least one flow/);
  studio.updateFlow(appId, flow().id, { deleted: false });
  // The demo AI must not invent a result for a goal it was not prepared for.
  expect(flow().prepared).toBe(false);
  await expect(studio.startRun({ appId, flowIds: ["read-about-a-tea"], devices: ["desktop"], ai: "scripted", replay: true })).rejects.toThrow(/original flows/);
  studio.updateFlow(appId, flow().id, { original: true });
  expect(flow()).toMatchObject({ prepared: true, name: "Read about a tea", latest: { desktop: { status: "pass" } } });
  studio.updateFlow(appId, flow().id, { deleted: true });
  studio.updateFlow(appId, flow().id, { deleted: false });
  expect(studio.app(appId).flows).toBe(4);
  expect(() => studio.updateFlow(appId, flow().id, { startUrl: "https://example.com/" })).toThrow(/must be on/);
});

test("a goal that is edited during a run is not proven by that run", { timeout: 40_000 }, async () => {
  const { appId } = await mapShop();
  const { runId } = await studio.startRun({ appId, flowIds: ["read-about-a-tea"], devices: ["desktop"], ai: "scripted", replay: true });
  studio.updateFlow(appId, "read-about-a-tea", { successCondition: "something else" });
  await follow(runId);
  expect(studio.app(appId).allFlows.find((flow) => flow.id === "read-about-a-tea")).toMatchObject({ saved: [], status: "unproven" });
});

test("refuses sites without permission, bad addresses and files outside a run", () => {
  expect(() => studio.startMap({ url: "example.com", ai: "claude", permission: false })).toThrow(/permission/);
  expect(() => studio.startMap({ url: "example.com", ai: "scripted", permission: true })).toThrow(/only knows the sample shop/);
  expect(() => studio.startMap({ url: "file:///etc/passwd", ai: "claude", permission: true })).toThrow(/web address/);
  expect(() => studio.file("runs", "..", "apps")).toThrow(/not valid/);
  expect(() => studio.file("runs", "x", "../../../package.json")).toThrow(/no such file/);
});

test("only the app's own pages may use the server", () => {
  const request = (method: string, headers: Record<string, string>) => new Request("http://localhost:4100/api/runs", { method, headers });
  expect(() => checkCaller(request("GET", { host: "localhost:4100" }))).not.toThrow();
  expect(() => checkCaller(request("GET", { host: "evil.example:4100" }))).toThrow();
  expect(() => checkCaller(request("POST", { host: "localhost:4100", origin: "http://localhost:4100" }))).not.toThrow();
  expect(() => checkCaller(request("POST", { host: "localhost:4100", origin: "https://evil.example" }))).toThrow();
  expect(() => checkCaller(request("POST", { host: "localhost:4100" }))).toThrow();
});
