import type { Issue, Result, Run, Session } from "../schema/records.ts";

/** Pure code without Node imports, so that web pages can use it too. */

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

/** One sentence that says how the app is doing. */
export function headline(run: Pick<Run, "flows" | "results" | "stopped">): string {
  if (run.stopped) return "This run was stopped";
  const flowsWith = (test: (result: Result) => boolean) => new Set(run.results.filter(test).map((r) => r.flowId)).size;
  const total = run.flows.length;
  const broken = flowsWith((r) => r.status === "blocked" && r.stoppedBy === "app");
  if (broken) return total === 1 ? "This flow is broken" : `${broken} of ${total} flows ${broken === 1 ? "is" : "are"} broken`;
  const unchecked = flowsWith((r) => r.status === "error" || r.status === "blocked");
  if (unchecked) return `${unchecked} of ${total} flows could not be checked`;
  const flaky = flowsWith((r) => r.status === "flaky");
  if (flaky) return `${flaky} of ${total} flows ${flaky === 1 ? "is" : "are"} flaky`;
  return total === 1 ? "This flow works" : `All ${total} tested flows work`;
}

export const STATUS_LABEL: Record<Result["status"], string> = { pass: "Works", flaky: "Flaky", blocked: "Broken", error: "Not checked" };

/** Our own safety rules can stop a check too. That says nothing about the app, so it is not shown as broken. */
export const tone = (result: Pick<Result, "status" | "stoppedBy">): Result["status"] => (result.stoppedBy === "safety" ? "error" : result.status);
export const label = (result: Pick<Result, "status" | "stoppedBy">) => (result.stoppedBy === "safety" ? "Stopped by safety rules" : STATUS_LABEL[result.status]);
