/** Builds the app if needed, starts it on this computer only, and opens it in the browser. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const web = resolve(import.meta.dirname, "..");
const root = resolve(web, "../..");
const { values } = parseArgs({ options: { port: { type: "string" }, "shop-port": { type: "string" }, "no-open": { type: "boolean" }, dev: { type: "boolean" } } });
const next = join(dirname(createRequire(join(web, "package.json")).resolve("next/package.json")), "dist/bin/next");

/** On a Mac, a port can be opened on localhost while another app has it on every address, so it is also called. */
const answers = (port: number, host: string) =>
  new Promise<boolean>((done) => {
    const call = connect(port, host).once("connect", () => done(true)).once("error", () => done(false)).once("close", () => done(false));
    call.once("connect", () => call.destroy());
  });
const canOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer().once("error", () => done(false)).once("listening", () => probe.close(() => done(true)));
    probe.listen(port, "localhost");
  });
const free = async (port: number) => !(await answers(port, "127.0.0.1")) && !(await answers(port, "::1")) && (await canOpen(port));
const isDemo = (port: number) =>
  fetch(`http://localhost:${port}/api/overview`, { signal: AbortSignal.timeout(2_000) })
    .then((response) => response.json())
    .then((body) => !!body?.sample?.appId, () => false);
/** The port that was asked for, or else the first free one from the usual port on. */
async function choosePort(option: "port" | "shop-port", usual: number): Promise<string> {
  const asked = values[option];
  const candidates = asked ? [Number(asked)] : Array.from({ length: 20 }, (_, more) => usual + more);
  for (const port of candidates) if (await free(port)) return String(port);
  console.error(asked ? `Port ${asked} is already in use. Leave out --${option}, and a free port is chosen.` : `No port from ${usual} to ${usual + 19} is free. Choose one: npm run demo -- --${option} <number>`);
  process.exit(1);
}
// Two copies would write to the same data folder, so a running demo is opened instead. With a data folder of its own, a second one is fine.
const usualPorts = Array.from({ length: 20 }, (_, more) => 4100 + more);
const running = process.env.FLAWLY_HOME ? [] : await Promise.all([...new Set([Number(values.port ?? 4100), ...usualPorts])].map(async (port) => ((await isDemo(port)) ? port : null)));
const demo = running.find((port) => port !== null);
if (demo) {
  console.log(`The demo is already running: http://localhost:${demo}`);
  openPage(`http://localhost:${demo}`);
  process.exit(0);
}
const port = await choosePort("port", 4100);
const shopPort = await choosePort("shop-port", 4180);

if (!existsSync(chromium.executablePath())) {
  console.log("Installing the test browser. This happens once.");
  const result = spawnSync(process.execPath, [join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js"), "install", "chromium"], { stdio: "inherit" });
  if (result.status) process.exit(1);
}

const env = { ...process.env, FLAWLY_ROOT: root, FLAWLY_SHOP_PORT: shopPort, NEXT_TELEMETRY_DISABLED: "1" };
if (!values.dev && isOutdated()) {
  console.log("Building the app. This takes about a minute, and only happens after a change.");
  const result = spawnSync(process.execPath, [next, "build", web], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
  if (result.status) process.exit(1);
}

const url = `http://localhost:${port}`;
const server = spawn(process.execPath, [next, values.dev ? "dev" : "start", web, "--port", port, "--hostname", "localhost"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill(signal));

for (let tries = 0; tries < 120; tries++) {
  if (await fetch(`${url}/api/overview`).then((response) => response.ok, () => false)) break;
  await new Promise((done) => setTimeout(done, 500));
}
console.log(`\nThe demo is ready: ${url}\nPress Ctrl+C to stop it.`);
openPage(url);

function openPage(address: string): void {
  if (values["no-open"]) return;
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(command, [address], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

/** True when there is no build, or a source file is newer than it. */
function isOutdated(): boolean {
  const build = join(web, ".next/BUILD_ID");
  if (!existsSync(build)) return true;
  const built = statSync(build).mtimeMs;
  const sources = [join(web, "app"), join(web, "src"), join(web, "public"), join(root, "packages/core/src"), join(root, "package-lock.json"), join(web, "next.config.ts")];
  const newer = (path: string): boolean => {
    const stat = statSync(path);
    return stat.isDirectory() ? readdirSync(path).some((name) => newer(join(path, name))) : stat.mtimeMs > built;
  };
  return sources.some(newer);
}
