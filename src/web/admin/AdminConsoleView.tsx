import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Coins,
  Cpu,
  CreditCard,
  Eye,
  FileText,
  Layers,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sun,
  Users,
  X
} from 'lucide-react';
import { ShadRoxLogo } from '../../components/Logo';
import type { OverviewAnalytics } from '../../lib/adminMetrics';
import { cycleThemeMode, getResolvedTheme, subscribeTheme, type ResolvedTheme } from '../../lib/theme';
import { webApi } from '../apiClient';
import type { WebUser } from '../types';
import {
  adminApi,
  clearStoredReviewToken,
  resolveReviewTokenFromWindow,
  type AdminAuditItem,
  type AdminLedgerItem,
  type AdminModelItem,
  type AdminPaymentItem,
  type AdminPlanItem,
  type AdminReviewerGrant,
  type AdminSectionKey,
  type AdminSessionInfo,
  type AdminSettingsPayload,
  type AdminUserDetail,
  type AdminUserItem,
  type TwoFactorPayload
} from './adminApi';
import {
  GrantTokensModal,
  PlanEditorModal,
  ReviewLinkModal,
  TotpSetupModal,
  TwoFactorPromptModal,
  UserDetailDrawer
} from './AdminModals';
import {
  AuditSection,
  LedgerSection,
  ModelsSection,
  OverviewSection,
  PaymentsSection,
  PlansSection,
  SettingsSection,
  UsersSection
} from './AdminSections';

const NAV_ITEMS: Array<{ key: AdminSectionKey; label: string; icon: typeof BarChart3 }> = [
  { key: 'overview', label: 'Overview', icon: BarChart3 },
  { key: 'users', label: 'Users', icon: Users },
  { key: 'tokens', label: 'Tokens / Usage', icon: Coins },
  { key: 'payments', label: 'Payments', icon: CreditCard },
  { key: 'models', label: 'Models', icon: Cpu },
  { key: 'plans', label: 'Plans', icon: Layers },
  { key: 'audit', label: 'Audit Log', icon: FileText },
  { key: 'settings', label: 'Settings', icon: Settings }
];

type PendingTwoFactorAction =
  | {
      type: 'grant';
      userId: string;
      userEmail: string;
      inputTokens: number;
      outputTokens: number;
      reason: string;
      kind: 'grant' | 'adjustment';
    }
  | { type: 'role'; userId: string; userEmail: string; role: 'user' | 'admin' | 'review' }
  | { type: 'delete'; userId: string; userEmail: string }
  | { type: 'impersonate'; userId: string; userEmail: string }
  | { type: 'refund'; orderId: string; userEmail: string; amountInr: number }
  | { type: 'resetUsage'; userId: string; userEmail: string }
  | { type: 'block'; userId: string; userEmail: string; blocked: boolean }
  | {
      type: 'model';
      modelId: string;
      patch: { enabled?: boolean; ratePerM?: number; cachedRatePerM?: number | null; heavySharePct?: number };
      successText: string;
    }
  | { type: 'plan'; plan: Omit<AdminPlanItem, 'updatedAt'>; successText: string }
  | {
      type: 'settings';
      patch: Partial<{
        maintenanceMode: boolean;
        signupsEnabled: boolean;
        starterCheckoutEnabled: boolean;
        byokEnabled: boolean;
        globalRateLimitPerMin: number;
        burnAlertThresholdInr: number;
      }>;
    }
  | { type: 'reviewToken'; ttlSeconds: number };

