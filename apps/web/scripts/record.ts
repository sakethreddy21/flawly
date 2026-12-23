/**
 * Records the scripted demo on the real browser, for the version that opens
 * from a link. Every check is recorded with the bugs on and off, by the AI and
 * from saved steps, so the page can put together any run people ask for.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import type { RunEvent } from "@flawly/core";
import type { JobEvent, MapEvent, Timed } from "../src/lib/api.ts";
import { checkKey } from "../src/lib/live.ts";
import type { CheckRecording, Recording, Variant } from "../src/lib/recorded-api.ts";
import { Studio } from "../src/server/studio.ts";

const out = resolve(import.meta.dirname, "../recording");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "media"), { recursive: true });
const home = mkdtempSync(join(tmpdir(), "flawly-record-"));
const studio = await Studio.open({ home, shopPort: Number(process.env.FLAWLY_SHOP_PORT || 4180) });

/** Files with the same content are kept once. */
const kept = new Map<string, string>();
const keep = (path: string): string => {
  const data = readFileSync(path);
  const hash = createHash("sha256").update(data).digest("hex");
  let name = kept.get(hash);
  if (!name) {
    name = `media/${kept.size + 1}${extname(path)}`;
    kept.set(hash, name);
    writeFileSync(join(out, name), data);
  }
  return name;
};
const follow = (id: string) =>
  new Promise<Timed<JobEvent>[]>((done, fail) => {
    const events: Timed<JobEvent>[] = [];
    studio.watch(id, { event: (event) => events.push(event), end: (error) => (error ? fail(new Error(error)) : done(events)) });
  });

const { sample } = studio.overview();
const { jobId } = studio.startMap({ url: sample.origin, ai: "scripted", permission: true });
const mapEvents = ((await follow(jobId)) as Timed<MapEvent>[]).map((event) =>
  event.type === "page" ? { ...event, picture: keep(studio.file("apps", sample.appId, event.picture.replace(/^.*\/files\/|\?.*$/g, ""))) } : event,
);
const app = studio.app(sample.appId);

const checks: Recording["checks"] = {};
const plan: { bugs: boolean; replay: boolean }[] = [
  { bugs: true, replay: false },
  { bugs: false, replay: false },
  { bugs: false, replay: true },
  { bugs: true, replay: true },
];
for (const { bugs, replay } of plan) {
  studio.setBugs({ checkout: bugs, phoneSearch: bugs });
  const { runId } = await studio.startRun({ appId: sample.appId, flowIds: app.allFlows.map((flow) => flow.id), devices: ["desktop", "mobile"], ai: "scripted", replay });
  const events = (await follow(runId)) as Timed<RunEvent>[];
  const view = studio.run(runId);
  if (view.state !== "done") throw new Error("The run did not finish");
  const file = (path: string | null) => path && keep(studio.file("runs", runId, path));
  for (const result of view.run.results) {
    const own = events.filter((event) => event.type !== "run" && checkKey(event.type === "result" ? event.result : event) === checkKey(result));
    const start = own[0]!.at;
    const recording: CheckRecording = {
      result,
      sessions: view.run.sessions
        .filter((session) => checkKey(session) === checkKey(result))
        .map((session) => ({ ...session, videoPath: file(session.videoPath), steps: session.steps.map((step) => ({ ...step, screenshotPath: file(step.screenshotPath) })) })),
      events: own.map((event) => {
        const moved = { ...event, at: event.at - start };
        if (moved.type === "aim") return { ...moved, screenshotPath: file(moved.screenshotPath) };
        if (moved.type === "step") return { ...moved, step: { ...moved.step, screenshotPath: file(moved.step.screenshotPath) } };
        return moved;
      }),
    };
    const variant: Variant = `${bugs ? "bug" : "ok"}-${replay ? "replay" : "ai"}`;
    (checks[checkKey(result)] ??= {})[variant] = recording;
  }
  console.log(`bugs ${bugs ? "on" : "off"}, ${replay ? "saved steps" : "AI"}: ${view.run.results.map((result) => result.status).join(" ")}`);
}
await studio.close();
rmSync(home, { recursive: true, force: true });

const recording: Recording = {
  origin: sample.origin,
  name: app.name,
  picture: mapEvents.find((event) => event.type === "page")!.picture,
  costLimit: app.costLimit,
  mapEvents,
  flows: app.allFlows,
  checks,
};
writeFileSync(join(out, "recording.json"), JSON.stringify(recording));
