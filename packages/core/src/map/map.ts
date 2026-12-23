import type { Brain, SiteMap } from "../ai/brain.ts";
import { launchBrowser, VisitorPage, type PageView } from "../browser/browser.ts";
import { parseSnapshot, pathShape, withoutRefs } from "../browser/snapshot.ts";
import type { Flow } from "../schema/records.ts";
import { slug } from "../schema/store.ts";
import { isRiskyLink, mayPressWhileMapping, sameOrigin } from "../safety/rules.ts";
import { Secrets } from "../safety/secrets.ts";

const MAX_PAGES = 15;
const MAX_PRESSES = 5;
const MAX_OUTLINE = 4_000;

/** One page the crawler has just opened. */
export interface PageSeen {
  path: string;
  title: string;
  screenshot: Buffer;
}

/** Explores one site in a real browser: follows its links and presses only safe controls. */
export async function crawl(
  startUrl: string,
  onPage: (path: string) => void = () => {},
  /** Gets a picture whenever a page is read. Without it, no pictures are taken. */
  onSeen?: (page: PageSeen) => void,
): Promise<SiteMap> {
  const start = new URL(startUrl);
  const browser = await launchBrowser();
  try {
    const page = await VisitorPage.open(browser, {
      origin: start.origin,
      device: "desktop",
      testMode: false,
      secrets: new Secrets(),
    });
    const pages = new Map<string, SiteMap["pages"][number]>();
    const shapes = new Map<string, number>();
    const queue = [start.pathname + start.search];
    const queued = new Set(queue);

    const open = async (path: string): Promise<PageView | null> => {
      const result = await page.act({ kind: "goto", value: path });
      if (result.outcome === "failed" || result.outcome === "refused") {
        if (!pages.size) throw new Error(`Could not open ${start.href}: ${result.message}`);
        return null;
      }
      return page.view();
    };
    const collectLinks = async () => {
      for (const { name, url } of await page.links()) {
        if (!sameOrigin(url, start.origin) || isRiskyLink(name, url)) continue;
        const { pathname, search } = new URL(url);
        if (queued.has(pathname + search)) continue;
        // Many pages of one kind, such as products, look alike. Two examples are enough.
        const parent = pathShape(url).replace(/[^/]*$/, "");
        const seen = shapes.get(parent) ?? 0;
        if (parent !== "/" && seen >= 2) continue;
        shapes.set(parent, seen + 1);
        queued.add(pathname + search);
        queue.push(pathname + search);
      }
    };
    const visit = async (path: string, press: boolean) => {
      const view = await open(path);
      if (!view) return;
      const entry = { path, title: view.title, outline: withoutRefs(view.outline).slice(0, MAX_OUTLINE), tried: pages.get(path)?.tried ?? [] };
      if (!pages.has(path)) onPage(path);
      // Some pages can't be photographed, for example while a font never finishes loading. They still count.
      const screenshot = onSeen && (await page.screenshot().catch(() => null));
      if (screenshot) onSeen!({ path, title: view.title, screenshot });
      pages.set(path, entry);
      await collectLinks();
      if (!press) return;
      const buttons = [...new Set(parseSnapshot(view.outline).filter((n) => n.role === "button" && n.name).map((n) => n.name))];
      let pressed = 0;
      for (const name of buttons) {
        if (pressed >= MAX_PRESSES) break;
        // One button that leads nowhere must not end the whole crawl.
        try {
          const fresh = await open(path);
          const ref = fresh && parseSnapshot(fresh.outline).find((n) => n.role === "button" && n.name === name)?.ref;
          if (!ref || !mayPressWhileMapping(await page.inspect(ref))) continue;
          pressed++;
          const result = await page.act({ kind: "click", ref });
          const after = await page.view();
          entry.tried.push(`"${name}": ${result.message}${new URL(after.url).pathname !== new URL(fresh.url).pathname ? ` and opened ${new URL(after.url).pathname}` : ""}`);
          await collectLinks();
        } catch (error) {
          entry.tried.push(`"${name}": the page stopped responding (${(error as Error).message.split("\n")[0]})`);
        }
      }
    };

    while (queue.length && pages.size < MAX_PAGES) await visit(queue.shift()!, true);
    // Pressing buttons may have changed other pages, such as a cart that is no longer empty.
    for (const path of [...pages.keys()]) await visit(path, false);
    while (queue.length && pages.size < MAX_PAGES) await visit(queue.shift()!, true);
    await page.close();
    return { origin: start.origin, pages: [...pages.values()] };
  } finally {
    await browser.close();
  }
}

export async function findFlows(brain: Brain, site: SiteMap): Promise<Flow[]> {
  const createdAt = new Date().toISOString();
  const used = new Set<string>();
  return (await brain.proposeFlows(site)).map((draft) => {
    const url = new URL(draft.startPath, site.origin);
    let id = slug(draft.name);
    while (used.has(id)) id += "-2";
    used.add(id);
    return {
      id,
      name: draft.name,
      // Whatever the AI suggests, a flow starts on the mapped site.
      startUrl: sameOrigin(url.href, site.origin) ? url.href : site.origin,
      steps: draft.steps,
      successCondition: draft.successCondition,
      status: "unproven",
      replaySteps: {},
      createdAt,
      deletedAt: null,
    };
  });
}
