import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Brain, Decision, Evidence } from "../src/ai/brain.ts";
import { Budget } from "../src/ai/cost.ts";
import { launchBrowser, VisitorPage, type Action } from "../src/browser/browser.ts";
import { describeRef, parseSnapshot } from "../src/browser/snapshot.ts";
import { parseSettings } from "../src/config/settings.ts";
import { crawl } from "../src/map/map.ts";
import { runFlows } from "../src/run/run.ts";
import { Secrets } from "../src/safety/secrets.ts";
import { mergeFlows, Store } from "../src/schema/store.ts";

/** Small pages in a real browser, one for each way a check once went wrong. The AI is scripted. */
type Handler = (req: IncomingMessage, res: ServerResponse) => void;
const servers: Server[] = [];
let browser: Browser;
beforeAll(async () => void (browser = await launchBrowser()));
afterAll(async () => {
  await browser.close();
  for (const server of servers) server.closeAllConnections(), server.close();
});

async function serve(handler: Handler): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const html = (res: ServerResponse, body: string) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>T</title>${body}`);

async function open(origin: string, options: { testMode?: boolean; secrets?: Secrets } = {}) {
  const page = await VisitorPage.open(browser, { origin, device: "desktop", testMode: false, secrets: new Secrets(), ...options });
  await page.act({ kind: "goto", value: "/" });
  /** Acts on the control with this name. */
  const use = async (name: string, action: Action = { kind: "click" }) => {
    const { outline } = await page.view();
    const ref = parseSnapshot(outline).find((node) => describeRef(outline, node.ref)!.name === name)?.ref;
    if (!ref) throw new Error(`No control named ${name} in\n${outline}`);
    return page.act({ ...action, ref });
  };
  return { page, use };
}

test.concurrent("new tabs are followed on the site and refused outside it", async () => {
  const other = await serve((_, res) => html(res, "<h1>Other</h1>"));
  const origin = await serve((req, res) =>
    req.url === "/slow"
      ? void setTimeout(() => html(res, "<h1>Slow page</h1>"), 1_500)
      : html(res, `<a href="/slow" target="_blank">Inside</a><a href="${other}" target="_blank">Outside</a><button onclick="window.open('/slow')">Popup</button>`),
  );
  const { page, use } = await open(origin);
  expect(await use("Outside")).toMatchObject({ outcome: "refused" });
  expect(await use("Inside")).toMatchObject({ outcome: "changed" });
  expect(page.url).toBe(`${origin}/slow`);
  await page.close();
  expect((await crawl(origin)).pages.map((entry) => entry.path)).toEqual(["/", "/slow"]);
});

test.concurrent("without test mode, risky actions are refused however they are built", async () => {
  const posts: string[] = [];
  const origin = await serve((req, res) => {
    if (req.method === "POST") posts.push(req.url!);
    html(res, `<h1>Pay</h1><div onclick="fetch('/div',{method:'POST'})">Pay now</div>
