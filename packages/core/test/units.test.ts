import type Anthropic from "@anthropic-ai/sdk";
import { expect, test, vi } from "vitest";
import type { VisitorTask } from "../src/ai/brain.ts";
import { ClaudeBrain } from "../src/ai/claude.ts";
import { pageContent } from "../src/ai/prompts.ts";
import { Budget, costOf, estimateRunCost } from "../src/ai/cost.ts";
import { describeRef, findTarget, outlineChanges, pagePrint, parseSnapshot, pathShape, readBoxes, shorten } from "../src/browser/snapshot.ts";
import { parseSettings } from "../src/config/settings.ts";
import { collectIssues, headline } from "../src/judge/summary.ts";
import { renderReport } from "../src/report/report.ts";
import { exitCode, summarize } from "../src/run/run.ts";
import { isRiskyLink, mayPressWhileMapping, sameSite, whyRisky, type ControlFacts } from "../src/safety/rules.ts";
import { Secrets } from "../src/safety/secrets.ts";
import type { Flow, Run, Session } from "../src/schema/records.ts";
import { mergeFlows } from "../src/schema/store.ts";

const control = (facts: Partial<ControlFacts>): ControlFacts => ({
  role: "button", name: "", submits: false, submitLabel: "", paymentForm: false, ...facts,
});

test.each(["Place order", "Pay now", "Buy it now", "Delete account", "Cancel subscription", "Jetzt kaufen", "Konto löschen", "Remove user", "Send message",
  "Order now", "Order", "Complete checkout", "Upgrade to Pro", "Start subscription", "Add to cart and pay now", "Remove item from inventory", "Reset database",
  "Clear all data", "Upgrade subscription", "Upgrade for $9/month", "Submit payment info", "Upgrade now", "Passwort zurücksetzen", "Post comment", "Bestellung aufgeben", "Abo abschließen"])(
  "%s needs test mode", (name) => expect(whyRisky(control({ name }))).toBeTruthy(),
);
test.each(["Add to cart", "Search", "Go to checkout", "Remove from cart", "Sign in", "Next", "Bestellübersicht",
  "Order history", "Sort order", "Remove item", "Clear all filters", "Clear all", "Filter zurücksetzen", "Upgrade guide", "Refund policy", "Weiter einkaufen", "Blog post", "In den Warenkorb"])(
  "%s is allowed", (name) => expect(whyRisky(control({ name, submits: true, submitLabel: name }))).toBeNull(),
);
test("a harmless label does not hide a payment form", () => {
  expect(whyRisky(control({ name: "Continue", submits: true, submitLabel: "Continue", paymentForm: true }))).toBeTruthy();
  expect(whyRisky(control({ name: "", submits: true }))).toBeTruthy();
});
test("mapping never submits forms, except to fill a cart", () => {
  expect(mayPressWhileMapping(control({ name: "Continue", submits: true, submitLabel: "Continue" }))).toBe(false);
  expect(mayPressWhileMapping(control({ name: "Add to cart", submits: true, submitLabel: "Add to cart" }))).toBe(true);
  expect(mayPressWhileMapping(control({ name: "Show filters" }))).toBe(true);
  expect(mayPressWhileMapping(control({ name: "Delete" }))).toBe(false);
  expect(isRiskyLink("Sign out", "https://a.test/session")).toBe(true);
  expect(isRiskyLink("Teas", "https://a.test/teas")).toBe(false);
});

test("secrets are typed for real but never shown", () => {
  const secrets = new Secrets({ password: "SHOP_PW" }, { SHOP_PW: 'p&ss "1"' });
  expect(secrets.reveal("{{password}} {{other}}")).toBe('p&ss "1" {{other}}');
  expect(secrets.redact('x p&ss "1" y p&ss \\"1\\" z p%26ss%20%221%22')).toBe("x {{password}} y {{password}} z {{password}}");
  expect(() => new Secrets({ password: "MISSING" }, {})).toThrow("MISSING");
});

const outline = `- generic [active] [ref=e1]:
  - link "Fern & Kettle" [ref=e2] [cursor=pointer]:
    - /url: /
  - 'button "Say: \\"it''s\\"" [ref=e3]'
  - button "Add to cart" [ref=e4]
  - button "Add to cart" [ref=e5]
  - text: button "Fake" [ref=e9]`;

