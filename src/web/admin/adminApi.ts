import type { OverviewAnalytics } from '../../lib/adminMetrics';
import type { EntitlementSummary, WebUser } from '../types';
import { getStoredDesktopToken } from '../apiClient';

export type AdminSectionKey =
  | 'overview'
  | 'users'
  | 'tokens'
  | 'payments'
  | 'models'
  | 'plans'
  | 'audit'
  | 'settings';

export interface AdminSessionInfo {
  actor: {
    actorId: string;
    actorEmail: string;
    actorRole: 'admin' | 'review';
    mode: 'admin' | 'review_user' | 'review_token';
    authMethod?: 'admin_secret' | 'allowlist' | 'review_user' | 'review_token';
    isPrimaryAdmin?: boolean;
    canWrite: boolean;
  };
  canWrite: boolean;
  readOnly: boolean;
  twoFactor: {
    totpEnabled: boolean;
    emailOtpAvailable: boolean;
  };
}

export interface AdminReviewerGrant {
  id: string;
  kind: 'email' | 'token';
  email: string;
  label: string;
  jti?: string;
  grantedBy: string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  active: boolean;
}

export interface AdminUserItem extends WebUser {
  planId: string;
  planName: string;
  inputRemaining: number;
  inputTotalAllowance: number;
  inputGiftAllowance: number;
  outputRemaining: number;
  outputTotalAllowance: number;
  outputGiftAllowance: number;
  limitReached: boolean;
  nearLimit: boolean;
  totalSpentInr: number;
}

export interface AdminUserDetail {
  user: WebUser;
  entitlement: EntitlementSummary;
  payments: Array<{
    id: string;
    provider: string;
    externalOrderId: string;
    externalPaymentId: string | null;
    amountInr: number;
    status: string;
    signatureVerified: boolean;
    replayCount: number;
    createdAt: string;
  }>;
  sessions: Array<{
    id: string;
    kind: string;
    ipAddress: string;
    userAgent: string;
    lastActiveAt: string;
    expiresAt: string;
  }>;
  ledger: AdminLedgerItem[];
  auditTrail: AdminAuditItem[];
}

export interface AdminLedgerItem {
  id: string;
  userId: string;
  userEmail?: string;
  entitlementId: string;
  kind: string;
  modelId: string;
  role: string;
  inputDelta: number;
  outputDelta: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  costInr: number;
  reason: string;
  actorId: string | null;
  createdAt: string;
}

export interface AdminPaymentItem {
  id: string;
  userId: string;
  userEmail: string;
  provider: string;
  externalOrderId: string;
  externalPaymentId: string | null;
  planId: string;
  amountInr: number;
  currency: string;
  status: string;
  signatureVerified: boolean;
  webhookLogs: Array<Record<string, unknown>>;
  replayCount: number;
  lastWebhookAt: string | null;
  refundedAt: string | null;
  refundReason: string | null;
  createdAt: string;
}

export interface AdminModelItem {
  id: string;
  name: string;
  role: 'input' | 'output';
  contextWindow: number;
  ratePerM: number;
  cachedRatePerM: number | null;
  tag: string;
  enabled: boolean;
  heavySharePct: number;
  usageInputTokens: number;
  usageOutputTokens: number;
  usageCacheReadTokens: number;
  estimatedCostInr: number;
  updatedAt: string;
}

export interface AdminPlanItem {
  id: string;
  name: string;
  description: string;
  priceInr: number;
  oneTime: boolean;
  autoRenew: boolean;
  baseInputTokens: number;
  giftInputTokens: number;
  baseOutputTokens: number;
  giftOutputTokens: number;
  byokAllowed: boolean;
  agentsAllowed: boolean;
  teamAllowed: boolean;
  active: boolean;
  updatedAt: string;
}

export interface AdminAuditItem {
  id: string;
  actorId: string;
  actorEmail: string;
  actorRole: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  action: string;
  beforeJson: string | null;
  afterJson: string | null;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
}

