import type { ApiRequest, ApiResponse } from '../../api/_http.js';
import { sendError } from '../../api/_http.js';
import {
  SESSION_COOKIE_NAME,
  extractBearerToken,
  parseCookies,
  verifyMutationOrigin
} from '../../api/_security.ts';
import {
  getSessionUser,
  getUserByDesktopApiKey,
  upsertOAuthUser,
  type PublicUser
} from '../db/repository.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export async function resolveAuthenticatedUser(req: ApiRequest): Promise<PublicUser | null> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    if (bearer.startsWith('shx_')) {
      const apiUser = await getUserByDesktopApiKey(bearer);
      if (apiUser) return apiUser;
    }
    const sessionUser = await getSessionUser(bearer);
    if (sessionUser) return sessionUser;

    try {
      const decoded = await adminAuth.verifyIdToken(bearer);
      if (decoded?.uid && decoded?.email) {
        return await upsertOAuthUser({
          provider: 'google',
          providerAccountId: decoded.uid,
          uid: decoded.uid,
          email: decoded.email,
          name: typeof decoded.name === 'string' ? decoded.name : undefined,
          avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined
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
  return user;
}
