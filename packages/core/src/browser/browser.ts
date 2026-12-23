import { mkdirSync } from "node:fs";
import { chromium, devices, type Browser, type BrowserContext, type Page, type Request } from "playwright";
import type { ActionKind, Box, DeviceName, Target } from "../schema/records.ts";
import { sameOrigin, whyRisky, type ControlFacts } from "../safety/rules.ts";
import type { Secrets } from "../safety/secrets.ts";
import { describeRef, withoutRefs } from "./snapshot.ts";

const MAX_OUTLINE = 14_000;
const ACTION_TIMEOUT = 5_000;

const PROFILES = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: devices["Pixel 7"]!,
} satisfies Record<DeviceName, object>;

export async function launchBrowser(options: { headed?: boolean } = {}): Promise<Browser> {
  try {
    return await chromium.launch({ headless: !options.headed });
  } catch (error) {
    if (/Executable doesn't exist/.test(String(error))) {
      throw new Error("The test browser is not installed. Run: npx playwright install chromium");
    }
    throw error;
  }
}

export interface Action {
  kind: ActionKind;
  ref?: string | null;
  value?: string | null;
}

export interface ActionResult {
  outcome: "changed" | "no_change" | "failed" | "refused";
  message: string;
  target: Target | null;
  /** Failed requests, script errors and similar that appeared during the action. */
  problems: string[];
  /** Where the control is now, if the page is still the same one. */
  box: Box | null;
}

export interface PageView {
  url: string;
  title: string;
  outline: string;
}

export interface PageOptions {
  origin: string;
  device: DeviceName;
  testMode: boolean;
  secrets: Secrets;
  videoDir?: string;
}

/** One visitor's browser window. Every action passes the safety rules here, in code. */
export class VisitorPage {
  readonly #context: BrowserContext;
  readonly #page: Page;
  readonly #options: PageOptions;
  readonly #inFlight = new Set<Request>();
  readonly #pending = new Set<Promise<void>>();
  #problems: string[] = [];
  #leftSite: string | null = null;
  #outline = "";

  static async open(browser: Browser, options: PageOptions): Promise<VisitorPage> {
    const profile = PROFILES[options.device];
    if (options.videoDir) mkdirSync(options.videoDir, { recursive: true });
    const context = await browser.newContext({
      ...profile,
      locale: "en-US",
      serviceWorkers: "block",
      acceptDownloads: false,
      ...(options.videoDir && { recordVideo: { dir: options.videoDir, size: profile.viewport } }),
    });
    context.setDefaultTimeout(ACTION_TIMEOUT);
    const visitor = new VisitorPage(context, await context.newPage(), options);
    await visitor.#prepare();
    return visitor;
  }

  private constructor(context: BrowserContext, page: Page, options: PageOptions) {
    this.#context = context;
    this.#page = page;
    this.#options = options;
  }

  async #prepare() {
    const { origin, secrets, testMode } = this.#options;
    const page = this.#page;

