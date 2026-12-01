import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.js';
import {
  accounts,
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
  users,
  verificationTokens
} from './schema.js';
import { STARTER_MODELS, STARTER_PLAN } from '../lib/starterPlan.js';
import { calculateUsageCostInr } from '../lib/adminMetrics.js';
import { generateToken, hashToken, newId, sessionExpiryDate } from '../../api/_security.js';

export type PlanId = 'free' | 'starter' | (string & {});
export type UserRole = 'user' | 'admin' | 'review';
export type UserStatus = 'active' | 'blocked' | 'deleted';

export interface PublicUser {
  id: string;
  uid: string | null;
  email: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  status: UserStatus;
  totpEnabled: boolean;
  emailVerified: boolean;
  lastActiveAt: string | null;
  createdAt: string;
}

export function resolveDefaultRoleForEmail(email: string): UserRole {
  const ownerEmail = (process.env.ADMIN_EMAIL?.trim() || 'iamsouravmaurya@gmail.com').toLowerCase();
  if (email.trim().toLowerCase() === ownerEmail) {
    return 'admin';
  }
  return 'user';
}

export interface EntitlementSummary {
  id: string;
  planId: PlanId;
  planName: string;
  status: 'active' | 'exhausted' | 'revoked';
  priceInr: number;
  oneTime: boolean;
  autoRenew: boolean;
  byokAllowed: boolean;
  agentsAllowed: boolean;
  teamAllowed: boolean;
  inputBaseAllowance: number;
  inputGiftAllowance: number;
  inputTotalAllowance: number;
  inputRemaining: number;
  inputUsed: number;
  outputBaseAllowance: number;
  outputGiftAllowance: number;
  outputTotalAllowance: number;
  outputRemaining: number;
  outputUsed: number;
  cacheReadTotal: number;
  cacheWriteTotal: number;
  reasoningTotal: number;
  limitReached: boolean;
  purchasedAt: string | null;
  perModel: Array<{ modelId: string; input: number; output: number }>;
}

export interface UsageRecordInput {
  userId: string;
  modelId: string;
  role: 'input' | 'output';
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  promptCategory: 'default' | 'heavy';
  requestId?: string;
}

export type UsageRecordResult =
  | {
      ok: true;
      deduplicated: boolean;
      exhausted: boolean;
      entitlement: EntitlementSummary;
    }
  | {
      ok: false;
      code: 'FREE_BYOK_ONLY' | 'STARTER_LIMIT_REACHED' | 'NO_ENTITLEMENT' | 'USER_BLOCKED' | 'MAINTENANCE_MODE' | 'MODEL_DISABLED';
      error: string;
      entitlement: EntitlementSummary | null;
    };

