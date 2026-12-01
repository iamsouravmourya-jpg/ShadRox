import crypto from 'node:crypto';
import { z } from 'zod';
import type { ApiRequest, ApiResponse } from '../_http.js';
import { readJsonBody, sendError, sendIfRejected, sendJson } from '../_http.js';
import { BODY_LIMITS } from '../_validate.js';
import { sendTransactionalEmail } from '../_mailer.js';
import {
  checkRateLimit,
  clearAdminSecretCookie,
  getClientIp,
  logEvent,
  setAdminSecretCookie,
  setSessionCookie,
  verifyMutationOrigin
} from '../_security.js';
import {
  changeUserRole,
  claimInitialAdmin,
  createImpersonationSession,
  enableUserTotp,
  exportAuditCsv,
  exportLedgerCsv,
  getAdminBootstrapStatus,
  getAdminOverview,
  getAdminUserDetail,
  getFeatureFlagsSettings,
  getUserTotpRecord,
  grantEmailReviewerAccess,
  grantUserTokens,
  listAdminUsers,
  listAuditLogs,
  listModels,
  listPayments,
  listPlans,
  listReviewerGrants,
  listTokenLedger,
  recordReviewTokenGrant,
  refundPayment,
  resetUserUsage,
  revokeReviewerAccess,
  savePendingTotpSecret,
  setUserBlockStatus,
  softDeleteUser,
  updateFeatureFlagsSettings,
  updateModelConfig,
  upsertPlan,
  writeAuditLog
} from '../../src/db/adminRepository.js';
import {
  buildTotpUri,
  generateTotpSecret,
  getConfiguredAdminEmails,
  getConfiguredAdminSecret,
  signAdminSecretSessionToken,
  signReadOnlyReviewToken,
  signTwoFactorChallenge,
  verifyAdminSecret,
  verifyTotpCode
} from '../../src/lib/adminSecurity.js';
import { requireAdmin, resolveAuthenticatedUser, verifyAdminTwoFactor } from '../../src/middleware/auth.js';

function parseQuery(req: ApiRequest): URLSearchParams {
  try {
    return new URL(req.url || '/', 'http://localhost').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

const ClaimAdminSchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(8).max(128).optional(),
  passcode: z.string().trim().max(128).optional(),
  secret: z.string().trim().max(256).optional()
});

const AdminSecretAuthSchema = z.object({
  secret: z.string().trim().min(1, 'Admin secret is required.').max(256)
});

const GrantReviewerSchema = z.object({
  email: z.string().trim().email('Valid reviewer email required.').max(254),
  label: z.string().trim().max(120).optional(),
  ttlHours: z.number().int().min(1).max(8760).nullable().optional()
});

const RevokeReviewerSchema = z.object({
  grantId: z.string().trim().max(128).optional(),
  email: z.string().trim().email().max(254).optional(),
  jti: z.string().trim().max(128).optional(),
  reason: z.string().trim().max(240).optional()
});

const TwoFactorFields = {
  totpCode: z.string().trim().max(16).optional(),
  emailOtp: z.string().trim().max(16).optional(),
  challengeToken: z.string().trim().max(512).optional()
};

const GrantTokensSchema = z.object({
  inputTokens: z.number().int().min(-500_000_000).max(500_000_000),
  outputTokens: z.number().int().min(-200_000_000).max(200_000_000),
  reason: z.string().trim().min(3, 'A reason (3+ chars) is required for audit logs.').max(240),
  kind: z.enum(['grant', 'adjustment']).optional().default('grant'),
  ...TwoFactorFields
});

const ResetUsageSchema = z.object({
  reason: z.string().trim().min(3, 'Reason is required.').max(240),
  ...TwoFactorFields
});

const BlockUserSchema = z.object({
  blocked: z.boolean(),
  reason: z.string().trim().max(240).optional(),
  ...TwoFactorFields
});

const ChangeRoleSchema = z.object({
  role: z.enum(['user', 'admin', 'review']),
  ...TwoFactorFields
});

const DeleteUserSchema = z.object({
  reason: z.string().trim().max(240).optional(),
  ...TwoFactorFields
});

const ImpersonateSchema = z.object({
  ...TwoFactorFields
});

const RefundPaymentSchema = z.object({
  reason: z.string().trim().min(3, 'Refund reason is required.').max(240),
  revokeEntitlement: z.boolean().optional().default(true),
  ...TwoFactorFields
});

