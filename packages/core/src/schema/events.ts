import type { ActionKind, Box, DeviceName, Result, Run, Step, Target } from "./records.ts";

/** Which check an event belongs to: one flow on one device. */
export interface CheckRef {
  flowId: string;
  device: DeviceName;
}

/** What happens during a run, in order, so that a screen can show it live. Paths are relative to the run folder. */
export type RunEvent =
  | { type: "run"; runId: string; origin: string; ai: NonNullable<Run["ai"]>; flows: Run["flows"]; checks: CheckRef[] }
  | ({ type: "attempt"; attempt: number } & CheckRef)
  /** The visitor has decided and is about to act. */
  | ({
      type: "aim";
      action: ActionKind;
      target: Target | null;
      value: string | null;
      reasoning: string;
      source: Step["source"];
      screenshotPath: string | null;
      box: Box | null;
    } & CheckRef)
  | ({ type: "step"; step: Step } & CheckRef)
  /** The visitor has stopped and the result is being judged. */
  | ({ type: "judge" } & CheckRef)
  /** The first attempt failed. A second one follows once every other check had its first. */
  | ({ type: "retry" } & CheckRef)
  | { type: "result"; result: Result };
