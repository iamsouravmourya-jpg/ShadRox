import { z } from 'zod';
import type { ApiRequest, ApiResponse } from '../_http.js';
import { readJsonBody, sendError, sendIfRejected, sendJson } from '../_http.js';
import { BODY_LIMITS } from '../_validate.js';
import { sendTransactionalEmail } from '../_mailer.js';
import {
  SESSION_COOKIE_NAME,
  checkRateLimit,
  clearAdminSecretCookie,
  clearSessionCookie,
  generateToken,
  getClientIp,
  hashPassword,
  logEvent,
  parseCookies,
  setSessionCookie,
  verifyMutationOrigin,
  verifyPassword
} from '../_security.js';
import {
  consumeEmailVerificationToken,
  createDesktopApiKey,
  createEmailUser,
  createSession,
  createVerificationToken,
  deleteSessionByToken,
  getUserByEmail,
  getUserEntitlementSummary,
  listUserApiKeys,
  resetPasswordWithToken,
  revokeUserApiKey,
  upsertOAuthUser
} from '../../src/db/repository.js';
import { adminAuth } from '../../src/lib/firebase-admin.js';
import { getFeatureFlagsSettings, writeAuditLog } from '../../src/db/adminRepository.js';
import { requireAuthenticatedUser, resolveAuthenticatedUser } from '../../src/middleware/auth.js';

const SignupSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.'),
  name: z.string().trim().min(1, 'Name is required.').max(120)
});

const SigninSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128),
  clientKind: z.enum(['web', 'desktop']).optional().default('web')
});

const ForgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254)
});

const ResetPasswordSchema = z.object({
  token: z.string().trim().min(8).max(256),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128)
});

const VerifyEmailSchema = z.object({
  token: z.string().trim().min(8).max(256)
});

const FirebaseAuthSchema = z.object({
  idToken: z.string().trim().min(20).max(8192),
  clientKind: z.enum(['web', 'desktop']).optional().default('web')
});

const SupabaseAuthSchema = z.object({
  accessToken: z.string().trim().min(20).max(8192),
  clientKind: z.enum(['web', 'desktop']).optional().default('web')
});

const CreateDesktopKeySchema = z.object({
  name: z.string().trim().min(1).max(80).default('Desktop IDE')
});

function appOriginFromReq(req: ApiRequest): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
  const host = String(req.headers.host ?? 'localhost:3000');
  return `${proto}://${host}`;
}

export async function signupHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const ip = getClientIp(req);
    const rate = checkRateLimit(`signup:${ip}`, 10, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many signup attempts. Please try again later.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = SignupSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid signup input.', 'INVALID_INPUT');
      return;
    }

    const settings = await getFeatureFlagsSettings();
    if (!settings.signupsEnabled || settings.maintenanceMode) {
      sendError(res, 503, 'New account signups are temporarily paused.', 'SIGNUPS_PAUSED');
      return;
    }

    const existing = await getUserByEmail(parsed.data.email);
    if (existing) {
      sendError(res, 409, 'An account with this email already exists.', 'EMAIL_EXISTS');
      return;
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const user = await createEmailUser({
      email: parsed.data.email,
      name: parsed.data.name,
      passwordHash
    });

    const verifyToken = await createVerificationToken({
      userId: user.id,
      email: user.email,
      type: 'email_verify',
      ttlMs: 1000 * 60 * 60 * 24
    });

    const verifyUrl = `${appOriginFromReq(req)}/verify-email?token=${encodeURIComponent(verifyToken)}`;
    await sendTransactionalEmail({
      to: user.email,
      subject: 'Verify your ShadRox account',
      text: `Verify your ShadRox email by opening: ${verifyUrl}`,
      html: `<p>Welcome to <strong>ShadRox</strong>.</p><p><a href="${verifyUrl}">Verify email address</a></p>`,
      previewUrl: verifyUrl
    });

    const session = await createSession({
      userId: user.id,
      kind: 'web',
      userAgent: String(req.headers['user-agent'] ?? ''),
      ipAddress: ip
    });
    setSessionCookie(req, res, session.rawToken);

    const entitlement = await getUserEntitlementSummary(user.id);
    logEvent('info', 'auth_signup_success', { userId: user.id });

    sendJson(res, 201, {
      ok: true,
      user,
      entitlement,
      ...(process.env.NODE_ENV !== 'production' ? { verificationPreviewUrl: verifyUrl } : {})
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'auth_signup_error', { error });
    sendError(res, 500, 'Could not complete signup.');
  }
}