export interface PublicApiKey {
  id: string;
  name: string;
  provider: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// In-memory store used strictly when SQL_HOST is unset (CI/local unit tests).
// When SQL_HOST is configured (Cloud SQL / Docker Postgres), Drizzle + pg.Pool
// handles all state atomically inside PostgreSQL transactions.
// ---------------------------------------------------------------------------
export interface MemUser {
  id: string;
  uid: string | null;
  email: string;
  name: string;
  avatarUrl: string;
  passwordHash: string | null;
  role: UserRole;
  status: UserStatus;
  totpSecret: string | null;
  totpEnabled: boolean;
  emailVerifiedAt: Date | null;
  lastActiveAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemAccount {
  id: string;
  userId: string;
  provider: string;
  providerAccountId: string;
  createdAt: Date;
}

interface MemSession {
  id: string;
  userId: string;
  tokenHash: string;
  kind: string;
  userAgent: string;
  ipAddress: string;
  expiresAt: Date;
  lastActiveAt: Date;
  createdAt: Date;
}

interface MemVerificationToken {
  id: string;
  userId: string;
  email: string;
  type: 'email_verify' | 'password_reset';
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

interface MemEntitlement {
  id: string;
  userId: string;
  planId: PlanId;
  status: 'active' | 'exhausted' | 'revoked';
  oneTime: boolean;
  autoRenew: boolean;
  byokAllowed: boolean;
  inputBaseAllowance: number;
  inputGiftAllowance: number;
  inputRemaining: number;
  outputBaseAllowance: number;
  outputGiftAllowance: number;
  outputRemaining: number;
  cacheReadTotal: number;
  cacheWriteTotal: number;
  reasoningTotal: number;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  stripeSessionId: string | null;
  purchasedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemOrder {
  id: string;
  userId: string;
  provider: string;
  externalOrderId: string;
  externalPaymentId: string | null;
  planId: PlanId;
  amountInr: number;
  currency: string;
  status: 'created' | 'paid' | 'failed' | 'refunded';
  signatureVerified: boolean;
  webhookLogJson: string;
  replayCount: number;
  lastWebhookAt: Date | null;
  refundedAt: Date | null;
  refundReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemUsage {
  id: string;
  userId: string;
  entitlementId: string;
  modelId: string;
  role: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  promptCategory: string;
  requestId: string | null;
  createdAt: Date;
}

export interface MemApiKey {
  id: string;
  userId: string;
  name: string;
  provider: string;
  keyPrefix: string;
  keyHash: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface MemTokenLedger {
  id: string;
  userId: string;
  entitlementId: string;
  kind: 'usage' | 'grant' | 'reset' | 'adjustment' | 'refund';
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
  requestId: string | null;
  createdAt: Date;
}

export interface MemAuditLog {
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
  createdAt: Date;
}

export interface MemModelConfig {
  id: string;
  name: string;
  role: 'input' | 'output';
  contextWindow: number;
  ratePerM: number;
  cachedRatePerM: number | null;
  tag: string;
  enabled: boolean;
  heavySharePct: number;
  updatedAt: Date;
}

export interface MemPlanConfig {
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
  createdAt: Date;
  updatedAt: Date;
}

export interface MemFeatureFlag {
  key: string;
  valueJson: string;
  description: string;
  updatedBy: string;
  updatedAt: Date;
}

const mem = {
  users: new Map<string, MemUser>(),
  accounts: new Map<string, MemAccount>(),
  sessions: new Map<string, MemSession>(),
  tokens: new Map<string, MemVerificationToken>(),
  entitlements: new Map<string, MemEntitlement>(),
  orders: new Map<string, MemOrder>(),
  usages: [] as MemUsage[],
  apiKeys: new Map<string, MemApiKey>(),
  tokenLedger: [] as MemTokenLedger[],
  auditLogs: [] as MemAuditLog[],
  modelConfigs: new Map<string, MemModelConfig>(),
  plans: new Map<string, MemPlanConfig>(),
  featureFlags: new Map<string, MemFeatureFlag>()
};

export function getInMemoryRepositoryStore() {
  return mem;
}

export function resetInMemoryRepositoryForTest(): void {
  mem.users.clear();
  mem.accounts.clear();
  mem.sessions.clear();
  mem.tokens.clear();
  mem.entitlements.clear();
  mem.orders.clear();
  mem.usages.length = 0;
  mem.apiKeys.clear();
  mem.tokenLedger.length = 0;
  mem.auditLogs.length = 0;
  mem.modelConfigs.clear();
  mem.plans.clear();
  mem.featureFlags.clear();
}

export function toPublicUser(row: {
  id: string;
  uid: string | null;
  email: string;
  name: string;
  avatarUrl: string;
  role?: string | null;
  status?: string | null;
  totpEnabled?: boolean | null;
  emailVerifiedAt: Date | null;
  lastActiveAt?: Date | null;
  createdAt: Date;
}): PublicUser {
  const role: UserRole =
    row.role === 'admin' || row.role === 'review' ? row.role : 'user';
  const status: UserStatus =
    row.status === 'blocked' || row.status === 'deleted' ? row.status : 'active';
  return {
    id: row.id,
    uid: row.uid ?? null,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    role,
    status,
    totpEnabled: Boolean(row.totpEnabled),
    emailVerified: Boolean(row.emailVerifiedAt),
    lastActiveAt: row.lastActiveAt ? row.lastActiveAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

function formatEntitlement(
  ent: {
    id: string;
    planId: string;
    status: string;
    oneTime: boolean;
    autoRenew: boolean;
    byokAllowed: boolean;
    inputBaseAllowance: number;
    inputGiftAllowance: number;
    inputRemaining: number;
    outputBaseAllowance: number;
    outputGiftAllowance: number;
    outputRemaining: number;
    cacheReadTotal: number;
    cacheWriteTotal: number;
    reasoningTotal: number;
    purchasedAt: Date | null;
  },
  perModel: Array<{ modelId: string; input: number; output: number }>
): EntitlementSummary {
  const planId: PlanId = ent.planId === 'starter' ? 'starter' : 'free';
  const inputTotal = Number(ent.inputBaseAllowance) + Number(ent.inputGiftAllowance);
  const outputTotal = Number(ent.outputBaseAllowance) + Number(ent.outputGiftAllowance);
  const inputRem = Math.max(0, Number(ent.inputRemaining));
  const outputRem = Math.max(0, Number(ent.outputRemaining));
  const limitReached = planId === 'starter' && (inputRem <= 0 || outputRem <= 0 || ent.status === 'exhausted');

  return {
    id: ent.id,
    planId,
    planName: planId === 'starter' ? 'Starter' : 'Free · BYOK',
    status: (limitReached ? 'exhausted' : ent.status) as 'active' | 'exhausted' | 'revoked',
    priceInr: planId === 'starter' ? STARTER_PLAN.priceInr : 0,
    oneTime: ent.oneTime,
    autoRenew: ent.autoRenew,
    byokAllowed: ent.byokAllowed,
    agentsAllowed: false,
    teamAllowed: false,
    inputBaseAllowance: Number(ent.inputBaseAllowance),
    inputGiftAllowance: Number(ent.inputGiftAllowance),
    inputTotalAllowance: inputTotal,
    inputRemaining: inputRem,
    inputUsed: Math.max(0, inputTotal - inputRem),
    outputBaseAllowance: Number(ent.outputBaseAllowance),
    outputGiftAllowance: Number(ent.outputGiftAllowance),
    outputTotalAllowance: outputTotal,
    outputRemaining: outputRem,
    outputUsed: Math.max(0, outputTotal - outputRem),
    cacheReadTotal: Number(ent.cacheReadTotal),
    cacheWriteTotal: Number(ent.cacheWriteTotal),
    reasoningTotal: Number(ent.reasoningTotal),
    limitReached,
    purchasedAt: ent.purchasedAt ? ent.purchasedAt.toISOString() : null,
    perModel
  };
}

let seededPlansOnce = false;

export async function ensurePlansSeeded(): Promise<void> {
  if (!isSqlConfigured() || seededPlansOnce) return;
  try {
    await db
      .insert(plans)
      .values([
        {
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
          active: true
        },
        {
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
          active: true
        }
      ])
      .onConflictDoNothing();
    seededPlansOnce = true;
  } catch (error) {
    console.error('Database seed failed:', error);
    throw new Error('Failed to initialize plan catalog.', { cause: error });
  }
}

export async function getUserByEmail(email: string): Promise<(PublicUser & { passwordHash: string | null }) | null> {
  const normalized = email.trim().toLowerCase();
  if (!isSqlConfigured()) {
    for (const u of mem.users.values()) {
      if (u.email === normalized) return { ...toPublicUser(u), passwordHash: u.passwordHash };
    }
    return null;
  }
  try {
    const rows = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
    const row = rows[0];
    return row ? { ...toPublicUser(row), passwordHash: row.passwordHash } : null;
  } catch (error) {
    console.error('Database query failed (getUserByEmail):', error);
    throw new Error('Unable to look up account.', { cause: error });
  }
}

export async function getUserById(userId: string): Promise<PublicUser | null> {
  if (!isSqlConfigured()) {
    const u = mem.users.get(userId);
    return u ? toPublicUser(u) : null;
  }
  try {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return rows[0] ? toPublicUser(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (getUserById):', error);
    throw new Error('Unable to fetch account.', { cause: error });
  }
}

export async function createEmailUser(input: {
  email: string;
  name: string;
  passwordHash: string;
  role?: UserRole;
}): Promise<PublicUser> {
  const normalized = input.email.trim().toLowerCase();
  const resolvedRole = input.role ?? resolveDefaultRoleForEmail(normalized);
  const userId = newId('usr');
  const entId = newId('ent');

  if (!isSqlConfigured()) {
    for (const existing of mem.users.values()) {
      if (existing.email === normalized && existing.status !== 'deleted') {
        throw new Error('An account with this email already exists.');
      }
    }
    const now = new Date();
    const user: MemUser = {
      id: userId,
      uid: null,
      email: normalized,
      name: input.name.trim() || normalized.split('@')[0],
      avatarUrl: '',
      passwordHash: input.passwordHash,
      role: resolvedRole,
      status: 'active',
      totpSecret: null,
      totpEnabled: false,
      emailVerifiedAt: null,
      lastActiveAt: now,
      deletedAt: null,
      createdAt: now,
      updatedAt: now
    };
    mem.users.set(userId, user);
    mem.accounts.set(newId('acc'), {
      id: newId('acc'),
      userId,
      provider: 'email',
      providerAccountId: normalized,
      createdAt: now
    });
    mem.entitlements.set(entId, {
      id: entId,
      userId,
      planId: 'free',
      status: 'active',
      oneTime: true,
      autoRenew: false,
      byokAllowed: true,
      inputBaseAllowance: 0,
      inputGiftAllowance: 0,
      inputRemaining: 0,
      outputBaseAllowance: 0,
      outputGiftAllowance: 0,
      outputRemaining: 0,
      cacheReadTotal: 0,
      cacheWriteTotal: 0,
      reasoningTotal: 0,
      razorpayOrderId: null,
      razorpayPaymentId: null,
      stripeSessionId: null,
      purchasedAt: null,
      createdAt: now,
      updatedAt: now
    });
    return toPublicUser(user);
  }

  await ensurePlansSeeded();
  try {
    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          id: userId,
          email: normalized,
          name: input.name.trim() || normalized.split('@')[0],
          passwordHash: input.passwordHash,
          role: resolvedRole,
          status: 'active',
          lastActiveAt: new Date()
        })
        .returning();

      await tx.insert(accounts).values({
        id: newId('acc'),
        userId,
        provider: 'email',
        providerAccountId: normalized
      });

      await tx.insert(entitlements).values({
        id: entId,
        userId,
        planId: 'free',
        status: 'active',
        oneTime: true,
        autoRenew: false,
        byokAllowed: true,
        inputBaseAllowance: 0,
        inputGiftAllowance: 0,
        inputRemaining: 0,
        outputBaseAllowance: 0,
        outputGiftAllowance: 0,
        outputRemaining: 0
      });

      return inserted;
    });
    return toPublicUser(created);
  } catch (error) {
    console.error('Database write failed (createEmailUser):', error);
    throw new Error('Could not create user account.', { cause: error });
  }
}

export async function upsertOAuthUser(input: {
  provider: 'google' | 'github';
  providerAccountId: string;
  email: string;
  name?: string;
  avatarUrl?: string;
  uid?: string | null;
  roleHint?: UserRole;
}): Promise<PublicUser> {
  const normalized = input.email.trim().toLowerCase();
  const defaultRole = input.roleHint ?? resolveDefaultRoleForEmail(normalized);

  if (!isSqlConfigured()) {
    const now = new Date();
    let target: MemUser | null = null;
    for (const acc of mem.accounts.values()) {
      if (acc.provider === input.provider && acc.providerAccountId === input.providerAccountId) {
        target = mem.users.get(acc.userId) ?? null;
        break;
      }
    }
    if (!target) {
      for (const u of mem.users.values()) {
        if (u.email === normalized || (input.uid && u.uid === input.uid)) {
          target = u;
          break;
        }
      }
    }
    if (!target) {
      const id = newId('usr');
      target = {
        id,
        uid: input.uid ?? null,
        email: normalized,
        name: input.name?.trim() || normalized.split('@')[0],
        avatarUrl: input.avatarUrl ?? '',
        passwordHash: null,
        role: defaultRole,
        status: 'active',
        totpSecret: null,
        totpEnabled: false,
        emailVerifiedAt: now,
        lastActiveAt: now,
        deletedAt: null,
        createdAt: now,
        updatedAt: now
      };
      mem.users.set(id, target);
      const entId = newId('ent');
      mem.entitlements.set(entId, {
        id: entId,
        userId: id,
        planId: 'free',
        status: 'active',
        oneTime: true,
        autoRenew: false,
        byokAllowed: true,
        inputBaseAllowance: 0,
        inputGiftAllowance: 0,
        inputRemaining: 0,
        outputBaseAllowance: 0,
        outputGiftAllowance: 0,
        outputRemaining: 0,
        cacheReadTotal: 0,
        cacheWriteTotal: 0,
        reasoningTotal: 0,
        razorpayOrderId: null,
        razorpayPaymentId: null,
        stripeSessionId: null,
        purchasedAt: null,
        createdAt: now,
        updatedAt: now
      });
    } else {
      if (input.name && !target.name) target.name = input.name;
      if (input.avatarUrl && !target.avatarUrl) target.avatarUrl = input.avatarUrl;
      if (input.uid && !target.uid) target.uid = input.uid;
      if (!target.emailVerifiedAt) target.emailVerifiedAt = now;
      if (input.roleHint && target.role === 'user') target.role = input.roleHint;
      if (resolveDefaultRoleForEmail(normalized) === 'admin' && target.role === 'user') {
        target.role = 'admin';
      }
      target.lastActiveAt = now;
      target.updatedAt = now;
    }

    let hasAcc = false;
    for (const acc of mem.accounts.values()) {
      if (acc.provider === input.provider && acc.providerAccountId === input.providerAccountId) {
        hasAcc = true;
        break;
      }
    }
    if (!hasAcc) {
      const accId = newId('acc');
      mem.accounts.set(accId, {
        id: accId,
        userId: target.id,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        createdAt: now
      });
    }
    return toPublicUser(target);
  }

  await ensurePlansSeeded();
  try {
    const userRow = await db.transaction(async (tx) => {
      const existingByEmail = await tx
        .select()
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);

      let user = existingByEmail[0];
      if (!user) {
        const userId = newId('usr');
        const [inserted] = await tx
          .insert(users)
          .values({
            id: userId,
            uid: input.uid ?? null,
            email: normalized,
            name: input.name?.trim() || normalized.split('@')[0],
            avatarUrl: input.avatarUrl ?? '',
            role: defaultRole,
            status: 'active',
            emailVerifiedAt: new Date(),
            lastActiveAt: new Date()
          })
          .onConflictDoUpdate({
            target: users.email,
            set: {
              updatedAt: new Date(),
              lastActiveAt: new Date(),
              ...(input.uid ? { uid: input.uid } : {})
            }
          })
          .returning();
        user = inserted;
      } else {
        const promotedRole =
          input.roleHint && user.role === 'user'
            ? input.roleHint
            : resolveDefaultRoleForEmail(normalized) === 'admin' && user.role === 'user'
              ? 'admin'
              : user.role;
        const [updated] = await tx
          .update(users)
          .set({
            uid: user.uid ?? input.uid ?? null,
            name: user.name || input.name?.trim() || user.name,
            avatarUrl: user.avatarUrl || input.avatarUrl || user.avatarUrl,
            role: promotedRole,
            emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
            lastActiveAt: new Date(),
            updatedAt: new Date()
          })
          .where(eq(users.id, user.id))
          .returning();
        user = updated;
      }

      await tx
        .insert(accounts)
        .values({
          id: newId('acc'),
          userId: user.id,
          provider: input.provider,
          providerAccountId: input.providerAccountId
        })
        .onConflictDoNothing();

      const existingEnt = await tx
        .select({ id: entitlements.id })
        .from(entitlements)
        .where(eq(entitlements.userId, user.id))
        .limit(1);

      if (existingEnt.length === 0) {
        await tx.insert(entitlements).values({
          id: newId('ent'),
          userId: user.id,
          planId: 'free',
          status: 'active',
          oneTime: true,
          autoRenew: false,
          byokAllowed: true,
          inputBaseAllowance: 0,
          inputGiftAllowance: 0,
          inputRemaining: 0,
          outputBaseAllowance: 0,
          outputGiftAllowance: 0,
          outputRemaining: 0
        });
      }

      return user;
    });
    return toPublicUser(userRow);
  } catch (error) {
    console.error('Database write failed (upsertOAuthUser):', error);
    throw new Error('Failed to sign in with provider.', { cause: error });
  }
}

export async function createSession(input: {
  userId: string;
  kind?: 'web' | 'desktop';
  userAgent?: string;
  ipAddress?: string;
}): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = sessionExpiryDate();

