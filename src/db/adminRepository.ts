import crypto from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.js';
import {
  apiKeys,
  auditLogs,
  entitlements,
  featureFlags,
  modelConfigs,
  paymentOrders,
  plans,
  sessions,
  tokenLedger,
  tokenUsages,
  users
} from './schema.js';
import {
  createEmailUser,
  createSession,
  ensurePlansSeeded,
  getInMemoryRepositoryStore,
  getUserByEmail,
  getUserEntitlementSummary,
  toPublicUser,
  type EntitlementSummary,
  type PublicUser,
  type UserRole,
  type UserStatus
} from './repository.js';
import {
  buildCsv,
  calculateUsageCostInr,
  computeOverviewAnalytics,
  type AdminModelRate,
  type OverviewAnalytics
} from '../lib/adminMetrics.js';
import { STARTER_HEAVY_OUTPUT, STARTER_MODELS, STARTER_PLAN } from '../lib/starterPlan.js';
import {
  getConfiguredAdminEmails,
  getConfiguredAdminSecret,
  isEmailInAdminAllowlist,
  verifyAdminSecret
} from '../lib/adminSecurity.js';
import { hashPassword, isBillingSandboxEnabled, newId } from '../../api/_security.js';

export interface AdminActor {
  actorId: string;
  actorEmail: string;
  actorRole: 'admin' | 'review' | 'system';
  ipAddress: string;
  userAgent: string;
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

export interface AdminPlanRow {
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

const DEFAULT_FEATURE_FLAGS: Array<{ key: string; value: unknown; description: string }> = [
  { key: 'maintenanceMode', value: false, description: 'Pause non-admin platform usage metering and checkout.' },
  { key: 'signupsEnabled', value: true, description: 'Allow new user registrations across email and OAuth.' },
  { key: 'starterCheckoutEnabled', value: true, description: 'Allow Starter ₹649 one-time checkout orders.' },
  { key: 'byokEnabled', value: true, description: 'Allow BYOK inference calls in desktop and web IDE.' },
  { key: 'globalRateLimitPerMin', value: 120, description: 'Per-user metering API requests allowed per minute.' },
  { key: 'burnAlertThresholdInr', value: 270, description: 'Alert ceiling for average API burn ₹ per Starter user.' }
];

let seededAdminOnce = false;

export async function seedAdminCatalog(): Promise<void> {
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const now = new Date();
    if (!mem.plans.has('free')) {
      mem.plans.set('free', {
        id: 'free',
        name: 'Free',
        description: 'Full BYOK (Bring Your Own Key) workspace with zero platform token grant.',
        priceInr: 0,
        oneTime: true,
        autoRenew: false,
        baseInputTokens: 0,
        giftInputTokens: 0,
        baseOutputTokens: 0,
        giftOutputTokens: 0,
        byokAllowed: true,
        agentsAllowed: false,
        teamAllowed: false,
        active: true,
        createdAt: now,
        updatedAt: now
      });
    }
    if (!mem.plans.has('starter')) {
      mem.plans.set('starter', {
        id: 'starter',
        name: 'Starter',
        description: '₹649 one-time token pack: 10M input (6M + 4M gift) and 3M output (2M + 1M gift). BYOK always allowed.',
        priceInr: STARTER_PLAN.priceInr,
        oneTime: true,
        autoRenew: false,
        baseInputTokens: STARTER_PLAN.baseInputTokens,
        giftInputTokens: STARTER_PLAN.giftInputTokens,
        baseOutputTokens: STARTER_PLAN.baseOutputTokens,
        giftOutputTokens: STARTER_PLAN.giftOutputTokens,
        byokAllowed: true,
        agentsAllowed: false,
        teamAllowed: false,
        active: true,
        createdAt: now,
        updatedAt: now
      });
    }
    for (const m of STARTER_MODELS) {
      if (!mem.modelConfigs.has(m.id)) {
        mem.modelConfigs.set(m.id, {
          id: m.id,
          name: m.name,
          role: m.role,
          contextWindow: m.contextWindow,
          ratePerM: m.ratePerM,
          cachedRatePerM: m.cachedRatePerM ?? null,
          tag: m.tag,
          enabled: true,
          heavySharePct: m.id === STARTER_HEAVY_OUTPUT.id ? 10 : m.role === 'output' ? 90 : 0,
          updatedAt: now
        });
      }
    }
    for (const f of DEFAULT_FEATURE_FLAGS) {
      if (!mem.featureFlags.has(f.key)) {
        mem.featureFlags.set(f.key, {
          key: f.key,
          valueJson: JSON.stringify(f.value),
          description: f.description,
          updatedBy: 'system',
          updatedAt: now
        });
      }
    }
    return;
  }

  await ensurePlansSeeded();
  if (seededAdminOnce) return;
  await db
    .insert(modelConfigs)
    .values(
      STARTER_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        contextWindow: m.contextWindow,
        ratePerM: m.ratePerM,
        cachedRatePerM: m.cachedRatePerM ?? null,
        tag: m.tag,
        enabled: true,
        heavySharePct: m.id === STARTER_HEAVY_OUTPUT.id ? 10 : m.role === 'output' ? 90 : 0
      }))
    )
    .onConflictDoNothing();

  await db
    .insert(featureFlags)
    .values(
      DEFAULT_FEATURE_FLAGS.map((f) => ({
        key: f.key,
        valueJson: JSON.stringify(f.value),
        description: f.description,
        updatedBy: 'system'
      }))
    )
    .onConflictDoNothing();

  seededAdminOnce = true;
}

/**
 * Append-only audit log writer. Update and delete operations do not exist.
 */
export async function writeAuditLog(
  actor: AdminActor,
  entry: {
    targetType: 'user' | 'payment' | 'model' | 'plan' | 'settings' | 'session' | 'admin';
    targetId: string;
    targetLabel?: string;
    action: string;
    before?: unknown;
    after?: unknown;
  }
): Promise<void> {
  const beforeJson = entry.before !== undefined ? JSON.stringify(entry.before) : null;
  const afterJson = entry.after !== undefined ? JSON.stringify(entry.after) : null;

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    mem.auditLogs.push({
      id: newId('aud'),
      actorId: actor.actorId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole,
      targetType: entry.targetType,
      targetId: entry.targetId,
      targetLabel: entry.targetLabel ?? '',
      action: entry.action,
      beforeJson,
      afterJson,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      createdAt: new Date()
    });
    return;
  }

  await db.insert(auditLogs).values({
    id: newId('aud'),
    actorId: actor.actorId,
    actorEmail: actor.actorEmail,
    actorRole: actor.actorRole,
    targetType: entry.targetType,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel ?? '',
    action: entry.action,
    beforeJson,
    afterJson,
    ipAddress: actor.ipAddress.slice(0, 64),
    userAgent: actor.userAgent.slice(0, 240)
  });
}

export async function getAdminBootstrapStatus(): Promise<{
  hasAdmin: boolean;
  passcodeRequired: boolean;
  secretLoginEnabled: boolean;
  allowlistConfigured: boolean;
}> {
  const passcodeRequired = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const secretLoginEnabled = Boolean(getConfiguredAdminSecret());
  const allowlistConfigured = getConfiguredAdminEmails().size > 0;
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const hasAdmin = [...mem.users.values()].some((u) => u.role === 'admin' && u.status === 'active');
    return { hasAdmin, passcodeRequired, secretLoginEnabled, allowlistConfigured };
  }
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
    .limit(1);
  return { hasAdmin: rows.length > 0, passcodeRequired, secretLoginEnabled, allowlistConfigured };
}

function safeEqualPasscode(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function claimInitialAdmin(input: {
  email?: string;
  name?: string;
  password?: string;
  passcode?: string;
  secret?: string;
  currentUser?: PublicUser | null;
  ipAddress: string;
  userAgent: string;
}): Promise<{ ok: true; user: PublicUser } | { ok: false; status: number; error: string }> {
  const expectedPasscode = process.env.ADMIN_PASSCODE?.trim();
  const status = await getAdminBootstrapStatus();
  const allowlist = getConfiguredAdminEmails();
  const targetEmail = (input.currentUser?.email ?? input.email ?? '').trim().toLowerCase();

  const secretProvided = Boolean(input.secret?.trim());
  const validSecret = secretProvided && verifyAdminSecret(input.secret);
  if (secretProvided && !validSecret) {
    return { ok: false, status: 403, error: 'Invalid admin secret.' };
  }

  if (validSecret) {
    if (allowlist.size > 0 && targetEmail && !allowlist.has(targetEmail)) {
      return { ok: false, status: 403, error: 'Account email is not in the ADMIN_EMAILS allowlist.' };
    }
  } else if (expectedPasscode) {
    if (!input.passcode || !safeEqualPasscode(input.passcode, expectedPasscode)) {
      return { ok: false, status: 403, error: 'Invalid admin setup passcode.' };
    }
    if (allowlist.size > 0 && (!targetEmail || !allowlist.has(targetEmail))) {
      return { ok: false, status: 403, error: 'Account email is not in the ADMIN_EMAILS allowlist.' };
    }
  } else {
    if (status.hasAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'An active administrator already exists. Ask an existing admin to promote your account.'
      };
    }
    if (!targetEmail || !isEmailInAdminAllowlist(targetEmail)) {
      return {
        ok: false,
        status: 403,
        error: 'Admin bootstrap requires ADMIN_SECRET, ADMIN_PASSCODE, or an email listed in ADMIN_EMAILS.'
      };
    }
  }

  let targetUser = input.currentUser ?? null;

  if (!targetUser) {
    if (!input.email || !input.password || input.password.length < 8) {
      return { ok: false, status: 400, error: 'Email and password (8+ chars) required to initialize admin.' };
    }
    const existing = await getUserByEmail(input.email);
    if (existing) {
      return { ok: false, status: 409, error: 'Account already exists. Sign in first, then claim admin access.' };
    }
    const passwordHash = await hashPassword(input.password);
    targetUser = await createEmailUser({
      email: input.email,
      name: input.name?.trim() || 'ShadRox Admin',
      passwordHash,
      role: 'admin'
    });
  } else {
    if (!isSqlConfigured()) {
      const mem = getInMemoryRepositoryStore();
      const row = mem.users.get(targetUser.id);
      if (row) {
        row.role = 'admin';
        row.updatedAt = new Date();
        targetUser = toPublicUser(row);
      }
    } else {
      const [updated] = await db
        .update(users)
        .set({ role: 'admin', updatedAt: new Date() })
        .where(eq(users.id, targetUser.id))
        .returning();
      if (updated) targetUser = toPublicUser(updated);
    }
  }

  await writeAuditLog(
    {
      actorId: targetUser.id,
      actorEmail: targetUser.email,
      actorRole: 'admin',
      ipAddress: input.ipAddress,
      userAgent: input.userAgent
    },
    {
      targetType: 'admin',
      targetId: targetUser.id,
      targetLabel: targetUser.email,
      action: 'admin.bootstrap_claimed',
      after: { role: 'admin' }
    }
  );

  return { ok: true, user: targetUser };
}

