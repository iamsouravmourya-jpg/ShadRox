/**
 * Token budgeting and context pruning.
 *
 * Ported from Void's weighted message trimmer
 * (reference/void-main/src/vs/workbench/contrib/void/browser/convertToLLMMessageService.ts)
 * and stripped of every VS Code dependency. Void's rules:
 *
 * - No real tokenizer: CHARS_PER_TOKEN = 4.
 * - Half the context window is reserved for the model's output.
 * - Every message gets a trim weight; the greedy loop cuts the heaviest
 *   message down to TRIM_TO_LEN chars (plus "...") until the budget fits.
 * - Assistant/tool history is trimmed first (×10), system last (×0.01),
 *   and the first + last messages are treated as nearly untouchable (×0.05).
 * - Older messages weigh more than newer ones (index ramp 2 → 1).
 *
 * The weight is now only a tie-breaker. The primary key is the single
 * documented drop order merged with Cline's context management, in
 * `./compaction/pairOrder.ts`, and the cut itself is pair-safe: a tool
 * call/result fence is folded, never sliced away.
 */

import {
  TRIM_ORDER,
  USER_ASK_MIN_CHARS,
  hasToolFence,
  isWorkingMemoryText,
  pairAnchorIndices,
  pairFloorChars,
  pairGroupsFromAnchors,
  pairSafeShrink,
  trimStageOf,
  trimStageRank,
  trimStageNote,
  type TrimStage
} from './compaction/pairOrder.js';
import type { ContextManifest } from './contextManifest.js';

export const CHARS_PER_TOKEN = 4;
export const TRIM_TO_LEN = 120;
export const MAX_TRIM_ITERATIONS = 100;
export const MIN_BUDGET_CHARS = 5_000;
export const RESERVED_OUTPUT_FLOOR_TOKENS = 4_096;
export const MAX_SYSTEM_INSTRUCTION_CHARS = 800_000;
/** Server hard limit on a single history message is 600,000 chars
 * (api/_validate.ts `chatMessageChars`); keep individual turns safely below it
 * while still allowing 100k–150k+ token prompts on high-window models. */
export const MAX_MESSAGE_CHARS = 580_000;

export interface BudgetedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface TrimResult {
  messages: BudgetedMessage[];
  /** Messages shortened by the trimmer. */
  trimmed: number;
  /** Characters dropped in total. */
  trimmedChars: number;
  /** Stages of the documented order this pass spent, in order. See `TRIM_ORDER`. */
  stages: TrimStage[];
  /** True when the history still exceeds the budget after every safe cut: the
   * newest ask is at its floor and cannot shrink further without losing intent.
   * The caller must fail explicitly rather than send an over-window request. */
  overflow: boolean;
  /** True when a message in the newest turn (the current ask onward) was cut. */
  newestTurnTrimmed: boolean;
}

/** Code/punctuation/non-ASCII aware token estimator (~4 chars/token for plain prose,
 * ~3 chars/token for dense code/JSON, and tighter for non-ASCII text). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const len = text.length;
  const maxSample = 32_768;
  const step = len > maxSample ? Math.floor(len / maxSample) : 1;
  let sampled = 0;
  let codeSymbols = 0;
  let nonAscii = 0;
  for (let i = 0; i < len; i += step) {
    sampled += 1;
    const code = text.charCodeAt(i);
    if (code > 127) {
      nonAscii += 1;
    } else if (
      code === 10 || // \n
      (code >= 48 && code <= 57) || // 0-9
      (code >= 33 && code <= 47) || // !"#$%&'()*+,-./
      (code >= 58 && code <= 64) || // :;<=>?@
      (code >= 91 && code <= 96) || // [\]^_`
      (code >= 123 && code <= 126) // {|}~
    ) {
      codeSymbols += 1;
    }
  }
  const symbolDensity = codeSymbols / Math.max(1, sampled);
  const nonAsciiRatio = nonAscii / Math.max(1, sampled);
  if (symbolDensity <= 0.12 && nonAsciiRatio <= 0.02) {
    return Math.ceil(len / CHARS_PER_TOKEN);
  }
  const codeAdjusted = CHARS_PER_TOKEN - Math.max(0, symbolDensity - 0.12) * 4.5;
  const charsPerToken = Math.max(2.0, Math.min(CHARS_PER_TOKEN, codeAdjusted) - nonAsciiRatio * 1.5);
  return Math.ceil(len / charsPerToken);
}

/** Tokens kept aside so the model always has room to answer.
 *
 * When the caller knows the model's hard `maxOutput` ceiling (from
 * `resolveCapabilities`), that value is used directly — it is always more
 * accurate than "half the window". The floor still applies so we never
 * reserve less than `RESERVED_OUTPUT_FLOOR_TOKENS`.
 */