export async function signinHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const ip = getClientIp(req);
    const rate = checkRateLimit(`signin:${ip}`, 15, 10 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many sign-in attempts. Please wait a few minutes.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = SigninSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid credentials.', 'INVALID_INPUT');
      return;
    }

    const account = await getUserByEmail(parsed.data.email);
    const valid = account ? await verifyPassword(parsed.data.password, account.passwordHash) : false;
    if (!account || !valid) {
      sendError(res, 401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
      return;
    }
    if (account.status !== 'active') {
      sendError(res, 403, 'This account has been suspended or deactivated.', 'ACCOUNT_SUSPENDED');
      return;
    }

    const session = await createSession({
      userId: account.id,
      kind: parsed.data.clientKind,
      userAgent: String(req.headers['user-agent'] ?? ''),
      ipAddress: ip
    });
    setSessionCookie(req, res, session.rawToken);

    const entitlement = await getUserEntitlementSummary(account.id);
    const { passwordHash: _ignored, ...publicUser } = account;
    if (publicUser.role === 'admin' || publicUser.role === 'review') {
      await writeAuditLog(
        {
          actorId: publicUser.id,
          actorEmail: publicUser.email,
          actorRole: publicUser.role,
          ipAddress: ip,
          userAgent: String(req.headers['user-agent'] ?? '')
        },
        {
          targetType: 'session',
          targetId: publicUser.id,
          targetLabel: publicUser.email,
          action: 'admin.login',
          after: { kind: parsed.data.clientKind, role: publicUser.role }
        }
      );
    }
    logEvent('info', 'auth_signin_success', { userId: publicUser.id, kind: parsed.data.clientKind });

    sendJson(res, 200, {
      ok: true,
      user: publicUser,
      entitlement,
      ...(parsed.data.clientKind === 'desktop' ? { sessionToken: session.rawToken } : {})
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'auth_signin_error', { error });
    sendError(res, 500, 'Sign-in failed.');
  }
}

export async function signoutHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const cookies = parseCookies(req);
    const rawSid = cookies[SESSION_COOKIE_NAME];
    if (rawSid) await deleteSessionByToken(rawSid);
    clearSessionCookie(req, res);
    clearAdminSecretCookie(req, res);
    sendJson(res, 200, { ok: true });
  } catch (error) {
    logEvent('error', 'auth_signout_error', { error });
    sendError(res, 500, 'Sign-out failed.');
  }
}

export async function meHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      sendJson(res, 200, { authenticated: false, user: null, entitlement: null, apiKeys: [] });
      return;
    }
    const [entitlement, apiKeys] = await Promise.all([
      getUserEntitlementSummary(user.id),
      listUserApiKeys(user.id)
    ]);
    sendJson(res, 200, { authenticated: true, user, entitlement, apiKeys });
  } catch (error) {
    logEvent('error', 'auth_me_error', { error });
    sendError(res, 500, 'Failed to load current user.');
  }
}

export async function verifyEmailHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = VerifyEmailSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Verification token is required.', 'INVALID_TOKEN');
      return;
    }
    const user = await consumeEmailVerificationToken(parsed.data.token);
    if (!user) {
      sendError(res, 400, 'Verification link is invalid or expired.', 'TOKEN_EXPIRED');
      return;
    }
    sendJson(res, 200, { ok: true, user });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'verify_email_error', { error });
    sendError(res, 500, 'Failed to verify email.');
  }
}