const ADMIN_REVIEW_ACCESS_FLAG_KEY = 'admin_review_access';

export interface ReviewerGrantRecord {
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
}

export interface AdminReviewerGrantView extends ReviewerGrantRecord {
  active: boolean;
}

function isReviewerRecordActive(record: ReviewerGrantRecord, nowMs = Date.now()): boolean {
  if (record.revokedAt) return false;
  if (record.expiresAt && Date.parse(record.expiresAt) <= nowMs) return false;
  return true;
}

async function readReviewerAccessStore(): Promise<ReviewerGrantRecord[]> {
  let raw = '';
  if (!isSqlConfigured()) {
    raw = getInMemoryRepositoryStore().featureFlags.get(ADMIN_REVIEW_ACCESS_FLAG_KEY)?.valueJson ?? '[]';
  } else {
    const [row] = await db
      .select({ valueJson: featureFlags.valueJson })
      .from(featureFlags)
      .where(eq(featureFlags.key, ADMIN_REVIEW_ACCESS_FLAG_KEY))
      .limit(1);
    raw = row?.valueJson ?? '[]';
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReviewerGrantRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeReviewerAccessStore(records: ReviewerGrantRecord[], updatedBy: string): Promise<void> {
  const now = new Date();
  const valueJson = JSON.stringify(records);
  if (!isSqlConfigured()) {
    getInMemoryRepositoryStore().featureFlags.set(ADMIN_REVIEW_ACCESS_FLAG_KEY, {
      key: ADMIN_REVIEW_ACCESS_FLAG_KEY,
      valueJson,
      description: 'Persisted dynamic read-only reviewer grants and revocations for /adminreview.',
      updatedBy,
      updatedAt: now
    });
    return;
  }

  await db
    .insert(featureFlags)
    .values({
      key: ADMIN_REVIEW_ACCESS_FLAG_KEY,
      valueJson,
      description: 'Persisted dynamic read-only reviewer grants and revocations for /adminreview.',
      updatedBy,
      updatedAt: now
    })
    .onConflictDoUpdate({
      target: featureFlags.key,
      set: {
        valueJson,
        updatedBy,
        updatedAt: now
      }
    });
}

async function setUserReviewRoleIfExists(email: string, nextRole: 'review' | 'user'): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    for (const u of mem.users.values()) {
      if (u.email === normalized && u.status !== 'deleted') {
        if ((nextRole === 'review' && u.role === 'user') || (nextRole === 'user' && u.role === 'review')) {
          u.role = nextRole;
          u.updatedAt = now;
        }
      }
    }
    return;
  }

  const [existing] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  if (!existing || existing.status === 'deleted') return;
  if ((nextRole === 'review' && existing.role === 'user') || (nextRole === 'user' && existing.role === 'review')) {
    await db.update(users).set({ role: nextRole, updatedAt: now }).where(eq(users.id, existing.id));
  }
}

async function syncEmailReviewerGrant(input: {
  email: string;
  active: boolean;
  label?: string;
  actor: AdminActor;
}): Promise<void> {
  const normalized = input.email.trim().toLowerCase();
  if (!normalized) return;
  const records = await readReviewerAccessStore();
  const nowIso = new Date().toISOString();

  if (input.active) {
    for (const rec of records) {
      if (rec.kind === 'email' && rec.email === normalized && !rec.revokedAt) {
        rec.revokedAt = nowIso;
        rec.revokedBy = `${input.actor.actorEmail} (superseded)`;
      }
    }
    records.unshift({
      id: newId('rev'),
      kind: 'email',
      email: normalized,
      label: input.label?.trim() || 'Role promoted to review',
      grantedBy: input.actor.actorEmail,
      grantedAt: nowIso,
      expiresAt: null,
      revokedAt: null,
      revokedBy: null
    });
  } else {
    for (const rec of records) {
      if (rec.kind === 'email' && rec.email === normalized && !rec.revokedAt) {
        rec.revokedAt = nowIso;
        rec.revokedBy = input.actor.actorEmail;
      }
    }
  }

  await writeReviewerAccessStore(records.slice(0, 500), input.actor.actorEmail);
}

export async function listReviewerGrants(): Promise<AdminReviewerGrantView[]> {
  const records = await readReviewerAccessStore();
  const nowMs = Date.now();
  return records
    .slice()
    .sort((a, b) => Date.parse(b.grantedAt) - Date.parse(a.grantedAt))
    .map((r) => ({ ...r, active: isReviewerRecordActive(r, nowMs) }));
}

export async function grantEmailReviewerAccess(input: {
  email: string;
  label?: string;
  ttlHours?: number | null;
  actor: AdminActor;
}): Promise<AdminReviewerGrantView> {
  const normalized = input.email.trim().toLowerCase();
  const records = await readReviewerAccessStore();
  const now = new Date();
  const nowIso = now.toISOString();

  for (const rec of records) {
    if (rec.kind === 'email' && rec.email === normalized && !rec.revokedAt) {
      rec.revokedAt = nowIso;
      rec.revokedBy = `${input.actor.actorEmail} (superseded)`;
    }
  }

  const expiresAt =
    typeof input.ttlHours === 'number' && input.ttlHours > 0
      ? new Date(now.getTime() + input.ttlHours * 3600_000).toISOString()
      : null;

  const created: ReviewerGrantRecord = {
    id: newId('rev'),
    kind: 'email',
    email: normalized,
    label: input.label?.trim() || 'Stakeholder Reviewer',
    grantedBy: input.actor.actorEmail,
    grantedAt: nowIso,
    expiresAt,
    revokedAt: null,
    revokedBy: null
  };
  records.unshift(created);

  await writeReviewerAccessStore(records.slice(0, 500), input.actor.actorEmail);
  await setUserReviewRoleIfExists(normalized, 'review');

  await writeAuditLog(input.actor, {
    targetType: 'admin',
    targetId: created.id,
    targetLabel: normalized,
    action: 'admin.reviewer_granted',
    after: created
  });

  return { ...created, active: true };
}

export async function recordReviewTokenGrant(input: {
  jti: string;
  issuedByEmail: string;
  label?: string;
  expiresAt: string;
  actor: AdminActor;
}): Promise<AdminReviewerGrantView> {
  const records = await readReviewerAccessStore();
  const created: ReviewerGrantRecord = {
    id: newId('rev'),
    kind: 'token',
    email: input.issuedByEmail.trim().toLowerCase(),
    label: input.label?.trim() || 'Signed /adminreview link',
    jti: input.jti,
    grantedBy: input.actor.actorEmail,
    grantedAt: new Date().toISOString(),
    expiresAt: input.expiresAt,
    revokedAt: null,
    revokedBy: null
  };
  records.unshift(created);
  await writeReviewerAccessStore(records.slice(0, 500), input.actor.actorEmail);
  return { ...created, active: true };
}

export async function revokeReviewerAccess(input: {
  grantId?: string;
  email?: string;
  jti?: string;
  reason?: string;
  actor: AdminActor;
}): Promise<{ revokedCount: number; reviewers: AdminReviewerGrantView[] }> {
  const records = await readReviewerAccessStore();
  const nowIso = new Date().toISOString();
  const normalizedEmail = input.email?.trim().toLowerCase() || '';
  const affectedEmails = new Set<string>();
  let revokedCount = 0;

  for (const rec of records) {
    const matchesGrant = Boolean(input.grantId && rec.id === input.grantId);
    const matchesEmail = Boolean(normalizedEmail && rec.kind === 'email' && rec.email === normalizedEmail);
    const matchesJti = Boolean(input.jti && rec.jti === input.jti);
    if ((matchesGrant || matchesEmail || matchesJti) && !rec.revokedAt) {
      rec.revokedAt = nowIso;
      rec.revokedBy = input.actor.actorEmail;
      revokedCount += 1;
      if (rec.kind === 'email') affectedEmails.add(rec.email);
    }
  }

  if (normalizedEmail) {
    affectedEmails.add(normalizedEmail);
  }

  await writeReviewerAccessStore(records.slice(0, 500), input.actor.actorEmail);

  for (const email of affectedEmails) {
    await setUserReviewRoleIfExists(email, 'user');
  }

  if (revokedCount > 0 || normalizedEmail) {
    await writeAuditLog(input.actor, {
      targetType: 'admin',
      targetId: input.grantId || input.jti || normalizedEmail || 'reviewer',
      targetLabel: normalizedEmail || input.grantId || input.jti || 'reviewer',
      action: 'admin.reviewer_revoked',
      after: {
        grantId: input.grantId ?? null,
        email: normalizedEmail || null,
        jti: input.jti ?? null,
        reason: input.reason ?? '',
        revokedCount
      }
    });
  }

  return {
    revokedCount,
    reviewers: await listReviewerGrants()
  };
}

