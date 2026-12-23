import type { ActionKind, Box, CheckRef, DeviceName, Result, Run, RunEvent, Step, Target } from "@flawly/core";
import type { Ai, JobEvent, MapEvent, Timed } from "./api.ts";

export interface LiveStep {
  action: ActionKind;
  target: Target | null;
  value: string | null;
  reasoning: string;
  source: Step["source"];
  /** Empty while the action is still going on. */
  done: Pick<Step, "outcome" | "message" | "problems"> | null;
}

export interface LiveCheck extends CheckRef {
  phase: "waiting" | "running" | "judging" | "failed_once" | "done";
  attempt: number;
  /** The failed first attempt is still on screen, until the second one has something to show. */
  held: boolean;
  steps: LiveStep[];
  /** The newest picture, and where the visitor points on it. */
  picture: string | null;
  box: Box | null;
  pageUrl: string;
  result: Result | null;
}

export interface LiveRun {
  runId: string;
  origin: string;
  ai: Ai;
  flows: Run["flows"];
  checks: LiveCheck[];
}

/** Adds one event to what the screen shows. Returns the same object when nothing changed. */
export function applyRunEvent(state: LiveRun | null, event: RunEvent): LiveRun | null {
  if (event.type === "run") {
    const checks = event.checks.map((check): LiveCheck => ({ ...check, phase: "waiting", attempt: 1, held: false, steps: [], picture: null, box: null, pageUrl: "", result: null }));
    return { runId: event.runId, origin: event.origin, ai: event.ai, flows: event.flows, checks };
  }
  if (!state) return state;
  const { flowId, device } = event.type === "result" ? event.result : event;
  return { ...state, checks: state.checks.map((check) => (check.flowId === flowId && check.device === device ? applyToCheck(check, event) : check)) };
}

function applyToCheck(before: LiveCheck, event: Exclude<RunEvent, { type: "run" }>): LiveCheck {
  const check = before.held && (event.type === "aim" || event.type === "step") ? { ...before, held: false, steps: [], box: null } : before;
  switch (event.type) {
    case "attempt":
      return { ...check, phase: "running", attempt: event.attempt, held: event.attempt > 1 };
    case "aim": {
      const { action, target, value, reasoning, source } = event;
      return { ...check, picture: event.screenshotPath ?? check.picture, box: event.box, steps: [...check.steps, { action, target, value, reasoning, source, done: null }] };
    }
    case "step": {
      const { step } = event;
      const { action, target, value, reasoning, source, outcome, message, problems } = step;
      const open = check.steps.at(-1)?.done === null ? check.steps.slice(0, -1) : check.steps;
      const trouble = outcome === "failed" || outcome === "refused" || problems.length > 0;
      return {
        ...check,
        picture: step.screenshotPath ?? check.picture,
        box: trouble ? (step.box ?? null) : null,
        pageUrl: step.pageUrl,
        steps: [...open, { action, target, value, reasoning, source, done: { outcome, message, problems } }],
      };
    }
    case "judge":
      return { ...check, phase: "judging" };
    case "retry":
      return { ...check, phase: "failed_once" };
    case "result":
      return { ...check, phase: "done", result: event.result };
  }
}

export const checkKey = ({ flowId, device }: CheckRef) => `${flowId}/${device}`;

export interface LiveMap {
  appId: string;
  name: string;
  origin: string;
  ai: Ai;
  pages: { path: string; title: string; picture: string }[];
  /** The page on screen now. */
  at: number;
  naming: boolean;
  flows: Extract<MapEvent, { type: "flows" }>["flows"] | null;
}

export function applyMapEvent(state: LiveMap | null, event: MapEvent): LiveMap | null {
  if (event.type === "map") {
    const { appId, name, origin, ai } = event;
    return { appId, name, origin, ai, pages: [], at: 0, naming: false, flows: null };
  }
  if (!state) return state;
  if (event.type === "naming") return { ...state, naming: true };
  if (event.type === "flows") return { ...state, naming: false, flows: event.flows };
  const { path, title, picture } = event;
  const known = state.pages.findIndex((page) => page.path === path);
  if (known < 0) return { ...state, pages: [...state.pages, { path, title, picture }], at: state.pages.length };
  return { ...state, pages: state.pages.with(known, { path, title, picture }), at: known };
}

/** Plays saved events at the speed they happened. Returns a function that stops. */
export function play(events: Timed<JobEvent>[], on: { event: (event: Timed<JobEvent>) => void; end: () => void }): () => void {
  const start = performance.now();
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    const now = performance.now() - start;
    for (let event = events[next]; event && event.at <= now; event = events[next]) {
      on.event(event);
      next++;
    }
    const upcoming = events[next];
    if (upcoming) timer = setTimeout(tick, Math.max(0, upcoming.at - now));
    else timer = setTimeout(on.end, 300);
  };
  tick();
  return () => clearTimeout(timer);
}

/** The check worth looking at. A second attempt repeats what people have just seen, so a first one goes before it. */
export function bestCheck(checks: LiveCheck[], current: string | null): string | null {
  const now = checks.find((check) => checkKey(check) === current);
  const running = checks.filter((check) => check.phase === "running" || check.phase === "judging");
  const first = running.filter((check) => check.attempt === 1);
  if (now && (first.includes(now) || (running.includes(now) && !first.length))) return current;
  // The longest running check has the most to show.
  const next = (first.length ? first : running).toSorted((a, b) => b.steps.length - a.steps.length)[0];
  return next ? checkKey(next) : (current ?? (checks[0] ? checkKey(checks[0]) : null));
}

export const DEVICE: Record<DeviceName, string> = { desktop: "Desktop", mobile: "Phone" };
