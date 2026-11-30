import { useState } from 'react';
import {
  Ban,
  Check,
  Coins,
  Copy,
  KeyRound,
  Mail,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UserCheck,
  X
} from 'lucide-react';
import {
  adminApi,
  type AdminPlanItem,
  type AdminUserDetail,
  type TwoFactorPayload
} from './adminApi';
import { formatTokensCompact } from './AdminCharts';

export function TwoFactorPromptModal({
  title,
  description,
  totpEnabled,
  onCancel,
  onConfirm
}: {
  title: string;
  description: string;
  totpEnabled: boolean;
  onCancel: () => void;
  onConfirm: (twoFa: TwoFactorPayload) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [devPreview, setDevPreview] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSendOtp = async () => {
    setSendingOtp(true);
    setError(null);
    try {
      const res = await adminApi.sendTwoFactorChallenge();
      setChallengeToken(res.challengeToken);
      setDevPreview(res.devOtpPreview ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Enter the 6-digit verification code.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(
        challengeToken
          ? { emailOtp: code.trim(), challengeToken }
          : { totpCode: code.trim() }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent-line bg-accent-soft text-accent">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-ink">{title}</h3>
              <p className="text-xs text-ink-3">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close 2FA dialog"
            className="rounded-lg p-1 text-ink-3 hover:bg-surface-2 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          {!challengeToken && (
            <div className="rounded-xl border border-line bg-base-2 p-3 text-xs text-ink-2">
              {totpEnabled
                ? 'Enter your 6-digit TOTP authenticator code, or request a one-time email OTP.'
                : 'Send a one-time 6-digit email OTP to authorize this sensitive admin action.'}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={sendingOtp}
              onClick={() => void handleSendOtp()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-base-2 px-3 py-2 text-xs font-medium text-ink hover:border-line-2 disabled:opacity-60 cursor-pointer"
            >
              <Mail className="h-3.5 w-3.5 text-accent" />
              {sendingOtp ? 'Sending…' : challengeToken ? 'Resend Email OTP' : 'Send Email OTP'}
            </button>
            {challengeToken && (
              <span className="font-mono text-[11px] text-ok">Email OTP active (5m)</span>
            )}
          </div>

          {devPreview && (
            <div className="rounded-lg border border-accent-line bg-accent-soft px-3 py-2 font-mono text-xs text-accent">
              Dev preview OTP: <strong>{devPreview}</strong>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">
              6-digit verification code
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-sm text-ink focus:border-accent-line focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-line px-3.5 py-2 text-xs font-medium text-ink-2 hover:bg-surface-2 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-accent-strong px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Verifying…' : 'Verify & Execute'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function GrantTokensModal({
  userEmail,
  onClose,
  onSubmit
}: {
  userEmail: string;
  onClose: () => void;
  onSubmit: (payload: { inputTokens: number; outputTokens: number; reason: string; kind: 'grant' | 'adjustment' }) => void;
}) {
  const [inputM, setInputM] = useState('2');
  const [outputM, setOutputM] = useState('1');
  const [reason, setReason] = useState('Support goodwill token grant');
  const [kind, setKind] = useState<'grant' | 'adjustment'>('grant');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const inTokens = Math.round((Number(inputM) || 0) * 1_000_000);
    const outTokens = Math.round((Number(outputM) || 0) * 1_000_000);
    if (!reason.trim() || reason.trim().length < 3) return;
    onSubmit({ inputTokens: inTokens, outputTokens: outTokens, reason: reason.trim(), kind });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-ink">Grant / Adjust Tokens</h3>
            <p className="font-mono text-xs text-ink-3">{userEmail}</p>
          </div>
          <button
            type="button"
            aria-label="Close grant tokens modal"
            onClick={onClose}
            className="rounded-lg p-1 text-ink-3 hover:bg-surface-2 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-2">Input delta (Millions)</label>
              <input
                type="number"
                step="0.5"
                value={inputM}
                onChange={(e) => setInputM(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-sm text-ink focus:border-accent-line focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-2">Output delta (Millions)</label>
              <input
                type="number"
                step="0.25"
                value={outputM}
                onChange={(e) => setOutputM(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-sm text-ink focus:border-accent-line focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">Ledger entry type</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as 'grant' | 'adjustment')}
              className="w-full rounded-xl border border-line bg-base px-3 py-2 text-xs text-ink"
            >
              <option value="grant">Manual Grant (+Gift allowance)</option>
              <option value="adjustment">Ledger Adjustment</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">Audit reason (required)</label>
            <input
              type="text"
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-line bg-base px-3 py-2 text-xs text-ink focus:border-accent-line focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-line px-3.5 py-2 text-xs font-medium text-ink-2 hover:bg-surface-2 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-accent-strong px-4 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
            >
              Continue to 2FA
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function UserDetailDrawer({
  detail,
  readOnly,
  onClose,
  onGrantClick,
  onResetUsage,
  onToggleBlock,
  onRoleChange,
  onImpersonate,
  onSoftDelete
}: {
  detail: AdminUserDetail;
  readOnly: boolean;
  onClose: () => void;
  onGrantClick: () => void;
  onResetUsage: () => void;
  onToggleBlock: (blocked: boolean) => void;
  onRoleChange: (role: 'user' | 'admin' | 'review') => void;
  onImpersonate: () => void;
  onSoftDelete: () => void;
}) {
  const { user, entitlement, payments, sessions, ledger, auditTrail } = detail;
  const inPct =
    entitlement.inputTotalAllowance > 0
      ? Math.min(100, Math.round((entitlement.inputRemaining / entitlement.inputTotalAllowance) * 100))
      : 0;
  const outPct =
    entitlement.outputTotalAllowance > 0
      ? Math.min(100, Math.round((entitlement.outputRemaining / entitlement.outputTotalAllowance) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-line bg-base shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-ink">{user.name || user.email}</h2>
              <span className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-2">
                {user.role || 'user'}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                  user.status === 'blocked'
                    ? 'bg-danger/15 text-danger'
                    : user.status === 'deleted'
                      ? 'bg-surface-2 text-ink-4'
                      : 'bg-ok/15 text-ok'
                }`}
              >
                {user.status || 'active'}
              </span>
            </div>
            <p className="truncate font-mono text-xs text-ink-3">{user.email} · {user.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close user drawer"
            className="rounded-lg border border-line p-1.5 text-ink-3 hover:bg-surface hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Entitlement + Base/Gift split */}
          <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">
                Plan: {entitlement.planName} ({entitlement.status})
              </span>
              <span className="font-mono text-xs text-ink-3 tabular-nums">
                {entitlement.purchasedAt ? `Purchased ${entitlement.purchasedAt.slice(0, 10)}` : 'Free tier'}
              </span>
            </div>

            <div className="space-y-2">
              <div>
                <div className="mb-1 flex justify-between font-mono text-xs text-ink-2 tabular-nums">
                  <span>Input Remaining</span>
                  <span>
                    {formatTokensCompact(entitlement.inputRemaining)} / {formatTokensCompact(entitlement.inputTotalAllowance)} (base {formatTokensCompact(entitlement.inputBaseAllowance)} + gift {formatTokensCompact(entitlement.inputGiftAllowance)})
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-base-2">
                  <div className="h-full bg-accent transition-all" style={{ width: `${inPct}%` }} />
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between font-mono text-xs text-ink-2 tabular-nums">
                  <span>Output Remaining</span>
                  <span>
                    {formatTokensCompact(entitlement.outputRemaining)} / {formatTokensCompact(entitlement.outputTotalAllowance)} (base {formatTokensCompact(entitlement.outputBaseAllowance)} + gift {formatTokensCompact(entitlement.outputGiftAllowance)})
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-base-2">
                  <div className="h-full bg-ok transition-all" style={{ width: `${outPct}%` }} />
                </div>
              </div>
            </div>

            {entitlement.perModel.length > 0 && (
              <div className="border-t border-line pt-2.5">
                <div className="mb-1.5 text-[11px] font-medium text-ink-3">Per-model consumption</div>
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {entitlement.perModel.map((m) => (
                    <div
                      key={m.modelId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-[11px] text-ink-2 tabular-nums"
                    >
                      <span className="truncate">{m.modelId}</span>
                      <span className="shrink-0 whitespace-nowrap">
                        {formatTokensCompact(m.input)} / {formatTokensCompact(m.output)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Admin actions (disabled/hidden in review mode) */}
          <div className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Account Controls</span>
              {readOnly && (
                <span className="font-mono text-[11px] text-warn">Disabled in Review Mode</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={readOnly}
                onClick={onGrantClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-accent-line disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Coins className="h-3.5 w-3.5 text-accent" />
                Grant Tokens
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={onResetUsage}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-line-2 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5 text-ink-2" />
                Reset Usage
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onToggleBlock(user.status !== 'blocked')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-warn disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Ban className="h-3.5 w-3.5 text-warn" />
                {user.status === 'blocked' ? 'Unblock User' : 'Block User'}
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={onImpersonate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-base-2 px-3 py-1.5 text-xs font-medium text-ink hover:border-accent-line disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <UserCheck className="h-3.5 w-3.5 text-accent" />
                Impersonate (View-as)
              </button>
              <select
                disabled={readOnly}
                value={user.role || 'user'}
                onChange={(e) => onRoleChange(e.target.value as 'user' | 'admin' | 'review')}
                className="rounded-lg border border-line bg-base-2 px-2.5 py-1.5 text-xs text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                <option value="user">Role: user</option>
                <option value="review">Role: review</option>
                <option value="admin">Role: admin</option>
              </select>
              <button
                type="button"
                disabled={readOnly || user.status === 'deleted'}
                onClick={onSoftDelete}
                className="inline-flex items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Soft Delete
              </button>
            </div>
          </div>

          {/* Payments & Active Sessions */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <h4 className="mb-2 text-xs font-semibold text-ink">Payment History ({payments.length})</h4>
              {payments.length === 0 ? (
                <p className="text-xs text-ink-4">No payments recorded.</p>
              ) : (
                <div className="space-y-2">
                  {payments.map((p) => (
                    <div key={p.id} className="rounded-lg border border-line bg-base p-2 font-mono text-[11px] tabular-nums">
                      <div className="flex justify-between text-ink">
                        <span>₹{p.amountInr} · {p.provider}</span>
                        <span className="uppercase">{p.status}</span>
                      </div>
                      <div className="truncate text-ink-4">{p.externalOrderId}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-line bg-surface p-3.5">
              <h4 className="mb-2 text-xs font-semibold text-ink">Active Sessions ({sessions.length})</h4>
              {sessions.length === 0 ? (
                <p className="text-xs text-ink-4">No active sessions.</p>
              ) : (
                <div className="space-y-2">
                  {sessions.map((s) => (
                    <div key={s.id} className="rounded-lg border border-line bg-base p-2 font-mono text-[11px]">
                      <div className="flex justify-between text-ink">
                        <span>{s.kind}</span>
                        <span>{s.ipAddress || 'local'}</span>
                      </div>
                      <div className="truncate text-ink-4">{s.userAgent || 'Browser'}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent Ledger + Audit Trail */}
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <h4 className="mb-2 text-xs font-semibold text-ink">Recent Ledger ({ledger.length})</h4>
            {ledger.length === 0 ? (
              <p className="text-xs text-ink-4">No ledger movements yet.</p>
            ) : (
              <div className="space-y-1.5">
                {ledger.slice(0, 10).map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-[11px] tabular-nums"
                  >
                    <span className="truncate text-ink-2">
                      [{l.kind}] {l.modelId} · {l.reason}
                    </span>
                    <span className="shrink-0 text-ink">
                      {l.inputDelta >= 0 ? `+${formatTokensCompact(l.inputDelta)}` : formatTokensCompact(l.inputDelta)} in /{' '}
                      {l.outputDelta >= 0 ? `+${formatTokensCompact(l.outputDelta)}` : formatTokensCompact(l.outputDelta)} out
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-line bg-surface p-3.5">
            <h4 className="mb-2 text-xs font-semibold text-ink">Audit Trail ({auditTrail.length})</h4>
            {auditTrail.length === 0 ? (
              <p className="text-xs text-ink-4">No audit entries for this user.</p>
            ) : (
              <div className="space-y-1.5">
                {auditTrail.slice(0, 12).map((a) => (
                  <div key={a.id} className="rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-[11px]">
                    <div className="flex justify-between text-ink">
                      <span>{a.action}</span>
                      <span className="text-ink-4">{a.createdAt.slice(0, 19).replace('T', ' ')}</span>
                    </div>
                    <div className="text-ink-3">Actor: {a.actorEmail}</div>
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

export function PlanEditorModal({
  initialPlan,
  onClose,
  onSave
}: {
  initialPlan: AdminPlanItem | null;
  onClose: () => void;
  onSave: (payload: Omit<AdminPlanItem, 'updatedAt'>) => Promise<void>;
}) {
  const [id, setId] = useState(initialPlan?.id ?? 'pro_pack');
  const [name, setName] = useState(initialPlan?.name ?? 'Pro Pack');
  const [description, setDescription] = useState(initialPlan?.description ?? '');
  const [priceInr, setPriceInr] = useState(String(initialPlan?.priceInr ?? 1299));
  const [baseInputTokens, setBaseInputTokens] = useState(String(initialPlan?.baseInputTokens ?? 12_000_000));
  const [giftInputTokens, setGiftInputTokens] = useState(String(initialPlan?.giftInputTokens ?? 8_000_000));
  const [baseOutputTokens, setBaseOutputTokens] = useState(String(initialPlan?.baseOutputTokens ?? 4_000_000));
  const [giftOutputTokens, setGiftOutputTokens] = useState(String(initialPlan?.giftOutputTokens ?? 2_000_000));
  const [byokAllowed, setByokAllowed] = useState(initialPlan?.byokAllowed ?? true);
  const [active, setActive] = useState(initialPlan?.active ?? true);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        id: id.trim().toLowerCase(),
        name: name.trim(),
        description: description.trim(),
        priceInr: Math.max(0, Number(priceInr) || 0),
        oneTime: true,
        autoRenew: false,
        baseInputTokens: Math.max(0, Number(baseInputTokens) || 0),
        giftInputTokens: Math.max(0, Number(giftInputTokens) || 0),
        baseOutputTokens: Math.max(0, Number(baseOutputTokens) || 0),
        giftOutputTokens: Math.max(0, Number(giftOutputTokens) || 0),
        byokAllowed,
        agentsAllowed: initialPlan?.agentsAllowed ?? false,
        teamAllowed: initialPlan?.teamAllowed ?? false,
        active
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">
            {initialPlan ? `Edit Plan: ${initialPlan.name}` : 'Create New Plan'}
          </h3>
          <button type="button" aria-label="Close plan modal" onClick={onClose} className="rounded-lg p-1 text-ink-3 hover:text-ink cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-ink-2">Plan ID</label>
              <input
                type="text"
                disabled={Boolean(initialPlan)}
                value={id}
                onChange={(e) => setId(e.target.value)}
                required
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink disabled:opacity-60"
              />
            </div>
            <div>
              <label className="mb-1 block text-ink-2">Display Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-xl border border-line bg-base px-3 py-2 text-ink"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-ink-2">Price (₹ INR One-Time)</label>
            <input
              type="number"
              value={priceInr}
              onChange={(e) => setPriceInr(e.target.value)}
              className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-ink-2">Base Input Tokens</label>
              <input
                type="number"
                value={baseInputTokens}
                onChange={(e) => setBaseInputTokens(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-ink-2">Gift Input Tokens</label>
              <input
                type="number"
                value={giftInputTokens}
                onChange={(e) => setGiftInputTokens(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-ink-2">Base Output Tokens</label>
              <input
                type="number"
                value={baseOutputTokens}
                onChange={(e) => setBaseOutputTokens(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-ink-2">Gift Output Tokens</label>
              <input
                type="number"
                value={giftOutputTokens}
                onChange={(e) => setGiftOutputTokens(e.target.value)}
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-ink"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-ink-2">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-line bg-base px-3 py-2 text-ink"
            />
          </div>
          <div className="flex items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-ink-2">
              <input type="checkbox" checked={byokAllowed} onChange={(e) => setByokAllowed(e.target.checked)} />
              BYOK Allowed
            </label>
            <label className="inline-flex items-center gap-2 text-ink-2">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              Active for Sale
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-line px-3.5 py-2 font-medium text-ink-2 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-accent-strong px-4 py-2 font-semibold text-white cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Plan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ReviewLinkModal({
  onClose
}: {
  onClose: () => void;
}) {
  const [ttl, setTtl] = useState(7200);
  const [issuedUrl, setIssuedUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleGenerate = async () => {
    setLoading(true);
    try {
      const res = await adminApi.createReviewToken(ttl);
      setIssuedUrl(`${window.location.origin}${res.reviewPath}`);
      setExpiresAt(res.expiresAt);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-ink">Issue Read-Only Review Link</h3>
          </div>
          <button type="button" aria-label="Close review link modal" onClick={onClose} className="rounded-lg p-1 text-ink-3 hover:text-ink cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-3">
          Stakeholders opening <code className="font-mono text-ink-2">/adminreview</code> with this signed link can view all metrics, users, ledger, payments, and audit logs, while every write endpoint returns <code className="font-mono">403 Forbidden</code>.
        </p>

        <div className="mt-4 flex items-center gap-3">
          <select
            value={ttl}
            onChange={(e) => setTtl(Number(e.target.value))}
            className="rounded-xl border border-line bg-base px-3 py-2 text-xs text-ink"
          >
            <option value={1800}>Valid for 30 minutes</option>
            <option value={7200}>Valid for 2 hours</option>
            <option value={86400}>Valid for 24 hours</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerate()}
            className="rounded-xl bg-accent-strong px-4 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer"
          >
            {loading ? 'Generating…' : 'Generate Signed Link'}
          </button>
        </div>

        {issuedUrl && (
          <div className="mt-4 space-y-2 rounded-xl border border-line bg-base-2 p-3">
            <div data-testid="issued-review-url" className="break-all font-mono text-[11px] text-ink">{issuedUrl}</div>
            <div className="flex items-center justify-between text-[11px] text-ink-3">
              <span>Expires: {expiresAt}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(issuedUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 font-medium text-ink cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy Link'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function TotpSetupModal({
  onClose,
  onEnabled
}: {
  onClose: () => void;
  onEnabled: () => void;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleInit = async () => {
    setError(null);
    const res = await adminApi.setupTotp();
    setSecret(res.secret);
    setUri(res.otpauthUri);
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await adminApi.confirmTotp(code);
      onEnabled();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid authenticator code.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">Configure Admin TOTP 2FA</h3>
          <button type="button" aria-label="Close TOTP setup modal" onClick={onClose} className="rounded-lg p-1 text-ink-3 hover:text-ink cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!secret ? (
          <div className="mt-4 space-y-3 text-xs text-ink-2">
            <p>Generate a Base32 TOTP secret to pair with Google Authenticator, 1Password, or Authy.</p>
            <button
              type="button"
              onClick={() => void handleInit()}
              className="rounded-xl bg-accent-strong px-4 py-2 font-semibold text-white cursor-pointer"
            >
              Generate TOTP Secret
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleVerify(e)} className="mt-4 space-y-3 text-xs">
            <div className="rounded-xl border border-line bg-base-2 p-3 font-mono">
              <div className="text-ink-3">Base32 Secret</div>
              <div className="mt-1 select-all text-sm font-semibold text-ink">{secret}</div>
              {uri && <div className="mt-2 break-all text-[10px] text-ink-4">{uri}</div>}
            </div>
            <div>
              <label className="mb-1 block text-ink-2">Confirm 6-digit code from app</label>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-sm text-ink"
              />
            </div>
            {error && <p className="text-danger">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-xl border border-line px-3 py-2 text-ink-2 cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-accent-strong px-4 py-2 font-semibold text-white cursor-pointer">
                Activate TOTP
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