export async function getEmailReviewerGrantStatus(email: string): Promise<'active' | 'revoked' | 'none'> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return 'none';
  const records = await readReviewerAccessStore();
  const matching = records
    .filter((r) => r.kind === 'email' && r.email === normalized)
    .sort((a, b) => Date.parse(b.grantedAt) - Date.parse(a.grantedAt));
  if (matching.length === 0) return 'none';
  const latest = matching[0];
  return isReviewerRecordActive(latest) ? 'active' : 'revoked';
}

export async function isReviewTokenRevoked(jti: string): Promise<boolean> {
  if (!jti) return false;
  const records = await readReviewerAccessStore();
  const match = records.find((r) => r.kind === 'token' && r.jti === jti);
  if (!match) return false;
  return !isReviewerRecordActive(match);
}

export async function getUserTotpRecord(userId: string): Promise<{ enabled: boolean; secret: string | null }> {
  if (!isSqlConfigured()) {
    const u = getInMemoryRepositoryStore().users.get(userId);
    return { enabled: Boolean(u?.totpEnabled), secret: u?.totpSecret ?? null };
  }
  const [row] = await db
    .select({ totpEnabled: users.totpEnabled, totpSecret: users.totpSecret })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return { enabled: Boolean(row?.totpEnabled), secret: row?.totpSecret ?? null };
}

export async function savePendingTotpSecret(userId: string, secret: string): Promise<void> {
  if (!isSqlConfigured()) {
    const u = getInMemoryRepositoryStore().users.get(userId);
    if (u) {
      u.totpSecret = secret;
      u.updatedAt = new Date();
    }
    return;
  }
  await db.update(users).set({ totpSecret: secret, updatedAt: new Date() }).where(eq(users.id, userId));
}

export async function enableUserTotp(userId: string, actor: AdminActor): Promise<void> {
  if (!isSqlConfigured()) {
    const u = getInMemoryRepositoryStore().users.get(userId);
    if (u) {
      u.totpEnabled = true;
      u.updatedAt = new Date();
    }
  } else {
    await db.update(users).set({ totpEnabled: true, updatedAt: new Date() }).where(eq(users.id, userId));
  }
  await writeAuditLog(actor, {
    targetType: 'user',
    targetId: userId,
    targetLabel: actor.actorEmail,
    action: 'admin.totp_enabled',
    after: { totpEnabled: true }
  });
}

export async function listModels(): Promise<Array<AdminModelRate & {
  usageInputTokens: number;
  usageOutputTokens: number;
  usageCacheReadTokens: number;
  estimatedCostInr: number;
  updatedAt: string;
}>> {
  await seedAdminCatalog();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const usageByModel = new Map<string, { inTok: number; outTok: number; cacheTok: number; cost: number }>();
    for (const row of mem.tokenLedger) {
      if (row.kind !== 'usage') continue;
      const cur = usageByModel.get(row.modelId) ?? { inTok: 0, outTok: 0, cacheTok: 0, cost: 0 };
      cur.inTok += Math.abs(row.inputDelta);
      cur.outTok += Math.abs(row.outputDelta);
      cur.cacheTok += row.cacheReadTokens;
      cur.cost += row.costInr;
      usageByModel.set(row.modelId, cur);
    }
    return [...mem.modelConfigs.values()].map((m) => {
      const agg = usageByModel.get(m.id) ?? { inTok: 0, outTok: 0, cacheTok: 0, cost: 0 };
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        contextWindow: m.contextWindow,
        ratePerM: m.ratePerM,
        cachedRatePerM: m.cachedRatePerM,
        tag: m.tag,
        enabled: m.enabled,
        heavySharePct: m.heavySharePct,
        usageInputTokens: agg.inTok,
        usageOutputTokens: agg.outTok,
        usageCacheReadTokens: agg.cacheTok,
        estimatedCostInr: Number(agg.cost.toFixed(2)),
        updatedAt: m.updatedAt.toISOString()
      };
    });
  }

  const [modelsRows, ledgerRows] = await Promise.all([
    db.select().from(modelConfigs),
    db
      .select({
        modelId: tokenLedger.modelId,
        inTok: sql<number>`coalesce(sum(abs(${tokenLedger.inputDelta})), 0)::bigint`,
        outTok: sql<number>`coalesce(sum(abs(${tokenLedger.outputDelta})), 0)::bigint`,
        cacheTok: sql<number>`coalesce(sum(${tokenLedger.cacheReadTokens}), 0)::bigint`,
        cost: sql<number>`coalesce(sum(${tokenLedger.costInr}), 0)::double precision`
      })
      .from(tokenLedger)
      .where(eq(tokenLedger.kind, 'usage'))
      .groupBy(tokenLedger.modelId)
  ]);

  const aggMap = new Map(ledgerRows.map((r) => [r.modelId, r]));
  return modelsRows.map((m) => {
    const agg = aggMap.get(m.id);
    return {
      id: m.id,
      name: m.name,
      role: m.role === 'input' ? 'input' : 'output',
      contextWindow: m.contextWindow,
      ratePerM: m.ratePerM,
      cachedRatePerM: m.cachedRatePerM,
      tag: m.tag,
      enabled: m.enabled,
      heavySharePct: m.heavySharePct,
      usageInputTokens: Number(agg?.inTok ?? 0),
      usageOutputTokens: Number(agg?.outTok ?? 0),
      usageCacheReadTokens: Number(agg?.cacheTok ?? 0),
      estimatedCostInr: Number(Number(agg?.cost ?? 0).toFixed(2)),
      updatedAt: m.updatedAt.toISOString()
    };
  });
}

export async function updateModelConfig(input: {
  modelId: string;
  enabled?: boolean;
  ratePerM?: number;
  cachedRatePerM?: number | null;
  heavySharePct?: number;
  actor: AdminActor;
}) {
  await seedAdminCatalog();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const existing = mem.modelConfigs.get(input.modelId);
    if (!existing) return null;
    const before = { ...existing };
    if (typeof input.enabled === 'boolean') existing.enabled = input.enabled;
    if (typeof input.ratePerM === 'number') existing.ratePerM = input.ratePerM;
    if (input.cachedRatePerM !== undefined) existing.cachedRatePerM = input.cachedRatePerM;
    if (typeof input.heavySharePct === 'number') {
      existing.heavySharePct = Math.max(0, Math.min(100, Math.round(input.heavySharePct)));
      // Keep default/heavy pair synced to 100% if updating output pair
      if (existing.role === 'output') {
        for (const other of mem.modelConfigs.values()) {
          if (other.role === 'output' && other.id !== existing.id) {
            other.heavySharePct = 100 - existing.heavySharePct;
            other.updatedAt = new Date();
          }
        }
      }
    }
    existing.updatedAt = new Date();
    await writeAuditLog(input.actor, {
      targetType: 'model',
      targetId: existing.id,
      targetLabel: existing.name,
      action: 'model.config_updated',
      before,
      after: existing
    });
    return existing;
  }

  const [existing] = await db.select().from(modelConfigs).where(eq(modelConfigs.id, input.modelId)).limit(1);
  if (!existing) return null;
  const nextHeavy =
    typeof input.heavySharePct === 'number'
      ? Math.max(0, Math.min(100, Math.round(input.heavySharePct)))
      : existing.heavySharePct;

  const [updated] = await db
    .update(modelConfigs)
    .set({
      enabled: typeof input.enabled === 'boolean' ? input.enabled : existing.enabled,
      ratePerM: typeof input.ratePerM === 'number' ? input.ratePerM : existing.ratePerM,
      cachedRatePerM: input.cachedRatePerM !== undefined ? input.cachedRatePerM : existing.cachedRatePerM,
      heavySharePct: nextHeavy,
      updatedAt: new Date()
    })
    .where(eq(modelConfigs.id, input.modelId))
    .returning();

  if (typeof input.heavySharePct === 'number' && existing.role === 'output') {
    const others = await db.select().from(modelConfigs).where(eq(modelConfigs.role, 'output'));
    for (const o of others) {
      if (o.id !== existing.id) {
        await db
          .update(modelConfigs)
          .set({ heavySharePct: 100 - nextHeavy, updatedAt: new Date() })
          .where(eq(modelConfigs.id, o.id));
      }
    }
  }

  await writeAuditLog(input.actor, {
    targetType: 'model',
    targetId: existing.id,
    targetLabel: existing.name,
    action: 'model.config_updated',
    before: existing,
    after: updated
  });
  return updated;
}

export async function listPlans(): Promise<AdminPlanRow[]> {
  await seedAdminCatalog();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    return [...mem.plans.values()].map((p) => ({
      ...p,
      updatedAt: p.updatedAt.toISOString()
    }));
  }
  const rows = await db.select().from(plans);
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    priceInr: p.priceInr,
    oneTime: p.oneTime,
    autoRenew: p.autoRenew,
    baseInputTokens: Number(p.baseInputTokens),
    giftInputTokens: Number(p.giftInputTokens),
    baseOutputTokens: Number(p.baseOutputTokens),
    giftOutputTokens: Number(p.giftOutputTokens),
    byokAllowed: p.byokAllowed,
    agentsAllowed: p.agentsAllowed,
    teamAllowed: p.teamAllowed,
    active: p.active,
    updatedAt: p.updatedAt.toISOString()
  }));
}

