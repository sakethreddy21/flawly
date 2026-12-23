/**
 * Builds the version of the demo that opens from a link: one folder of plain files, no server.
 * `--claude-runs <folder>` adds a report by the real Claude: the newest run in that data folder.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Run } from "@flawly/core";
import { build } from "esbuild";
import type { Recording } from "../src/lib/recorded-api.ts";

const { values } = parseArgs({ options: { "claude-runs": { type: "string" } } });

const web = resolve(import.meta.dirname, "..");
const out = join(web, "share-dist");
if (!existsSync(join(web, "recording/recording.json"))) {
  console.error("There is no recording yet. Make one with: npm run demo:record");
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
await build({
  entryPoints: { app: join(web, "share/main.tsx") },
  outdir: out,
  bundle: true,
  format: "iife",
  jsx: "automatic",
  target: "es2022",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff2": "dataurl" },
});
cpSync(join(web, "share/index.html"), join(out, "index.html"));
cpSync(join(web, "recording"), out, { recursive: true });
if (values["claude-runs"]) addExample(resolve(values["claude-runs"], "runs"));
const files = (readdirSync(out, { recursive: true }) as string[]).filter((name) => statSync(join(out, name)).isFile());
console.log(`${files.length} files, ${(files.reduce((sum, name) => sum + statSync(join(out, name)).size, 0) / 1e6).toFixed(1)} MB in ${out}`);

/** The newest run with its pictures and films, and the run before it only to say what changed. */
function addExample(runs: string) {
  const [latest, before] = readdirSync(runs).sort().reverse();
  if (!latest) throw new Error(`There are no runs in ${runs}`);
  const read = (id: string) => Run.parse(JSON.parse(readFileSync(join(runs, id, "run.json"), "utf8")));
  const run = read(latest);
  for (const each of [run, ...(before ? [read(before)] : [])]) if (each.ai === "scripted") throw new Error(`${each.id} was decided by the scripted AI, not by Claude`);
  mkdirSync(join(out, "claude"));
  let count = 0;
  const keep = (path: string | null) => {
    if (!path) return null;
    const name = `claude/${++count}${extname(path)}`;
    copyFileSync(join(runs, latest, path), join(out, name));
    return name;
  };
  const sessions = run.sessions.map((session) => ({ ...session, videoPath: keep(session.videoPath), steps: session.steps.map((step) => ({ ...step, screenshotPath: keep(step.screenshotPath) })) }));
  const picture = sessions.flatMap((session) => session.steps).find((step) => step.problems.length && step.screenshotPath)?.screenshotPath;
  if (!picture) throw new Error("The newest run has no problem to show");
  const path = join(out, "recording.json");
  const recording = JSON.parse(readFileSync(path, "utf8")) as Recording;
  recording.example = { run: { ...run, sessions }, previous: before ? { ...read(before), sessions: [] } : null, picture };
  writeFileSync(path, JSON.stringify(recording));
}
