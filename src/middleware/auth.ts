import type { ApiRequest, ApiResponse } from '../../api/_http.js';
import { sendError } from '../../api/_http.js';
import {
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
import { getUserTotpRecord } from '../db/adminRepository.js';
import {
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
 * Single RBAC guard for /adminpanel (requireWrite=true) and /adminreview (requireWrite=false).
 * Defense-in-depth: any non-GET request or requireWrite=true with a review token/user ALWAYS returns 403.
 */
export function requireAdmin(requireWrite: boolean) {
  return async (req: ApiRequest, res: ApiResponse): Promise<AdminAuthContext | null> => {
    const method = (req.method || 'GET').toUpperCase();
    const isWriteMethod = method !== 'GET' && method !== 'HEAD';
    const ipAddress = getClientIp(req);
    const userAgent = String(req.headers['user-agent'] ?? '');

    if ((requireWrite || isWriteMethod) && !verifyMutationOrigin(req)) {
      sendError(res, 403, 'CSRF origin check failed.', 'CSRF_REJECTED');
      return null;
    }

    const reviewToken = extractReviewToken(req);
    if (reviewToken) {
      const payload = verifyReadOnlyReviewToken(reviewToken);
      if (!payload) {
        sendError(res, 401, 'Review link is invalid or has expired.', 'INVALID_REVIEW_TOKEN');
        return null;
      }
      if (requireWrite || isWriteMethod) {
        sendError(res, 403, 'Review mode is strictly read-only. Mutations are forbidden.', 'REVIEW_READ_ONLY');
        return null;
      }
      return {
        actorId: payload.sub,
        actorEmail: `${payload.email} (review-link)`,
        actorRole: 'review',
        mode: 'review_token',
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
    if (user.role !== 'admin' && user.role !== 'review') {
      sendError(res, 403, 'Administrator privileges required.', 'ADMIN_FORBIDDEN');
      return null;
    }

    if (user.role === 'review' && (requireWrite || isWriteMethod)) {
      sendError(res, 403, 'Review role is strictly read-only. Write actions are disabled.', 'REVIEW_READ_ONLY');
      return null;
    }

    return {
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      mode: user.role === 'admin' ? 'admin' : 'review_user',
      canWrite: user.role === 'admin',
      ipAddress,
      userAgent
    };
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
