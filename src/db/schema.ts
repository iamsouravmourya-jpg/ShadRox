import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    uid: text('uid').unique(),
    email: text('email').notNull().unique(),
    name: text('name').notNull().default(''),
    avatarUrl: text('avatar_url').notNull().default(''),
    passwordHash: text('password_hash'),
    role: text('role').notNull().default('user'), // 'user' | 'admin' | 'review'
    status: text('status').notNull().default('active'), // 'active' | 'blocked' | 'deleted'
    totpSecret: text('totp_secret'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('users_email_idx').on(table.email),
    index('users_role_idx').on(table.role),
    index('users_status_idx').on(table.status)
  ]
);

export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(), // 'email' | 'google' | 'github'
    providerAccountId: text('provider_account_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    uniqueIndex('accounts_provider_account_uidx').on(table.provider, table.providerAccountId),
    index('accounts_user_id_idx').on(table.userId)
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    kind: text('kind').notNull().default('web'), // 'web' | 'desktop'
    userAgent: text('user_agent').notNull().default(''),
    ipAddress: text('ip_address').notNull().default(''),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)]
);

export const verificationTokens = pgTable(
  'verification_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    type: text('type').notNull(), // 'email_verify' | 'password_reset'
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [index('verification_tokens_user_id_idx').on(table.userId)]
);

export const plans = pgTable('plans', {
  id: text('id').primaryKey(), // 'free' | 'starter' | custom
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceInr: integer('price_inr').notNull().default(0),
  oneTime: boolean('one_time').notNull().default(true),
  autoRenew: boolean('auto_renew').notNull().default(false),
  baseInputTokens: bigint('base_input_tokens', { mode: 'number' }).notNull().default(0),
  giftInputTokens: bigint('gift_input_tokens', { mode: 'number' }).notNull().default(0),
  baseOutputTokens: bigint('base_output_tokens', { mode: 'number' }).notNull().default(0),
  giftOutputTokens: bigint('gift_output_tokens', { mode: 'number' }).notNull().default(0),
  byokAllowed: boolean('byok_allowed').notNull().default(true),
  agentsAllowed: boolean('agents_allowed').notNull().default(false),
  teamAllowed: boolean('team_allowed').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const entitlements = pgTable(
  'entitlements',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    status: text('status').notNull().default('active'), // 'active' | 'exhausted' | 'revoked'
    oneTime: boolean('one_time').notNull().default(true),
    autoRenew: boolean('auto_renew').notNull().default(false),
    byokAllowed: boolean('byok_allowed').notNull().default(true),
    inputBaseAllowance: bigint('input_base_allowance', { mode: 'number' }).notNull().default(0),
    inputGiftAllowance: bigint('input_gift_allowance', { mode: 'number' }).notNull().default(0),
    inputRemaining: bigint('input_remaining', { mode: 'number' }).notNull().default(0),
    outputBaseAllowance: bigint('output_base_allowance', { mode: 'number' }).notNull().default(0),
    outputGiftAllowance: bigint('output_gift_allowance', { mode: 'number' }).notNull().default(0),
    outputRemaining: bigint('output_remaining', { mode: 'number' }).notNull().default(0),
    cacheReadTotal: bigint('cache_read_total', { mode: 'number' }).notNull().default(0),
    cacheWriteTotal: bigint('cache_write_total', { mode: 'number' }).notNull().default(0),
    reasoningTotal: bigint('reasoning_total', { mode: 'number' }).notNull().default(0),
    razorpayOrderId: text('razorpay_order_id'),
    razorpayPaymentId: text('razorpay_payment_id'),
    stripeSessionId: text('stripe_session_id'),
    purchasedAt: timestamp('purchased_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('entitlements_user_id_idx').on(table.userId),
    uniqueIndex('entitlements_razorpay_payment_uidx').on(table.razorpayPaymentId)
  ]
);

export const paymentOrders = pgTable(
  'payment_orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(), // 'razorpay' | 'stripe'
    externalOrderId: text('external_order_id').notNull().unique(),
    externalPaymentId: text('external_payment_id').unique(),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    amountInr: integer('amount_inr').notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull().default('created'), // 'created' | 'paid' | 'failed' | 'refunded'
    signatureVerified: boolean('signature_verified').notNull().default(false),
    webhookLogJson: text('webhook_log_json').notNull().default('[]'),
    replayCount: integer('replay_count').notNull().default(0),
    lastWebhookAt: timestamp('last_webhook_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundReason: text('refund_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [index('payment_orders_user_id_idx').on(table.userId)]
);

export const tokenUsages = pgTable(
  'token_usages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entitlementId: text('entitlement_id')
      .notNull()
      .references(() => entitlements.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    role: text('role').notNull().default('output'), // 'input' | 'output'
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    reasoningTokens: bigint('reasoning_tokens', { mode: 'number' }).notNull().default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }).notNull().default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }).notNull().default(0),
    promptCategory: text('prompt_category').notNull().default('default'), // 'default' | 'heavy'
    requestId: text('request_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('token_usages_user_id_idx').on(table.userId),
    index('token_usages_entitlement_id_idx').on(table.entitlementId)
  ]
);

