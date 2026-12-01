import type { ToolDefinition, ToolOutcome } from './tools';

/**
 * Agent-interaction tool: ask_user.
 *
 * ask_user PAUSES the loop: the handler's promise resolves only when the user
 * picks an option in the ChatPanel question card, dismisses it, or the timeout
 * fires — so a turn can never hang on an unanswered question. The renderer
 * wiring follows the PREVIEW_AGENT_CONTROL_EVENT CustomEvent pattern: this
 * module dispatches ASK_USER_EVENT, App.tsx listens and hands the prompt to
 * ChatPanel, and the pick calls answerPendingQuestion().
 */

/* ------------------------------------------------------------------ *
 * ask_user — the pause/resume broker.
 * ------------------------------------------------------------------ */

export const ASK_USER_EVENT = 'shadrox:ask-user';
export const ASK_USER_RESOLVED_EVENT = 'shadrox:ask-user-resolved';

export const ASK_USER_TIMEOUT_MS = 180_000;
export const ASK_USER_MAX_TIMEOUT_MS = 600_000;
const MAX_QUESTION_CHARS = 500;
const MAX_OPTION_CHARS = 120;

export interface AskUserPrompt {
  id: string;
  question: string;
  options: string[];
  createdAt: number;
}

export interface AskUserOutcome {
  answered: boolean;
  answer: string | null;
  reason: 'answered' | 'cancelled' | 'timeout' | 'no-ui';
}

interface PendingQuestion extends AskUserPrompt {
  resolve: (outcome: AskUserOutcome) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

const pending = new Map<string, PendingQuestion>();
let questionSeq = 0;

/** The question the UI should currently show (newest), or null. */
export function getPendingAskUser(): AskUserPrompt | null {
  const newest = [...pending.values()].sort((left, right) => right.createdAt - left.createdAt)[0];
  if (!newest) return null;
  const { id, question, options, createdAt } = newest;
  return { id, question, options, createdAt };
}

function settle(id: string, outcome: AskUserOutcome): boolean {
  const entry = pending.get(id);
  if (!entry) return false;
  if (entry.timer !== null) clearTimeout(entry.timer);
  pending.delete(id);
  entry.resolve(outcome);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(ASK_USER_RESOLVED_EVENT, { detail: { id, ...outcome } }));
  }
  return true;
}

/** The user's pick. Only an option that was actually offered is accepted. */
export function answerPendingQuestion(id: string, answer: string): boolean {
  const entry = pending.get(id);
  if (!entry) return false;
  if (!entry.options.includes(answer)) return false;
  return settle(id, { answered: true, answer, reason: 'answered' });
}

/** Dismiss/cancel: resolves the paused tool with a refusal, never a hang. */
export function cancelPendingQuestion(id: string): boolean {
  return settle(id, { answered: false, answer: null, reason: 'cancelled' });
}

export interface AskUserOptions {
  timeoutMs?: number;
  /** Test seam: replaces the window CustomEvent dispatch. */
  dispatch?: (prompt: AskUserPrompt) => void;
}

/**
 * Register one question and return the promise the tool handler awaits.
 * Exactly one question may be pending at a time — the caller refuses extras.
 */
export function requestUserAnswer(question: string, options: string[], opts: AskUserOptions = {}): Promise<AskUserOutcome> {
  const id = `ask-${++questionSeq}-${Date.now().toString(36)}`;
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? ASK_USER_TIMEOUT_MS, 1_000), ASK_USER_MAX_TIMEOUT_MS);
  const prompt: AskUserPrompt = { id, question, options: [...options], createdAt: Date.now() };
  return new Promise<AskUserOutcome>((resolve) => {
    const entry: PendingQuestion = { ...prompt, resolve, timer: null };
    pending.set(id, entry);
    entry.timer = setTimeout(() => settle(id, { answered: false, answer: null, reason: 'timeout' }), timeoutMs);
    const dispatch = opts.dispatch
      ?? ((value: AskUserPrompt) => {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent(ASK_USER_EVENT, { detail: value }));
        }
      });
    const hasUi = opts.dispatch !== undefined || (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function');
    if (!hasUi) {
      // Headless (tests, autonomous runs): no card can render, so resolve now
      // instead of parking the turn for the full timeout.
      settle(id, { answered: false, answer: null, reason: 'no-ui' });
      return;
    }
    dispatch(prompt);
  });
}

/** Test/host hook: drop every pending question (e.g. on Stop). */
export function clearPendingQuestions(reason: AskUserOutcome['reason'] = 'cancelled'): void {
  for (const id of [...pending.keys()]) settle(id, { answered: false, answer: null, reason });
}

function refusal(message: string): ToolOutcome {
  return { ok: false, content: '', error: message, refused: true };
}

export async function handleAskUser(_workspaceId: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const question = typeof args.question === 'string' ? args.question.trim() : '';
  if (!question) return refusal('ask_user needs a question.');
  if (question.length > MAX_QUESTION_CHARS) return refusal(`ask_user questions are capped at ${MAX_QUESTION_CHARS} characters.`);
  const rawOptions = Array.isArray(args.options) ? args.options : [];
  const options = rawOptions.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim());
  if (options.length < 2 || options.length > 4) return refusal('ask_user needs 2 to 4 options.');
  if (options.some((option) => option.length > MAX_OPTION_CHARS)) return refusal(`ask_user options are capped at ${MAX_OPTION_CHARS} characters each.`);
  if (new Set(options).size !== options.length) return refusal('ask_user options must be distinct.');
  if (getPendingAskUser()) return refusal('One question is already waiting for the user. Wait for its answer before asking another.');
  const timeoutMs = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) ? args.timeoutMs : undefined;
  const outcome = await requestUserAnswer(question, options, { timeoutMs });
  if (outcome.answered && outcome.answer !== null) {
    return { ok: true, content: `The user chose: "${outcome.answer}". Continue with that answer; do not ask the same question again.` };
  }
  if (outcome.reason === 'timeout') {
    return refusal('The user did not answer the question before it timed out. Proceed with the safest reasonable default and say which assumption you made, or finish with what you have — do not re-ask immediately.');
  }
  if (outcome.reason === 'no-ui') {
    return refusal('ask_user cannot render a question card in this environment (no UI). Proceed with a stated assumption instead.');
  }
  return refusal('The user dismissed the question without choosing. Take that as "decide yourself": proceed with the safest reasonable default and state the assumption.');
}

/* ------------------------------------------------------------------ *
 * Registry surface.
 * ------------------------------------------------------------------ */

export const INTERACTION_TOOLS: ToolDefinition[] = [
  {
    name: 'ask_user',
    description: 'Pause and ask the user ONE multiple-choice decision (2-4 options).',
    parameters: 'question: string, options: string[2-4], timeoutMs?: number'
  }
];

export const ASK_USER_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    question: { type: 'string', description: 'Clear question for the user.' },
    options: {
      type: 'array',
      items: { type: 'string' },
      minItems: 2,
      maxItems: 4,
      description: '2-4 distinct short options.'
    },
    timeoutMs: { type: 'integer', description: 'Optional timeout ms (default 180000).' }
  },
  required: ['question', 'options'],
  additionalProperties: false
};

export const INTERACTION_SCHEMAS: Record<string, Record<string, unknown>> = {
  ask_user: ASK_USER_SCHEMA
};