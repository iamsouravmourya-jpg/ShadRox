/**
 * Per-turn state the tool loop and the tools share: what was read, what was
 * changed, and what verified the change.
 *
 * The registry is keyed by workspace id and lives only for one `runToolRounds`
 * call. `beginTurn` replaces any stale entry (a crashed turn must not leak its
 * read-set into the next one) and `endTurn` removes it, so a direct `runTool`
 * call outside a loop keeps the legacy unguarded behaviour.
 *
 * Everything here is pure data — no bridge, no disk — so the read-before-write
 * gate, the forced-verify gate and the docs-only exemption can be unit-tested
 * without a workspace.
 */

import { dedupePaths, hasTrackedPath } from '../paths';
import type { DiagnosticLine } from '../autonomy/types';
import type { GateReport } from '../behavior/verificationGates';

export type VerificationKind = 'verify' | 'problems' | 'command';

export interface VerificationRecord {
  kind: VerificationKind;
  /** Whether the check itself passed; a failed check still counts as RAN. */
  ok: boolean;
  /** Paths the check covered; empty means the whole project. */
  paths: string[];
  /** Monotonic sequence shared with mutations, so "after the last write" is decidable. */
  seq: number;
  detail: string;
  /** Full Gates 0-6 verdict when evaluated for this check. */
  gateReport?: GateReport;
}

export interface AgentTurnState {
  workspaceId: string;
  userAsk: string;
  startedAt: number;
  /** Paths read this turn (a failed read never lands here). */
  reads: Set<string>;
  /** Content fingerprint of the last read, for the unchanged re-read note. */
  readHashes: Map<string, string>;
  /** Paths written or deleted this turn. */
  changed: Set<string>;
  /** Paths this turn created (a rollback deletes them again). */
  created: Set<string>;
  /** Mutations whose paths are unknown (run_command, MCP): conservative count. */
  unknownWrites: number;
  /** Shared clock for mutations and verifications. */
  seq: number;
  /** Seq of the last mutation; a verification must land after it. */
  lastMutationSeq: number;
  verifications: VerificationRecord[];
  /** Pre-task diagnostics baseline captured in memory before edits land (null if uncaptured). */
  baselineDiagnostics: DiagnosticLine[] | null;
  /** True once this turn already attempted or captured a diagnostics baseline. */
  baselineAttempted: boolean;
  /** Most recent post-change diagnostics observed during this turn. */
  lastPostDiagnostics: DiagnosticLine[] | null;
  /** True when `lastPostDiagnostics` reflects a full-workspace scan rather than a scoped subset. */
  lastPostDiagnosticsFull: boolean;
  /** Checkpoint taken before the turn's first write, if one could be made. */
  checkpointId: string | null;
  /** Pre-image paths already merged into the turn checkpoint. */
  checkpointPaths: Set<string>;
  scaffoldIntent: boolean;
  addPageIntent: boolean;
  scaffoldNudged: boolean;
  addPageNudged: boolean;
  previewNudged: boolean;
  previewVerified: boolean;
  /** Monotonic token identifying this specific turn instance for per-turn caches. */
  turnToken: number;
}

const turns = new Map<string, AgentTurnState>();
let nextTurnToken = 1;

/**
 * Session-level read cache: workspaceId+path -> FNV-1a content hash of the last
 * read. A file read in a prior turn whose on-disk hash is unchanged satisfies
 * read-before-write without a fresh read, so follow-up turns and 429 retries do
 * not re-read identical bytes. Lives for the whole session (not one turn) and is
 * cleared only by `clearSessionReads` (tests / explicit reset).
 */
const sessionVerifiedReads = new Map<string, string>();
/** Session-level diagnostics baseline cache keyed by workspaceId. */
const sessionBaselineDiagnostics = new Map<string, DiagnosticLine[]>();

function cloneDiagnostics(diagnostics: readonly DiagnosticLine[]): DiagnosticLine[] {
  return diagnostics.map((entry) => ({ ...entry }));
}

function sessionReadKey(workspaceId: string, path: string): string {
  return `${workspaceId}\u0000${path}`;
}

