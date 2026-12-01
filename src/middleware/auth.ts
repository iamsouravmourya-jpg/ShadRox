import type { ApiRequest, ApiResponse } from '../../api/_http.js';
import { sendError } from '../../api/_http.js';
import {
  ADMIN_SECRET_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  extractBearerToken,
  getClientIp,
  parseCookies,
  verifyMutationOrigin
} from '../../api/_security.js';
import {
  getSessionUser,
  getUserByDesktopApiKey,
  upsertOAuthUser,
  type PublicUser,
  type UserRole
} from '../db/repository.js';
import {
  getEmailReviewerGrantStatus,
  getUserTotpRecord,
  isReviewTokenRevoked
} from '../db/adminRepository.js';
import {
  getConfiguredAdminEmails,
  isEmailInAdminAllowlist,
  verifyAdminSecret,
  verifyAdminSecretSessionToken,
  verifyReadOnlyReviewToken,
  verifyTotpCode,
  verifyTwoFactorChallenge
} from '../lib/adminSecurity.js';
import { adminAuth } from '../lib/firebase-admin.js';

export interface AdminAuthContext {
  actorId: string;
  actorEmail: string;
  actorRole: 'admin' | 'review';
  mode: 'admin' | 'review_user' | 'review_token';
  authMethod: 'admin_secret' | 'allowlist' | 'review_user' | 'review_token';
  isPrimaryAdmin: boolean;
  canWrite: boolean;
  ipAddress: string;
  userAgent: string;
}

function roleFromFirebaseClaims(decoded: Record<string, unknown>): UserRole | undefined {
  if (decoded.admin === true) return 'admin';
  if (decoded.review === true) return 'review';
  return undefined;
}

export async function resolveAuthenticatedUser(req: ApiRequest): Promise<PublicUser | null> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    if (bearer.startsWith('shx_rev_')) {
      return null;
    }
    if (bearer.startsWith('shx_')) {
      const apiUser = await getUserByDesktopApiKey(bearer);
      if (apiUser) return apiUser;
    }
    const sessionUser = await getSessionUser(bearer);
    if (sessionUser) return sessionUser;

    try {
      const decoded = await adminAuth.verifyIdToken(bearer);
      if (decoded?.uid && decoded?.email) {
        const roleHint = roleFromFirebaseClaims(decoded as unknown as Record<string, unknown>);
        return await upsertOAuthUser({
          provider: 'google',
          providerAccountId: decoded.uid,
          uid: decoded.uid,
          email: decoded.email,
          name: typeof decoded.name === 'string' ? decoded.name : undefined,
          avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined,
          roleHint
        });
      }
    } catch {
      return null;
    }
    return null;
  }

  const cookies = parseCookies(req);
  const rawSid = cookies[SESSION_COOKIE_NAME];
  if (!rawSid) return null;
  return await getSessionUser(rawSid);
}

export async function requireAuthenticatedUser(
  req: ApiRequest,
  res: ApiResponse,
  options: { checkCsrf?: boolean } = {}
): Promise<PublicUser | null> {
  if (options.checkCsrf && !verifyMutationOrigin(req)) {
    sendError(res, 403, 'CSRF origin check failed.', 'CSRF_REJECTED');
    return null;
  }
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    sendError(res, 401, 'Authentication required.', 'UNAUTHORIZED');
    return null;
  }
  if (user.status !== 'active') {
    sendError(res, 403, 'This account has been suspended or deactivated.', 'ACCOUNT_SUSPENDED');
    return null;
  }
  return user;
}

