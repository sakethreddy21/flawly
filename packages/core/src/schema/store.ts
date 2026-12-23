import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PRODUCT } from "../config/product.ts";
import { FlowsFile, Run, type Flow } from "./records.ts";

/** Reads and writes the local data folder. Postgres can replace this file later. */
export class Store {
  readonly root: string;
  constructor(cwd: string) {
    this.root = join(cwd, PRODUCT.dataDir);
  }

  flowsPath(origin: string): string {
    return join(this.root, "apps", new URL(origin).host.replace(/[^\w.-]/g, "_"), "flows.json");
  }

  readFlows(origin: string): FlowsFile | null {
    const path = this.flowsPath(origin);
    if (!existsSync(path)) return null;
    const parsed = FlowsFile.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) throw new Error(`${path} is not a valid flows file: ${parsed.error.message}`);
    return parsed.data;
  }

  writeFlows(file: FlowsFile): string {
    const path = this.flowsPath(file.app.origin);
    writeJson(path, file);
    return path;
  }

  runDir(runId: string): string {
    return join(this.root, "runs", runId);
  }

  writeRun(run: Run): void {
    writeJson(join(this.runDir(run.id), "run.json"), run);
  }

  readRun(runId: string): Run | null {
    const path = join(this.runDir(runId), "run.json");
    if (!existsSync(path)) return null;
    const parsed = Run.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) throw new Error(`${path} is not a valid run file: ${parsed.error.message}`);
    return parsed.data;
  }

  /** Every site that has been mapped. */
  listApps(): FlowsFile[] {
    const dir = join(this.root, "apps");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name, "flows.json");
      if (!existsSync(path)) return [];
      const parsed = FlowsFile.safeParse(JSON.parse(readFileSync(path, "utf8")));
      if (!parsed.success) throw new Error(`${path} is not a valid flows file: ${parsed.error.message}`);
      return [parsed.data];
    });
  }

  /** Ids of finished runs, oldest first. */
  listRunIds(): string[] {
    const dir = join(this.root, "runs");
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((id) => existsSync(join(dir, id, "run.json"))).sort();
  }

  latestRunId(): string | null {
    return this.listRunIds().at(-1) ?? null;
  }
}

function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(temporary, path);
}

/**
 * Adds newly found flows. Existing flows win, so a person's edits, deletions
 * and saved replays survive a second mapping.
 */
export function mergeFlows(existing: FlowsFile | null, origin: string, found: Flow[]): FlowsFile {
  const flows = [...(existing?.flows ?? [])];
  const names = new Set(flows.map((flow) => slug(flow.name)));
  const ids = new Set(flows.map((flow) => flow.id));
  for (const flow of found) {
    // A renamed flow keeps its id, so it is recognized by that.
    if (names.has(slug(flow.name)) || ids.has(flow.id)) continue;
    ids.add(flow.id);
    names.add(slug(flow.name));
    flows.push(flow);
  }
  const app = existing?.app ?? {
    id: randomUUID(),
    name: new URL(origin).host,
    origin,
    createdAt: new Date().toISOString(),
  };
  return { version: 1, app, flows };
}

export const slug = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "flow";
