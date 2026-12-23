import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { Brain } from "../ai/brain.ts";
import type { Budget } from "../ai/cost.ts";
import { launchBrowser } from "../browser/browser.ts";
import type { Settings } from "../config/settings.ts";
import type { DeviceName, Flow, FlowsFile, Recording, Result, Run, Session } from "../schema/records.ts";
import type { RunEvent } from "../schema/events.ts";
import type { Store } from "../schema/store.ts";
import type { Secrets } from "../safety/secrets.ts";
import { collectIssues } from "../judge/summary.ts";
import { runAttempt } from "./attempt.ts";

export interface RunInput {
  file: FlowsFile;
  flows: Flow[];
  mode: Run["mode"];
  devices: DeviceName[];
  replay: boolean;
  headed?: boolean;
  estimatedCostUsd: number;
  brain: Brain;
  budget: Budget;
  settings: Settings;
  secrets: Secrets;
  store: Store;
  /** Who decides. Only the sample shop has scripted decisions. */
  ai?: Run["ai"];
  /** Stops the run. Checks that have not finished count as not checked. */
  signal?: AbortSignal;
  /** Follows the run live. The browser then takes one more picture before each action. */
  onEvent?: (event: RunEvent) => void;
  onResult?: (flow: Flow, result: Result) => void;
}

/** Runs flows x devices, retries each failure once, and saves the run. */
export async function runFlows(input: RunInput): Promise<Run> {
  const { file, store, settings } = input;
  const createdAt = new Date();
  const id = `${createdAt.toISOString().slice(0, 23).replace(/[:T.]/g, "-")}-${randomBytes(2).toString("hex")}`;
  const runDir = store.runDir(id);
  mkdirSync(runDir, { recursive: true });

  const jobs = input.flows.flatMap((flow) => input.devices.map((device) => ({ flow, device })));
  const flows = input.flows.map(({ id, name, startUrl, steps, successCondition }) => ({ id, name, startUrl, steps, successCondition }));
  input.onEvent?.({
    type: "run",
    runId: id,
    origin: file.app.origin,
    ai: input.ai ?? "claude",
    flows,
    checks: jobs.map(({ flow, device }) => ({ flowId: flow.id, device })),
  });
  const browser = await launchBrowser({ headed: input.headed ?? false });
  const outcomes = new Map<(typeof jobs)[number], { sessions: Session[]; result: Result }>();
  const recordings: { flowId: string; device: DeviceName; recording: Recording }[] = [];
  let stopped: string | null = null;

  try {
    // A second attempt goes to the end of the queue: every flow gets its first result early, and time passes before the retry.
    const queue = jobs.map((job) => ({ job, attempt: 1, sessions: [] as Session[] }));
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { job, attempt, sessions } = next;
        const { flow, device } = job;
        if (!stopped) {
          const output = await runAttempt({
            ...input,
            browser,
            flow,
            device,
            attempt,
            // The retry lets the AI try from scratch, in case a saved step is out of date.
            replay: input.replay && attempt === 1,
            origin: file.app.origin,
            runDir,
          });
          sessions.push(output.session);
          if (output.recording) recordings.push({ flowId: flow.id, device, recording: output.recording });
          if (output.fatal) stopped = output.session.summary;
          const settled = output.session.status === "pass" || output.session.stoppedBy === "safety";
          if (!settled && attempt === 1 && !stopped) {
            input.onEvent?.({ type: "retry", flowId: flow.id, device });
            queue.push({ job, attempt: 2, sessions });
            continue;
          }
        }
        const result = summarize(flow.id, device, sessions, stopped);
        outcomes.set(job, { sessions, result });
        input.onEvent?.({ type: "result", result });
        input.onResult?.(flow, result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(settings.parallel, jobs.length) }, worker));
  } finally {
    await browser.close();
  }

  const ordered = jobs.map((job) => outcomes.get(job)!);
  const run: Run = {
    version: 1,
    id,
    origin: file.app.origin,
    mode: input.mode,
    model: settings.model,
    claudeAccess: settings.claudeAccess,
    ai: input.ai ?? "claude",
    ...(input.signal?.aborted && { stopped: true }),
    estimatedCostUsd: input.estimatedCostUsd,
    actualCostUsd: input.budget.spent,
    createdAt: createdAt.toISOString(),
    finishedAt: new Date().toISOString(),
    flows,
    results: ordered.map((outcome) => outcome.result),
    sessions: ordered.flatMap((outcome) => outcome.sessions),
    issues: collectIssues(ordered),
  };
  store.writeRun(run);
  saveRecordings(store, file.app.origin, input.flows, recordings);
  return run;
}

/** Two different outcomes in a row mean the result cannot be trusted either way: flaky. */
export function summarize(flowId: string, device: DeviceName, sessions: Session[], stopped: string | null = null): Result {
  const last = sessions.at(-1);
  if (!last) return { flowId, device, status: "error", stoppedBy: null, summary: stopped ?? "This check did not start." };
  const { stoppedBy, summary } = last;
  const failedBefore = sessions.some((session) => session.status === "blocked");
  if (stopped && failedBefore && stoppedBy !== "safety" && (sessions.length === 1 || last.status === "error")) {
    return { flowId, device, status: "error", stoppedBy: null, summary: "It failed once, but the run stopped before the second try could confirm it." };
  }
  if (last.status === "pass" && failedBefore) {
    return { flowId, device, status: "flaky", stoppedBy: null, summary: "Failed once, then passed on the retry." };
  }
  return { flowId, device, status: last.status, stoppedBy, summary };
}

/** 0 = all good, 2 = the app has a flaw, 1 = something could not be checked. */
export function exitCode(run: Pick<Run, "results">): 0 | 1 | 2 {
  if (run.results.some((result) => result.status === "blocked" && result.stoppedBy === "app")) return 2;
  if (run.results.some((result) => result.status === "error" || result.stoppedBy === "safety")) return 1;
  return 0;
}

/** What a flow must do. Its name does not matter. */
export const goalOf = (flow: Pick<Flow, "startUrl" | "steps" | "successCondition">) => JSON.stringify([flow.startUrl, flow.steps, flow.successCondition]);

/** Reads the file again first, so edits made during the run are kept. A flow whose goal was edited meanwhile is not proven by this run. */
function saveRecordings(store: Store, origin: string, tested: Flow[], recordings: { flowId: string; device: DeviceName; recording: Recording }[]) {
  const file = recordings.length ? store.readFlows(origin) : null;
  if (!file) return;
  for (const { flowId, device, recording } of recordings) {
    const flow = file.flows.find((candidate) => candidate.id === flowId);
    const then = tested.find((candidate) => candidate.id === flowId);
    if (!flow || !then || goalOf(flow) !== goalOf(then)) continue;
    flow.replaySteps[device] = recording;
    flow.status = "proven";
  }
  store.writeFlows(file);
}
