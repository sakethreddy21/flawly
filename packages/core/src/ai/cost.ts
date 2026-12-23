import type { DeviceName, Flow } from "../schema/records.ts";
import { savedSteps } from "../judge/rules.ts";
import { BrainError } from "./brain.ts";

/** US dollars per million tokens, from platform.claude.com on 2026-12-22. */
const PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  "claude-opus-5-6": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
};
/** Unknown models are counted at the highest known price, so the limit still protects. */
const priceOf = (model: string) => PRICES[model] ?? PRICES["claude-opus-5-6"]!;

export interface TokenUse {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(model: string, use: TokenUse): number {
  const price = priceOf(model);
  return (
    (use.input_tokens * price.input +
      use.output_tokens * price.output +
      (use.cache_creation_input_tokens ?? 0) * price.cacheWrite +
      (use.cache_read_input_tokens ?? 0) * price.cacheRead) /
    1_000_000
  );
}

export class Budget {
  spent = 0;
  readonly limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }
  check() {
    if (this.spent >= this.limit) {
      throw new BrainError(`Stopped at the cost limit of $${this.limit.toFixed(2)} (at API prices). Raise maxCostUsd to continue.`, { fatal: true });
    }
  }
  add(model: string, use: TokenUse) {
    this.addUsd(costOf(model, use));
  }
  addUsd(amount: number) {
    this.spent += amount;
  }
}

/** A rough guess: a new flow takes about eight decisions; a recorded one usually takes none. */
export function estimateRunCost(model: string, flows: Pick<Flow, "replaySteps" | "startUrl" | "steps" | "successCondition">[], devices: DeviceName[], replay: boolean): number {
  const decision = costOf(model, { input_tokens: 0, output_tokens: 400, cache_creation_input_tokens: 3_000, cache_read_input_tokens: 10_000 });
  const verdict = costOf(model, { input_tokens: 5_000, output_tokens: 500 });
  let total = 0;
  for (const flow of flows) {
    for (const device of devices) {
      if (!replay || !savedSteps(flow, device)) total += 8 * decision + verdict;
    }
  }
  return total;
}
