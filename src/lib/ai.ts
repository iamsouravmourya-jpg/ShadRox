import { buildModelList, type ModelInfo, type ProviderId } from './providers';
import { createSseDecoder } from './sse';
import {
  aiderRetryMessage,
  DEFAULT_RETRY_SETTINGS,
  planRetry,
  RATE_LIMIT_MAX_ELAPSED_MS,
  REAL_RETRY_DEPS,
  type RetryClockDeps,
  type RetrySettings
} from './ai/backoff';
import {
  classifyFailure,
  EXCEPTION_INFO,
  parseRetryAfterSeconds,
  type ExInfo
} from './ai/retryPolicy';
import type { RefineMode } from './types';
import type { UsageSource } from './taskUsage';
import { flightRecorder } from './observability/flightRecorder';
import { hardCapChatHistory } from './agent/loopContext';

export type { UsageSource };

export interface ValidateKeyResult {
  latencyMs: number;
  models: ModelInfo[];
}

export interface ChatTurn {
  role: 'user' | 'assistant' | 'system';
  content: string;
  imageData?: string;
}

/** How much reasoning the upstream model should spend before answering. */
export type ThinkingLevel = 'low' | 'high';

export interface ChatToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface NativeToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface RefineModeMeta {
  id: RefineMode;
  label: string;
  /** Compact label for the segmented control. */
  short: string;
  hint: string;
  thinking: ThinkingLevel;
  /** `plan` is the only mode that must never emit file blocks. */
  writesFiles: boolean;
}

export const REFINE_MODES: RefineModeMeta[] = [
  {
    id: 'code',
    label: 'Code (Direct File Edits)',
    short: 'Code',
    hint: 'Direct code implementation — fast, concise, writes and patches files.',
    thinking: 'low',
    writesFiles: true
  },
  {
    id: 'plan',
    label: 'Plan (Read-only Architecture)',
    short: 'Plan',
    hint: 'System architecture and review only. AI will not modify files.',
    thinking: 'high',
    writesFiles: false
  },
  {
    id: 'complex',
    label: 'Complex (Deep Reasoning)',
    short: 'Complex',
    hint: 'Deep reasoning and multi-file architecture for complex logic.',
    thinking: 'high',
    writesFiles: true
  }
];

export function getRefineMode(mode: RefineMode): RefineModeMeta {
  return REFINE_MODES.find((entry) => entry.id === mode) || REFINE_MODES[0];
}

export interface StreamChatOptions {
  provider: ProviderId;
  model: string;
  apiKey?: string;
  /** Only for provider `custom`: the OpenAI-compatible endpoint to call. */
  baseUrl?: string;
  messages: ChatTurn[];
  systemInstruction?: string;
  temperature?: number;
  thinking?: ThinkingLevel;
  signal?: AbortSignal;
  /** Partial reply text from an interrupted stream, for resume-with-dedupe. */
  resumePrefix?: string;
  /** Optional provider-native function definitions; absent on ordinary chat requests. */
  toolDefinitions?: ChatToolDefinition[];
  /** Optional model context window from client discovery (for custom gateway models). */
  contextWindow?: number;
  /**
   * Retry/backoff overrides for this turn (aider's discipline, see
   * ./ai/backoff.ts). `now`/`sleep`/`rng`/`setTimer`/`clearTimer` are the test
   * seam — production never passes them.
   */
  retry?: Partial<RetrySettings> & Partial<RetryClockDeps> & { headerTimeoutMs?: number };
}

export const STREAM_HEADER_TIMEOUT_MS = 45_000;

export interface StreamPromptCacheInfo {
  mode?: string;
  prefixTokens?: number;
  prefixChars?: number;
  breakpoints?: number;
  markers?: number;
  prefixShare?: number;
}

export interface StreamDoneInfo {
  /** What the provider reported as the all-in total; the number shown in the UI. */
  tokens: number;
  /** Absent when the provider reported no split, which is not the same as zero. */
  inputTokens?: number;
  outputTokens?: number;
  /** Prompt-cache tokens reported by the provider, already included in inputTokens. */
  cachedInputTokens?: number;
  provider: ProviderId;
  model: string;
  tier: string;
  finishReason?: string | null;
  /** Milliseconds until the first delta/reasoning chunk arrived. */
  firstTokenMs?: number | null;
  durationMs?: number | null;
  promptCache?: StreamPromptCacheInfo | null;
  truncated?: boolean;
  servedModel?: string | null;
  usageSource?: UsageSource;
  incomplete?: boolean;
  /** Request features the server's fallback ladder had to drop to get the call
   * through (e.g. 'tools', 'reasoning_effort'). Absent when nothing was dropped. */
  droppedFeatures?: string[];
  attempts?: number;
}