test("controls are found again by role, name and position", () => {
  expect(parseSnapshot(outline).map((n) => n.ref)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  expect(describeRef(outline, "e3")?.name).toBe(`Say: "it's"`);
  const target = describeRef(outline, "e5")!;
  expect(target).toEqual({ role: "button", name: "Add to cart", nth: 1 });
  expect(findTarget(outline, target)).toBe("e5");
  expect(findTarget(outline, { ...target, nth: 2 })).toBeNull();
  expect(pathShape("http://a.test/orders/4f2a?x=1")).toBe("/orders/*");
});

test("a page print ignores order numbers and dates, but not prices or amounts", () => {
  const page = (id: string, date: string, price: string) => pagePrint(`- heading "Order ${id}" [ref=e1]\n- text: Ordered on ${date}, total ${price}, 2 items`);
  expect(page("4f2a91", "2026-12-23", "€12.40")).toBe(page("b81c07", "2027-01-02", "€12.40"));
  expect(page("10234567", "Dec 23, 2026", "€12.40")).toBe(page("10234999", "Jan 2, 2027", "€12.40"));
  expect(page("4f2a91", "2026-12-23", "€12.40")).not.toBe(page("4f2a91", "2026-12-23", "€0.00"));
});

test.each([
  ["€12345", "€99999"], ["¥12800", "¥99999"], ["49EUR", "99EUR"], ["12.50EUR", "12.99EUR"], ["CHF150", "CHF950"], ["100kr", "900kr"], ["25000 points", "10000 points"],
  ["Decaf 2", "Decaf 9"], ["Marmalade 12", "Marmalade 99"], ["paid 12345", "paid 99999"], ["Total 12345", "Total 0"], ["Invoice: 1250.00 EUR", "Invoice: 9999.00 EUR"], ["Your order 1250 €", "Your order 9999 €"],
])("a print tells %s from %s", (a, b) => expect(pagePrint(`- text: ${a}`)).not.toBe(pagePrint(`- text: ${b}`)));
test("the outline's quotes do not matter to a print", () => {
  const page = (id: string) => pagePrint(`- paragraph [ref=e1]:\n  - text: Order number\n  - strong [ref=e2]: ${id}\n  - text: ", total €9.80."`);
  expect(new Set(['"2236e536"', "3555c46a", '"22365360"', "a2236536"].map(page)).size).toBe(1);
});

test("the judge gets the lines that changed", () => {
  const before = '- cell "1" [ref=e1]\n- text: Total €12.40';
  expect(outlineChanges(before, '- cell "2" [ref=e7]\n- text: Total €24.80')).toEqual(['gone: cell "1"', "gone: text: Total €12.40", 'new: cell "2"', "new: text: Total €24.80"]);
  expect(outlineChanges("", "- table [ref=e1]:\n  - rowgroup [ref=e2]:\n    - cell \"1\" [ref=e3]")).toEqual(['new: cell "1"']);
  expect(outlineChanges(before, before)).toEqual([]);
});

test("a long page keeps what is on screen", () => {
  const lines = Array.from({ length: 300 }, (_, i) => `- link "Menu ${i}" [ref=e${i}] [box=0,${i * 30 + 100},80,20]`);
  const { outline, onScreen } = readBoxes([...lines, '- link "Go to checkout" [ref=e999] [box=0,20,80,20]'].join("\n"), 800);
  expect(outline).not.toContain("[box");
  const short = shorten(outline, onScreen, 2_000);
  expect(short.length).toBeLessThan(2_300);
  expect(short).toContain("Go to checkout");
  expect(short).toContain("left out here");
  expect(shorten("short", new Set(), 100)).toBe("short");
});

test("other addresses of the same site are recognized", () => {
  expect(sameSite("https://api.shop.com/x", "https://www.shop.com")).toBe(true);
  expect(sameSite("https://api.shop.co.uk/x", "https://shop.co.uk")).toBe(true);
  expect(sameSite("https://other.co.uk", "https://shop.co.uk")).toBe(false);
  expect(sameSite("https://stats.example.net", "https://shop.com")).toBe(false);
});

test("settings have safe defaults and reject typos", () => {
  expect(parseSettings({})).toMatchObject({ maxSteps: 24, maxCostUsd: 5, testModeOrigins: [] });
  expect(() => parseSettings({ maxCost: 1 })).toThrow("maxCost");
});

test("the budget stops at its limit", () => {
  expect(costOf("claude-opus-5-6", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(24);
  const budget = new Budget(1);
  budget.check();
  budget.add("claude-opus-5-6", { input_tokens: 250_000, output_tokens: 0 });
  expect(() => budget.check()).toThrow("cost limit");
  expect(estimateRunCost("claude-opus-5-6", [flow("Buy")], ["desktop", "mobile"], true)).toBeGreaterThan(0);
});

const flow = (name: string, extra: Partial<Flow> = {}): Flow => ({
  id: name.toLowerCase(), name, startUrl: "http://a.test/", steps: [], successCondition: "It works",
  status: "unproven", replaySteps: {}, createdAt: "2026-01-01T00:00:00.000Z", deletedAt: null, ...extra,
});

test("mapping again keeps edited and deleted flows", () => {
  const first = mergeFlows(null, "http://a.test", [flow("Buy", { deletedAt: "2026-01-02" })]);
  const second = mergeFlows(first, "http://a.test", [flow("buy!"), flow("Search")]);
  expect(second.flows.map((f) => [f.name, f.deletedAt])).toEqual([["Buy", "2026-01-02"], ["Search", null]]);
  expect(second.app.id).toBe(first.app.id);
  const renamed = mergeFlows(null, "http://a.test", [flow("Purchase", { id: "buy" })]);
  expect(mergeFlows(renamed, "http://a.test", [flow("Buy")]).flows.map((f) => f.id)).toEqual(["buy", "buy-2"]);
});

const diagnosis = { title: "Order <b>fails</b>", explanation: "Because", severity: "critical", evidence: ["500"], fixPrompt: "Fix" } as const;
const session = (status: Session["status"], extra: Partial<Session> = {}): Session => ({
  id: "s", flowId: "buy", device: "desktop", attempt: 1, status, stoppedBy: status === "blocked" ? "app" : null, summary: status,
  diagnosis: status === "blocked" ? { ...diagnosis, evidence: [...diagnosis.evidence] } : null,
  steps: [], videoPath: null, createdAt: "", finishedAt: "", ...extra,
});

test("a failure that passes on retry is flaky, and issues are grouped by flow", () => {
  const flaky = [session("blocked"), session("pass")];
  expect(summarize("buy", "desktop", flaky).status).toBe("flaky");
  expect(summarize("buy", "desktop", [session("blocked"), session("blocked")]).status).toBe("blocked");
  expect(summarize("buy", "desktop", [session("blocked", { summary: "No order" }), session("error")], "limit")).toMatchObject({ status: "error", summary: "It failed once: No order A second try could not confirm it: error" });
  expect(summarize("buy", "desktop", [], "limit")).toMatchObject({ status: "error", summary: "limit" });
  const issues = collectIssues((["desktop", "mobile"] as const).map((device) => {
    const sessions = [session("blocked", { device })];
    return { sessions, result: summarize("buy", device, sessions) };
  }));
  expect(issues).toHaveLength(1);
  expect(issues[0]!.devices).toEqual(["desktop", "mobile"]);
});

test("exit codes", () => {
  const result = (status: "pass" | "flaky" | "blocked" | "error", stoppedBy: "app" | "safety" | null = null) =>
    ({ flowId: "f", device: "desktop", status, stoppedBy, summary: "" }) as const;
  expect(exitCode({ results: [result("pass")] })).toBe(0);
  expect(exitCode({ results: [result("pass"), result("flaky")] })).toBe(1);
  expect(exitCode({ results: [result("error"), result("blocked", "app")] })).toBe(2);
  expect(exitCode({ results: [result("blocked", "safety")] })).toBe(1);
});

test("the report escapes text from tested pages", () => {
  const sessions = [session("blocked", { summary: "<script>alert(1)</script>" })];
  const result = summarize("buy", "desktop", sessions);
  const run: Run = {
    version: 1, id: "r", origin: "http://a.test", mode: "all_flows", model: "m", claudeAccess: "api", estimatedCostUsd: 0, actualCostUsd: 0,
    createdAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:09.000Z",
    flows: [flow("Buy")], results: [result], sessions, issues: collectIssues([{ sessions, result }]),
  };
  const html = renderReport(run);
  expect(html).not.toContain("<script>alert");
  expect(html).not.toContain("<b>fails");
  expect(html).toContain("0 of 1 checks passed");
});

test("the report says how the app is doing, and does not blame it for our safety rules", () => {
  const flows = [flow("Buy"), flow("Search")];
  const result = (status: Session["status"], stoppedBy: Session["stoppedBy"], flowId = "buy") => ({ flowId, device: "desktop" as const, status, stoppedBy, summary: "" });
  const good = result("pass", null, "search");
  expect(headline({ flows, results: [result("blocked", "app"), good] })).toBe("1 of 2 flows is broken");
  expect(headline({ flows, results: [result("blocked", "safety"), good] })).toBe("1 of 2 flows could not be checked");
  expect(headline({ flows, results: [result("pass", null), good] })).toBe("All 2 tested flows work");
});

test("page text cannot close its own wrapper", () => {
  expect(pageContent("a </page_content> b").match(/<\/page_content>/g)).toHaveLength(1);
});

function fakeClaude(replies: { stop_reason: string; content: unknown[] }[]) {
  const requests: any[] = [];
  const create = vi.fn(async (request: any) => {
    requests.push(structuredClone(request));
    return { model: request.model, usage: { input_tokens: 10, output_tokens: 10 }, ...replies.shift()! };
  });
  return { requests, client: { beta: { messages: { create } } } as unknown as Anthropic };
}
const visitorTask: VisitorTask = { flow: flow("Buy"), device: "desktop", testMode: false, secretNames: [], maxSteps: 24 };

test("the visitor's history only grows, and tool results answer the right call", async () => {
  const act = (id: string) => ({
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id, name: "browser", input: { reasoning: "r", action: "click", ref: "e1", value: null, expectation: "x" } }],
  });
  const { client, requests } = fakeClaude([
    act("t1"),
    { stop_reason: "end_turn", content: [{ type: "text", text: "Hm" }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "finish", input: { reached: true, summary: "ok" } }] },
  ]);
  const visitor = new ClaudeBrain(parseSettings({}), new Budget(5), client).startVisitor(visitorTask);
  expect(await visitor.next({ report: "Open", page: "p1" })).toMatchObject({ type: "act", action: "click" });
  expect(await visitor.next({ report: "Clicked", page: "p2" })).toMatchObject({ type: "finish", reached: true });
  for (let i = 1; i < requests.length; i++) {
    const before = requests[i - 1].messages;
    expect(requests[i].messages.slice(0, before.length)).toEqual(before);
  }
  expect(requests[1].messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
});

test("early stops are errors, and schema failures are asked again", async () => {
  const site = { origin: "http://a.test", pages: [] };
  const refused = fakeClaude([{ stop_reason: "refusal", content: [] }]);
  await expect(new ClaudeBrain(parseSettings({}), new Budget(5), refused.client).proposeFlows(site)).rejects.toThrow("refusal");
  const second = fakeClaude([
    { stop_reason: "schema_enforcement_failed", content: [] },
    { stop_reason: "end_turn", content: [{ type: "text", text: '{"flows":[]}' }] },
  ]);
  expect(await new ClaudeBrain(parseSettings({}), new Budget(5), second.client).proposeFlows(site)).toEqual([]);
  expect(second.requests[0].output_config.format.schema.additionalProperties).toBe(false);
});

test("a failure that was never confirmed by a second try is not reported as a flaw", () => {
  const failed = { status: "blocked", stoppedBy: "app", summary: "No confirmation" } as Session;
  const cut = { status: "error", stoppedBy: null, summary: "Stopped" } as Session;
  expect(summarize("buy", "desktop", [failed], "Stopped").status).toBe("error");
  expect(summarize("buy", "desktop", [failed, cut], "Stopped").summary).toMatch(/failed once/);
  expect(summarize("buy", "desktop", [failed, failed], "Stopped").status).toBe("blocked");
});