export function AdminConsoleView({
  routeReadOnly,
  currentUser,
  onNavigate,
  onAuthRefresh
}: {
  routeReadOnly: boolean;
  currentUser: WebUser | null;
  onNavigate: (path: string) => void;
  onAuthRefresh: () => Promise<void>;
}) {
  const [theme, setTheme] = useState<ResolvedTheme>(() => getResolvedTheme());
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [section, setSection] = useState<AdminSectionKey>('overview');
  const [rangeDays, setRangeDays] = useState<7 | 30>(7);
  const [globalSearch, setGlobalSearch] = useState('');

  const [session, setSession] = useState<AdminSessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    hasAdmin: boolean;
    passcodeRequired: boolean;
    secretLoginEnabled?: boolean;
    allowlistConfigured?: boolean;
  } | null>(null);

  // Auth / bootstrap form state when denied
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('ShadRox Owner');
  const [claimPasscode, setClaimPasscode] = useState('');
  const [adminSecretInput, setAdminSecretInput] = useState('');
  const [reviewTokenInput, setReviewTokenInput] = useState('');
  const [gateSubmitting, setGateSubmitting] = useState(false);

  // Data states
  const [overview, setOverview] = useState<OverviewAnalytics | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [usersData, setUsersData] = useState<{ items: AdminUserItem[]; total: number; page: number; pageSize: number }>({
    items: [],
    total: 0,
    page: 1,
    pageSize: 25
  });
  const [usersLoading, setUsersLoading] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userPlan, setUserPlan] = useState('all');
  const [userStatus, setUserStatus] = useState('all');
  const [userRole, setUserRole] = useState('all');
  const [userSortBy, setUserSortBy] = useState('createdAt');
  const [userSortDir, setUserSortDir] = useState<'asc' | 'desc'>('desc');
  const [userPage, setUserPage] = useState(1);

  const [selectedUserDetail, setSelectedUserDetail] = useState<AdminUserDetail | null>(null);

  const [ledgerData, setLedgerData] = useState<{ items: AdminLedgerItem[]; flaggedUsers: AdminUserItem[] }>({
    items: [],
    flaggedUsers: []
  });
  const [ledgerKind, setLedgerKind] = useState('all');
  const [ledgerNearOnly, setLedgerNearOnly] = useState(false);
  const [ledgerSearch, setLedgerSearch] = useState('');

  const [paymentsData, setPaymentsData] = useState<{
    items: AdminPaymentItem[];
    totals: { totalOrders: number; paidRevenueInr: number; refundedInr: number; netRevenueInr: number };
  }>({
    items: [],
    totals: { totalOrders: 0, paidRevenueInr: 0, refundedInr: 0, netRevenueInr: 0 }
  });
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [paymentSearch, setPaymentSearch] = useState('');

  const [models, setModels] = useState<AdminModelItem[]>([]);
  const [plans, setPlans] = useState<AdminPlanItem[]>([]);
  const [auditItems, setAuditItems] = useState<AdminAuditItem[]>([]);
  const [auditActor, setAuditActor] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditTarget, setAuditTarget] = useState('all');

  const [settings, setSettings] = useState<AdminSettingsPayload | null>(null);
  const [reviewers, setReviewers] = useState<AdminReviewerGrant[]>([]);

  // Modals & toast
  const [grantTarget, setGrantTarget] = useState<{ id: string; email: string } | null>(null);
  const [pending2fa, setPending2fa] = useState<PendingTwoFactorAction | null>(null);
  const [planEditor, setPlanEditor] = useState<{ open: boolean; plan: AdminPlanItem | null }>({ open: false, plan: null });
  const [reviewLinkModalOpen, setReviewLinkModalOpen] = useState(false);
  const [reviewIssued, setReviewIssued] = useState<{ url: string; expiresAt: string } | null>(null);
  const [totpModalOpen, setTotpModalOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3800);
  }, []);

  useEffect(() => subscribeTheme(() => setTheme(getResolvedTheme())), []);

  const readOnly = routeReadOnly || !session?.canWrite;

  const loadSession = useCallback(async () => {
    setSessionLoading(true);
    setSessionError(null);
    try {
      const reviewTok = resolveReviewTokenFromWindow();
      const s = await adminApi.getSession(reviewTok);
      setSession(s);
    } catch (err) {
      setSession(null);
      setSessionError(err instanceof Error ? err.message : 'Admin authentication required.');
      const boot = await adminApi.getBootstrapStatus().catch(() => null);
      if (boot) setBootstrapStatus(boot);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession, currentUser?.id, currentUser?.role]);

  const loadActiveSection = useCallback(async () => {
    if (!session) return;
    const revTok = resolveReviewTokenFromWindow();
    if (section === 'overview') {
      setOverviewLoading(true);
      setOverviewError(null);
      try {
        const [ov, setRes] = await Promise.all([
          adminApi.getOverview(rangeDays, revTok),
          adminApi.getSettings(revTok)
        ]);
        setOverview(ov.overview);
        setSettings(setRes.settings);
      } catch (err) {
        setOverviewError(err instanceof Error ? err.message : 'Failed to load overview.');
      } finally {
        setOverviewLoading(false);
      }
    } else if (section === 'users') {
      setUsersLoading(true);
      try {
        const res = await adminApi.listUsers(
          {
            search: userSearch || globalSearch,
            plan: userPlan,
            status: userStatus,
            role: userRole,
            sortBy: userSortBy,
            sortDir: userSortDir,
            page: userPage,
            pageSize: 25
          },
          revTok
        );
        setUsersData({ items: res.items, total: res.total, page: res.page, pageSize: res.pageSize });
      } finally {
        setUsersLoading(false);
      }
    } else if (section === 'tokens') {
      const res = await adminApi.listLedger(
        { kind: ledgerKind, nearLimitOnly: ledgerNearOnly, search: ledgerSearch || globalSearch },
        revTok
      );
      setLedgerData({ items: res.items, flaggedUsers: res.flaggedUsers });
    } else if (section === 'payments') {
      const res = await adminApi.listPayments(
        { status: paymentStatus, search: paymentSearch || globalSearch },
        revTok
      );
      setPaymentsData({ items: res.items, totals: res.totals });
    } else if (section === 'models') {
      const res = await adminApi.listModels(revTok);
      setModels(res.models);
    } else if (section === 'plans') {
      const res = await adminApi.listPlans(revTok);
      setPlans(res.plans);
    } else if (section === 'audit') {
      const res = await adminApi.listAuditLogs(
        { actor: auditActor, action: auditAction, targetType: auditTarget },
        revTok
      );
      setAuditItems(res.items);
    } else if (section === 'settings') {
      const [setRes, revRes] = await Promise.all([
        adminApi.getSettings(revTok),
        adminApi.listReviewers(revTok).catch(() => ({ ok: true, reviewers: [] as AdminReviewerGrant[] }))
      ]);
      setSettings(setRes.settings);
      setReviewers(revRes.reviewers);
    }
  }, [
    session,
    section,
    rangeDays,
    userSearch,
    globalSearch,
    userPlan,
    userStatus,
    userRole,
    userSortBy,
    userSortDir,
    userPage,
    ledgerKind,
    ledgerNearOnly,
    ledgerSearch,
    paymentStatus,
    paymentSearch,
    auditActor,
    auditAction,
    auditTarget
  ]);

  useEffect(() => {
    void loadActiveSection();
  }, [loadActiveSection]);

  // Live 30s polling on Overview
  useEffect(() => {
    if (!session || section !== 'overview') return;
    const id = window.setInterval(() => {
      void loadActiveSection();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [session, section, loadActiveSection]);

  const openUserDetail = async (userId: string) => {
    try {
      const res = await adminApi.getUserDetail(userId, resolveReviewTokenFromWindow());
      setSelectedUserDetail(res.detail);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Could not load user profile.');
    }
  };

  const executePending2fa = async (twoFa: TwoFactorPayload) => {
    if (!pending2fa) return;
    if (pending2fa.type === 'grant') {
      await adminApi.grantTokens(pending2fa.userId, {
        inputTokens: pending2fa.inputTokens,
        outputTokens: pending2fa.outputTokens,
        reason: pending2fa.reason,
        kind: pending2fa.kind,
        ...twoFa
      });
      showToast('ok', `Updated tokens for ${pending2fa.userEmail}`);
      if (selectedUserDetail?.user.id === pending2fa.userId) await openUserDetail(pending2fa.userId);
    } else if (pending2fa.type === 'role') {
      await adminApi.changeUserRole(pending2fa.userId, pending2fa.role, twoFa);
      showToast('ok', `Updated role to ${pending2fa.role}`);
      if (selectedUserDetail?.user.id === pending2fa.userId) await openUserDetail(pending2fa.userId);
    } else if (pending2fa.type === 'delete') {
      await adminApi.softDeleteUser(pending2fa.userId, 'Admin console soft-delete', twoFa);
      showToast('ok', `Soft-deleted ${pending2fa.userEmail}`);
      setSelectedUserDetail(null);
    } else if (pending2fa.type === 'impersonate') {
      const res = await adminApi.impersonateUser(pending2fa.userId, twoFa);
      await onAuthRefresh();
      showToast('ok', `Viewing as ${res.user.email}`);
      onNavigate(res.redirectUrl);
    } else if (pending2fa.type === 'refund') {
      await adminApi.refundPayment(pending2fa.orderId, {
        reason: 'Admin issued refund',
        revokeEntitlement: true,
        ...twoFa
      });
      showToast('ok', `Refunded order ${pending2fa.orderId}`);
    } else if (pending2fa.type === 'resetUsage') {
      await adminApi.resetUsage(pending2fa.userId, 'Admin usage quota reset', twoFa);
      showToast('ok', `Reset token usage for ${pending2fa.userEmail}`);
      if (selectedUserDetail?.user.id === pending2fa.userId) await openUserDetail(pending2fa.userId);
    } else if (pending2fa.type === 'block') {
      await adminApi.setUserBlocked(
        pending2fa.userId,
        pending2fa.blocked,
        pending2fa.blocked ? 'Admin blocked user' : 'Admin unblocked user',
        twoFa
      );
      showToast('ok', `${pending2fa.blocked ? 'Blocked' : 'Unblocked'} ${pending2fa.userEmail}`);
      if (selectedUserDetail?.user.id === pending2fa.userId) await openUserDetail(pending2fa.userId);
    } else if (pending2fa.type === 'model') {
      await adminApi.updateModel(pending2fa.modelId, pending2fa.patch, twoFa);
      showToast('ok', pending2fa.successText);
    } else if (pending2fa.type === 'plan') {
      await adminApi.upsertPlan(pending2fa.plan, twoFa);
      showToast('ok', pending2fa.successText);
    } else if (pending2fa.type === 'settings') {
      const res = await adminApi.updateSettings(pending2fa.patch, twoFa);
      setSettings(res.settings);
      showToast('ok', 'Settings updated & audited');
    } else if (pending2fa.type === 'reviewToken') {
      const res = await adminApi.createReviewToken(pending2fa.ttlSeconds, twoFa);
      setReviewIssued({ url: `${window.location.origin}${res.reviewPath}`, expiresAt: res.expiresAt });
      showToast('ok', 'Signed review link issued');
    }
    setPending2fa(null);
    await loadActiveSection();
  };

  // Access Gate UI when unauthenticated or unauthorized
  if (sessionLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-base text-xs text-ink-3">
        Verifying administrator session…
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-base px-4 py-10 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <ShadRoxLogo className="h-7 w-7" />
              <div>
                <h1 className="font-display text-[16px] font-bold tracking-tight text-ink">
                  {routeReadOnly ? 'ShadRox Admin Review' : 'ShadRox Admin Console'}
                </h1>
                <p className="text-xs text-ink-3">
                  {routeReadOnly ? 'Strict read-only stakeholder portal' : 'Role-protected operations console'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink-3 hover:text-ink cursor-pointer"
            >
              Home
            </button>
          </div>

          {sessionError && (
            <div className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-ink">
              {sessionError}
            </div>
          )}

          {routeReadOnly && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!reviewTokenInput.trim()) return;
                window.history.replaceState(
                  {},
                  '',
                  `/adminreview?review_token=${encodeURIComponent(reviewTokenInput.trim())}`
                );
                void loadSession();
              }}
              className="space-y-2 rounded-xl border border-line bg-base-2 p-3.5 text-xs"
            >
              <label className="block font-medium text-ink">Open with Signed Review Token</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={reviewTokenInput}
                  onChange={(e) => setReviewTokenInput(e.target.value)}
                  placeholder="shx_rev_..."
                  className="flex-1 rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-ink"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-white cursor-pointer"
                >
                  Open
                </button>
              </div>
            </form>
          )}

          {!routeReadOnly && bootstrapStatus?.secretLoginEnabled && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!adminSecretInput.trim()) return;
                setGateSubmitting(true);
                setSessionError(null);
                try {
                  await adminApi.loginWithSecret(adminSecretInput.trim());
                  setAdminSecretInput('');
                  await loadSession();
                } catch (err) {
                  setSessionError(err instanceof Error ? err.message : 'Admin secret verification failed.');
                } finally {
                  setGateSubmitting(false);
                }
              }}
              className="space-y-2 rounded-xl border border-line bg-base-2 p-3.5 text-xs"
            >
              <label className="block font-medium text-ink">Primary Admin Secret Unlock</label>
              <div className="flex gap-2">
                <input
                  type="password"
                  required
                  value={adminSecretInput}
                  onChange={(e) => setAdminSecretInput(e.target.value)}
                  placeholder="Enter ADMIN_SECRET"
                  className="flex-1 rounded-lg border border-line bg-base px-2.5 py-1.5 font-mono text-ink"
                />
                <button
                  type="submit"
                  disabled={gateSubmitting}
                  className="rounded-lg bg-accent-strong px-3 py-1.5 font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  Unlock
                </button>
              </div>
            </form>
          )}

          {!currentUser ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setGateSubmitting(true);
                setSessionError(null);
                try {
                  await webApi.signin({ email: authEmail, password: authPassword });
                  await onAuthRefresh();
                  await loadSession();
                } catch (err) {
                  setSessionError(err instanceof Error ? err.message : 'Sign-in failed.');
                } finally {
                  setGateSubmitting(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div className="font-medium text-ink-2">Sign in with an Admin or Review account</div>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="admin@shadrox.cyou"
                className="w-full rounded-xl border border-line bg-base px-3 py-2 text-ink"
              />
              <input
                type="password"
                required
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-xl border border-line bg-base px-3 py-2 text-ink"
              />
              <button
                type="submit"
                disabled={gateSubmitting}
                className="w-full rounded-xl bg-accent-strong py-2.5 font-semibold text-white hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                {gateSubmitting ? 'Signing in…' : 'Sign In to Admin'}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/auth')}
                className="w-full rounded-xl border border-line py-2 text-ink-2 hover:bg-surface-2 cursor-pointer"
              >
                Use Google / GitHub Sign-In
              </button>
            </form>
          ) : (
            <div className="space-y-3 rounded-xl border border-line bg-base-2 p-3.5 text-xs">
              <div>
                Signed in as <span className="font-mono text-ink">{currentUser.email}</span> (role:{' '}
                <span className="font-mono">{currentUser.role || 'user'}</span>)
              </div>
              {!routeReadOnly && (!bootstrapStatus?.hasAdmin || bootstrapStatus?.passcodeRequired) && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setGateSubmitting(true);
                    setSessionError(null);
                    try {
                      await adminApi.claimAdmin({ name: authName, passcode: claimPasscode || undefined });
                      await onAuthRefresh();
                      await loadSession();
                    } catch (err) {
                      setSessionError(err instanceof Error ? err.message : 'Admin claim failed.');
                    } finally {
                      setGateSubmitting(false);
                    }
                  }}
                  className="space-y-2 border-t border-line pt-3"
                >
                  <div className="font-medium text-ink">First-Run Admin Bootstrap</div>
                  {bootstrapStatus?.passcodeRequired && (
                    <input
                      type="password"
                      value={claimPasscode}
                      onChange={(e) => setClaimPasscode(e.target.value)}
                      placeholder="ADMIN_PASSCODE"
                      className="w-full rounded-lg border border-line bg-base px-2.5 py-1.5 text-ink"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={gateSubmitting}
                    className="w-full rounded-lg bg-accent-strong py-2 font-semibold text-white cursor-pointer"
                  >
                    Claim Initial Admin Access
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-base text-ink">
      {/* Sidebar (Desktop) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-14 items-center justify-between border-b border-line px-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-2 text-left cursor-pointer"
          >
            <ShadRoxLogo className="h-6 w-6" />
            <span className="font-display text-sm font-bold tracking-tight text-ink">ShadRox</span>
            <span className="rounded border border-line bg-base-2 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-3">
              {readOnly ? 'Review' : 'Admin'}
            </span>
          </button>
        </div>

        <nav aria-label="Admin sections" className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border border-accent-line bg-accent-soft text-accent'
                    : 'border border-transparent text-ink-2 hover:bg-base-2 hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-line p-3 space-y-2 text-xs">
          <div className="truncate font-mono text-[11px] text-ink-2">{session.actor.actorEmail}</div>
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase text-ink-4">{session.actor.mode}</span>
            <button
              type="button"
              onClick={async () => {
                clearStoredReviewToken();
                await adminApi.signout().catch(() => {});
                await webApi.signout().catch(() => {});
                await onAuthRefresh();
                onNavigate('/');
              }}
              className="inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink cursor-pointer"
            >
              <LogOut className="h-3 w-3" />
              Exit
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 border-r border-line bg-surface p-4 flex flex-col">
            <div className="mb-4 flex items-center justify-between">
              <span className="font-display text-sm font-bold">ShadRox {readOnly ? 'Review' : 'Admin'}</span>
              <button type="button" onClick={() => setMobileNavOpen(false)} className="p-1 text-ink-3 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1 flex-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setSection(item.key);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium ${
                      section === item.key ? 'bg-accent-soft text-accent' : 'text-ink-2'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {readOnly && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warn/40 bg-warn/15 px-4 py-2 text-xs text-ink"
          >
            <div className="flex items-center gap-2 font-medium">
              <Eye className="h-4 w-4 text-warn shrink-0" />
              <span>
                Review mode — read only. Every mutation control is locked and all non-GET API calls return 403.
              </span>
            </div>
            <span className="rounded border border-warn/50 bg-surface px-2 py-0.5 font-mono text-[10px] uppercase text-warn">
              Read-Only Tier
            </span>
          </div>
        )}

        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-base/90 px-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open admin menu"
              className="rounded-lg border border-line bg-surface p-1.5 text-ink lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="truncate font-display text-sm font-semibold text-ink capitalize">
              {NAV_ITEMS.find((n) => n.key === section)?.label || section}
            </h1>
            {readOnly ? (
              <span className="hidden sm:inline-flex items-center gap-1 rounded border border-warn/40 bg-warn/10 px-2 py-0.5 font-mono text-[10px] uppercase text-warn">
                Review mode — read only
              </span>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-1 rounded border border-accent-line bg-accent-soft px-2 py-0.5 font-mono text-[10px] uppercase text-accent">
                <Shield className="h-3 w-3" /> Full Control
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-4" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) setSection('users');
                }}
                placeholder="Quick search…"
                className="w-48 rounded-lg border border-line bg-surface py-1.5 pl-8 pr-2.5 text-xs text-ink focus:border-accent-line focus:outline-none"
              />
            </div>

            <div className="flex rounded-lg border border-line bg-surface p-0.5 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setRangeDays(7)}
                className={`rounded-md px-2 py-1 cursor-pointer ${
                  rangeDays === 7 ? 'bg-accent-strong text-white' : 'text-ink-3 hover:text-ink'
                }`}
              >
                7d
              </button>
              <button
                type="button"
                onClick={() => setRangeDays(30)}
                className={`rounded-md px-2 py-1 cursor-pointer ${
                  rangeDays === 30 ? 'bg-accent-strong text-white' : 'text-ink-3 hover:text-ink'
                }`}
              >
                30d
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadActiveSection()}
              title="Refresh data"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 hover:text-ink cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => cycleThemeMode()}
              aria-label="Toggle theme"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 hover:text-ink cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setReviewIssued(null);
                  setReviewLinkModalOpen(true);
                }}
                className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-accent-line cursor-pointer"
              >
                <Activity className="h-3.5 w-3.5 text-accent" />
                Review Link
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          {section === 'overview' && (
            <OverviewSection
              overview={overview}
              loading={overviewLoading}
              error={overviewError}
              burnThresholdInr={settings?.burnAlertThresholdInr ?? 270}
              onRefresh={() => void loadActiveSection()}
            />
          )}

          {section === 'users' && (
            <UsersSection
              items={usersData.items}
              total={usersData.total}
              page={usersData.page}
              pageSize={usersData.pageSize}
              loading={usersLoading}
              search={userSearch}
              planFilter={userPlan}
              statusFilter={userStatus}
              roleFilter={userRole}
              sortBy={userSortBy}
              sortDir={userSortDir}
              onSearchChange={(v) => {
                setUserSearch(v);
                setUserPage(1);
              }}
              onPlanFilterChange={(v) => {
                setUserPlan(v);
                setUserPage(1);
              }}
              onStatusFilterChange={(v) => {
                setUserStatus(v);
                setUserPage(1);
              }}
              onRoleFilterChange={(v) => {
                setUserRole(v);
                setUserPage(1);
              }}
              onSortChange={(col) => {
                if (userSortBy === col) setUserSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                else {
                  setUserSortBy(col);
                  setUserSortDir('desc');
                }
              }}
              onPageChange={setUserPage}
              onSelectUser={(id) => void openUserDetail(id)}
            />
          )}

          {section === 'tokens' && (
            <LedgerSection
              items={ledgerData.items}
              flaggedUsers={ledgerData.flaggedUsers}
              readOnly={readOnly}
              kindFilter={ledgerKind}
              nearLimitOnly={ledgerNearOnly}
              search={ledgerSearch}
              onKindChange={setLedgerKind}
              onNearLimitChange={setLedgerNearOnly}
              onSearchChange={setLedgerSearch}
              onSelectUser={(id) => void openUserDetail(id)}
              onManualAdjustUser={(u) => setGrantTarget({ id: u.id, email: u.email })}
            />
          )}

          {section === 'payments' && (
            <PaymentsSection
              items={paymentsData.items}
              totals={paymentsData.totals}
              readOnly={readOnly}
              statusFilter={paymentStatus}
              search={paymentSearch}
              onStatusChange={setPaymentStatus}
              onSearchChange={setPaymentSearch}
              onRefundClick={(p) =>
                setPending2fa({
                  type: 'refund',
                  orderId: p.externalOrderId,
                  userEmail: p.userEmail,
                  amountInr: p.amountInr
                })
              }
            />
          )}

          {section === 'models' && (
            <ModelsSection
              models={models}
              readOnly={readOnly}
              onToggleModel={(id, enabled) => {
                setPending2fa({
                  type: 'model',
                  modelId: id,
                  patch: { enabled },
                  successText: `${id} ${enabled ? 'enabled' : 'disabled'}`
                });
              }}
              onUpdateShare={(id, heavySharePct) => {
                setPending2fa({
                  type: 'model',
                  modelId: id,
                  patch: { heavySharePct },
                  successText: `Updated routing ratio to ${100 - heavySharePct}/${heavySharePct}`
                });
              }}
            />
          )}

          {section === 'plans' && (
            <PlansSection
              plans={plans}
              readOnly={readOnly}
              onCreatePlan={() => setPlanEditor({ open: true, plan: null })}
              onEditPlan={(p) => setPlanEditor({ open: true, plan: p })}
              onTogglePlanActive={(p) => {
                setPending2fa({
                  type: 'plan',
                  plan: { ...p, active: !p.active },
                  successText: `Plan ${p.name} ${!p.active ? 'activated' : 'paused'}`
                });
              }}
            />
          )}

          {section === 'audit' && (
            <AuditSection
              items={auditItems}
              actorFilter={auditActor}
              actionFilter={auditAction}
              targetFilter={auditTarget}
              onActorChange={setAuditActor}
              onActionChange={setAuditAction}
              onTargetChange={setAuditTarget}
            />
          )}

          {section === 'settings' && (
            <SettingsSection
              settings={settings}
              totpEnabled={session.twoFactor.totpEnabled}
              readOnly={readOnly}
              reviewers={reviewers}
              onSaveSettings={async (patch) => {
                setPending2fa({ type: 'settings', patch });
              }}
              onOpenTotpSetup={() => setTotpModalOpen(true)}
              onOpenReviewLinkModal={() => {
                setReviewIssued(null);
                setReviewLinkModalOpen(true);
              }}
              onGrantReviewer={async (email, label) => {
                try {
                  const res = await adminApi.grantReviewer({ email, label });
                  setReviewers(res.reviewers);
                  showToast('ok', `Granted read-only /adminreview access to ${email}`);
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Failed to grant reviewer access.');
                }
              }}
              onRevokeReviewer={async (grantId) => {
                try {
                  const res = await adminApi.revokeReviewer({ grantId });
                  setReviewers(res.reviewers);
                  showToast('ok', 'Revoked read-only reviewer access');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Failed to revoke reviewer access.');
                }
              }}
            />
          )}
        </main>
      </div>

      {/* Drawers & Modals */}
      {selectedUserDetail && (
        <UserDetailDrawer
          detail={selectedUserDetail}
          readOnly={readOnly}
          onClose={() => setSelectedUserDetail(null)}
          onGrantClick={() =>
            setGrantTarget({ id: selectedUserDetail.user.id, email: selectedUserDetail.user.email })
          }
          onResetUsage={() => {
            setPending2fa({
              type: 'resetUsage',
              userId: selectedUserDetail.user.id,
              userEmail: selectedUserDetail.user.email
            });
          }}
          onToggleBlock={(blocked) => {
            setPending2fa({
              type: 'block',
              userId: selectedUserDetail.user.id,
              userEmail: selectedUserDetail.user.email,
              blocked
            });
          }}
          onRoleChange={(role) =>
            setPending2fa({
              type: 'role',
              userId: selectedUserDetail.user.id,
              userEmail: selectedUserDetail.user.email,
              role
            })
          }
          onImpersonate={() =>
            setPending2fa({
              type: 'impersonate',
              userId: selectedUserDetail.user.id,
              userEmail: selectedUserDetail.user.email
            })
          }
          onSoftDelete={() =>
            setPending2fa({
              type: 'delete',
              userId: selectedUserDetail.user.id,
              userEmail: selectedUserDetail.user.email
            })
          }
        />
      )}

      {grantTarget && (
        <GrantTokensModal
          userEmail={grantTarget.email}
          onClose={() => setGrantTarget(null)}
          onSubmit={(payload) => {
            setGrantTarget(null);
            setPending2fa({
              type: 'grant',
              userId: grantTarget.id,
              userEmail: grantTarget.email,
              ...payload
            });
          }}
        />
      )}

      {pending2fa && (
        <TwoFactorPromptModal
          title="2FA Verification Required"
          description={
            pending2fa.type === 'grant'
              ? `Authorize token update (${(pending2fa.inputTokens / 1e6).toFixed(1)}M in / ${(pending2fa.outputTokens / 1e6).toFixed(1)}M out) for ${pending2fa.userEmail}`
              : pending2fa.type === 'refund'
                ? `Authorize ₹${pending2fa.amountInr} refund on ${pending2fa.orderId}`
                : pending2fa.type === 'delete'
                  ? `Authorize soft-delete of ${pending2fa.userEmail}`
                  : pending2fa.type === 'impersonate'
                    ? `Authorize audited view-as session for ${pending2fa.userEmail}`
                    : pending2fa.type === 'role'
                      ? `Authorize role change to ${pending2fa.role} for ${pending2fa.userEmail}`
                      : pending2fa.type === 'resetUsage'
                        ? `Authorize token usage reset for ${pending2fa.userEmail}`
                        : pending2fa.type === 'block'
                          ? `Authorize ${pending2fa.blocked ? 'blocking' : 'unblocking'} of ${pending2fa.userEmail}`
                          : pending2fa.type === 'model'
                            ? `Authorize model config change on ${pending2fa.modelId}`
                            : pending2fa.type === 'plan'
                              ? `Authorize plan save: ${pending2fa.plan.name}`
                              : pending2fa.type === 'settings'
                                ? 'Authorize feature-flag / settings update'
                                : 'Authorize issuing a read-only review link'
          }
          totpEnabled={session.twoFactor.totpEnabled}
          onCancel={() => setPending2fa(null)}
          onConfirm={executePending2fa}
        />
      )}

      {planEditor.open && (
        <PlanEditorModal
          initialPlan={planEditor.plan}
          onClose={() => setPlanEditor({ open: false, plan: null })}
          onSave={async (payload) => {
            setPlanEditor({ open: false, plan: null });
            setPending2fa({
              type: 'plan',
              plan: payload,
              successText: `Saved plan ${payload.name}`
            });
          }}
        />
      )}

      {reviewLinkModalOpen && (
        <ReviewLinkModal
          issuedUrl={reviewIssued?.url ?? null}
          expiresAt={reviewIssued?.expiresAt ?? null}
          onGenerate={(ttlSeconds) => setPending2fa({ type: 'reviewToken', ttlSeconds })}
          onClose={() => setReviewLinkModalOpen(false)}
        />
      )}
      {totpModalOpen && (
        <TotpSetupModal
          onClose={() => setTotpModalOpen(false)}
          onEnabled={() => {
            showToast('ok', 'TOTP 2FA enabled on your admin account');
            void loadSession();
          }}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.kind === 'ok'
              ? 'border-ok/40 bg-surface text-ok'
              : 'border-danger/40 bg-surface text-danger'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