const UpdateModelSchema = z.object({
  enabled: z.boolean().optional(),
  ratePerM: z.number().min(0).max(10_000).optional(),
  cachedRatePerM: z.number().min(0).max(10_000).nullable().optional(),
  heavySharePct: z.number().int().min(0).max(100).optional(),
  ...TwoFactorFields
});

const UpsertPlanSchema = z.object({
  id: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(400).default(''),
  priceInr: z.number().int().min(0).max(1_000_000),
  oneTime: z.boolean().optional().default(true),
  autoRenew: z.boolean().optional().default(false),
  baseInputTokens: z.number().int().min(0).max(10_000_000_000),
  giftInputTokens: z.number().int().min(0).max(10_000_000_000),
  baseOutputTokens: z.number().int().min(0).max(10_000_000_000),
  giftOutputTokens: z.number().int().min(0).max(10_000_000_000),
  byokAllowed: z.boolean().default(true),
  agentsAllowed: z.boolean().default(false),
  teamAllowed: z.boolean().default(false),
  active: z.boolean().default(true),
  ...TwoFactorFields
});

const UpdateSettingsSchema = z.object({
  maintenanceMode: z.boolean().optional(),
  signupsEnabled: z.boolean().optional(),
  starterCheckoutEnabled: z.boolean().optional(),
  byokEnabled: z.boolean().optional(),
  globalRateLimitPerMin: z.number().int().min(10).max(10_000).optional(),
  burnAlertThresholdInr: z.number().min(10).max(10_000).optional(),
  ...TwoFactorFields
});

const ReviewTokenSchema = z.object({
  ttlSeconds: z.number().int().min(300).max(86_400).optional().default(7200),
  label: z.string().trim().max(120).optional(),
  ...TwoFactorFields
});

export async function adminBootstrapStatusHandler(_req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const status = await getAdminBootstrapStatus();
    sendJson(res, 200, { ok: true, ...status });
  } catch (error) {
    logEvent('error', 'admin_bootstrap_status_error', { error });
    sendError(res, 500, 'Failed to check admin setup status.');
  }
}

export async function adminClaimHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'CSRF origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const rate = checkRateLimit(`admin-claim:${getClientIp(req)}`, 8, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many setup attempts.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ClaimAdminSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid admin claim input.', 'INVALID_INPUT');
      return;
    }

    const currentUser = await resolveAuthenticatedUser(req);
    const outcome = await claimInitialAdmin({
      ...parsed.data,
      currentUser,
      ipAddress: getClientIp(req),
      userAgent: String(req.headers['user-agent'] ?? '')
    });

    if ('error' in outcome) {
      sendError(res, outcome.status, outcome.error, 'ADMIN_CLAIM_DENIED');
      return;
    }

    sendJson(res, 200, { ok: true, user: outcome.user });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_claim_error', { error });
    sendError(res, 500, 'Admin claim failed.');
  }
}

export async function adminSecretAuthHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'CSRF origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const ip = getClientIp(req);
    const rate = checkRateLimit(`admin-secret-auth:${ip}`, 10, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many admin authentication attempts.', 'RATE_LIMITED');
      return;
    }

    if (!getConfiguredAdminSecret()) {
      sendError(res, 403, 'ADMIN_SECRET is not configured on this server.', 'ADMIN_SECRET_UNCONFIGURED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = AdminSecretAuthSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Admin secret is required.', 'INVALID_INPUT');
      return;
    }

    if (!verifyAdminSecret(parsed.data.secret)) {
      sendError(res, 403, 'Invalid admin secret.', 'INVALID_ADMIN_SECRET');
      return;
    }

    const currentUser = await resolveAuthenticatedUser(req);
    if (currentUser && currentUser.status !== 'active') {
      sendError(res, 403, 'Account is suspended.', 'ACCOUNT_SUSPENDED');
      return;
    }

    const allowlist = getConfiguredAdminEmails();
    const userAllowlisted = Boolean(currentUser && (allowlist.size === 0 || allowlist.has(currentUser.email.toLowerCase())));
    const actorId = userAllowlisted && currentUser ? currentUser.id : 'admin_secret';
    const actorEmail =
      userAllowlisted && currentUser
        ? currentUser.email
        : [...allowlist][0] || 'primary-admin@shadrox.local';

    const issued = signAdminSecretSessionToken({ subjectId: actorId, email: actorEmail });
    setAdminSecretCookie(req, res, issued.token, 8 * 3600);

    const actor = {
      actorId,
      actorEmail,
      actorRole: 'admin' as const,
      mode: 'admin' as const,
      authMethod: 'admin_secret' as const,
      isPrimaryAdmin: true,
      canWrite: true,
      ipAddress: ip,
      userAgent: String(req.headers['user-agent'] ?? '')
    };

    await writeAuditLog(actor, {
      targetType: 'session',
      targetId: actorId,
      targetLabel: actorEmail,
      action: 'admin.secret_login',
      after: { expiresAt: issued.expiresAt }
    }).catch(() => {});

    sendJson(res, 200, {
      ok: true,
      actor,
      canWrite: true,
      readOnly: false,
      expiresAt: issued.expiresAt
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_secret_auth_error', { error });
    sendError(res, 500, 'Admin authentication failed.');
  }
}

