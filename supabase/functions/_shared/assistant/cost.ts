// Cost of one AI reply, in US dollars (AI assistant, Step 2).
//
// Prices are per million tokens, taken from Anthropic's pricing page on
// 13 Dec 2026 (https://platform.claude.com/docs/en/about-claude/pricing).
// If ai_settings.model names a model that isn't listed here, the assistant
// refuses to run (see chat.ts), so the budget can never be measured wrongly.
// To use another model, add its prices here first.

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number; // 5-minute cache writes
}

interface PriceCard {
  normal: ModelPrice;
  /** Higher prices when one request's prompt is over `longAbove` tokens. */
  long?: ModelPrice;
  longAbove?: number;
}

export const MODEL_PRICES: Record<string, PriceCard> = {
  "claude-haiku-5-5": {
    normal: { input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
    long: { input: 0.50, output: 2.50, cacheRead: 0.05, cacheWrite: 0.625 },
    longAbove: 100_000,
  },
  "claude-haiku-4-5": {
    normal: { input: 1.00, output: 5.00, cacheRead: 0.10, cacheWrite: 1.25 },
  },
};

/** Token counts as the Claude API reports them in `usage`. */
export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function isKnownModel(model: string): boolean {
  return Object.hasOwn(MODEL_PRICES, model);
}

/** Dollar cost of one request, or null if the model has no known price. */
export function costUsd(model: string, usage: TokenUsage): number | null {
  const card = MODEL_PRICES[model];
  if (!card) return null;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const promptTokens = usage.input_tokens + cacheRead + cacheWrite;
  const p = card.long && card.longAbove !== undefined && promptTokens > card.longAbove ? card.long : card.normal;
  const dollars =
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      cacheRead * p.cacheRead +
      cacheWrite * p.cacheWrite) /
    1_000_000;
  // Round to 6 decimals, matching ai_usage.cost_usd numeric(12,6).
  return Math.round(dollars * 1_000_000) / 1_000_000;
}