  if (!isSqlConfigured()) {
    const id = newId('ses');
    const now = new Date();
    mem.sessions.set(id, {
      id,
      userId: input.userId,
      tokenHash,
      kind: input.kind ?? 'web',
      userAgent: input.userAgent ?? '',
      ipAddress: input.ipAddress ?? '',
      expiresAt,
      lastActiveAt: now,
      createdAt: now
    });
    return { rawToken, expiresAt };
  }

  try {
    await db.insert(sessions).values({
      id: newId('ses'),
      userId: input.userId,
      tokenHash,
      kind: input.kind ?? 'web',
      userAgent: (input.userAgent ?? '').slice(0, 240),
      ipAddress: (input.ipAddress ?? '').slice(0, 64),
      expiresAt
    });
    return { rawToken, expiresAt };
  } catch (error) {
    console.error('Database write failed (createSession):', error);
    throw new Error('Failed to create session.', { cause: error });
  }
}

export async function getSessionUser(rawToken: string): Promise<PublicUser | null> {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);

  if (!isSqlConfigured()) {
    const now = Date.now();
    for (const s of mem.sessions.values()) {
      if (s.tokenHash === tokenHash && s.expiresAt.getTime() > now) {
        s.lastActiveAt = new Date();
        const u = mem.users.get(s.userId);
        if (!u || u.status !== 'active') return null;
        u.lastActiveAt = new Date();
        return toPublicUser(u);
      }
    }
    return null;
  }

