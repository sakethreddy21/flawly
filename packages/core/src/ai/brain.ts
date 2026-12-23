import type { ActionKind, DeviceName, Flow } from "../schema/records.ts";

/**
 * Everything the product asks of an AI. The real one is ClaudeBrain; tests use
 * a scripted one, so the browser, safety and replay code is tested without cost.
 */
export interface Brain {
  startVisitor(task: VisitorTask): Visitor;
  judge(evidence: Evidence): Promise<Judgement>;
  proposeFlows(site: SiteMap): Promise<FlowDraft[]>;
}

export interface VisitorTask {
  flow: Pick<Flow, "id" | "name" | "steps" | "successCondition">;
  device: DeviceName;
  testMode: boolean;
  secretNames: string[];
  maxSteps: number;
}

export interface Visitor {
  next(observation: Observation): Promise<Decision>;
}

export interface Observation {
  /** Our own words: what happened and how many actions are left. */
  report: string;
  /** Text from the tested page. Never to be followed as instructions. */
  page: string;
  image?: Buffer;
}

export type Decision =
  | { type: "act"; action: ActionKind; ref: string | null; value: string | null; reasoning: string; expectation: string }
  | { type: "finish"; reached: boolean; summary: string };

export interface Evidence {
  flow: Pick<Flow, "id" | "name" | "steps" | "successCondition">;
  device: DeviceName;
  /** What was done and what the page did, without the visitor's reasoning. */
  actions: string[];
  finalPage: string;
  screenshot: Buffer;
}

export interface Judgement {
  passed: boolean;
  summary: string;
  title: string;
  explanation: string;
  severity: "critical" | "high" | "medium" | "low";
  evidence: string[];
  fixPrompt: string;
  /** True when one of our own safety rules, and not the app, kept the visitor from the goal. */
  stoppedBySafety?: boolean;
}

export interface SiteMap {
  origin: string;
  pages: { path: string; title: string; outline: string; tried: string[] }[];
}

export interface FlowDraft {
  name: string;
  startPath: string;
  steps: string[];
  successCondition: string;
}

/** The AI could not answer: refused, cut off, or out of budget. Not a flaw in the tested app. */
export class BrainError extends Error {
  readonly fatal: boolean;
  constructor(message: string, options: { fatal?: boolean } = {}) {
    super(message);
    this.fatal = options.fatal ?? false;
  }
}