export function noteSessionRead(workspaceId: string, path: string, contentHash: string): void {
  if (!contentHash) return;
  sessionVerifiedReads.set(sessionReadKey(workspaceId, path), contentHash);
}

export function sessionReadHash(workspaceId: string, path: string): string | undefined {
  return sessionVerifiedReads.get(sessionReadKey(workspaceId, path));
}

/** True when the file was read before and its current hash matches that read. */
export function isSessionReadFresh(workspaceId: string, path: string, currentHash: string): boolean {
  if (!currentHash) return false;
  return sessionVerifiedReads.get(sessionReadKey(workspaceId, path)) === currentHash;
}

/** Test seam / explicit reset: drop session read hashes (optionally one workspace). */
export function clearSessionReads(workspaceId?: string): void {
  if (workspaceId === undefined) {
    sessionVerifiedReads.clear();
    return;
  }
  const prefix = `${workspaceId}\u0000`;
  for (const key of [...sessionVerifiedReads.keys()]) {
    if (key.startsWith(prefix)) sessionVerifiedReads.delete(key);
  }
}

export function clearSessionBaseline(workspaceId?: string): void {
  if (workspaceId === undefined) {
    sessionBaselineDiagnostics.clear();
    return;
  }
  sessionBaselineDiagnostics.delete(workspaceId);
}

export function getSessionBaselineDiagnostics(workspaceId: string): DiagnosticLine[] | null {
  const cached = sessionBaselineDiagnostics.get(workspaceId);
  return cached ? cloneDiagnostics(cached) : null;
}

export function noteBaselineDiagnostics(turn: AgentTurnState, diagnostics: readonly DiagnosticLine[]): void {
  const cloned = cloneDiagnostics(diagnostics);
  turn.baselineDiagnostics = cloned;
  turn.baselineAttempted = true;
  sessionBaselineDiagnostics.set(turn.workspaceId, cloneDiagnostics(cloned));
}

export function notePostDiagnostics(
  turn: AgentTurnState,
  diagnostics: readonly DiagnosticLine[],
  fullWorkspace = false
): void {
  turn.lastPostDiagnostics = cloneDiagnostics(diagnostics);
  turn.lastPostDiagnosticsFull = fullWorkspace;
}

export function commitTurnBaselineToSession(workspaceId: string): void {
  const turn = turns.get(workspaceId);
  if (!turn) return;
  if (turn.lastPostDiagnostics !== null && turn.lastPostDiagnosticsFull) {
    sessionBaselineDiagnostics.set(workspaceId, cloneDiagnostics(turn.lastPostDiagnostics));
  } else if (hasMutations(turn)) {
    sessionBaselineDiagnostics.delete(workspaceId);
  } else if (turn.baselineDiagnostics !== null) {
    sessionBaselineDiagnostics.set(workspaceId, cloneDiagnostics(turn.baselineDiagnostics));
  }
}

export function beginTurn(workspaceId: string, userAsk: string, intent: { scaffold: boolean; addPage: boolean }): AgentTurnState {
  const cachedBaseline = getSessionBaselineDiagnostics(workspaceId);
  const turn: AgentTurnState = {
    workspaceId,
    userAsk,
    startedAt: Date.now(),
    reads: new Set(),
    readHashes: new Map(),
    changed: new Set(),
    created: new Set(),
    unknownWrites: 0,
    seq: 0,
    lastMutationSeq: 0,
    verifications: [],
    baselineDiagnostics: cachedBaseline,
    baselineAttempted: cachedBaseline !== null,
    lastPostDiagnostics: null,
    lastPostDiagnosticsFull: false,
    checkpointId: null,
    checkpointPaths: new Set(),
    scaffoldIntent: intent.scaffold,
    addPageIntent: intent.addPage,
    scaffoldNudged: false,
    addPageNudged: false,
    previewNudged: false,
    previewVerified: false,
    turnToken: nextTurnToken++
  };
  turns.set(workspaceId, turn);
  return turn;
}

export function endTurn(workspaceId: string): void {
  turns.delete(workspaceId);
}

