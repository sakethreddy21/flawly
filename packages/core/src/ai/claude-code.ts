import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { PRODUCT } from "../config/product.ts";
import type { Settings } from "../config/settings.ts";
import { ActionKind } from "../schema/records.ts";
import { BrainError, type Brain, type Decision, type Evidence, type FlowDraft, type Judgement, type SiteMap, type Visitor, type VisitorTask } from "./brain.ts";
import type { Budget } from "./cost.ts";
import { FlowDrafts, jsonSchemaOf, JUDGE_PROMPT, judgeInput, JudgementSchema, MAP_PROMPT, mapInput, pageContent, VISITOR_PROMPT, visitorIntro } from "./prompts.ts";

/**
 * Reaches Claude through the Claude Code command on this computer, so a
 * developer can use their own Claude plan instead of paying per request.
 * For local use by the plan's owner only: Anthropic does not allow products to
 * offer claude.ai logins to their customers, so a hosted version must use "api".
 */

const VISITOR_ANSWER = `

You have no tools in this session. Answer with the requested JSON instead:
- To use the browser, set type to "act" and fill in reasoning, action, ref, value and expectation. click: ref. fill: ref and value, replaces the text. select: ref and value, the visible option. press: ref and value, a key such as Enter. scroll: value up or down. goto: value, a path on this site. back, wait and look need nothing else.
- To finish, set type to "finish" and fill in reached and summary.
- Set every other field to null.`;

const Answer = z.object({
  type: z.enum(["act", "finish"]),
  reasoning: z.string().nullable(),
  action: ActionKind.nullable(),
  ref: z.string().nullable(),
  value: z.string().nullable(),
  expectation: z.string().nullable(),
  reached: z.boolean().nullable(),
  summary: z.string().nullable(),
});

const TIMEOUT = 5 * 60_000;
const STOP_AT_USE = 0.97;

/** Claude Code without any login that could bill per request. */
function planEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^ANTHROPIC_|^CLAUDE_CODE_(USE_|ENTRYPOINT|SESSION|REMOTE)|^CLAUDECODE$/.test(name)) delete env[name];
  }
  return env;
}

const Status = z.object({ loggedIn: z.boolean(), authMethod: z.string().optional(), subscriptionType: z.string().nullish() });

/** Makes sure Claude Code is signed in with a plan, not a pay-per-use account. Returns the plan's name. */
export async function checkPlanAccess(command = "claude"): Promise<string> {
  const { output } = await run(command, ["auth", "status", "--json"]);
  const status = Status.safeParse(parseJson(output));
  if (!status.success) throw new BrainError("Could not read the Claude Code sign-in. Update Claude Code with: claude update", { fatal: true });
  const { loggedIn, authMethod, subscriptionType } = status.data;
  if (!loggedIn || authMethod !== "claude.ai" || !subscriptionType) {
    throw new BrainError(
      `Claude Code is not signed in with a Claude plan (sign-in: ${loggedIn ? (authMethod ?? "unknown") : "none"}). Run claude, type /login and choose your Claude subscription.`,
      { fatal: true },
    );
  }
  return subscriptionType;
}

export class ClaudeCodeBrain implements Brain {
  readonly #settings: Settings;
  readonly #budget: Budget;
  readonly #command: string;
  /** Once set, nothing more is asked, so checks that run side by side stop too. */
  #limit: string | null = null;
  /** An empty folder, so no project files or instructions reach the test. */
  readonly #cwd = mkdtempSync(join(tmpdir(), `${PRODUCT.command}-claude-`));

  constructor(settings: Settings, budget: Budget, command = "claude") {
    this.#settings = settings;
    this.#budget = budget;
    this.#command = command;
  }

