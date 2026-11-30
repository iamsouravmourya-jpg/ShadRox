/**
 * ShadRox Starter plan — static configuration for the ₹649 one-time plan.
 *
 * This file is the single source of truth for:
 *  - the 3 cheap INPUT models (context/screenshot reading, indexing, routing)
 *  - the 2 OUTPUT models (code generation), with a cheap default and an
 *    expensive "heavy work only" model
 *  - the one-time token allowance (10M input + 3M output)
 *  - the input/output routing split (cheap output ~90%, heavy output ~10%)
 *
 * No billing, payment, or server logic lives here — the website owns the actual
 * purchase. This is the in-app plan definition the UI and the auto-router read.
 */

export type StarterModelRole = 'input' | 'output';

export interface StarterModel {
  id: string;
  name: string;
  role: StarterModelRole;
  contextWindow: number;
  /** ₹ per 1M tokens (input rate for input models, output rate for output models). */
  ratePerM: number;
  /** Cached input rate per 1M, when the provider offers a cheaper cached tier. */
  cachedRatePerM?: number;
  /** Short label shown in the usage panel (e.g. "Coding Brain"). */
  tag: string;
}

/** The 3 cheap input models — context reading, screenshots, indexing, routing. */
export const STARTER_INPUT_MODELS: StarterModel[] = [
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    role: 'input',
    contextWindow: 1_000_000,
    ratePerM: 9.78,
    cachedRatePerM: 0.98,
    tag: 'Coding Brain'
  },
  {
    id: 'qwen/qwen3.7-flash',
    name: 'Qwen3.7 Flash',
    role: 'input',
    contextWindow: 1_000_000,
    ratePerM: 3.91,
    cachedRatePerM: 0.59,
    tag: 'Fast Vision'
  },
  {
    id: 'openai/gpt-6-luna',
    name: 'GPT-6 Luna',
    role: 'input',
    contextWindow: 1_100_000,
    ratePerM: 9.78,
    cachedRatePerM: 0.98,
    tag: 'Fast Indexing'
  }
];

/** The 2 output models — code generation. Cheap default + heavy-only. */
export const STARTER_OUTPUT_MODELS: StarterModel[] = [
  {
    id: 'qwen/qwen3.8-flash',
    name: 'Qwen 3.8 Flash',
    role: 'output',
    contextWindow: 1_000_000,
    ratePerM: 45.97,
    tag: 'Fast Coding'
  },
  {
    id: 'deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    role: 'output',
    contextWindow: 1_000_000,
    ratePerM: 117.37,
    tag: 'Heavy Coding'
  }
];

export const STARTER_MODELS: StarterModel[] = [...STARTER_INPUT_MODELS, ...STARTER_OUTPUT_MODELS];

/** The default (cheap) output model — used for ~90% of code generation. */
export const STARTER_DEFAULT_OUTPUT = STARTER_OUTPUT_MODELS[0];

/** The expensive output model — reserved for heavy/architecture/refactor work. */
export const STARTER_HEAVY_OUTPUT = STARTER_OUTPUT_MODELS[1];

/** One-time token allowance for the ₹649 Starter plan.
 *  The headline is 6M in / 2M out, plus a GIFT on top (4M in / 1M out) so the
 *  panel can show "6M + 4M gift = 10M" — a better, more generous feel. */
export const STARTER_PLAN = {
  name: 'Starter',
  priceInr: 649,
  oneTime: true,
  baseInputTokens: 6_000_000,
  giftInputTokens: 4_000_000,
  baseOutputTokens: 2_000_000,
  giftOutputTokens: 1_000_000,
  get inputTokens() {
    return this.baseInputTokens + this.giftInputTokens;
  },
  get outputTokens() {
    return this.baseOutputTokens + this.giftOutputTokens;
  }
} as const;

/**
 * Share of output work routed to the cheap model vs the heavy model. The heavy
 * model only fires on prompts that look like real architecture/refactor work, so
 * in practice it stays around this share and protects the token budget.
 */
export const STARTER_OUTPUT_ROUTING = {
  cheapShare: 0.9,
  heavyShare: 0.1
} as const;

/** Heavy-work cues that escalate an output turn to the expensive model. */
const HEAVY_OUTPUT_CUE =
  /\b(refactor|architecture|re-architect|multi-?file|across\s+\d+\s+files|system\s+design|deep\s+reason|complex\s+logic|hard\s+logic|migrate|rewrite\s+the\s+(?:core|engine))\b/i;

/**
 * Pick the output model for a turn. Cheap by default; the heavy model only when
 * the prompt clearly reads as architecture/multi-file/heavy-logic work.
 */
export function pickOutputModel(prompt: string): StarterModel {
  return HEAVY_OUTPUT_CUE.test(prompt) ? STARTER_HEAVY_OUTPUT : STARTER_DEFAULT_OUTPUT;
}