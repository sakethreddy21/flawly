import { mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import {
  Budget,
  checkPlanAccess,
  ClaudeBrain,
  ClaudeCodeBrain,
  crawl,
  estimateRunCost,
  findFlows,
  goalOf,
  headline,
  loadSettings,
  mergeFlows,
  savedSteps,
  runFlows,
  Secrets,
  Store,
  writeReport,
  type Brain,
  type Flow,
  type FlowsFile,
  type Run,
  type Settings,
} from "@flawly/core";
import { startShop } from "@flawly/demo-shop";
import type { Ai, AppDetail, AppSummary, Bugs, ClaudeAccess, FlowChange, JobEvent, Overview, RunRequest, RunSummary, RunView, Timed } from "../lib/api.ts";
import { FLOWS, preparedFor, scriptedBrain } from "./scripted-brain.ts";

/** A mistake in the request. The message is meant for the person at the screen. */
export class UserError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface Job {
  id: string;
  kind: "map" | "run";
  appId: string;
  name: string;
  startedAt: number;
  events: Timed<JobEvent>[];
  controller: AbortController;
  listeners: Set<{ event: (event: Timed<JobEvent>) => void; end: (error: string | null) => void }>;
  ended: { error: string | null } | null;
}

const SAMPLE_NAME = "Fern & Kettle";

export interface StudioOptions {
  /** The folder with the settings file. Results go into its data folder, which the command line shares. */
  home: string;
  shopPort: number;
  /** How long a scripted decision takes. */
  pace?: number;
}

/** Runs maps and checks one at a time and keeps their events, so that screens can follow live. */
export class Studio {
  readonly #home: string;
  readonly #store: Store;
  readonly #pace: number | undefined;
  readonly #shop: Awaited<ReturnType<typeof startShop>>;
  #bugs: Bugs = { checkout: true, phoneSearch: true };
  /** The running job and the last finished one, for pages that are still open on it. */
  readonly #jobs = new Map<string, Job>();

  static async open(options: StudioOptions): Promise<Studio> {
    // The same settings as the command line, such as where to find Claude Code.
    if (existsSync(join(options.home, ".env"))) process.loadEnvFile(join(options.home, ".env"));
    const shop = await startShop({ mode: "working", port: options.shopPort });
    return new Studio(options, shop);
  }

  private constructor({ home, pace }: StudioOptions, shop: Awaited<ReturnType<typeof startShop>>) {
    this.#home = home;
    this.#pace = pace;
    this.#store = new Store(home);
    this.#shop = shop;
    shop.setBugs(this.#bugs);
  }

  async close() {
    for (const job of this.#jobs.values()) job.controller.abort();
    await this.#shop.close();
  }

  // ---- What the screens show ----

  overview(): Overview {
    const files = this.#store.listApps();
    const runs = this.#runs();
    const apps = files.map((file) => this.#summary(file, runs));
    const sampleId = appId(this.#shop.url);
    if (!apps.some((app) => app.sample)) {
      apps.push({ id: sampleId, name: SAMPLE_NAME, origin: this.#shop.url, sample: true, mapped: false, flows: 0, picture: "/sample-shop.jpg", lastRun: null });
    }
    apps.sort((a, b) => Number(b.sample) - Number(a.sample) || a.name.localeCompare(b.name));
    const job = this.#activeJob();
    return { apps, sample: { appId: sampleId, origin: this.#shop.url, bugs: this.#bugs }, job: job && { id: job.id, kind: job.kind, name: job.name } };
  }

  app(id: string): AppDetail {
    const file = this.#file(id);
    const settings = this.#settings();
    const job = this.#activeJob();
    const runs = this.#runs().filter((run) => run.origin === file.app.origin);
    const latest = (flow: Flow, device: "desktop" | "mobile") => {
      for (const run of runs) {
        if (run.stopped) continue;
        // A result for an older version of the flow says nothing about this one.
        const tested = run.flows.find((candidate) => candidate.id === flow.id);
        if (tested && goalOf({ ...tested, steps: tested.steps ?? flow.steps }) !== goalOf(flow)) continue;
        const result = run.results.find((candidate) => candidate.flowId === flow.id && candidate.device === device);
        if (result) return { ...result, runId: run.id };
      }
      return undefined;
    };
    return {
      ...this.#summary(file, runs),
      allFlows: file.flows.map((full) => {
        const { replaySteps: _, ...flow } = full;
        const [desktop, mobile] = [latest(full, "desktop"), latest(full, "mobile")];
        return {
          ...flow,
          saved: (["desktop", "mobile"] as const).filter((device) => savedSteps(full, device)),
          latest: { ...(desktop && { desktop }), ...(mobile && { mobile }) },
          prepared: !!preparedFor(flow),
          claudeCost: estimateRunCost(settings.model, [full], ["desktop"], false),
        };
      }),
      runs: runs.map(summarizeRun),
      bugs: file.app.origin === this.#shop.url ? this.#bugs : null,
      costLimit: settings.maxCostUsd,
      job: job?.appId === id ? { id: job.id, kind: job.kind } : null,
    };
  }

  run(id: string): RunView {
    const job = this.#jobs.get(id);
    if (job && !job.ended) return { state: "running", appId: job.appId, appName: job.name };
    const run = this.#store.readRun(checkedId(id));
    if (!run) throw new UserError("This run does not exist, or it was cut off before it finished.", 404);
    const previous = this.#runs().find((other) => other.origin === run.origin && other.createdAt < run.createdAt && !other.stopped) ?? null;
    return { state: "done", appId: appId(run.origin), appName: this.#nameOf(run.origin), run, previous, canWatch: existsSync(this.#eventsPath(id)) };
  }

  events(runId: string): Timed<JobEvent>[] {
    const path = this.#eventsPath(checkedId(runId));
    if (!existsSync(path)) throw new UserError("The live view of this run was not saved.", 404);
    return JSON.parse(readFileSync(path, "utf8"));
  }

  watch(jobId: string, listener: { event: (event: Timed<JobEvent>) => void; end: (error: string | null) => void }): () => void {
    const job = this.#jobs.get(jobId);
    if (!job) throw new UserError("This is over, and the app was restarted since.", 404);
    for (const event of job.events) listener.event(event);
    if (job.ended) {
      listener.end(job.ended.error);
      return () => {};
    }
    job.listeners.add(listener);
    return () => job.listeners.delete(listener);
  }

  /** The full path of a picture, video or report, or an error if it lies outside the given run or app. */
  file(kind: "runs" | "apps", id: string, path: string): string {
    const root = resolve(this.#store.root, kind, checkedId(id));
    const full = resolve(root, path);
    if (!full.startsWith(root + sep) || !existsSync(full)) throw new UserError("There is no such file.", 404);
    return full;
  }

  // ---- What the screens change ----

  startMap({ url, ai, permission }: { url: string; ai: Ai; permission: boolean }): { jobId: string } {
    const start = webAddress(url, this.#shop.url);
    const sample = start.origin === this.#shop.url;
    if (!sample && !permission) throw new UserError("Please confirm that you own this app or have permission to test it.");
    this.#checkAi(ai, sample);
    const id = appId(start.origin);
    const job = this.#begin(`map-${Date.now()}`, "map", id, this.#nameOf(start.origin));
    void this.#work(job, async (emit) => {
      emit({ type: "map", appId: id, name: job.name, origin: start.origin, ai });
      const { brain } = await this.#brain(ai);
      const folder = join(this.#store.root, "apps", id, "pages");
      mkdirSync(folder, { recursive: true });
      const pictures = new Map<string, string>();
      const checkStop = () => {
        if (job.controller.signal.aborted) throw new UserError("Mapping was stopped.");
      };
      const site = await crawl(start.href, checkStop, ({ path, title, screenshot }) => {
        checkStop();
        const name = pictures.get(path) ?? `${String(pictures.size + 1).padStart(2, "0")}.jpg`;
        pictures.set(path, name);
        writeFileSync(join(folder, name), screenshot);
        emit({ type: "page", path, title, picture: `/api/apps/${id}/files/pages/${name}?t=${Date.now()}` });
      });
      checkStop();
      emit({ type: "naming" });
      const found = await findFlows(brain, site);
      checkStop();
      const existing = this.#store.readFlows(start.origin);
      const file = mergeFlows(existing, start.origin, found);
      if (sample) file.app.name = SAMPLE_NAME;
      this.#store.writeFlows(file);
      const flows = file.flows.filter((flow) => !flow.deletedAt).map(({ id, name, steps, successCondition }) => ({ id, name, steps, successCondition }));
      emit({ type: "flows", flows, added: file.flows.length - (existing?.flows.length ?? 0) });
    });
    return { jobId: job.id };
  }

  async startRun({ appId: id, flowIds, devices, ai, replay }: RunRequest): Promise<{ runId: string }> {
    const file = this.#file(id);
    this.#checkAi(ai, file.app.origin === this.#shop.url);
    const flows = file.flows.filter((flow) => !flow.deletedAt && flowIds.includes(flow.id));
    if (!flows.length) throw new UserError("Choose at least one flow.");
    if (ai === "scripted" && !flows.every(preparedFor)) {
      throw new UserError("The scripted demo AI only knows the original flows. Put the changed flows back, leave them out, or use Claude.");
    }
    if (!devices.length) throw new UserError("Choose at least one device.");
    const active = file.flows.filter((flow) => !flow.deletedAt);

    // The run gives itself an id, so the job is filed under it as soon as the first event arrives.
    const job = this.#begin(`run-${Date.now()}`, "run", id, file.app.name);
    return new Promise((resolveId, reject) => {
      void this.#work(job, async (emit) => {
        const settings = this.#settings();
        const { brain, budget } = await this.#brain(ai);
        const run = await runFlows({
          file,
          flows,
          mode: flows.length === active.length ? "all_flows" : "selected_flows",
          devices,
          replay,
          estimatedCostUsd: ai === "scripted" ? 0 : estimateRunCost(settings.model, flows, devices, replay),
          brain,
          budget,
          settings,
          secrets: new Secrets(settings.secrets),
          store: this.#store,
          ai,
          signal: job.controller.signal,
          onEvent: (event) => {
            if (event.type === "run") {
              this.#jobs.delete(job.id);
              job.id = event.runId;
              this.#jobs.set(job.id, job);
              resolveId({ runId: job.id });
            }
            emit(event);
          },
        });
        writeFileSync(this.#eventsPath(run.id), JSON.stringify(job.events));
        writeReport(run, this.#store.runDir(run.id));
      }).then(() => job.ended?.error && reject(new UserError(job.ended.error, 500)));
    });
  }

  stop(jobId: string) {
    this.#jobs.get(jobId)?.controller.abort();
  }

  updateFlow(id: string, flowId: string, change: FlowChange) {
    const file = this.#file(id);
    const flow = file.flows.find((candidate) => candidate.id === flowId);
    if (!flow) throw new UserError("This flow does not exist.", 404);
    const { deleted, original, startUrl, ...text } = change;
    const goal = goalOf(flow);
    const prepared = original && FLOWS.find((candidate) => candidate.id === flowId);
    if (prepared) {
      const { name, steps, successCondition, startPath } = prepared;
      Object.assign(flow, { name, steps, successCondition, startUrl: new URL(startPath, file.app.origin).href });
    }
    if (startUrl !== undefined) {
      const url = URL.canParse(startUrl, file.app.origin) ? new URL(startUrl, file.app.origin) : null;
      if (url?.origin !== file.app.origin) throw new UserError(`The start address must be on ${file.app.origin}.`);
      flow.startUrl = url.href;
    }
    Object.assign(flow, text);
    // A new start, step or goal can't be proven by an old recording.
    if (goalOf(flow) !== goal) Object.assign(flow, { replaySteps: {}, status: "unproven" });
    if (deleted !== undefined) flow.deletedAt = deleted ? new Date().toISOString() : null;
    this.#store.writeFlows(file);
  }

  setBugs(bugs: Bugs) {
    if (this.#activeJob()) throw new UserError("Wait until the current run is finished before you change the sample shop.", 409);
    this.#bugs = bugs;
    this.#shop.setBugs(bugs);
  }

  /** Puts the sample shop back to the start. Other apps and their runs stay. */
  resetDemo() {
    if (this.#activeJob()) throw new UserError("Wait until the current run is finished before you reset the demo.", 409);
    for (const run of this.#runs()) {
      if (run.origin === this.#shop.url) rmSync(this.#store.runDir(run.id), { recursive: true, force: true });
    }
    rmSync(join(this.#store.root, "apps", appId(this.#shop.url)), { recursive: true, force: true });
    this.setBugs({ checkout: true, phoneSearch: true });
  }

  async claude(): Promise<ClaudeAccess> {
    if (this.#settings().claudeAccess === "api") {
      const signedIn = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || existsSync(join(homedir(), ".config/anthropic/credentials"));
      if (signedIn) return { available: true, how: "api", label: "the Claude API, billed per request" };
      return { available: false, reason: "Claude is not set up yet. The README explains both ways: your own Claude plan, or an API key." };
    }
    try {
      const plan = await checkPlanAccess(process.env.CLAUDE_COMMAND || "claude");
      return { available: true, how: "plan", label: `your Claude ${plan} plan` };
    } catch (error) {
      return { available: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  // ---- Inside ----

  #settings(): Settings {
    const settings = loadSettings(this.#home);
    // Orders in the sample shop are fake, so its buttons may all be pressed.
    return { ...settings, testModeOrigins: [...settings.testModeOrigins, this.#shop.url] };
  }

  #checkAi(ai: Ai, sample: boolean) {
    if (ai === "scripted" && !sample) throw new UserError("The scripted demo AI only knows the sample shop. Use Claude for your own app.");
  }

  async #brain(ai: Ai): Promise<{ brain: Brain; budget: Budget }> {
    const settings = this.#settings();
    const budget = new Budget(settings.maxCostUsd);
    if (ai === "scripted") return { brain: scriptedBrain(this.#pace), budget };
    if (settings.claudeAccess === "api") return { brain: new ClaudeBrain(settings, budget), budget };
    const command = process.env.CLAUDE_COMMAND || "claude";
    await checkPlanAccess(command);
    return { brain: new ClaudeCodeBrain(settings, budget, command), budget };
  }

  #activeJob(): Job | null {
    return [...this.#jobs.values()].find((job) => !job.ended) ?? null;
  }

  #begin(id: string, kind: Job["kind"], app: string, name: string): Job {
    const active = this.#activeJob();
    if (active) throw new UserError(`${active.name} is still being ${active.kind === "map" ? "mapped" : "tested"}. Wait for it to finish or stop it first.`, 409);
    // Finished jobs stay for a while, so that the browser's Back button still shows them.
    for (const old of [...this.#jobs.keys()].slice(0, -10)) this.#jobs.delete(old);
    const job: Job = { id, kind, appId: app, name, startedAt: Date.now(), events: [], controller: new AbortController(), listeners: new Set(), ended: null };
    this.#jobs.set(id, job);
    return job;
  }

  async #work(job: Job, task: (emit: (event: JobEvent) => void) => Promise<void>) {
    let error: string | null = null;
    try {
      await task((event) => {
        const timed = { ...event, at: Date.now() - job.startedAt };
        job.events.push(timed);
        for (const listener of job.listeners) listener.event(timed);
      });
    } catch (cause) {
      if (!(cause instanceof UserError)) console.error(cause);
      error = cause instanceof Error ? cause.message : String(cause);
    }
    job.ended = { error };
    for (const listener of job.listeners) listener.end(error);
    job.listeners.clear();
  }

  /** Newest first. */
  #runs(): Run[] {
    return this.#store
      .listRunIds()
      .reverse()
      .flatMap((id) => this.#store.readRun(id) ?? []);
  }

  #file(id: string): FlowsFile {
    const file = this.#store.listApps().find(({ app }) => appId(app.origin) === id);
    if (!file) throw new UserError("This app has not been mapped yet.", 404);
    return file;
  }

  #nameOf(origin: string): string {
    if (origin === this.#shop.url) return SAMPLE_NAME;
    return this.#store.readFlows(origin)?.app.name ?? new URL(origin).host;
  }

  #summary({ app, flows }: FlowsFile, runs: Run[]): AppSummary {
    const id = appId(app.origin);
    const last = runs.find((run) => run.origin === app.origin && !run.stopped);
    const picture = join(this.#store.root, "apps", id, "pages", "01.jpg");
    return {
      id,
      name: app.name,
      origin: app.origin,
      sample: app.origin === this.#shop.url,
      mapped: true,
      flows: flows.filter((flow) => !flow.deletedAt).length,
      picture: existsSync(picture) ? `/api/apps/${id}/files/pages/01.jpg` : null,
      lastRun: last ? summarizeRun(last) : null,
    };
  }

  #eventsPath(runId: string) {
    return join(this.#store.runDir(runId), "events.json");
  }
}

export function summarizeRun(run: Run): RunSummary {
  const has = (status: Run["results"][number]["status"]) => run.results.some((result) => result.status === status && result.stoppedBy !== "safety");
  return {
    id: run.id,
    createdAt: run.createdAt,
    seconds: Math.round((Date.parse(run.finishedAt) - Date.parse(run.createdAt)) / 1000),
    ai: run.ai ?? "claude",
    headline: headline(run),
    tone: has("blocked") ? "blocked" : run.results.some((r) => r.status === "error" || r.stoppedBy === "safety") ? "error" : has("flaky") ? "flaky" : "pass",
    passed: run.results.filter((result) => result.status === "pass").length,
    total: run.results.length,
  };
}

/** The same name as the app's data folder. */
export const appId = (origin: string) => new URL(origin).host.replace(/[^\w.-]/g, "_");

/** Ids become folder names, so they must not contain a path. */
function checkedId(id: string): string {
  if (id !== basename(id) || !/^[\w.-]+$/.test(id) || /^\.+$/.test(id)) throw new UserError("This address is not valid.", 404);
  return id;
}

/** Reads an address as people type it. The sample shop is also found under this computer's number. */
function webAddress(text: string, sample: string): URL {
  const typed = text.trim();
  const full = /^[a-z]+:\/\//i.test(typed) ? typed : `${/^(localhost|127\.|\[::1\])/.test(typed) ? "http" : "https"}://${typed}`;
  const url = URL.canParse(full) ? new URL(full) : null;
  if (!typed || !url || !/^https?:$/.test(url.protocol)) throw new UserError("Please enter a web address, such as https://example.com.");
  if (url.origin.replace("127.0.0.1", "localhost") === sample) url.hostname = "localhost";
  return url;
}
