import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { PRODUCT } from "./product.ts";

const Settings = z.strictObject({
  /** "api" pays per request. "plan" uses your own Claude plan through Claude Code, for local use only. */
  claudeAccess: z.enum(["api", "plan"]).default("api"),
  model: z.string().default("claude-opus-5-6"),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  /** Most actions one AI user may take in one attempt. */
  maxSteps: z.number().int().min(1).max(24).default(24),
  /** A run stops asking Claude once it has spent this much. */
  maxCostUsd: z.number().positive().default(5),
  parallel: z.number().int().min(1).max(8).default(3),
  /** Origins where orders, payments and deletions are allowed. */
  testModeOrigins: z.array(z.url().transform((url) => new URL(url).origin)).default([]),
  /** Placeholder name -> environment variable that holds the real value. */
  secrets: z.record(z.string().regex(/^\w+$/), z.string()).default({}),
});
export type Settings = z.infer<typeof Settings>;

export function parseSettings(input: unknown): Settings {
  const result = Settings.safeParse(input);
  if (!result.success) throw new Error(`${PRODUCT.configFile} is not valid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export function loadSettings(cwd: string): Settings {
  const path = join(cwd, PRODUCT.configFile);
  if (!existsSync(path)) return parseSettings({});
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${PRODUCT.configFile} is not valid JSON: ${(error as Error).message}`);
  }
  return parseSettings(input);
}