export async function upsertPlan(input: {
  id: string;
  name: string;
  description: string;
  priceInr: number;
  oneTime?: boolean;
  autoRenew?: boolean;
  baseInputTokens: number;
  giftInputTokens: number;
  baseOutputTokens: number;
  giftOutputTokens: number;
  byokAllowed: boolean;
  agentsAllowed: boolean;
  teamAllowed: boolean;
  active: boolean;
  actor: AdminActor;
}): Promise<AdminPlanRow> {
  await seedAdminCatalog();
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const before = mem.plans.get(input.id) ?? null;
    const next = {
      id: input.id,
      name: input.name,
      description: input.description,
      priceInr: input.priceInr,
      oneTime: input.oneTime ?? true,
      autoRenew: input.autoRenew ?? false,
      baseInputTokens: input.baseInputTokens,
      giftInputTokens: input.giftInputTokens,
      baseOutputTokens: input.baseOutputTokens,
      giftOutputTokens: input.giftOutputTokens,
      byokAllowed: input.byokAllowed,
      agentsAllowed: input.agentsAllowed,
      teamAllowed: input.teamAllowed,
      active: input.active,
      createdAt: before?.createdAt ?? now,
      updatedAt: now
    };
    mem.plans.set(input.id, next);
    await writeAuditLog(input.actor, {
      targetType: 'plan',
      targetId: input.id,
      targetLabel: input.name,
      action: before ? 'plan.updated' : 'plan.created',
      before,
      after: next
    });
    return { ...next, updatedAt: now.toISOString() };
  }

  const [before] = await db.select().from(plans).where(eq(plans.id, input.id)).limit(1);
  const [saved] = await db
    .insert(plans)
    .values({
      id: input.id,
      name: input.name,
      description: input.description,
      priceInr: input.priceInr,
      oneTime: input.oneTime ?? true,
      autoRenew: input.autoRenew ?? false,
      baseInputTokens: input.baseInputTokens,
      giftInputTokens: input.giftInputTokens,
      baseOutputTokens: input.baseOutputTokens,
      giftOutputTokens: input.giftOutputTokens,
      byokAllowed: input.byokAllowed,
      agentsAllowed: input.agentsAllowed,
      teamAllowed: input.teamAllowed,
      active: input.active,
      updatedAt: now
    })
    .onConflictDoUpdate({
      target: plans.id,
      set: {
        name: input.name,
        description: input.description,
        priceInr: input.priceInr,
        oneTime: input.oneTime ?? true,
        autoRenew: input.autoRenew ?? false,
        baseInputTokens: input.baseInputTokens,
        giftInputTokens: input.giftInputTokens,
        baseOutputTokens: input.baseOutputTokens,
        giftOutputTokens: input.giftOutputTokens,
        byokAllowed: input.byokAllowed,
        agentsAllowed: input.agentsAllowed,
        teamAllowed: input.teamAllowed,
        active: input.active,
        updatedAt: now
      }
    })
    .returning();

  await writeAuditLog(input.actor, {
    targetType: 'plan',
    targetId: input.id,
    targetLabel: input.name,
    action: before ? 'plan.updated' : 'plan.created',
    before: before ?? null,
    after: saved
  });

  return {
    id: saved.id,
    name: saved.name,
    description: saved.description,
    priceInr: saved.priceInr,
    oneTime: saved.oneTime,
    autoRenew: saved.autoRenew,
    baseInputTokens: Number(saved.baseInputTokens),
    giftInputTokens: Number(saved.giftInputTokens),
    baseOutputTokens: Number(saved.baseOutputTokens),
    giftOutputTokens: Number(saved.giftOutputTokens),
    byokAllowed: saved.byokAllowed,
    agentsAllowed: saved.agentsAllowed,
    teamAllowed: saved.teamAllowed,
    active: saved.active,
    updatedAt: saved.updatedAt.toISOString()
  };
}

export async function getFeatureFlagsSettings(): Promise<AdminSettingsPayload> {
  await seedAdminCatalog();
  const map = new Map<string, string>();
  if (!isSqlConfigured()) {
    for (const [k, v] of getInMemoryRepositoryStore().featureFlags.entries()) {
      map.set(k, v.valueJson);
    }
  } else {
    const rows = await db.select().from(featureFlags);
    for (const r of rows) map.set(r.key, r.valueJson);
  }

  const parseBool = (key: string, fallback: boolean) => {
    try {
      const val = map.get(key);
      return val !== undefined ? Boolean(JSON.parse(val)) : fallback;
    } catch {
      return fallback;
    }
  };
  const parseNum = (key: string, fallback: number) => {
    try {
      const val = map.get(key);
      const n = val !== undefined ? Number(JSON.parse(val)) : fallback;
      return Number.isFinite(n) ? n : fallback;
    } catch {
      return fallback;
    }
  };

  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
  const rzpConfigured = Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());

  return {
    maintenanceMode: parseBool('maintenanceMode', false),
    signupsEnabled: parseBool('signupsEnabled', true),
    starterCheckoutEnabled: parseBool('starterCheckoutEnabled', true),
    byokEnabled: parseBool('byokEnabled', true),
    globalRateLimitPerMin: parseNum('globalRateLimitPerMin', 120),
    burnAlertThresholdInr: parseNum('burnAlertThresholdInr', 270),
    emailProviderStatus: {
      provider: resendConfigured ? 'resend' : 'smtp-preview',
      configured: resendConfigured,
      fromAddress: process.env.EMAIL_FROM?.trim() || 'noreply@shadrox.cyou'
    },
    billingStatus: {
      razorpayConfigured: rzpConfigured,
      sandboxMode: isBillingSandboxEnabled(),
      stripeEnabled: process.env.ENABLE_STRIPE === '1' && Boolean(process.env.STRIPE_SECRET_KEY)
    }
  };
}

export async function updateFeatureFlagsSettings(
  patch: Partial<{
    maintenanceMode: boolean;
    signupsEnabled: boolean;
    starterCheckoutEnabled: boolean;
    byokEnabled: boolean;
    globalRateLimitPerMin: number;
    burnAlertThresholdInr: number;
  }>,
  actor: AdminActor
): Promise<AdminSettingsPayload> {
  const before = await getFeatureFlagsSettings();
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  const now = new Date();

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    for (const [k, v] of entries) {
      const prev = mem.featureFlags.get(k);
      mem.featureFlags.set(k, {
        key: k,
        valueJson: JSON.stringify(v),
        description: prev?.description ?? '',
        updatedBy: actor.actorEmail,
        updatedAt: now
      });
    }
  } else {
    for (const [k, v] of entries) {
      await db
        .insert(featureFlags)
        .values({
          key: k,
          valueJson: JSON.stringify(v),
          description: '',
          updatedBy: actor.actorEmail,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: featureFlags.key,
          set: {
            valueJson: JSON.stringify(v),
            updatedBy: actor.actorEmail,
            updatedAt: now
          }
        });
    }
  }

  const after = await getFeatureFlagsSettings();
  await writeAuditLog(actor, {
    targetType: 'settings',
    targetId: 'global',
    targetLabel: 'Platform Settings',
    action: 'settings.updated',
    before,
    after
  });
  return after;
}

export async function getAdminOverview(rangeDays = 7): Promise<OverviewAnalytics> {
  await seedAdminCatalog();
  const settings = await getFeatureFlagsSettings();

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const usersList = [...mem.users.values()].map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      status: u.status,
      createdAt: u.createdAt.toISOString(),
      lastActiveAt: u.lastActiveAt ? u.lastActiveAt.toISOString() : null
    }));
    const entsList = [...mem.entitlements.values()].map((e) => ({
      id: e.id,
      userId: e.userId,
      planId: e.planId,
      status: e.status,
      inputBaseAllowance: e.inputBaseAllowance,
      inputGiftAllowance: e.inputGiftAllowance,
      inputRemaining: e.inputRemaining,
      outputBaseAllowance: e.outputBaseAllowance,
      outputGiftAllowance: e.outputGiftAllowance,
      outputRemaining: e.outputRemaining,
      limitReached: e.planId === 'starter' && (e.inputRemaining <= 0 || e.outputRemaining <= 0 || e.status === 'exhausted'),
      purchasedAt: e.purchasedAt ? e.purchasedAt.toISOString() : null
    }));
    const ledgerList = mem.tokenLedger.map((l) => ({
      id: l.id,
      userId: l.userId,
      kind: l.kind,
      modelId: l.modelId,
      role: l.role,
      inputDelta: l.inputDelta,
      outputDelta: l.outputDelta,
      cacheReadTokens: l.cacheReadTokens,
      cacheWriteTokens: l.cacheWriteTokens,
      reasoningTokens: l.reasoningTokens,
      costInr: l.costInr,
      actorId: l.actorId,
      createdAt: l.createdAt.toISOString()
    }));
    const paymentsList = [...mem.orders.values()].map((o) => ({
      id: o.id,
      userId: o.userId,
      provider: o.provider,
      externalOrderId: o.externalOrderId,
      externalPaymentId: o.externalPaymentId,
      amountInr: o.amountInr,
      status: o.status,
      signatureVerified: o.signatureVerified,
      createdAt: o.createdAt.toISOString()
    }));

    return computeOverviewAnalytics({
      users: usersList,
      entitlements: entsList,
      ledger: ledgerList,
      payments: paymentsList,
      models: [...mem.modelConfigs.values()],
      rangeDays,
      burnAlertThresholdInr: settings.burnAlertThresholdInr
    });
  }

  const [userRows, entRows, ledgerRows, orderRows, modelRows] = await Promise.all([
    db.select().from(users),
    db.select().from(entitlements),
    db.select().from(tokenLedger),
    db.select().from(paymentOrders),
    db.select().from(modelConfigs)
  ]);

  return computeOverviewAnalytics({
    users: userRows.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role === 'admin' || u.role === 'review' ? u.role : 'user',
      status: u.status === 'blocked' || u.status === 'deleted' ? u.status : 'active',
      createdAt: u.createdAt.toISOString(),
      lastActiveAt: u.lastActiveAt ? u.lastActiveAt.toISOString() : null
    })),
    entitlements: entRows.map((e) => ({
      id: e.id,
      userId: e.userId,
      planId: e.planId,
      status: e.status,
      inputBaseAllowance: Number(e.inputBaseAllowance),
      inputGiftAllowance: Number(e.inputGiftAllowance),
      inputRemaining: Number(e.inputRemaining),
      outputBaseAllowance: Number(e.outputBaseAllowance),
      outputGiftAllowance: Number(e.outputGiftAllowance),
      outputRemaining: Number(e.outputRemaining),
      limitReached:
        e.planId === 'starter' &&
        (Number(e.inputRemaining) <= 0 || Number(e.outputRemaining) <= 0 || e.status === 'exhausted'),
      purchasedAt: e.purchasedAt ? e.purchasedAt.toISOString() : null
    })),
    ledger: ledgerRows.map((l) => ({
      id: l.id,
      userId: l.userId,
      kind: (l.kind as 'usage' | 'grant' | 'reset' | 'adjustment' | 'refund') || 'usage',
      modelId: l.modelId,
      role: l.role,
      inputDelta: Number(l.inputDelta),
      outputDelta: Number(l.outputDelta),
      cacheReadTokens: Number(l.cacheReadTokens),
      cacheWriteTokens: Number(l.cacheWriteTokens),
      reasoningTokens: Number(l.reasoningTokens),
      costInr: Number(l.costInr),
      actorId: l.actorId,
      createdAt: l.createdAt.toISOString()
    })),
    payments: orderRows.map((o) => ({
      id: o.id,
      userId: o.userId,
      provider: o.provider,
      externalOrderId: o.externalOrderId,
      externalPaymentId: o.externalPaymentId,
      amountInr: o.amountInr,
      status: (o.status as 'created' | 'paid' | 'failed' | 'refunded') || 'created',
      signatureVerified: o.signatureVerified,
      createdAt: o.createdAt.toISOString()
    })),
    models: modelRows.map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role === 'input' ? 'input' : 'output',
      ratePerM: m.ratePerM,
      cachedRatePerM: m.cachedRatePerM,
      contextWindow: m.contextWindow,
      tag: m.tag,
      enabled: m.enabled,
      heavySharePct: m.heavySharePct
    })),
    rangeDays,
    burnAlertThresholdInr: settings.burnAlertThresholdInr
  });
}