export async function adminSignoutHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!verifyMutationOrigin(req)) {
    sendError(res, 403, 'CSRF origin rejected.', 'CSRF_REJECTED');
    return;
  }
  clearAdminSecretCookie(req, res);
  sendJson(res, 200, { ok: true });
}

export async function adminSessionHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;

  const totp =
    admin.canWrite && admin.actorId !== 'admin_secret'
      ? await getUserTotpRecord(admin.actorId)
      : { enabled: false };
  await writeAuditLog(admin, {
    targetType: 'session',
    targetId: admin.actorId,
    targetLabel: admin.actorEmail,
    action: admin.canWrite ? 'admin.console_viewed' : 'admin.review_viewed',
    after: { mode: admin.mode, authMethod: admin.authMethod }
  }).catch(() => {});

  sendJson(res, 200, {
    ok: true,
    actor: admin,
    canWrite: admin.canWrite,
    readOnly: !admin.canWrite,
    twoFactor: {
      totpEnabled: totp.enabled,
      emailOtpAvailable: true
    }
  });
}

export async function adminListReviewersHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const reviewers = await listReviewerGrants();
    sendJson(res, 200, { ok: true, reviewers });
  } catch (error) {
    logEvent('error', 'admin_list_reviewers_error', { error });
    sendError(res, 500, 'Failed to list reviewer access records.');
  }
}

export async function adminGrantReviewerHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true, { requirePrimaryAdmin: true })(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = GrantReviewerSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid reviewer grant payload.', 'INVALID_INPUT');
      return;
    }
    const reviewer = await grantEmailReviewerAccess({
      email: parsed.data.email,
      label: parsed.data.label,
      ttlHours: parsed.data.ttlHours ?? null,
      actor: admin
    });
    const reviewers = await listReviewerGrants();
    sendJson(res, 201, { ok: true, reviewer, reviewers });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_grant_reviewer_error', { error });
    sendError(res, 500, 'Failed to grant reviewer access.');
  }
}

export async function adminRevokeReviewerHandler(
  req: ApiRequest,
  res: ApiResponse,
  routeGrantId?: string
): Promise<void> {
  const admin = await requireAdmin(true, { requirePrimaryAdmin: true })(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate }).catch(() => ({}));
    const parsed = RevokeReviewerSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid revoke payload.', 'INVALID_INPUT');
      return;
    }
    const grantId = routeGrantId?.trim() || parsed.data.grantId;
    if (!grantId && !parsed.data.email && !parsed.data.jti) {
      sendError(res, 400, 'Specify grantId, email, or jti to revoke.', 'INVALID_INPUT');
      return;
    }
    const outcome = await revokeReviewerAccess({
      grantId,
      email: parsed.data.email,
      jti: parsed.data.jti,
      reason: parsed.data.reason,
      actor: admin
    });
    sendJson(res, 200, { ok: true, ...outcome });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_revoke_reviewer_error', { error });
    sendError(res, 500, 'Failed to revoke reviewer access.');
  }
}

export async function adminCreateReviewTokenHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true, { requirePrimaryAdmin: true })(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ReviewTokenSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid review link TTL.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const issued = signReadOnlyReviewToken({
      issuedByUserId: admin.actorId,
      issuedByEmail: admin.actorEmail,
      ttlSeconds: parsed.data.ttlSeconds
    });

    await recordReviewTokenGrant({
      jti: issued.jti,
      issuedByEmail: admin.actorEmail,
      label: parsed.data.label,
      expiresAt: issued.expiresAt,
      actor: admin
    });

    await writeAuditLog(admin, {
      targetType: 'admin',
      targetId: issued.jti,
      targetLabel: admin.actorEmail,
      action: 'admin.review_link_issued',
      after: { expiresAt: issued.expiresAt, jti: issued.jti, scope: 'read' }
    });

    sendJson(res, 201, {
      ok: true,
      reviewToken: issued.token,
      jti: issued.jti,
      expiresAt: issued.expiresAt,
      reviewPath: `/adminreview?review_token=${encodeURIComponent(issued.token)}`
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_review_token_error', { error });
    sendError(res, 500, 'Could not issue read-only review link.');
  }
}

export async function adminSetupTotpHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  const secret = generateTotpSecret();
  await savePendingTotpSecret(admin.actorId, secret);
  const otpauthUri = buildTotpUri({ secret, email: admin.actorEmail });
  sendJson(res, 200, { ok: true, secret, otpauthUri });
}

