/**
 * ShadRox Starter plan — static configuration for the ₹649 one-time plan.
 *
 * This file is the single source of truth for:
 *  - the 3 cheap INPUT models (context/screenshot reading, indexing, routing)
 *  - the 1 OUTPUT model (code generation): Qwen 3.8 Flash
 *  - the one-time token allowance (10M input + 3M output)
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

/** The 2 output models — code generation. Only one output model now: Qwen 3.8 Flash. */
export const STARTER_OUTPUT_MODELS: StarterModel[] = [
  {
    id: 'qwen/qwen3.8-flash',
    name: 'Qwen 3.8 Flash',
    role: 'output',
    contextWindow: 1_000_000,
    ratePerM: 45.97,
    tag: 'Fast Coding'
  }
];

export const STARTER_MODELS: StarterModel[] = [...STARTER_INPUT_MODELS, ...STARTER_OUTPUT_MODELS];

/** The default (and only) output model — used for all code generation. */
export const STARTER_DEFAULT_OUTPUT = STARTER_OUTPUT_MODELS[0];

/** One-time token allowance for the ₹649 Starter plan. */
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

/** Pick the output model for a turn. Only one output model exists now. */
export function pickOutputModel(_prompt: string): StarterModel {
  return STARTER_DEFAULT_OUTPUT;
}