import { Fragment, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Sliders
} from 'lucide-react';
import type { OverviewAnalytics } from '../../lib/adminMetrics';
import {
  downloadAdminCsv,
  resolveReviewTokenFromWindow,
  type AdminAuditItem,
  type AdminLedgerItem,
  type AdminModelItem,
  type AdminPaymentItem,
  type AdminPlanItem,
  type AdminReviewerGrant,
  type AdminSettingsPayload,
  type AdminUserItem
} from './adminApi';
import {
  BurnLineChart,
  formatTokensCompact,
  InputOutputTokensChart,
  SignupsAndLimitHitsChart,
  StackedModelUsageChart
} from './AdminCharts';

export function OverviewSection({
  overview,
  loading,
  error,
  burnThresholdInr,
  onRefresh
}: {
  overview: OverviewAnalytics | null;
  loading: boolean;
  error: string | null;
  burnThresholdInr: number;
  onRefresh: () => void;
}) {
  if (loading && !overview) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl border border-line bg-surface p-4" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-xs text-danger flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={onRefresh} className="rounded-lg border border-danger/40 px-3 py-1 font-medium cursor-pointer">
          Retry
        </button>
      </div>
    );
  }
  if (!overview) return null;

  const { cards, series, perModelTotals, alerts } = overview;
  const burnHealthy = cards.burnPerStarterUserInr <= burnThresholdInr;

  return (
    <div className="space-y-5">
      {/* KPI Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">Total Users</div>
          <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">{cards.totalUsers}</div>
          <div className="mt-1 font-mono text-[11px] text-ink-4 tabular-nums">Active 7d: {cards.active7d}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">Starter Grants</div>
          <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">{cards.starterGrants}</div>
          <div className="mt-1 font-mono text-[11px] text-ok tabular-nums">Revenue: ₹{cards.totalRevenueInr.toLocaleString('en-IN')}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">Tokens Used Today</div>
          <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
            {formatTokensCompact(cards.tokensUsedToday)}
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-4 tabular-nums">Input + Output</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">API Burn (Total)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-warn tabular-nums">
            ₹{cards.apiBurnInr.toFixed(2)}
          </div>
          <div className={`mt-1 font-mono text-[11px] tabular-nums ${burnHealthy ? 'text-ok' : 'text-danger'}`}>
            ₹{cards.burnPerStarterUserInr.toFixed(2)} / Starter (target ≤ ₹{burnThresholdInr})
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">Heavy Model Share</div>
          <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">{cards.heavyModelPct}%</div>
          <div className="mt-1 font-mono text-[11px] text-ink-4 tabular-nums">Target ~10% DeepSeek</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="text-[11px] font-medium text-ink-3">Quota Alerts</div>
          <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
            {cards.limitHitCount} <span className="text-xs font-normal text-ink-3">/ {cards.nearLimitCount} near</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-4 tabular-nums">Exhausted / &gt;90% used</div>
        </div>
      </div>

      {/* Suspicious Activity Alerts */}
      <div className="rounded-xl border border-line bg-surface p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {alerts.length > 0 ? (
              <AlertTriangle className="h-4 w-4 text-warn" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-ok" />
            )}
            <h3 className="text-sm font-semibold text-ink">Anomaly & Burn Guardrails</h3>
          </div>
          <span className="font-mono text-xs text-ink-3 tabular-nums">
            {alerts.length} {alerts.length === 1 ? 'alert' : 'alerts'}
          </span>
        </div>
        {alerts.length === 0 ? (
          <p className="text-xs text-ink-3">
            No burn spikes, rapid manual grants, or repeated payment failures detected in the active window.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {alerts.map((a) => (
              <div
                key={a.id}
                className={`rounded-lg border p-3 text-xs ${
                  a.severity === 'high'
                    ? 'border-danger/40 bg-danger/10 text-ink'
                    : 'border-warn/40 bg-warn/10 text-ink'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{a.title}</span>
                  <span className="font-mono text-[10px] uppercase">{a.code}</span>
                </div>
                <p className="mt-1 text-ink-2">{a.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4 Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <InputOutputTokensChart series={series} />
        <BurnLineChart series={series} targetCeilingInr={burnThresholdInr} />
        <StackedModelUsageChart
          series={series}
          modelIds={perModelTotals.map((m) => m.modelId)}
        />
        <SignupsAndLimitHitsChart series={series} />
      </div>
    </div>
  );
}

export function UsersSection({
  items,
  total,
  page,
  pageSize,
  loading,
  search,
  planFilter,
  statusFilter,
  roleFilter,
  sortBy,
  sortDir,
  onSearchChange,
  onPlanFilterChange,
  onStatusFilterChange,
  onRoleFilterChange,
  onSortChange,
  onPageChange,
  onSelectUser
}: {
  items: AdminUserItem[];
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  search: string;
  planFilter: string;
  statusFilter: string;
  roleFilter: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  onSearchChange: (v: string) => void;
  onPlanFilterChange: (v: string) => void;
  onStatusFilterChange: (v: string) => void;
  onRoleFilterChange: (v: string) => void;
  onSortChange: (col: string) => void;
  onPageChange: (p: number) => void;
  onSelectUser: (id: string) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3">
        <input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search user email, name, or ID…"
          className="min-w-[200px] flex-1 rounded-lg border border-line bg-base px-3 py-1.5 text-xs text-ink focus:border-accent-line focus:outline-none"
        />
        <select
          value={planFilter}
          onChange={(e) => onPlanFilterChange(e.target.value)}
          className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
        >
          <option value="all">All Plans</option>
          <option value="free">Free · BYOK</option>
          <option value="starter">Starter</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => onStatusFilterChange(e.target.value)}
          className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
        >
          <option value="all">All Status</option>
          <option value="active">Active</option>
          <option value="blocked">Blocked</option>
          <option value="deleted">Deleted</option>
        </select>
        <select
          value={roleFilter}
          onChange={(e) => onRoleFilterChange(e.target.value)}
          className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
        >
          <option value="all">All Roles</option>
          <option value="user">User</option>
          <option value="admin">Admin</option>
          <option value="review">Review</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-base-2 text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-3 cursor-pointer" onClick={() => onSortChange('email')}>
                User {sortBy === 'email' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th className="px-3 py-3">Role</th>
              <th className="px-3 py-3">Plan</th>
              <th className="px-3 py-3 cursor-pointer" onClick={() => onSortChange('inputRemaining')}>
                Input Left (Gift) {sortBy === 'inputRemaining' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th className="px-3 py-3 cursor-pointer" onClick={() => onSortChange('outputRemaining')}>
                Output Left (Gift) {sortBy === 'outputRemaining' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th className="px-3 py-3 cursor-pointer" onClick={() => onSortChange('lastActiveAt')}>
                Last Active {sortBy === 'lastActiveAt' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3 cursor-pointer" onClick={() => onSortChange('createdAt')}>
                Joined {sortBy === 'createdAt' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading && items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-ink-3">Loading users…</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-ink-3">No matching accounts found.</td>
              </tr>
            ) : (
              items.map((u) => (
                <tr
                  key={u.id}
                  onClick={() => onSelectUser(u.id)}
                  className="cursor-pointer transition-colors hover:bg-base-2"
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-ink">{u.name || u.email.split('@')[0]}</div>
                    <div className="font-mono text-[11px] text-ink-3">{u.email}</div>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] uppercase text-ink-2">{u.role || 'user'}</td>
                  <td className="px-3 py-3 font-mono text-[11px]">
                    <span className={u.planId === 'starter' ? 'text-accent font-semibold' : 'text-ink-3'}>
                      {u.planName}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono tabular-nums text-ink-2">
                    {formatTokensCompact(u.inputRemaining)} / {formatTokensCompact(u.inputTotalAllowance)}
                    <span className="ml-1 text-[10px] text-ink-4">
                      ({formatTokensCompact(u.inputGiftAllowance)} gift)
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono tabular-nums text-ink-2">
                    {formatTokensCompact(u.outputRemaining)} / {formatTokensCompact(u.outputTotalAllowance)}
                    <span className="ml-1 text-[10px] text-ink-4">
                      ({formatTokensCompact(u.outputGiftAllowance)} gift)
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-ink-3 tabular-nums">
                    {u.lastActiveAt ? u.lastActiveAt.slice(0, 10) : '—'}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] uppercase">
                    <span
                      className={
                        u.status === 'blocked'
                          ? 'text-danger'
                          : u.status === 'deleted'
                            ? 'text-ink-4'
                            : u.limitReached
                              ? 'text-warn'
                              : 'text-ok'
                      }
                    >
                      {u.status === 'active' && u.limitReached ? 'limit-hit' : u.status || 'active'}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-ink-3 tabular-nums">
                    {u.createdAt.slice(0, 10)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-ink-3">
        <span className="font-mono tabular-nums">
          Page {page} of {totalPages} · {total} total users
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="rounded-lg border border-line bg-surface px-3 py-1 disabled:opacity-40 cursor-pointer"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="rounded-lg border border-line bg-surface px-3 py-1 disabled:opacity-40 cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

export function LedgerSection({
  items,
  flaggedUsers,
  readOnly,
  kindFilter,
  nearLimitOnly,
  search,
  onKindChange,
  onNearLimitChange,
  onSearchChange,
  onSelectUser,
  onManualAdjustUser
}: {
  items: AdminLedgerItem[];
  flaggedUsers: AdminUserItem[];
  readOnly: boolean;
  kindFilter: string;
  nearLimitOnly: boolean;
  search: string;
  onKindChange: (v: string) => void;
  onNearLimitChange: (v: boolean) => void;
  onSearchChange: (v: string) => void;
  onSelectUser: (userId: string) => void;
  onManualAdjustUser: (u: AdminUserItem) => void;
}) {
  return (
    <div className="space-y-4">
      {flaggedUsers.length > 0 && (
        <div className="rounded-xl border border-warn/40 bg-warn/10 p-3.5">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-ink">
            <span>Near-Limit (&gt;90%) & Limit-Hit Accounts ({flaggedUsers.length})</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {flaggedUsers.slice(0, 8).map((u) => (
              <div
                key={u.id}
                className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onSelectUser(u.id)}
                  className="font-mono text-ink hover:underline cursor-pointer"
                >
                  {u.email}
                </button>
                <span className="font-mono text-[10px] text-warn">
                  {u.limitReached ? 'LIMIT HIT' : '>90% USED'}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onManualAdjustUser(u)}
                    className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-accent cursor-pointer"
                  >
                    +Grant
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter by email, model, or reason…"
            className="min-w-[200px] rounded-lg border border-line bg-base px-3 py-1.5 text-xs text-ink"
          />
          <select
            value={kindFilter}
            onChange={(e) => onKindChange(e.target.value)}
            className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All Types</option>
            <option value="usage">Usage</option>
            <option value="grant">Manual Grant</option>
            <option value="reset">Reset</option>
            <option value="adjustment">Adjustment</option>
            <option value="refund">Refund</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={nearLimitOnly}
              onChange={(e) => onNearLimitChange(e.target.checked)}
            />
            Near/Limit-hit only
          </label>
        </div>

        <button
          type="button"
          onClick={() =>
            void downloadAdminCsv(
              `/api/admin/ledger/export.csv?kind=${encodeURIComponent(kindFilter)}`,
              'shadrox-token-ledger.csv',
              resolveReviewTokenFromWindow()
            )
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-line-2 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-base-2 text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-3 py-3">User</th>
              <th className="px-3 py-3">Kind</th>
              <th className="px-3 py-3">Model</th>
              <th className="px-3 py-3">Input Δ</th>
              <th className="px-3 py-3">Output Δ</th>
              <th className="px-3 py-3">Cost ₹</th>
              <th className="px-3 py-3">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-ink-3">
                  No token ledger events match these filters.
                </td>
              </tr>
            ) : (
              items.map((l) => (
                <tr key={l.id} className="hover:bg-base-2">
                  <td className="px-4 py-2.5 font-mono text-[11px] text-ink-3 tabular-nums">
                    {l.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-ink">
                    <button type="button" onClick={() => onSelectUser(l.userId)} className="hover:underline cursor-pointer">
                      {l.userEmail || l.userId}
                    </button>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] uppercase text-ink-2">{l.kind}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-ink-2">{l.modelId}</td>
                  <td className={`px-3 py-2.5 font-mono tabular-nums ${l.inputDelta >= 0 ? 'text-ok' : 'text-ink-2'}`}>
                    {l.inputDelta >= 0 ? `+${formatTokensCompact(l.inputDelta)}` : formatTokensCompact(l.inputDelta)}
                  </td>
                  <td className={`px-3 py-2.5 font-mono tabular-nums ${l.outputDelta >= 0 ? 'text-ok' : 'text-ink-2'}`}>
                    {l.outputDelta >= 0 ? `+${formatTokensCompact(l.outputDelta)}` : formatTokensCompact(l.outputDelta)}
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular-nums text-ink-2">₹{l.costInr.toFixed(3)}</td>
                  <td className="px-3 py-2.5 text-ink-3">{l.reason || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PaymentsSection({
  items,
  totals,
  readOnly,
  statusFilter,
  search,
  onStatusChange,
  onSearchChange,
  onRefundClick
}: {
  items: AdminPaymentItem[];
  totals: { totalOrders: number; paidRevenueInr: number; refundedInr: number; netRevenueInr: number };
  readOnly: boolean;
  statusFilter: string;
  search: string;
  onStatusChange: (s: string) => void;
  onSearchChange: (q: string) => void;
  onRefundClick: (p: AdminPaymentItem) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-[11px] text-ink-3">Orders</div>
          <div className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">{totals.totalOrders}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-[11px] text-ink-3">Paid Revenue</div>
          <div className="mt-1 font-mono text-xl font-bold text-ok tabular-nums">
            ₹{totals.paidRevenueInr.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-[11px] text-ink-3">Refunded</div>
          <div className="mt-1 font-mono text-xl font-bold text-danger tabular-nums">
            ₹{totals.refundedInr.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-[11px] text-ink-3">Net Collected</div>
          <div className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">
            ₹{totals.netRevenueInr.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3">
        <input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search order ID, payment ID, or email…"
          className="min-w-[200px] flex-1 rounded-lg border border-line bg-base px-3 py-1.5 text-xs text-ink"
        />
        <select
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
        >
          <option value="all">All Statuses</option>
          <option value="created">Created</option>
          <option value="paid">Paid</option>
          <option value="failed">Failed</option>
          <option value="refunded">Refunded</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-base-2 text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-3">Order / Payment</th>
              <th className="px-3 py-3">User</th>
              <th className="px-3 py-3">Amount</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Signature</th>
              <th className="px-3 py-3">Webhooks / Replays</th>
              <th className="px-3 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-ink-3">No payments found.</td>
              </tr>
            ) : (
              items.map((p) => (
                <Fragment key={p.id}>
                  <tr className="hover:bg-base-2">
                    <td className="px-4 py-3 font-mono text-[11px]">
                      <div className="text-ink">{p.externalOrderId}</div>
                      <div className="text-ink-4">{p.externalPaymentId || 'pending'}</div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-ink-2">{p.userEmail}</td>
                    <td className="px-3 py-3 font-mono tabular-nums text-ink">₹{p.amountInr}</td>
                    <td className="px-3 py-3 font-mono text-[11px] uppercase">
                      <span
                        className={
                          p.status === 'paid'
                            ? 'text-ok'
                            : p.status === 'refunded'
                              ? 'text-warn'
                              : p.status === 'failed'
                                ? 'text-danger'
                                : 'text-ink-3'
                        }
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px]">
                      {p.signatureVerified ? (
                        <span className="inline-flex items-center gap-1 text-ok">
                          <ShieldCheck className="h-3.5 w-3.5" /> verified
                        </span>
                      ) : (
                        <span className="text-ink-4">unverified</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-ink-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expandedId === p.id ? null : p.id)}
                        className="underline decoration-dotted cursor-pointer"
                      >
                        {p.webhookLogs.length} events · {p.replayCount} replays
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      {!readOnly && p.status === 'paid' ? (
                        <button
                          type="button"
                          onClick={() => onRefundClick(p)}
                          className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1 text-[11px] font-medium text-danger hover:bg-danger/20 cursor-pointer"
                        >
                          Refund
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] text-ink-4">—</span>
                      )}
                    </td>
                  </tr>
                  {expandedId === p.id && (
                    <tr className="bg-base-2">
                      <td colSpan={7} className="px-4 py-3 font-mono text-[11px] text-ink-2">
                        <div className="mb-1 font-semibold text-ink">Webhook & Verification Log</div>
                        <pre className="overflow-x-auto whitespace-pre-wrap text-[11px]">
                          {JSON.stringify(p.webhookLogs, null, 2)}
                        </pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ModelsSection({
  models,
  readOnly,
  onToggleModel,
  onUpdateShare
}: {
  models: AdminModelItem[];
  readOnly: boolean;
  onToggleModel: (modelId: string, enabled: boolean) => void;
  onUpdateShare: (modelId: string, heavySharePct: number) => void;
}) {
  const heavyOutput = models.find((m) => m.role === 'output' && m.id.includes('deepseek'));
  const defaultOutput = models.find((m) => m.role === 'output' && !m.id.includes('deepseek'));
  const [heavyDraft, setHeavyDraft] = useState<number | null>(null);
  const currentHeavy = heavyDraft ?? heavyOutput?.heavySharePct ?? 10;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Output Routing Split (Default vs Heavy)</h3>
            <p className="text-xs text-ink-3">
              {defaultOutput?.name || 'qwen3.8-flash'} handles{' '}
              <span className="font-mono font-semibold text-ink">{100 - currentHeavy}%</span> ·{' '}
              {heavyOutput?.name || 'deepseek-v4.1-flash'} handles{' '}
              <span className="font-mono font-semibold text-accent">{currentHeavy}%</span>
            </p>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              disabled={readOnly}
              value={currentHeavy}
              onChange={(e) => setHeavyDraft(Number(e.target.value))}
              className="w-40 accent-[var(--accent)] disabled:opacity-40"
            />
            {!readOnly && heavyOutput && (
              <button
                type="button"
                onClick={() => {
                  onUpdateShare(heavyOutput.id, currentHeavy);
                  setHeavyDraft(null);
                }}
                className="rounded-lg bg-accent-strong px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Apply {100 - currentHeavy}/{currentHeavy}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {models.map((m) => (
          <div key={m.id} className="rounded-xl border border-line bg-surface p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-semibold text-ink">{m.name}</h4>
                  <span className="rounded border border-line bg-base-2 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-3">
                    {m.role}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-ink-4">{m.id}</div>
              </div>

              <button
                type="button"
                disabled={readOnly}
                onClick={() => onToggleModel(m.id, !m.enabled)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                  m.enabled
                    ? 'border-ok/40 bg-ok/10 text-ok'
                    : 'border-danger/40 bg-danger/10 text-danger'
                }`}
              >
                {m.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-base p-2.5 font-mono text-[11px] tabular-nums">
              <div>
                <div className="text-ink-4">Rate / 1M</div>
                <div className="text-ink">₹{m.ratePerM.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-ink-4">Cached / 1M</div>
                <div className="text-ink">{m.cachedRatePerM !== null ? `₹${m.cachedRatePerM.toFixed(2)}` : '—'}</div>
              </div>
              <div>
                <div className="text-ink-4">Context</div>
                <div className="text-ink">{formatTokensCompact(m.contextWindow)}</div>
              </div>
            </div>

            <div className="flex items-center justify-between font-mono text-[11px] text-ink-3 tabular-nums">
              <span>
                Live Usage: {formatTokensCompact(m.usageInputTokens)} in / {formatTokensCompact(m.usageOutputTokens)} out
              </span>
              <span className="text-ink">Est. Cost: ₹{m.estimatedCostInr.toFixed(2)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlansSection({
  plans,
  readOnly,
  onCreatePlan,
  onEditPlan,
  onTogglePlanActive
}: {
  plans: AdminPlanItem[];
  readOnly: boolean;
  onCreatePlan: () => void;
  onEditPlan: (plan: AdminPlanItem) => void;
  onTogglePlanActive: (plan: AdminPlanItem) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">Plan Catalog</h3>
          <p className="text-xs text-ink-3">Starter (₹649 one-time = 10M input + 3M output) and Free (BYOK)</p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={onCreatePlan}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent-strong px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            New Plan
          </button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {plans.map((p) => (
          <div key={p.id} className="rounded-xl border border-line bg-surface p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-semibold text-ink">{p.name}</h4>
                  <span className="font-mono text-[11px] text-ink-4">({p.id})</span>
                </div>
                <p className="mt-1 text-xs text-ink-3">{p.description}</p>
              </div>
              <div className="text-right font-mono">
                <div className="text-lg font-bold text-ink tabular-nums">₹{p.priceInr}</div>
                <div className="text-[10px] text-ink-4">{p.oneTime ? 'one-time' : 'recurring'}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-base p-3 font-mono text-[11px] tabular-nums">
              <div>
                <div className="text-ink-4">Input Allowance</div>
                <div className="text-ink">
                  {formatTokensCompact(p.baseInputTokens + p.giftInputTokens)} ({formatTokensCompact(p.baseInputTokens)} + {formatTokensCompact(p.giftInputTokens)} gift)
                </div>
              </div>
              <div>
                <div className="text-ink-4">Output Allowance</div>
                <div className="text-ink">
                  {formatTokensCompact(p.baseOutputTokens + p.giftOutputTokens)} ({formatTokensCompact(p.baseOutputTokens)} + {formatTokensCompact(p.giftOutputTokens)} gift)
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className={`font-mono text-[11px] uppercase ${p.active ? 'text-ok' : 'text-warn'}`}>
                {p.active ? 'Active' : 'Paused'} · {p.byokAllowed ? 'BYOK Allowed' : 'No BYOK'}
              </span>
              {!readOnly && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onTogglePlanActive(p)}
                    className="rounded-lg border border-line bg-base-2 px-2.5 py-1 text-xs font-medium text-ink cursor-pointer"
                  >
                    {p.active ? 'Pause' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditPlan(p)}
                    className="rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent cursor-pointer"
                  >
                    Edit Limits
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AuditSection({
  items,
  actorFilter,
  actionFilter,
  targetFilter,
  onActorChange,
  onActionChange,
  onTargetChange
}: {
  items: AdminAuditItem[];
  actorFilter: string;
  actionFilter: string;
  targetFilter: string;
  onActorChange: (v: string) => void;
  onActionChange: (v: string) => void;
  onTargetChange: (v: string) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-3 pr-2 border-r border-line">
            <Lock className="h-3.5 w-3.5 text-accent" />
            Append-only immutable trail
          </span>
          <input
            type="search"
            value={actorFilter}
            onChange={(e) => onActorChange(e.target.value)}
            placeholder="Filter by actor email…"
            className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
          />
          <input
            type="search"
            value={actionFilter}
            onChange={(e) => onActionChange(e.target.value)}
            placeholder="Action (e.g. grant, refund)…"
            className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
          />
          <select
            value={targetFilter}
            onChange={(e) => onTargetChange(e.target.value)}
            className="rounded-lg border border-line bg-base px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">All Targets</option>
            <option value="user">User</option>
            <option value="payment">Payment</option>
            <option value="model">Model</option>
            <option value="plan">Plan</option>
            <option value="settings">Settings</option>
            <option value="session">Session</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() =>
            void downloadAdminCsv(
              `/api/admin/audit/export.csv?actor=${encodeURIComponent(actorFilter)}&action=${encodeURIComponent(actionFilter)}&targetType=${encodeURIComponent(targetFilter)}`,
              'shadrox-audit-log.csv',
              resolveReviewTokenFromWindow()
            )
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-line-2 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-base-2 text-[11px] uppercase tracking-wider text-ink-3">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-3 py-3">Actor</th>
              <th className="px-3 py-3">Action</th>
              <th className="px-3 py-3">Target</th>
              <th className="px-3 py-3">IP</th>
              <th className="px-3 py-3">Diff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-ink-3">No audit events recorded yet.</td>
              </tr>
            ) : (
              items.map((a) => (
                <Fragment key={a.id}>
                  <tr className="hover:bg-base-2">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-ink-3 tabular-nums">
                      {a.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-ink">
                      {a.actorEmail} <span className="text-ink-4">({a.actorRole})</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-accent">{a.action}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-ink-2">
                      [{a.targetType}] {a.targetLabel || a.targetId}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-ink-4">{a.ipAddress || '—'}</td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expandedId === a.id ? null : a.id)}
                        className="font-mono text-[11px] text-ink-2 underline decoration-dotted cursor-pointer"
                      >
                        {expandedId === a.id ? 'Hide JSON' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                  {expandedId === a.id && (
                    <tr className="bg-base-2">
                      <td colSpan={6} className="px-4 py-3 font-mono text-[11px] text-ink-2">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <div className="mb-1 text-ink-4">Before</div>
                            <pre className="overflow-x-auto whitespace-pre-wrap rounded border border-line bg-base p-2">
                              {a.beforeJson || 'null'}
                            </pre>
                          </div>
                          <div>
                            <div className="mb-1 text-ink-4">After</div>
                            <pre className="overflow-x-auto whitespace-pre-wrap rounded border border-line bg-base p-2">
                              {a.afterJson || 'null'}
                            </pre>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SettingsSection({
  settings,
  totpEnabled,
  readOnly,
  reviewers,
  onSaveSettings,
  onOpenTotpSetup,
  onOpenReviewLinkModal,
  onGrantReviewer,
  onRevokeReviewer
}: {
  settings: AdminSettingsPayload | null;
  totpEnabled: boolean;
  readOnly: boolean;
  reviewers: AdminReviewerGrant[];
  onSaveSettings: (patch: Partial<AdminSettingsPayload>) => Promise<void>;
  onOpenTotpSetup: () => void;
  onOpenReviewLinkModal: () => void;
  onGrantReviewer: (email: string, label: string) => Promise<void>;
  onRevokeReviewer: (grantId: string) => Promise<void>;
}) {
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const [burnDraft, setBurnDraft] = useState<string | null>(null);
  const [reviewerEmail, setReviewerEmail] = useState('');
  const [reviewerLabel, setReviewerLabel] = useState('');
  const [reviewerSubmitting, setReviewerSubmitting] = useState(false);
  if (!settings) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-line bg-surface p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-ink">Platform Feature Flags & Limits</h3>
          </div>
          {readOnly && <span className="font-mono text-[11px] text-warn">Read-Only</span>}
        </div>

        <div className="space-y-3 text-xs">
          {(
            [
              ['maintenanceMode', 'Maintenance Mode (pauses metering & checkout)'],
              ['signupsEnabled', 'New User Signups Enabled'],
              ['starterCheckoutEnabled', 'Starter ₹649 Checkout Enabled'],
              ['byokEnabled', 'BYOK Calls Enabled']
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center justify-between rounded-lg border border-line bg-base px-3 py-2.5"
            >
              <span className="text-ink-2">{label}</span>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={settings[key]}
                onChange={(e) => void onSaveSettings({ [key]: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)] disabled:opacity-40"
              />
            </label>
          ))}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label className="mb-1 block text-ink-3">Global Rate Limit (/min)</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  disabled={readOnly}
                  value={rateDraft ?? String(settings.globalRateLimitPerMin)}
                  onChange={(e) => setRateDraft(e.target.value)}
                  className="w-full rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-ink disabled:opacity-50"
                />
                {!readOnly && rateDraft !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      void onSaveSettings({ globalRateLimitPerMin: Number(rateDraft) || 120 });
                      setRateDraft(null);
                    }}
                    className="rounded-lg bg-accent-strong px-2.5 text-white cursor-pointer"
                  >
                    Save
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-ink-3">Burn Alert Ceiling (₹/user)</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  disabled={readOnly}
                  value={burnDraft ?? String(settings.burnAlertThresholdInr)}
                  onChange={(e) => setBurnDraft(e.target.value)}
                  className="w-full rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-ink disabled:opacity-50"
                />
                {!readOnly && burnDraft !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      void onSaveSettings({ burnAlertThresholdInr: Number(burnDraft) || 270 });
                      setBurnDraft(null);
                    }}
                    className="rounded-lg bg-accent-strong px-2.5 text-white cursor-pointer"
                  >
                    Save
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-surface p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-semibold text-ink">Provider Integrations Health</h3>
          <div className="flex items-center justify-between rounded-lg border border-line bg-base px-3 py-2">
            <span className="text-ink-2">Email Provider ({settings.emailProviderStatus.provider})</span>
            <span className={`font-mono ${settings.emailProviderStatus.configured ? 'text-ok' : 'text-warn'}`}>
              {settings.emailProviderStatus.configured ? 'Configured' : 'Dev Preview'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-line bg-base px-3 py-2">
            <span className="text-ink-2">Razorpay INR Gateway</span>
            <span className={`font-mono ${settings.billingStatus.razorpayConfigured ? 'text-ok' : 'text-warn'}`}>
              {settings.billingStatus.razorpayConfigured ? 'Live Keys' : settings.billingStatus.sandboxMode ? 'Sandbox Mode' : 'Missing'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-line bg-base px-3 py-2">
            <span className="text-ink-2">Stripe Optional Flag</span>
            <span className="font-mono text-ink-3">{settings.billingStatus.stripeEnabled ? 'Enabled' : 'Off'}</span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-ink">Admin Security & Stakeholder Access</h3>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-base p-3">
            <div>
              <div className="font-medium text-ink">Authenticator TOTP 2FA</div>
              <div className="text-ink-3">{totpEnabled ? 'Active on your admin account' : 'Optional — email OTP active as fallback'}</div>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={onOpenTotpSetup}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 font-medium text-ink cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5 text-accent" />
                {totpEnabled ? 'Rotate TOTP' : 'Enable TOTP'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-base p-3">
            <div>
              <div className="font-medium text-ink">Supervisor Read-Only Link</div>
              <div className="text-ink-3">Generate a time-limited `/adminreview` link with zero mutation access</div>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={onOpenReviewLinkModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-white cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Create Review Link
              </button>
            )}
          </div>

          <div className="rounded-lg border border-line bg-base p-3 space-y-2.5">
            <div>
              <div className="font-medium text-ink">Dynamic Read-Only Reviewers (`/adminreview`)</div>
              <div className="text-ink-3">
                Grant or revoke server-enforced read-only reviewer access by email or active review link
              </div>
            </div>

            {!readOnly && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!reviewerEmail.trim()) return;
                  setReviewerSubmitting(true);
                  try {
                    await onGrantReviewer(reviewerEmail.trim(), reviewerLabel.trim());
                    setReviewerEmail('');
                    setReviewerLabel('');
                  } finally {
                    setReviewerSubmitting(false);
                  }
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="email"
                  required
                  value={reviewerEmail}
                  onChange={(e) => setReviewerEmail(e.target.value)}
                  placeholder="reviewer@company.com"
                  className="min-w-[170px] flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-ink"
                />
                <input
                  type="text"
                  value={reviewerLabel}
                  onChange={(e) => setReviewerLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="w-36 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-ink"
                />
                <button
                  type="submit"
                  disabled={reviewerSubmitting}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {reviewerSubmitting ? 'Granting…' : 'Grant Reviewer'}
                </button>
              </form>
            )}

            {reviewers.length === 0 ? (
              <div className="text-[11px] text-ink-4">No dynamic reviewer grants or review links issued yet.</div>
            ) : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {reviewers.map((rev) => (
                  <div
                    key={rev.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[11px] text-ink">{rev.email}</span>
                        <span className="rounded border border-line bg-base-2 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-3">
                          {rev.kind}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                            rev.active ? 'bg-ok/15 text-ok' : 'bg-danger/15 text-danger'
                          }`}
                        >
                          {rev.active ? 'Active' : rev.revokedAt ? 'Revoked' : 'Expired'}
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-ink-4">
                        {rev.label} · granted by {rev.grantedBy}
                      </div>
                    </div>
                    {!readOnly && rev.active && (
                      <button
                        type="button"
                        onClick={() => void onRevokeReviewer(rev.id)}
                        className="shrink-0 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1 text-[11px] font-medium text-danger hover:bg-danger/20 cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
