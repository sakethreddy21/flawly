import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { launchBrowser, VisitorPage } from "../src/browser/browser.ts";
import { crawl } from "../src/map/map.ts";
import { Secrets } from "../src/safety/secrets.ts";

let server: Server;
const serve = async (pages: Record<string, string>) => {
  // Anything else never answers, like a font that never finishes loading.
  server = createServer((request, response) => {
    const page = pages[request.url!];
    if (page) response.writeHead(200, { "content-type": "text/html" }).end(page);
  });
  await new Promise<void>((done) => server.listen(0, "localhost", done));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
};
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

test("a secret in the element that covers a button stays out of the message", { timeout: 30_000 }, async () => {
  const origin = await serve({ "/": '<title>A</title><button>Send</button><div title="hunter2-long" style="position:fixed;inset:0">Signed in to the staging shop with the key hunter2-long, thank you</div>' });
  const browser = await launchBrowser();
  try {
    const page = await VisitorPage.open(browser, { origin, device: "desktop", testMode: true, secrets: new Secrets({ pw: "PW" }, { PW: "hunter2-long" }) });
    await page.act({ kind: "goto", value: "/" });
    const ref = /button "Send".*?\[ref=(\w+)\]/.exec((await page.view()).outline)![1]!;
    const { outcome, message } = await page.act({ kind: "click", ref });
    expect(outcome).toBe("failed");
    expect(message).toContain("Another element covers this control");
    expect(message).toContain("{{pw}}");
    expect(message).not.toContain("hunter2");
  } finally {
    await browser.close();
  }
});

test("a page that can't be photographed is still mapped", { timeout: 60_000 }, async () => {
  const origin = await serve({
    "/": '<title>Home</title><a href="/plain">Plain</a><script>onload = () => document.fonts.add(new FontFace("slow", "url(/slow.woff2)")) && (document.body.style.fontFamily = "slow")</script>',
    "/plain": "<title>Plain</title><p>Text",
  });
  const seen: string[] = [];
  const site = await crawl(origin, () => {}, (page) => seen.push(page.path));
  expect(site.pages.map((page) => page.path)).toEqual(["/", "/plain"]);
  expect(seen).toContain("/plain");
  expect(seen).not.toContain("/");
});