export function reservedOutputTokens(contextWindow: number, maxOutput?: number): number {
  if (maxOutput !== undefined && maxOutput > 0) {
    return Math.max(maxOutput, RESERVED_OUTPUT_FLOOR_TOKENS);
  }
  return Math.max(Math.floor(contextWindow / 2), RESERVED_OUTPUT_FLOOR_TOKENS);
}

/** Maximum characters the request (messages) may occupy for a given model.
 *
 * `extraInputChars` accounts for input that is not a message: tool schemas and
 * result/request framing. It is subtracted before the budget is returned. The
 * `MIN_BUDGET_CHARS` floor is clamped to the capacity that actually remains, so
 * a tiny window (or a large schema payload) can never be promised more characters
 * than the model can accept. */
export function messageBudgetChars(contextWindow: number, maxOutput?: number, extraInputChars = 0): number {
  const reserved = reservedOutputTokens(contextWindow, maxOutput);
  const available = Math.max(0, (contextWindow - reserved) * CHARS_PER_TOKEN);
  const remaining = Math.max(0, available - Math.max(0, extraInputChars));
  const floor = Math.min(MIN_BUDGET_CHARS, remaining);
  return Math.max(remaining, floor);
}

const ROLE_MULTIPLIER: Record<BudgetedMessage['role'], number> = {
  system: 0.01,
  user: 1,
  assistant: 10
};

/** Older messages are cheaper to lose than recent ones. */
function indexMultiplier(index: number, count: number): number {
  if (count <= 1) return 1;
  return 2 - index / (count - 1);
}

/**
 * Trims message history into the model's budget. Returns a new array; the input
 * is never mutated.
 *
 * Pass `maxOutput` (from `resolveCapabilities`) so the output reservation uses
 * the real per-model ceiling rather than the "half the window" heuristic.
 *
 * The victim choice is no longer a bare weight comparison. It is the single
 * documented order in `./compaction/pairOrder.ts` (Cline's drop order merged
 * with the OpenHands condenser policy), applied as the primary key with Void's
 * weighted score as the tie-breaker inside a stage:
 *
 *   tool call/result payloads → older assistant prose → older typed asks (down
 *   to `USER_ASK_MIN_CHARS`) → and only as a last resort the ask floor itself.
 *   System blocks are never shrunk here (×0.01 plus `capSystemInstruction`).
 *   The newest typed ask is protected down to `USER_ASK_MIN_CHARS`, never below;
 *   if even that floor cannot fit, the result reports `overflow` rather than
 *   slicing the intent. Every cut goes through `pairSafeShrink`, which folds the
 *   text *around* a tool fence and keeps the fence itself — so a truncated
 *   history can never end up holding a tool result whose call was cut away.
 *
 * Whole pair groups (a tool call and the observation that answered it) are
 * trimmed in the same pass, the way Cline drops them in the same pass.
 *
 * Independently of the window, every message is held under `MAX_MESSAGE_CHARS`
 * (head+tail with an explicit marker): the server hard-rejects any single
 * history message over 60k chars, so the cap runs even when the total fits.
 */
