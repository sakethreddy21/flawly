import type { DeviceName, Result, Run, RunEvent, Session } from "@flawly/core";
import { collectIssues, headline } from "@flawly/core/summary";
import type { Api, AppDetail, AppFlow, Bugs, JobEvent, MapEvent, RunSummary, Timed } from "./api.ts";
import { play } from "./live.ts";

/** How a check was recorded: with or without its bug, by the AI or from saved steps. */
export type Variant = `${"bug" | "ok"}-${"ai" | "replay"}`;
export interface CheckRecording {
  result: Result;
  sessions: Session[];
  /** Times count from the start of this check. */
  events: Timed<RunEvent>[];
}
export interface Recording {
  origin: string;
  name: string;
  picture: string;
  costLimit: number;
  mapEvents: (Timed<Exclude<MapEvent, { type: "page" }>> | Timed<Extract<MapEvent, { type: "page" }>>)[];
  flows: AppFlow[];
  checks: Record<string, Partial<Record<Variant, CheckRecording>>>;
}

/** A run is remembered as the list of recorded checks it is made of. */
interface RunPlan {
  id: string;
  createdAt: string;
  names: Record<string, { name: string; successCondition: string }>;
  checks: { flowId: string; device: DeviceName; variant: Variant }[];
}
interface State {
  mapped: boolean;
  flows: Pick<AppFlow, "id" | "name" | "startUrl" | "steps" | "successCondition" | "deletedAt" | "saved">[];
  bugs: Bugs;
  runs: RunPlan[];
}

const APP_ID = "fern-and-kettle";
const LANES = 3;
const KEY = "recorded-demo-1";

/** Which switch in the sample shop breaks which check. */
const bugOf = (flowId: string, device: DeviceName): keyof Bugs | null =>
  flowId === "buy-a-tea" ? "checkout" : flowId === "search-for-a-tea" && device === "mobile" ? "phoneSearch" : null;

