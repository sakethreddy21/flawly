import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { Browser } from "playwright";
import { BrainError, type Brain, type Decision, type Judgement } from "../ai/brain.ts";
import { VisitorPage, type ActionResult, type PageView } from "../browser/browser.ts";
import { mainHeading, pathShape, textShape, withoutRefs } from "../browser/snapshot.ts";
import type { Settings } from "../config/settings.ts";
import { goalOf, replayClearlyPassed, savedSteps } from "../judge/rules.ts";
import type { RunEvent } from "../schema/events.ts";
import type { DeviceName, Flow, Recording, ReplayStep, Session, Step } from "../schema/records.ts";
import type { Secrets } from "../safety/secrets.ts";

export interface AttemptInput {
  browser: Browser;
  brain: Brain;
  flow: Flow;
  device: DeviceName;
  attempt: number;
  replay: boolean;
  origin: string;
  settings: Settings;
  secrets: Secrets;
  runDir: string;
  signal?: AbortSignal;
  onEvent?: (event: RunEvent) => void;
}

type StepIntent = Pick<Step, "action" | "value" | "reasoning" | "expectation" | "source">;
/** Does one action in the browser, shows it live and keeps it. */
type Act = (step: StepIntent, ref: string | null) => Promise<ActionResult>;

export interface AttemptOutput {
  session: Session;
  /** Set when the flow passed and its steps should be saved for replay. */
  recording: Recording | null;
  /** A problem that would hit every other session too, such as the cost limit. */
  fatal: boolean;
}