  try {
    const rows = await db
      .select({ user: users, sessionId: sessions.id })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!rows[0] || rows[0].user.status !== 'active') return null;
    return toPublicUser(rows[0].user);
  } catch (error) {
    console.error('Database query failed (getSessionUser):', error);
    throw new Error('Failed to verify session.', { cause: error });
  }
}

export async function deleteSessionByToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  if (!isSqlConfigured()) {
    for (const [id, s] of mem.sessions.entries()) {
      if (s.tokenHash === tokenHash) mem.sessions.delete(id);
    }
    return;
  }
  try {
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  } catch (error) {
    console.error('Database write failed (deleteSessionByToken):', error);
    throw new Error('Failed to sign out.', { cause: error });
  }
}

export async function createVerificationToken(input: {
  userId: string;
  email: string;
  type: 'email_verify' | 'password_reset';
  ttlMs?: number;
}): Promise<string> {
  const rawToken = generateToken(24);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? 1000 * 60 * 60)); // 1h default

  if (!isSqlConfigured()) {
    const id = newId('vtok');
    mem.tokens.set(id, {
      id,
      userId: input.userId,
      email: input.email.toLowerCase(),
      type: input.type,
      tokenHash,
      expiresAt,
      usedAt: null,
      createdAt: new Date()
    });
    return rawToken;
  }

  try {
    await db.insert(verificationTokens).values({
      id: newId('vtok'),
      userId: input.userId,
      email: input.email.toLowerCase(),
      type: input.type,
      tokenHash,
      expiresAt
    });
    return rawToken;
  } catch (error) {
    console.error('Database write failed (createVerificationToken):', error);
    throw new Error('Failed to generate verification token.', { cause: error });
  }
}

export async function consumeEmailVerificationToken(rawToken: string): Promise<PublicUser | null> {
  const tokenHash = hashToken(rawToken);
  if (!isSqlConfigured()) {
    const now = Date.now();
    for (const t of mem.tokens.values()) {
      if (t.tokenHash === tokenHash && t.type === 'email_verify' && !t.usedAt && t.expiresAt.getTime() > now) {
        t.usedAt = new Date();
        const u = mem.users.get(t.userId);
        if (!u) return null;
        u.emailVerifiedAt = new Date();
        u.updatedAt = new Date();
        return toPublicUser(u);
      }
    }
    return null;
  }

  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(verificationTokens)
        .where(
          and(
            eq(verificationTokens.tokenHash, tokenHash),
            eq(verificationTokens.type, 'email_verify'),
            isNull(verificationTokens.usedAt),
            gt(verificationTokens.expiresAt, new Date())
          )
        )
        .limit(1);
      const tokenRow = rows[0];
      if (!tokenRow) return null;

      await tx
        .update(verificationTokens)
        .set({ usedAt: new Date() })
        .where(eq(verificationTokens.id, tokenRow.id));

      const [updatedUser] = await tx
        .update(users)
        .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, tokenRow.userId))
        .returning();

      return updatedUser ? toPublicUser(updatedUser) : null;
    });
  } catch (error) {
    console.error('Database write failed (consumeEmailVerificationToken):', error);
    throw new Error('Failed to verify email.', { cause: error });
  }
}

export async function resetPasswordWithToken(rawToken: string, newPasswordHash: string): Promise<boolean> {
  const tokenHash = hashToken(rawToken);
  if (!isSqlConfigured()) {
    const now = Date.now();
    for (const t of mem.tokens.values()) {
      if (t.tokenHash === tokenHash && t.type === 'password_reset' && !t.usedAt && t.expiresAt.getTime() > now) {
        t.usedAt = new Date();
        const u = mem.users.get(t.userId);
        if (!u) return false;
        u.passwordHash = newPasswordHash;
        u.updatedAt = new Date();
        for (const [sid, s] of mem.sessions.entries()) {
          if (s.userId === u.id) mem.sessions.delete(sid);
        }
        return true;
      }
    }
    return false;
  }

  try {
    return await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(verificationTokens)
        .where(
          and(
            eq(verificationTokens.tokenHash, tokenHash),
            eq(verificationTokens.type, 'password_reset'),
            isNull(verificationTokens.usedAt),
            gt(verificationTokens.expiresAt, new Date())
          )
        )
        .limit(1);
      const tokenRow = rows[0];
      if (!tokenRow) return false;

      await tx
        .update(verificationTokens)
        .set({ usedAt: new Date() })
        .where(eq(verificationTokens.id, tokenRow.id));

      await tx
        .update(users)
        .set({ passwordHash: newPasswordHash, updatedAt: new Date() })
        .where(eq(users.id, tokenRow.userId));

      await tx.delete(sessions).where(eq(sessions.userId, tokenRow.userId));
      return true;
    });
  } catch (error) {
    console.error('Database write failed (resetPasswordWithToken):', error);
    throw new Error('Failed to reset password.', { cause: error });
  }
}