/** Answers from the recording. Edits and runs live in this browser tab only. */
export function recordedApi(recording: Recording): Api {
  const fresh = (): State => ({
    mapped: false,
    bugs: { checkout: true, phoneSearch: true },
    runs: [],
    flows: recording.flows.map(({ id, name, startUrl, steps, successCondition }) => ({ id, name, startUrl, steps, successCondition, deletedAt: null, saved: [] })),
  });
  let state = load() ?? fresh();
  const live = new Map<string, { events: Timed<JobEvent>[]; startedAt: number; onDone: (() => void) | null }>();
  let stopLive: (() => void) | null = null;

  function load(): State | null {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    } catch {
      return null;
    }
  }
  const save = () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Without storage the demo still works until the page is reloaded.
    }
  };

  const partOf = ({ flowId, device, variant }: RunPlan["checks"][number]): CheckRecording => {
    const variants = recording.checks[`${flowId}/${device}`];
    const part = variants?.[variant] ?? variants?.["ok-ai"];
    if (!part) throw new Error("This check was not recorded.");
    return part;
  };

  /** Three checks at a time, like a real run. */
  function timeline(plan: RunPlan): Timed<RunEvent>[] {
    const lanes = Array.from({ length: LANES }, () => 600);
    const events = plan.checks.flatMap((check) => {
      const part = partOf(check);
      const lane = lanes.indexOf(Math.min(...lanes));
      const start = lanes[lane]!;
      lanes[lane] = start + (part.events.at(-1)?.at ?? 0) + 150;
      return part.events.map((event) => ({ ...event, at: event.at + start }));
    });
    const first: Timed<RunEvent> = { type: "run", at: 0, runId: plan.id, origin: recording.origin, ai: "scripted", flows: flowsOf(plan), checks: plan.checks.map(({ flowId, device }) => ({ flowId, device })) };
    return [first, ...events.sort((a, b) => a.at - b.at)];
  }

  const flowsOf = (plan: RunPlan): Run["flows"] =>
    Object.entries(plan.names).map(([id, text]) => ({ id, ...text, startUrl: recording.flows.find((flow) => flow.id === id)?.startUrl ?? recording.origin }));

  function toRun(plan: RunPlan): Run {
    const parts = plan.checks.map(partOf);
    const length = timeline(plan).at(-1)!.at;
    return {
      version: 1,
      id: plan.id,
      origin: recording.origin,
      mode: "selected_flows",
      model: "scripted",
      claudeAccess: "plan",
      ai: "scripted",
      estimatedCostUsd: 0,
      actualCostUsd: 0,
      createdAt: plan.createdAt,
      finishedAt: new Date(Date.parse(plan.createdAt) + length).toISOString(),
      flows: flowsOf(plan),
      results: parts.map((part) => part.result),
      sessions: parts.flatMap((part) => part.sessions),
      issues: collectIssues(parts),
    };
  }

  function summary(plan: RunPlan): RunSummary {
    const run = toRun(plan);
    const passed = run.results.filter((result) => result.status === "pass").length;
    return {
      id: run.id,
      createdAt: run.createdAt,
      seconds: Math.round((Date.parse(run.finishedAt) - Date.parse(run.createdAt)) / 1000),
      ai: "scripted",
      headline: headline(run),
      tone: passed === run.results.length ? "pass" : "blocked",
      passed,
      total: run.results.length,
    };
  }

  const newestFirst = () => state.runs.toReversed();
  const app = (): AppDetail => ({
    id: APP_ID,
    name: recording.name,
    origin: recording.origin,
    sample: true,
    mapped: state.mapped,
    flows: state.flows.filter((flow) => !flow.deletedAt).length,
    picture: recording.picture,
    lastRun: state.runs.length ? summary(state.runs.at(-1)!) : null,
    bugs: state.bugs,
    costLimit: recording.costLimit,
    runs: newestFirst().map(summary),
    allFlows: state.flows.map((flow) => {
      const latest: AppFlow["latest"] = {};
      for (const plan of state.runs) {
        for (const check of plan.checks) if (check.flowId === flow.id) latest[check.device] = { ...partOf(check).result, runId: plan.id };
      }
      return { ...recording.flows.find((original) => original.id === flow.id)!, ...flow, latest, status: flow.saved.length ? "proven" : "unproven" };
    }),
  });

  const begin = (id: string, events: Timed<JobEvent>[], onDone: () => void) => {
    live.clear();
    live.set(id, { events, startedAt: performance.now(), onDone });
  };
  const finish = (id: string) => {
    const job = live.get(id);
    job?.onDone?.();
    if (job) job.onDone = null;
    save();
  };

  return {
    recorded: true,
    fileUrl: (_runId, path) => path,
    overview: async () => {
      const [id, job] = [...live].find(([, candidate]) => candidate.onDone) ?? [];
      return {
        apps: [app()],
        sample: { appId: APP_ID, origin: recording.origin, bugs: state.bugs },
        job: id && job ? { id, kind: job.events[0]?.type === "map" ? "map" : "run", name: recording.name } : null,
      };
    },
    app: async (id) => {
      if (id !== APP_ID || !state.mapped) throw new Error("This app has not been explored yet.");
      return app();
    },
    claude: async () => ({ available: false, reason: "This recorded demo only knows the sample shop. Flawly can test your own app when it runs live." }),

    startMap: async () => {
      const jobId = `map-${Date.now()}`;
      const flows = state.flows.filter((flow) => !flow.deletedAt);
      begin(jobId, recording.mapEvents.map((event) => (event.type === "map" ? { ...event, appId: APP_ID } : event.type === "flows" ? { ...event, flows } : event)), () => (state.mapped = true));
      return { jobId };
    },

    startRun: async ({ flowIds, devices, replay }) => {
      const flows = state.flows.filter((flow) => !flow.deletedAt && flowIds.includes(flow.id));
      const plan: RunPlan = {
        id: `run-${Date.now()}`,
        createdAt: new Date().toISOString(),
        names: Object.fromEntries(flows.map(({ id, name, successCondition }) => [id, { name, successCondition }])),
        checks: flows.flatMap((flow) =>
          devices.map((device) => {
            const bug = bugOf(flow.id, device);
            return { flowId: flow.id, device, variant: `${bug && state.bugs[bug] ? "bug" : "ok"}-${replay && flow.saved.includes(device) ? "replay" : "ai"}` as Variant };
          }),
        ),
      };
      begin(plan.id, timeline(plan), () => {
        state.runs.push(plan);
        for (const check of plan.checks) {
          const flow = state.flows.find((candidate) => candidate.id === check.flowId);
          if (flow && partOf(check).result.status === "pass" && !flow.saved.includes(check.device)) flow.saved.push(check.device);
        }
      });
      return { runId: plan.id };
    },

    watch(jobId, on) {
      const job = live.get(jobId);
      if (!job) {
        on.end("Nothing is running under this address any more.");
        return () => {};
      }
      // A second look at a running job starts where the job is now.
      const passed = performance.now() - job.startedAt;
      stopLive = () => {
        stop();
        live.delete(jobId);
        on.end("You stopped it. In a recorded demo, a stopped run leaves no report.");
      };
      const stop = play(
        job.events.map((event) => ({ ...event, at: Math.max(0, event.at - passed) })),
        {
          event: (event) => {
            // The flows are ready to use as soon as they are on screen.
            if (event.type === "flows") finish(jobId);
            on.event(event);
          },
          end: () => {
            stopLive = null;
            finish(jobId);
            on.end(null);
          },
        },
      );
      return stop;
    },
    stop: async () => stopLive?.(),

    run: async (id) => {
      const job = live.get(id);
      if (job?.onDone) return { state: "running", appId: APP_ID, appName: recording.name };
      const index = state.runs.findIndex((plan) => plan.id === id);
      const plan = state.runs[index];
      if (!plan) throw new Error("This run is not in this browser tab any more. Start a new one.");
      const previous = state.runs[index - 1];
      return { state: "done", appId: APP_ID, appName: recording.name, run: toRun(plan), previous: previous ? toRun(previous) : null, canWatch: true };
    },
    events: async (runId) => {
      const plan = state.runs.find((candidate) => candidate.id === runId);
      if (!plan) throw new Error("This run is not in this browser tab any more.");
      return timeline(plan);
    },

    updateFlow: async (_appId, flowId, { deleted, ...text }) => {
      const flow = state.flows.find((candidate) => candidate.id === flowId);
      if (!flow) return;
      Object.assign(flow, text);
      if (deleted !== undefined) flow.deletedAt = deleted ? new Date().toISOString() : null;
      save();
    },
    setBugs: async (bugs) => {
      state.bugs = bugs;
      save();
    },
    resetDemo: async () => {
      state = fresh();
      save();
    },
  };
}