/** One visitor, one flow, one device: observe, decide, act, verify, then judge. */
export async function runAttempt(input: AttemptInput): Promise<AttemptOutput> {
  const { flow, device, settings, secrets, brain, runDir } = input;
  const createdAt = new Date().toISOString();
  const id = `${flow.id}-${device}-${input.attempt}-${randomUUID().slice(0, 4)}`;
  const dir = join(runDir, id);
  mkdirSync(dir, { recursive: true });
  const testMode = settings.testModeOrigins.includes(input.origin);
  const steps: Step[] = [];
  let visitorPage: VisitorPage | null = null;
  let recording: Recording | null = null;
  let fatal = false;
  let verdict: Pick<Session, "status" | "stoppedBy" | "summary" | "diagnosis">;
  const check = { flowId: flow.id, device };
  input.onEvent?.({ type: "attempt", ...check, attempt: input.attempt });
  const checkStopped = () => {
    if (input.signal?.aborted) throw new BrainError("The run was stopped before this check finished.", { fatal: true });
  };

  try {
    const page = (visitorPage = await VisitorPage.open(input.browser, {
      origin: input.origin,
      device,
      testMode,
      secrets,
      // Letters and digits, so page prints treat it like an order number.
      unique: `t${Math.random().toString().slice(2, 10)}`,
      videoDir: dir,
    }));

    /** Shows where the visitor is about to act. Only needed when someone is watching. */
    const aim = async (step: StepIntent, ref: string | null) => {
      if (!input.onEvent) return;
      const { target, box } = await page.pointAt(ref);
      const name = `aim-${String(steps.length + 1).padStart(2, "0")}.jpg`;
      const saved = await page.screenshot(join(dir, name)).then(() => true, () => false);
      input.onEvent({
        type: "aim",
        ...check,
        action: step.action,
        target,
        value: step.value && secrets.redact(step.value),
        reasoning: secrets.redact(step.reasoning),
        source: step.source,
        screenshotPath: saved ? relative(runDir, join(dir, name)) : null,
        box,
      });
    };

    const act: Act = async (step, ref) => {
      checkStopped();
      if (steps.length) await aim(step, ref);
      const result = await page.act({ kind: step.action, ref, value: step.value });
      const name = `step-${String(steps.length + 1).padStart(2, "0")}.jpg`;
      const saved = await page.screenshot(join(dir, name)).then(() => true, () => false);
      const done: Step = {
        ...step,
        value: step.value && secrets.redact(step.value),
        position: steps.length + 1,
        target: result.target,
        reasoning: secrets.redact(step.reasoning),
        pageUrl: secrets.redact(page.url),
        outcome: result.outcome,
        message: result.message,
        problems: result.problems,
        changes: result.changes,
        print: result.print,
        box: result.box,
        screenshotPath: saved ? relative(runDir, join(dir, name)) : null,
        createdAt: new Date().toISOString(),
      };
      steps.push(done);
      input.onEvent?.({ type: "step", ...check, step: done });
      return result;
    };

    const opened = await act(
      { action: "goto", value: flow.startUrl, reasoning: "Open the start page of this flow.", expectation: "The page loads.", source: "replay" },
      null,
    );
    if (opened.outcome === "failed") throw new Error(`Could not open ${flow.startUrl}: ${opened.message}`);

    let view = await page.view();
    const saved = input.replay ? savedSteps(flow, device) : undefined;
    let replayed = false;
    if (saved) {
      const outcome = await replaySteps(page, saved.steps, act);
      view = await page.view();
      replayed = outcome === null;
      if (replayed && replayClearlyPassed(saved, steps, page.url, view.outline)) {
        verdict = { status: "pass", stoppedBy: null, summary: "All saved steps worked and ended on the expected page.", diagnosis: null };
        return await finish();
      }
    }

    const judge = async () => {
      checkStopped();
      input.onEvent?.({ type: "judge", ...check });
      return brain.judge({
        flow,
        device,
        actions: steps.map((step) => describeStep(step, { changes: true })),
        finalPage: describeView({ ...view, outline: withoutRefs(view.outline) }),
        screenshot: await page.screenshot(),
      });
    };

    // A replay that ran to its end goes to the judge. If that is not enough, or a step failed, the AI takes over.
    let judgement = replayed ? await judge() : null;
    if (!judgement?.passed) {
      const explored = await explore(page, view, act, judgement);
      view = explored.view;
      judgement = await judge();
      if (judgement.passed && explored.reached === false) {
        throw new Error(`Two AI opinions disagree. The visitor did not reach the goal: ${explored.summary} The judge says it worked: ${judgement.summary}`);
      }
    }
    verdict = toVerdict(judgement, steps);
    if (verdict.status === "pass") recording = toRecording(flow, steps, view, page.url);
  } catch (error) {
    fatal = error instanceof BrainError && error.fatal;
    const message = secrets.redact(error instanceof Error ? error.message : String(error));
    verdict = { status: "error", stoppedBy: null, summary: message, diagnosis: null };
  }
  return finish();

  /** The AI loop. Stops at the goal, when stuck, or at the step limit. */
  async function explore(
    page: VisitorPage,
    view: PageView,
    act: Act,
    judgement: Judgement | null,
  ): Promise<{ view: PageView; reached: boolean | null; summary: string }> {
    const visitor = brain.startVisitor({ flow, device, testMode, secretNames: secrets.names, maxSteps: settings.maxSteps });
    let report =
      steps.length > 1
        ? `Saved steps were replayed first, but ${judgement ? `the goal was not reached: ${judgement.summary}` : "the last one did not behave as before."} You take over from here.\n${steps.map((step) => describeStep(step)).join("\n")}`
        : `The start page is open.${steps[0]?.problems.length ? `\n${steps[0].problems.join("\n")}` : ""}`;
    let image: Buffer | undefined;

    for (let used = 0; used < settings.maxSteps; used++) {
      const decision: Decision = await visitor.next({ report, page: describeView(view), ...(image && { image }) });
      if (decision.type === "finish") return { view, reached: decision.reached, summary: secrets.redact(decision.summary) };

      const { action, value, reasoning, expectation } = decision;
      const result = await act({ action, value, reasoning, expectation, source: "ai" }, decision.ref);
      view = await page.view();
      image = decision.action === "look" ? await page.screenshot() : undefined;
      const left = settings.maxSteps - used - 1;
      report = [`Result: ${result.outcome}. ${result.message}.`, ...result.problems, `${left} actions left.`].join("\n");
    }
    return { view, reached: null, summary: "" };
  }

  async function finish(): Promise<AttemptOutput> {
    const video = await visitorPage?.close().catch(() => null);
    return {
      recording,
      fatal,
      session: {
        id,
        flowId: flow.id,
        device,
        attempt: input.attempt,
        ...verdict,
        steps,
        videoPath: video ? relative(runDir, video) : null,
        createdAt,
        finishedAt: new Date().toISOString(),
      },
    };
  }
}

