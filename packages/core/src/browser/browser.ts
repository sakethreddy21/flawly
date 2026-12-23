import { mkdirSync } from "node:fs";
import { chromium, devices, type Browser, type BrowserContext, type ElementHandle, type Frame, type Page, type Request } from "playwright";
import type { ActionKind, Box, DeviceName, Target } from "../schema/records.ts";
import { isRiskyName, sameOrigin, sameSite, whyRisky, type ControlFacts } from "../safety/rules.ts";
import type { Secrets } from "../safety/secrets.ts";
import { describeRef, findTarget, outlineChanges, pagePrint, readBoxes, shorten, withoutRefs } from "./snapshot.ts";

const MAX_OUTLINE = 20_000;
/** Card numbers and secrets show as dots, in pictures and videos. */
const PRIVATE_FIELDS = "input[autocomplete*='cc-number'], input[autocomplete*='cc-csc'], input[autocomplete*='cc-exp'], [data-flawly-private]";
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
  /** What appeared and disappeared on the page. */
  changes: string[];
  /** A short print of what the page shows, to compare a replay with. */
  print: string;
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
  /** Replaces {{unique}}, so that visitors who sign up do not get in each other's way. */
  unique?: string;
  videoDir?: string;
}

/** One visitor's browser window. Every action passes the safety rules here, in code. */
export class VisitorPage {
  readonly #context: BrowserContext;
  readonly #page: Page;
  readonly #options: PageOptions;
  readonly #inFlight = new Set<Request>();
  readonly #pending = new Set<Promise<void>>();
  /** New tabs that are still loading. */
  readonly #opening = new Set<Request | Page>();
  #problems: string[] = [];
  #leftSite: string | null = null;
  #outline = "";
  #onScreen = new Set<number>();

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

    await this.#context.addInitScript((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }, `:is(${PRIVATE_FIELDS}) { -webkit-text-security: disc !important }`);

