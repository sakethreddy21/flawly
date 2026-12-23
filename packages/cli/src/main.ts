import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  Budget,
  checkPlanAccess,
  ClaudeBrain,
  ClaudeCodeBrain,
  crawl,
  DeviceName,
  estimateRunCost,
  exitCode,
  findFlows,
  loadSettings,
  mergeFlows,
  PRODUCT,
  runFlows,
  Secrets,
  Store,
  writeReport,
  type Brain,
  type Settings,
} from "@flawly/core";

/** Hints that work as they are, also when started through npm. */
const cmd = process.env.npm_lifecycle_event === PRODUCT.command ? `npm run ${PRODUCT.command} --` : PRODUCT.command;
const HELP = `${PRODUCT.name}: ${PRODUCT.tagline}

  ${cmd} map <url>                      Find the user flows of a site and save them
  ${cmd} flows <url>                    List the saved flows
  ${cmd} qa --url <url> --all-flows     Run every saved flow on desktop and mobile
  ${cmd} qa --url <url> --flow <id>     Run one flow (repeat --flow for more)
  ${cmd} report                         Open the latest report

Options for qa
  --device desktop|mobile   Use one device only
  --no-replay               Let the AI do every step again
  --headed                  Show the browser

Exit codes: 0 all good, 2 a flow is blocked by the app, 1 something could not be checked or was flaky.
Test only sites you own or have permission to test.`;

/** Lets tests run the commands with a scripted AI. */
export interface Deps {
  cwd: string;
  makeBrain: (settings: Settings, budget: Budget) => Brain | Promise<Brain>;
}

