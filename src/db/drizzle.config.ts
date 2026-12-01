import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env.SQL_HOST;
const sqlDbName = process.env.SQL_DB_NAME;
const user = process.env.SQL_ADMIN_USER;
const password = process.env.SQL_ADMIN_PASSWORD;
const connectionString = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim();

if (!connectionString) {
  if (!sqlHost) {
    throw new Error('Set DATABASE_URL or SQL_HOST in environment variables.');
  }
  if (!sqlDbName) {
    throw new Error('SQL_DB_NAME must be set in environment variables.');
  }
  if (!user) {
    throw new Error('SQL_ADMIN_USER must be set in environment variables.');
  }
  if (!password) {
    throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');
  }
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  // Keep the Supabase-owned profiles table outside Drizzle's sync scope.
  tablesFilter: [
    'users',
    'accounts',
    'sessions',
    'verification_tokens',
    'plans',
    'entitlements',
    'payment_orders',
    'token_usages',
    'token_ledger',
    'audit_logs',
    'model_configs',
    'feature_flags',
    'api_keys'
  ],
  dbCredentials: connectionString
    ? { url: connectionString }
    : {
        host: sqlHost!,
        user: user!,
        password: password!,
        database: sqlDbName!,
        ssl: false
      },
  verbose: true
});
