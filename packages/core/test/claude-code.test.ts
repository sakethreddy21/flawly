import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { checkPlanAccess, ClaudeCodeBrain, planLimit } from "../src/ai/claude-code.ts";
import { Budget } from "../src/ai/cost.ts";
import { parseSettings } from "../src/config/settings.ts";

/** A stand-in for the claude command. It records what it was given and prints fixed lines. */
function fakeCommand(lines: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "fake-claude-"));
  const path = join(dir, "claude");
  writeFileSync(
    path,
    `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  require("fs").writeFileSync(${JSON.stringify(join(dir, "seen.json"))}, JSON.stringify({ args: process.argv.slice(2), input, env: process.env, cwd: process.cwd() }));
  for (const line of ${JSON.stringify(lines)}) console.log(JSON.stringify(line));
});`,
  );
  chmodSync(path, 0o755);
  return { path, seen: () => JSON.parse(readFileSync(join(dir, "seen.json"), "utf8")) };
}
const answer = (structured_output: unknown) => ({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0.02, structured_output });
const click = { type: "act", reasoning: "Buy", action: "click", ref: "e1", value: null, expectation: "Added", reached: null, summary: null };
const flow = { id: "buy", name: "Buy", steps: ["Buy it"], successCondition: "Confirmed" };
const task = { flow, device: "desktop" as const, testMode: true, secretNames: [], maxSteps: 24 };

afterEach(() => vi.unstubAllEnvs());

test("asks with no tools and without any pay-per-use login", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  vi.stubEnv("ANTHROPIC_PROFILE", "default");
  const fake = fakeCommand([{ type: "system" }, answer(click)]);
  const budget = new Budget(5);
  const visitor = new ClaudeCodeBrain(parseSettings({}), budget, fake.path).startVisitor(task);
  expect(await visitor.next({ report: "Open", page: "Shop", image: Buffer.from("x") })).toEqual({
    type: "act", action: "click", ref: "e1", value: null, reasoning: "Buy", expectation: "Added",
  });
  expect(budget.spent).toBe(0.02);
  const { args, env, input, cwd } = fake.seen();
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args).toContain("--safe-mode");
  expect(Object.keys(env).filter((name) => name.startsWith("ANTHROPIC_"))).toEqual([]);
  expect(JSON.parse(input).message.content.map((block: any) => block.type)).toEqual(["text", "image"]);
  expect(cwd).not.toBe(process.cwd());

  await visitor.next({ report: "Clicked, nothing changed", page: "Shop 2" });
  const text = JSON.parse(fake.seen().input).message.content[0].text;
  expect(text).toContain("Expected: Added\n   Clicked, nothing changed");
});

test("empty fields written as text are not kept", async () => {
  const next = (reply: object) =>
    new ClaudeCodeBrain(parseSettings({}), new Budget(5), fakeCommand([answer(reply)]).path).startVisitor(task).next({ report: "Open", page: "Shop" });
  expect(await next({ ...click, value: "{null}" })).toMatchObject({ action: "click", ref: "e1", value: null });
  expect(await next({ ...click, action: "wait", ref: "{{null}}", value: "{{null}}" })).toMatchObject({ action: "wait", ref: null, value: null });
  expect(await next({ ...click, action: "fill", value: "null" })).toMatchObject({ value: "null" });
  expect(await next({ ...click, action: "fill", value: "" })).toMatchObject({ value: "" });
  await expect(next({ ...click, ref: "{null}" })).rejects.toThrow("did not choose an action");
});

test("stops before paid extra usage", async () => {
  const fake = fakeCommand([{ type: "rate_limit_event", rate_limit_info: { status: "allowed", isUsingOverage: true } }, answer(click)]);
  const visitor = new ClaudeCodeBrain(parseSettings({}), new Budget(5), fake.path).startVisitor(task);
  await expect(visitor.next({ report: "Open", page: "Shop" })).rejects.toMatchObject({ fatal: true, message: expect.stringContaining("extra usage") });
  // Other checks that share this connection must not ask again.
  writeFileSync(fake.path, "#!/bin/sh\nexit 1");
  await expect(visitor.next({ report: "Open", page: "Shop" })).rejects.toThrow("extra usage");
  expect(planLimit({ status: "allowed_warning", utilization: 0.8 })).toBeNull();
  expect(planLimit({ status: "allowed_warning", utilization: 0.98 })).toContain("almost");
  const windows = (weekly: number) => ({ five_hour: { utilization: 0.7 }, seven_day: { utilization: weekly } });
  expect(planLimit({ status: "allowed", isUsingOverage: false, unifiedWindows: windows(0.51) })).toBeNull();
  expect(planLimit({ status: "allowed", unifiedWindows: windows(0.98) })).toContain("almost");
  expect(planLimit({ status: "rejected" })).toContain("limit");
});

test("errors from Claude Code are not taken for answers", async () => {
  const failed = fakeCommand([{ type: "result", subtype: "success", is_error: true, result: "Not logged in", total_cost_usd: 0 }]);
  await expect(new ClaudeCodeBrain(parseSettings({}), new Budget(5), failed.path).proposeFlows({ origin: "http://a.test", pages: [] })).rejects.toThrow("Not logged in");
  await expect(checkPlanAccess("/no/such/claude")).rejects.toThrow("not installed");
});

test("only a Claude plan sign-in is accepted", async () => {
  const plan = fakeCommand([{ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }]);
  expect(await checkPlanAccess(plan.path)).toBe("pro");
  const consoleLogin = fakeCommand([{ loggedIn: true, authMethod: "oauth_profile" }]);
  await expect(checkPlanAccess(consoleLogin.path)).rejects.toThrow("not signed in with a Claude plan");
});
