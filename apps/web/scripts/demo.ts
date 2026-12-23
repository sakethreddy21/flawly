/** Builds the app if needed, starts it on this computer only, and opens it in the browser. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const web = resolve(import.meta.dirname, "..");
const root = resolve(web, "../..");
const { values } = parseArgs({ options: { port: { type: "string", default: "4190" }, "shop-port": { type: "string", default: "4180" }, "no-open": { type: "boolean" }, dev: { type: "boolean" } } });
const next = join(dirname(createRequire(join(web, "package.json")).resolve("next/package.json")), "dist/bin/next");

const free = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer().once("error", () => done(false)).once("listening", () => probe.close(() => done(true)));
    probe.listen(port, "localhost");
  });
for (const [port, option] of [[values.port, "--port"], [values["shop-port"], "--shop-port"]] as const) {
  if (!(await free(Number(port)))) {
    console.error(`Port ${port} is already in use. If the demo is already running, open http://localhost:${values.port}. Otherwise choose another port: npm run demo -- ${option} ${Number(port) + 1}`);
    process.exit(1);
  }
}

if (!existsSync(chromium.executablePath())) {
  console.log("Installing the test browser. This happens once.");
  const result = spawnSync(process.execPath, [join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js"), "install", "chromium"], { stdio: "inherit" });
  if (result.status) process.exit(1);
}

const env = { ...process.env, FLAWLY_ROOT: root, FLAWLY_SHOP_PORT: values["shop-port"], NEXT_TELEMETRY_DISABLED: "1" };
if (!values.dev && isOutdated()) {
  console.log("Building the app. This takes about a minute, and only happens after a change.");
  const result = spawnSync(process.execPath, [next, "build", web], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
  if (result.status) process.exit(1);
}

const url = `http://localhost:${values.port}`;
const server = spawn(process.execPath, [next, values.dev ? "dev" : "start", web, "--port", values.port, "--hostname", "localhost"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill(signal));

for (let tries = 0; tries < 120; tries++) {
  if (await fetch(`${url}/api/overview`).then((response) => response.ok, () => false)) break;
  await new Promise((done) => setTimeout(done, 500));
}
console.log(`\nThe demo is ready: ${url}\nPress Ctrl+C to stop it.`);
if (!values["no-open"]) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["explorer", url] : ["xdg-open", url];
  spawn(command!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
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