export async function adminConfirmTotpHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<{ code?: string }>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const code = String(raw?.code ?? '').trim();
    const rec = await getUserTotpRecord(admin.actorId);
    if (!rec.secret || !verifyTotpCode(rec.secret, code)) {
      sendError(res, 400, 'Invalid 6-digit TOTP authenticator code.', 'INVALID_TOTP');
      return;
    }
    await enableUserTotp(admin.actorId, admin);
    sendJson(res, 200, { ok: true, totpEnabled: true });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    sendError(res, 500, 'Could not enable TOTP.');
  }
}

export async function adminSendTwoFactorChallengeHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  const rate = checkRateLimit(`admin-2fa:${admin.actorId}`, 10, 10 * 60_000);
  if (!rate.allowed) {
    sendError(res, 429, 'Too many OTP requests. Please wait a moment.', 'RATE_LIMITED');
    return;
  }

  const otp = String(crypto.randomInt(100_000, 999_999));
  const challengeToken = signTwoFactorChallenge({ userId: admin.actorId, code: otp, ttlSeconds: 300 });
  await sendTransactionalEmail({
    to: admin.actorEmail,
    subject: 'ShadRox Admin 2FA Verification Code',
    text: `Your one-time ShadRox Admin 2FA code is ${otp}. Valid for 5 minutes.`,
    html: `<p>Your one-time ShadRox Admin 2FA verification code is <strong>${otp}</strong> (valid 5 minutes).</p>`
  });

  sendJson(res, 200, {
    ok: true,
    challengeToken,
    expiresInSeconds: 300,
    ...(process.env.NODE_ENV !== 'production' ? { devOtpPreview: otp } : {})
  });
}

export async function adminOverviewHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const rangeDays = q.get('range') === '30d' || q.get('rangeDays') === '30' ? 30 : 7;
    const overview = await getAdminOverview(rangeDays);
    sendJson(res, 200, { ok: true, rangeDays, overview });
  } catch (error) {
    logEvent('error', 'admin_overview_error', { error });
    sendError(res, 500, 'Failed to load admin overview.');
  }
}

export async function adminUsersListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const data = await listAdminUsers({
      search: q.get('search') ?? undefined,
      plan: q.get('plan') ?? undefined,
      status: q.get('status') ?? undefined,
      role: q.get('role') ?? undefined,
      sortBy: (q.get('sortBy') as 'createdAt' | 'lastActiveAt' | 'inputRemaining' | 'outputRemaining' | 'email') || 'createdAt',
      sortDir: q.get('sortDir') === 'asc' ? 'asc' : 'desc',
      page: Number(q.get('page') || 1),
      pageSize: Number(q.get('pageSize') || 25)
    });
    sendJson(res, 200, { ok: true, ...data });
  } catch (error) {
    logEvent('error', 'admin_users_list_error', { error });
    sendError(res, 500, 'Failed to list users.');
  }
}

export async function adminUserDetailHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const detail = await getAdminUserDetail(userId);
    if (!detail) {
      sendError(res, 404, 'User not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, detail });
  } catch (error) {
    logEvent('error', 'admin_user_detail_error', { error });
    sendError(res, 500, 'Failed to load user details.');
  }
}

export async function adminGrantTokensHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = GrantTokensSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid token grant payload.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const updated = await grantUserTokens({
      userId,
      inputTokens: parsed.data.inputTokens,
      outputTokens: parsed.data.outputTokens,
      reason: parsed.data.reason,
      kind: parsed.data.kind,
      actor: admin
    });
    if (!updated) {
      sendError(res, 404, 'User entitlement not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, entitlement: updated });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_grant_tokens_error', { error });
    sendError(res, 500, 'Failed to update tokens.');
  }
}