export const MAX_STREAM_ATTEMPTS = 8;

/**
 * The retry notification hook — the port of aider's
 * `io.tool_warning(err_msg)` + `print(f"Retrying in {retry_delay:.1f} seconds...")`
 * from base_coder.py `send_messages`. Surfacing it is the host's call: App.tsx
 * owns the notice channel (`announce()`), so these are optional callbacks —
 * wiring `onRetry`/`onWarning` to `announce` in App is a one-line seam for the
 * UI owner, not a requirement for the retries to work.
 */
export interface StreamRetryNotice {
  /** The attempt that just failed (1-based). */
  attempt: number;
  maxAttempts: number;
  /** How long we will wait before the next attempt, after jitter/Retry-After. */
  delayMs: number;
  /** Aider's ExInfo class name, e.g. 'RateLimitError'. */
  reason: string;
  /** Human text equivalent to what aider printed. */
  message: string;
}

export interface StreamChatHandlers {
  onDelta: (text: string) => void;
  /** Model reasoning/thinking stream, when the provider exposes it. */
  onReasoning?: (text: string) => void;
  onToolCalls?: (calls: NativeToolCall[]) => void;
  onDone?: (info: StreamDoneInfo) => void;
  onError: (message: string) => void;
  /** Emitted before each backoff sleep — "Retrying in X seconds..." (aider). */
  onRetry?: (notice: StreamRetryNotice) => void;
  /**
   * Aider's tool_warning channel. Today: a mid-stream break that keeps the
   * partial reply — the turn is *not* destroyed, the user is warned instead.
   */
  onWarning?: (message: string) => void;
}

async function readJson(response: Response): Promise<any> {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/** Validates a BYOK key and returns every chat model that key can actually use. */
export async function validateProviderKey(
  provider: ProviderId,
  apiKey: string,
  baseUrl?: string
): Promise<ValidateKeyResult> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);

  let response: Response;
  try {
    response = await fetch('/api/byok/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ provider, apiKey, baseUrl: baseUrl || undefined })
    });
  } catch (error) {
    throw new Error(
      error instanceof DOMException && error.name === 'AbortError'
        ? 'Request timed out after 20 seconds. Please check your network and try again.'
        : 'Could not connect to API server. Ensure the server is running.'
    );
  } finally {
    window.clearTimeout(timeout);
  }

  const data = await readJson(response);

  if (!response.ok || !data?.ok) {
    if (response.ok && !data?.error) {
      throw new Error(
        `Unexpected server response (HTTP ${response.status}) from /api/byok/validate.`
      );
    }
    throw new Error(data?.error || `Failed to validate key (HTTP ${response.status}).`);
  }

  const rawModels: Array<{ id: string; contextWindow?: number }> = data.models || [];
  const contextWindows: Record<string, number> = {};
  rawModels.forEach((model) => {
    if (model.contextWindow) contextWindows[model.id] = model.contextWindow;
  });

  const models = buildModelList(
    provider,
    rawModels.map((model) => model.id),
    contextWindows
  );

  if (models.length === 0 && provider !== 'custom') {
    throw new Error('Key is valid, but no compatible chat models were returned.');
  }

  return { latencyMs: data.latencyMs ?? 0, models };
}

/**
 * Builds a stateful filter that strips an echoed partial reply from the start
 * of a resumed stream. The model is told not to repeat the prefix, but many
 * providers echo it anyway; we consume code points until the stream diverges
 * from the prefix, then pass everything through untouched.
 */
export function createPrefixStripper(prefix: string): (text: string) => string {
  const expected = Array.from(prefix);
  let cursor = 0;
  let matching = true;
  return (text: string) => {
    if (!matching) return text;
    let output = '';
    for (const char of text) {
      if (cursor < expected.length) {
        if (char === expected[cursor]) {
          cursor += 1;
          continue;
        }
        matching = false;
      }
      output += char;
    }
    return output;
  };
}

