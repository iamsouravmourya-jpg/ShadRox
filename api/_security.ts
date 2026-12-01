import crypto from 'node:crypto';
import type { ApiRequest, ApiResponse } from './_http.js';
import { sanitizeErrorMessage } from './_http.js';

export const SESSION_COOKIE_NAME = 'shadrox_sid';
const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export function newId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const expected = Buffer.from(hexKey, 'hex');
  const actual = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function sessionExpiryDate(ttlMs = SESSION_TTL_MS): Date {
  return new Date(Date.now() + ttlMs);
}

export function parseCookies(req: ApiRequest): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: ApiRequest): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  if (proto.includes('https')) return true;
  const origin = String(req.headers.origin ?? '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  const appUrl = String(process.env.APP_URL ?? '').toLowerCase();
  if (appUrl.startsWith('https://') && !String(req.headers.host ?? '').startsWith('127.0.0.1') && !String(req.headers.host ?? '').startsWith('localhost')) {
    return true;
  }
  return false;
}

export const ADMIN_SECRET_COOKIE_NAME = 'shadrox_admin_sec';

export function setSessionCookie(req: ApiRequest, res: ApiResponse, rawToken: string, maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'
  ];
  appendSetCookie(res, attrs.join('; '));
}

export function clearSessionCookie(req: ApiRequest, res: ApiResponse): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'
  ];
  appendSetCookie(res, attrs.join('; '));
}

export function setAdminSecretCookie(req: ApiRequest, res: ApiResponse, signedToken: string, maxAgeSeconds = 8 * 3600): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${ADMIN_SECRET_COOKIE_NAME}=${encodeURIComponent(signedToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'
  ];
  appendSetCookie(res, attrs.join('; '));
}

export function clearAdminSecretCookie(req: ApiRequest, res: ApiResponse): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${ADMIN_SECRET_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'
  ];
  appendSetCookie(res, attrs.join('; '));
}

function appendSetCookie(res: ApiResponse, cookieHeader: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieHeader);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieHeader]);
  }
}

export function extractBearerToken(req: ApiRequest): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

export function getClientIp(req: ApiRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? '127.0.0.1';
}

/**
 * CSRF protection for cookie-authenticated mutations:
 * - Bearer-authenticated desktop/API calls without cookies skip browser origin check.
 * - Cross-site fetches (`sec-fetch-site: cross-site`) are rejected.
 * - If `Origin` is present, it must match `Host` (or `shadrox-app://localhost`).
 */
export function verifyMutationOrigin(req: ApiRequest): boolean {
  const bearer = extractBearerToken(req);
  const cookies = parseCookies(req);
  if (bearer && !cookies[SESSION_COOKIE_NAME]) return true;

  const secFetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  if (origin) {
    if (origin === 'shadrox-app://localhost') return true;
    try {
      const parsed = new URL(origin);
      if (host && parsed.host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  if (rateBuckets.size > 10_000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const existing = rateBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    const next: RateBucket = { count: 1, resetAt: now + windowMs };
    rateBuckets.set(bucketKey, next);
    return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt: next.resetAt };
  }
  if (existing.count >= maxRequests) {
    return { allowed: false, remaining: 0, resetAt: existing.resetAt };
  }
  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    resetAt: existing.resetAt
  };
}

export function resetRateLimitsForTest(): void {
  rateBuckets.clear();
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const safeMeta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/secret|password|token|key|authorization|hash/i.test(k)) {
      safeMeta[k] = '[redacted]';
    } else if (v instanceof Error) {
      safeMeta[k] = sanitizeErrorMessage(v);
    } else {
      safeMeta[k] = v;
    }
  }
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: 'shadrox-web',
    event,
    ...safeMeta
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function verifyHmacSha256Hex(payload: string, secret: string, signatureHex: string): boolean {
  if (!secret || !signatureHex) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHex.trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isHostedProduction(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production' ||
    process.env.SHADROX_HOSTED_PROD === '1'
  );
}

export function getBillingSandboxSecret(): string {
  if (isHostedProduction()) return '';
  return process.env.BILLING_SANDBOX_SECRET?.trim() || '';
}

export function isBillingSandboxEnabled(): boolean {
  if (isHostedProduction()) return false;
  if (!getBillingSandboxSecret()) return false;
  if (process.env.RAZORPAY_SANDBOX_MODE === '1') return true;
  if (!process.env.RAZORPAY_KEY_ID?.trim()) return true;
  return false;
}
