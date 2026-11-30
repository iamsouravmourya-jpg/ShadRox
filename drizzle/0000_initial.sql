-- ShadRox PostgreSQL initial schema + default plan seed
CREATE TABLE IF NOT EXISTS "users" (
  "id" text PRIMARY KEY NOT NULL,
  "uid" text UNIQUE,
  "email" text NOT NULL UNIQUE,
  "name" text NOT NULL DEFAULT '',
  "avatar_url" text NOT NULL DEFAULT '',
  "password_hash" text,
  "email_verified_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "users_email_idx" ON "users" ("email");

CREATE TABLE IF NOT EXISTS "accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "provider_account_id" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "accounts_provider_account_uidx" ON "accounts" ("provider", "provider_account_id");
CREATE INDEX IF NOT EXISTS "accounts_user_id_idx" ON "accounts" ("user_id");

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "kind" text NOT NULL DEFAULT 'web',
  "user_agent" text NOT NULL DEFAULT '',
  "ip_address" text NOT NULL DEFAULT '',
  "expires_at" timestamp with time zone NOT NULL,
  "last_active_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "verification_tokens" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "type" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "verification_tokens_user_id_idx" ON "verification_tokens" ("user_id");

CREATE TABLE IF NOT EXISTS "plans" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "price_inr" integer NOT NULL DEFAULT 0,
  "one_time" boolean NOT NULL DEFAULT true,
  "auto_renew" boolean NOT NULL DEFAULT false,
  "base_input_tokens" bigint NOT NULL DEFAULT 0,
  "gift_input_tokens" bigint NOT NULL DEFAULT 0,
  "base_output_tokens" bigint NOT NULL DEFAULT 0,
  "gift_output_tokens" bigint NOT NULL DEFAULT 0,
  "byok_allowed" boolean NOT NULL DEFAULT true,
  "agents_allowed" boolean NOT NULL DEFAULT false,
  "team_allowed" boolean NOT NULL DEFAULT false,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "entitlements" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "plan_id" text NOT NULL REFERENCES "plans"("id"),
  "status" text NOT NULL DEFAULT 'active',
  "one_time" boolean NOT NULL DEFAULT true,
  "auto_renew" boolean NOT NULL DEFAULT false,
  "byok_allowed" boolean NOT NULL DEFAULT true,
  "input_base_allowance" bigint NOT NULL DEFAULT 0,
  "input_gift_allowance" bigint NOT NULL DEFAULT 0,
  "input_remaining" bigint NOT NULL DEFAULT 0,
  "output_base_allowance" bigint NOT NULL DEFAULT 0,
  "output_gift_allowance" bigint NOT NULL DEFAULT 0,
  "output_remaining" bigint NOT NULL DEFAULT 0,
  "cache_read_total" bigint NOT NULL DEFAULT 0,
  "cache_write_total" bigint NOT NULL DEFAULT 0,
  "reasoning_total" bigint NOT NULL DEFAULT 0,
  "razorpay_order_id" text,
  "razorpay_payment_id" text,
  "stripe_session_id" text,
  "purchased_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "entitlements_user_id_idx" ON "entitlements" ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "entitlements_razorpay_payment_uidx" ON "entitlements" ("razorpay_payment_id");

CREATE TABLE IF NOT EXISTS "payment_orders" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "external_order_id" text NOT NULL UNIQUE,
  "external_payment_id" text UNIQUE,
  "plan_id" text NOT NULL REFERENCES "plans"("id"),
  "amount_inr" integer NOT NULL,
  "currency" text NOT NULL DEFAULT 'INR',
  "status" text NOT NULL DEFAULT 'created',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "payment_orders_user_id_idx" ON "payment_orders" ("user_id");

CREATE TABLE IF NOT EXISTS "token_usages" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "entitlement_id" text NOT NULL REFERENCES "entitlements"("id") ON DELETE CASCADE,
  "model_id" text NOT NULL,
  "role" text NOT NULL DEFAULT 'output',
  "input_tokens" bigint NOT NULL DEFAULT 0,
  "output_tokens" bigint NOT NULL DEFAULT 0,
  "reasoning_tokens" bigint NOT NULL DEFAULT 0,
  "cache_read_tokens" bigint NOT NULL DEFAULT 0,
  "cache_write_tokens" bigint NOT NULL DEFAULT 0,
  "prompt_category" text NOT NULL DEFAULT 'default',
  "request_id" text UNIQUE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "token_usages_user_id_idx" ON "token_usages" ("user_id");
CREATE INDEX IF NOT EXISTS "token_usages_entitlement_id_idx" ON "token_usages" ("entitlement_id");

CREATE TABLE IF NOT EXISTS "api_keys" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "provider" text NOT NULL DEFAULT 'shadrox_desktop',
  "key_prefix" text NOT NULL,
  "key_hash" text NOT NULL UNIQUE,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "api_keys_user_id_idx" ON "api_keys" ("user_id");

INSERT INTO "plans" (
  "id", "name", "description", "price_inr", "one_time", "auto_renew",
  "base_input_tokens", "gift_input_tokens", "base_output_tokens", "gift_output_tokens",
  "byok_allowed", "agents_allowed", "team_allowed", "active"
) VALUES
  ('free', 'Free', 'Full BYOK (Bring Your Own Key) workspace with zero platform token grant.', 0, true, false, 0, 0, 0, 0, true, false, false, true),
  ('starter', 'Starter', '₹649 one-time token pack: 10M input (6M + 4M gift) and 3M output (2M + 1M gift). BYOK always allowed.', 649, true, false, 6000000, 4000000, 2000000, 1000000, true, false, false, true)
ON CONFLICT ("id") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "price_inr" = EXCLUDED."price_inr",
  "one_time" = EXCLUDED."one_time",
  "auto_renew" = EXCLUDED."auto_renew",
  "base_input_tokens" = EXCLUDED."base_input_tokens",
  "gift_input_tokens" = EXCLUDED."gift_input_tokens",
  "base_output_tokens" = EXCLUDED."base_output_tokens",
  "gift_output_tokens" = EXCLUDED."gift_output_tokens",
  "byok_allowed" = EXCLUDED."byok_allowed",
  "agents_allowed" = EXCLUDED."agents_allowed",
  "team_allowed" = EXCLUDED."team_allowed";