  async #ask<T>(schema: z.ZodType<T>, system: string, text: string, image?: Buffer): Promise<T> {
    this.#budget.check();
    if (this.#limit) throw new BrainError(this.#limit, { fatal: true });
    const content = [
      { type: "text", text },
      ...(image ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.toString("base64") } }] : []),
    ];
    const args = [
      "--print",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--verbose",
      "--safe-mode",
      "--no-session-persistence",
      "--tools", "",
      "--model", this.#settings.model,
      "--effort", this.#settings.effort,
      "--system-prompt", system,
      "--json-schema", JSON.stringify(jsonSchemaOf(schema)),
    ];
    let result: Result | null = null;
    const { output, errors } = await run(this.#command, args, {
      cwd: this.#cwd,
      input: `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`,
      onLine: (line, stop) => {
        const event = parseJson(line) as { type?: string; rate_limit_info?: LimitInfo } | null;
        if (event?.type === "result") result = Result.safeParse(event).data ?? null;
        if (event?.type === "rate_limit_event") {
          this.#limit ??= planLimit(event.rate_limit_info ?? {});
          if (this.#limit) stop();
        }
      },
    });
    // TypeScript cannot see that the callback above sets these.
    const answer = result as Result | null;
    if (answer) this.#budget.addUsd(answer.total_cost_usd);
    if (this.#limit) throw new BrainError(this.#limit, { fatal: true });
    if (!answer) throw new BrainError(`Claude Code gave no answer: ${(errors || output).trim().slice(-300)}`, { fatal: true });
    if (answer.is_error) throw new BrainError(`Claude Code stopped: ${answer.result ?? answer.subtype}`, { fatal: true });
    const parsed = schema.safeParse(answer.structured_output);
    if (!parsed.success) throw new BrainError("Claude's answer did not have the expected form");
    return parsed.data;
  }

  /** Every step is a new question that carries the history as text, so checks can run side by side. */
  startVisitor(task: VisitorTask): Visitor {
    const history: string[] = [];
    let last = "";
    return {
      next: async ({ report, page, image }) => {
        history.push(last ? `${last}\n   ${report}` : report);
        const text = `${visitorIntro(task)}

What you did so far, and what happened (page messages quoted here are also page content):
${pageContent(history.join("\n"))}

The page now:
${pageContent(page)}`;
        for (let attempt = 1; attempt <= 3; attempt++) {
          const decision = toDecision(await this.#ask(Answer, VISITOR_PROMPT + VISITOR_ANSWER, text, image));
          if (!decision) continue;
          if (decision.type === "act") {
            last = `- ${decision.action}${decision.ref ? ` ${decision.ref}` : ""}${decision.value ? ` "${decision.value}"` : ""}. Why: ${decision.reasoning} Expected: ${decision.expectation}`;
          }
          return decision;
        }
        throw new BrainError("Claude did not choose an action");
      },
    };
  }

  judge(evidence: Evidence): Promise<Judgement> {
    return this.#ask(JudgementSchema, JUDGE_PROMPT, judgeInput(evidence), evidence.screenshot);
  }

  async proposeFlows(site: SiteMap): Promise<FlowDraft[]> {
    return (await this.#ask(FlowDrafts, MAP_PROMPT, mapInput(site))).flows;
  }
}

/** What each action needs. Claude sometimes fills in the other fields too. */
const FIELDS: Record<ActionKind, { ref: boolean; value: boolean }> = {
  goto: { ref: false, value: true },
  click: { ref: true, value: false },
  fill: { ref: true, value: true },
  select: { ref: true, value: true },
  press: { ref: true, value: true },
  scroll: { ref: false, value: true },
  back: { ref: false, value: false },
  wait: { ref: false, value: false },
  look: { ref: false, value: false },
};

/** Claude sometimes writes an empty field as the text "{null}". */
const filled = (text: string | null) => (text === null || /^\{+\s*null\s*\}+$/i.test(text.trim()) ? null : text);

function toDecision(answer: z.infer<typeof Answer>): Decision | null {
  if (answer.type === "finish") {
    return answer.reached === null ? null : { type: "finish", reached: answer.reached, summary: answer.summary ?? "" };
  }
  if (!answer.action) return null;
  const { ref: usesRef, value: usesValue } = FIELDS[answer.action];
  const ref = usesRef ? filled(answer.ref) : null;
  const value = usesValue ? (filled(answer.value) ?? (answer.action === "scroll" ? "down" : null)) : null;
  if ((usesRef && !ref) || (usesValue && value === null)) return null;
  return {
    type: "act",
    action: answer.action,
    ref,
    value,
    reasoning: answer.reasoning ?? "",
    expectation: answer.expectation ?? "",
  };
}

const Result = z.object({
  subtype: z.string(),
  is_error: z.boolean(),
  result: z.string().optional(),
  total_cost_usd: z.number().default(0),
  structured_output: z.unknown().optional(),
});
type Result = z.infer<typeof Result>;

interface LimitInfo {
  status?: string;
  utilization?: number;
  isUsingOverage?: boolean;
  overageInUse?: boolean;
  unifiedWindows?: Record<string, { utilization?: number } | null>;
}

/** Why the plan may not be used further, or null. Paid extra usage is never used on purpose. */
export function planLimit(info: LimitInfo): string | null {
  if (info.isUsingOverage || info.overageInUse) return "Stopped: your plan's included use is gone, and more would be charged as extra usage.";
  if (info.status === "rejected") return "Stopped: your Claude plan has reached its usage limit. Try again after it resets.";
  // The five-hour and weekly limits are reported side by side.
  const used = [info.utilization, ...Object.values(info.unifiedWindows ?? {}).map((window) => window?.utilization)];
  if (used.some((share) => (share ?? 0) >= STOP_AT_USE)) return "Stopped: your Claude plan is almost at its usage limit. Try again after it resets.";
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function run(
  command: string,
  args: string[],
  options: { cwd?: string; input?: string; onLine?: (line: string, stop: () => void) => void } = {},
): Promise<{ output: string; errors: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: planEnv(), stdio: "pipe" });
    const timer = setTimeout(() => {
      child.kill();
      reject(new BrainError("Claude Code took longer than five minutes to answer"));
    }, TIMEOUT);
    let output = "";
    let errors = "";
    child.stderr.on("data", (chunk) => (errors += chunk));
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      output += `${line}\n`;
      options.onLine?.(line, () => child.kill());
    });
    const closed = new Promise<void>((done) => lines.on("close", done));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new BrainError(error.code === "ENOENT" ? "Claude Code is not installed, or the claude command is not on your PATH. If it is somewhere else, set CLAUDE_COMMAND to its full path" : error.message, { fatal: true }));
    });
    child.on("close", async () => {
      clearTimeout(timer);
      await closed;
      resolve({ output, errors });
    });
    // Claude Code may exit before it reads everything. The missing answer is reported above.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}