export interface AdminUserListItem extends PublicUser {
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

export async function listAdminUsers(params: {
  search?: string;
  plan?: string;
  status?: string;
  role?: string;
  sortBy?: 'createdAt' | 'lastActiveAt' | 'inputRemaining' | 'outputRemaining' | 'email';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}): Promise<{ items: AdminUserListItem[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(5, params.pageSize ?? 25));

  let rawUsers: PublicUser[] = [];
  const entByUser = new Map<string, EntitlementSummary>();
  const spentByUser = new Map<string, number>();

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    rawUsers = [...mem.users.values()].map(toPublicUser);
    for (const u of rawUsers) {
      entByUser.set(u.id, await getUserEntitlementSummary(u.id));
    }
    for (const o of mem.orders.values()) {
      if (o.status === 'paid') {
        spentByUser.set(o.userId, (spentByUser.get(o.userId) ?? 0) + o.amountInr);
      }
    }
  } else {
    const [uRows, eRows, oRows] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(entitlements).orderBy(desc(entitlements.createdAt)),
      db.select().from(paymentOrders).where(eq(paymentOrders.status, 'paid'))
    ]);
    rawUsers = uRows.map(toPublicUser);
    for (const o of oRows) {
      spentByUser.set(o.userId, (spentByUser.get(o.userId) ?? 0) + o.amountInr);
    }
    for (const u of rawUsers) {
      const userEnts = eRows.filter((e) => e.userId === u.id);
      const preferred =
        userEnts.find((r) => r.planId === 'starter' && r.status !== 'revoked') ??
        userEnts.find((r) => r.status !== 'revoked');
      if (preferred) {
        const inTotal = Number(preferred.inputBaseAllowance) + Number(preferred.inputGiftAllowance);
        const outTotal = Number(preferred.outputBaseAllowance) + Number(preferred.outputGiftAllowance);
        const inRem = Math.max(0, Number(preferred.inputRemaining));
        const outRem = Math.max(0, Number(preferred.outputRemaining));
        const limitReached = preferred.planId === 'starter' && (inRem <= 0 || outRem <= 0 || preferred.status === 'exhausted');
        entByUser.set(u.id, {
          id: preferred.id,
          planId: preferred.planId === 'starter' ? 'starter' : 'free',
          planName: preferred.planId === 'starter' ? 'Starter' : 'Free · BYOK',
          status: (limitReached ? 'exhausted' : preferred.status) as 'active' | 'exhausted' | 'revoked',
          priceInr: preferred.planId === 'starter' ? STARTER_PLAN.priceInr : 0,
          oneTime: preferred.oneTime,
          autoRenew: preferred.autoRenew,
          byokAllowed: preferred.byokAllowed,
          agentsAllowed: false,
          teamAllowed: false,
          inputBaseAllowance: Number(preferred.inputBaseAllowance),
          inputGiftAllowance: Number(preferred.inputGiftAllowance),
          inputTotalAllowance: inTotal,
          inputRemaining: inRem,
          inputUsed: Math.max(0, inTotal - inRem),
          outputBaseAllowance: Number(preferred.outputBaseAllowance),
          outputGiftAllowance: Number(preferred.outputGiftAllowance),
          outputTotalAllowance: outTotal,
          outputRemaining: outRem,
          outputUsed: Math.max(0, outTotal - outRem),
          cacheReadTotal: Number(preferred.cacheReadTotal),
          cacheWriteTotal: Number(preferred.cacheWriteTotal),
          reasoningTotal: Number(preferred.reasoningTotal),
          limitReached,
          purchasedAt: preferred.purchasedAt ? preferred.purchasedAt.toISOString() : null,
          perModel: []
        });
      }
    }
  }

  let items: AdminUserListItem[] = rawUsers.map((u) => {
    const ent = entByUser.get(u.id);
    const inTotal = ent?.inputTotalAllowance ?? 0;
    const outTotal = ent?.outputTotalAllowance ?? 0;
    const inRem = ent?.inputRemaining ?? 0;
    const outRem = ent?.outputRemaining ?? 0;
    const nearLimit =
      ent?.planId === 'starter' &&
      !ent.limitReached &&
      ((inTotal > 0 && (inTotal - inRem) / inTotal >= 0.9) ||
        (outTotal > 0 && (outTotal - outRem) / outTotal >= 0.9));

    return {
      ...u,
      planId: ent?.planId ?? 'free',
      planName: ent?.planName ?? 'Free · BYOK',
      inputRemaining: inRem,
      inputTotalAllowance: inTotal,
      inputGiftAllowance: ent?.inputGiftAllowance ?? 0,
      outputRemaining: outRem,
      outputTotalAllowance: outTotal,
      outputGiftAllowance: ent?.outputGiftAllowance ?? 0,
      limitReached: Boolean(ent?.limitReached),
      nearLimit: Boolean(nearLimit),
      totalSpentInr: spentByUser.get(u.id) ?? 0
    };
  });

  const q = params.search?.trim().toLowerCase();
  if (q) {
    items = items.filter(
      (i) =>
        i.email.toLowerCase().includes(q) ||
        i.name.toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q)
    );
  }
  if (params.plan && params.plan !== 'all') {
    items = items.filter((i) => i.planId === params.plan);
  }
  if (params.status && params.status !== 'all') {
    items = items.filter((i) => i.status === params.status);
  }
  if (params.role && params.role !== 'all') {
    items = items.filter((i) => i.role === params.role);
  }

  const sortBy = params.sortBy ?? 'createdAt';
  const dir = params.sortDir === 'asc' ? 1 : -1;
  items.sort((a, b) => {
    if (sortBy === 'email') return a.email.localeCompare(b.email) * dir;
    if (sortBy === 'inputRemaining') return (a.inputRemaining - b.inputRemaining) * dir;
    if (sortBy === 'outputRemaining') return (a.outputRemaining - b.outputRemaining) * dir;
    if (sortBy === 'lastActiveAt') {
      const ta = a.lastActiveAt ? new Date(a.lastActiveAt).getTime() : 0;
      const tb = b.lastActiveAt ? new Date(b.lastActiveAt).getTime() : 0;
      return (ta - tb) * dir;
    }
    return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
  });

  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize
  };
}