export async function resendVerificationHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;
    if (user.emailVerified) {
      sendJson(res, 200, { ok: true, alreadyVerified: true });
      return;
    }
    const rate = checkRateLimit(`verify-resend:${user.id}`, 3, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many verification requests. Try again later.', 'RATE_LIMITED');
      return;
    }
    const verifyToken = await createVerificationToken({
      userId: user.id,
      email: user.email,
      type: 'email_verify',
      ttlMs: 1000 * 60 * 60 * 24
    });
    const verifyUrl = `${appOriginFromReq(req)}/verify-email?token=${encodeURIComponent(verifyToken)}`;
    await sendTransactionalEmail({
      to: user.email,
      subject: 'Verify your ShadRox account',
      text: `Verify your ShadRox email by opening: ${verifyUrl}`,
      html: `<p><a href="${verifyUrl}">Verify your ShadRox email address</a></p>`,
      previewUrl: verifyUrl
    });
    sendJson(res, 200, {
      ok: true,
      ...(process.env.NODE_ENV !== 'production' ? { verificationPreviewUrl: verifyUrl } : {})
    });
  } catch (error) {
    logEvent('error', 'resend_verification_error', { error });
    sendError(res, 500, 'Failed to resend verification email.');
  }
}

export async function forgotPasswordHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const ip = getClientIp(req);
    const rate = checkRateLimit(`forgot:${ip}`, 8, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many reset requests. Please try again later.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ForgotPasswordSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Valid email address required.', 'INVALID_INPUT');
      return;
    }

    let resetPreviewUrl: string | undefined;
    const account = await getUserByEmail(parsed.data.email);
    if (account) {
      const token = await createVerificationToken({
        userId: account.id,
        email: account.email,
        type: 'password_reset',
        ttlMs: 1000 * 60 * 30 // 30 minutes
      });
      const resetUrl = `${appOriginFromReq(req)}/reset-password?token=${encodeURIComponent(token)}`;
      await sendTransactionalEmail({
        to: account.email,
        subject: 'Reset your ShadRox password',
        text: `Reset your ShadRox password (expires in 30 minutes): ${resetUrl}`,
        html: `<p>Reset your ShadRox password using this link (expires in 30 minutes):</p><p><a href="${resetUrl}">Reset password</a></p>`,
        previewUrl: resetUrl
      });
      if (process.env.NODE_ENV !== 'production') resetPreviewUrl = resetUrl;
    }

    sendJson(res, 200, {
      ok: true,
      message: 'If an account matches that email, a password reset link has been sent.',
      ...(resetPreviewUrl ? { resetPreviewUrl } : {})
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'forgot_password_error', { error });
    sendError(res, 500, 'Could not process password reset request.');
  }
}

export async function resetPasswordHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const rate = checkRateLimit(`reset:${getClientIp(req)}`, 10, 15 * 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many attempts. Please try again later.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = ResetPasswordSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid password reset request.', 'INVALID_INPUT');
      return;
    }

    const newHash = await hashPassword(parsed.data.password);
    const updated = await resetPasswordWithToken(parsed.data.token, newHash);
    if (!updated) {
      sendError(res, 400, 'Password reset link is invalid or expired.', 'TOKEN_EXPIRED');
      return;
    }

    clearSessionCookie(req, res);
    sendJson(res, 200, { ok: true, message: 'Password updated. Please sign in with your new password.' });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'reset_password_error', { error });
    sendError(res, 500, 'Password reset failed.');
  }
}

export async function firebaseSessionHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = FirebaseAuthSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Firebase ID token is required.', 'INVALID_INPUT');
      return;
    }

    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken);
    if (!decoded?.uid || !decoded?.email) {
      sendError(res, 401, 'Invalid Firebase ID token.', 'INVALID_TOKEN');
      return;
    }

    const claims = decoded as unknown as Record<string, unknown>;
    const roleHint = claims.admin === true ? 'admin' : claims.review === true ? 'review' : undefined;

    const user = await upsertOAuthUser({
      provider: 'google',
      providerAccountId: decoded.uid,
      uid: decoded.uid,
      email: decoded.email,
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
      avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : undefined,
      roleHint
    });
    if (user.status !== 'active') {
      sendError(res, 403, 'This account has been suspended or deactivated.', 'ACCOUNT_SUSPENDED');
      return;
    }

    const session = await createSession({
      userId: user.id,
      kind: parsed.data.clientKind,
      userAgent: String(req.headers['user-agent'] ?? ''),
      ipAddress: getClientIp(req)
    });
    setSessionCookie(req, res, session.rawToken);

    const entitlement = await getUserEntitlementSummary(user.id);
    sendJson(res, 200, {
      ok: true,
      user,
      entitlement,
      ...(parsed.data.clientKind === 'desktop' ? { sessionToken: session.rawToken } : {})
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'firebase_session_error', { error });
    sendError(res, 401, 'Could not verify Google sign-in token.');
  }
}

