import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Brain,
  Check,
  ChevronRight,
  Clock,
  FileSearch,
  ListTree,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Users,
  X
} from 'lucide-react';
import type { ChatMessage, SubagentActivityRecord } from '../../lib/types';
import { redactString } from '../../lib/betaLogger';
import { dedupePaths } from '../../lib/paths';
import { findRecoveredToolIndices, formatToolDuration, formatTurnElapsed, summarizeToolActivity } from './chatUx';

const ORCHESTRATION_STATUS: Record<string, { label: string; tone: string }> = {
  planning: { label: 'planning', tone: 'text-accent border-accent-line bg-accent-soft' },
  running: { label: 'working', tone: 'text-accent border-accent-line bg-accent-soft' },
  done: { label: 'done', tone: 'text-ok border-ok/30 bg-ok/10' },
  failed: { label: 'failed', tone: 'text-danger border-danger/30 bg-danger/10' },
  stopped: { label: 'stopped', tone: 'text-ink-3 border-line-2 bg-surface-2' },
  paused: { label: 'paused', tone: 'text-cool border-cool/30 bg-cool-soft' }
};

export function WorkingResponseSkeleton({ phase }: { phase: string }) {
  return (
    <div className="space-y-3 py-1" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-[12px] font-medium text-ink-2">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        <span className="truncate">{phase}</span>
      </div>
      <div className="space-y-2 pl-5">
        <div className="h-2 w-4/5 animate-pulse rounded bg-surface-2" />
        <div className="h-2 w-3/5 animate-pulse rounded bg-surface-2" />
        <div className="h-2 w-2/3 animate-pulse rounded bg-surface-2" />
      </div>
    </div>
  );
}

export function StreamingResponseFooter({
  phase,
  onStop
}: {
  phase: string;
  onStop?: () => void;
}) {
  return (
    <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/70 pt-2 text-[11px] text-ink-3">
      <div className="flex min-w-0 items-center gap-2">
        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
        <span className="truncate font-mono text-[10.5px]">{phase}</span>
      </div>
      {onStop && (
        <button
          type="button"
          onClick={onStop}
          className="apple-btn-danger flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-0.5 text-[10px] font-semibold"
        >
          <Square className="h-2.5 w-2.5 fill-current" />
          Stop
        </button>
      )}
    </div>
  );
}

