import { mainHeading, pathShape, textShape } from "../browser/snapshot.ts";
import type { Recording, Step } from "../schema/records.ts";

/**
 * The fixed rules that come before the AI judge. A replay passes without AI
 * only when every step behaved as recorded, nothing failed on the way, and it
 * ended on the same kind of page. Anything else goes to the judge.
 */
export function replayClearlyPassed(recording: Recording, steps: Step[], finalUrl: string, finalOutline: string): boolean {
  return (
    steps.every((step) => step.source === "replay" && step.problems.length === 0) &&
    pathShape(finalUrl) === recording.finalPath &&
    textShape(mainHeading(finalOutline)) === recording.finalHeading
  );
}