export async function createDesktopApiKey(userId: string, name: string): Promise<{ apiKey: string; record: PublicApiKey }> {
  const raw = `shx_live_${generateToken(24)}`;
  const keyHash = hashToken(raw);
  const keyPrefix = `${raw.slice(0, 14)}…`;
  const id = newId('key');

  if (!isSqlConfigured()) {
    const now = new Date();
    const row: MemApiKey = {
      id,
      userId,
      name: name.trim() || 'Desktop IDE',
      provider: 'shadrox_desktop',
      keyPrefix,
      keyHash,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now
    };
    mem.apiKeys.set(id, row);
    return {
      apiKey: raw,
      record: {
        id: row.id,
        name: row.name,
        provider: row.provider,
        keyPrefix: row.keyPrefix,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: now.toISOString()
      }
    };
  }

  try {
    const [inserted] = await db
      .insert(apiKeys)
      .values({
        id,
        userId,
        name: name.trim() || 'Desktop IDE',
        provider: 'shadrox_desktop',
        keyPrefix,
        keyHash
      })
      .returning();
    return {
      apiKey: raw,
      record: {
        id: inserted.id,
        name: inserted.name,
        provider: inserted.provider,
        keyPrefix: inserted.keyPrefix,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: inserted.createdAt.toISOString()
      }
    };
  } catch (error) {
    console.error('Database write failed (createDesktopApiKey):', error);
    throw new Error('Failed to create desktop token.', { cause: error });
  }
}

export async function listUserApiKeys(userId: string): Promise<PublicApiKey[]> {
  if (!isSqlConfigured()) {
    return [...mem.apiKeys.values()]
      .filter((k) => k.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((k) => ({
        id: k.id,
        name: k.name,
        provider: k.provider,
        keyPrefix: k.keyPrefix,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
        createdAt: k.createdAt.toISOString()
      }));
  }

  try {
    const rows = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt));
    return rows.map((k) => ({
      id: k.id,
      name: k.name,
      provider: k.provider,
      keyPrefix: k.keyPrefix,
      lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
      revokedAt: k.revokedAt?.toISOString() ?? null,
      createdAt: k.createdAt.toISOString()
    }));
  } catch (error) {
    console.error('Database query failed (listUserApiKeys):', error);
    throw new Error('Failed to load desktop keys.', { cause: error });
  }
}

export async function revokeUserApiKey(userId: string, keyId: string): Promise<boolean> {
  if (!isSqlConfigured()) {
    const k = mem.apiKeys.get(keyId);
    if (!k || k.userId !== userId) return false;
    k.revokedAt = new Date();
    return true;
  }
  try {
    const updated = await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id });
    return updated.length > 0;
  } catch (error) {
    console.error('Database write failed (revokeUserApiKey):', error);
    throw new Error('Failed to revoke key.', { cause: error });
  }
}

export async function getUserByDesktopApiKey(rawKey: string): Promise<PublicUser | null> {
  if (!rawKey.startsWith('shx_')) return null;
  const keyHash = hashToken(rawKey);
  if (!isSqlConfigured()) {
    for (const k of mem.apiKeys.values()) {
      if (k.keyHash === keyHash && !k.revokedAt) {
        const u = mem.users.get(k.userId);
        if (!u || u.status !== 'active') return null;
        k.lastUsedAt = new Date();
        u.lastActiveAt = new Date();
        return toPublicUser(u);
      }
    }
    return null;
  }

  try {
    const rows = await db
      .select({ user: users, keyId: apiKeys.id })
      .from(apiKeys)
      .innerJoin(users, eq(apiKeys.userId, users.id))
      .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
      .limit(1);
    if (!rows[0] || rows[0].user.status !== 'active') return null;
    await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, rows[0].keyId));
    return toPublicUser(rows[0].user);
  } catch (error) {
    console.error('Database query failed (getUserByDesktopApiKey):', error);
    throw new Error('Failed to validate desktop key.', { cause: error });
  }
}

export async function getUserEntitlementSummary(userId: string): Promise<EntitlementSummary> {
  if (!isSqlConfigured()) {
    const list = [...mem.entitlements.values()]
      .filter((e) => e.userId === userId && e.status !== 'revoked')
      .sort((a, b) => {
        if (a.planId !== b.planId) return a.planId === 'starter' ? -1 : 1;
        return b.createdAt.getTime() - a.createdAt.getTime();
      });
    let active = list[0];
    if (!active) {
      const entId = newId('ent');
      const now = new Date();
      active = {
        id: entId,
        userId,
        planId: 'free',
        status: 'active',
        oneTime: true,
        autoRenew: false,
        byokAllowed: true,
        inputBaseAllowance: 0,
        inputGiftAllowance: 0,
        inputRemaining: 0,
        outputBaseAllowance: 0,
        outputGiftAllowance: 0,
        outputRemaining: 0,
        cacheReadTotal: 0,
        cacheWriteTotal: 0,
        reasoningTotal: 0,
        razorpayOrderId: null,
        razorpayPaymentId: null,
        stripeSessionId: null,
        purchasedAt: null,
        createdAt: now,
        updatedAt: now
      };
      mem.entitlements.set(entId, active);
    }
    const perModelMap = new Map<string, { input: number; output: number }>();
    for (const u of mem.usages) {
      if (u.entitlementId !== active.id) continue;
      const prev = perModelMap.get(u.modelId) ?? { input: 0, output: 0 };
      prev.input += u.inputTokens;
      prev.output += u.outputTokens;
      perModelMap.set(u.modelId, prev);
    }
    return formatEntitlement(
      active,
      [...perModelMap.entries()].map(([modelId, val]) => ({ modelId, ...val }))
    );
  }

  await ensurePlansSeeded();
  try {
    const rows = await db
      .select()
      .from(entitlements)
      .where(eq(entitlements.userId, userId))
      .orderBy(desc(entitlements.createdAt));

    const preferred =
      rows.find((r) => r.planId === 'starter' && r.status !== 'revoked') ??
      rows.find((r) => r.status !== 'revoked');

    let ent = preferred;
    if (!ent) {
      const [created] = await db
        .insert(entitlements)
        .values({
          id: newId('ent'),
          userId,
          planId: 'free',
          status: 'active',
          oneTime: true,
          autoRenew: false,
          byokAllowed: true
        })
        .returning();
      ent = created;
    }

    const usageRows = await db
      .select({
        modelId: tokenUsages.modelId,
        input: sql<number>`coalesce(sum(${tokenUsages.inputTokens}), 0)::bigint`,
        output: sql<number>`coalesce(sum(${tokenUsages.outputTokens}), 0)::bigint`
      })
      .from(tokenUsages)
      .where(eq(tokenUsages.entitlementId, ent.id))
      .groupBy(tokenUsages.modelId);

    return formatEntitlement(
      ent,
      usageRows.map((r) => ({
        modelId: r.modelId,
        input: Number(r.input),
        output: Number(r.output)
      }))
    );
  } catch (error) {
    console.error('Database query failed (getUserEntitlementSummary):', error);
    throw new Error('Failed to load entitlement.', { cause: error });
  }
}