/** What to tell the user when even the extended rate-limit budget ran out. */
function rateLimitExhaustedHint(provider: ProviderId | undefined): string {
  if (provider === 'groq') {
    return ' Groq limits are per model and reset every minute — switching models in Settings usually continues immediately.';
  }
  if (provider === 'gemini') {
    return ' Gemini quotas reset per minute — wait a moment and retry, or switch models in Settings.';
  }
  return ' The endpoint rate-limited this key — wait a moment and retry, or switch the model or endpoint in Settings.';
}

/**
 * Streams a chat completion as normalised SSE events from /api/ai/chat.
 *
 * The retry discipline around this call is ported from aider — see
 * ./ai/backoff.ts (aider/models.py `simple_send_with_retries` + base_coder.py
 * `send_messages` retry loop, Apache-2.0) and ./ai/retryPolicy.ts
 * (aider/exceptions.py classification). Retryable failures — lost connections,
 * 429, 5xx, provider timeouts — re-issue the request after exponential backoff
 * that doubles from 0.125 s (aider's numbers), capped by aider's RETRY_TIMEOUT,
 * plus jitter, a retry count, a max-elapsed deadline, and respect for
 * `Retry-After` when the provider sends one.
 *
 * IDEMPOTENCY RULE (stricter than aider on purpose): a request body is replayed
 * only while nothing of the reply has reached this client — connection lost
 * before the first token. Once the model has produced any output, a mid-stream
 * break gets aider's end-of-reply treatment instead: the partial answer stays
 * on screen, the user is warned (`onWarning`), and the turn ends via `onError`
 * so the host can mark the reply resumable. We never silently re-spend a turn
 * the model already saw.
 */
export async function streamChat(options: StreamChatOptions, handlers: StreamChatHandlers): Promise<void> {
  const overrides = options.retry ?? {};
  const settings: RetrySettings = { ...DEFAULT_RETRY_SETTINGS };
  (Object.keys(DEFAULT_RETRY_SETTINGS) as (keyof RetrySettings)[]).forEach((key) => {
    const value = overrides[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) settings[key] = value;
  });
  settings.maxAttempts = Math.max(1, Math.min(settings.maxAttempts, MAX_STREAM_ATTEMPTS));
  const deps: RetryClockDeps = {
    now: overrides.now ?? REAL_RETRY_DEPS.now,
    sleep: overrides.sleep ?? REAL_RETRY_DEPS.sleep,
    rng: overrides.rng ?? REAL_RETRY_DEPS.rng,
    setTimer: overrides.setTimer ?? REAL_RETRY_DEPS.setTimer,
    clearTimer: overrides.clearTimer ?? REAL_RETRY_DEPS.clearTimer
  };

  const startedAt = deps.now();
  // aider's loop seeds `retry_delay = 0.125` and doubles it on every failure;
  // the carried value is always the un-jittered doubling.
  let previousDelayMs = settings.initialDelayMs;
  let attempt = 0;

  // Flight recorder: when the tool loop already owns a run, these events join
  // its trace; a standalone stream opens (and closes) a run of its own. The
  // recorder is fail-open — it can never break or block the stream.
  const trace: AttemptTrace = { stopReason: 'complete', sawDone: false, receivedOutput: false, startedAt: Date.now() };
  const ownsRun = flightRecorder.activeRunId() === null;
  if (ownsRun) flightRecorder.startRun({ kind: 'stream', label: `${options.provider}/${options.model}` });

  try {
    for (;;) {
      attempt += 1;
      const failure = await runStreamAttempt(options, handlers, deps, settings, attempt, trace);
      if (!failure) return;

      // A rate limit is a promise about when to come back, not a suggestion: it
      // gets the longer wall-clock budget so a provider-requested ~30-60 s wait
      // is actually served instead of dying on the default 30 s deadline.
      const attemptSettings: RetrySettings = failure.exInfo.name === 'RateLimitError'
        ? { ...settings, maxElapsedMs: Math.max(settings.maxElapsedMs, RATE_LIMIT_MAX_ELAPSED_MS) }
        : settings;
      const plan = planRetry({
        previousDelayMs,
        failedAttempt: attempt,
        elapsedMs: deps.now() - startedAt,
        retryAfterSeconds: failure.retryAfterSeconds,
        settings: attemptSettings,
        rng: deps.rng
      });
      if (plan.kind === 'exhausted') {
        const description = failure.exInfo.description ? ` ${failure.exInfo.description}` : '';
        const gaveUp = attempt > 1 ? ` Giving up after ${attempt} attempts.` : '';
        const hint = failure.exInfo.name === 'RateLimitError' ? rateLimitExhaustedHint(options.provider) : '';
        trace.stopReason = 'provider_error';
        flightRecorder.record('provider_error', {
          code: failure.exInfo.name,
          message: failure.message,
          exhausted: true,
          attempts: attempt
        });
        handlers.onError(`${failure.message}${description}${gaveUp}${hint}`);
        return;
      }

      flightRecorder.record('retry', {
        attempt,
        maxAttempts: settings.maxAttempts,
        delayMs: plan.delayMs,
        reason: failure.exInfo.name
      });
      handlers.onRetry?.({
        attempt,
        maxAttempts: settings.maxAttempts,
        delayMs: plan.delayMs,
        reason: failure.exInfo.name,
        message: aiderRetryMessage(failure.exInfo.description, plan.delayMs, attempt, settings.maxAttempts)
      });
      previousDelayMs = plan.nextDelayMs;
      if (await sleepUnlessAborted(plan.delayMs, options.signal, deps)) {
        trace.stopReason = 'aborted';
        return;
      }
    }
  } finally {
    if (ownsRun) flightRecorder.stopRun(trace.stopReason, { attempts: attempt });
  }
}