export function OrchestrationCard({
  message,
  onStop,
  onPause,
  onResume
}: {
  message: ChatMessage;
  onStop: () => void;
  onPause?: () => void;
  onResume?: (messageId: string) => void;
}) {
  const orchestration = message.orchestration;
  if (!orchestration) return null;
  const Icon = Bot;
  const status = ORCHESTRATION_STATUS[orchestration.status] ?? ORCHESTRATION_STATUS.stopped;
  const active = orchestration.status === 'planning' || orchestration.status === 'running';
  const report = orchestration.summaryReport;
  const latestTrace =
    orchestration.progress && orchestration.progress.length > 0
      ? orchestration.progress[orchestration.progress.length - 1]
      : null;

  return (
    <div className="mb-3 rounded-2xl border border-line-2/80 bg-surface-2/75 p-3.5 text-[11.5px] shadow-[inset_0_1px_0_var(--btn-highlight),var(--shadow-panel)] backdrop-blur-md">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg border border-accent-line bg-accent-soft">
            <Icon className="h-3.5 w-3.5 text-accent" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink">
              <span>Autonomous Run</span>
              {active && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
              <span className={`rounded-md border px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide ${status.tone}`}>
                {status.label}
              </span>
            </div>
            {orchestration.detail && (
              <p className="mt-0.5 truncate font-mono text-[10.5px] text-ink-3" title={orchestration.detail}>
                {orchestration.detail}
              </p>
            )}
          </div>
        </div>
        {active && (
          <div className="flex shrink-0 items-center gap-1.5">
            {onPause && (
              <button
                type="button"
                onClick={onPause}
                title="Pause at the next milestone. The run keeps its progress and can be resumed."
                className="apple-btn flex cursor-pointer items-center gap-1 rounded-lg bg-surface px-2.5 py-0.5 text-[10px] font-medium text-cool"
              >
                <Pause className="h-2.5 w-2.5" />
                Pause
              </button>
            )}
            <button
              type="button"
              onClick={onStop}
              className="apple-btn-danger flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-0.5 text-[10px] font-semibold"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              Stop
            </button>
          </div>
        )}
        {orchestration.status === 'paused' && onResume && orchestration.kind === 'autonomy' && (
          <button
            type="button"
            onClick={() => onResume(message.id)}
            title="Continue from the milestone this run paused at. Already-passed milestones are not paid for again."
            className="apple-btn flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border-ok/30 bg-ok/15 px-2.5 py-0.5 text-[10px] font-semibold text-ok"
          >
            <Play className="h-2.5 w-2.5 fill-current" />
            Resume
          </button>
        )}
      </div>

      {active && latestTrace && (
        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[10.5px] text-ink-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-strong" />
          <span className="min-w-0 truncate">{latestTrace}</span>
        </div>
      )}

      {report && (() => {
        const dedupedFiles = dedupePaths(report.filesModified);
        const failedOrIncomplete =
          orchestration.status === 'failed' ||
          report.mergeVerdict === 'broken' ||
          report.mergeVerdict === 'conflicts' ||
          (report.totalTasks > 0 && report.tasksCompleted < report.totalTasks);
        const cardTone = orchestration.status === 'failed' || report.mergeVerdict === 'broken'
          ? 'border-danger/30 bg-danger/10'
          : failedOrIncomplete
            ? 'border-warn/30 bg-warn/10'
            : 'border-ok/30 bg-ok/10';
        const headerTone = orchestration.status === 'failed' || report.mergeVerdict === 'broken'
          ? 'text-danger'
          : failedOrIncomplete
            ? 'text-warn'
            : 'text-ok';
        const borderTone = orchestration.status === 'failed' || report.mergeVerdict === 'broken'
          ? 'border-danger/30'
          : failedOrIncomplete
            ? 'border-warn/30'
            : 'border-ok/30';
        const mergeBadgeTone =
          report.mergeVerdict === 'clean'
            ? 'border-ok/30 bg-ok/10 text-ok'
            : report.mergeVerdict === 'broken' || report.mergeVerdict === 'conflicts'
              ? 'border-danger/30 bg-danger/10 text-danger'
              : 'border-warn/30 bg-warn/10 text-warn';

        return (
          <div className={`mt-3 space-y-2 rounded-lg border p-2.5 ${cardTone}`}>
            <div className={`flex flex-wrap items-center justify-between gap-2 border-b pb-1.5 ${borderTone}`}>
              <span className={`flex items-center gap-1.5 text-xs font-semibold ${headerTone}`}>
                {failedOrIncomplete
                  ? <AlertTriangle className={`h-3.5 w-3.5 ${headerTone}`} />
                  : <Check className={`h-3.5 w-3.5 ${headerTone}`} />}
                Summary Report
              </span>
              <div className="flex items-center gap-1.5">
                {report.mergeVerdict && (
                  <span className={`rounded-md border px-1.5 py-px font-mono text-[9.5px] uppercase ${mergeBadgeTone}`}>
                    {report.mergeVerdict}
                  </span>
                )}
                <span className={`font-mono tabular-nums text-[10px] ${headerTone}`}>
                  {report.tasksCompleted}/{report.totalTasks} tasks
                </span>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-2">{report.overview}</p>
            <div className="grid grid-cols-2 gap-2 pt-0.5 font-mono text-[10px] text-ink-3">
              <div className="rounded-md border border-line bg-surface px-2 py-1.5">
                <span className="block text-[9px] uppercase text-ink-4">Files Modified</span>
                <span className={`font-bold tabular-nums ${headerTone}`}>{dedupedFiles.length} file(s)</span>
              </div>
              <div className="rounded-md border border-line bg-surface px-2 py-1.5">
                <span className="block text-[9px] uppercase text-ink-4">Tests Passed</span>
                <span className="font-bold tabular-nums text-accent">{report.testsPassed ?? 0} / {report.testsRun ?? 0}</span>
              </div>
            </div>
            {dedupedFiles.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {dedupedFiles.map((file) => (
                  <span key={file} className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[9.5px] text-ink-2">
                    {file}
                  </span>
                ))}
              </div>
            )}
            {report.openIssues && report.openIssues.length > 0 && (
              <div className={`mt-1 space-y-0.5 border-t pt-1.5 font-mono text-[10px] text-warn ${borderTone}`}>
                <span className="text-[9px] uppercase text-ink-4">Open Follow-ups:</span>
                {report.openIssues.map((issue, idx) => (
                  <div key={idx}>• {issue}</div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {orchestration.progress && orchestration.progress.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer font-mono text-[10px] text-ink-4 hover:text-ink-2">
            Execution trace ({orchestration.progress.length} logs)
          </summary>
          <div className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto rounded-lg border border-line bg-base p-2 font-mono text-[9.5px] text-ink-2">
            {orchestration.progress.map((line, index) => (
              <div key={`${index}-${line}`} className="break-words">
                {line}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function ThinkingStatus({ reasoning, streaming, durationMs }: { reasoning: string; streaming?: boolean; durationMs?: number }) {
  const wordCount = useMemo(() => reasoning.trim().split(/\s+/).filter(Boolean).length, [reasoning]);
  const seconds = durationMs ? (durationMs / 1000).toFixed(1) : null;

  return (
    <div
      className="mb-3 rounded-2xl border border-line-2/80 bg-surface-2/75 px-3.5 py-2.5 text-[11px] shadow-[inset_0_1px_0_var(--btn-highlight)] backdrop-blur-md"
      title="Provider reasoning is not displayed."
    >
      <div className="flex min-w-0 items-center gap-2">
        <Brain className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="text-[11.5px] font-semibold text-ink">
          {streaming
            ? 'Thinking…'
            : `Thought${seconds ? ` for ${seconds}s` : ''} · ${wordCount} word${wordCount === 1 ? '' : 's'}`}
        </span>
        {streaming && <Loader2 className="h-3 w-3 animate-spin text-accent" />}
      </div>
    </div>
  );
}

export function SelfHealingProofCard({
  proof
}: {
  proof: import('../../lib/repairProof').FailureReceipt;
}) {
  const isHealed = proof.status === 'verified_healed';
  const isRejected = proof.status === 'rejected';
  const surface = isHealed
    ? 'border-ok/30 bg-ok/10'
    : isRejected
      ? 'border-warn/30 bg-warn/10'
      : 'border-danger/30 bg-danger/10';
  const badge = isHealed
    ? 'border-ok/30 bg-ok/10 text-ok'
    : isRejected
      ? 'border-warn/30 bg-warn/10 text-warn'
      : 'border-danger/30 bg-danger/10 text-danger';

  return (
    <div className={`mb-3 rounded-xl border p-3 text-[11px] ${surface}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`grid size-6 shrink-0 place-items-center rounded-md border ${badge}`}>
            <ShieldCheck className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink">
              <span>Self-Healing Proof</span>
              <span className={`rounded-md border px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide ${badge}`}>
                {proof.status.replace('_', ' ')}
              </span>
              <span className="font-mono text-[10px] text-ink-4">[{proof.source.toUpperCase()}]</span>
            </div>
            <p className="mt-0.5 max-w-[20rem] truncate font-mono text-[10.5px] text-ink-3" title={proof.target}>
              {proof.target}
            </p>
          </div>
        </div>
      </div>

      {proof.errorMessage && (
        <div className="mt-2 rounded-lg border border-line bg-surface p-2 font-mono text-[10.5px] text-ink-2">
          {proof.errorMessage}
        </div>
      )}

      {proof.verificationEvidence && (
        <div className={`mt-2 flex items-center gap-1 font-mono text-[10px] ${isHealed ? 'text-ok' : isRejected ? 'text-warn' : 'text-danger'}`}>
          <Check className="h-3 w-3 shrink-0" />
          <span>{proof.verificationEvidence}</span>
        </div>
      )}

      {(proof.stackTrace || (proof.diagnostics && proof.diagnostics.length > 0)) && (
        <details className="mt-2">
          <summary className="cursor-pointer font-mono text-[10px] text-ink-4 hover:text-ink-2">
            View captured failure evidence
          </summary>
          <div className="mt-1.5 max-h-32 overflow-y-auto rounded-lg border border-line bg-base p-2 font-mono text-[9.5px] text-ink-2">
            {proof.stackTrace && <div className="whitespace-pre-wrap">{proof.stackTrace}</div>}
            {proof.diagnostics && proof.diagnostics.map((d, i) => (
              <div key={i} className="text-danger">{d.file}:{d.line} - {d.message}</div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function parsePatchFailureSummary(failure: string, filePath?: string): { headline: string; hasDetails: boolean } {
  const trimmed = failure.trim();
  const lines = trimmed.split(/\r?\n/);
  const firstLine = lines[0] ?? '';
  const cleaned = firstLine
    .replace(/^Not applied\s*[—-]\s*/i, '')
    .replace(/\s*—\s*re-read the file and copy the current text exactly$/i, '')
    .trim();
  const prefix = filePath && !cleaned.toLowerCase().startsWith(filePath.toLowerCase()) ? `${filePath}: ` : '';
  const headline = `Not applied — ${prefix}${cleaned || 'patch could not match file'}`;
  const hasDetails = lines.length > 1 || trimmed.length > headline.length + 12;
  return { headline, hasDetails };
}

export function CollapsiblePatchFailurePill({
  failure,
  filePath,
  expanded,
  onToggle
}: {
  failure: string;
  filePath?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { headline, hasDetails } = parsePatchFailureSummary(failure, filePath);
  if (!hasDetails) {
    return (
      <span
        className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-danger/30 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger"
        title={failure}
      >
        <AlertTriangle className="h-3 w-3 shrink-0" />
        <span className="truncate">{headline}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      title={failure}
      className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border border-danger/30 bg-danger/10 px-2 py-0.5 text-[10px] font-medium text-danger transition-colors hover:bg-danger/15"
    >
      <AlertTriangle className="h-3 w-3 shrink-0" />
      <span className="truncate">{headline}</span>
      <ChevronRight className={`h-3 w-3 shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`} />
    </button>
  );
}

const LARGE_CONTENT_ARGUMENT_CHARS = 800;
const MAX_ARGUMENT_JSON_CHARS = 2000;
const MAX_TOOL_OUTPUT_CHARS = 2000;
const CONTENT_ARGUMENT_KEYS = new Set([
  'content', 'body', 'source', 'original', 'updated', 'replacement',
  'old', 'new', 'old_text', 'new_text', 'old_string', 'new_string',
  'patch', 'diff', 'expected_anchor'
]);

type ToolInput = NonNullable<ChatMessage['toolActivity']>[number]['input'];

function omittedContent(value: string): string {
  const bytes = new TextEncoder().encode(value).length;
  const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
  return `[body omitted · ${value.length.toLocaleString('en-US')} chars · ${size}]`;
}

function summarizeArgumentValue(value: unknown, key: string | undefined, depth: number): unknown {
  if (typeof value === 'string') {
    return key && CONTENT_ARGUMENT_KEYS.has(key.toLowerCase()) && value.length > LARGE_CONTENT_ARGUMENT_CHARS
      ? omittedContent(value)
      : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 4) return '[nested arguments truncated]';
  if (Array.isArray(value)) {
    const items = value.slice(0, 30).map((item) => summarizeArgumentValue(item, key, depth + 1));
    if (value.length > 30) items.push(`[${value.length - 30} more items omitted]`);
    return items;
  }
  const entries = Object.entries(value).slice(0, 30);
  const summarized: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of entries) {
    summarized[entryKey] = summarizeArgumentValue(entryValue, entryKey, depth + 1);
  }
  if (Object.keys(value).length > 30) summarized.more = '[arguments omitted]';
  return summarized;
}

/** Compact, credential-safe tool arguments; large file bodies never reach the DOM. */
export function summarizeToolArguments(input: ToolInput | undefined): string {
  if (input === undefined) return '';
  if (typeof input === 'string') {
    return input.length > LARGE_CONTENT_ARGUMENT_CHARS ? omittedContent(input) : redactString(input);
  }
  const serialized = JSON.stringify(summarizeArgumentValue(input, undefined, 0), null, 2);
  if (serialized.length <= MAX_ARGUMENT_JSON_CHARS) return redactString(serialized);
  return `${redactString(serialized.slice(0, MAX_ARGUMENT_JSON_CHARS - 100))}\n… [arguments truncated]`;
}

/** Keep command/test evidence bounded while retaining both the start and final verdict. */
export function summarizeToolOutput(output: string): string {
  if (output.length <= MAX_TOOL_OUTPUT_CHARS) return redactString(output);
  const headLength = 1300;
  const tailLength = 500;
  const omitted = output.length - headLength - tailLength;
  return redactString([
    output.slice(0, headLength),
    `… [${omitted.toLocaleString('en-US')} chars omitted] …`,
    output.slice(-tailLength)
  ].join('\n'));
}

const COMMAND_STEP_NAMES = new Set(['run_command', 'verify', 'test_changed']);

function ToolStepRow({
  tool,
  isLiveActive,
  recovered,
  turnStreaming,
  liveNow,
  onBackgroundJob,
  onStopJob
}: {
  tool: NonNullable<ChatMessage['toolActivity']>[number];
  isLiveActive: boolean;
  recovered: boolean;
  turnStreaming?: boolean;
  liveNow: number;
  onBackgroundJob?: (jobId?: string, runId?: string) => void;
  onStopJob?: (jobId?: string, runId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [errorDetailsOpen, setErrorDetailsOpen] = useState(false);
  const isCalmAdjustment = !tool.ok && !tool.refused && (recovered || Boolean(turnStreaming));
  const stage = isCalmAdjustment
    ? 'adjusted'
    : (tool.stage ?? (tool.ok ? (tool.name.includes('read') || tool.name.includes('list') ? 'reading' : 'completed') : 'failed'));

  const stageStyles: Record<string, { label: string; tone: string; Icon: typeof FileSearch }> = {
    reading: { label: 'READ', tone: 'text-cool', Icon: FileSearch },
    planning: { label: 'PLAN', tone: 'text-accent', Icon: ListTree },
    editing: { label: 'EDIT', tone: 'text-warn', Icon: Pencil },
    checking: { label: 'CHECK', tone: 'text-cool', Icon: Terminal },
    completed: { label: 'DONE', tone: 'text-ok', Icon: Check },
    adjusted: { label: 'ADJ', tone: 'text-ink-3', Icon: RotateCcw },
    failed: { label: 'FAIL', tone: 'text-danger', Icon: AlertCircle }
  };
  const config = tool.status === 'backgrounded'
    ? { label: 'BG', tone: 'text-cool', Icon: Terminal }
    : tool.refused
      ? { label: 'HELD', tone: 'text-ink-3', Icon: RotateCcw }
      : stageStyles[stage] || { label: 'STEP', tone: 'text-ink-3', Icon: Terminal };
  const StageIcon = config.Icon;
  const safeLabel = redactString(tool.label);
  const safeError = tool.error ? redactString(tool.error) : undefined;
  const isPatchMismatchError = Boolean(
    safeError && /(?:not applied|closest region on disk|text not found|old text not found)/i.test(safeError)
  );
  const isCommandStep = COMMAND_STEP_NAMES.has(tool.name);
  const isRunningCommand = Boolean(
    turnStreaming
    && isCommandStep
    && (tool.status === 'running' || tool.status === 'backgrounded')
  );
  const canControlJob = Boolean(isRunningCommand && (tool.jobId || tool.runId));
  const liveElapsedMs = isLiveActive && tool.startedAt ? Math.max(0, liveNow - tool.startedAt) : undefined;
  const durationLabel = formatToolDuration(liveElapsedMs ?? tool.durationMs);
  const safeLiveOutput = (tool.status === 'running' || tool.status === 'backgrounded') && tool.liveOutput
    ? redactString(tool.liveOutput)
    : null;

  return (
    <div className="border-b border-line/60 last:border-b-0">
      <div className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] transition-colors hover:bg-surface/80">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <StageIcon className={`h-3.5 w-3.5 shrink-0 ${config.tone}`} />
          <span className={`shrink-0 rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider shadow-[inset_0_1px_0_var(--btn-highlight)] ${config.tone}`}>
            {config.label}
          </span>
          <span className="truncate font-mono text-[11px] text-ink-2" title={safeLabel}>
            {safeLabel}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-4">
          {durationLabel && (
            <span className="flex items-center gap-0.5 tabular-nums">
              <Clock className="h-2.5 w-2.5" />
              {durationLabel}
            </span>
          )}
          {canControlJob && tool.status === 'running' && onBackgroundJob && (
            <button
              type="button"
              onClick={() => onBackgroundJob(tool.jobId, tool.runId)}
              title="Move this running command to background and let the assistant continue"
              className="cursor-pointer rounded border border-line bg-surface px-1.5 py-0.5 text-[9.5px] font-semibold text-ink-2 transition-colors hover:border-accent-line hover:text-accent"
            >
              Background
            </button>
          )}
          {canControlJob && onStopJob && (
            <button
              type="button"
              onClick={() => onStopJob(tool.jobId, tool.runId)}
              title="Stop this running command"
              className="cursor-pointer rounded border border-danger/30 bg-danger/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-danger transition-colors hover:bg-danger/20"
            >
              Stop
            </button>
          )}
          {isLiveActive ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
          ) : tool.status === 'backgrounded' ? (
            <Clock className="h-3.5 w-3.5 text-cool" />
          ) : tool.refused || isCalmAdjustment ? (
            <RotateCcw className="h-3 w-3 text-ink-4" />
          ) : tool.ok ? (
            <Check className="h-3.5 w-3.5 text-ok" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5 text-danger" />
          )}
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-label={open ? `Collapse details for ${safeLabel}` : `Expand details for ${safeLabel}`}
            aria-expanded={open}
            className="cursor-pointer rounded p-0.5 text-ink-4 hover:text-ink"
          >
            <ChevronRight className={`h-3 w-3 text-ink-4 transition-transform ${open ? 'rotate-90' : ''}`} />
          </button>
        </div>
      </div>

      {safeLiveOutput && (
        <pre className="mx-3 mb-2 max-h-16 overflow-hidden whitespace-pre-wrap break-all rounded border border-line bg-base px-2 py-1 font-mono text-[9.5px] leading-snug text-ink-3">
          {safeLiveOutput}
        </pre>
      )}

      {open && (
        <div className="space-y-2 border-t border-line/60 bg-base px-2.5 py-2 text-[10.5px]">
          {safeError && (
            isPatchMismatchError && !isCalmAdjustment ? (
              <div className="space-y-1.5">
                <CollapsiblePatchFailurePill
                  failure={safeError}
                  expanded={errorDetailsOpen}
                  onToggle={() => setErrorDetailsOpen((prev) => !prev)}
                />
                {errorDetailsOpen && (
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-danger/25 bg-danger/5 p-2 font-mono text-[10px] leading-relaxed text-danger">
                    {safeError}
                  </pre>
                )}
              </div>
            ) : (
              <div
                className={`break-all rounded border p-2 font-mono ${
                  isCalmAdjustment || tool.refused
                    ? 'border-line bg-surface-2 text-ink-3'
                    : 'border-danger/30 bg-danger/10 text-danger'
                }`}
              >
                {safeError}
              </div>
            )
          )}
          {tool.input && Object.keys(tool.input).length > 0 && (
            <div>
              <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-wider text-ink-4">Arguments</p>
              <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-all rounded border border-line bg-surface p-2 font-mono leading-relaxed text-ink-2">
                {summarizeToolArguments(tool.input)}
              </pre>
            </div>
          )}
          {tool.output && (
            <details className="rounded border border-line bg-surface">
              <summary className="cursor-pointer px-2 py-1.5 font-mono text-[9.5px] text-ink-4 hover:text-ink-2">
                Output · {tool.output.length.toLocaleString('en-US')} chars
              </summary>
              <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap break-all border-t border-line p-2 font-mono leading-relaxed text-ink-2">
                {summarizeToolOutput(tool.output)}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolActivityFeed({
  tools,
  streaming,
  hasContent = false,
  turnDurationMs,
  turnStartedAt,
  onBackgroundJob,
  onStopJob
}: {
  tools: NonNullable<ChatMessage['toolActivity']>;
  streaming?: boolean;
  hasContent?: boolean;
  turnDurationMs?: number;
  turnStartedAt?: number;
  onBackgroundJob?: (jobId?: string, runId?: string) => void;
  onStopJob?: (jobId?: string, runId?: string) => void;
}) {
  // Open live steps while the agent is actively executing so users see progress
  // immediately, then fold cleanly into a compact summary once the turn settles.
  const isFeedLive = Boolean(streaming && !hasContent);
  const hasRunningSteps = tools.some((t) => t.status === 'running' || t.status === 'backgrounded');
  const [expanded, setExpanded] = useState(Boolean(isFeedLive || (streaming && hasRunningSteps)));
  const [liveNow, setLiveNow] = useState(() => Date.now());

  useEffect(() => {
    setExpanded(Boolean(isFeedLive || (streaming && hasRunningSteps)));
  }, [isFeedLive, streaming, hasRunningSteps]);

  useEffect(() => {
    if (!streaming || (!turnStartedAt && !hasRunningSteps)) return;
    setLiveNow(Date.now());
    const timer = window.setInterval(() => setLiveNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [streaming, turnStartedAt, hasRunningSteps]);

  const recoveredIndices = useMemo(() => findRecoveredToolIndices(tools), [tools]);
  const summary = useMemo(() => summarizeToolActivity(tools, { streaming: isFeedLive }), [tools, isFeedLive]);
  const elapsedMs = streaming && turnStartedAt
    ? Math.max(0, liveNow - turnStartedAt)
    : (turnDurationMs ?? (summary.totalDurationMs > 0 ? summary.totalDurationMs : undefined));
  const durationLabel = turnDurationMs || (streaming && turnStartedAt)
    ? formatTurnElapsed(elapsedMs)
    : formatToolDuration(summary.totalDurationMs);

  return (
    <div className="mb-3 overflow-hidden rounded-2xl border border-line-2/80 bg-surface-2/70 text-[11px] shadow-[inset_0_1px_0_var(--btn-highlight),var(--shadow-panel)] backdrop-blur-md">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg border border-line-2 bg-surface text-accent shadow-[inset_0_1px_0_var(--btn-highlight),0_1px_2px_rgba(0,0,0,0.2)]">
            {isFeedLive ? <Loader2 className="h-3 w-3 animate-spin" /> : <ListTree className="h-3 w-3" />}
          </span>
          <span className="truncate font-semibold tracking-[-0.01em] text-ink">
            {isFeedLive ? 'Working' : 'Operations'} · {summary.total} step{summary.total === 1 ? '' : 's'}
          </span>
          {!isFeedLive && summary.failed > 0 && (
            <span className="shrink-0 rounded-md border border-danger/30 bg-danger/10 px-1.5 py-px font-mono text-[9.5px] text-danger">
              {summary.failed} failed
            </span>
          )}
          {summary.recovered > 0 && (
            <span className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-px font-mono text-[9.5px] text-ink-3">
              {summary.recovered} adjusted
            </span>
          )}
          {summary.held > 0 && (
            <span className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-px font-mono text-[9.5px] text-ink-3">
              {summary.held} checked
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-ink-4">
          {durationLabel && (
            <span className="flex items-center gap-1 tabular-nums">
              <Clock className="h-2.5 w-2.5" />
              {durationLabel}
            </span>
          )}
          <ChevronRight className={`h-3.5 w-3.5 text-ink-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </div>
      </button>

      {expanded && (
        <div className="max-h-64 overflow-y-auto border-t border-line bg-surface/50">
          {tools.map((tool, index) => {
            const stepLiveActive = Boolean(
              streaming
              && (tool.status === 'running'
                || (tool.status === undefined && !hasContent && index === tools.length - 1))
            );
            return (
              <ToolStepRow
                key={tool.runId ? `${tool.runId}-${index}` : `${tool.name}-${index}`}
                tool={tool}
                isLiveActive={stepLiveActive}
                recovered={recoveredIndices.has(index)}
                turnStreaming={streaming}
                liveNow={liveNow}
                onBackgroundJob={onBackgroundJob}
                onStopJob={onStopJob}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export type SubagentActivityItem = SubagentActivityRecord;

/**
 * Live Qoder-style 2-column parallel scout cards: shows up to 2 side-by-side live
 * worker cards with real-time currentAction + stepsCount and collapsible findings.
 */
export function SubagentActivityFeed({ items, streaming }: { items: SubagentActivityItem[]; streaming?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  useEffect(() => {
    if (streaming) setExpanded(true);
  }, [streaming]);
  if (items.length === 0) return null;
  const ordered = [...items].sort((a, b) => (a.index ?? 9) - (b.index ?? 9));
  const running = ordered.filter((item) => item.status === 'running').length;
  const done = ordered.filter((item) => item.status === 'done').length;
  const failed = ordered.filter((item) => item.status === 'error').length;

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-line bg-surface-2/70 text-[11px]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-surface-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-md border border-line bg-surface text-accent">
            {running > 0 ? <Loader2 className="h-3 w-3 animate-spin" /> : <Users className="h-3 w-3" />}
          </span>
          <span className="truncate font-medium text-ink">
            Subagent Scouts ({running > 0 ? `${running}/2 active` : `${ordered.length}/2`})
          </span>
          {done > 0 && (
            <span className="shrink-0 rounded-md border border-ok/30 bg-ok/10 px-1.5 py-px font-mono text-[9.5px] text-ok">
              {done} done
            </span>
          )}
          {failed > 0 && !streaming && (
            <span className="shrink-0 rounded-md border border-danger/30 bg-danger/10 px-1.5 py-px font-mono text-[9.5px] text-danger">
              {failed} failed
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-ink-4">
          <ChevronRight className={`h-3.5 w-3.5 text-ink-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </div>
      </button>

      {expanded && (
        <div className="grid grid-cols-1 gap-2.5 border-t border-line bg-surface/50 p-2.5 md:grid-cols-2">
          {ordered.map((item, idx) => (
            <div
              key={item.id}
              className={`flex flex-col justify-between rounded-lg border p-2.5 transition-colors ${
                item.status === 'running'
                  ? 'border-accent-line bg-surface'
                  : item.status === 'done'
                    ? 'border-line bg-surface/80'
                    : 'border-danger/30 bg-danger/5'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="rounded border border-line bg-surface-2 px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider text-ink-3">
                      Agent {item.index ?? idx + 1}
                    </span>
                    <span className="truncate text-[11.5px] font-semibold text-ink" title={item.label}>
                      {item.title || item.label}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {typeof item.stepsCount === 'number' && (
                      <span className="font-mono text-[9.5px] tabular-nums text-ink-4">
                        {item.stepsCount} step{item.stepsCount === 1 ? '' : 's'}
                      </span>
                    )}
                    {item.status === 'running' ? (
                      <span className="inline-flex items-center gap-1 text-accent">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-strong" />
                        <Loader2 className="h-3 w-3 animate-spin" />
                      </span>
                    ) : item.status === 'done' ? (
                      <Check className="h-3.5 w-3.5 text-ok" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-danger" />
                    )}
                  </div>
                </div>
                {item.currentAction && (
                  <p className="mt-1.5 truncate font-mono text-[10px] text-ink-3" title={item.currentAction}>
                    {item.currentAction}
                  </p>
                )}
              </div>

              {item.summary && (
                <details className="mt-2 border-t border-line/60 pt-1.5">
                  <summary className="cursor-pointer font-mono text-[9.5px] text-ink-4 hover:text-ink-2">
                    Findings
                  </summary>
                  <p className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-snug text-ink-2">
                    {item.summary}
                  </p>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface TaskPlanViewProps {
  plan: NonNullable<ChatMessage['taskPlan']>;
  streaming?: boolean;
  approval?: ChatMessage['planApproval'];
  onApprove?: () => void;
  onReject?: () => void;
}

export function TaskPlanView({ plan, streaming, approval, onApprove, onReject }: TaskPlanViewProps) {
  const completed = plan.filter((t) => t.status === 'done').length;
  const total = plan.length;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

  return (
    <div className="mb-3 rounded-2xl border border-line-2/80 bg-surface-2/75 p-3.5 text-[11.5px] shadow-[inset_0_1px_0_var(--btn-highlight),var(--shadow-panel)] backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListTree className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs font-semibold text-ink">Execution Plan</span>
          <span className="font-mono tabular-nums text-[10px] text-ink-4">
            {completed}/{total} ({percent}%)
          </span>
        </div>
        {streaming && <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />}
      </div>

      <div className="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-surface">
        <div
          className="h-full bg-accent-strong transition-all duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ul className="divide-y divide-line/60">
        {plan.map((task) => {
          const isDoing = task.status === 'doing';
          return (
            <li
              key={task.id}
              className={`flex items-start gap-2 py-2 ${isDoing ? 'rounded-lg bg-accent-soft/50 px-2' : 'px-0.5'}`}
            >
              <div className="mt-0.5 shrink-0">
                {task.status === 'done' ? (
                  <Check className="h-3.5 w-3.5 text-ok" />
                ) : task.status === 'blocked' ? (
                  <AlertCircle className="h-3.5 w-3.5 text-warn" />
                ) : isDoing ? (
                  <Loader2 className={`h-3.5 w-3.5 ${streaming ? 'animate-spin text-accent' : 'text-ink-4'}`} />
                ) : (
                  <span className="ml-1 mt-1 block size-2 rounded-full border border-line-2 bg-surface" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className={`leading-snug ${
                    task.status === 'done'
                      ? 'text-ink-4 line-through'
                      : isDoing
                        ? 'font-medium text-ink'
                        : 'text-ink-2'
                  }`}
                >
                  {task.subject}
                </p>
                {task.files && task.files.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {task.files.map((file) => (
                      <span key={file} className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[9.5px] text-ink-3">
                        {file}
                      </span>
                    ))}
                  </div>
                )}
                {task.evidence && (
                  <p className="mt-1 rounded border border-ok/30 bg-ok/10 px-1.5 py-0.5 font-mono text-[10px] text-ok">
                    {task.evidence}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {approval && (approval.status === 'pending' || approval.status === 'required') && (
        <div className="mt-3 rounded-xl border border-accent-line bg-accent-soft/80 p-3 shadow-[inset_0_1px_0_var(--btn-highlight)]">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-accent">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            <span>Review proposed plan changes</span>
          </div>
          {approval.planSummary && (
            <p className="mb-2 text-[11px] leading-relaxed text-ink-2">
              {approval.planSummary}
            </p>
          )}
          {approval.targetFiles && approval.targetFiles.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-1">
              {approval.targetFiles.map((file) => (
                <span key={file} className="rounded-md border border-accent-line bg-surface px-1.5 py-0.5 font-mono text-[9.5px] text-accent">
                  {file}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onApprove}
              className="apple-btn-primary flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Check className="h-3.5 w-3.5" />
              Accept proposed changes
            </button>
            <button
              type="button"
              onClick={onReject}
              className="apple-btn flex cursor-pointer items-center gap-1 rounded-xl bg-surface px-3 py-1.5 text-xs font-medium text-ink-2 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
              Reject proposed changes
            </button>
          </div>
        </div>
      )}

      {approval && approval.status === 'approved' && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-ok/30 bg-ok/10 px-2.5 py-1.5 text-[11px] text-ok">
          <Check className="h-3.5 w-3.5 text-ok" />
          <span>Proposed changes accepted</span>
        </div>
      )}
    </div>
  );
}

export function VerificationOutcomeBanner({ result }: { result: NonNullable<ChatMessage['verificationResult']> }) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className={`mb-3 rounded-xl border p-2.5 text-[11px] ${
        result.passed
          ? 'border-ok/30 bg-ok/10 text-ok'
          : 'border-warn/30 bg-warn/10 text-warn'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {result.passed ? (
            <ShieldCheck className="h-4 w-4 shrink-0 text-ok" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0 text-warn" />
          )}
          <span className="text-xs font-semibold">
            {result.passed ? 'Verification Passed' : 'Verification Warnings'}
          </span>
          <span className="truncate font-mono text-[10px] text-ink-2">
            {result.summary}
          </span>
        </div>
        {result.checks && result.checks.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[10px] text-ink-2 hover:text-ink"
          >
            <span>{result.checks.length} checks</span>
            <ChevronRight className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`} />
          </button>
        )}
      </div>

      {open && result.checks && (
        <div className="mt-2 space-y-1 border-t border-line pt-2">
          {result.checks.map((chk, i) => (
            <div key={`${chk.name}-${i}`} className="flex items-start gap-1.5 font-mono text-[10.5px]">
              {chk.ok ? (
                <Check className="mt-0.5 h-3 w-3 shrink-0 text-ok" />
              ) : (
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-warn" />
              )}
              <span className={chk.ok ? 'text-ink-2' : 'text-warn'}>
                {chk.name}
              </span>
              {chk.details && (
                <span className="truncate text-ink-4" title={chk.details}>
                  — {chk.details}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