export async function createPaymentOrder(input: {
  userId: string;
  provider: 'razorpay' | 'stripe';
  externalOrderId: string;
  amountInr: number;
  currency?: string;
}): Promise<void> {
  if (!isSqlConfigured()) {
    const id = newId('ord');
    const now = new Date();
    mem.orders.set(id, {
      id,
      userId: input.userId,
      provider: input.provider,
      externalOrderId: input.externalOrderId,
      externalPaymentId: null,
      planId: 'starter',
      amountInr: input.amountInr,
      currency: input.currency ?? 'INR',
      status: 'created',
      signatureVerified: false,
      webhookLogJson: '[]',
      replayCount: 0,
      lastWebhookAt: null,
      refundedAt: null,
      refundReason: null,
      createdAt: now,
      updatedAt: now
    });
    return;
  }

  await ensurePlansSeeded();
  try {
    await db.insert(paymentOrders).values({
      id: newId('ord'),
      userId: input.userId,
      provider: input.provider,
      externalOrderId: input.externalOrderId,
      planId: 'starter',
      amountInr: input.amountInr,
      currency: input.currency ?? 'INR',
      status: 'created',
      signatureVerified: false,
      webhookLogJson: '[]',
      replayCount: 0
    });
  } catch (error) {
    console.error('Database write failed (createPaymentOrder):', error);
    throw new Error('Failed to record payment order.', { cause: error });
  }
}

function appendWebhookEvent(existingJson: string, event: Record<string, unknown>): string {
  try {
    const parsed = JSON.parse(existingJson || '[]');
    const list = Array.isArray(parsed) ? parsed : [];
    list.push(event);
    return JSON.stringify(list.slice(-25));
  } catch {
    return JSON.stringify([event]);
  }
}

export async function activateStarterFromPayment(input: {
  externalOrderId: string;
  externalPaymentId: string;
  provider: 'razorpay' | 'stripe';
  fallbackUserId?: string;
  webhookEvent?: string;
  signatureVerified?: boolean;
}): Promise<{ alreadyProcessed: boolean; entitlement: EntitlementSummary }> {
  const now = new Date();
  const eventEntry = {
    at: now.toISOString(),
    event: input.webhookEvent ?? 'payment.verified',
    paymentId: input.externalPaymentId,
    signatureVerified: input.signatureVerified ?? true
  };

  if (!isSqlConfigured()) {
    let order: MemOrder | undefined;
    for (const o of mem.orders.values()) {
      if (o.externalOrderId === input.externalOrderId) {
        order = o;
        break;
      }
    }
    const userId = order?.userId ?? input.fallbackUserId;
    if (!userId) throw new Error('Order not found.');

    for (const e of mem.entitlements.values()) {
      if (
        e.userId === userId &&
        (e.razorpayPaymentId === input.externalPaymentId ||
          (order && order.status === 'paid' && e.razorpayOrderId === input.externalOrderId))
      ) {
        if (order) {
          order.replayCount += 1;
          order.lastWebhookAt = now;
          order.webhookLogJson = appendWebhookEvent(order.webhookLogJson, { ...eventEntry, replayed: true });
          order.updatedAt = now;
        }
        return { alreadyProcessed: true, entitlement: await getUserEntitlementSummary(userId) };
      }
    }

    if (order) {
      order.status = 'paid';
      order.externalPaymentId = input.externalPaymentId;
      order.signatureVerified = input.signatureVerified ?? true;
      order.lastWebhookAt = now;
      order.webhookLogJson = appendWebhookEvent(order.webhookLogJson, { ...eventEntry, replayed: false });
      order.updatedAt = now;
    }

    for (const e of mem.entitlements.values()) {
      if (e.userId === userId && e.planId === 'free' && e.status === 'active') {
        e.status = 'revoked';
      }
    }

    const starterPlan = mem.plans.get('starter');
    const inBase = starterPlan?.baseInputTokens ?? STARTER_PLAN.baseInputTokens;
    const inGift = starterPlan?.giftInputTokens ?? STARTER_PLAN.giftInputTokens;
    const outBase = starterPlan?.baseOutputTokens ?? STARTER_PLAN.baseOutputTokens;
    const outGift = starterPlan?.giftOutputTokens ?? STARTER_PLAN.giftOutputTokens;

    const entId = newId('ent');
    mem.entitlements.set(entId, {
      id: entId,
      userId,
      planId: 'starter',
      status: 'active',
      oneTime: true,
      autoRenew: false,
      byokAllowed: true,
      inputBaseAllowance: inBase,
      inputGiftAllowance: inGift,
      inputRemaining: inBase + inGift,
      outputBaseAllowance: outBase,
      outputGiftAllowance: outGift,
      outputRemaining: outBase + outGift,
      cacheReadTotal: 0,
      cacheWriteTotal: 0,
      reasoningTotal: 0,
      razorpayOrderId: input.provider === 'razorpay' ? input.externalOrderId : null,
      razorpayPaymentId: input.provider === 'razorpay' ? input.externalPaymentId : null,
      stripeSessionId: input.provider === 'stripe' ? input.externalOrderId : null,
      purchasedAt: now,
      createdAt: now,
      updatedAt: now
    });

    mem.auditLogs.push({
      id: newId('aud'),
      actorId: userId,
      actorEmail: mem.users.get(userId)?.email ?? 'system',
      actorRole: 'system',
      targetType: 'payment',
      targetId: input.externalOrderId,
      targetLabel: input.externalPaymentId,
      action: 'payment.starter_activated',
      beforeJson: null,
      afterJson: JSON.stringify({ planId: 'starter', orderId: input.externalOrderId, paymentId: input.externalPaymentId }),
      ipAddress: '',
      userAgent: input.webhookEvent ?? 'payment.verified',
      createdAt: now
    });

    return { alreadyProcessed: false, entitlement: await getUserEntitlementSummary(userId) };
  }

  await ensurePlansSeeded();
  try {
    const result = await db.transaction(async (tx) => {
      const orderRows = await tx
        .select()
        .from(paymentOrders)
        .where(eq(paymentOrders.externalOrderId, input.externalOrderId))
        .limit(1);

      const order = orderRows[0];
      const userId = order?.userId ?? input.fallbackUserId;
      if (!userId) throw new Error('Payment order could not be matched to an account.');

      if (order && order.status === 'paid') {
        await tx
          .update(paymentOrders)
          .set({
            replayCount: sql`${paymentOrders.replayCount} + 1`,
            lastWebhookAt: now,
            webhookLogJson: appendWebhookEvent(order.webhookLogJson, { ...eventEntry, replayed: true }),
            updatedAt: now
          })
          .where(eq(paymentOrders.id, order.id));
        return { alreadyProcessed: true, userId };
      }

      if (input.provider === 'razorpay') {
        const existingPay = await tx
          .select()
          .from(entitlements)
          .where(eq(entitlements.razorpayPaymentId, input.externalPaymentId))
          .limit(1);
        if (existingPay.length > 0) {
          return { alreadyProcessed: true, userId };
        }
      }

      if (order) {
        await tx
          .update(paymentOrders)
          .set({
            status: 'paid',
            externalPaymentId: input.externalPaymentId,
            signatureVerified: input.signatureVerified ?? true,
            lastWebhookAt: now,
            webhookLogJson: appendWebhookEvent(order.webhookLogJson, { ...eventEntry, replayed: false }),
            updatedAt: now
          })
          .where(eq(paymentOrders.id, order.id));
      }

      await tx
        .update(entitlements)
        .set({ status: 'revoked', updatedAt: now })
        .where(and(eq(entitlements.userId, userId), eq(entitlements.planId, 'free'), eq(entitlements.status, 'active')));

      const [planRow] = await tx.select().from(plans).where(eq(plans.id, 'starter')).limit(1);
      const inBase = planRow ? Number(planRow.baseInputTokens) : STARTER_PLAN.baseInputTokens;
      const inGift = planRow ? Number(planRow.giftInputTokens) : STARTER_PLAN.giftInputTokens;
      const outBase = planRow ? Number(planRow.baseOutputTokens) : STARTER_PLAN.baseOutputTokens;
      const outGift = planRow ? Number(planRow.giftOutputTokens) : STARTER_PLAN.giftOutputTokens;

      await tx.insert(entitlements).values({
        id: newId('ent'),
        userId,
        planId: 'starter',
        status: 'active',
        oneTime: true,
        autoRenew: false,
        byokAllowed: true,
        inputBaseAllowance: inBase,
        inputGiftAllowance: inGift,
        inputRemaining: inBase + inGift,
        outputBaseAllowance: outBase,
        outputGiftAllowance: outGift,
        outputRemaining: outBase + outGift,
        razorpayOrderId: input.provider === 'razorpay' ? input.externalOrderId : null,
        razorpayPaymentId: input.provider === 'razorpay' ? input.externalPaymentId : null,
        stripeSessionId: input.provider === 'stripe' ? input.externalOrderId : null,
        purchasedAt: now
      });

      const [userRow] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
      await tx.insert(auditLogs).values({
        id: newId('aud'),
        actorId: userId,
        actorEmail: userRow?.email ?? 'system',
        actorRole: 'system',
        targetType: 'payment',
        targetId: input.externalOrderId,
        targetLabel: input.externalPaymentId,
        action: 'payment.starter_activated',
        beforeJson: null,
        afterJson: JSON.stringify({ planId: 'starter', orderId: input.externalOrderId, paymentId: input.externalPaymentId }),
        ipAddress: '',
        userAgent: input.webhookEvent ?? 'payment.verified'
      });

      return { alreadyProcessed: false, userId };
    });

    const summary = await getUserEntitlementSummary(result.userId);
    return { alreadyProcessed: result.alreadyProcessed, entitlement: summary };
  } catch (error) {
    console.error('Database write failed (activateStarterFromPayment):', error);
    throw new Error('Failed to activate Starter plan.', { cause: error });
  }
}