/** A retryable pre-first-token failure; `null` means the turn was terminal. */
interface RetryableFailure {
  exInfo: ExInfo;
  message: string;
  retryAfterSeconds: number | null;
}

/**
 * Mutable trace box shared by the retry loop and one attempt: the recorder's
 * stop reason and stream lifecycle facts, without changing what the attempt
 * returns or how the handlers behave.
 */
interface AttemptTrace {
  stopReason: string;
  sawDone: boolean;
  receivedOutput: boolean;
  startedAt: number;
}

/** Rough input size for the recorder: chars/4, flagged as an estimate. */
function estimateInputTokens(options: StreamChatOptions): number {
  const chars = (options.systemInstruction?.length ?? 0)
    + options.messages.reduce((total, turn) => total + turn.content.length + (turn.imageData?.length ?? 0), 0);
  return Math.ceil(chars / 4);
}

/**
 * One provider attempt, wrapped for the flight recorder: `model_request` goes
 * out before the fetch and `stream_end` is recorded on EVERY exit path via
 * finally. The attempt's own behaviour is unchanged.
 */
async function runStreamAttempt(
  options: StreamChatOptions,
  handlers: StreamChatHandlers,
  deps: RetryClockDeps,
  settings: RetrySettings,
  attempt: number,
  trace: AttemptTrace
): Promise<RetryableFailure | null> {
  trace.startedAt = Date.now();
  trace.sawDone = false;
  trace.receivedOutput = false;
  flightRecorder.record('model_request', {
    model: options.model,
    provider: options.provider,
    attempt,
    tokens_in: estimateInputTokens(options),
    tokens_in_estimated: true,
    tier: options.apiKey && options.apiKey.trim() ? 'byok' : 'shadrox'
  });
  try {
    return await runStreamAttemptCore(options, handlers, deps, settings, attempt, trace);
  } finally {
    flightRecorder.record('stream_end', {
      attempt,
      ms: Date.now() - trace.startedAt,
      sawDone: trace.sawDone,
      receivedOutput: trace.receivedOutput,
      outcome: trace.stopReason
    });
  }
}

/** Raised internally when the stream goes byte-silent past `idleTimeoutMs`. */
class StreamIdleTimeoutError extends Error {
  constructor() {
    super('stream-idle-timeout');
    this.name = 'StreamIdleTimeoutError';
  }
}

/**
 * Aider's "keep the partial, warn the user" behaviour for a broken stream —
 * adapted to ShadRox: App's error path already preserves the partial text and
 * offers Resume (see streamSnapshot.ts), so the warning tells the user that is
 * what happened instead of losing the turn.
 */
const PARTIAL_KEPT_WARNING =
  'Connection dropped mid-reply — the partial answer is kept, press Resume to continue from it.';

const UNCONFIRMED_EOF_WARNING =
  'The stream ended before the model confirmed completion — the partial answer is kept as incomplete.';