export async function adminResetUsageHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ResetUsageSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Reason is required.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const updated = await resetUserUsage({ userId, reason: parsed.data.reason, actor: admin });
    if (!updated) {
      sendError(res, 404, 'User not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, entitlement: updated });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_reset_usage_error', { error });
    sendError(res, 500, 'Failed to reset usage.');
  }
}

export async function adminBlockUserHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = BlockUserSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid block status payload.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    if (userId === admin.actorId && parsed.data.blocked) {
      sendError(res, 400, 'You cannot block your own active admin account.', 'SELF_ACTION_DENIED');
      return;
    }
    const user = await setUserBlockStatus({
      userId,
      blocked: parsed.data.blocked,
      reason: parsed.data.reason,
      actor: admin
    });
    if (!user) {
      sendError(res, 404, 'User not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, user });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_block_user_error', { error });
    sendError(res, 500, 'Failed to update user status.');
  }
}

export async function adminChangeRoleHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true, { requirePrimaryAdmin: true })(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ChangeRoleSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid role update payload.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    if (userId === admin.actorId && parsed.data.role !== 'admin') {
      sendError(res, 400, 'You cannot demote your own active admin role.', 'SELF_ACTION_DENIED');
      return;
    }

    const user = await changeUserRole({ userId, role: parsed.data.role, actor: admin });
    if (!user) {
      sendError(res, 404, 'User not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, user });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_change_role_error', { error });
    sendError(res, 500, 'Failed to change user role.');
  }
}

export async function adminSoftDeleteUserHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate }).catch(() => ({}));
    const parsed = DeleteUserSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid delete request.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    if (userId === admin.actorId) {
      sendError(res, 400, 'Cannot delete your own active admin account.', 'SELF_ACTION_DENIED');
      return;
    }

    const deleted = await softDeleteUser({ userId, reason: parsed.data.reason, actor: admin });
    if (!deleted) {
      sendError(res, 404, 'User not found or already deleted.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_delete_user_error', { error });
    sendError(res, 500, 'Failed to delete user.');
  }
}

export async function adminImpersonateUserHandler(req: ApiRequest, res: ApiResponse, userId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate }).catch(() => ({}));
    const parsed = ImpersonateSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid impersonation payload.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const session = await createImpersonationSession({ userId, actor: admin });
    if (!session) {
      sendError(res, 404, 'Active user not found.', 'NOT_FOUND');
      return;
    }

    setSessionCookie(req, res, session.rawToken, 3600);
    sendJson(res, 200, {
      ok: true,
      user: session.user,
      expiresAt: session.expiresAt,
      redirectUrl: '/dashboard?impersonated=1'
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_impersonate_error', { error });
    sendError(res, 500, 'Impersonation failed.');
  }
}

export async function adminLedgerListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const data = await listTokenLedger({
      userId: q.get('userId') ?? undefined,
      kind: q.get('kind') ?? undefined,
      nearLimitOnly: q.get('nearLimitOnly') === '1',
      search: q.get('search') ?? undefined,
      page: Number(q.get('page') || 1),
      pageSize: Number(q.get('pageSize') || 40)
    });
    sendJson(res, 200, { ok: true, ...data });
  } catch (error) {
    logEvent('error', 'admin_ledger_list_error', { error });
    sendError(res, 500, 'Failed to load token ledger.');
  }
}

export async function adminLedgerExportCsvHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const csv = await exportLedgerCsv({
      kind: q.get('kind') ?? undefined,
      userId: q.get('userId') ?? undefined
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shadrox-token-ledger.csv"');
    res.end(csv);
  } catch (error) {
    logEvent('error', 'admin_ledger_csv_error', { error });
    sendError(res, 500, 'Failed to export ledger CSV.');
  }
}

export async function adminPaymentsListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const data = await listPayments({
      status: q.get('status') ?? undefined,
      search: q.get('search') ?? undefined
    });
    sendJson(res, 200, { ok: true, ...data });
  } catch (error) {
    logEvent('error', 'admin_payments_list_error', { error });
    sendError(res, 500, 'Failed to load payments.');
  }
}

export async function adminRefundPaymentHandler(req: ApiRequest, res: ApiResponse, orderId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = RefundPaymentSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Refund reason required.', 'INVALID_INPUT');
      return;
    }

    const twoFa = await verifyAdminTwoFactor({
      userId: admin.actorId,
      totpCode: parsed.data.totpCode,
      emailOtp: parsed.data.emailOtp,
      challengeToken: parsed.data.challengeToken
    });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const refunded = await refundPayment({
      orderId,
      reason: parsed.data.reason,
      revokeEntitlement: parsed.data.revokeEntitlement,
      actor: admin
    });
    if (!refunded) {
      sendError(res, 404, 'Paid payment order not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, payment: refunded });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_refund_error', { error });
    sendError(res, 500, 'Failed to process refund.');
  }
}