export async function main(argv: string[], deps?: Partial<Deps>): Promise<number> {
  const cwd = deps?.cwd ?? process.cwd();
  const makeBrain = deps?.makeBrain ?? connectClaude;
  try {
    if (existsSync(join(cwd, ".env"))) process.loadEnvFile(join(cwd, ".env"));
    const [command, ...rest] = argv;
    switch (command) {
      case "map":
        return await map(rest, { cwd, makeBrain });
      case "flows":
        return listFlows(rest, cwd);
      case "qa":
        return await qa(rest, { cwd, makeBrain });
      case "report":
        return openReport(cwd);
      case undefined:
      case "help":
      case "--help":
      case "-h":
        console.log(HELP);
        return 0;
      default:
        console.error(`Unknown command "${command}".\n\n${HELP}`);
        return 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return 1;
  }
}

async function map(args: string[], { cwd, makeBrain }: Deps): Promise<number> {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const url = readUrl(positionals[0], `${cmd} map <url>`);
  const settings = loadSettings(cwd);
  const store = new Store(cwd);
  const budget = new Budget(settings.maxCostUsd);
  const brain = await makeBrain(settings, budget);
  const existing = store.readFlows(url.origin);

  console.log(`Exploring ${url.origin}. Forms are read, never submitted.`);
  const site = await crawl(url.href, (path) => console.log(`  ${path}`));
  console.log("Naming the flows...");
  const file = mergeFlows(existing, url.origin, await findFlows(brain, site));
  const path = store.writeFlows(file);
  const added = file.flows.length - (existing?.flows.length ?? 0);
  console.log(`\n${added} new flow${added === 1 ? "" : "s"}. ${costLine(settings, budget.spent)}.\n`);
  printFlows(file.flows);
  console.log(`\nSaved in ${path}. Edit it freely. To delete a flow, set "deletedAt" to a date; to restore it, set it back to null.`);
  console.log(`Next: ${cmd} qa --url ${url.origin} --all-flows`);
  return 0;
}

async function connectClaude(settings: Settings, budget: Budget): Promise<Brain> {
  if (settings.claudeAccess === "api") return new ClaudeBrain(settings, budget);
  const command = process.env.CLAUDE_COMMAND || "claude";
  console.log(`Using your Claude ${await checkPlanAccess(command)} plan through Claude Code.`);
  return new ClaudeCodeBrain(settings, budget, command);
}

const costLine = (settings: Settings, spent: number) =>
  settings.claudeAccess === "plan" ? `Claude plan use: worth about $${spent.toFixed(2)} at API prices` : `AI cost: $${spent.toFixed(2)}`;

function listFlows(args: string[], cwd: string): number {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const url = readUrl(positionals[0], `${cmd} flows <url>`);
  const file = new Store(cwd).readFlows(url.origin);
  if (!file) throw new Error(`No flows are saved for ${url.origin}. Run: ${cmd} map ${url.origin}`);
  printFlows(file.flows);
  return 0;
}

async function qa(args: string[], { cwd, makeBrain }: Deps): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      "all-flows": { type: "boolean" },
      flow: { type: "string", multiple: true },
      device: { type: "string" },
      "no-replay": { type: "boolean" },
      headed: { type: "boolean" },
    },
  });
  const url = readUrl(values.url, `${cmd} qa --url <url> --all-flows`);
  if (!values["all-flows"] === !values.flow) throw new Error("Choose either --all-flows or --flow <id>.");
  const device = DeviceName.optional().safeParse(values.device);
  if (!device.success) throw new Error(`There is no device "${values.device}". Choose ${DeviceName.options.join(" or ")}.`);
  const devices = device.data ? [device.data] : DeviceName.options;

  const settings = loadSettings(cwd);
  const store = new Store(cwd);
  const file = store.readFlows(url.origin);
  if (!file) throw new Error(`No flows are saved for ${url.origin}. Run: ${cmd} map ${url.origin}`);
  const active = file.flows.filter((flow) => !flow.deletedAt);
  for (const id of values.flow ?? []) {
    if (!active.some((flow) => flow.id === id)) throw new Error(`There is no flow "${id}". Run: ${cmd} flows ${url.origin}`);
  }
  const flows = values.flow ? active.filter((flow) => values.flow!.includes(flow.id)) : active;
  if (!flows.length) throw new Error("There are no flows to run.");

  const replay = !values["no-replay"];
  const estimate = estimateRunCost(settings.model, flows, devices, replay);
  const most = estimateRunCost(settings.model, flows, devices, false);
  const range = estimate < most ? `$${estimate.toFixed(2)} if the site is unchanged, up to about $${most.toFixed(2)} if every flow needs the AI` : `about $${most.toFixed(2)}`;
  const budget = new Budget(settings.maxCostUsd);
  console.log(`${flows.length} flows on ${devices.join(" and ")}, with ${settings.model}.`);
  console.log(
    settings.claudeAccess === "plan"
      ? `This uses your Claude plan. Worth at API prices: ${range}. Failures use more. It stops at $${budget.limit.toFixed(2)} worth.\n`
      : `Estimated AI cost: ${range}. Failures cost extra. The run stops at $${budget.limit.toFixed(2)}.\n`,
  );
  const brain = await makeBrain(settings, budget);

  const run = await runFlows({
    file,
    flows,
    mode: values["all-flows"] ? "all_flows" : "selected_flows",
    devices,
    replay,
    headed: values.headed ?? false,
    estimatedCostUsd: estimate,
    brain,
    budget,
    settings,
    secrets: new Secrets(settings.secrets),
    store,
    onResult: (flow, result) =>
      console.log(`${result.status.toUpperCase().padEnd(8)}${flow.name} (${result.device})${result.status === "pass" ? "" : `\n        ${result.summary}`}`),
  });
  const report = writeReport(run, store.runDir(run.id));

  for (const issue of run.issues) console.log(`\n${issue.severity.toUpperCase()}: ${issue.title}\n${issue.explanation}`);
  console.log(`\n${costLine(settings, run.actualCostUsd)}\nReport: ${report}`);
  return exitCode(run);
}

function openReport(cwd: string): number {
  const store = new Store(cwd);
  const id = store.latestRunId();
  if (!id) throw new Error(`There is no run yet. Start one with: ${cmd} qa --url <url> --all-flows`);
  const path = join(store.runDir(id), "report.html");
  console.log(path);
  const [opener, ...args] =
    process.platform === "darwin" ? ["open", path] : process.platform === "win32" ? ["explorer", path] : ["xdg-open", path];
  spawn(opener!, args, { stdio: "ignore", detached: true })
    .on("error", () => console.log("Open this file in your browser."))
    .unref();
  return 0;
}

function printFlows(flows: { id: string; name: string; status: string; deletedAt: string | null; successCondition: string }[]) {
  for (const flow of flows) {
    console.log(`${flow.id}  [${flow.deletedAt ? "deleted" : flow.status}]\n  ${flow.name}\n  Works when: ${flow.successCondition}`);
  }
}

function readUrl(text: string | undefined, usage: string): URL {
  const url = text && URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`Please give a full address such as https://example.com.\nUsage: ${usage}`);
  return url;
}