export async function getAdminUserDetail(userId: string) {
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const u = mem.users.get(userId);
    if (!u) return null;
    const entitlement = await getUserEntitlementSummary(userId);
    const payments = [...mem.orders.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((o) => ({
        id: o.id,
        provider: o.provider,
        externalOrderId: o.externalOrderId,
        externalPaymentId: o.externalPaymentId,
        amountInr: o.amountInr,
        status: o.status,
        signatureVerified: o.signatureVerified,
        replayCount: o.replayCount,
        createdAt: o.createdAt.toISOString()
      }));
    const activeSessions = [...mem.sessions.values()]
      .filter((s) => s.userId === userId && s.expiresAt.getTime() > Date.now())
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        lastActiveAt: s.lastActiveAt.toISOString(),
        expiresAt: s.expiresAt.toISOString()
      }));
    const ledger = mem.tokenLedger
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 50)
      .map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString()
      }));
    const auditTrail = mem.auditLogs
      .filter((a) => a.targetId === userId || a.actorId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 40)
      .map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString()
      }));
    return {
      user: toPublicUser(u),
      entitlement,
      payments,
      sessions: activeSessions,
      ledger,
      auditTrail
    };
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) return null;
  const [entitlement, paymentRows, sessionRows, ledgerRows, auditRows] = await Promise.all([
    getUserEntitlementSummary(userId),
    db.select().from(paymentOrders).where(eq(paymentOrders.userId, userId)).orderBy(desc(paymentOrders.createdAt)),
    db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.lastActiveAt)),
    db.select().from(tokenLedger).where(eq(tokenLedger.userId, userId)).orderBy(desc(tokenLedger.createdAt)).limit(50),
    db
      .select()
      .from(auditLogs)
      .where(sql`${auditLogs.targetId} = ${userId} OR ${auditLogs.actorId} = ${userId}`)
      .orderBy(desc(auditLogs.createdAt))
      .limit(40)
  ]);

  return {
    user: toPublicUser(userRow),
    entitlement,
    payments: paymentRows.map((o) => ({
      id: o.id,
      provider: o.provider,
      externalOrderId: o.externalOrderId,
      externalPaymentId: o.externalPaymentId,
      amountInr: o.amountInr,
      status: o.status,
      signatureVerified: o.signatureVerified,
      replayCount: o.replayCount,
      createdAt: o.createdAt.toISOString()
    })),
    sessions: sessionRows
      .filter((s) => s.expiresAt.getTime() > Date.now())
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        lastActiveAt: s.lastActiveAt.toISOString(),
        expiresAt: s.expiresAt.toISOString()
      })),
    ledger: ledgerRows.map((l) => ({
      id: l.id,
      userId: l.userId,
      entitlementId: l.entitlementId,
      kind: l.kind,
      modelId: l.modelId,
      role: l.role,
      inputDelta: Number(l.inputDelta),
      outputDelta: Number(l.outputDelta),
      cacheReadTokens: Number(l.cacheReadTokens),
      cacheWriteTokens: Number(l.cacheWriteTokens),
      reasoningTokens: Number(l.reasoningTokens),
      costInr: Number(l.costInr),
      reason: l.reason,
      actorId: l.actorId,
      createdAt: l.createdAt.toISOString()
    })),
    auditTrail: auditRows.map((a) => ({
      id: a.id,
      actorId: a.actorId,
      actorEmail: a.actorEmail,
      actorRole: a.actorRole,
      targetType: a.targetType,
      targetId: a.targetId,
      targetLabel: a.targetLabel,
      action: a.action,
      beforeJson: a.beforeJson,
      afterJson: a.afterJson,
      ipAddress: a.ipAddress,
      userAgent: a.userAgent,
      createdAt: a.createdAt.toISOString()
    }))
  };
}

export async function grantUserTokens(input: {
  userId: string;
  inputTokens: number;
  outputTokens: number;
  reason: string;
  kind?: 'grant' | 'adjustment';
  actor: AdminActor;
}): Promise<EntitlementSummary | null> {
  const now = new Date();
  const kind = input.kind ?? 'grant';

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const user = mem.users.get(input.userId);
    if (!user) return null;

    const currentSummary = await getUserEntitlementSummary(input.userId);
    let ent = mem.entitlements.get(currentSummary.id);
    if (!ent) return null;

    const before = {
      planId: ent.planId,
      inputRemaining: ent.inputRemaining,
      outputRemaining: ent.outputRemaining,
      status: ent.status
    };

    if (ent.planId === 'free' && (input.inputTokens > 0 || input.outputTokens > 0)) {
      ent.planId = 'starter';
      ent.purchasedAt = ent.purchasedAt ?? now;
    }

    ent.inputGiftAllowance = Math.max(0, ent.inputGiftAllowance + Math.max(0, input.inputTokens));
    ent.outputGiftAllowance = Math.max(0, ent.outputGiftAllowance + Math.max(0, input.outputTokens));
    ent.inputRemaining = Math.max(0, ent.inputRemaining + input.inputTokens);
    ent.outputRemaining = Math.max(0, ent.outputRemaining + input.outputTokens);
    ent.status = ent.planId === 'starter' && (ent.inputRemaining <= 0 || ent.outputRemaining <= 0) ? 'exhausted' : 'active';
    ent.updatedAt = now;

    mem.tokenLedger.push({
      id: newId('led'),
      userId: input.userId,
      entitlementId: ent.id,
      kind,
      modelId: 'admin_manual',
      role: 'admin',
      inputDelta: input.inputTokens,
      outputDelta: input.outputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costInr: 0,
      reason: input.reason,
      actorId: input.actor.actorId,
      requestId: null,
      createdAt: now
    });

    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.email,
      action: kind === 'grant' ? 'user.tokens_granted' : 'user.tokens_adjusted',
      before,
      after: {
        planId: ent.planId,
        inputRemaining: ent.inputRemaining,
        outputRemaining: ent.outputRemaining,
        deltaIn: input.inputTokens,
        deltaOut: input.outputTokens,
        reason: input.reason
      }
    });

    return await getUserEntitlementSummary(input.userId);
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!userRow) return null;

  await ensurePlansSeeded();
  const currentSummary = await getUserEntitlementSummary(input.userId);
  await db.transaction(async (tx) => {
    const [ent] = await tx.select().from(entitlements).where(eq(entitlements.id, currentSummary.id)).limit(1);
    if (!ent) return;

    const nextPlanId =
      ent.planId === 'free' && (input.inputTokens > 0 || input.outputTokens > 0) ? 'starter' : ent.planId;
    const nextInRem = Math.max(0, Number(ent.inputRemaining) + input.inputTokens);
    const nextOutRem = Math.max(0, Number(ent.outputRemaining) + input.outputTokens);
    const nextInGift = Math.max(0, Number(ent.inputGiftAllowance) + Math.max(0, input.inputTokens));
    const nextOutGift = Math.max(0, Number(ent.outputGiftAllowance) + Math.max(0, input.outputTokens));
    const nextStatus = nextPlanId === 'starter' && (nextInRem <= 0 || nextOutRem <= 0) ? 'exhausted' : 'active';

    await tx
      .update(entitlements)
      .set({
        planId: nextPlanId,
        inputGiftAllowance: nextInGift,
        outputGiftAllowance: nextOutGift,
        inputRemaining: nextInRem,
        outputRemaining: nextOutRem,
        status: nextStatus,
        purchasedAt: ent.purchasedAt ?? (nextPlanId === 'starter' ? now : null),
        updatedAt: now
      })
      .where(eq(entitlements.id, ent.id));

    await tx.insert(tokenLedger).values({
      id: newId('led'),
      userId: input.userId,
      entitlementId: ent.id,
      kind,
      modelId: 'admin_manual',
      role: 'admin',
      inputDelta: input.inputTokens,
      outputDelta: input.outputTokens,
      costInr: 0,
      reason: input.reason,
      actorId: input.actor.actorId
    });
  });

  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: userRow.id,
    targetLabel: userRow.email,
    action: kind === 'grant' ? 'user.tokens_granted' : 'user.tokens_adjusted',
    before: {
      planId: currentSummary.planId,
      inputRemaining: currentSummary.inputRemaining,
      outputRemaining: currentSummary.outputRemaining
    },
    after: {
      deltaIn: input.inputTokens,
      deltaOut: input.outputTokens,
      reason: input.reason
    }
  });

  return await getUserEntitlementSummary(input.userId);
}

export async function resetUserUsage(input: {
  userId: string;
  reason: string;
  actor: AdminActor;
}): Promise<EntitlementSummary | null> {
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const user = mem.users.get(input.userId);
    if (!user) return null;
    const summary = await getUserEntitlementSummary(input.userId);
    const ent = mem.entitlements.get(summary.id);
    if (!ent) return null;

    const before = { inputRemaining: ent.inputRemaining, outputRemaining: ent.outputRemaining, status: ent.status };
    const totalIn = ent.inputBaseAllowance + ent.inputGiftAllowance;
    const totalOut = ent.outputBaseAllowance + ent.outputGiftAllowance;
    const deltaIn = Math.max(0, totalIn - ent.inputRemaining);
    const deltaOut = Math.max(0, totalOut - ent.outputRemaining);

    ent.inputRemaining = totalIn;
    ent.outputRemaining = totalOut;
    ent.status = 'active';
    ent.updatedAt = now;

    mem.tokenLedger.push({
      id: newId('led'),
      userId: input.userId,
      entitlementId: ent.id,
      kind: 'reset',
      modelId: 'admin_manual',
      role: 'admin',
      inputDelta: deltaIn,
      outputDelta: deltaOut,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costInr: 0,
      reason: input.reason,
      actorId: input.actor.actorId,
      requestId: null,
      createdAt: now
    });

    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.email,
      action: 'user.usage_reset',
      before,
      after: { inputRemaining: totalIn, outputRemaining: totalOut, reason: input.reason }
    });

    return await getUserEntitlementSummary(input.userId);
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!userRow) return null;
  const summary = await getUserEntitlementSummary(input.userId);

  await db.transaction(async (tx) => {
    const [ent] = await tx.select().from(entitlements).where(eq(entitlements.id, summary.id)).limit(1);
    if (!ent) return;
    const totalIn = Number(ent.inputBaseAllowance) + Number(ent.inputGiftAllowance);
    const totalOut = Number(ent.outputBaseAllowance) + Number(ent.outputGiftAllowance);
    const deltaIn = Math.max(0, totalIn - Number(ent.inputRemaining));
    const deltaOut = Math.max(0, totalOut - Number(ent.outputRemaining));

    await tx
      .update(entitlements)
      .set({
        inputRemaining: totalIn,
        outputRemaining: totalOut,
        status: 'active',
        updatedAt: now
      })
      .where(eq(entitlements.id, ent.id));

    await tx.insert(tokenLedger).values({
      id: newId('led'),
      userId: input.userId,
      entitlementId: ent.id,
      kind: 'reset',
      modelId: 'admin_manual',
      role: 'admin',
      inputDelta: deltaIn,
      outputDelta: deltaOut,
      costInr: 0,
      reason: input.reason,
      actorId: input.actor.actorId
    });
  });

  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: userRow.id,
    targetLabel: userRow.email,
    action: 'user.usage_reset',
    before: { inputRemaining: summary.inputRemaining, outputRemaining: summary.outputRemaining },
    after: { inputRemaining: summary.inputTotalAllowance, outputRemaining: summary.outputTotalAllowance, reason: input.reason }
  });

  return await getUserEntitlementSummary(input.userId);
}

