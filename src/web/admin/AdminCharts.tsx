import { useState } from 'react';
import type { DailySeriesPoint } from '../../lib/adminMetrics';

export function formatTokensCompact(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${abs}`;
}

export function InputOutputTokensChart({ series }: { series: DailySeriesPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(
    1_000,
    ...series.map((s) => Math.max(s.inputTokens, s.outputTokens))
  );
  const width = 560;
  const height = 180;
  const padL = 44;
  const padB = 26;
  const padT = 12;
  const padR = 12;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const step = chartW / Math.max(1, series.length);
  const barW = Math.max(4, Math.min(16, step * 0.34));

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Input vs Output Tokens</h3>
          <p className="text-xs text-ink-3">Daily metered token consumption across Starter workspaces</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-accent" />
            Input
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-ok" />
            Output
          </span>
        </div>
      </div>

      <div className="relative">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible">
          {[0, 0.5, 1].map((t) => {
            const y = padT + chartH * (1 - t);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--line)" strokeDasharray="3 3" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-ink-4 font-mono text-[9px]">
                  {formatTokensCompact(Math.round(maxVal * t))}
                </text>
              </g>
            );
          })}
          {series.map((pt, idx) => {
            const cx = padL + step * idx + step / 2;
            const inH = (pt.inputTokens / maxVal) * chartH;
            const outH = (pt.outputTokens / maxVal) * chartH;
            const showLabel = series.length <= 10 || idx % Math.ceil(series.length / 7) === 0;
            return (
              <g
                key={pt.date}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={cx - barW - 1}
                  y={padT + chartH - inH}
                  width={barW}
                  height={Math.max(1, inH)}
                  rx={2}
                  fill="var(--accent)"
                  opacity={hoverIdx === idx ? 1 : 0.85}
                />
                <rect
                  x={cx + 1}
                  y={padT + chartH - outH}
                  width={barW}
                  height={Math.max(1, outH)}
                  rx={2}
                  fill="var(--ok)"
                  opacity={hoverIdx === idx ? 1 : 0.85}
                />
                {showLabel && (
                  <text x={cx} y={height - 6} textAnchor="middle" className="fill-ink-4 font-mono text-[9px]">
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {hoverIdx !== null && series[hoverIdx] && (
          <div className="mt-2 flex items-center justify-between rounded-lg border border-line bg-base-2 px-3 py-1.5 font-mono text-xs text-ink-2 tabular-nums">
            <span>{series[hoverIdx].date}</span>
            <span>In: {formatTokensCompact(series[hoverIdx].inputTokens)}</span>
            <span>Out: {formatTokensCompact(series[hoverIdx].outputTokens)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function BurnLineChart({
  series,
  targetCeilingInr = 270
}: {
  series: DailySeriesPoint[];
  targetCeilingInr?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(10, ...series.map((s) => s.burnInr));
  const width = 560;
  const height = 180;
  const padL = 44;
  const padB = 26;
  const padT = 12;
  const padR = 12;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const step = chartW / Math.max(1, series.length - 1);

  const points = series.map((pt, idx) => {
    const x = series.length === 1 ? padL + chartW / 2 : padL + step * idx;
    const y = padT + chartH - (pt.burnInr / maxVal) * chartH;
    return { x, y, pt };
  });
  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPath =
    points.length > 0
      ? `M ${points[0].x},${padT + chartH} L ${points.map((p) => `${p.x},${p.y}`).join(' L ')} L ${points[points.length - 1].x},${padT + chartH} Z`
      : '';

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Daily API Burn (₹)</h3>
          <p className="text-xs text-ink-3">Provider token spend vs ₹250–₹{targetCeilingInr}/user unit ceiling</p>
        </div>
        <span className="font-mono text-xs text-warn tabular-nums">
          Total: ₹{series.reduce((s, p) => s + p.burnInr, 0).toFixed(2)}
        </span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible">
        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--line)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-ink-4 font-mono text-[9px]">
                ₹{(maxVal * t).toFixed(0)}
              </text>
            </g>
          );
        })}
        {areaPath && <path d={areaPath} fill="var(--warn)" opacity={0.14} />}
        {polyline && (
          <polyline fill="none" stroke="var(--warn)" strokeWidth={2.2} points={polyline} />
        )}
        {points.map((p, idx) => {
          const showLabel = series.length <= 10 || idx % Math.ceil(series.length / 7) === 0;
          return (
            <g
              key={p.pt.date}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={hoverIdx === idx ? 5 : 3}
                fill="var(--warn)"
                stroke="var(--surface)"
                strokeWidth={1.5}
              />
              {showLabel && (
                <text x={p.x} y={height - 6} textAnchor="middle" className="fill-ink-4 font-mono text-[9px]">
                  {p.pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && series[hoverIdx] && (
        <div className="mt-2 flex items-center justify-between rounded-lg border border-line bg-base-2 px-3 py-1.5 font-mono text-xs text-ink-2 tabular-nums">
          <span>{series[hoverIdx].date}</span>
          <span>Burn: ₹{series[hoverIdx].burnInr.toFixed(2)}</span>
        </div>
      )}
    </div>
  );
}

const MODEL_STACK_COLORS = [
  'var(--accent)',
  'var(--ok)',
  'var(--warn)',
  '#8b5cf6',
  '#ec4899'
];

export function StackedModelUsageChart({
  series,
  modelIds
}: {
  series: DailySeriesPoint[];
  modelIds: string[];
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxTotal = Math.max(
    1_000,
    ...series.map((s) => Object.values(s.perModelTokens).reduce((a, b) => a + b, 0))
  );
  const width = 560;
  const height = 175;
  const padL = 44;
  const padB = 26;
  const padT = 10;
  const padR = 12;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const step = chartW / Math.max(1, series.length);
  const barW = Math.max(6, Math.min(24, step * 0.52));

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Per-Model Usage (Stacked)</h3>
          <p className="text-xs text-ink-3">3 input + 2 output models daily distribution</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
          {modelIds.map((id, i) => (
            <span key={id} className="inline-flex items-center gap-1 font-mono">
              <span
                className="h-2 w-2 rounded-xs"
                style={{ backgroundColor: MODEL_STACK_COLORS[i % MODEL_STACK_COLORS.length] }}
              />
              {id.split('/')[1] ?? id}
            </span>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible">
        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--line)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-ink-4 font-mono text-[9px]">
                {formatTokensCompact(Math.round(maxTotal * t))}
              </text>
            </g>
          );
        })}
        {series.map((pt, idx) => {
          const x = padL + step * idx + (step - barW) / 2;
          let yCursor = padT + chartH;
          const showLabel = series.length <= 10 || idx % Math.ceil(series.length / 7) === 0;
          return (
            <g
              key={pt.date}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              {modelIds.map((id, mIdx) => {
                const val = pt.perModelTokens[id] ?? 0;
                if (val <= 0) return null;
                const h = Math.max(1, (val / maxTotal) * chartH);
                yCursor -= h;
                return (
                  <rect
                    key={id}
                    x={x}
                    y={yCursor}
                    width={barW}
                    height={h}
                    fill={MODEL_STACK_COLORS[mIdx % MODEL_STACK_COLORS.length]}
                    opacity={hoverIdx === idx ? 1 : 0.88}
                  />
                );
              })}
              {showLabel && (
                <text
                  x={x + barW / 2}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-ink-4 font-mono text-[9px]"
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && series[hoverIdx] && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-base-2 px-3 py-1.5 font-mono text-xs text-ink-2 tabular-nums">
          <span>{series[hoverIdx].date}</span>
          <span>
            Total: {formatTokensCompact(Object.values(series[hoverIdx].perModelTokens).reduce((a, b) => a + b, 0))}
          </span>
        </div>
      )}
    </div>
  );
}

export function SignupsAndLimitHitsChart({ series }: { series: DailySeriesPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const rawMax = Math.max(
    2,
    ...series.map((s) => Math.max(s.signups, s.limitHits))
  );
  const maxVal = rawMax % 2 === 0 ? rawMax : rawMax + 1;
  const width = 560;
  const height = 175;
  const padL = 36;
  const padB = 26;
  const padT = 10;
  const padR = 12;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const step = chartW / Math.max(1, series.length);
  const barW = Math.max(4, Math.min(16, step * 0.34));

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Signups & Limit Hits</h3>
          <p className="text-xs text-ink-3">New user onboarding vs exhausted Starter accounts</p>
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-accent" />
            Signups
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-danger" />
            Limit hits
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible">
        {[0, 0.5, 1].map((t) => {
          const y = padT + chartH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--line)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-ink-4 font-mono text-[9px]">
                {Math.round(maxVal * t)}
              </text>
            </g>
          );
        })}
        {series.map((pt, idx) => {
          const cx = padL + step * idx + step / 2;
          const sH = (pt.signups / maxVal) * chartH;
          const lH = (pt.limitHits / maxVal) * chartH;
          const showLabel = series.length <= 10 || idx % Math.ceil(series.length / 7) === 0;
          return (
            <g
              key={pt.date}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={cx - barW - 1}
                y={padT + chartH - sH}
                width={barW}
                height={Math.max(1, sH)}
                rx={2}
                fill="var(--accent)"
                opacity={hoverIdx === idx ? 1 : 0.88}
              />
              <rect
                x={cx + 1}
                y={padT + chartH - lH}
                width={barW}
                height={Math.max(1, lH)}
                rx={2}
                fill="var(--danger)"
                opacity={hoverIdx === idx ? 1 : 0.88}
              />
              {showLabel && (
                <text x={cx} y={height - 6} textAnchor="middle" className="fill-ink-4 font-mono text-[9px]">
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && series[hoverIdx] && (
        <div className="mt-2 flex items-center justify-between rounded-lg border border-line bg-base-2 px-3 py-1.5 font-mono text-xs text-ink-2 tabular-nums">
          <span>{series[hoverIdx].date}</span>
          <span>Signups: {series[hoverIdx].signups}</span>
          <span>Limit hits: {series[hoverIdx].limitHits}</span>
        </div>
      )}
    </div>
  );
}