export interface AdminSettingsPayload {
  maintenanceMode: boolean;
  signupsEnabled: boolean;
  starterCheckoutEnabled: boolean;
  byokEnabled: boolean;
  globalRateLimitPerMin: number;
  burnAlertThresholdInr: number;
  emailProviderStatus: {
    provider: 'resend' | 'smtp-preview';
    configured: boolean;
    fromAddress: string;
  };
  billingStatus: {
    razorpayConfigured: boolean;
    sandboxMode: boolean;
    stripeEnabled: boolean;
  };
}

export interface TwoFactorPayload {
  totpCode?: string;
  emailOtp?: string;
  challengeToken?: string;
}

const REVIEW_TOKEN_KEY = 'shadrox.admin.review_token';

export function resolveReviewTokenFromWindow(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('review_token');
    if (fromQuery && fromQuery.startsWith('shx_rev_')) {
      sessionStorage.setItem(REVIEW_TOKEN_KEY, fromQuery);
      return fromQuery;
    }
    return sessionStorage.getItem(REVIEW_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearStoredReviewToken(): void {
  try {
    sessionStorage.removeItem(REVIEW_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function adminFetch<T>(url: string, init: RequestInit = {}, reviewToken?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ShadRox',
    ...(init.headers as Record<string, string> | undefined)
  };

  const activeReviewToken = reviewToken ?? resolveReviewTokenFromWindow();
  const desktopToken = getStoredDesktopToken();

  if (activeReviewToken) {
    headers['X-Review-Token'] = activeReviewToken;
  } else if (desktopToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${desktopToken}`;
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers
  });

  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) {
    const err = new Error(body.error || `Admin API error (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = body.code;
    throw err;
  }
  return body;
}

export async function downloadAdminCsv(path: string, filename: string, reviewToken?: string | null): Promise<void> {
  const headers: Record<string, string> = { 'X-Requested-With': 'ShadRox' };
  const activeReviewToken = reviewToken ?? resolveReviewTokenFromWindow();
  const desktopToken = getStoredDesktopToken();
  if (activeReviewToken) headers['X-Review-Token'] = activeReviewToken;
  else if (desktopToken) headers.Authorization = `Bearer ${desktopToken}`;

  const res = await fetch(path, { method: 'GET', credentials: 'include', headers });
  if (!res.ok) throw new Error('Failed to export CSV');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const adminApi = {
  getBootstrapStatus: () =>
    adminFetch<{
      ok: boolean;
      hasAdmin: boolean;
      passcodeRequired: boolean;
      secretLoginEnabled: boolean;
      allowlistConfigured: boolean;
    }>('/api/admin/bootstrap-status'),

  claimAdmin: (payload: { email?: string; name?: string; password?: string; passcode?: string; secret?: string }) =>
    adminFetch<{ ok: boolean; user: WebUser }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  loginWithSecret: (secret: string) =>
    adminFetch<{ ok: boolean; canWrite: boolean; readOnly: boolean; expiresAt: string }>('/api/admin/auth', {
      method: 'POST',
      body: JSON.stringify({ secret })
    }),

  signout: () =>
    adminFetch<{ ok: boolean }>('/api/admin/signout', {
      method: 'POST',
      body: '{}'
    }),

  getSession: (reviewToken?: string | null) =>
    adminFetch<AdminSessionInfo & { ok: boolean }>('/api/admin/session', { method: 'GET' }, reviewToken),

  listReviewers: (reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; reviewers: AdminReviewerGrant[] }>('/api/admin/reviewers', { method: 'GET' }, reviewToken),

  grantReviewer: (payload: { email: string; label?: string; ttlHours?: number | null }) =>
    adminFetch<{ ok: boolean; reviewer: AdminReviewerGrant; reviewers: AdminReviewerGrant[] }>('/api/admin/reviewers', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  revokeReviewer: (payload: { grantId?: string; email?: string; jti?: string; reason?: string }) =>
    adminFetch<{ ok: boolean; revokedCount: number; reviewers: AdminReviewerGrant[] }>(
      '/api/admin/reviewers/revoke',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  createReviewToken: (ttlSeconds = 7200, twoFa: TwoFactorPayload = {}) =>
    adminFetch<{ ok: boolean; reviewToken: string; jti: string; expiresAt: string; reviewPath: string }>(
      '/api/admin/review-token',
      { method: 'POST', body: JSON.stringify({ ttlSeconds, ...twoFa }) }
    ),

  setupTotp: () =>
    adminFetch<{ ok: boolean; secret: string; otpauthUri: string }>('/api/admin/2fa/totp/setup', {
      method: 'POST',
      body: '{}'
    }),

  confirmTotp: (code: string) =>
    adminFetch<{ ok: boolean; totpEnabled: boolean }>('/api/admin/2fa/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code })
    }),

  sendTwoFactorChallenge: () =>
    adminFetch<{ ok: boolean; challengeToken: string; expiresInSeconds: number; devOtpPreview?: string }>(
      '/api/admin/2fa/challenge',
      { method: 'POST', body: '{}' }
    ),

  getOverview: (rangeDays: 7 | 30, reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; rangeDays: number; overview: OverviewAnalytics }>(
      `/api/admin/overview?range=${rangeDays === 30 ? '30d' : '7d'}`,
      { method: 'GET' },
      reviewToken
    ),

  listUsers: (
    params: {
      search?: string;
      plan?: string;
      status?: string;
      role?: string;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
      page?: number;
      pageSize?: number;
    },
    reviewToken?: string | null
  ) => {
    const q = new URLSearchParams();
    if (params.search) q.set('search', params.search);
    if (params.plan && params.plan !== 'all') q.set('plan', params.plan);
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.role && params.role !== 'all') q.set('role', params.role);
    if (params.sortBy) q.set('sortBy', params.sortBy);
    if (params.sortDir) q.set('sortDir', params.sortDir);
    if (params.page) q.set('page', String(params.page));
    if (params.pageSize) q.set('pageSize', String(params.pageSize));
    return adminFetch<{ ok: boolean; items: AdminUserItem[]; total: number; page: number; pageSize: number }>(
      `/api/admin/users?${q.toString()}`,
      { method: 'GET' },
      reviewToken
    );
  },

  getUserDetail: (userId: string, reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; detail: AdminUserDetail }>(
      `/api/admin/users/${encodeURIComponent(userId)}`,
      { method: 'GET' },
      reviewToken
    ),

  grantTokens: (
    userId: string,
    payload: {
      inputTokens: number;
      outputTokens: number;
      reason: string;
      kind?: 'grant' | 'adjustment';
    } & TwoFactorPayload
  ) =>
    adminFetch<{ ok: boolean; entitlement: EntitlementSummary }>(
      `/api/admin/users/${encodeURIComponent(userId)}/grant`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  resetUsage: (userId: string, reason: string, twoFa: TwoFactorPayload = {}) =>
    adminFetch<{ ok: boolean; entitlement: EntitlementSummary }>(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-usage`,
      { method: 'POST', body: JSON.stringify({ reason, ...twoFa }) }
    ),

  setUserBlocked: (userId: string, blocked: boolean, reason?: string, twoFa: TwoFactorPayload = {}) =>
    adminFetch<{ ok: boolean; user: WebUser }>(`/api/admin/users/${encodeURIComponent(userId)}/block`, {
      method: 'PATCH',
      body: JSON.stringify({ blocked, reason, ...twoFa })
    }),

  changeUserRole: (userId: string, role: 'user' | 'admin' | 'review', twoFa: TwoFactorPayload) =>
    adminFetch<{ ok: boolean; user: WebUser }>(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role, ...twoFa })
    }),

  softDeleteUser: (userId: string, reason: string, twoFa: TwoFactorPayload) =>
    adminFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      body: JSON.stringify({ reason, ...twoFa })
    }),

  impersonateUser: (userId: string, twoFa: TwoFactorPayload) =>
    adminFetch<{ ok: boolean; user: WebUser; expiresAt: string; redirectUrl: string }>(
      `/api/admin/users/${encodeURIComponent(userId)}/impersonate`,
      { method: 'POST', body: JSON.stringify(twoFa) }
    ),

  listLedger: (
    params: { kind?: string; nearLimitOnly?: boolean; search?: string; page?: number },
    reviewToken?: string | null
  ) => {
    const q = new URLSearchParams();
    if (params.kind && params.kind !== 'all') q.set('kind', params.kind);
    if (params.nearLimitOnly) q.set('nearLimitOnly', '1');
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', String(params.page));
    return adminFetch<{
      ok: boolean;
      items: AdminLedgerItem[];
      flaggedUsers: AdminUserItem[];
      total: number;
      page: number;
      pageSize: number;
    }>(`/api/admin/ledger?${q.toString()}`, { method: 'GET' }, reviewToken);
  },

  listPayments: (params: { status?: string; search?: string }, reviewToken?: string | null) => {
    const q = new URLSearchParams();
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.search) q.set('search', params.search);
    return adminFetch<{
      ok: boolean;
      items: AdminPaymentItem[];
      totals: { totalOrders: number; paidRevenueInr: number; refundedInr: number; netRevenueInr: number };
    }>(`/api/admin/payments?${q.toString()}`, { method: 'GET' }, reviewToken);
  },

  refundPayment: (orderId: string, payload: { reason: string; revokeEntitlement: boolean } & TwoFactorPayload) =>
    adminFetch<{ ok: boolean }>(`/api/admin/payments/${encodeURIComponent(orderId)}/refund`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  listModels: (reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; models: AdminModelItem[] }>('/api/admin/models', { method: 'GET' }, reviewToken),

  updateModel: (
    modelId: string,
    patch: { enabled?: boolean; ratePerM?: number; cachedRatePerM?: number | null; heavySharePct?: number },
    twoFa: TwoFactorPayload = {}
  ) =>
    adminFetch<{ ok: boolean; model: AdminModelItem }>(`/api/admin/models/${encodeURIComponent(modelId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, ...twoFa })
    }),

  listPlans: (reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; plans: AdminPlanItem[] }>('/api/admin/plans', { method: 'GET' }, reviewToken),

  upsertPlan: (payload: Omit<AdminPlanItem, 'updatedAt'>, twoFa: TwoFactorPayload = {}) =>
    adminFetch<{ ok: boolean; plan: AdminPlanItem }>('/api/admin/plans', {
      method: 'POST',
      body: JSON.stringify({ ...payload, ...twoFa })
    }),

  listAuditLogs: (
    params: { actor?: string; action?: string; targetType?: string; dateFrom?: string; dateTo?: string; page?: number },
    reviewToken?: string | null
  ) => {
    const q = new URLSearchParams();
    if (params.actor) q.set('actor', params.actor);
    if (params.action) q.set('action', params.action);
    if (params.targetType && params.targetType !== 'all') q.set('targetType', params.targetType);
    if (params.dateFrom) q.set('dateFrom', params.dateFrom);
    if (params.dateTo) q.set('dateTo', params.dateTo);
    if (params.page) q.set('page', String(params.page));
    return adminFetch<{ ok: boolean; items: AdminAuditItem[]; total: number; page: number; pageSize: number }>(
      `/api/admin/audit?${q.toString()}`,
      { method: 'GET' },
      reviewToken
    );
  },

  getSettings: (reviewToken?: string | null) =>
    adminFetch<{ ok: boolean; settings: AdminSettingsPayload }>('/api/admin/settings', { method: 'GET' }, reviewToken),

  updateSettings: (
    patch: Partial<{
      maintenanceMode: boolean;
      signupsEnabled: boolean;
      starterCheckoutEnabled: boolean;
      byokEnabled: boolean;
      globalRateLimitPerMin: number;
      burnAlertThresholdInr: number;
    }>,
    twoFa: TwoFactorPayload = {}
  ) =>
    adminFetch<{ ok: boolean; settings: AdminSettingsPayload }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, ...twoFa })
    })
};
