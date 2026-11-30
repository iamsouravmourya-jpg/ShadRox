import { classifyCommandFailure } from '../autoFix';
import type { CommandFailureClassification } from '../autoFix';
import { detectInteractivePrompt, ShellIntegrationParser, stripTerminalAnsi } from './shellIntegration';
import type { StructuredTerminalState } from './shellIntegration';

/**
 * How long a running command may stay silent before ShadRox calls it hung.
 * Twenty seconds is the point where "slow" and "stuck" stop being guesswork:
 * builds and test suites stream output far more often than that, while a command
 * waiting on a prompt or a deadlocked subprocess says nothing at all.
 */
export const DEFAULT_HUNG_THRESHOLD_SECONDS = 20;
export const MIN_HUNG_THRESHOLD_SECONDS = 5;
export const MAX_HUNG_THRESHOLD_SECONDS = 900;
export const HUNG_THRESHOLD_CHOICES = [10, 20, 30, 60, 120] as const;
export const HUNG_THRESHOLD_STORAGE_KEY = 'shadrox.terminal.hungSeconds';
/**
 * Silence while a command runs is what an interactive prompt looks like, but a
 * compiling build is silent for seconds at a time too. Ten seconds keeps
 * "awaiting input" from inviting an answer into a busy stdin.
 */
export const DEFAULT_AWAITING_INPUT_SECONDS = 10;
/** Long enough for a prompt echo/exit marker, short enough to keep tool calls responsive. */
export const DEFAULT_STATE_CHANGE_WAIT_MS = 250;
const MAX_STATE_CHANGE_WAIT_MS = 5_000;
/** Raw pty bytes kept per session so the agent can read interactive prompts. */
const RAW_TAIL_LIMIT = 8000;

export interface TerminalSettingStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface TerminalStateSummary {
  activeSessionId: string | null;
  activeCwd: string;
  isExecuting: boolean;
  activeCommand: string | null;
  lastExitCode: number | null;
  /** Seconds since the running command last printed anything (0 when idle). */
  hungSeconds: number;
  /** Configurable threshold `hungSeconds` is measured against. */
  hungThresholdSeconds: number;
  isHung: boolean;
  /** Seconds left before the running command trips the threshold (0 when hung/idle). */
  secondsToHung: number;
  /** A command is running and quiet enough that it may be waiting on stdin. */
  awaitingInput: boolean;
  /** aider-style classification of the last non-zero command, or null. */
  lastFailure: CommandFailureClassification | null;
}

interface RunTracking {
  /** Bumped by every command execution so a notice can fire at most once per run. */
  epoch: number;
  notified: boolean;
}

function clampHungThreshold(value: unknown): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return DEFAULT_HUNG_THRESHOLD_SECONDS;
  const rounded = Math.round(seconds);
  if (rounded < MIN_HUNG_THRESHOLD_SECONDS) return MIN_HUNG_THRESHOLD_SECONDS;
  if (rounded > MAX_HUNG_THRESHOLD_SECONDS) return MAX_HUNG_THRESHOLD_SECONDS;
  return rounded;
}

export function readHungThresholdSetting(
  storage: TerminalSettingStorage | null | undefined,
  fallback: number = DEFAULT_HUNG_THRESHOLD_SECONDS
): number {
  if (!storage) return clampHungThreshold(fallback);
  try {
    const raw = storage.getItem(HUNG_THRESHOLD_STORAGE_KEY);
    if (raw === null) return clampHungThreshold(fallback);
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return clampHungThreshold(fallback);
    return clampHungThreshold(parsed);
  } catch {
    return clampHungThreshold(fallback);
  }
}

export function writeHungThresholdSetting(storage: TerminalSettingStorage | null | undefined, seconds: number): void {
  if (!storage) return;
  try {
    storage.setItem(HUNG_THRESHOLD_STORAGE_KEY, String(clampHungThreshold(seconds)));
  } catch {
    // Private-mode or full-quota storage is not worth surfacing.
  }
}

class TerminalStateManager {
  private parsers = new Map<string, ShellIntegrationParser>();
  private runs = new Map<string, RunTracking>();
  private rawTails = new Map<string, string>();
  private sessionRevisions = new Map<string, number>();
  private changeWaiters = new Set<() => void>();
  private revision = 0;
  private activeSessionId: string | null = null;
  private hungThresholdSeconds = DEFAULT_HUNG_THRESHOLD_SECONDS;

  /** Global revision with no argument; per-session revision when one is named. */
  public getRevision(sessionId?: string | null): number {
    if (sessionId === undefined) return this.revision;
    if (!sessionId) return 0;
    return this.sessionRevisions.get(sessionId) ?? 0;
  }