export function getTurn(workspaceId: string | null): AgentTurnState | null {
  if (!workspaceId) return null;
  return turns.get(workspaceId) ?? null;
}

/** Test seam: drop every registry entry. */
export function resetTurns(): void {
  turns.clear();
  sessionVerifiedReads.clear();
  sessionBaselineDiagnostics.clear();
}

export function hasTurnRead(turn: AgentTurnState, path: string): boolean {
  return hasTrackedPath([...turn.reads], path);
}

export function noteRead(turn: AgentTurnState, path: string, contentHash?: string): void {
  turn.reads.add(path);
  if (contentHash !== undefined) {
    turn.readHashes.set(path, contentHash);
    noteSessionRead(turn.workspaceId, path, contentHash);
  }
}

export function noteWrite(turn: AgentTurnState, paths: string[], created: string[] = []): void {
  const existing = [...turn.changed];
  for (const path of dedupePaths(paths)) {
    if (!hasTrackedPath(existing, path)) {
      turn.changed.add(path);
      existing.push(path);
    }
  }
  const existingCreated = [...turn.created];
  for (const path of dedupePaths(created)) {
    if (!hasTrackedPath(existingCreated, path)) {
      turn.created.add(path);
      existingCreated.push(path);
    }
    if (!hasTrackedPath(existing, path)) {
      turn.changed.add(path);
      existing.push(path);
    }
  }
  turn.seq += 1;
  turn.lastMutationSeq = turn.seq;
}

/** A mutation with unknown reach (a shell command, an MCP call). */
export function noteUnknownWrite(turn: AgentTurnState): void {
  turn.unknownWrites += 1;
  turn.seq += 1;
  turn.lastMutationSeq = turn.seq;
}

export function noteVerification(turn: AgentTurnState, record: Omit<VerificationRecord, 'seq'>): void {
  turn.seq += 1;
  turn.verifications.push({ ...record, seq: turn.seq });
}

export function hasMutations(turn: AgentTurnState): boolean {
  return turn.changed.size > 0 || turn.unknownWrites > 0;
}

const DOC_PATH = /(^|\/)docs\/|\.(md|markdown|mdx|txt|rst)$/i;

/** A turn that only touched documentation: verification does not apply to it. */
export function isDocsOnlyTurn(turn: AgentTurnState): boolean {
  return turn.unknownWrites === 0 && turn.changed.size > 0 && [...turn.changed].every((path) => DOC_PATH.test(path));
}

/** The latest verification that ran after the last mutation and covers every changed path. */
export function satisfyingVerification(turn: AgentTurnState): VerificationRecord | null {
  const changed = [...turn.changed];
  for (let index = turn.verifications.length - 1; index >= 0; index -= 1) {
    const record = turn.verifications[index];
    if (record.seq <= turn.lastMutationSeq) continue;
    if (record.kind === 'problems' && record.paths.length > 0) {
      if (!changed.every((path) => hasTrackedPath(record.paths, path))) continue;
    }
    return record;
  }
  return null;
}

/** True when the turn wrote something and no successful check has verified it since. */
export function needsVerification(turn: AgentTurnState): boolean {
  if (!hasMutations(turn)) return false;
  if (isDocsOnlyTurn(turn)) return false;
  const verification = satisfyingVerification(turn);
  return verification === null || !verification.ok;
}

/** The changed paths a finish summary should name, created files included. */
export function changedPathList(turn: AgentTurnState): string[] {
  return [...turn.changed].sort();
}

/** The exact instruction a refused finish carries, so the model knows what to run. */
export function verificationDemand(turn: AgentTurnState): string {
  const files = changedPathList(turn);
  const named = files.length > 0 ? files.slice(0, 12).join(', ') : 'files this turn changed';
  return `finish refused: this turn changed ${named}${turn.unknownWrites > 0 ? ' (and ran commands that may have changed more)' : ''}, `
    + 'but nothing verified the change yet. Run the verify tool now — it detects the project kind and runs its typecheck/build/test — '
    + `or call problems with {"paths":${JSON.stringify(files.slice(0, 12))}}, or run_command the project's build/test/typecheck script. `
    + 'Then call finish again after a check passes.';
}