/** Repeats saved steps without AI. Returns null when all behaved as recorded, or the step that did not. */
async function replaySteps(
  page: VisitorPage,
  saved: ReplayStep[],
  act: Act,
): Promise<ReplayStep | null> {
  for (const step of saved) {
    let ref: string | null = null;
    if (step.target) {
      const deadline = Date.now() + 5_000;
      do {
        ref = await page.find(step.target);
        if (!ref) await new Promise((resolve) => setTimeout(resolve, 250));
      } while (!ref && Date.now() < deadline);
      if (!ref) return step;
    } else {
      await page.view();
    }
    const result = await act(
      {
        action: step.action,
        value: step.value,
        reasoning: "Repeat a step that worked before.",
        expectation: step.changed ? "The page changes, as it did before." : "",
        source: "replay",
      },
      ref,
    );
    if (result.outcome === "failed" || result.outcome === "refused") return step;
    if (step.changed && result.outcome === "no_change") return step;
  }
  return null;
}

function toRecording(flow: Flow, steps: Step[], view: PageView, url: string): Recording {
  return {
    goal: goalOf(flow),
    ...(steps[0]?.print && { start: steps[0].print }),
    steps: steps
      .slice(1)
      .filter((step) => (step.outcome === "changed" || step.outcome === "no_change") && step.action !== "look")
      .map((step) => ({ action: step.action, target: step.target, value: step.value, changed: step.outcome === "changed", ...(step.print && { print: step.print }) })),
    finalPath: pathShape(url),
    finalHeading: textShape(mainHeading(view.outline)),
  };
}

function toVerdict(judgement: Judgement, steps: Step[]): Pick<Session, "status" | "stoppedBy" | "summary" | "diagnosis"> {
  if (judgement.passed) return { status: "pass", stoppedBy: null, summary: judgement.summary, diagnosis: null };
  const refusal = steps.findLast((step) => step.outcome === "refused");
  // When our own rules stopped the visitor, this says nothing about the app.
  // That is certain when nothing failed and nothing else was tried after the refusal. Otherwise the judge says so.
  const triedMore = steps.slice(refusal?.position).some((step) => !["wait", "look", "scroll"].includes(step.action));
  const nothingFailed = steps.every((step) => !step.problems.length);
  if (refusal && (judgement.stoppedBySafety || (nothingFailed && !triedMore))) {
    return { status: "blocked", stoppedBy: "safety", summary: refusal.message, diagnosis: null };
  }
  const { title, explanation, severity, evidence, fixPrompt } = judgement;
  return {
    status: "blocked",
    stoppedBy: "app",
    summary: judgement.summary,
    diagnosis: { title, explanation, severity, evidence, fixPrompt },
  };
}

export function describeStep(step: Step, options: { changes?: boolean } = {}): string {
  const target = step.target ? ` ${step.target.role} "${step.target.name}"` : "";
  const value = step.value ? ` with "${step.value}"` : "";
  const problems = [...step.problems, ...(options.changes ? (step.changes ?? []) : [])].map((line) => `\n   ${line}`).join("");
  return `${step.position}. ${step.action}${target}${value}. ${step.message}. Now at ${step.pageUrl}${problems}`;
}

const describeView = (view: PageView) => `Address: ${view.url}\nTitle: ${view.title}\n\n${view.outline}`;