async function runStreamAttemptCore(
  options: StreamChatOptions,
  handlers: StreamChatHandlers,
  deps: RetryClockDeps,
  settings: RetrySettings,
  attempt: number,
  trace: AttemptTrace
): Promise<RetryableFailure | null> {
    const {
      provider,
      model,
      apiKey,
      baseUrl,
      messages,
      systemInstruction,
      temperature,
      thinking,
      signal,
      resumePrefix,
      toolDefinitions,
      contextWindow
    } = options;

  const resolvedTier = apiKey && apiKey.trim() ? 'byok' : 'shadrox';
  const rawHeaderTimeout = (options.retry as { headerTimeoutMs?: number } | undefined)?.headerTimeoutMs;
  const headerTimeoutMs = typeof rawHeaderTimeout === 'number' && Number.isFinite(rawHeaderTimeout) && rawHeaderTimeout >= 0
    ? rawHeaderTimeout
    : STREAM_HEADER_TIMEOUT_MS;

  const requestController = new AbortController();
  let headerTimedOut = false;
  const onCallerAbort = () => requestController.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });
  if (signal?.aborted) requestController.abort();
  const headerTimer = globalThis.setTimeout(() => {
    headerTimedOut = true;
    requestController.abort();
  }, headerTimeoutMs);

  const cleanupAbortListener = () => {
    signal?.removeEventListener('abort', onCallerAbort);
  };

  let response: Response;
  try {
    response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: requestController.signal,
      body: JSON.stringify({
        provider,
        model,
        apiKey,
        baseUrl: provider === 'custom' ? baseUrl : undefined,
        messages: hardCapChatHistory(messages),
        systemInstruction,
        temperature,
        thinking,
        resume: resumePrefix ? { prefix: resumePrefix } : undefined,
        toolDefinitions,
        contextWindow: typeof contextWindow === 'number' && Number.isFinite(contextWindow) ? contextWindow : undefined
      })
    });
  } catch (error) {
    cleanupAbortListener();
    if (signal?.aborted) {
      trace.stopReason = 'aborted';
      return null;
    }
    if (headerTimedOut) {
      flightRecorder.record('provider_error', { code: 'APIConnectionError', message: 'response header timeout', retryable: true, attempt });
      return {
        exInfo: EXCEPTION_INFO.APIConnectionError,
        message: 'Timed out waiting for response headers from the AI provider (45s).',
        retryAfterSeconds: null
      };
    }
    if (error instanceof TypeError) {
      // aider: litellm APIConnectionError, retryable. Safe to replay — the body
      // never produced a token, so there is nothing to duplicate.
      flightRecorder.record('provider_error', { code: 'APIConnectionError', message: 'fetch failed before a response', retryable: true, attempt });
      return {
        exInfo: EXCEPTION_INFO.APIConnectionError,
        message:
          'Could not reach the ShadRox AI service. Check your internet connection and try again.',
        retryAfterSeconds: null
      };
    }
    trace.stopReason = 'provider_error';
    flightRecorder.record('provider_error', {
      code: error instanceof Error && error.name === 'AbortError' ? 'AbortError' : 'FetchError',
      message: error instanceof Error ? error.message : 'Network error.',
      attempt
    });
    handlers.onError(
      error instanceof Error && error.name === 'AbortError'
        ? 'Generation stopped.'
        : error instanceof Error ? error.message : 'Network error.'
    );
    return null;
  } finally {
    globalThis.clearTimeout(headerTimer);
  }

  if (!response.ok) {
    const data = await readJson(response);
    const serverMessage: string | undefined =
      typeof data?.error === 'string' && data.error ? data.error : undefined;
    const exInfo = classifyFailure(response.status, serverMessage);
    const message = (serverMessage || `Request failed (HTTP ${response.status}).`)
      .replace(/(?:sk|pk|ghp|github_pat|glpat|xox[baprs]-)[A-Za-z0-9._-]+/gi, '[redacted credential]')
      .slice(0, 500);
    flightRecorder.record('provider_error', { code: exInfo.name, status: response.status, message, retryable: exInfo.retry, attempt });
    if (exInfo.retry) {
      return {
        exInfo,
        message,
        retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('retry-after'))
      };
    }
    trace.stopReason = 'provider_error';
    handlers.onError(message);
    return null;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    trace.stopReason = 'provider_error';
    flightRecorder.record('provider_error', { code: 'NoStream', message: 'Stream unavailable.', attempt });
    handlers.onError('Stream unavailable.');
    return null;
  }
  flightRecorder.record('stream_start', { attempt, status: response.status });

  const textDecoder = new TextDecoder();
  let streamError: string | null = null;
  let sawDone = false;
  let receivedOutput = false;
  /** First output of the attempt: one recorder event, then never again. */
  const markOutput = (kind: string): void => {
    if (receivedOutput) return;
    receivedOutput = true;
    trace.receivedOutput = true;
    flightRecorder.record('stream_first_token', { ms: Date.now() - trace.startedAt, kind, attempt });
  };
  const stripPrefix = resumePrefix ? createPrefixStripper(resumePrefix) : null;

  const decoder = createSseDecoder(({ data }) => {
    if (!data || data === '[DONE]' || sawDone) return;

    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (!event || typeof event !== 'object') return;

    if (event.type === 'delta' && typeof event.text === 'string') {
      markOutput('delta');
      handlers.onDelta(stripPrefix ? stripPrefix(event.text) : event.text);
    } else if (event.type === 'reasoning' && typeof event.text === 'string') {
      markOutput('reasoning');
      handlers.onReasoning?.(event.text);
    } else if (event.type === 'tool_calls' && Array.isArray(event.calls)) {
      const calls = event.calls.filter((call: unknown): call is NativeToolCall =>
        Boolean(call && typeof call === 'object' &&
          typeof (call as NativeToolCall).id === 'string' &&
          typeof (call as NativeToolCall).name === 'string' &&
          typeof (call as NativeToolCall).arguments === 'string')
      );
      if (calls.length > 0) {
        markOutput('tool_calls');
        handlers.onToolCalls?.(calls);
      }
    } else if (event.type === 'done') {
      sawDone = true;
      trace.sawDone = true;
      const finishReason = typeof event.finishReason === 'string' ? event.finishReason : null;
      // A reply the provider cut at its output limit is NOT a completed turn:
      // surface it on the existing incomplete flag so the host can mark the
      // attempt honestly instead of selling the truncation as a clean answer.
      const lengthCut = isLengthFinishReason(finishReason);
      flightRecorder.record('usage', {
        tokens: typeof event.tokens === 'number' ? event.tokens : 0,
        inputTokens: typeof event.inputTokens === 'number' ? event.inputTokens : null,
        outputTokens: typeof event.outputTokens === 'number' ? event.outputTokens : null,
        cachedInputTokens: typeof event.cachedInputTokens === 'number' ? event.cachedInputTokens : null,
        usageSource: readUsageSource(event.usageSource) ?? 'unknown',
        finishReason,
        truncated: typeof event.truncated === 'boolean' ? event.truncated : lengthCut,
        servedModel: readServedModel(event.servedModel) ?? null,
        attempt
      });
      handlers.onDone?.({
        tokens: event.tokens ?? 0,
        inputTokens: typeof event.inputTokens === 'number' ? event.inputTokens : undefined,
        outputTokens: typeof event.outputTokens === 'number' ? event.outputTokens : undefined,
        cachedInputTokens: typeof event.cachedInputTokens === 'number' ? event.cachedInputTokens : undefined,
        provider: event.provider ?? provider,
        model: event.model ?? model,
        tier: event.tier ?? resolvedTier,
        finishReason,
        firstTokenMs: typeof event.firstTokenMs === 'number' ? event.firstTokenMs : null,
        durationMs: typeof event.durationMs === 'number' ? event.durationMs : null,
        promptCache: readPromptCache(event.promptCache),
        truncated: typeof event.truncated === 'boolean' ? event.truncated : undefined,
        servedModel: readServedModel(event.servedModel),
        usageSource: readUsageSource(event.usageSource),
        incomplete: lengthCut ? true : undefined,
        droppedFeatures: readDroppedFeatures(event.droppedFeatures),
        attempts: attempt
      });
    } else if (event.type === 'error') {
      streamError = event.message || 'AI generation failed.';
    }
  });

  try {
    while (!sawDone) {
      const { done, value } = await readWithinIdleWindow(reader, deps, settings.idleTimeoutMs);
      if (done) break;
      decoder.push(textDecoder.decode(value, { stream: true }));
    }
    if (!sawDone) decoder.flush();
  } catch (error) {
    await cancelQuietly(reader);
    if (sawDone) return null;
    if (signal?.aborted) {
      trace.stopReason = 'aborted';
      return null;
    }

    if (error instanceof StreamIdleTimeoutError) {
      const message = 'The AI stream went silent before it finished.';
      if (receivedOutput) {
        // aider partial + warning: the mid-stream timeout is NOT replayed.
        trace.stopReason = 'provider_error';
        flightRecorder.record('provider_error', { code: 'Timeout', message, partial: true, attempt });
        handlers.onWarning?.(PARTIAL_KEPT_WARNING);
        handlers.onError(message);
        return null;
      }
      // aider: Timeout — "The API provider timed out without returning a
      // response. They may be down or overloaded." Retryable, replay-safe.
      flightRecorder.record('provider_error', { code: 'Timeout', message, retryable: true, attempt });
      return { exInfo: EXCEPTION_INFO.Timeout, message, retryAfterSeconds: null };
    }

    if (error instanceof Error && error.name === 'AbortError') {
      trace.stopReason = 'aborted';
      handlers.onError('Generation stopped.');
      return null;
    }

    if (receivedOutput) {
      trace.stopReason = 'provider_error';
      flightRecorder.record('provider_error', { code: 'StreamInterrupted', message: 'The AI stream was interrupted before it finished.', partial: true, attempt });
      handlers.onWarning?.(PARTIAL_KEPT_WARNING);
      handlers.onError('The AI stream was interrupted before it finished.');
      return null;
    }
    // Connection lost before the first token: nothing reached the UI, so a
    // replay duplicates no work and no output.
    flightRecorder.record('provider_error', { code: 'APIConnectionError', message: 'The AI stream was interrupted before it finished.', retryable: true, attempt });
    return {
      exInfo: EXCEPTION_INFO.APIConnectionError,
      message: 'The AI stream was interrupted before it finished.',
      retryAfterSeconds: null
    };
  }

  if (sawDone) await cancelQuietly(reader);
  cleanupAbortListener();

  if (signal?.aborted) {
    trace.stopReason = 'aborted';
    return null;
  }

  if (streamError) {
    const exInfo = classifyFailure(null, streamError);
    const shouldRetry = exInfo.retry && !receivedOutput && exInfo.name !== 'RateLimitError';
    flightRecorder.record('provider_error', { code: exInfo.name, message: streamError, retryable: shouldRetry, partial: receivedOutput, attempt });
    if (shouldRetry) {
      return { exInfo, message: streamError, retryAfterSeconds: null };
    }
    trace.stopReason = 'provider_error';
    if (exInfo.retry && receivedOutput) {
      handlers.onWarning?.(PARTIAL_KEPT_WARNING);
    }
    handlers.onError(streamError);
    return null;
  }

  if (sawDone) return null;

  if (receivedOutput) {
    handlers.onWarning?.(UNCONFIRMED_EOF_WARNING);
    handlers.onDone?.({
      tokens: 0,
      provider,
      model,
      tier: resolvedTier,
      finishReason: 'stream-ended',
      incomplete: true,
      usageSource: 'unknown',
      attempts: attempt
    });
  } else {
    trace.stopReason = 'provider_error';
    flightRecorder.record('provider_error', { code: 'EmptyResponse', message: 'The model returned an empty response.', attempt });
    handlers.onError('The model returned an empty response.');
  }
  return null;
}