export async function setUserBlockStatus(input: {
  userId: string;
  blocked: boolean;
  reason?: string;
  actor: AdminActor;
}): Promise<PublicUser | null> {
  const nextStatus: UserStatus = input.blocked ? 'blocked' : 'active';
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const u = mem.users.get(input.userId);
    if (!u || u.status === 'deleted') return null;
    const before = { status: u.status };
    u.status = nextStatus;
    u.updatedAt = now;
    if (input.blocked) {
      for (const [sid, s] of mem.sessions.entries()) {
        if (s.userId === u.id) mem.sessions.delete(sid);
      }
    }
    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: u.id,
      targetLabel: u.email,
      action: input.blocked ? 'user.blocked' : 'user.unblocked',
      before,
      after: { status: nextStatus, reason: input.reason ?? '' }
    });
    return toPublicUser(u);
  }

  const [existing] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!existing || existing.status === 'deleted') return null;
  const [updated] = await db
    .update(users)
    .set({ status: nextStatus, updatedAt: now })
    .where(eq(users.id, input.userId))
    .returning();

  if (input.blocked) {
    await db.delete(sessions).where(eq(sessions.userId, input.userId));
  }
  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: existing.id,
    targetLabel: existing.email,
    action: input.blocked ? 'user.blocked' : 'user.unblocked',
    before: { status: existing.status },
    after: { status: nextStatus, reason: input.reason ?? '' }
  });
  return toPublicUser(updated);
}

export async function changeUserRole(input: {
  userId: string;
  role: UserRole;
  actor: AdminActor;
}): Promise<PublicUser | null> {
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const u = mem.users.get(input.userId);
    if (!u || u.status === 'deleted') return null;
    const before = { role: u.role };
    u.role = input.role;
    u.updatedAt = now;
    if (input.role === 'review') {
      await syncEmailReviewerGrant({ email: u.email, active: true, actor: input.actor });
    } else if (before.role === 'review') {
      await syncEmailReviewerGrant({ email: u.email, active: false, actor: input.actor });
    }
    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: u.id,
      targetLabel: u.email,
      action: 'user.role_changed',
      before,
      after: { role: input.role }
    });
    return toPublicUser(u);
  }

  const [existing] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!existing || existing.status === 'deleted') return null;
  const [updated] = await db
    .update(users)
    .set({ role: input.role, updatedAt: now })
    .where(eq(users.id, input.userId))
    .returning();

  if (input.role === 'review') {
    await syncEmailReviewerGrant({ email: existing.email, active: true, actor: input.actor });
  } else if (existing.role === 'review') {
    await syncEmailReviewerGrant({ email: existing.email, active: false, actor: input.actor });
  }

  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: existing.id,
    targetLabel: existing.email,
    action: 'user.role_changed',
    before: { role: existing.role },
    after: { role: input.role }
  });
  return toPublicUser(updated);
}

export async function softDeleteUser(input: {
  userId: string;
  reason?: string;
  actor: AdminActor;
}): Promise<boolean> {
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const u = mem.users.get(input.userId);
    if (!u || u.status === 'deleted') return false;
    const before = { status: u.status, email: u.email };
    u.status = 'deleted';
    u.deletedAt = now;
    u.updatedAt = now;
    for (const [sid, s] of mem.sessions.entries()) {
      if (s.userId === u.id) mem.sessions.delete(sid);
    }
    for (const k of mem.apiKeys.values()) {
      if (k.userId === u.id && !k.revokedAt) k.revokedAt = now;
    }
    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: u.id,
      targetLabel: u.email,
      action: 'user.soft_deleted',
      before,
      after: { status: 'deleted', deletedAt: now.toISOString(), reason: input.reason ?? '' }
    });
    return true;
  }

  const [existing] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!existing || existing.status === 'deleted') return false;

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ status: 'deleted', deletedAt: now, updatedAt: now })
      .where(eq(users.id, input.userId));
    await tx.delete(sessions).where(eq(sessions.userId, input.userId));
    await tx
      .update(apiKeys)
      .set({ revokedAt: now })
      .where(and(eq(apiKeys.userId, input.userId), isNull(apiKeys.revokedAt)));
  });

  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: existing.id,
    targetLabel: existing.email,
    action: 'user.soft_deleted',
    before: { status: existing.status, email: existing.email },
    after: { status: 'deleted', deletedAt: now.toISOString(), reason: input.reason ?? '' }
  });
  return true;
}

export async function createImpersonationSession(input: {
  userId: string;
  actor: AdminActor;
}): Promise<{ user: PublicUser; rawToken: string; expiresAt: string } | null> {
  if (!isSqlConfigured()) {
    const u = getInMemoryRepositoryStore().users.get(input.userId);
    if (!u || u.status !== 'active') return null;
    const session = await createSession({
      userId: u.id,
      kind: 'web',
      userAgent: `admin-impersonation:${input.actor.actorEmail}`,
      ipAddress: input.actor.ipAddress
    });
    await writeAuditLog(input.actor, {
      targetType: 'user',
      targetId: u.id,
      targetLabel: u.email,
      action: 'user.impersonated',
      after: { targetUserId: u.id, targetEmail: u.email, expiresAt: session.expiresAt.toISOString() }
    });
    return { user: toPublicUser(u), rawToken: session.rawToken, expiresAt: session.expiresAt.toISOString() };
  }

  const [u] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!u || u.status !== 'active') return null;
  const session = await createSession({
    userId: u.id,
    kind: 'web',
    userAgent: `admin-impersonation:${input.actor.actorEmail}`,
    ipAddress: input.actor.ipAddress
  });
  await writeAuditLog(input.actor, {
    targetType: 'user',
    targetId: u.id,
    targetLabel: u.email,
    action: 'user.impersonated',
    after: { targetUserId: u.id, targetEmail: u.email, expiresAt: session.expiresAt.toISOString() }
  });
  return { user: toPublicUser(u), rawToken: session.rawToken, expiresAt: session.expiresAt.toISOString() };
}

export async function listTokenLedger(params: {
  userId?: string;
  kind?: string;
  nearLimitOnly?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(200, Math.max(10, params.pageSize ?? 40));

  let rows: Array<{
    id: string;
    userId: string;
    userEmail: string;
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
  }> = [];

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    rows = mem.tokenLedger
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((l) => ({
        id: l.id,
        userId: l.userId,
        userEmail: mem.users.get(l.userId)?.email ?? l.userId,
        entitlementId: l.entitlementId,
        kind: l.kind,
        modelId: l.modelId,
        role: l.role,
        inputDelta: l.inputDelta,
        outputDelta: l.outputDelta,
        cacheReadTokens: l.cacheReadTokens,
        cacheWriteTokens: l.cacheWriteTokens,
        reasoningTokens: l.reasoningTokens,
        costInr: l.costInr,
        reason: l.reason,
        actorId: l.actorId,
        createdAt: l.createdAt.toISOString()
      }));
  } else {
    const [ledRows, uRows] = await Promise.all([
      db.select().from(tokenLedger).orderBy(desc(tokenLedger.createdAt)).limit(500),
      db.select({ id: users.id, email: users.email }).from(users)
    ]);
    const emailMap = new Map(uRows.map((u) => [u.id, u.email]));
    rows = ledRows.map((l) => ({
      id: l.id,
      userId: l.userId,
      userEmail: emailMap.get(l.userId) ?? l.userId,
      entitlementId: l.entitlementId,
      kind: l.kind,
      modelId: l.modelId,
      role: l.role,
      inputDelta: Number(l.inputDelta),
      outputDelta: Number(l.outputDelta),
      cacheReadTokens: Number(l.cacheReadTokens),
      cacheWriteTokens: Number(l.cacheWriteTokens),
      reasoningTokens: Number(l.reasoningTokens),
      costInr: Number(l.costInr),
      reason: l.reason,
      actorId: l.actorId,
      createdAt: l.createdAt.toISOString()
    }));
  }

  if (params.userId) rows = rows.filter((r) => r.userId === params.userId);
  if (params.kind && params.kind !== 'all') rows = rows.filter((r) => r.kind === params.kind);
  if (params.search?.trim()) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.userEmail.toLowerCase().includes(q) ||
        r.modelId.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
    );
  }

  const flaggedUsers = await listAdminUsers({ page: 1, pageSize: 100 });
  const nearOrLimitUsers = flaggedUsers.items.filter((u) => u.nearLimit || u.limitReached);
  if (params.nearLimitOnly) {
    const flaggedSet = new Set(nearOrLimitUsers.map((u) => u.id));
    rows = rows.filter((r) => flaggedSet.has(r.userId));
  }

  const total = rows.length;
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    flaggedUsers: nearOrLimitUsers,
    total,
    page,
    pageSize
  };
}