export async function adminModelsListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const models = await listModels();
    sendJson(res, 200, { ok: true, models });
  } catch (error) {
    logEvent('error', 'admin_models_list_error', { error });
    sendError(res, 500, 'Failed to load models.');
  }
}

export async function adminModelUpdateHandler(req: ApiRequest, res: ApiResponse, modelId: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = UpdateModelSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid model update.', 'INVALID_INPUT');
      return;
    }

    const { totpCode, emailOtp, challengeToken, ...modelFields } = parsed.data;
    const twoFa = await verifyAdminTwoFactor({ userId: admin.actorId, totpCode, emailOtp, challengeToken });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const updated = await updateModelConfig({
      modelId,
      ...modelFields,
      actor: admin
    });
    if (!updated) {
      sendError(res, 404, 'Model configuration not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true, model: updated });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_model_update_error', { error });
    sendError(res, 500, 'Failed to update model config.');
  }
}

export async function adminPlansListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const plansList = await listPlans();
    sendJson(res, 200, { ok: true, plans: plansList });
  } catch (error) {
    logEvent('error', 'admin_plans_list_error', { error });
    sendError(res, 500, 'Failed to load plans.');
  }
}

export async function adminPlanUpsertHandler(req: ApiRequest, res: ApiResponse, routePlanId?: string): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const merged = routePlanId ? { ...raw, id: routePlanId } : raw;
    const parsed = UpsertPlanSchema.safeParse(merged);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid plan payload.', 'INVALID_INPUT');
      return;
    }

    const { totpCode, emailOtp, challengeToken, ...planFields } = parsed.data;
    const twoFa = await verifyAdminTwoFactor({ userId: admin.actorId, totpCode, emailOtp, challengeToken });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const plan = await upsertPlan({
      ...planFields,
      actor: admin
    });
    sendJson(res, 200, { ok: true, plan });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_plan_upsert_error', { error });
    sendError(res, 500, 'Failed to save plan.');
  }
}

export async function adminAuditListHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const data = await listAuditLogs({
      actor: q.get('actor') ?? undefined,
      action: q.get('action') ?? undefined,
      targetType: q.get('targetType') ?? undefined,
      dateFrom: q.get('dateFrom') ?? undefined,
      dateTo: q.get('dateTo') ?? undefined,
      page: Number(q.get('page') || 1),
      pageSize: Number(q.get('pageSize') || 40)
    });
    sendJson(res, 200, { ok: true, ...data });
  } catch (error) {
    logEvent('error', 'admin_audit_list_error', { error });
    sendError(res, 500, 'Failed to load audit log.');
  }
}

export async function adminAuditExportCsvHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const q = parseQuery(req);
    const csv = await exportAuditCsv({
      actor: q.get('actor') ?? undefined,
      action: q.get('action') ?? undefined,
      targetType: q.get('targetType') ?? undefined
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shadrox-audit-log.csv"');
    res.end(csv);
  } catch (error) {
    logEvent('error', 'admin_audit_csv_error', { error });
    sendError(res, 500, 'Failed to export audit CSV.');
  }
}

export async function adminSettingsGetHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(false)(req, res);
  if (!admin) return;
  try {
    const settings = await getFeatureFlagsSettings();
    sendJson(res, 200, { ok: true, settings });
  } catch (error) {
    logEvent('error', 'admin_settings_get_error', { error });
    sendError(res, 500, 'Failed to load settings.');
  }
}

export async function adminSettingsUpdateHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const admin = await requireAdmin(true)(req, res);
  if (!admin) return;
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = UpdateSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid settings update.', 'INVALID_INPUT');
      return;
    }

    const { totpCode, emailOtp, challengeToken, ...settingsFields } = parsed.data;
    const twoFa = await verifyAdminTwoFactor({ userId: admin.actorId, totpCode, emailOtp, challengeToken });
    if ('error' in twoFa) {
      sendError(res, 403, twoFa.error, 'TWO_FACTOR_REQUIRED');
      return;
    }

    const settings = await updateFeatureFlagsSettings(settingsFields, admin);
    sendJson(res, 200, { ok: true, settings });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'admin_settings_update_error', { error });
    sendError(res, 500, 'Failed to update settings.');
  }
}