export function trimMessagesToBudget(
  messages: BudgetedMessage[],
  contextWindow: number,
  maxOutput?: number,
  extraInputChars = 0,
): TrimResult {
  const budget = messageBudgetChars(contextWindow, maxOutput, extraInputChars);
  const result = messages.map((message) => ({ ...message }));
  let trimmed = 0;
  let trimmedChars = 0;
  let iterations = 0;
  let newestTurnTrimmed = false;
  const stages = new Set<TrimStage>();

  // The newest typed ask (a user message without a tool fence) anchors the live
  // turn. It is protected down to `USER_ASK_MIN_CHARS`, never below: if even that
  // floor cannot fit, the pass reports `overflow` instead of slicing the intent.
  let newestTurnStart = result.length - 1;
  let newestAskIndex = -1;
  for (let index = result.length - 1; index >= 0; index--) {
    const message = result[index]!;
    if (message.role === 'user' && !hasToolFence(message.content) && !isWorkingMemoryText(message.content)) {
      newestTurnStart = index;
      newestAskIndex = index;
      break;
    }
  }

  // Per-message hard cap, independent of the window budget: the server 413s
  // any single history message over 60k chars even when the total history fits
  // the window, so a huge multi-file edit reply is cut here before it can brick
  // the next request. Head and tail survive with an explicit marker, and the
  // cut keeps untrusted-data wrappers and code fences balanced.
  result.forEach((message, index) => {
    if (message.content.length <= MAX_MESSAGE_CHARS) return;
    const before = message.content.length;
    message.content = capMessageContent(message.content, MAX_MESSAGE_CHARS);
    trimmed += 1;
    trimmedChars += before - message.content.length;
    stages.add(trimStageOf(message.role, message.content));
    if (index >= newestTurnStart) newestTurnTrimmed = true;
  });
  let total = result.reduce((sum, message) => sum + message.content.length, 0);

  /** How short this message may get in this phase without breaking a tool pair. */
  const floorFor = (index: number, phase: 'staged' | 'last_resort'): number => {
    const message = result[index];
    const structural = hasToolFence(message.content)
      ? pairFloorChars(message.content, TRIM_TO_LEN)
      : TRIM_TO_LEN;
    if (index === newestAskIndex) {
      // The current ask survives at its floor in every phase; it is the one
      // message the last-resort pass may not reduce to the bare trim length.
      return Math.max(structural, Math.min(USER_ASK_MIN_CHARS, message.content.length));
    }
    if (phase === 'staged' && trimStageOf(message.role, message.content) === 'user_ask') {
      return Math.max(structural, Math.min(USER_ASK_MIN_CHARS, message.content.length));
    }
    return structural;
  };

  /** Stage rank dominates, Void's weight breaks the tie inside a stage. */
  const victimScore = (index: number, last: number): number => {
    const message = result[index];
    return trimStageRank(trimStageOf(message.role, message.content)) * 1e9 +
      trimWeightOf(message, index, result.length, last);
  };

  const effectiveBudget = (() => {
    const totalTokens = result.reduce((sum, message) => sum + estimateTokens(message.content), 0);
    if (totalTokens <= 0 || total <= 0) return budget;
    const tokenCap = Math.floor(budget / CHARS_PER_TOKEN);
    if (totalTokens <= tokenCap && total <= budget) return budget;
    const observedCharsPerToken = total / totalTokens;
    if (observedCharsPerToken < CHARS_PER_TOKEN) {
      return Math.min(budget, Math.floor(tokenCap * observedCharsPerToken));
    }
    return budget;
  })();

  // Phase 1 honours the typed-ask floor; phase 2 is the last resort that lets a
  // single absurd paste come down to the ordinary trim length.
  for (const phase of ['staged', 'last_resort'] as const) {
    if (total <= effectiveBudget) break;
    const settled = result.map(() => false);

    while (total > effectiveBudget && iterations < MAX_TRIM_ITERATIONS) {
      iterations += 1;
      const last = result.length - 1;
      const groups = pairGroupsFromAnchors(pairAnchorIndices(result.map((message) => message.content)));

      const pick = (skipNewestTurn: boolean, skipHead: boolean): number[] => {
        let chosen: number[] = [];
        let bestScore = -Infinity;
        groups.forEach((members) => {
          if (skipNewestTurn && members.some((index) => index >= newestTurnStart)) return;
          if (skipHead && members.includes(0)) return;
          const eligible = members.filter((index) => {
            if (settled[index]) return false;
            const message = result[index];
            // Stage 6: rules/repo-map/working-memory blocks are never degraded by this loop.
            if (trimStageOf(message.role, message.content) === 'system_block') return false;
            return message.content.length > floorFor(index, phase);
          });
          if (eligible.length === 0) return;
          const score = Math.max(...eligible.map((index) => victimScore(index, last)));
          if (score > bestScore) {
            bestScore = score;
            chosen = eligible;
          }
        });
        return chosen;
      };

      // The newest turn is the last thing this loop may touch, and the
      // originating head goes before it. Without this ladder a fresh tool
      // observation outranks old prose purely by stage and gets folded while
      // the history it belongs to stays intact.
      //
      // Ladder: older turns → the head → the newest turn.
      let victims = pick(true, true);
      if (victims.length === 0) victims = pick(true, false);
      if (victims.length === 0) victims = pick(false, false);

      if (victims.length === 0) break;

      victims.forEach((index) => {
        const message = result[index];
        const before = message.content.length;
        const isAsk = trimStageOf(message.role, message.content) === 'user_ask';
        const target = index === newestAskIndex || (phase === 'staged' && isAsk)
          ? Math.min(USER_ASK_MIN_CHARS, before)
          : TRIM_TO_LEN;
        const next = pairSafeShrink(message.content, target);
        if (next.length >= before) {
          // Nothing left to take without breaking a pair: stop offering it.
          settled[index] = true;
          return;
        }
        stages.add(trimStageOf(message.role, message.content));
        message.content = next;
        trimmed += 1;
        trimmedChars += before - next.length;
        if (newestAskIndex >= 0 && index >= newestTurnStart) newestTurnTrimmed = true;
        if (next.length <= target + 3) settled[index] = true;
      });

      total = result.reduce((sum, message) => sum + message.content.length, 0);
    }
  }

  return {
    messages: result,
    trimmed,
    trimmedChars,
    stages: orderStages(stages),
    overflow: total > effectiveBudget,
    newestTurnTrimmed
  };
}