export async function exportLedgerCsv(params: { kind?: string; userId?: string }): Promise<string> {
  const data = await listTokenLedger({ kind: params.kind, userId: params.userId, page: 1, pageSize: 200 });
  return buildCsv(
    ['ID', 'Timestamp', 'User Email', 'Kind', 'Model', 'Input Delta', 'Output Delta', 'Cache Read', 'Cost INR', 'Reason'],
    data.items.map((r) => [
      r.id,
      r.createdAt,
      r.userEmail,
      r.kind,
      r.modelId,
      r.inputDelta,
      r.outputDelta,
      r.cacheReadTokens,
      r.costInr,
      r.reason
    ])
  );
}

export async function listPayments(params: { status?: string; search?: string }) {
  let rows: Array<{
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
  }> = [];

  const parseLogs = (raw: string): Array<Record<string, unknown>> => {
    try {
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    rows = [...mem.orders.values()]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((o) => ({
        id: o.id,
        userId: o.userId,
        userEmail: mem.users.get(o.userId)?.email ?? o.userId,
        provider: o.provider,
        externalOrderId: o.externalOrderId,
        externalPaymentId: o.externalPaymentId,
        planId: o.planId,
        amountInr: o.amountInr,
        currency: o.currency,
        status: o.status,
        signatureVerified: o.signatureVerified,
        webhookLogs: parseLogs(o.webhookLogJson),
        replayCount: o.replayCount,
        lastWebhookAt: o.lastWebhookAt ? o.lastWebhookAt.toISOString() : null,
        refundedAt: o.refundedAt ? o.refundedAt.toISOString() : null,
        refundReason: o.refundReason,
        createdAt: o.createdAt.toISOString()
      }));
  } else {
    const [orderRows, uRows] = await Promise.all([
      db.select().from(paymentOrders).orderBy(desc(paymentOrders.createdAt)),
      db.select({ id: users.id, email: users.email }).from(users)
    ]);
    const emailMap = new Map(uRows.map((u) => [u.id, u.email]));
    rows = orderRows.map((o) => ({
      id: o.id,
      userId: o.userId,
      userEmail: emailMap.get(o.userId) ?? o.userId,
      provider: o.provider,
      externalOrderId: o.externalOrderId,
      externalPaymentId: o.externalPaymentId,
      planId: o.planId,
      amountInr: o.amountInr,
      currency: o.currency,
      status: o.status,
      signatureVerified: o.signatureVerified,
      webhookLogs: parseLogs(o.webhookLogJson),
      replayCount: o.replayCount,
      lastWebhookAt: o.lastWebhookAt ? o.lastWebhookAt.toISOString() : null,
      refundedAt: o.refundedAt ? o.refundedAt.toISOString() : null,
      refundReason: o.refundReason,
      createdAt: o.createdAt.toISOString()
    }));
  }

  const paidRevenueInr = rows.filter((r) => r.status === 'paid').reduce((s, r) => s + r.amountInr, 0);
  const refundedInr = rows.filter((r) => r.status === 'refunded').reduce((s, r) => s + r.amountInr, 0);

  if (params.status && params.status !== 'all') {
    rows = rows.filter((r) => r.status === params.status);
  }
  if (params.search?.trim()) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.externalOrderId.toLowerCase().includes(q) ||
        (r.externalPaymentId ?? '').toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q)
    );
  }

  return {
    items: rows,
    totals: {
      totalOrders: rows.length,
      paidRevenueInr,
      refundedInr,
      netRevenueInr: Math.max(0, paidRevenueInr)
    }
  };
}

export async function refundPayment(input: {
  orderId: string;
  reason: string;
  revokeEntitlement?: boolean;
  actor: AdminActor;
}) {
  const now = new Date();
  if (!isSqlConfigured()) {
    const mem = getInMemoryRepositoryStore();
    const order =
      mem.orders.get(input.orderId) ??
      [...mem.orders.values()].find((o) => o.externalOrderId === input.orderId);
    if (!order || order.status !== 'paid') return null;

    const before = { status: order.status, amountInr: order.amountInr };
    order.status = 'refunded';
    order.refundedAt = now;
    order.refundReason = input.reason;
    order.updatedAt = now;

    if (input.revokeEntitlement !== false) {
      for (const e of mem.entitlements.values()) {
        if (e.userId === order.userId && e.razorpayOrderId === order.externalOrderId) {
          e.status = 'revoked';
          e.inputRemaining = 0;
          e.outputRemaining = 0;
          e.updatedAt = now;
          mem.tokenLedger.push({
            id: newId('led'),
            userId: order.userId,
            entitlementId: e.id,
            kind: 'refund',
            modelId: 'admin_refund',
            role: 'admin',
            inputDelta: -e.inputBaseAllowance - e.inputGiftAllowance,
            outputDelta: -e.outputBaseAllowance - e.outputGiftAllowance,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reasoningTokens: 0,
            costInr: 0,
            reason: `Refund: ${input.reason}`,
            actorId: input.actor.actorId,
            requestId: null,
            createdAt: now
          });
        }
      }
    }

    await writeAuditLog(input.actor, {
      targetType: 'payment',
      targetId: order.externalOrderId,
      targetLabel: mem.users.get(order.userId)?.email ?? order.userId,
      action: 'payment.refunded',
      before,
      after: { status: 'refunded', reason: input.reason, revokeEntitlement: input.revokeEntitlement !== false }
    });
    return order;
  }

  const [order] = await db
    .select()
    .from(paymentOrders)
    .where(sql`${paymentOrders.id} = ${input.orderId} OR ${paymentOrders.externalOrderId} = ${input.orderId}`)
    .limit(1);
  if (!order || order.status !== 'paid') return null;

  await db.transaction(async (tx) => {
    await tx
      .update(paymentOrders)
      .set({ status: 'refunded', refundedAt: now, refundReason: input.reason, updatedAt: now })
      .where(eq(paymentOrders.id, order.id));

    if (input.revokeEntitlement !== false) {
      const ents = await tx
        .select()
        .from(entitlements)
        .where(and(eq(entitlements.userId, order.userId), eq(entitlements.razorpayOrderId, order.externalOrderId)));
      for (const e of ents) {
        await tx
          .update(entitlements)
          .set({ status: 'revoked', inputRemaining: 0, outputRemaining: 0, updatedAt: now })
          .where(eq(entitlements.id, e.id));

        await tx.insert(tokenLedger).values({
          id: newId('led'),
          userId: order.userId,
          entitlementId: e.id,
          kind: 'refund',
          modelId: 'admin_refund',
          role: 'admin',
          inputDelta: -Number(e.inputRemaining),
          outputDelta: -Number(e.outputRemaining),
          costInr: 0,
          reason: `Refund: ${input.reason}`,
          actorId: input.actor.actorId
        });
      }
    }
  });

  const [uRow] = await db.select({ email: users.email }).from(users).where(eq(users.id, order.userId)).limit(1);
  await writeAuditLog(input.actor, {
    targetType: 'payment',
    targetId: order.externalOrderId,
    targetLabel: uRow?.email ?? order.userId,
    action: 'payment.refunded',
    before: { status: order.status, amountInr: order.amountInr },
    after: { status: 'refunded', reason: input.reason, revokeEntitlement: input.revokeEntitlement !== false }
  });

  return { ...order, status: 'refunded', refundedAt: now, refundReason: input.reason };
}

export async function listAuditLogs(params: {
  actor?: string;
  action?: string;
  targetType?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(200, Math.max(10, params.pageSize ?? 40));

  let rows: Array<{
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
  }> = [];

  if (!isSqlConfigured()) {
    rows = getInMemoryRepositoryStore()
      .auditLogs.slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString()
      }));
  } else {
    const dbRows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(500);
    rows = dbRows.map((a) => ({
      id: a.id,
      actorId: a.actorId,
      actorEmail: a.actorEmail,
      actorRole: a.actorRole,
      targetType: a.targetType,
      targetId: a.targetId,
      targetLabel: a.targetLabel,
      action: a.action,
      beforeJson: a.beforeJson,
      afterJson: a.afterJson,
      ipAddress: a.ipAddress,
      userAgent: a.userAgent,
      createdAt: a.createdAt.toISOString()
    }));
  }

  if (params.actor?.trim()) {
    const q = params.actor.trim().toLowerCase();
    rows = rows.filter((r) => r.actorEmail.toLowerCase().includes(q) || r.actorId.toLowerCase().includes(q));
  }
  if (params.action?.trim()) {
    const q = params.action.trim().toLowerCase();
    rows = rows.filter((r) => r.action.toLowerCase().includes(q));
  }
  if (params.targetType && params.targetType !== 'all') {
    rows = rows.filter((r) => r.targetType === params.targetType);
  }
  if (params.dateFrom) {
    const fromTs = new Date(params.dateFrom).getTime();
    if (!Number.isNaN(fromTs)) rows = rows.filter((r) => new Date(r.createdAt).getTime() >= fromTs);
  }
  if (params.dateTo) {
    const toTs = new Date(params.dateTo).getTime() + 86_400_000;
    if (!Number.isNaN(toTs)) rows = rows.filter((r) => new Date(r.createdAt).getTime() <= toTs);
  }

  const total = rows.length;
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize
  };
}

export async function exportAuditCsv(params: {
  actor?: string;
  action?: string;
  targetType?: string;
}): Promise<string> {
  const data = await listAuditLogs({ ...params, page: 1, pageSize: 200 });
  return buildCsv(
    ['ID', 'Timestamp', 'Actor Email', 'Actor Role', 'Target Type', 'Target ID', 'Action', 'IP', 'Before', 'After'],
    data.items.map((a) => [
      a.id,
      a.createdAt,
      a.actorEmail,
      a.actorRole,
      a.targetType,
      a.targetLabel || a.targetId,
      a.action,
      a.ipAddress,
      a.beforeJson ?? '',
      a.afterJson ?? ''
    ])
  );
}
