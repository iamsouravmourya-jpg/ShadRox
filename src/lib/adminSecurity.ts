import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const ADMIN_SECRET_COOKIE_NAME = 'shadrox_admin_sec';

// Ephemeral fallback key if SESSION_SECRET is unset in dev/test; never persisted or exported.
let cachedSigningKey: string | null = null;

function getAdminSigningKey(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim() || process.env.ADMIN_TOKEN_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (!cachedSigningKey) {
    cachedSigningKey = crypto.randomBytes(32).toString('hex');
  }
  return cachedSigningKey;
}

export function getConfiguredAdminEmails(): Set<string> {
  const emails = new Set<string>();
  const rawList = process.env.ADMIN_EMAILS ?? '';
  for (const part of rawList.split(/[,;\s]+/)) {
    const clean = part.trim().toLowerCase();
    if (clean) emails.add(clean);
  }
  const single = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (single) emails.add(single);
  return emails;
}

export function isEmailInAdminAllowlist(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return getConfiguredAdminEmails().has(normalized);
}

export function getConfiguredAdminSecret(): string {
  return process.env.ADMIN_SECRET?.trim() || '';
}

export function verifyAdminSecret(candidate: string | null | undefined): boolean {
  const expected = getConfiguredAdminSecret();
  if (!expected || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  const a = crypto.createHash('sha256').update(trimmed).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function getSecretBindingDigest(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex').slice(0, 16);
}

export interface SignedAdminSecretSessionPayload {
  typ: 'admin_secret_session';
  sub: string;
  email: string;
  secHash: string;
  exp: number;
  jti: string;
}

export function signAdminSecretSessionToken(input: {
  subjectId?: string;
  email?: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string } {
  const expected = getConfiguredAdminSecret();
  if (!expected) {
    throw new Error('ADMIN_SECRET is not configured.');
  }
  const ttl = Math.min(86_400, Math.max(300, input.ttlSeconds ?? 28_800));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const fallbackEmail = [...getConfiguredAdminEmails()][0] || 'primary-admin@shadrox.local';
  const payload: SignedAdminSecretSessionPayload = {
    typ: 'admin_secret_session',
    sub: input.subjectId || 'admin_secret',
    email: input.email || fallbackEmail,
    secHash: getSecretBindingDigest(expected),
    exp,
    jti: crypto.randomBytes(10).toString('hex')
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSigningKey())
    .update(`asec1.${encoded}`)
    .digest('base64url');
  return {
    token: `shx_asec_${encoded}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString()
  };
}

export function verifyAdminSecretSessionToken(token: string | null | undefined): SignedAdminSecretSessionPayload | null {
  if (!token || !token.startsWith('shx_asec_')) return null;
  const expectedSecret = getConfiguredAdminSecret();
  if (!expectedSecret) return null;

  const body = token.slice('shx_asec_'.length);
  const dot = body.indexOf('.');
  if (dot <= 0) return null;
  const encoded = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAdminSigningKey())
    .update(`asec1.${encoded}`)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedAdminSecretSessionPayload;
    if (parsed.typ !== 'admin_secret_session') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    const expectedHash = getSecretBindingDigest(expectedSecret);
    const ha = Buffer.from(String(parsed.secHash || ''), 'utf8');
    const hb = Buffer.from(expectedHash, 'utf8');
    if (ha.length !== hb.length || !crypto.timingSafeEqual(ha, hb)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function buildTotpUri(input: { secret: string; email: string; issuer?: string }): string {
  const issuer = encodeURIComponent(input.issuer ?? 'ShadRox Admin');
  const label = encodeURIComponent(`${input.issuer ?? 'ShadRox Admin'}:${input.email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(input.secret)}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(secret: string, timeMs = Date.now(), stepSeconds = 30): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secret: string,
  code: string,
  window = 1,
  timeMs = Date.now()
): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const actualBuf = Buffer.from(clean, 'utf8');
  for (let delta = -window; delta <= window; delta += 1) {
    const candidate = generateTotpCode(secret, timeMs + delta * 30_000);
    const expectedBuf = Buffer.from(candidate, 'utf8');
    if (actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export interface SignedReviewTokenPayload {
  typ: 'admin_review';
  scope: 'read';
  sub: string;
  email: string;
  exp: number;
  jti: string;
}

export function signReadOnlyReviewToken(input: {
  issuedByUserId: string;
  issuedByEmail: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string; jti: string } {
  const ttl = Math.min(86_400, Math.max(60, input.ttlSeconds ?? 7200));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const jti = crypto.randomBytes(10).toString('hex');
  const payload: SignedReviewTokenPayload = {
    typ: 'admin_review',
    scope: 'read',
    sub: input.issuedByUserId,
    email: input.issuedByEmail,
    exp,
    jti
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSigningKey())
    .update(`rev1.${encoded}`)
    .digest('base64url');
  return {
    token: `shx_rev_${encoded}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    jti
  };
}

export function verifyReadOnlyReviewToken(token: string): SignedReviewTokenPayload | null {
  if (!token || !token.startsWith('shx_rev_')) return null;
  const body = token.slice('shx_rev_'.length);
  const dot = body.indexOf('.');
  if (dot <= 0) return null;
  const encoded = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  if (!encoded || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getAdminSigningKey())
    .update(`rev1.${encoded}`)
    .digest('base64url');

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedReviewTokenPayload;
    if (parsed.typ !== 'admin_review' || parsed.scope !== 'read') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp * 1000 <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signTwoFactorChallenge(input: { userId: string; code: string; ttlSeconds?: number }): string {
  const exp = Math.floor(Date.now() / 1000) + (input.ttlSeconds ?? 300);
  const hash = crypto.createHash('sha256').update(`${input.userId}:${input.code}`).digest('hex');
  const payload = Buffer.from(JSON.stringify({ uid: input.userId, h: hash, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getAdminSigningKey()).update(`2fa1.${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyTwoFactorChallenge(challengeToken: string, userId: string, code: string): boolean {
  const cleanCode = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode) || !challengeToken) return false;
  const dot = challengeToken.indexOf('.');
  if (dot <= 0) return false;
  const payload = challengeToken.slice(0, dot);
  const sig = challengeToken.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', getAdminSigningKey()).update(`2fa1.${payload}`).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: string;
      h: string;
      exp: number;
    };
    if (parsed.uid !== userId || parsed.exp * 1000 <= Date.now()) return false;
    const expectedHash = crypto.createHash('sha256').update(`${userId}:${cleanCode}`).digest('hex');
    const ha = Buffer.from(parsed.h, 'utf8');
    const hb = Buffer.from(expectedHash, 'utf8');
    return ha.length === hb.length && crypto.timingSafeEqual(ha, hb);
  } catch {
    return false;
  }
}