function readPromptCache(value: unknown): StreamPromptCacheInfo | null | undefined {
  if (value === null) return null;
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as StreamPromptCacheInfo;
  return undefined;
}

/** Provider finish reasons that mean the reply was cut at an output limit:
 * 'length' (OpenAI/Groq/custom) and 'MAX_TOKENS' (Gemini). */
function isLengthFinishReason(reason: string | null): boolean {
  return reason !== null && /^(length|max_tokens)$/i.test(reason);
}

function readDroppedFeatures(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const features = value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  return features.length > 0 ? features : undefined;
}

function readServedModel(value: unknown): string | null | undefined {
  if (typeof value === 'string') return value;
  if (value === null) return null;
  return undefined;
}

function readUsageSource(value: unknown): UsageSource | undefined {
  return value === 'provider' || value === 'estimated' || value === 'unknown' ? value : undefined;
}

/**
 * ADAPTATION (ShadRox): the "mid-stream hang" the retry loop needs to see.
 * A provider that stops sending bytes never throws on its own, so each read is
 * raced against an idle window. On expiry the attempt dies as a `Timeout`
 * (aider's class), which the loop replays before the first token and warns-
 * about-keeps after it.
 */
async function readWithinIdleWindow(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deps: RetryClockDeps,
  idleTimeoutMs: number
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (idleTimeoutMs <= 0) return reader.read();
  return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    let settled = false;
    const timer = deps.setTimer(() => {
      if (settled) return;
      settled = true;
      reject(new StreamIdleTimeoutError());
    }, idleTimeoutMs);
    reader.read().then(
      (result) => {
        if (settled) return;
        settled = true;
        deps.clearTimer(timer);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        deps.clearTimer(timer);
        reject(error);
      }
    );
  });
}

