import { z } from "zod";

/** These records are saved as JSON now and map one to one to Postgres tables later. */

export const DeviceName = z.enum(["desktop", "mobile"]);
export type DeviceName = z.infer<typeof DeviceName>;

export const ActionKind = z.enum(["click", "fill", "select", "press", "scroll", "goto", "back", "wait", "look"]);
export type ActionKind = z.infer<typeof ActionKind>;

/** How to find a control again: the nth control with this role and name. */
export const Target = z.object({ role: z.string(), name: z.string(), nth: z.number().int() });
export type Target = z.infer<typeof Target>;

export const ReplayStep = z.object({
  action: ActionKind,
  target: Target.nullable(),
  value: z.string().nullable(),
  /** Whether the page changed when this step was recorded. */
  changed: z.boolean(),
  /** A short print of what the page showed after this step. */
  print: z.string().optional(),
});
export type ReplayStep = z.infer<typeof ReplayStep>;

/** What a proven flow does on one device, and how its last page looked. */
export const Recording = z.object({
  /** What the flow had to do when this was recorded. After an edit, the recording no longer counts. */
  goal: z.string().optional(),
  /** A print of the start page. */
  start: z.string().optional(),
  steps: z.array(ReplayStep),
  finalPath: z.string(),
  finalHeading: z.string(),
});
export type Recording = z.infer<typeof Recording>;

export const Flow = z.object({
  id: z.string(),
  name: z.string(),
  startUrl: z.string(),
  steps: z.array(z.string()),
  successCondition: z.string(),
  status: z.enum(["unproven", "proven"]),
  replaySteps: z.partialRecord(DeviceName, Recording),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type Flow = z.infer<typeof Flow>;

export const App = z.object({
  id: z.string(),
  name: z.string(),
  origin: z.string(),
  createdAt: z.string(),
});
export type App = z.infer<typeof App>;

export const FlowsFile = z.object({ version: z.literal(1), app: App, flows: z.array(Flow) });
export type FlowsFile = z.infer<typeof FlowsFile>;

/** Where a control sits on the screenshot. All four numbers are shares of the picture, from 0 to 1. */
export const Box = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type Box = z.infer<typeof Box>;

export const Step = z.object({
  position: z.number().int(),
  action: ActionKind,
  target: Target.nullable(),
  value: z.string().nullable(),
  reasoning: z.string(),
  expectation: z.string(),
  pageUrl: z.string(),
  outcome: z.enum(["changed", "no_change", "failed", "refused"]),
  message: z.string(),
  problems: z.array(z.string()),
  /** What appeared and disappeared on the page. */
  changes: z.array(z.string()).optional(),
  print: z.string().optional(),
  screenshotPath: z.string().nullable(),
  /** The control that was used, if it is still on the page after the step. */
  box: Box.nullable().optional(),
  source: z.enum(["ai", "replay"]),
  createdAt: z.string(),
});
export type Step = z.infer<typeof Step>;

export const Diagnosis = z.object({
  title: z.string(),
  explanation: z.string(),
  severity: z.enum(["critical", "high", "medium", "low"]),
  evidence: z.array(z.string()),
  fixPrompt: z.string(),
});
export type Diagnosis = z.infer<typeof Diagnosis>;

/** One flow on one device for one attempt. A retry adds a second session. */
export const Session = z.object({
  id: z.string(),
  flowId: z.string(),
  device: DeviceName,
  attempt: z.number().int(),
  status: z.enum(["pass", "blocked", "error"]),
  /** Who stopped a session that did not pass: the tested app, or our own safety rules. */
  stoppedBy: z.enum(["app", "safety"]).nullable(),
  summary: z.string(),
  diagnosis: Diagnosis.nullable(),
  steps: z.array(Step),
  videoPath: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string(),
});
export type Session = z.infer<typeof Session>;

export const Issue = Diagnosis.extend({
  id: z.string(),
  flowId: z.string(),
  devices: z.array(DeviceName),
  flaky: z.boolean(),
});
export type Issue = z.infer<typeof Issue>;

export const Result = z.object({
  flowId: z.string(),
  device: DeviceName,
  status: z.enum(["pass", "flaky", "blocked", "error"]),
  stoppedBy: z.enum(["app", "safety"]).nullable(),
  summary: z.string(),
});
export type Result = z.infer<typeof Result>;

export const Run = z.object({
  version: z.literal(1),
  id: z.string(),
  origin: z.string(),
  mode: z.enum(["all_flows", "selected_flows"]),
  model: z.string(),
  claudeAccess: z.enum(["api", "plan"]),
  /** "scripted" means prepared decisions for the sample shop, so the results say nothing about Claude. Older runs have no value. */
  ai: z.enum(["claude", "scripted"]).optional(),
  /** A person stopped the run before all checks were done. */
  stopped: z.boolean().optional(),
  /** At API prices. With "plan" access nothing is charged per request. */
  estimatedCostUsd: z.number(),
  actualCostUsd: z.number(),
  createdAt: z.string(),
  finishedAt: z.string(),
  /** The flows as they were tested. Older runs have no steps here. */
  flows: z.array(Flow.pick({ id: true, name: true, startUrl: true, successCondition: true }).extend({ steps: z.array(z.string()).optional() })),
  results: z.array(Result),
  sessions: z.array(Session),
  issues: z.array(Issue),
});
export type Run = z.infer<typeof Run>;