/** Void's weight for one message — the tie-breaker inside a stage. */
function trimWeightOf(message: BudgetedMessage, index: number, count: number, last: number): number {
  const edgeMultiplier = index === 0 || index === last ? 0.05 : 1;
  return (
    message.content.length *
    ROLE_MULTIPLIER[message.role] *
    indexMultiplier(index, count) *
    edgeMultiplier
  );
}

/** Stage order as the app documents it, oldest-cheapest-first, for the notice. */
function orderStages(used: ReadonlySet<TrimStage>): TrimStage[] {
  return TRIM_ORDER.filter((stage) => used.has(stage));
}

const UNTRUSTED_BEGIN = '[[SHADROX_UNTRUSTED_DATA_BEGIN]]';
const UNTRUSTED_END = '[[SHADROX_UNTRUSTED_DATA_END]]';

function countUnescaped(text: string, marker: string): number {
  let count = 0;
  let index = text.indexOf(marker);
  while (index !== -1) {
    if (index === 0 || text[index - 1] !== '\\') count += 1;
    index = text.indexOf(marker, index + marker.length);
  }
  return count;
}

function countFences(text: string): number {
  return (text.match(/```/g) ?? []).length;
}

/** Hard per-message cap so no single history message can trip the server's
 * 60k-char 413. Head and tail are preserved around an explicit '[...trimmed...]'
 * marker; like `capSystemInstruction`, the cut re-balances untrusted-data
 * wrappers and code fences so a split payload cannot forge a boundary. */
export function capMessageContent(content: string, maxChars = MAX_MESSAGE_CHARS): string {
  if (content.length <= maxChars) return content;
  const marker = `\n\n[...trimmed...] ${content.length} chars total; the middle was cut to fit the per-message limit.\n\n`;
  if (maxChars <= marker.length) return marker.slice(0, Math.max(0, maxChars));

  const repairReserve = UNTRUSTED_BEGIN.length + UNTRUSTED_END.length + 16;
  const available = Math.max(0, maxChars - marker.length - repairReserve);
  const headChars = Math.floor(available * 0.6);
  const tailChars = available - headChars;
  let head = content.slice(0, headChars);
  let tail = tailChars > 0 ? content.slice(-tailChars) : '';

  if (countUnescaped(head, UNTRUSTED_BEGIN) > countUnescaped(head, UNTRUSTED_END)) {
    head += `\n${UNTRUSTED_END}`;
  }
  if (countFences(head) % 2 === 1) {
    head += '\n```';
  }
  if (countUnescaped(tail, UNTRUSTED_END) > countUnescaped(tail, UNTRUSTED_BEGIN)) {
    tail = `${UNTRUSTED_BEGIN}\n${tail}`;
  }
  if (countFences(tail) % 2 === 1) {
    tail = `\`\`\`\n${tail}`;
  }

  const capped = `${head}${marker}${tail}`;
  return capped.length <= maxChars ? capped : capped.slice(0, maxChars);
}

/** Hard cap for the system instruction so a huge context dump cannot crowd out
 * the reply. The head/tail cut keeps untrusted-data wrappers and code fences
 * balanced: a wrapper opened in the head is closed, one closed in the tail is
 * re-opened, and any split is named explicitly in the cut marker. */
export function capSystemInstruction(text: string, maxChars = MAX_SYSTEM_INSTRUCTION_CHARS): string {
  if (text.length <= maxChars) return text;
  const plainMarker = `\n\n… [system context trimmed, ${text.length} chars total] …\n\n`;
  const splitMarker = `\n\n… [system context trimmed, ${text.length} chars total; a data wrapper was split and re-balanced at the cut] …\n\n`;
  if (maxChars <= plainMarker.length) return plainMarker.slice(0, Math.max(0, maxChars));

  const repairReserve = UNTRUSTED_BEGIN.length + UNTRUSTED_END.length + 16;
  const available = Math.max(0, maxChars - splitMarker.length - repairReserve);
  const headChars = Math.floor(available * 0.6);
  const tailChars = available - headChars;
  let head = text.slice(0, headChars);
  let tail = tailChars > 0 ? text.slice(-tailChars) : '';

  let split = false;
  if (countUnescaped(head, UNTRUSTED_BEGIN) > countUnescaped(head, UNTRUSTED_END)) {
    head += `\n${UNTRUSTED_END}`;
    split = true;
  }
  if (countFences(head) % 2 === 1) {
    head += '\n```';
    split = true;
  }
  if (countUnescaped(tail, UNTRUSTED_END) > countUnescaped(tail, UNTRUSTED_BEGIN)) {
    tail = `${UNTRUSTED_BEGIN}\n${tail}`;
    split = true;
  }
  if (countFences(tail) % 2 === 1) {
    tail = `\`\`\`\n${tail}`;
    split = true;
  }

  const marker = split ? splitMarker : plainMarker;
  const capped = `${head}${marker}${tail}`;
  return capped.length <= maxChars ? capped : capped.slice(0, maxChars);
}

/* ------------------------------------------------------------------ *
 * System-instruction accounting
 *
 * `trimMessagesToBudget()` only ever counted the message array, and
 * `capSystemInstruction()` only knew a global 80k ceiling. The system
 * instruction — repo map + retrieved chunks + up to 12k chars of the active
 * file — is billed against the same window as the history, so a request the
 * client believed was in budget could still come back as an opaque provider
 * error. `api/ai/_budget.ts` fixes the server side; this mirrors the same
 * arithmetic on the client so we never send a request we already know is too
 * big, and degrades the instruction instead of failing.
 * ------------------------------------------------------------------ */

import { scrubWorkspaceText } from './envSafety.js';
import { markUntrustedData } from './untrustedData.js';

/** Share of the input budget the system instruction may occupy (server parity). */
export const SYSTEM_INSTRUCTION_RATIO = 0.6;

/** How far a file excerpt may be shrunk before it is reduced to a notice. */
export const MIN_FILE_EXCERPT_CHARS = 1_200;

export type SystemDegradation = 'none' | 'chunks' | 'file' | 'truncated';

export interface SystemFileExcerpt {
  /** Already-formatted heading line, e.g. `Active file (src/App.tsx):`. */
  label: string;
  /** Optional relative/workspace path so code-aware redaction preserves code syntax. */
  path?: string;
  language: string;
  content: string;
  /** The most of the file this request wants to show. */
  maxChars: number;
}

/** The system instruction as structured parts, so it can be degraded piecewise. */
export interface SystemContext {
  /** Never dropped or shrunk: role, edit protocol, repo map, diagnostics. */
  core: string[];
  /** Heading written above the retrieved chunks, e.g. `RELEVANT CONTEXT (auto-retrieved):`. */
  chunkHeader: string;
  /**
   * Retrieved chunks, best first. When the window is tight these go away from
   * the tail — the weakest, last-added matches — before anything else.
   */
  chunks: string[];
  /** File excerpts shown verbatim; shrunk before the instruction is truncated. */
  files: SystemFileExcerpt[];
  /**
   * S05 manifest of the sources actually assembled for this request, so the
   * composer preview is the same data the payload was built from.
   */
  manifest?: ContextManifest;
}

export interface FittedSystemContext {
  text: string;
  degradation: SystemDegradation;
  droppedChunks: number;
  /** How many file excerpts had to be shortened. */
  shrunkFiles: number;
  budgetChars: number;
}

export interface ChatRequestFit {
  messages: BudgetedMessage[];
  systemInstruction: string | undefined;
  trimmed: number;
  trimmedChars: number;
  /** Which stages of the documented trim order were spent. */
  stages: TrimStage[];
  system: FittedSystemContext;
  /** True when the request cannot fit the window without cutting the newest ask
   * below its floor or breaking a wrapper/tool pair. The caller must fail
   * explicitly instead of sending an over-window request. */
  overflow: boolean;
  /** True when a message in the newest turn was shortened (not just older history). */
  newestTurnTrimmed: boolean;
}

/**
 * The instruction ceiling for a model: 60% of the input budget, floored so tiny
 * windows still get a usable prompt, never above the global 80k cap. The floor
 * is clamped to the input budget that actually remains after `extraInputChars`
 * (tool schemas + framing), so it can never exceed the real window.
 */
export function systemInstructionBudgetChars(contextWindow: number, maxOutput?: number, extraInputChars = 0): number {
  const inputBudget = messageBudgetChars(contextWindow, maxOutput, extraInputChars);
  const floor = Math.min(MIN_BUDGET_CHARS, inputBudget);
  const dynamicCeiling = Math.min(inputBudget, MAX_SYSTEM_INSTRUCTION_CHARS);
  return Math.min(
    dynamicCeiling,
    Math.max(floor, Math.floor(inputBudget * SYSTEM_INSTRUCTION_RATIO))
  );
}

function renderFile(excerpt: SystemFileExcerpt, content: string, truncated: boolean): string {
  const marker = truncated
    ? `\n… [${excerpt.label} trimmed to ${content.length} of ${excerpt.content.length} chars] …`
    : '';
  return markUntrustedData(
    `${excerpt.label}\n\`\`\`${excerpt.language}\n${content}${marker}\n\`\`\``,
    `workspace file excerpt (${excerpt.label.replace(/:$/, '')})`
  );
}

/**
 * Fits the system instruction into `maxChars` by degrading it in a fixed
 * priority order: weakest retrieval chunks first, then file excerpts (halved
 * down to a floor), and only as a last resort a hard truncation with a notice.
 * `extraInputChars` (tool schemas + framing) is subtracted from `maxChars` first
 * so the instruction shares the window with the rest of the serialized request.
 * Never throws and never returns something over budget.
 */
export function fitSystemContext(system: SystemContext, maxChars: number, extraInputChars = 0): FittedSystemContext {
  maxChars = Math.max(0, maxChars - Math.max(0, extraInputChars));
  const core = system.core.map((text) => scrubWorkspaceText(text)).filter((section) => section.trim().length > 0);
  let kept = system.chunks.map((text) => scrubWorkspaceText(text));
  const files = system.files.map((excerpt) => {
    const scrubbed = scrubWorkspaceText(excerpt.content, excerpt.path);
    return {
      excerpt,
      content: scrubbed.slice(0, excerpt.maxChars),
      // The excerpt as the caller asked for it, before any budget was applied.
      wanted: Math.min(scrubbed.length, excerpt.maxChars)
    };
  });

  const render = () => {
    const chunkSection = kept.length > 0 && system.chunkHeader
      ? [`${system.chunkHeader}\n${markUntrustedData(kept.join('\n\n'), 'auto-retrieved workspace file chunks')}`]
      : [];
    const fileSections = files.map((file) =>
      renderFile(file.excerpt, file.content, file.content.length < file.wanted)
    );
    return [...core, ...chunkSection, ...fileSections].join('\n\n');
  };

  const droppedChunks = () => system.chunks.length - kept.length;
  const shrunkFiles = () => files.filter((file) => file.content.length < file.wanted).length;

  let text = render();
  if (text.length <= maxChars) {
    return { text, degradation: 'none', droppedChunks: 0, shrunkFiles: shrunkFiles(), budgetChars: maxChars };
  }

  // 1. Drop the weakest chunks, one at a time, lowest-ranked (tail) first.
  while (kept.length > 0 && text.length > maxChars) {
    kept.pop();
    text = render();
  }
  if (text.length <= maxChars) {
    return {
      text,
      degradation: droppedChunks() > 0 ? 'chunks' : 'none',
      droppedChunks: droppedChunks(),
      shrunkFiles: shrunkFiles(),
      budgetChars: maxChars
    };
  }

  // 2. Shrink file excerpts, biggest first, halving down to the floor.
  let guard = 0;
  while (text.length > maxChars && guard < 40) {
    guard += 1;
    const shrinkable = files
      .filter((file) => file.content.length > MIN_FILE_EXCERPT_CHARS)
      .sort((a, b) => b.content.length - a.content.length);
    if (shrinkable.length === 0) break;
    shrinkable.forEach((file) => {
      file.content = file.content.slice(0, Math.max(MIN_FILE_EXCERPT_CHARS, Math.floor(file.content.length / 2)));
    });
    text = render();
  }
  if (text.length <= maxChars) {
    return {
      text,
      degradation: 'file',
      droppedChunks: droppedChunks(),
      shrunkFiles: shrunkFiles(),
      budgetChars: maxChars
    };
  }

  // 3. Last resort: hard truncation with an explicit in-prompt notice, so the
  //    model knows its context was cut rather than silently seeing less.
  const truncated = capSystemInstruction(
    `${text}\n\n[Context window limit reached — some workspace context was omitted from this message.]`,
    maxChars
  );
  return {
    text: truncated,
    degradation: 'truncated',
    droppedChunks: droppedChunks(),
    shrunkFiles: files.length,
    budgetChars: maxChars
  };
}

/**
 * The whole request, measured against the model's window: the instruction is
 * fitted first, then its tokens are subtracted from the window before the
 * history is trimmed. `extraInputChars` accounts for the rest of the serialized
 * request — tool schemas and result/request framing — so the full payload, not
 * just the messages, is budgeted. Same arithmetic as the server, run before send.
 */
export function fitChatRequest(options: {
  contextWindow: number;
  messages: BudgetedMessage[];
  system?: SystemContext;
  /** The model's per-response ceiling, from `resolveBudgetCapabilities`. */
  maxOutput?: number;
  /** Serialized input that is not a message: tool schemas + framing overhead. */
  extraInputChars?: number;
}): ChatRequestFit {
  const extra = Math.max(0, options.extraInputChars ?? 0);
  const systemCap = systemInstructionBudgetChars(options.contextWindow, options.maxOutput, extra);
  const system = options.system
    ? fitSystemContext(options.system, systemCap)
    : { text: '', degradation: 'none' as SystemDegradation, droppedChunks: 0, shrunkFiles: 0, budgetChars: systemCap };

  const systemTokens = system.text ? estimateTokens(system.text) : 0;
  // Clamp to the window that actually remains; a floor here could exceed a tiny
  // window and silently promise room the model does not have.
  const effectiveWindow = Math.max(0, options.contextWindow - systemTokens);
  const trimmed = trimMessagesToBudget(options.messages, effectiveWindow, options.maxOutput, extra);

  const historyTokens = trimmed.messages.reduce((sum, message) => sum + estimateTokens(message.content), 0);
  const requestTokens = systemTokens + historyTokens + Math.ceil(extra / CHARS_PER_TOKEN);
  const overflow = trimmed.overflow ||
    requestTokens + reservedOutputTokens(effectiveWindow, options.maxOutput) > options.contextWindow;

  return {
    messages: trimmed.messages,
    systemInstruction: system.text || undefined,
    trimmed: trimmed.trimmed,
    trimmedChars: trimmed.trimmedChars,
    stages: trimmed.stages,
    system,
    overflow,
    newestTurnTrimmed: trimmed.newestTurnTrimmed
  };
}

/** Non-blocking one-line summary of what had to be dropped, or null. An
 * impossible fit is reported as such, never dressed up as a successful trim. */
export function contextFitNotice(fit: ChatRequestFit, modelLabel?: string): string | null {
  const label = modelLabel ? ` for ${modelLabel}` : '';
  if (fit.overflow) {
    return `Context window is too small${label}: the current request cannot fit even after trimming. Send a smaller request or choose a model with a larger window.`;
  }
  const { degradation, droppedChunks, shrunkFiles } = fit.system;
  const parts: string[] = [];

  if (degradation === 'chunks' || degradation === 'file' || degradation === 'truncated') {
    if (droppedChunks > 0) parts.push(`${droppedChunks} retrieved chunk(s) dropped`);
    if (degradation === 'file' && shrunkFiles > 0) parts.push(`${shrunkFiles} file excerpt(s) shortened`);
    if (degradation === 'truncated') parts.push('workspace context truncated');
  }
  if (fit.trimmed > 0) {
    const stages = trimStageNote(fit.stages ?? []);
    if (fit.newestTurnTrimmed) {
      parts.push(stages ? `the current turn was shortened (${stages})` : 'the current turn was shortened');
    } else {
      parts.push(stages
        ? `${fit.trimmed} older message(s) shortened (${stages})`
        : `${fit.trimmed} older message(s) shortened`);
    }
  }
  if (parts.length === 0) return null;

  return `Context window is full${label}: ${parts.join(' + ')} to make room for the reply.`;
}
