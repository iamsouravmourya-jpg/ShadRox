import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';

import {
  API_ROUTES,
  dispatchApiRoute,
  matchApiRoute,
  mountApiRoutes,
  type ExpressRouteCallback,
  type ExpressRouteRegistrar
} from './_routes.ts';
import handler from './index.ts';
import type { ApiRequest, ApiResponse } from './_http.ts';
import { startServer } from '../server.ts';

function makeStaticDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-routes-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>ok</body></html>');
  return dir;
}

function makeMockRequest(method: string, url: string, body = ''): ApiRequest {
  const stream = Readable.from(body ? [Buffer.from(body, 'utf8')] : []) as unknown as ApiRequest;
  stream.method = method;
  stream.url = url;
  stream.headers = { host: '127.0.0.1' };
  return stream;
}

function makeMockResponse(): { res: ApiResponse; readBody: () => string } {
  const chunks: Buffer[] = [];
  const headers = new Map<string, string>();
  const writable = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    }
  }) as unknown as ApiResponse;

  writable.statusCode = 200;
  writable.setHeader = ((name: string, value: string | number | readonly string[]) => {
    headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(',') : String(value));
    return writable;
  }) as ApiResponse['setHeader'];
  writable.getHeader = ((name: string) => headers.get(name.toLowerCase())) as ApiResponse['getHeader'];

  return {
    res: writable,
    readBody: () => Buffer.concat(chunks).toString('utf8')
  };
}

test('API_ROUTES defines unique canonical method+path pairs and covers all API surfaces', () => {
  const seen = new Set<string>();
  for (const route of API_ROUTES) {
    assert.ok(route.path.startsWith('/api/'), `expected /api/ prefix on ${route.path}`);
    assert.equal(typeof route.handler, 'function');
    const key = `${route.method} ${route.path}`;
    assert.equal(seen.has(key), false, `duplicate route entry: ${key}`);
    seen.add(key);
  }

  for (const required of [
    'GET /api/health',
    'GET /api/releases',
    'POST /api/auth/signin',
    'DELETE /api/auth/desktop/keys/:id',
    'GET /api/entitlement',
    'POST /api/billing/razorpay/webhook',
    'POST /api/usage',
    'POST /api/models/route',
    'GET /api/admin/overview',
    'POST /api/admin/payments/:orderId/refund',
    'PATCH /api/admin/plans/:id',
    'POST /api/byok/validate',
    'POST /api/ai/chat',
    'POST /api/prompt/refine',
    'POST /api/github/push'
  ]) {
    assert.equal(seen.has(required), true, `missing expected route: ${required}`);
  }
});

test('matchApiRoute extracts decoded params and respects Express-only aliases', () => {
  const userGrant = matchApiRoute('POST', '/api/admin/users/usr%20123/grant');
  assert.ok(userGrant);
  assert.equal(userGrant.route.path, '/api/admin/users/:id/grant');
  assert.deepEqual(userGrant.params, { id: 'usr 123' });

  const refund = matchApiRoute('post', '/api/admin/payments/order_99/refund');
  assert.ok(refund);
  assert.equal(refund.route.path, '/api/admin/payments/:orderId/refund');
  assert.deepEqual(refund.params, { orderId: 'order_99' });

  assert.equal(matchApiRoute('GET', '/api/admin/users/usr_1/grant'), null);
  assert.equal(matchApiRoute('GET', '/health'), null);
  assert.equal(matchApiRoute('POST', '/usage'), null);

  const healthAlias = matchApiRoute('GET', '/health', { includeExpressAliases: true });
  assert.ok(healthAlias);
  assert.equal(healthAlias.path, '/health');

  const usageAlias = matchApiRoute('POST', '/usage', { includeExpressAliases: true });
  assert.ok(usageAlias);
  assert.equal(usageAlias.path, '/usage');
});

test('mountApiRoutes registers every canonical route and alias on Express', () => {
  const registered: Array<{ method: string; path: string }> = [];
  const record = (method: string) => (routePath: string, _cb: ExpressRouteCallback) => {
    registered.push({ method, path: routePath });
  };

  const fakeApp: ExpressRouteRegistrar = {
    get: record('GET'),
    post: record('POST'),
    patch: record('PATCH'),
    put: record('PUT'),
    delete: record('DELETE')
  };

  mountApiRoutes(fakeApp);

  const expectedCount = API_ROUTES.reduce(
    (sum, route) => sum + 1 + (route.expressAliases?.length ?? 0),
    0
  );
  assert.equal(registered.length, expectedCount);
  assert.ok(registered.some((entry) => entry.method === 'GET' && entry.path === '/health'));
  assert.ok(registered.some((entry) => entry.method === 'POST' && entry.path === '/usage'));
});

test('serverless catch-all handler dispatches via shared table and returns 404 for unknown routes', async () => {
  const healthReq = makeMockRequest('GET', '/api/index?__api_path=api/health');
  const healthMock = makeMockResponse();
  await handler(healthReq, healthMock.res);
  assert.equal(healthMock.res.statusCode, 200);
  const parsedHealth = JSON.parse(healthMock.readBody()) as { status: string; brand: string };
  assert.equal(parsedHealth.status, 'ok');
  assert.equal(parsedHealth.brand, 'ShadRox');

  const missingReq = makeMockRequest('GET', '/api/does-not-exist');
  const missingMock = makeMockResponse();
  await handler(missingReq, missingMock.res);
  assert.equal(missingMock.res.statusCode, 404);
  assert.deepEqual(JSON.parse(missingMock.readBody()), { error: 'Not found.' });

  const handled = await dispatchApiRoute(makeMockRequest('GET', '/health'), makeMockResponse().res);
  assert.equal(handled, false);
});

test('startServer exposes parity routes mounted from shared table', { concurrency: false }, async () => {
  const previousLocalBackend = process.env.SHADROX_LOCAL_BACKEND;
  const staticDir = makeStaticDir();
  const srv = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });
  try {
    const [rootHealth, apiHealth] = await Promise.all([
      fetch(`${srv.origin}/health`),
      fetch(`${srv.origin}/api/health`)
    ]);
    assert.equal(rootHealth.status, 200);
    assert.equal(apiHealth.status, 200);
    const rootJson = (await rootHealth.json()) as { brand: string };
    const apiJson = (await apiHealth.json()) as { brand: string };
    assert.equal(rootJson.brand, 'ShadRox');
    assert.equal(apiJson.brand, 'ShadRox');
  } finally {
    await srv.close();
    fs.rmSync(staticDir, { recursive: true, force: true });
    if (previousLocalBackend === undefined) delete process.env.SHADROX_LOCAL_BACKEND;
    else process.env.SHADROX_LOCAL_BACKEND = previousLocalBackend;
  }
});