  private touch(sessionId: string): void {
    this.revision += 1;
    this.sessionRevisions.set(sessionId, this.revision);
    for (const notify of [...this.changeWaiters]) notify();
  }

  /** Resolve on this session's next output/lifecycle change, never on an assumed exit. */
  public waitForChange(sessionId: string, sinceRevision: number, timeoutMs = DEFAULT_STATE_CHANGE_WAIT_MS): Promise<boolean> {
    if (!this.hasSession(sessionId)) return Promise.resolve(false);
    if (this.getRevision(sessionId) !== sinceRevision) return Promise.resolve(true);
    const requested = Number(timeoutMs);
    const bounded = Number.isFinite(requested) ? Math.min(MAX_STATE_CHANGE_WAIT_MS, Math.max(0, requested)) : 0;
    if (bounded === 0) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (changed: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        this.changeWaiters.delete(check);
        resolve(changed);
      };
      const check = () => {
        if (!this.hasSession(sessionId)) finish(false);
        else if (this.getRevision(sessionId) !== sinceRevision) finish(true);
      };
      this.changeWaiters.add(check);
      timer = setTimeout(() => finish(false), bounded);
      check();
    });
  }

  public getOrCreateParser(sessionId: string, initialCwd: string = ''): ShellIntegrationParser {
    let parser = this.parsers.get(sessionId);
    if (!parser) {
      parser = new ShellIntegrationParser(sessionId, initialCwd);
      this.parsers.set(sessionId, parser);
      this.touch(sessionId);
    }
    return parser;
  }

  public setActiveSession(sessionId: string | null): void {
    this.activeSessionId = sessionId;
  }

  public feed(sessionId: string, chunk: string): string {
    const parser = this.getOrCreateParser(sessionId);
    const { cleanText, events } = parser.feed(chunk);
    for (const event of events) this.trackEvent(sessionId, event.type);
    // Clear the previous command's prompt while retaining this chunk's bytes.
    if (events.some((event) => event.type === 'command-executed')) this.rawTails.delete(sessionId);
    if (chunk) {
      const tail = (this.rawTails.get(sessionId) ?? '') + chunk;
      this.rawTails.set(sessionId, tail.length > RAW_TAIL_LIMIT ? tail.slice(tail.length - RAW_TAIL_LIMIT) : tail);
      this.touch(sessionId);
    }
    return cleanText;
  }

  /**
   * Raw recent pty bytes, ANSI-stripped. The shell-integration parser holds back
   * unterminated ESC tails, so an interactive prompt is only readable here.
   */
  public getOutputTail(sessionId: string | null, maxChars = 1600): string {
    if (!sessionId) return '';
    const raw = this.rawTails.get(sessionId) ?? '';
    const plain = stripTerminalAnsi(raw);
    return plain.length > maxChars ? plain.slice(plain.length - maxChars) : plain;
  }

  /**
   * A hung notice belongs to one command execution, not to the clock: every tick
   * would otherwise re-print it. `command-executed` opens a new run, `D`/prompt
   * close it and let the next run notify again.
   */
  private trackEvent(sessionId: string, type: string): void {
    if (type !== 'command-executed' && type !== 'command-finished' && type !== 'prompt-start') return;
    const current = this.runs.get(sessionId) ?? { epoch: 0, notified: false };
    if (type === 'command-executed') {
      this.runs.set(sessionId, { epoch: current.epoch + 1, notified: false });
      return;
    }
    this.runs.set(sessionId, { epoch: current.epoch, notified: false });
  }

  public getSessionState(sessionId: string): StructuredTerminalState | null {
    const parser = this.parsers.get(sessionId);
    return parser ? parser.getState() : null;
  }

  /** Reset a reused tab key without leaving the previous shell's prompt behind. */
  public resetSession(sessionId: string, cwd = ''): void {
    const parser = this.parsers.get(sessionId);
    if (!parser) return;
    parser.reset(cwd);
    this.runs.delete(sessionId);
    this.rawTails.delete(sessionId);
    this.touch(sessionId);
  }

  private hasDetectedPrompt(sessionId: string, state: Readonly<StructuredTerminalState>): boolean {
    return state.isExecuting && detectInteractivePrompt(this.getOutputTail(sessionId, RAW_TAIL_LIMIT));
  }

  public hasSession(sessionId: string): boolean {
    return this.parsers.has(sessionId);
  }

  public getHungThresholdSeconds(): number {
    return this.hungThresholdSeconds;
  }

  public setHungThresholdSeconds(seconds: number): number {
    this.hungThresholdSeconds = clampHungThreshold(seconds);
    return this.hungThresholdSeconds;
  }

  public isSessionHung(sessionId: string, now: number = Date.now()): boolean {
    const parser = this.parsers.get(sessionId);
    if (!parser) return false;
    const state = parser.getState();
    return state.isExecuting
      && !this.hasDetectedPrompt(sessionId, state)
      && parser.getHungSeconds(now) >= this.hungThresholdSeconds;
  }

  /**
   * True once per hung command execution; the second call for the same run
   * returns false even if the silence keeps growing.
   */
  public consumeHungNotice(sessionId: string, now: number = Date.now()): boolean {
    if (!this.isSessionHung(sessionId, now)) return false;
    const run = this.runs.get(sessionId);
    if (!run || run.notified) return false;
    run.notified = true;
    return true;
  }

  public getSummary(now: number = Date.now()): TerminalStateSummary {
    const parser = this.activeSessionId ? this.parsers.get(this.activeSessionId) : undefined;
    if (!this.activeSessionId || !parser) {
      return this.emptySummary(this.activeSessionId, parser);
    }
    return this.summaryFor(this.activeSessionId, parser, now);
  }

  /**
   * Summary for one named tab. The panel renders from a tab it picked itself, and
   * `activeSessionId` only catches up in an effect, so it must not read the active
   * session for the numbers it shows.
   */
  public getSummaryFor(sessionId: string | null, now: number = Date.now()): TerminalStateSummary {
    const parser = sessionId ? this.parsers.get(sessionId) : undefined;
    if (!sessionId || !parser) return this.emptySummary(sessionId, parser);
    return this.summaryFor(sessionId, parser, now);
  }

  /** Every live session, oldest first; used by the stdin injection gate. */
  public getSessionIds(): string[] {
    return Array.from(this.parsers.keys());
  }

  public getSummaries(now: number = Date.now()): TerminalStateSummary[] {
    return this.getSessionIds().map((sessionId) => this.summaryFor(sessionId, this.getOrCreateParser(sessionId), now));
  }

  private emptySummary(activeSessionId: string | null, parser?: ShellIntegrationParser): TerminalStateSummary {
    return {
      activeSessionId,
      activeCwd: parser?.getState().cwd ?? '',
      isExecuting: false,
      activeCommand: null,
      lastExitCode: null,
      hungSeconds: 0,
      hungThresholdSeconds: this.hungThresholdSeconds,
      isHung: false,
      secondsToHung: 0,
      awaitingInput: false,
      lastFailure: null
    };
  }

  private summaryFor(sessionId: string, parser: ShellIntegrationParser, now: number): TerminalStateSummary {
    const state = parser.getState();
    const hungSeconds = state.isExecuting ? parser.getHungSeconds(now) : 0;
    const promptDetected = this.hasDetectedPrompt(sessionId, state);
    const isHung = state.isExecuting && !promptDetected && hungSeconds >= this.hungThresholdSeconds;
    const last = state.lastCommand;
    const exitCode = last?.exitCode ?? null;
    const failed = Boolean(last) && exitCode !== null && exitCode !== 0;

    return {
      activeSessionId: sessionId,
      activeCwd: state.cwd,
      isExecuting: state.isExecuting,
      activeCommand: state.currentCommand,
      lastExitCode: exitCode,
      hungSeconds,
      hungThresholdSeconds: this.hungThresholdSeconds,
      isHung,
      secondsToHung: isHung ? 0 : Math.max(0, this.hungThresholdSeconds - hungSeconds),
      awaitingInput: state.isExecuting && (promptDetected || (!isHung && hungSeconds >= DEFAULT_AWAITING_INPUT_SECONDS)),
      lastFailure: failed
        ? classifyCommandFailure({
            command: last?.command ?? '',
            exitCode,
            stdout: last?.outputTail ?? '',
            stderr: ''
          })
        : null
    };
  }

  public dropSession(sessionId: string): void {
    const existed = this.parsers.has(sessionId) || this.runs.has(sessionId) || this.rawTails.has(sessionId);
    this.parsers.delete(sessionId);
    this.runs.delete(sessionId);
    this.rawTails.delete(sessionId);
    this.sessionRevisions.delete(sessionId);
    if (existed) {
      this.revision += 1;
      for (const notify of [...this.changeWaiters]) notify();
    }
    if (this.activeSessionId === sessionId) {
      const next = this.parsers.keys().next();
      this.activeSessionId = next.done ? null : next.value;
    }
  }

  public clearAll(): void {
    this.parsers.clear();
    this.runs.clear();
    this.rawTails.clear();
    this.sessionRevisions.clear();
    this.activeSessionId = null;
    // Keep the global counter monotonic while waking waits with no live session.
    this.revision += 1;
    for (const notify of [...this.changeWaiters]) notify();
  }
}

export const terminalStateManager = new TerminalStateManager();