export async function recordTokenUsageAtomic(input: UsageRecordInput): Promise<UsageRecordResult> {
  if (!isSqlConfigured()) {
    const userRow = mem.users.get(input.userId);
    if (!userRow || userRow.status !== 'active') {
      return {
        ok: false,
        code: 'USER_BLOCKED',
        error: 'Account is suspended or inactive.',
        entitlement: null
      };
    }

    const maintFlag = mem.featureFlags.get('maintenanceMode');
    if (maintFlag && maintFlag.valueJson === 'true' && userRow.role !== 'admin') {
      return {
        ok: false,
        code: 'MAINTENANCE_MODE',
        error: 'ShadRox platform metering is temporarily paused for maintenance.',
        entitlement: null
      };
    }

    const modelCfg = mem.modelConfigs.get(input.modelId);
    if (modelCfg && !modelCfg.enabled) {
      return {
        ok: false,
        code: 'MODEL_DISABLED',
        error: `Model ${input.modelId} is currently disabled by administrator.`,
        entitlement: null
      };
    }

    const summary = await getUserEntitlementSummary(input.userId);
    if (summary.planId === 'free') {
      return {
        ok: false,
        code: 'FREE_BYOK_ONLY',
        error: 'Free plan uses BYOK only. Upgrade to Starter (₹649 one-time) for 10M input + 3M output tokens.',
        entitlement: summary
      };
    }

    const ent = mem.entitlements.get(summary.id);
    if (!ent) {
      return { ok: false, code: 'NO_ENTITLEMENT', error: 'No active plan entitlement found.', entitlement: null };
    }

    if (input.requestId && mem.usages.some((u) => u.requestId === input.requestId)) {
      return {
        ok: true,
        deduplicated: true,
        exhausted: ent.inputRemaining <= 0 || ent.outputRemaining <= 0,
        entitlement: await getUserEntitlementSummary(input.userId)
      };
    }

    if (ent.inputRemaining <= 0 || ent.outputRemaining <= 0 || ent.status === 'exhausted') {
      ent.status = 'exhausted';
      return {
        ok: false,
        code: 'STARTER_LIMIT_REACHED',
        error: 'Starter limit reached',
        entitlement: await getUserEntitlementSummary(input.userId)
      };
    }

    // Track cacheRead separately — never double-charge inputRemaining for cacheRead.
    ent.inputRemaining = Math.max(0, ent.inputRemaining - input.input);
    ent.outputRemaining = Math.max(0, ent.outputRemaining - input.output);
    ent.cacheReadTotal += input.cacheRead;
    ent.cacheWriteTotal += input.cacheWrite;
    ent.reasoningTotal += input.reasoning;
    ent.updatedAt = new Date();
    userRow.lastActiveAt = new Date();

    const exhausted = ent.inputRemaining <= 0 || ent.outputRemaining <= 0;
    if (exhausted) ent.status = 'exhausted';

    const now = new Date();
    mem.usages.push({
      id: newId('usg'),
      userId: input.userId,
      entitlementId: ent.id,
      modelId: input.modelId,
      role: input.role,
      inputTokens: input.input,
      outputTokens: input.output,
      reasoningTokens: input.reasoning,
      cacheReadTokens: input.cacheRead,
      cacheWriteTokens: input.cacheWrite,
      promptCategory: input.promptCategory,
      requestId: input.requestId ?? null,
      createdAt: now
    });

    const costInr = calculateUsageCostInr({
      modelId: input.modelId,
      inputTokens: input.input,
      outputTokens: input.output,
      cacheReadTokens: input.cacheRead,
      models: [...mem.modelConfigs.values()]
    });

    mem.tokenLedger.push({
      id: newId('led'),
      userId: input.userId,
      entitlementId: ent.id,
      kind: 'usage',
      modelId: input.modelId,
      role: input.role,
      inputDelta: -input.input,
      outputDelta: -input.output,
      cacheReadTokens: input.cacheRead,
      cacheWriteTokens: input.cacheWrite,
      reasoningTokens: input.reasoning,
      costInr,
      reason: `IDE ${input.promptCategory} request`,
      actorId: input.userId,
      requestId: input.requestId ?? null,
      createdAt: now
    });

    return {
      ok: true,
      deduplicated: false,
      exhausted,
      entitlement: await getUserEntitlementSummary(input.userId)
    };
  }

  try {
    const outcome = await db.transaction(async (tx): Promise<{
      ok: boolean;
      code?: 'FREE_BYOK_ONLY' | 'STARTER_LIMIT_REACHED' | 'NO_ENTITLEMENT' | 'USER_BLOCKED' | 'MAINTENANCE_MODE' | 'MODEL_DISABLED';
      error?: string;
      deduplicated?: boolean;
      exhausted?: boolean;
    }> => {
      const [userRow] = await tx
        .select({ id: users.id, status: users.status, role: users.role })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);

      if (!userRow || userRow.status !== 'active') {
        return { ok: false, code: 'USER_BLOCKED', error: 'Account is suspended or inactive.' };
      }

      const [maintRow] = await tx
        .select()
        .from(featureFlags)
        .where(eq(featureFlags.key, 'maintenanceMode'))
        .limit(1);
      if (maintRow && maintRow.valueJson === 'true' && userRow.role !== 'admin') {
        return {
          ok: false,
          code: 'MAINTENANCE_MODE',
          error: 'ShadRox platform metering is temporarily paused for maintenance.'
        };
      }

      const modelRows = await tx.select().from(modelConfigs);
      const targetModel = modelRows.find((m) => m.id === input.modelId);
      if (targetModel && !targetModel.enabled) {
        return {
          ok: false,
          code: 'MODEL_DISABLED',
          error: `Model ${input.modelId} is currently disabled by administrator.`
        };
      }

      if (input.requestId) {
        const dup = await tx
          .select({ id: tokenUsages.id })
          .from(tokenUsages)
          .where(eq(tokenUsages.requestId, input.requestId))
          .limit(1);
        if (dup.length > 0) {
          return { ok: true, deduplicated: true, exhausted: false };
        }
      }

      const entRows = await tx
        .select()
        .from(entitlements)
        .where(and(eq(entitlements.userId, input.userId), eq(entitlements.planId, 'starter')))
        .orderBy(desc(entitlements.createdAt))
        .limit(1);

      const starterEnt = entRows.find((r) => r.status !== 'revoked');
      if (!starterEnt) {
        return {
          ok: false,
          code: 'FREE_BYOK_ONLY',
          error: 'Free plan uses BYOK only. Upgrade to Starter (₹649 one-time) for 10M input + 3M output tokens.'
        };
      }

      // Lock row atomically inside Postgres transaction
      const lockedRows = await tx.execute(
        sql`SELECT id, input_remaining, output_remaining, status FROM entitlements WHERE id = ${starterEnt.id} FOR UPDATE`
      );
      const locked = lockedRows.rows[0] as {
        id: string;
        input_remaining: string | number;
        output_remaining: string | number;
        status: string;
      } | undefined;

      if (!locked) {
        return { ok: false, code: 'NO_ENTITLEMENT', error: 'No active plan entitlement found.' };
      }

      const curIn = Number(locked.input_remaining);
      const curOut = Number(locked.output_remaining);
      if (curIn <= 0 || curOut <= 0 || locked.status === 'exhausted') {
        await tx
          .update(entitlements)
          .set({ status: 'exhausted', updatedAt: new Date() })
          .where(eq(entitlements.id, starterEnt.id));
        return { ok: false, code: 'STARTER_LIMIT_REACHED', error: 'Starter limit reached' };
      }

      const nextIn = Math.max(0, curIn - input.input);
      const nextOut = Math.max(0, curOut - input.output);
      const exhausted = nextIn <= 0 || nextOut <= 0;

      await tx
        .update(entitlements)
        .set({
          inputRemaining: nextIn,
          outputRemaining: nextOut,
          cacheReadTotal: sql`${entitlements.cacheReadTotal} + ${input.cacheRead}`,
          cacheWriteTotal: sql`${entitlements.cacheWriteTotal} + ${input.cacheWrite}`,
          reasoningTotal: sql`${entitlements.reasoningTotal} + ${input.reasoning}`,
          status: exhausted ? 'exhausted' : 'active',
          updatedAt: new Date()
        })
        .where(eq(entitlements.id, starterEnt.id));

      await tx
        .update(users)
        .set({ lastActiveAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, input.userId));

      await tx.insert(tokenUsages).values({
        id: newId('usg'),
        userId: input.userId,
        entitlementId: starterEnt.id,
        modelId: input.modelId,
        role: input.role,
        inputTokens: input.input,
        outputTokens: input.output,
        reasoningTokens: input.reasoning,
        cacheReadTokens: input.cacheRead,
        cacheWriteTokens: input.cacheWrite,
        promptCategory: input.promptCategory,
        requestId: input.requestId ?? null
      });

      const costInr = calculateUsageCostInr({
        modelId: input.modelId,
        inputTokens: input.input,
        outputTokens: input.output,
        cacheReadTokens: input.cacheRead,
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
        }))
      });

      await tx.insert(tokenLedger).values({
        id: newId('led'),
        userId: input.userId,
        entitlementId: starterEnt.id,
        kind: 'usage',
        modelId: input.modelId,
        role: input.role,
        inputDelta: -input.input,
        outputDelta: -input.output,
        cacheReadTokens: input.cacheRead,
        cacheWriteTokens: input.cacheWrite,
        reasoningTokens: input.reasoning,
        costInr,
        reason: `IDE ${input.promptCategory} request`,
        actorId: input.userId,
        requestId: input.requestId ?? null
      });

      return { ok: true, deduplicated: false, exhausted };
    });

    const summary = await getUserEntitlementSummary(input.userId);
    if (!outcome.ok) {
      return {
        ok: false,
        code: outcome.code!,
        error: outcome.error!,
        entitlement: summary
      };
    }

    return {
      ok: true,
      deduplicated: Boolean(outcome.deduplicated),
      exhausted: Boolean(outcome.exhausted || summary.limitReached),
      entitlement: summary
    };
  } catch (error) {
    console.error('Database transaction failed (recordTokenUsageAtomic):', error);
    throw new Error('Failed to record token usage.', { cause: error });
  }
}