    await this.#context.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && !request.frame().parentFrame() && !sameOrigin(request.url(), origin)) {
        this.#leftSite = new URL(request.url()).origin;
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });

    this.#context.on("page", (popup) => {
      if (popup === page) return;
      void (async () => {
        await popup.waitForLoadState("domcontentloaded").catch(() => {});
        const url = popup.url();
        await popup.close().catch(() => {});
        // Follow a new tab in the same window, so the video shows it.
        if (sameOrigin(url, origin)) await page.goto(url).catch(() => {});
      })();
    });
    page.on("dialog", (dialog) => {
      this.#problems.push(`The page showed a ${dialog.type()} box: ${secrets.redact(dialog.message()).slice(0, 300)}`);
      void (testMode || dialog.type() === "alert" ? dialog.accept() : dialog.dismiss()).catch(() => {});
    });
    page.on("pageerror", (error) => this.#problems.push(`Script error: ${secrets.redact(error.message).slice(0, 300)}`));
    page.on("request", (request) => {
      // Live streams stay open on purpose, so they never count as loading.
      if (request.resourceType() !== "eventsource") this.#inFlight.add(request);
    });
    page.on("framenavigated", (frame) => {
      // A new document drops the old one's requests without reporting how they ended.
      if (frame !== page.mainFrame()) return;
      const navigated = [...this.#inFlight].some((request) => request.isNavigationRequest());
      if (navigated) this.#inFlight.clear();
    });
    page.on("requestfinished", (request) => this.#inFlight.delete(request));
    page.on("requestfailed", (request) => {
      this.#inFlight.delete(request);
      const reason = request.failure()?.errorText ?? "unknown reason";
      if (/ERR_ABORTED|BLOCKED_BY_CLIENT/i.test(reason) || !sameOrigin(request.url(), origin)) return;
      this.#problems.push(`Request failed: ${request.method()} ${this.#path(request.url())} (${reason})`);
    });
    page.on("response", (response) => {
      if (response.status() < 400 || !sameOrigin(response.url(), origin)) return;
      const read = response.text().catch(() => "").then((body) => {
        const detail = secrets.redact(body).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
        this.#problems.push(
          `Request failed: ${response.request().method()} ${this.#path(response.url())} returned ${response.status()}${detail ? `: ${detail}` : ""}`,
        );
      });
      this.#pending.add(read);
      void read.finally(() => this.#pending.delete(read));
    });
  }

  #path(url: string) {
    const { pathname, search } = new URL(url);
    return this.#options.secrets.redact(pathname + search);
  }

  get url() {
    return this.#page.url();
  }

  /** Waits until the page has been quiet for a moment, for at most five seconds. */
  async #settle() {
    const deadline = Date.now() + 5_000;
    let quietSince = Date.now();
    while (Date.now() < deadline && Date.now() - quietSince < 400) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.#inFlight.size) quietSince = Date.now();
    }
    await this.#page.waitForLoadState("domcontentloaded").catch(() => {});
    await Promise.race([Promise.all(this.#pending), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }

  async view(): Promise<PageView> {
    this.#outline = await this.#page.ariaSnapshot({ mode: "ai" });
    const outline = this.#options.secrets.redact(this.#outline);
    return {
      url: this.#options.secrets.redact(this.#page.url()),
      title: this.#options.secrets.redact(await this.#page.title()),
      outline: outline.length > MAX_OUTLINE ? `${outline.slice(0, MAX_OUTLINE)}\n(the rest of the page is cut off)` : outline,
    };
  }

  /** Facts about a control for the safety rules, read from the page itself. */
  async inspect(ref: string): Promise<ControlFacts> {
    const target = describeRef(this.#outline, ref);
    if (!target) throw new Error(`There is no control with the reference ${ref} on this page`);
    const locator = this.#page.locator(`aria-ref=${ref}`);
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    const facts = await locator.evaluate((asked) => {
      // A click lands on the middle of the element, which may be a button inside it.
      const box = asked.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const element = (hit && asked.contains(hit) && hit.closest("button, a, input, [role=button]")) || asked;
      const button = element.closest("button, input[type=submit], input[type=image]") as HTMLButtonElement | null;
      const form = button?.form ?? element.closest("form");
      const submitter = form?.querySelector<HTMLElement>("button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]");
      const label = (el: Element | null | undefined) =>
        el ? el.getAttribute("aria-label") || (el as HTMLInputElement).value || el.textContent || "" : "";
      return {
        // The visible words count too, in case the accessible name hides them.
        words: button || element.matches("a, [role=button]") ? (element.textContent ?? "").trim().slice(0, 200) : "",
        isSubmitButton: !!button && button.type !== "button" && button.type !== "reset" && !!form,
        inPostForm: !!form && !(form.getAttribute("role") === "search" || form.closest("[role=search]")),
        submitLabel: (button && form && button.type === "submit" ? label(button) : label(submitter)).trim(),
        paymentForm: !!form?.querySelector("[autocomplete*='cc-'], [name*='cardnumber' i], [name='card' i], [name*='iban' i], [name*='cvc' i], [name*='cvv' i]"),
      };
    });
    return {
      role: target.role,
      name: [target.name, facts.words].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(" "),
      submits: facts.isSubmitButton && facts.inPostForm,
      submitLabel: facts.submitLabel,
      paymentForm: facts.paymentForm,
    };
  }

  async act(action: Action): Promise<ActionResult> {
    this.#problems = [];
    this.#leftSite = null;
    let target: Target | null = null;
    let box: Box | null = null;
    const before = { url: this.#page.url(), outline: withoutRefs(this.#outline) };
    const done = (outcome: ActionResult["outcome"], message: string): ActionResult => ({
      outcome,
      message,
      target,
      problems: this.#problems,
      box,
    });

    try {
      if (action.ref) {
        target = describeRef(this.#outline, action.ref);
        if (target) target.name = this.#options.secrets.redact(target.name);
      }
      const refusal = await this.#refusal(action);
      if (refusal) box = await this.#boxOf(action.ref);
      if (refusal) return done("refused", refusal);
      await this.#perform(action);
    } catch (error) {
      await this.#settle();
      box = await this.#boxOf(action.ref);
      // The message can quote the page, so secrets go before it is cut short.
      return done("failed", shortError(this.#options.secrets.redact(error instanceof Error ? error.message : String(error))));
    }

    await this.#settle();
    if (this.#leftSite) return done("refused", `Safety rule: the visitor may not leave the site for ${this.#leftSite}`);
    if (!sameOrigin(this.#page.url(), this.#options.origin) && this.#page.url() !== "about:blank") {
      const outside = new URL(this.#page.url()).origin;
      await this.#page.goto(this.#options.origin).catch(() => {});
      return done("refused", `Safety rule: a redirect left the site for ${outside}, so the visitor was sent back`);
    }
    if (action.kind === "look") return done("no_change", "Took a picture of the page");
    const after = withoutRefs(await this.#page.ariaSnapshot({ mode: "ai" }));
    if (this.#page.url() === before.url) box = await this.#boxOf(action.ref);
    const changed = this.#page.url() !== before.url || after !== before.outline;
    return done(changed ? "changed" : "no_change", changed ? "The page changed" : "Nothing visible changed on the page");
  }

  /** Brings a control into view and says where it is, before anything is done with it. */
  async pointAt(ref: string | null): Promise<{ target: Target | null; box: Box | null }> {
    const target = ref ? describeRef(this.#outline, ref) : null;
    if (!target) return { target: null, box: null };
    await this.#page.locator(`aria-ref=${ref}`).scrollIntoViewIfNeeded({ timeout: 1_000 }).catch(() => {});
    return { target: { ...target, name: this.#options.secrets.redact(target.name) }, box: await this.#boxOf(ref) };
  }

  async #boxOf(ref: string | null | undefined): Promise<Box | null> {
    const size = this.#page.viewportSize();
    if (!ref || !size) return null;
    const box = await this.#page.locator(`aria-ref=${ref}`).boundingBox({ timeout: 500 }).catch(() => null);
    if (!box || box.y + box.height < 0 || box.y > size.height) return null;
    return { x: box.x / size.width, y: box.y / size.height, width: box.width / size.width, height: box.height / size.height };
  }

  async #refusal(action: Action): Promise<string | null> {
    if (action.kind === "goto") {
      const url = new URL(action.value ?? "", this.#page.url() === "about:blank" ? this.#options.origin : this.#page.url());
      if (!sameOrigin(url.href, this.#options.origin)) return "Safety rule: the visitor may not leave the site";
      if (!this.#options.testMode && isDestructivePath(url)) return "Safety rule: this address may change or delete data";
      return null;
    }
    if (this.#options.testMode || !action.ref) return null;
    if (action.kind !== "click" && action.kind !== "press") return null;
    const facts = await this.inspect(action.ref);
    // Enter inside a form submits it just like its button does.
    if (action.kind === "press" && /enter/i.test(action.value ?? "") && facts.submitLabel) facts.submits = true;
    const risk = whyRisky(facts);
    return risk && `Safety rule: ${risk}. This needs test mode, which is off for this site`;
  }

  async #perform(action: Action): Promise<void> {
    const control = () => {
      if (!action.ref) throw new Error(`The action "${action.kind}" needs a control reference`);
      return this.#page.locator(`aria-ref=${action.ref}`);
    };
    const value = this.#options.secrets.reveal(action.value ?? "");
    switch (action.kind) {
      case "click":
        return control().click();
      case "fill":
        return control().fill(value);
      case "select":
        return void (await control().selectOption({ label: value }));
      case "press":
        return control().press(value);
      case "scroll":
        return void (await this.#page.evaluate((up) => window.scrollBy(0, (up ? -0.8 : 0.8) * innerHeight), value === "up"));
      case "goto":
        return void (await this.#page.goto(new URL(value, this.#page.url() === "about:blank" ? this.#options.origin : this.#page.url()).href, { timeout: 20_000 }));
      case "back":
        return void (await this.#page.goBack());
      case "wait":
        return void (await new Promise((resolve) => setTimeout(resolve, 2_000)));
      case "look":
        return;
    }
  }

  async links(): Promise<{ name: string; url: string }[]> {
    return this.#page.locator("a[href]").evaluateAll((links) =>
      links.map((a) => ({ name: (a.textContent ?? "").trim(), url: (a as HTMLAnchorElement).href })),
    );
  }

  /** A JPEG of the visible page, with passwords and card fields covered. */
  async screenshot(path?: string): Promise<Buffer> {
    const fields = "input[type=password], input[autocomplete*='cc-'], [data-private]";
    return this.#page.screenshot({ ...(path && { path }), type: "jpeg", quality: 75, mask: [this.#page.locator(fields)], maskColor: "#8b9199" });
  }

  /** Closes the window and returns the path of its video. */
  async close(): Promise<string | null> {
    const video = this.#page.video();
    await this.#context.close();
    return video ? await video.path() : null;
  }
}

const isDestructivePath = (url: URL) => /\/(delete|destroy|remove-account|unsubscribe)\b/i.test(url.pathname);

const NETWORK: Record<string, string> = {
  ERR_CONNECTION_REFUSED: "Nothing answered at this address. Is the app running?",
  ERR_NAME_NOT_RESOLVED: "There is no site with this name. Is the address spelled correctly?",
  ERR_CONNECTION_TIMED_OUT: "The site took too long to answer.",
  ERR_INTERNET_DISCONNECTED: "This computer is not connected to the internet.",
};

/** Playwright's own message, or the plain reason when something lies on top of the control. */
export function shortError(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/\u001b\[\d+m/g, "");
  const cover = /- (<.+) intercepts pointer events/.exec(text)?.[1];
  if (cover) {
    // Playwright cuts long texts short, and half a secret can't be recognized any more. So only whole tags are kept.
    const tags = cover.replace(/(<\w[^>]*>)[^<]*/g, "$1…").replace(/<(\w+)[^>]*…[^>]*>/g, "<$1>");
    return `Another element covers this control, so it can't be pressed: ${tags}`.slice(0, 400);
  }
  const network = /net::(ERR_\w+)/.exec(text)?.[1];
  if (network && NETWORK[network]) return NETWORK[network];
  return text.split("\nCall log")[0]!.trim().slice(0, 400);
}