function extractReviewToken(req: ApiRequest): string | null {
  const bearer = extractBearerToken(req);
  if (bearer && bearer.startsWith('shx_rev_')) return bearer;
  const headerToken = req.headers['x-review-token'];
  if (typeof headerToken === 'string' && headerToken.startsWith('shx_rev_')) {
    return headerToken.trim();
  }
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    const q = parsed.searchParams.get('review_token');
    if (q && q.startsWith('shx_rev_')) return q.trim();
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Single RBAC guard for /admin (/adminpanel) (requireWrite=true) and /adminreview (requireWrite=false).
 * Primary admins authenticate via ADMIN_SECRET (header or signed session cookie) or ADMIN_EMAILS allowlist.
 * Read-only reviewers authenticate via dynamically granted/persisted review access or shx_rev_* token.
 * Defense-in-depth: any non-GET request or requireWrite=true with a review token/user ALWAYS returns 403.
 */
export function requireAdmin(requireWrite: boolean, options: { requirePrimaryAdmin?: boolean } = {}) {
  return async (req: ApiRequest, res: ApiResponse): Promise<AdminAuthContext | null> => {
    const method = (req.method || 'GET').toUpperCase();
    const isWriteMethod = method !== 'GET' && method !== 'HEAD';
    const mustRequireWrite = requireWrite || isWriteMethod;
    const ipAddress = getClientIp(req);
    const userAgent = String(req.headers['user-agent'] ?? '');

    if (mustRequireWrite && !verifyMutationOrigin(req)) {
      sendError(res, 403, 'CSRF origin check failed.', 'CSRF_REJECTED');
      return null;
    }

    const rawHeaderSecret = req.headers['x-admin-secret'];
    if (rawHeaderSecret !== undefined) {
      const secretCandidate = Array.isArray(rawHeaderSecret) ? rawHeaderSecret[0] : rawHeaderSecret;
      if (!verifyAdminSecret(secretCandidate)) {
        sendError(res, 403, 'Invalid or unconfigured admin secret.', 'INVALID_ADMIN_SECRET');
        return null;
      }
      const user = await resolveAuthenticatedUser(req);
      if (user && user.status !== 'active') {
        sendError(res, 403, 'Account is suspended.', 'ACCOUNT_SUSPENDED');
        return null;
      }
      const allowlist = getConfiguredAdminEmails();
      const userAllowlisted = Boolean(user && (allowlist.size === 0 || allowlist.has(user.email.toLowerCase())));
      return {
        actorId: userAllowlisted && user ? user.id : 'admin_secret',
        actorEmail: userAllowlisted && user ? user.email : [...allowlist][0] || 'primary-admin@shadrox.local',
        actorRole: 'admin',
        mode: 'admin',
        authMethod: 'admin_secret',
        isPrimaryAdmin: true,
        canWrite: true,
        ipAddress,
        userAgent
      };
    }

    const cookies = parseCookies(req);
    const adminSecretCookie = cookies[ADMIN_SECRET_COOKIE_NAME];
    if (adminSecretCookie) {
      const secretSession = verifyAdminSecretSessionToken(adminSecretCookie);
      if (secretSession) {
        const user = await resolveAuthenticatedUser(req);
        if (user && user.status !== 'active') {
          sendError(res, 403, 'Account is suspended.', 'ACCOUNT_SUSPENDED');
          return null;
        }
        return {
          actorId: secretSession.sub,
          actorEmail: secretSession.email,
          actorRole: 'admin',
          mode: 'admin',
          authMethod: 'admin_secret',
          isPrimaryAdmin: true,
          canWrite: true,
          ipAddress,
          userAgent
        };
      }
    }

    const reviewToken = extractReviewToken(req);
    if (reviewToken) {
      const payload = verifyReadOnlyReviewToken(reviewToken);
      if (!payload) {
        sendError(res, 401, 'Review link is invalid or has expired.', 'INVALID_REVIEW_TOKEN');
        return null;
      }
      if (await isReviewTokenRevoked(payload.jti)) {
        sendError(res, 403, 'Review link has been revoked by an administrator.', 'REVIEW_ACCESS_REVOKED');
        return null;
      }
      if (mustRequireWrite || options.requirePrimaryAdmin) {
        sendError(res, 403, 'Review mode is strictly read-only. Mutations are forbidden.', 'REVIEW_READ_ONLY');
        return null;
      }
      return {
        actorId: payload.sub,
        actorEmail: `${payload.email} (review-link)`,
        actorRole: 'review',
        mode: 'review_token',
        authMethod: 'review_token',
        isPrimaryAdmin: false,
        canWrite: false,
        ipAddress,
        userAgent
      };
    }

    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      sendError(res, 401, 'Admin authentication required.', 'UNAUTHORIZED');
      return null;
    }
    if (user.status !== 'active') {
      sendError(res, 403, 'Account is suspended.', 'ACCOUNT_SUSPENDED');
      return null;
    }

    if (isEmailInAdminAllowlist(user.email)) {
      return {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'admin',
        mode: 'admin',
        authMethod: 'allowlist',
        isPrimaryAdmin: true,
        canWrite: true,
        ipAddress,
        userAgent
      };
    }

    const reviewerStatus = await getEmailReviewerGrantStatus(user.email);
    if (reviewerStatus === 'revoked') {
      sendError(res, 403, 'Read-only reviewer access has been revoked.', 'REVIEW_ACCESS_REVOKED');
      return null;
    }

    if (reviewerStatus === 'active' || (reviewerStatus === 'none' && user.role === 'review')) {
      if (mustRequireWrite || options.requirePrimaryAdmin) {
        sendError(res, 403, 'Review role is strictly read-only. Write actions are disabled.', 'REVIEW_READ_ONLY');
        return null;
      }
      return {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'review',
        mode: 'review_user',
        authMethod: 'review_user',
        isPrimaryAdmin: false,
        canWrite: false,
        ipAddress,
        userAgent
      };
    }

    sendError(res, 403, 'Administrator privileges required.', 'ADMIN_FORBIDDEN');
    return null;
  };
}

export async function verifyAdminTwoFactor(input: {
  userId: string;
  totpCode?: string;
  challengeToken?: string;
  emailOtp?: string;
}): Promise<{ ok: true; method: 'totp' | 'email_otp' } | { ok: false; error: string }> {
  const code = (input.totpCode || input.emailOtp || '').trim();
  if (!code) {
    return { ok: false, error: '2FA verification code (TOTP or Email OTP) is required for this sensitive action.' };
  }

  if (input.challengeToken && verifyTwoFactorChallenge(input.challengeToken, input.userId, code)) {
    return { ok: true, method: 'email_otp' };
  }

  const totp = await getUserTotpRecord(input.userId);
  if (totp.enabled && totp.secret && verifyTotpCode(totp.secret, code)) {
    return { ok: true, method: 'totp' };
  }

  return { ok: false, error: 'Invalid or expired 2FA code.' };
}