async function cancelQuietly(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await reader.cancel();
  } catch {
    /* the stream is already dead */
  }
  try {
    reader.releaseLock();
  } catch {
    /* nothing to release */
  }
}

/** Backoff sleep that cuts short the moment the user stops the generation. */
async function sleepUnlessAborted(
  ms: number,
  signal: AbortSignal | undefined,
  deps: RetryClockDeps
): Promise<boolean> {
  if (signal?.aborted) return true;
  if (!signal) {
    await deps.sleep(ms);
    return false;
  }
  let listener: (() => void) | null = null;
  const aborted = new Promise<'aborted'>((resolve) => {
    listener = () => resolve('aborted');
    signal.addEventListener('abort', listener, { once: true });
  });
  const winner = await Promise.race([deps.sleep(ms).then(() => 'slept' as const), aborted]);
  if (listener) signal.removeEventListener('abort', listener);
  return winner === 'aborted';
}

export interface RefinedPrompt {
  detectedLanguage: string;
  translatedText: string;
  intent: string;
  refinedPrompt: string;
  provider?: string;
  model?: string;
  servedModel?: string | null;
  tier?: string;
  tokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  usageSource?: UsageSource;
  durationMs?: number | null;
}

function readRefineUsage(data: any): Partial<RefinedPrompt> {
  const usage: Partial<RefinedPrompt> = {};
  if (typeof data?.provider === 'string' && data.provider) usage.provider = data.provider;
  if (typeof data?.model === 'string' && data.model) usage.model = data.model;
  if (typeof data?.tier === 'string' && data.tier) usage.tier = data.tier;
  const servedModel = readServedModel(data?.servedModel);
  if (servedModel !== undefined) usage.servedModel = servedModel;
  const usageSource = readUsageSource(data?.usageSource);
  if (usageSource !== undefined) usage.usageSource = usageSource;
  (['tokens', 'inputTokens', 'outputTokens', 'cachedInputTokens', 'durationMs'] as const).forEach((key) => {
    const value = data?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
  });
  if (data?.durationMs === null) usage.durationMs = null;
  return usage;
}

