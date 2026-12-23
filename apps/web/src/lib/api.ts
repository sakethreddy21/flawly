import type { DeviceName, Flow, Result, Run } from "@flawly/core";
import type { RunEvent } from "@flawly/core";

/** Everything the screens ask for. The app answers over HTTP; the shareable demo answers from a recording. */
export interface Api {
  /** True when the page plays back a recording instead of driving a browser. */
  recorded: boolean;
  overview(): Promise<Overview>;
  app(id: string): Promise<AppDetail>;
  startMap(input: { url: string; ai: Ai; permission: boolean }): Promise<{ jobId: string }>;
  startRun(input: RunRequest): Promise<{ runId: string }>;
  stop(jobId: string): Promise<void>;
  run(id: string): Promise<RunView>;
  /** Everything that happened so far, then live. Returns a function that stops watching. */
  watch(jobId: string, on: { event: (event: Timed<JobEvent>) => void; end: (error: string | null) => void }): () => void;
  /** The saved events of a finished run, to watch it again. */
  events(runId: string): Promise<Timed<JobEvent>[]>;
  updateFlow(appId: string, flowId: string, change: FlowChange): Promise<void>;
  setBugs(bugs: Bugs): Promise<void>;
  resetDemo(): Promise<void>;
  claude(): Promise<ClaudeAccess>;
  fileUrl(runId: string, path: string): string;
}

export type Ai = NonNullable<Run["ai"]>;
export interface Bugs {
  checkout: boolean;
  phoneSearch: boolean;
}

export interface Overview {
  apps: AppSummary[];
  sample: { appId: string; origin: string; bugs: Bugs };
  /** The one map or run that is going on now. */
  job: { id: string; kind: "map" | "run"; name: string } | null;
  /** A finished run by the real Claude, to show next to the scripted demo. */
  example?: { runId: string; createdAt: string; headline: string; picture: string };
}

export interface AppSummary {
  id: string;
  name: string;
  origin: string;
  /** The sample shop that comes with the demo. */
  sample: boolean;
  mapped: boolean;
  flows: number;
  picture: string | null;
  lastRun: RunSummary | null;
}

export interface RunSummary {
  id: string;
  createdAt: string;
  seconds: number;
  ai: Ai;
  headline: string;
  tone: Result["status"];
  passed: number;
  total: number;
}

export interface AppFlow extends Omit<Flow, "replaySteps"> {
  /** Devices with saved steps, which can be repeated without AI. */
  saved: DeviceName[];
  latest: Partial<Record<DeviceName, Result & { runId: string }>>;
  /** What one new check on this flow would cost with Claude, in dollars at API prices. */
  claudeCost: number;
  /** The scripted demo AI has decisions for exactly these steps and this goal. */
  prepared: boolean;
}

export interface AppDetail extends AppSummary {
  allFlows: AppFlow[];
  runs: RunSummary[];
  bugs: Bugs | null;
  costLimit: number;
  /** The map or run that is going on now, if it is for this app. */
  job: { id: string; kind: "map" | "run" } | null;
}

export interface RunRequest {
  appId: string;
  flowIds: string[];
  devices: DeviceName[];
  ai: Ai;
  replay: boolean;
}

export type RunView =
  | { state: "running"; appId: string; appName: string }
  | { state: "done"; appId: string; appName: string; run: Run; previous: Run | null; canWatch: boolean; example?: true };

export type FlowChange = Partial<Pick<Flow, "name" | "startUrl" | "steps" | "successCondition">> & { deleted?: boolean; original?: true };

export type ClaudeAccess = { available: true; how: "plan" | "api"; label: string } | { available: false; reason: string };

export type MapEvent =
  | { type: "map"; appId: string; name: string; origin: string; ai: Ai }
  | { type: "page"; path: string; title: string; picture: string }
  | { type: "naming" }
  | { type: "flows"; flows: Pick<Flow, "id" | "name" | "steps" | "successCondition">[]; added: number };

export type JobEvent = MapEvent | RunEvent;
/** `at` counts milliseconds from the start of the job. */
export type Timed<T> = T & { at: number };
