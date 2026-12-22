import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crawl, Store, type Brain, type Run } from "@flawly/core";
import { startShop, type ShopMode } from "@flawly/demo-shop";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { main } from "../src/main.ts";

/**
 * Runs the real commands, browser, safety rules and report against the demo
 * shop. Only the AI is scripted here, so these tests do not show how well
 * Claude maps, decides or explains.
 */
const PLAN: [action: "click" | "fill", role: string, name: string, value?: string][] = [
  ["click", "button", "Add to cart"],
  ["click", "link", "Cart (1)"],
  ["click", "link", "Go to checkout"],
  ["fill", "textbox", "Full name", "Alex Tester"],
  ["fill", "textbox", "Email", "alex.tester@example.com"],
  ["fill", "textbox", "Street and number", "Teststrasse 1"],
  ["fill", "textbox", "Postcode", "10115"],
  ["fill", "textbox", "City", "Berlin"],
  ["fill", "textbox", "Card number", "4242424242424242"],
  ["click", "button", "Place order"],
];

function scriptedBrain() {
  const calls = { decisions: 0, verdicts: 0 };
  const brain: Brain = {
    proposeFlows: async () => [
      { name: "Buy a tea", startPath: "/", steps: ["Add a tea to the cart", "Check out"], successCondition: "An order confirmation is shown" },
    ],
    startVisitor: () => {
      let position = 0;
      return {
        next: async ({ page }) => {
          calls.decisions++;
          // Skip what a replay has already done.
          if (position === 0 && page.includes("/checkout")) position = PLAN.length;
          const step = PLAN[position++];
          if (!step) return { type: "finish", reached: page.includes("order is confirmed"), summary: "Done" };
          const [action, role, name, value] = step;
          const line = page.split("\n").find((l) => l.includes(`${role} "${name}"`));
          const ref = /\[ref=(\w+)\]/.exec(line ?? "")?.[1] ?? null;
          return { type: "act", action, ref, value: value ?? null, reasoning: `Use ${name}`, expectation: "It works" };
        },
      };
    },
    judge: async ({ finalPage, actions }) => {
      calls.verdicts++;
      const passed = finalPage.includes("order is confirmed");
      const evidence = actions.join("\n").split("\n").filter((line) => line.includes("Request failed")).map((line) => line.trim());
      return {
        passed, summary: passed ? "Confirmed" : "No confirmation", title: passed ? "" : "Order request fails", explanation: evidence[0] ?? "",
        severity: "critical", evidence, fixPrompt: "Fix it",
      };
    },
  };
  return { brain, calls };
}

let shop: Awaited<ReturnType<typeof startShop>>;
let cwd: string;
let port = 0;

async function open(mode: ShopMode, testMode = true) {
  shop = await startShop({ mode, port });
  port = Number(new URL(shop.url).port);
  writeFileSync(join(cwd, "flawly.config.json"), JSON.stringify({ testModeOrigins: testMode ? [shop.url] : [] }));
}
async function flawly(...argv: string[]) {
  const { brain, calls } = scriptedBrain();
  const code = await main(argv, { cwd, makeBrain: () => brain });
  const store = new Store(cwd);
  const id = store.latestRunId();
  const run: Run | null = id ? JSON.parse(readFileSync(join(store.runDir(id), "run.json"), "utf8")) : null;
  return { code, calls, run: run!, dir: id ? store.runDir(id) : "" };
}

beforeEach(() => {
  port = 0;
  cwd = mkdtempSync(join(tmpdir(), "flawly-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await shop.close();
});

test("the crawl reaches the checkout form without placing an order", async () => {
  await open("working");
  const site = await crawl(shop.url);
  const paths = site.pages.map((page) => page.path);
  expect(paths).toContain("/cart");
  expect(paths).toContain("/checkout");
  expect(site.pages.find((page) => page.path === "/checkout")!.outline).toContain("Card number");
  expect(paths.filter((path) => path.startsWith("/tea/"))).toHaveLength(2);
  expect(shop.orders.size).toBe(0);
});

test("passes the working shop, replays it without AI, then catches the broken checkout", async () => {
  await open("working");
  expect((await flawly("map", shop.url)).code).toBe(0);

  const first = await flawly("qa", "--url", shop.url, "--all-flows");
  expect(first.run.results.map((r) => [r.device, r.status])).toEqual([["desktop", "pass"], ["mobile", "pass"]]);
  expect(first.code).toBe(0);
  expect(shop.orders.size).toBe(2);
  for (const session of first.run.sessions) {
    expect(existsSync(join(first.dir, session.videoPath!))).toBe(true);
    for (const step of session.steps) expect(existsSync(join(first.dir, step.screenshotPath!))).toBe(true);
  }
  expect(existsSync(join(first.dir, "report.html"))).toBe(true);

  const replay = await flawly("qa", "--url", shop.url, "--all-flows");
  expect(replay.code).toBe(0);
  expect(replay.calls).toEqual({ decisions: 0, verdicts: 0 });
  expect(shop.orders.size).toBe(4);

  await shop.close();
  await open("broken");
  const broken = await flawly("qa", "--url", shop.url, "--all-flows");
  expect(broken.code).toBe(2);
  expect(broken.run.results.map((r) => r.status)).toEqual(["blocked", "blocked"]);
  expect(broken.run.sessions).toHaveLength(4); // each failure is retried once
  expect(broken.run.issues).toHaveLength(1);
  expect(broken.run.issues[0]!.evidence[0]).toContain("POST /api/orders returned 500");
  const failedStep = broken.run.sessions[0]!.steps.find((step) => step.problems.length)!;
  expect(failedStep).toMatchObject({ outcome: "no_change", target: { name: "Place order" } });
});

test("without test mode the order button is refused, and the app is not blamed", async () => {
  await open("working", false);
  await flawly("map", shop.url);
  const { code, run } = await flawly("qa", "--url", shop.url, "--all-flows", "--device", "desktop");
  expect(run.results[0]).toMatchObject({ status: "blocked", stoppedBy: "safety" });
  expect(run.issues).toEqual([]);
  expect(code).toBe(1);
  expect(shop.orders.size).toBe(0);
});
