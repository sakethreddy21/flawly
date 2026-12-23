import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Studio } from "./studio.ts";

/** One studio for the whole server, also when Next reloads a route. */
const holder = globalThis as { flawlyStudio?: Promise<Studio> };

/**
 * Node loads the studio straight from its TypeScript files. Bundling it would
 * break Playwright and the files that are read from disk.
 */
export function getStudio(): Promise<Studio> {
  holder.flawlyStudio ??= (async () => {
    const root = process.env.FLAWLY_ROOT;
    if (!root) throw new Error("Start the app with: npm run demo");
    const file = pathToFileURL(join(root, "apps/web/src/server/studio.ts")).href;
    const module: typeof import("./studio.ts") = await import(/* turbopackIgnore: true */ file);
    return module.Studio.open({
      home: process.env.FLAWLY_HOME || root,
      shopPort: Number(process.env.FLAWLY_SHOP_PORT || 4180),
      ...(process.env.FLAWLY_PACE && { pace: Number(process.env.FLAWLY_PACE) }),
    });
  })();
  holder.flawlyStudio.catch(() => delete holder.flawlyStudio);
  return holder.flawlyStudio;
}

/** Answers with JSON, and turns errors into a message for the person at the screen. */
export async function answer(request: Request, work: (studio: Studio) => unknown): Promise<Response> {
  try {
    checkCaller(request);
    return Response.json((await work(await getStudio())) ?? {});
  } catch (error) {
    return failure(error);
  }
}

export function failure(error: unknown): Response {
  if (error instanceof Error && (error.name === "ZodError" || error instanceof SyntaxError)) {
    return Response.json({ error: "Something in this request is missing or too long. Check the fields and try again." }, { status: 400 });
  }
  const status = (error as { status?: unknown }).status;
  if (typeof status !== "number") console.error(error);
  return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: typeof status === "number" ? status : 500 });
}

/**
 * The app can open any address in a browser on this computer, so another web
 * page must not be able to use it: only this computer's own name is accepted,
 * and changes must come from the app's own pages.
 */
export function checkCaller(request: Request) {
  const refuse = () => Object.assign(new Error("This request did not come from the app."), { status: 403 });
  const host = request.headers.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) throw refuse();
  if (request.method === "GET") return;
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) throw refuse();
}