export async function supabaseSessionHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (!verifyMutationOrigin(req)) {
      sendError(res, 403, 'Untrusted origin rejected.', 'CSRF_REJECTED');
      return;
    }
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = SupabaseAuthSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Supabase access token is required.', 'INVALID_INPUT');
      return;
    }

    const supabaseUrl = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '')
      .trim()
      .replace(/\/+$/, '');
    const supabaseAnon = (process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
    if (!supabaseUrl || !supabaseAnon) {
      sendError(res, 503, 'Google sign-in is not configured on this deployment.', 'OAUTH_NOT_CONFIGURED');
      return;
    }

    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseAnon, Authorization: `Bearer ${parsed.data.accessToken}` }
    });
    if (!verifyRes.ok) {
      sendError(res, 401, 'Invalid Google sign-in token.', 'INVALID_TOKEN');
      return;
    }
    const supabaseUser = (await verifyRes.json()) as {
      id?: string;
      email?: string;
      user_metadata?: Record<string, unknown>;
      avatar_url?: string;
    };
    if (!supabaseUser.id || !supabaseUser.email) {
      sendError(res, 401, 'Google account email unavailable.', 'INVALID_TOKEN');
      return;
    }

    const meta = supabaseUser.user_metadata ?? {};
    const name =
      (typeof meta.full_name === 'string' ? meta.full_name : undefined) ??
      (typeof meta.name === 'string' ? meta.name : undefined);
    const avatarUrl =
      (typeof meta.avatar_url === 'string' ? meta.avatar_url : undefined) ??
      (typeof meta.picture === 'string' ? meta.picture : undefined) ??
      supabaseUser.avatar_url;

    const user = await upsertOAuthUser({
      provider: 'google',
      providerAccountId: supabaseUser.id,
      uid: supabaseUser.id,
      email: supabaseUser.email,
      name,
      avatarUrl
    });
    if (user.status !== 'active') {
      sendError(res, 403, 'This account has been suspended or deactivated.', 'ACCOUNT_SUSPENDED');
      return;
    }

    const session = await createSession({
      userId: user.id,
      kind: parsed.data.clientKind,
      userAgent: String(req.headers['user-agent'] ?? ''),
      ipAddress: getClientIp(req)
    });
    setSessionCookie(req, res, session.rawToken);

    const entitlement = await getUserEntitlementSummary(user.id);
    logEvent('info', 'auth_supabase_success', { userId: user.id, kind: parsed.data.clientKind });
    sendJson(res, 200, {
      ok: true,
      user,
      entitlement,
      ...(parsed.data.clientKind === 'desktop' ? { sessionToken: session.rawToken } : {})
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'supabase_session_error', { error });
    sendError(res, 401, 'Could not verify Google sign-in token.');
  }
}

export async function oauthStartHandler(
  req: ApiRequest,
  res: ApiResponse,
  provider: 'google' | 'github'
): Promise<void> {
  const origin = appOriginFromReq(req);
  const state = generateToken(24);
  const redirectUri = `${origin}/api/auth/oauth/${provider}/callback`;

  res.setHeader(
    'Set-Cookie',
    `shadrox_oauth_state=${encodeURIComponent(state)}; Path=/; HttpOnly; Max-Age=600; SameSite=Lax`
  );

  if (provider === 'github') {
    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    if (!clientId) {
      res.statusCode = 302;
      res.setHeader('Location', `${origin}/auth?oauthError=${encodeURIComponent('GitHub OAuth is not configured on this deployment.')}`);
      res.end();
      return;
    }
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', 'read:user user:email');
    url.searchParams.set('state', state);
    res.statusCode = 302;
    res.setHeader('Location', url.toString());
    res.end();
    return;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    res.statusCode = 302;
    res.setHeader('Location', `${origin}/auth?oauthProvider=firebase-google`);
    res.end();
    return;
  }
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  res.statusCode = 302;
  res.setHeader('Location', url.toString());
  res.end();
}

