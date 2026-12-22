import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Settings } from "../config/settings.ts";
import { ActionKind } from "../schema/records.ts";
import {
  BrainError,
  type Brain,
  type Decision,
  type Evidence,
  type FlowDraft,
  type Judgement,
  type Observation,
  type SiteMap,
  type Visitor,
  type VisitorTask,
} from "./brain.ts";
import type { Budget } from "./cost.ts";
import {
  FlowDrafts,
  jsonSchemaOf,
  JUDGE_PROMPT,
  judgeInput,
  JudgementSchema,
  MAP_PROMPT,
  mapInput,
  pageContent,
  VISITOR_PROMPT,
  visitorIntro,
} from "./prompts.ts";

type Message = Anthropic.Beta.Messages.BetaMessage;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type Request = Omit<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, "model" | "max_tokens" | "betas" | "fallbacks">;

const FinishInput = z.object({ reached: z.boolean(), summary: z.string() });
const BrowserInput = z.object({
  reasoning: z.string(),
  action: ActionKind,
  ref: z.string().nullable(),
  value: z.string().nullable(),
  expectation: z.string(),
});

const TOOLS: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: "browser",
    description:
      "Take one action in the browser. click: ref. fill: ref and value, replaces the text. select: ref and value, the visible option. press: ref and value, a key such as Enter. scroll: value up or down. goto: value, a path on this site. back, wait and look need nothing else.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        reasoning: { type: "string", description: "Why you take this action, in one or two short sentences" },
        action: { type: "string", enum: ActionKind.options },
        ref: { anyOf: [{ type: "string" }, { type: "null" }], description: "Reference from the newest outline, such as e12" },
        value: { anyOf: [{ type: "string" }, { type: "null" }] },
        expectation: { type: "string", description: "What should happen on the page if the app works" },
      },
      required: ["reasoning", "action", "ref", "value", "expectation"],
      additionalProperties: false,
    },
  },
  {
    name: "finish",
    description: "End the test because the goal is reached or cannot be reached.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        reached: { type: "boolean" },
        summary: { type: "string", description: "What you saw that shows it, in one or two sentences" },
      },
      required: ["reached", "summary"],
      additionalProperties: false,
    },
  },
];

export class ClaudeBrain implements Brain {
  readonly #client: Anthropic;
  readonly #settings: Settings;
  readonly #budget: Budget;

  constructor(settings: Settings, budget: Budget, client?: Anthropic) {
    this.#settings = settings;
    this.#budget = budget;
    this.#client = client ?? new Anthropic();
  }

  /** Sends one request, counts its cost, and turns early stops into clear errors. */
  async #ask(request: Request): Promise<Message> {
    for (let attempt = 1; ; attempt++) {
      this.#budget.check();
      let message: Message;
      try {
        message = await this.#client.beta.messages.create({
          ...request,
          model: this.#settings.model,
          max_tokens: 16_000,
          // If the model declines a request, Anthropic retries it on a fitting fallback model.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
      } catch (error) {
        throw explain(error);
      }
      this.#budget.add(message.model, message.usage);
      if (message.stop_reason === "end_turn" || message.stop_reason === "tool_use") return message;
      if (message.stop_reason === "schema_enforcement_failed" && attempt < 3) continue;
      throw new BrainError(`Claude stopped early (${message.stop_reason})`);
    }
  }

  async #structured<T>(schema: z.ZodType<T>, system: string, content: ContentParam[]): Promise<T> {
    const message = await this.#ask({
      system,
      messages: [{ role: "user", content }],
      output_config: { effort: this.#settings.effort, format: { type: "json_schema", schema: jsonSchemaOf(schema) } },
    });
    const text = message.content.findLast((block) => block.type === "text")?.text ?? "";
    try {
      return schema.parse(JSON.parse(text));
    } catch {
      throw new BrainError("Claude's answer did not have the expected form");
    }
  }

  startVisitor(task: VisitorTask): Visitor {
    // The history only ever grows. Editing it would break caching and Claude's own reasoning blocks.
    const messages: MessageParam[] = [];
    let openCall: string | null = null;

    const intro = visitorIntro(task);

    return {
      next: async (observation) => {
        const content = observationBlocks(observation);
        if (openCall) {
          messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: openCall, content }] });
        } else {
          messages.push({ role: "user", content: [{ type: "text", text: intro }, ...content] });
        }
        for (let attempt = 1; attempt <= 3; attempt++) {
          const message = await this.#ask({
            system: VISITOR_PROMPT,
            tools: TOOLS,
            tool_choice: { type: "auto", disable_parallel_tool_use: true },
            output_config: { effort: this.#settings.effort },
            cache_control: { type: "ephemeral" },
            messages,
          });
          messages.push({ role: "assistant", content: message.content });
          const call = message.content.find((block) => block.type === "tool_use");
          if (!call || message.stop_reason !== "tool_use") {
            messages.push({ role: "user", content: "Please continue with the browser tool or the finish tool." });
            continue;
          }
          openCall = call.id;
          const decision = readDecision(call.name, call.input);
          if (decision) return decision;
          messages.push({
            role: "user",
            content: [{ type: "tool_result", tool_use_id: call.id, is_error: true, content: "The input did not fit the tool. Please try again." }],
          });
        }
        throw new BrainError("Claude did not choose an action");
      },
    };
  }

  judge(evidence: Evidence): Promise<Judgement> {
    return this.#structured(JudgementSchema, JUDGE_PROMPT, [
      {
        type: "text",
        text: judgeInput(evidence),
      },
      imageBlock(evidence.screenshot),
    ]);
  }

  async proposeFlows(site: SiteMap): Promise<FlowDraft[]> {
    const { flows } = await this.#structured(FlowDrafts, MAP_PROMPT, [
      { type: "text", text: mapInput(site) },
    ]);
    return flows;
  }
}

function readDecision(tool: string, input: unknown): Decision | null {
  if (tool === "finish") {
    const parsed = FinishInput.safeParse(input);
    return parsed.success ? { type: "finish", ...parsed.data } : null;
  }
  const parsed = BrowserInput.safeParse(input);
  return parsed.success ? { type: "act", ...parsed.data } : null;
}

const imageBlock = (image: Buffer) =>
  ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.toString("base64") } }) as const;

const observationBlocks = (observation: Observation) => [
  { type: "text" as const, text: `${observation.report}\n\n${pageContent(observation.page)}` },
  ...(observation.image ? [imageBlock(observation.image)] : []),
];

function explain(error: unknown): Error {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new BrainError("Claude rejected the API credentials. Check ANTHROPIC_API_KEY in .env, or sign in with ant auth login.", { fatal: true });
  }
  if (error instanceof Anthropic.NotFoundError || error instanceof Anthropic.BadRequestError) {
    return new BrainError(`Claude rejected the request: ${error.message}`, { fatal: true });
  }
  if (error instanceof Anthropic.APIError) return new BrainError(`Claude could not be reached: ${error.message}`);
  const message = error instanceof Error ? error.message : String(error);
  // The SDK raises a plain error, not an APIError, when it finds no credentials at all.
  if (/authentication method/.test(message)) {
    return new BrainError("No Claude credentials were found. Run ant auth login, or put ANTHROPIC_API_KEY in .env.", { fatal: true });
  }
  return new BrainError(message, { fatal: true });
}
