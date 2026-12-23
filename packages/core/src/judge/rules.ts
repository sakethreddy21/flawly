import { mainHeading, pathShape, textShape } from "../browser/snapshot.ts";
import type { DeviceName, Flow, Recording, Step } from "../schema/records.ts";

/** What a flow must do. Its name does not matter. */
export const goalOf = (flow: Pick<Flow, "startUrl" | "steps" | "successCondition">) =>
  JSON.stringify([flow.startUrl, flow.steps, flow.successCondition]);

/** The saved steps, unless the flow was edited after they were recorded. */
export function savedSteps(flow: Pick<Flow, "startUrl" | "steps" | "successCondition" | "replaySteps">, device: DeviceName): Recording | undefined {
  const saved = flow.replaySteps[device];
  return saved?.goal === goalOf(flow) ? saved : undefined;
}

/**
 * The fixed rules that come before the AI judge. A replay passes without AI
 * only when nothing failed and every page showed the same as when the judge
 * passed it, apart from order numbers and dates. Anything else goes to the judge.
 */
export function replayClearlyPassed(recording: Recording, steps: Step[], finalUrl: string, finalOutline: string): boolean {
  const replayed = steps.slice(1);
  return (
    steps.every((step) => step.source === "replay" && step.problems.length === 0) &&
    !!steps[0]?.print &&
    steps[0].print === recording.start &&
    replayed.length === recording.steps.length &&
    replayed.every((step, i) => !!step.print && step.print === recording.steps[i]!.print) &&
    pathShape(finalUrl) === recording.finalPath &&
    textShape(mainHeading(finalOutline)) === recording.finalHeading
  );
}