    await this.#context.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && isNewTab(request)) this.#opening.add(request);
      if (request.isNavigationRequest() && isTopLevel(request) && !sameOrigin(request.url(), origin)) {
        this.#leftSite = new URL(request.url()).origin;
        // "aborted" leaves the current page as it is. Other reasons replace it with an error page.
        return route.abort("aborted");
      }
      return route.continue();
    });

    this.#context.on("page", (popup) => {
      if (popup === page) return;
      this.#opening.add(popup);
      void (async () => {
        // Some pages open an empty tab first and send it on a moment later.
        if (popup.url() === "about:blank") await popup.waitForURL((url) => url.href !== "about:blank", { timeout: 1_500 }).catch(() => {});
        await popup.waitForLoadState("domcontentloaded").catch(() => {});
        const url = popup.url();
        await popup.close().catch(() => {});
        // Follow a new tab in the same window, so the video shows it.
        if (sameOrigin(url, origin)) await page.goto(url).catch(() => {});
        else if (/^https?:/.test(url)) this.#leftSite = new URL(url).origin;
      })().finally(() => {
        for (const entry of this.#opening) if (entry === popup || ("isNavigationRequest" in entry && pageOf(entry) === popup)) this.#opening.delete(entry);
      });
    });
    this.#context.on("requestfailed", (request) => this.#opening.delete(request));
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
      if (/ERR_ABORTED|BLOCKED_BY_CLIENT/i.test(reason) || !this.#matters(request)) return;
      this.#problems.push(`Request failed: ${request.method()} ${this.#path(request.url())} (${reason})`);
    });
    page.on("response", (response) => {
      if (response.status() < 400 || !this.#matters(response.request())) return;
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

  /** Failures of the site itself, and of data it asks for on its other addresses, such as api.example.com. */
  #matters(request: Request) {
    const { origin } = this.#options;
    return sameOrigin(request.url(), origin) || (["fetch", "xhr"].includes(request.resourceType()) && sameSite(request.url(), origin));
  }

  #path(url: string) {
    const { origin, pathname, search } = new URL(url);
    return this.#options.secrets.redact((origin === this.#options.origin ? "" : origin) + pathname + search);
  }

  get url() {
    return this.#page.url();
  }

  /** Waits until the page has been quiet for a moment, but not for long. */
  async #settle() {
    const start = Date.now();
    let quietSince = start;
    // A new tab gets a little longer, because nothing shows that it is still loading.
    while (Date.now() - start < (this.#opening.size ? 8_000 : 5_000) && Date.now() - quietSince < 400) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.#inFlight.size || this.#opening.size) quietSince = Date.now();
    }
    await this.#page.waitForLoadState("domcontentloaded").catch(() => {});
    await Promise.race([Promise.all(this.#pending), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }

  async view(): Promise<PageView> {
    await this.#read();
    const outline = this.#options.secrets.redact(this.#outline);
    return {
      url: this.#options.secrets.redact(this.#page.url()),
      title: this.#options.secrets.redact(await this.#page.title()),
      outline: shorten(outline, this.#onScreen, MAX_OUTLINE),
    };
  }

  /** Finds a control from an earlier run on the page as it is now. */
  async find(target: Target): Promise<string | null> {
    await this.#read();
    return findTarget(this.#options.secrets.redact(this.#outline), target);
  }

  async #read() {
    const snapshot = await this.#page.ariaSnapshot({ mode: "ai", boxes: true });
    const { outline, onScreen } = readBoxes(snapshot, this.#page.viewportSize()?.height ?? 800);
    this.#outline = outline;
    this.#onScreen = onScreen;
  }

  /** Facts about a control for the safety rules, read from the page itself. */
  async inspect(ref: string): Promise<ControlFacts> {
    const target = describeRef(this.#outline, ref);
    if (!target) throw new Error(`There is no control with the reference ${ref} on this page`);
    const locator = this.#page.locator(`aria-ref=${ref}`);
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    const facts = await locator.evaluate(readControl);
    return {
      role: target.role,
      name: [target.name, ...facts.words].filter((v, i, all) => v && all.indexOf(v) === i).join(" "),
      submits: facts.isSubmitButton && facts.inPostForm,
      submitLabel: facts.submitLabel,
      paymentForm: facts.paymentForm,
    };
  }

  /** Facts about what Enter would do. The key goes to the control, or to whatever else has the focus. */
  async #inspectEnter(ref: string): Promise<ControlFacts[]> {
    const control = this.#page.locator(`aria-ref=${ref}`);
    const { name, role } = await this.inspect(ref);
    await control.focus();
    const found = [await control.evaluate(readControl)];
    let frame: Frame | null = this.#page.mainFrame();
    while (frame) {
      const focused: ElementHandle<Element> = await frame.evaluateHandle(() => {
        let element = document.activeElement;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        return element ?? document.documentElement;
      });
      found.push(await focused.evaluate(readControl));
      frame = await focused.contentFrame();
    }
    return found.map((facts) => ({ role, name, submits: facts.inForm && (facts.inPostForm || isRiskyName(facts.submitLabel)), submitLabel: facts.submitLabel, paymentForm: facts.paymentForm }));
  }

  async act(action: Action): Promise<ActionResult> {
    this.#problems = [];
    this.#leftSite = null;
    this.#opening.clear();
    let target: Target | null = null;
    let box: Box | null = null;
    const { secrets } = this.#options;
    const before = { url: this.#page.url(), outline: this.#outline };
    const done = (outcome: ActionResult["outcome"], message: string, after = before.outline): ActionResult => ({
      outcome,
      message: secrets.redact(message),
      target,
      problems: this.#problems,
      changes: action.kind === "goto" ? [] : outlineChanges(secrets.redact(before.outline), secrets.redact(after)),
      print: pagePrint(secrets.redact(after)),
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
    const after = await this.#page.ariaSnapshot({ mode: "ai" });
    if (this.#page.url() === before.url) box = await this.#boxOf(action.ref);
    const changed = this.#page.url() !== before.url || withoutRefs(after) !== withoutRefs(before.outline);
    return done(changed ? "changed" : "no_change", changed ? "The page changed" : "Nothing visible changed on the page", after);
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
    // Only fields hide what is typed. Anywhere else a secret could end up in an address or an error.
    if (action.kind !== "fill" && this.#options.secrets.mentionedIn(action.value ?? "")) return "Safety rule: a secret may only be typed into a field";
    if (action.kind === "goto") {
      const url = new URL(action.value ?? "", this.#page.url() === "about:blank" ? this.#options.origin : this.#page.url());
      if (!sameOrigin(url.href, this.#options.origin)) return "Safety rule: the visitor may not leave the site";
      if (!this.#options.testMode && isDestructivePath(url)) return "Safety rule: this address may change or delete data";
      return null;
    }
    if (this.#options.testMode || !action.ref) return null;
    if (action.kind !== "click" && action.kind !== "press") return null;
    // Enter inside a form submits it just like its button does.
    const enter = action.kind === "press" && /enter|[\r\n]/i.test(action.value ?? "");
    const facts = enter ? await this.#inspectEnter(action.ref) : [await this.inspect(action.ref)];
    const risk = facts.map(whyRisky).find((reason) => reason !== null);
    return risk ? `Safety rule: ${risk}. This needs test mode, which is off for this site` : null;
  }

  async #perform(action: Action): Promise<void> {
    const control = () => {
      if (!action.ref) throw new Error(`The action "${action.kind}" needs a control reference`);
      return this.#page.locator(`aria-ref=${action.ref}`);
    };
    const { secrets, unique = "" } = this.#options;
    const value = secrets.reveal(action.value ?? "").replaceAll("{{unique}}", unique);
    switch (action.kind) {
      case "click":
        return control().click();
      case "fill":
        await control().evaluate(hideValue, secrets.mentionedIn(action.value ?? ""));
        return control().fill(value);
      case "select":
        return void (await control().selectOption({ label: value }));
      case "press":
        return control().press(value);
      case "scroll":
        return this.#scroll(value === "up" ? -0.8 : 0.8);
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

  /** Turns the mouse wheel over the middle of the page, so that scroll areas inside the page move too. */
  async #scroll(screens: number): Promise<void> {
    const { width, height } = this.#page.viewportSize() ?? { width: 1280, height: 800 };
    await this.#page.mouse.move(width / 2, height / 2);
    await this.#page.mouse.wheel(0, screens * height);
  }

  async links(): Promise<{ name: string; url: string }[]> {
    return this.#page.locator("a[href]").evaluateAll((links) =>
      links.map((a) => ({ name: (a.textContent ?? "").trim(), url: (a as HTMLAnchorElement).href })),
    );
  }

  /** A JPEG of the visible page. Private fields show dots. Those that cannot, and fields with a secret, are covered. */
  async screenshot(path?: string): Promise<Buffer> {
    const mask = [this.#page.locator("[data-flawly-private]")];
    return this.#page.screenshot({ ...(path && { path }), type: "jpeg", quality: 75, mask, maskColor: "#8b9199" });
  }

  /** Closes the window and returns the path of its video. */
  async close(): Promise<string | null> {
    const video = this.#page.video();
    await this.#context.close();
    return video ? await video.path() : null;
  }
}

/** The first request of a new tab has no frame yet, and asking for it throws. */
function isNewTab(request: Request): boolean {
  try {
    request.frame();
    return false;
  } catch {
    return true;
  }
}
const pageOf = (request: Request) => (isNewTab(request) ? null : request.frame().page());
const isTopLevel = (request: Request) => isNewTab(request) || !request.frame().parentFrame();

/** Runs inside the page. Shows a private field's value as dots, also in the video. */
function hideValue(field: Element, secret: boolean) {
  const facts = `${field.getAttribute("autocomplete")} ${field.getAttribute("name")} ${field.id}`;
  const isCard = /cc-(number|csc|exp)|card-?_?(number|no|code)|\bcard\b|cvc|cvv|iban/i.test(facts);
  if (!secret && !isCard) return;
  (field as HTMLElement).style.setProperty("-webkit-text-security", "disc", "important");
  if (secret || getComputedStyle(field).getPropertyValue("-webkit-text-security") !== "disc") field.setAttribute("data-flawly-private", "");
}

/** Runs inside the page, so it can use nothing from this file. */
function readControl(asked: Element) {
  // A click lands on the middle of the element, which may be a button inside it.
  const box = asked.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const inside = hit && asked.contains(hit) ? hit : null;
  const element = inside?.closest("button, a, input, [role=button]") ?? asked;
  const button = element.closest("button, input[type=submit], input[type=image]") as HTMLButtonElement | null;
  const form = button?.form ?? (element as HTMLInputElement).form ?? element.closest("form");
  const submitter = form?.querySelector<HTMLElement>("button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]");
  const label = (el: Element | null | undefined) =>
    el ? el.getAttribute("aria-label") || (el as HTMLInputElement).value || el.textContent || "" : "";
  const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const isField = element.matches("input:not([type=submit]):not([type=button]), textarea, select");
  // The visible words count too: any element can react to a click, and the accessible name may hide them.
  const words = isField ? [] : [text(element).slice(0, 200), text(inside).slice(0, 200), element.getAttribute("aria-label"), element.getAttribute("title")];
  const paymentForm = !!form?.querySelector("[autocomplete*='cc-'], [name*='cardnumber' i], [name='card' i], [name*='iban' i], [name*='cvc' i], [name*='cvv' i]");
  const isSearch = !!form && !paymentForm && (form.getAttribute("role") === "search" || !!form.closest("[role=search]") || !!form.querySelector("input[type=search]"));
  // Such a form only opens an address, so its button needs no name to be trusted.
  const opensPage = !!form && form.method === "get" && form.hasAttribute("action") && !paymentForm;
  return {
    words: words.filter((word): word is string => !!word),
    inForm: !!form,
    isSubmitButton: !!button && button.type !== "button" && button.type !== "reset" && !!form,
    inPostForm: !!form && !isSearch,
    submitLabel: (button && form && button.type === "submit" ? label(button) : label(submitter)).trim() || (opensPage ? "Open" : ""),
    paymentForm,
  };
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
