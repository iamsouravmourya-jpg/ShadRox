import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

delete process.env.SQL_HOST;
delete process.env.SQL_USER;
delete process.env.SQL_DB_NAME;
process.env.SESSION_SECRET = 'test-session-secret-for-billing-sandbox';

const { startServer } = await import('../server');
const { resetInMemoryRepositoryForTest } = await import('../src/db/repository');
const { getFeatureFlagsSettings } = await import('../src/db/adminRepository');

function makeStaticDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-billing-sandbox-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>shadrox</body></html>');
  return dir;
}

function extractSessionCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  return setCookieHeader.split(';')[0];
}

async function signupUser(origin: string, email: string) {
  const res = await fetch(`${origin}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ name: 'Billing Tester', email, password: 'StrongPassword123!' })
  });
  assert.equal(res.status, 201);
  const cookie = extractSessionCookie(res.headers.get('set-cookie'));
  const json = (await res.json()) as { user: { id: string } };
  return { cookie, userId: json.user.id };
}

async function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>
): Promise<void> {
  const prev = new Map<string, string | undefined>();
  for (const [key, val] of Object.entries(overrides)) {
    prev.set(key, process.env[key]);
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  try {
    await fn();
  } finally {
    for (const [key, val] of prev.entries()) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

test.describe('WP-3: Billing sandbox secret & production guard', { concurrency: false }, () => {
  test('production blocks sandbox order, verify, webhook, and reports sandboxMode=false even when BILLING_SANDBOX_SECRET is set', async () => {
    resetInMemoryRepositoryForTest();
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      const { cookie, userId } = await signupUser(handle.origin, 'prod.block@shadrox.test');

      await withEnv(
        {
          NODE_ENV: 'production',
          RAZORPAY_SANDBOX_MODE: '1',
          BILLING_SANDBOX_SECRET: 'should-never-work-in-prod',
          RAZORPAY_WEBHOOK_SECRET: 'prod-webhook-secret',
          RAZORPAY_KEY_ID: undefined,
          RAZORPAY_KEY_SECRET: undefined
        },
        async () => {
          const settings = await getFeatureFlagsSettings();
          assert.equal(settings.billingStatus.sandboxMode, false);

          const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: handle.origin,
              Cookie: cookie,
              'x-billing-sandbox-secret': 'should-never-work-in-prod'
            },
            body: '{}'
          });
          assert.equal(orderRes.status, 403);
          const orderJson = (await orderRes.json()) as { code: string };
          assert.equal(orderJson.code, 'SANDBOX_DISABLED');

          const fakeOrderId = 'order_sandbox_deadbeef12345678';
          const fakePaymentId = 'pay_sandbox_deadbeef12345678';
          const fakeSig = crypto
            .createHmac('sha256', 'should-never-work-in-prod')
            .update(`${fakeOrderId}|${fakePaymentId}`)
            .digest('hex');

          const verifyRes = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
            body: JSON.stringify({
              razorpay_order_id: fakeOrderId,
              razorpay_payment_id: fakePaymentId,
              razorpay_signature: fakeSig
            })
          });
          assert.equal(verifyRes.status, 403);
          assert.equal(((await verifyRes.json()) as { code: string }).code, 'SANDBOX_DISABLED');

          const webhookBody = JSON.stringify({
            event: 'payment.captured',
            payload: {
              payment: {
                entity: {
                  id: fakePaymentId,
                  order_id: fakeOrderId,
                  amount: 64900,
                  currency: 'INR',
                  notes: { userId }
                }
              }
            }
          });
          const webhookSig = crypto
            .createHmac('sha256', 'prod-webhook-secret')
            .update(webhookBody)
            .digest('hex');
          const webhookRes = await fetch(`${handle.origin}/api/billing/razorpay/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': webhookSig },
            body: webhookBody
          });
          assert.equal(webhookRes.status, 403);
          assert.equal(((await webhookRes.json()) as { code: string }).code, 'SANDBOX_DISABLED');
        }
      );

      // Hosted prod flag blocks sandbox even when NODE_ENV !== 'production'
      await withEnv(
        {
          NODE_ENV: 'development',
          SHADROX_HOSTED_PROD: '1',
          RAZORPAY_SANDBOX_MODE: '1',
          BILLING_SANDBOX_SECRET: 'staging-secret-ignored-on-hosted-prod'
        },
        async () => {
          const settings = await getFeatureFlagsSettings();
          assert.equal(settings.billingStatus.sandboxMode, false);

          const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
            body: '{}'
          });
          assert.equal(orderRes.status, 403);
          assert.equal(((await orderRes.json()) as { code: string }).code, 'SANDBOX_DISABLED');
        }
      );
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });

  test('non-prod rejects missing BILLING_SANDBOX_SECRET and mismatched secrets (no hardcoded fallback)', async () => {
    resetInMemoryRepositoryForTest();
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      const { cookie, userId } = await signupUser(handle.origin, 'nonprod.checks@shadrox.test');

      // 1. Missing BILLING_SANDBOX_SECRET in non-prod -> rejected everywhere, sandboxMode=false
      await withEnv(
        {
          NODE_ENV: 'test',
          VERCEL_ENV: undefined,
          SHADROX_HOSTED_PROD: undefined,
          RAZORPAY_SANDBOX_MODE: '1',
          BILLING_SANDBOX_SECRET: undefined,
          RAZORPAY_WEBHOOK_SECRET: 'whsec_test_only',
          RAZORPAY_KEY_ID: undefined,
          RAZORPAY_KEY_SECRET: undefined
        },
        async () => {
          const settings = await getFeatureFlagsSettings();
          assert.equal(settings.billingStatus.sandboxMode, false);

          const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
            body: '{}'
          });
          assert.equal(orderRes.status, 403);
          assert.equal(((await orderRes.json()) as { code: string }).code, 'SANDBOX_SECRET_MISSING');

          // Old hardcoded secret or SESSION_SECRET must NEVER verify sandbox payments
          const orderId = 'order_sandbox_1111222233334444';
          const paymentId = 'pay_sandbox_1111222233334444';
          for (const legacySecret of ['shadrox-dev-sandbox-secret', process.env.SESSION_SECRET!]) {
            const sig = crypto.createHmac('sha256', legacySecret).update(`${orderId}|${paymentId}`).digest('hex');
            const verifyRes = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
              body: JSON.stringify({
                razorpay_order_id: orderId,
                razorpay_payment_id: paymentId,
                razorpay_signature: sig
              })
            });
            assert.equal(verifyRes.status, 403);
            assert.equal(((await verifyRes.json()) as { code: string }).code, 'SANDBOX_SECRET_MISSING');
          }

          // Sandbox webhook must also fail if BILLING_SANDBOX_SECRET is missing
          const webhookBody = JSON.stringify({
            event: 'payment.captured',
            payload: { payment: { entity: { id: paymentId, order_id: orderId, amount: 64900, notes: { userId } } } }
          });
          const webhookSig = crypto.createHmac('sha256', 'whsec_test_only').update(webhookBody).digest('hex');
          const webhookRes = await fetch(`${handle.origin}/api/billing/razorpay/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': webhookSig },
            body: webhookBody
          });
          assert.equal(webhookRes.status, 403);
          assert.equal(((await webhookRes.json()) as { code: string }).code, 'SANDBOX_SECRET_MISSING');
        }
      );

      // 2. Mismatched secret header / wrong HMAC secret in non-prod -> rejected
      await withEnv(
        {
          NODE_ENV: 'test',
          VERCEL_ENV: undefined,
          SHADROX_HOSTED_PROD: undefined,
          RAZORPAY_SANDBOX_MODE: '1',
          BILLING_SANDBOX_SECRET: 'explicit-staging-sandbox-secret',
          RAZORPAY_WEBHOOK_SECRET: undefined,
          RAZORPAY_KEY_ID: undefined,
          RAZORPAY_KEY_SECRET: undefined
        },
        async () => {
          const settings = await getFeatureFlagsSettings();
          assert.equal(settings.billingStatus.sandboxMode, true);

          const badHeaderOrder = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: handle.origin,
              Cookie: cookie,
              'x-billing-sandbox-secret': 'wrong-secret'
            },
            body: '{}'
          });
          assert.equal(badHeaderOrder.status, 403);
          assert.equal(((await badHeaderOrder.json()) as { code: string }).code, 'INVALID_SANDBOX_SECRET');

          // Valid order creation with explicit BILLING_SANDBOX_SECRET
          const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: handle.origin,
              Cookie: cookie,
              'x-billing-sandbox-secret': 'explicit-staging-sandbox-secret'
            },
            body: '{}'
          });
          assert.equal(orderRes.status, 200);
          const orderJson = (await orderRes.json()) as {
            sandboxVerification: {
              razorpay_order_id: string;
              razorpay_payment_id: string;
              razorpay_signature: string;
            };
          };

          // Signature computed with old fallback or wrong secret must fail with 400
          const badSig = crypto
            .createHmac('sha256', 'shadrox-dev-sandbox-secret')
            .update(`${orderJson.sandboxVerification.razorpay_order_id}|${orderJson.sandboxVerification.razorpay_payment_id}`)
            .digest('hex');
          const verifyBadSig = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
            body: JSON.stringify({
              razorpay_order_id: orderJson.sandboxVerification.razorpay_order_id,
              razorpay_payment_id: orderJson.sandboxVerification.razorpay_payment_id,
              razorpay_signature: badSig
            })
          });
          assert.equal(verifyBadSig.status, 400);

          // Mismatched header secret on verify must fail with 403
          const verifyBadHeader = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: handle.origin,
              Cookie: cookie,
              'x-billing-sandbox-secret': 'wrong-secret'
            },
            body: JSON.stringify(orderJson.sandboxVerification)
          });
          assert.equal(verifyBadHeader.status, 403);

          // Create desktop key and confirm Starter upgrade is reflected in desktop /api/entitlement after valid sandbox checkout
          const keyRes = await fetch(`${handle.origin}/api/auth/desktop/keys`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
            body: JSON.stringify({ name: 'Desktop Sandbox Test' })
          });
          assert.equal(keyRes.status, 201);
          const { apiKey } = (await keyRes.json()) as { apiKey: string };

          // Complete checkout via sandbox webhook signed with BILLING_SANDBOX_SECRET
          const webhookBody = JSON.stringify({
            event: 'payment.captured',
            payload: {
              payment: {
                entity: {
                  id: orderJson.sandboxVerification.razorpay_payment_id,
                  order_id: orderJson.sandboxVerification.razorpay_order_id,
                  amount: 64900,
                  currency: 'INR',
                  notes: { userId }
                }
              }
            }
          });
          const webhookSig = crypto
            .createHmac('sha256', 'explicit-staging-sandbox-secret')
            .update(webhookBody)
            .digest('hex');
          const webhookOk = await fetch(`${handle.origin}/api/billing/razorpay/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': webhookSig },
            body: webhookBody
          });
          assert.equal(webhookOk.status, 200);

          // Desktop app polls /api/entitlement with its Bearer token -> sees Starter active
          const desktopEnt = await fetch(`${handle.origin}/api/entitlement`, {
            headers: { Authorization: `Bearer ${apiKey}` }
          });
          assert.equal(desktopEnt.status, 200);
          const desktopJson = (await desktopEnt.json()) as {
            entitlement: { planId: string; inputTotalAllowance: number; outputTotalAllowance: number };
          };
          assert.equal(desktopJson.entitlement.planId, 'starter');
          assert.equal(desktopJson.entitlement.inputTotalAllowance, 10_000_000);
          assert.equal(desktopJson.entitlement.outputTotalAllowance, 3_000_000);
        }
      );
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });
});