export const tokenLedger = pgTable(
  'token_ledger',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entitlementId: text('entitlement_id')
      .notNull()
      .references(() => entitlements.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('usage'), // 'usage' | 'grant' | 'reset' | 'adjustment' | 'refund'
    modelId: text('model_id').notNull().default('admin_manual'),
    role: text('role').notNull().default('output'), // 'input' | 'output' | 'admin'
    inputDelta: bigint('input_delta', { mode: 'number' }).notNull().default(0),
    outputDelta: bigint('output_delta', { mode: 'number' }).notNull().default(0),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }).notNull().default(0),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }).notNull().default(0),
    reasoningTokens: bigint('reasoning_tokens', { mode: 'number' }).notNull().default(0),
    costInr: doublePrecision('cost_inr').notNull().default(0),
    reason: text('reason').notNull().default(''),
    actorId: text('actor_id'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('token_ledger_user_id_idx').on(table.userId),
    index('token_ledger_created_at_idx').on(table.createdAt)
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(), // 'admin' | 'review' | 'system' | 'user'
    targetType: text('target_type').notNull(), // 'user' | 'payment' | 'model' | 'plan' | 'settings' | 'session'
    targetId: text('target_id').notNull(),
    targetLabel: text('target_label').notNull().default(''),
    action: text('action').notNull(),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    ipAddress: text('ip_address').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [
    index('audit_logs_actor_id_idx').on(table.actorId),
    index('audit_logs_action_idx').on(table.action),
    index('audit_logs_created_at_idx').on(table.createdAt)
  ]
);

export const modelConfigs = pgTable('model_configs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  role: text('role').notNull(), // 'input' | 'output'
  contextWindow: integer('context_window').notNull().default(1_000_000),
  ratePerM: doublePrecision('rate_per_m').notNull().default(0),
  cachedRatePerM: doublePrecision('cached_rate_per_m'),
  tag: text('tag').notNull().default(''),
  enabled: boolean('enabled').notNull().default(true),
  heavySharePct: integer('heavy_share_pct').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const featureFlags = pgTable('feature_flags', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  description: text('description').notNull().default(''),
  updatedBy: text('updated_by').notNull().default('system'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    provider: text('provider').notNull().default('shadrox_desktop'),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [index('api_keys_user_id_idx').on(table.userId)]
);

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  sessions: many(sessions),
  entitlements: many(entitlements),
  tokenUsages: many(tokenUsages),
  tokenLedger: many(tokenLedger),
  apiKeys: many(apiKeys)
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] })
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] })
}));

export const entitlementsRelations = relations(entitlements, ({ one, many }) => ({
  user: one(users, { fields: [entitlements.userId], references: [users.id] }),
  plan: one(plans, { fields: [entitlements.planId], references: [plans.id] }),
  usages: many(tokenUsages),
  ledger: many(tokenLedger)
}));

export const tokenUsagesRelations = relations(tokenUsages, ({ one }) => ({
  user: one(users, { fields: [tokenUsages.userId], references: [users.id] }),
  entitlement: one(entitlements, { fields: [tokenUsages.entitlementId], references: [entitlements.id] })
}));

export const tokenLedgerRelations = relations(tokenLedger, ({ one }) => ({
  user: one(users, { fields: [tokenLedger.userId], references: [users.id] }),
  entitlement: one(entitlements, { fields: [tokenLedger.entitlementId], references: [entitlements.id] })
}));

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  user: one(users, { fields: [apiKeys.userId], references: [users.id] })
}));
