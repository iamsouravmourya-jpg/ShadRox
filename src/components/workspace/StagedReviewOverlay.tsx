import { useMemo } from 'react';
import { Check, FilePlus2, GitCompare, Loader2, X } from 'lucide-react';
import type { PendingChangeEntry } from '../../lib/agent/pendingChanges';
import { buildLineDiff } from '../../lib/stagedDiff';

interface StagedReviewOverlayProps {
  entry: PendingChangeEntry;
  busy?: boolean;
  onAccept: (path: string) => void;
  onReject: (path: string) => void;
  onClose: () => void;
}

export function StagedReviewOverlay({ entry, busy, onAccept, onReject, onClose }: StagedReviewOverlayProps) {
  const rows = useMemo(
    () => (entry.created ? [] : buildLineDiff(entry.originalContent, entry.content, 3)),
    [entry.created, entry.originalContent, entry.content]
  );
  const newLines = useMemo(() => entry.content.replace(/\r\n?/g, '\n').split('\n'), [entry.content]);
  const title = entry.created ? `New File: ${entry.path}` : `Review Diff: ${entry.path}`;

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-base" data-testid="staged-review-overlay">
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-2/70 px-3 py-1.5">
        {entry.created ? (
          <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-ok" />
        ) : (
          <GitCompare className="h-3.5 w-3.5 shrink-0 text-accent" />
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink" title={title}>
          {title}
        </span>
        {entry.created ? (
          <span className="shrink-0 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 text-[9px] font-medium uppercase tracking-wider text-ok">
            New File · Staged
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-line bg-base px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums">
            <span className="text-ok">+{entry.addedLines}</span>{' '}
            <span className="text-danger">-{entry.removedLines}</span>
          </span>
        )}
        <div className="ml-1 flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onReject(entry.path)}
            title={`Reject ${entry.path}`}
            className="apple-btn inline-flex items-center gap-1 rounded-md bg-base px-2 py-0.5 text-[10px] font-medium text-ink-2 hover:border-danger/40 hover:text-danger disabled:opacity-40 cursor-pointer"
          >
            <X className="h-3 w-3" />
            <span className="hidden @sm:inline">Reject</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onAccept(entry.path)}
            title={`Accept ${entry.path}`}
            className="apple-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-[10px] font-semibold disabled:opacity-40 cursor-pointer"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            <span className="hidden @sm:inline">Accept</span>
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-base font-mono text-[11px] leading-[1.5]">
        {entry.created ? (
          <table className="w-full border-collapse">
            <tbody>
              {newLines.map((line, index) => (
                <tr key={index} className="align-top">
                  <td className="w-10 select-none border-r border-line/60 px-2 text-right text-[10px] text-ink-4">{index + 1}</td>
                  <td className="whitespace-pre-wrap break-words px-2 text-ink">{line || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {rows.map((row, index) => {
                if (row.type === 'gap') {
                  return (
                    <tr key={index} className="bg-surface-2/40 text-ink-4">
                      <td colSpan={3} className="select-none px-2 py-0.5 text-center text-[10px]">
                        ⋯ {row.gapCount} unchanged {row.gapCount === 1 ? 'line' : 'lines'}
                      </td>
                    </tr>
                  );
                }
                const tone = row.type === 'add'
                  ? 'bg-ok/10 text-ok'
                  : row.type === 'del'
                    ? 'bg-danger/10 text-danger'
                    : 'text-ink-2';
                const sign = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
                return (
                  <tr key={index} className={`align-top ${tone}`}>
                    <td className="w-10 select-none border-r border-line/60 px-2 text-right text-[10px] text-ink-4">{row.oldLine ?? ''}</td>
                    <td className="w-10 select-none border-r border-line/60 px-2 text-right text-[10px] text-ink-4">{row.newLine ?? ''}</td>
                    <td className="whitespace-pre-wrap break-words px-2">
                      <span className="select-none opacity-60">{sign}</span>
                      {row.text || ' '}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}