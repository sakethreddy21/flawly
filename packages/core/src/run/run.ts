import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { Brain } from "../ai/brain.ts";
import type { Budget } from "../ai/cost.ts";
import { launchBrowser } from "../browser/browser.ts";
import type { Settings } from "../config/settings.ts";
import type { DeviceName, Flow, FlowsFile, Issue, Recording, Result, Run, Session } from "../schema/records.ts";
import type { Store } from "../schema/store.ts";
import type { Secrets } from "../safety/secrets.ts";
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
  onResult?: (flow: Flow, result: Result) => void;
}

/** Runs flows x devices, retries each failure once, and saves the run. */
export async function runFlows(input: RunInput): Promise<Run> {
  const { file, store, settings } = input;
  const createdAt = new Date();
  const id = `${createdAt.toISOString().slice(0, 23).replace(/[:T.]/g, "-")}-${randomBytes(2).toString("hex")}`;
  const runDir = store.runDir(id);
  mkdirSync(runDir, { recursive: true });

  const browser = await launchBrowser({ headed: input.headed ?? false });
  const jobs = input.flows.flatMap((flow) => input.devices.map((device) => ({ flow, device })));
  const outcomes = new Map<(typeof jobs)[number], { sessions: Session[]; result: Result }>();
  const recordings: { flowId: string; device: DeviceName; recording: Recording }[] = [];
  let stopped: string | null = null;

  try {
    const queue = [...jobs];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { flow, device } = job;
        const sessions: Session[] = [];
        for (let attempt = 1; attempt <= 2 && !stopped; attempt++) {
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
          if (output.session.status === "pass" || output.session.stoppedBy === "safety") break;
        }
        const result = summarize(flow.id, device, sessions, stopped);
        outcomes.set(job, { sessions, result });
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
    estimatedCostUsd: input.estimatedCostUsd,
    actualCostUsd: input.budget.spent,
    createdAt: createdAt.toISOString(),
    finishedAt: new Date().toISOString(),
    flows: input.flows.map(({ id, name, startUrl, successCondition }) => ({ id, name, startUrl, successCondition })),
    results: ordered.map((outcome) => outcome.result),
    sessions: ordered.flatMap((outcome) => outcome.sessions),
    issues: collectIssues(ordered),
  };
  store.writeRun(run);
  saveRecordings(store, file.app.origin, recordings);
  return run;
}

/** Two different outcomes in a row mean the result cannot be trusted either way: flaky. */
export function summarize(flowId: string, device: DeviceName, sessions: Session[], stopped: string | null = null): Result {
  const last = sessions.at(-1);
  if (!last) return { flowId, device, status: "error", stoppedBy: null, summary: stopped ?? "This check did not start." };
  const { stoppedBy, summary } = last;
  const failure = sessions.find((session) => session.status === "blocked");
  const cutShort = !!stopped && sessions.length === 1;
  if (failure && stoppedBy !== "safety" && (cutShort || last.status === "error")) {
    return { flowId, device, status: "error", stoppedBy: null, summary: `It failed once: ${failure.summary} A second try could not confirm it: ${cutShort ? stopped : summary}` };
  }
  if (last.status === "pass" && failure) {
    return { flowId, device, status: "flaky", stoppedBy: null, summary: "Failed once, then passed on the retry." };
  }
  return { flowId, device, status: last.status, stoppedBy, summary };
}

const SEVERITY = ["critical", "high", "medium", "low"] as const;

/** One issue per flow, listing every device it hit. Worst first. */
export function collectIssues(outcomes: { sessions: Session[]; result: Result }[]): Issue[] {
  const issues = new Map<string, Issue>();
  for (const { sessions, result } of outcomes) {
    if (result.status !== "blocked" && result.status !== "flaky") continue;
    const diagnosis = sessions.findLast((session) => session.diagnosis)?.diagnosis;
    if (!diagnosis) continue;
    const flaky = result.status === "flaky";
    const key = `${result.flowId}-${flaky ? "flaky" : "blocked"}`;
    const known = issues.get(key);
    if (known) known.devices.push(result.device);
    else issues.set(key, { ...diagnosis, id: key, flowId: result.flowId, devices: [result.device], flaky });
  }
  return [...issues.values()].sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity));
}

/** 0 = all good, 2 = the app has a flaw, 1 = something could not be checked or was flaky. */
export function exitCode(run: Pick<Run, "results">): 0 | 1 | 2 {
  if (run.results.some((result) => result.status === "blocked" && result.stoppedBy === "app")) return 2;
  if (run.results.some((result) => result.status === "error" || result.status === "flaky" || result.stoppedBy === "safety")) return 1;
  return 0;
}

/** Reads the file again first, so edits made during the run are kept. */
function saveRecordings(store: Store, origin: string, recordings: { flowId: string; device: DeviceName; recording: Recording }[]) {
  const file = recordings.length ? store.readFlows(origin) : null;
  if (!file) return;
  for (const { flowId, device, recording } of recordings) {
    const flow = file.flows.find((candidate) => candidate.id === flowId);
    if (!flow) continue;
    flow.replaySteps[device] = recording;
    flow.status = "proven";
  }
  store.writeFlows(file);
}