<div onclick="fetch('/nested',{method:'POST'})"><span>Delete account</span></div>
<form method="post" action="/form"><input aria-label="Card" autocomplete="cc-number"><button>Continue</button></form>`);
  });
  const { page, use } = await open(origin);
  for (const name of ["Pay now", "Delete account", "Continue"]) expect(await use(name), name).toMatchObject({ outcome: "refused" });
  for (const value of ["Enter", "\n", "\r", "NumpadEnter"]) expect(await use("Card", { kind: "press", value }), JSON.stringify(value)).toMatchObject({ outcome: "refused" });
  // The heading cannot take the focus, so Enter would go to the card field.
  await use("Card");
  expect(await use("Pay", { kind: "press", value: "Enter" })).toMatchObject({ outcome: "refused" });
  expect(await use("Card", { kind: "press", value: "4" })).toMatchObject({ outcome: "changed" });
  expect(posts).toEqual([]);
  await page.close();
});

test.concurrent("a secret is typed, but never shown or named in a message", async () => {
  const origin = await serve((_, res) => html(res, `<input aria-label="Code"><button>Go</button>`));
  const secrets = new Secrets({ code: "CODE" }, { CODE: "hunter2-SECRET" });
  const { page, use } = await open(origin, { secrets });
  const filled = await use("Code", { kind: "fill", value: "{{code}}" });
  expect(filled).toMatchObject({ outcome: "changed" });
  const pressed = await use("Code", { kind: "press", value: "{{code}}" });
  expect(pressed).toMatchObject({ outcome: "refused" });
  expect(await page.act({ kind: "goto", value: "/?q={{code}}" })).toMatchObject({ outcome: "refused" });
  expect(JSON.stringify([filled, pressed, await page.view()])).not.toContain("hunter2");
  await page.close();
});

test.concurrent("a failed request to the site's other address is noticed", async () => {
  const api = await serve((_, res) => void res.writeHead(500, { "access-control-allow-origin": "*" }).end("broken"));
  const origin = await serve((_, res) => html(res, `<button onclick="fetch('${api}/list')">Load</button>`));
  const { page, use } = await open(origin);
  expect((await use("Load")).problems).toEqual([`Request failed: GET ${api}/list returned 500: broken`]);
  await page.close();
});

/** Runs one flow with a scripted visitor. The judge passes when the final page contains the success condition. */
function runner(origin: string, options: { testMode?: boolean } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "flawly-core-"));
  const store = new Store(cwd);
  const flow = { id: "f", name: "F", startUrl: `${origin}/`, steps: [], status: "unproven" as const, replaySteps: {}, createdAt: "", deletedAt: null };
  return async (successCondition: string, script: [action: Action["kind"], name: string, value?: string][], reached = true) => {
    const seen: Evidence[] = [];
    let decisions = 0;
    const brain: Brain = {
      proposeFlows: async () => [],
      startVisitor: () => {
        const rest = [...script];
        return {
          next: async ({ page }): Promise<Decision> => {
            decisions++;
            const next = rest.shift();
            if (!next) return { type: "finish", reached, summary: "Done" };
            const ref = parseSnapshot(page).find((node) => node.name === next[1])?.ref ?? null;
            return { type: "act", action: next[0], ref, value: next[2] ?? null, reasoning: "", expectation: "" };
          },
        };
      },
      judge: async (evidence) => {
        seen.push(evidence);
        const passed = evidence.finalPage.includes(successCondition);
        return { passed, summary: passed ? "Seen" : "Missing", title: "T", explanation: "", severity: "high", evidence: [], fixPrompt: "" };
      },
    };
    const known = store.readFlows(origin)?.flows[0] ?? { ...flow, successCondition };
    const file = { ...(store.readFlows(origin) ?? mergeFlows(null, origin, [])), flows: [{ ...known, successCondition }] };
    store.writeFlows(file);
    const settings = parseSettings({ testModeOrigins: options.testMode ? [origin] : [] });
    const run = await runFlows({
      file, flows: file.flows, mode: "all_flows", devices: ["desktop", "mobile"], replay: true, estimatedCostUsd: 0,
      brain, budget: new Budget(1), settings, secrets: new Secrets(), store,
    });
    return { statuses: run.results.map((result) => result.status), run, seen, decisions, dir: store.runDir(run.id) };
  };
}

test.concurrent("a replay passes only while the pages show the same, and only for the same goal", async () => {
  let price = "€12.40";
  let visits = 0;
  const origin = await serve((_, res) =>
    html(res, `<h1>Cart</h1><button onclick="total.textContent='Total ${price}, order no. ${++visits}a4f00'">Add</button><p id="total">Total €0.00</p>`),
  );
  const check = runner(origin);
  expect(await check("Cart", [["click", "Add"]])).toMatchObject({ statuses: ["pass", "pass"], decisions: 4 });
  expect(await check("Cart", [])).toMatchObject({ statuses: ["pass", "pass"], decisions: 0, seen: [] });

  price = "€0.00";
  const cheaper = await check("Cart", []);
  expect(cheaper.seen).toHaveLength(2); // the heading is the same, but the judge has to look
  expect(cheaper.seen[0]!.actions.at(-1)).toContain("new: paragraph: Total €0.00, order no.");
  expect(cheaper.seen[0]!.finalPage).not.toContain("[ref=");

  const edited = await check("A discount is shown", []);
  expect(edited.statuses).toEqual(["blocked", "blocked"]);
  expect(edited.decisions).toBeGreaterThan(0);
});

test.concurrent("visitors who sign up at the same time use different addresses", async () => {
  const taken = new Set<string>();
  const origin = await serve((req, res) => {
    if (req.method !== "POST") return html(res, `<form method="post"><input name="email" aria-label="Email"><button>Join</button></form>`);
    let body = "";
    req.on("data", (chunk) => (body += chunk)).on("end", () => {
      html(res, taken.has(body) ? "<h1>Address in use</h1>" : "<h1>Welcome</h1>");
      taken.add(body);
    });
  });
  const check = runner(origin, { testMode: true });
  const steps: Parameters<typeof check>[1] = [["fill", "Email", "alex.tester.{{unique}}@example.com"], ["click", "Join"]];
  expect((await check("Welcome", steps)).statuses).toEqual(["pass", "pass"]);
  const replay = await check("Welcome", steps);
  expect(replay).toMatchObject({ statuses: ["pass", "pass"], decisions: 0 });
  expect(taken.size).toBe(4);
});

test.concurrent("our own refusal and a disagreement between the two AIs are not blamed on the app", async () => {
  const origin = await serve((_, res) => html(res, `<h1>Shop</h1><button>Place order</button>`));
  const refused = await runner(origin)("Thank you", [["click", "Place order"], ["wait", ""]], false);
  expect(refused.run.results[0]).toMatchObject({ status: "blocked", stoppedBy: "safety" });
  expect(refused.run.issues).toEqual([]);
  const disagree = await runner(origin)("Shop", [], false);
  expect(disagree.run.results[0]).toMatchObject({ status: "error", summary: expect.stringContaining("disagree") });
  expect(readdirSync(disagree.dir)).toContain("run.json");
  expect(readFileSync(join(disagree.dir, "run.json"), "utf8")).toContain("disagree");
});

test.concurrent("a secret in the element that covers a button stays out of the message", async () => {
  const origin = await serve((_, res) => html(res, `<button>Send</button><div title="hunter2-long" style="position:fixed;inset:0">Signed in to the staging shop with the key hunter2-long, thank you</div>`));
  const { page, use } = await open(origin, { testMode: true, secrets: new Secrets({ pw: "PW" }, { PW: "hunter2-long" }) });
  const { outcome, message } = await use("Send");
  expect(outcome).toBe("failed");
  expect(message).toContain("Another element covers this control");
  expect(message).toContain("{{pw}}");
  expect(message).not.toContain("hunter2");
  await page.close();
});

test.concurrent("a page that can't be photographed is still mapped", { timeout: 60_000 }, async () => {
  const origin = await serve((req, res) => {
    // The font never finishes loading.
    if (req.url === "/slow.woff2") return;
    html(res, req.url === "/" ? `<a href="/plain">Plain</a><script>onload = () => document.fonts.add(new FontFace("slow", "url(/slow.woff2)")) && (document.body.style.fontFamily = "slow")</script>` : "<p>Text");
  });
  const seen: string[] = [];
  const site = await crawl(origin, () => {}, (page) => seen.push(page.path));
  expect(site.pages.map((page) => page.path)).toEqual(["/", "/plain"]);
  expect(seen).toContain("/plain");
  expect(seen).not.toContain("/");
});