export async function oauthCallbackHandler(
  req: ApiRequest,
  res: ApiResponse,
  provider: 'google' | 'github'
): Promise<void> {
  const origin = appOriginFromReq(req);
  const parsedUrl = new URL(req.url || '/', origin);
  const code = parsedUrl.searchParams.get('code') || '';
  const state = parsedUrl.searchParams.get('state') || '';
  const cookies = parseCookies(req);
  const expectedState = cookies.shadrox_oauth_state || '';

  if (!code || !state || !expectedState || state !== expectedState) {
    res.statusCode = 302;
    res.setHeader('Location', `${origin}/auth?oauthError=${encodeURIComponent('OAuth state verification failed.')}`);
    res.end();
    return;
  }

  try {
    const redirectUri = `${origin}/api/auth/oauth/${provider}/callback`;
    let profile: { id: string; email: string; name?: string; avatarUrl?: string } | null = null;

    if (provider === 'github') {
      const clientId = process.env.GITHUB_CLIENT_ID?.trim();
      const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) throw new Error('GitHub OAuth not configured.');

      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) throw new Error('GitHub token exchange failed.');

      const [userRes, emailsRes] = await Promise.all([
        fetch('https://api.github.com/user', {
          headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json' }
        }),
        fetch('https://api.github.com/user/emails', {
          headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json' }
        })
      ]);
      const ghUser = (await userRes.json()) as { id: number; login: string; name?: string; avatar_url?: string; email?: string };
      const ghEmails = (await emailsRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
      const primaryEmail =
        ghEmails.find((e) => e.primary && e.verified)?.email ||
        ghEmails.find((e) => e.verified)?.email ||
        ghUser.email;
      if (!primaryEmail) throw new Error('No verified GitHub email found.');
      profile = {
        id: String(ghUser.id),
        email: primaryEmail,
        name: ghUser.name || ghUser.login,
        avatarUrl: ghUser.avatar_url
      };
    } else {
      const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) throw new Error('Google OAuth not configured.');

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code'
        }).toString()
      });
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) throw new Error('Google token exchange failed.');
      const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const gUser = (await userRes.json()) as { id: string; email: string; name?: string; picture?: string };
      if (!gUser.email) throw new Error('Google account email unavailable.');
      profile = {
        id: gUser.id,
        email: gUser.email,
        name: gUser.name,
        avatarUrl: gUser.picture
      };
    }

    const user = await upsertOAuthUser({
      provider,
      providerAccountId: profile.id,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.avatarUrl
    });

    const session = await createSession({
      userId: user.id,
      kind: 'web',
      userAgent: String(req.headers['user-agent'] ?? ''),
      ipAddress: getClientIp(req)
    });
    setSessionCookie(req, res, session.rawToken);

    res.statusCode = 302;
    res.setHeader('Location', `${origin}/dashboard`);
    res.end();
  } catch (error) {
    logEvent('error', 'oauth_callback_failed', { provider, error });
    res.statusCode = 302;
    res.setHeader('Location', `${origin}/auth?oauthError=${encodeURIComponent('OAuth sign-in failed. Please try again.')}`);
    res.end();
  }
}

export async function listDesktopKeysHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const user = await requireAuthenticatedUser(req, res);
  if (!user) return;
  const keys = await listUserApiKeys(user.id);
  sendJson(res, 200, { ok: true, keys });
}

export async function createDesktopKeyHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;
    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = CreateDesktopKeySchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Valid key name is required.', 'INVALID_INPUT');
      return;
    }
    const created = await createDesktopApiKey(user.id, parsed.data.name);
    sendJson(res, 201, { ok: true, apiKey: created.apiKey, record: created.record });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'create_desktop_key_error', { error });
    sendError(res, 500, 'Failed to create desktop token.');
  }
}

export async function revokeDesktopKeyHandler(req: ApiRequest, res: ApiResponse, keyId: string): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;
    const revoked = await revokeUserApiKey(user.id, keyId);
    if (!revoked) {
      sendError(res, 404, 'Desktop token not found.', 'NOT_FOUND');
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    logEvent('error', 'revoke_desktop_key_error', { error });
    sendError(res, 500, 'Failed to revoke desktop token.');
  }
}
