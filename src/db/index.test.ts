import assert from 'node:assert/strict';
import test from 'node:test';

const connectionEnvNames = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'SQL_HOST',
  'SQL_USER',
  'SQL_PASSWORD',
  'SQL_DB_NAME'
] as const;
const originalEnv = new Map(connectionEnvNames.map((name) => [name, process.env[name]]));
for (const name of connectionEnvNames) delete process.env[name];

const { isSqlConfigured } = await import('./index.js');

test('recognizes managed PostgreSQL URLs and complete split credentials', () => {
  try {
    assert.equal(isSqlConfigured(), false);

    process.env.DATABASE_URL = 'postgresql://user:password@db.example.test/app';
    assert.equal(isSqlConfigured(), true);

    delete process.env.DATABASE_URL;
    process.env.POSTGRES_URL = 'postgresql://user:password@db.example.test/app';
    assert.equal(isSqlConfigured(), true);

    delete process.env.POSTGRES_URL;
    process.env.SQL_HOST = 'db.example.test';
    process.env.SQL_USER = 'user';
    process.env.SQL_DB_NAME = 'app';
    assert.equal(isSqlConfigured(), true);

    delete process.env.SQL_USER;
    assert.equal(isSqlConfigured(), false);
  } finally {
    for (const [name, value] of originalEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