/** Language -> English -> intent -> structured prompt pipeline. */
export async function refinePrompt(options: {
  rawPrompt: string;
  geminiKey?: string;
  groqKey?: string;
  customKey?: string;
  baseUrl?: string;
  /** Needed when `provider` is custom — this route has no model of its own there. */
  model?: string;
  provider: ProviderId;
  contextInfo: string;
  mode?: RefineMode;
}): Promise<RefinedPrompt> {
  const activeKey =
    options.provider === 'gemini'
      ? options.geminiKey
      : options.provider === 'groq'
        ? options.groqKey
        : options.customKey;
  const body: Record<string, unknown> = {
    rawPrompt: options.rawPrompt,
    provider: options.provider,
    contextInfo: options.contextInfo,
    mode: options.mode,
    model: options.model,
    baseUrl: options.provider === 'custom' ? options.baseUrl : undefined
  };
  if (activeKey) {
    body.apiKeyByProvider = { [options.provider]: activeKey };
  }

  const response = await fetch('/api/prompt/refine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'Prompt refine failed.');
  }
  const refined = data as RefinedPrompt;
  return {
    detectedLanguage: refined.detectedLanguage,
    translatedText: refined.translatedText,
    intent: refined.intent,
    refinedPrompt: refined.refinedPrompt,
    ...readRefineUsage(data)
  };
}
