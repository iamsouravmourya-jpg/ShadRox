import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Ensure isolated in-memory test mode before server/repository loads
delete process.env.SQL_HOST;
delete process.env.SQL_USER;
delete process.env.SQL_DB_NAME;
process.env.SESSION_SECRET = 'test-session-secret-for-platform-tests';
process.env.RAZORPAY_SANDBOX_MODE = '1';
process.env.BILLING_SANDBOX_SECRET = 'test-billing-sandbox-secret-for-platform-tests';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test-webhook-secret';

const { startServer } = await import('../server');

function makeStaticDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-platform-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>shadrox</body></html>');
  return dir;
}

function extractSessionCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const first = setCookieHeader.split(';')[0];
  assert.ok(first.startsWith('shadrox_sid='), `Expected shadrox_sid cookie, got ${first}`);
  return first;
}

test.describe('ShadRox Web Platform API & Billing E2E', { concurrency: false }, () => {
  test('public /api/releases & /health work with ZERO authentication', async () => {
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });
    try {
      const health = await fetch(`${handle.origin}/health`);
      assert.equal(health.status, 200);
      const healthJson = (await health.json()) as { status: string; brand: string };
      assert.equal(healthJson.status, 'ok');
      assert.equal(healthJson.brand, 'ShadRox');

      const rel = await fetch(`${handle.origin}/api/releases`);
      assert.equal(rel.status, 200);
      const relJson = (await rel.json()) as {
        loginRequired: boolean;
        artifacts: Array<{ platform: string; url: string }>;
      };
      assert.equal(relJson.loginRequired, false);
      assert.ok(relJson.artifacts.some((a) => a.platform === 'windows'));
      assert.ok(relJson.artifacts.some((a) => a.platform === 'macos'));
      assert.ok(relJson.artifacts.some((a) => a.platform === 'linux'));
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });

  test('auth, Free BYOK entitlement, CSRF, Razorpay ₹649, webhook idempotency, and atomic /usage enforcement', async () => {
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      // 1. CSRF rejects untrusted cross-site Origin
      const csrfFail = await fetch(`${handle.origin}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example.com'
        },
        body: JSON.stringify({
          name: 'Evil',
          email: 'evil@example.com',
          password: 'Password123!'
        })
      });
      assert.equal(csrfFail.status, 403);

      // 2. Signup creates Free BYOK entitlement (0 platform grant, BYOK unlocked)
      const email = `dev_${Date.now()}@shadrox.test`;
      const signupRes = await fetch(`${handle.origin}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: handle.origin
        },
        body: JSON.stringify({
          name: 'Sourav Dev',
          email,
          password: 'StrongPassword123!'
        })
      });
      assert.equal(signupRes.status, 201);
      let cookie = extractSessionCookie(signupRes.headers.get('set-cookie'));
      const signupJson = (await signupRes.json()) as {
        ok: boolean;
        user: { id: string; emailVerified: boolean };
        entitlement: {
          planId: string;
          byokAllowed: boolean;
          agentsAllowed: boolean;
          teamAllowed: boolean;
          inputTotalAllowance: number;
          outputTotalAllowance: number;
        };
        verificationPreviewUrl?: string;
      };
      assert.equal(signupJson.ok, true);
      assert.equal(signupJson.user.emailVerified, false);
      assert.equal(signupJson.entitlement.planId, 'free');
      assert.equal(signupJson.entitlement.byokAllowed, true);
      assert.equal(signupJson.entitlement.agentsAllowed, false);
      assert.equal(signupJson.entitlement.teamAllowed, false);
      assert.equal(signupJson.entitlement.inputTotalAllowance, 0);
      assert.equal(signupJson.entitlement.outputTotalAllowance, 0);

      // 3. Email verification
      assert.ok(signupJson.verificationPreviewUrl, 'Expected dev verificationPreviewUrl');
      const verifyToken = new URL(signupJson.verificationPreviewUrl).searchParams.get('token');
      assert.ok(verifyToken);
      const verifyEmailRes = await fetch(`${handle.origin}/api/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({ token: verifyToken })
      });
      assert.equal(verifyEmailRes.status, 200);
      const verifyEmailJson = (await verifyEmailRes.json()) as { user: { emailVerified: boolean } };
      assert.equal(verifyEmailJson.user.emailVerified, true);

      // 4. Free user cannot meter managed Starter tokens (402)
      const freeUsageRes = await fetch(`${handle.origin}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({ input: 100, output: 50, modelId: 'qwen/qwen3.8-flash' })
      });
      assert.equal(freeUsageRes.status, 402);

      // 5. Desktop API key create + Bearer auth + revoke
      const keyCreateRes = await fetch(`${handle.origin}/api/auth/desktop/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({ name: 'Windows Laptop' })
      });
      assert.equal(keyCreateRes.status, 201);
      const keyCreateJson = (await keyCreateRes.json()) as {
        apiKey: string;
        record: { id: string };
      };
      assert.ok(keyCreateJson.apiKey.startsWith('shx_live_'));

      const bearerMe = await fetch(`${handle.origin}/api/auth/me`, {
        headers: { Authorization: `Bearer ${keyCreateJson.apiKey}` }
      });
      assert.equal(bearerMe.status, 200);
      const bearerMeJson = (await bearerMe.json()) as { authenticated: boolean; user: { email: string } };
      assert.equal(bearerMeJson.authenticated, true);
      assert.equal(bearerMeJson.user.email, email);

      const revokeRes = await fetch(
        `${handle.origin}/api/auth/desktop/keys/${encodeURIComponent(keyCreateJson.record.id)}`,
        {
          method: 'DELETE',
          headers: { Origin: handle.origin, Cookie: cookie }
        }
      );
      assert.equal(revokeRes.status, 200);

      // 6. Razorpay ₹649 One-Time order + HMAC verification upgrades Free -> Starter
      const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: '{}'
      });
      assert.equal(orderRes.status, 200);
      const orderJson = (await orderRes.json()) as {
        amountInr: number;
        orderId: string;
        sandboxVerification: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        };
      };
      assert.equal(orderJson.amountInr, 649);

      const payVerifyRes = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify(orderJson.sandboxVerification)
      });
      assert.equal(payVerifyRes.status, 200);
      const payVerifyJson = (await payVerifyRes.json()) as {
        entitlement: {
          planId: string;
          priceInr: number;
          oneTime: boolean;
          autoRenew: boolean;
          inputBaseAllowance: number;
          inputGiftAllowance: number;
          inputTotalAllowance: number;
          outputBaseAllowance: number;
          outputGiftAllowance: number;
          outputTotalAllowance: number;
          inputRemaining: number;
          outputRemaining: number;
        };
      };
      assert.equal(payVerifyJson.entitlement.planId, 'starter');
      assert.equal(payVerifyJson.entitlement.priceInr, 649);
      assert.equal(payVerifyJson.entitlement.oneTime, true);
      assert.equal(payVerifyJson.entitlement.autoRenew, false);
      assert.equal(payVerifyJson.entitlement.inputBaseAllowance, 6_000_000);
      assert.equal(payVerifyJson.entitlement.inputGiftAllowance, 4_000_000);
      assert.equal(payVerifyJson.entitlement.inputTotalAllowance, 10_000_000);
      assert.equal(payVerifyJson.entitlement.outputBaseAllowance, 2_000_000);
      assert.equal(payVerifyJson.entitlement.outputGiftAllowance, 1_000_000);
      assert.equal(payVerifyJson.entitlement.outputTotalAllowance, 3_000_000);

      // 7. Webhook idempotency: duplicate webhook does NOT double-grant or fail
      const webhookPayload = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: orderJson.sandboxVerification.razorpay_payment_id,
              order_id: orderJson.sandboxVerification.razorpay_order_id,
              amount: 64900,
              currency: 'INR',
              notes: { userId: signupJson.user.id }
            }
          }
        }
      });
      const webhookSig = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
        .update(webhookPayload)
        .digest('hex');

      const webhookDup = await fetch(`${handle.origin}/api/billing/razorpay/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': webhookSig
        },
        body: webhookPayload
      });
      assert.equal(webhookDup.status, 200);
      const webhookDupJson = (await webhookDup.json()) as { ok: boolean; alreadyProcessed: boolean };
      assert.equal(webhookDupJson.ok, true);
      assert.equal(webhookDupJson.alreadyProcessed, true);

      // 8. Model router endpoint (requires an authenticated session)
      const routeRes = await fetch(`${handle.origin}/api/models/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({ prompt: 'Refactor core engine across 6 files', task: 'indexing' })
      });
      assert.equal(routeRes.status, 200);
      const routeJson = (await routeRes.json()) as {
        inputModel: { id: string };
        outputModel: { id: string };
        category: string;
      };
      assert.equal(routeJson.inputModel.id, 'openai/gpt-6-luna');
      assert.equal(routeJson.outputModel.id, 'deepseek/deepseek-v4.1-flash');
      assert.equal(routeJson.category, 'heavy');

      // 9. Atomic usage decrement + cacheRead NOT double-charged + requestId dedupe + 402 exhaustion
      const usage1 = await fetch(`${handle.origin}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({
          input: 1_500_000,
          output: 500_000,
          cacheRead: 750_000,
          cacheWrite: 100_000,
          reasoning: 50_000,
          modelId: 'qwen/qwen3.8-flash',
          requestId: 'req-dedupe-1'
        })
      });
      assert.equal(usage1.status, 200);
      const usage1Json = (await usage1.json()) as {
        entitlement: {
          inputRemaining: number;
          outputRemaining: number;
          cacheReadTotal: number;
        };
      };
      assert.equal(usage1Json.entitlement.inputRemaining, 8_500_000);
      assert.equal(usage1Json.entitlement.outputRemaining, 2_500_000);
      assert.equal(usage1Json.entitlement.cacheReadTotal, 750_000);

      // Replay same requestId -> deduplicated
      const usageReplay = await fetch(`${handle.origin}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({
          input: 1_500_000,
          output: 500_000,
          modelId: 'qwen/qwen3.8-flash',
          requestId: 'req-dedupe-1'
        })
      });
      assert.equal(usageReplay.status, 200);
      const usageReplayJson = (await usageReplay.json()) as {
        deduplicated: boolean;
        entitlement: { inputRemaining: number };
      };
      assert.equal(usageReplayJson.deduplicated, true);
      assert.equal(usageReplayJson.entitlement.inputRemaining, 8_500_000);

      // Drain remaining tokens
      const usageDrain = await fetch(`${handle.origin}/api/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({
          input: 8_500_000,
          output: 2_500_000,
          modelId: 'deepseek/deepseek-v4.1-flash',
          requestId: 'req-drain-2'
        })
      });
      assert.equal(usageDrain.status, 200);
      const usageDrainJson = (await usageDrain.json()) as {
        exhausted: boolean;
        limitReached: boolean;
        message?: string;
        entitlement: { inputRemaining: number; outputRemaining: number };
      };
      assert.equal(usageDrainJson.exhausted, true);
      assert.equal(usageDrainJson.limitReached, true);
      assert.equal(usageDrainJson.message, 'Starter limit reached');
      assert.equal(usageDrainJson.entitlement.inputRemaining, 0);
      assert.equal(usageDrainJson.entitlement.outputRemaining, 0);

      // Next request returns 402 Starter limit reached
      const usageOver = await fetch(`${handle.origin}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: cookie },
        body: JSON.stringify({
          input: 100,
          output: 20,
          modelId: 'qwen/qwen3.8-flash'
        })
      });
      assert.equal(usageOver.status, 402);
      const usageOverJson = (await usageOver.json()) as { error: string; code: string };
      assert.equal(usageOverJson.code, 'STARTER_LIMIT_REACHED');
      assert.equal(usageOverJson.error, 'Starter limit reached');

      // 10. Forgot + Reset password revokes existing session
      const forgotRes = await fetch(`${handle.origin}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ email })
      });
      assert.equal(forgotRes.status, 200);
      const forgotJson = (await forgotRes.json()) as { resetPreviewUrl?: string };
      assert.ok(forgotJson.resetPreviewUrl);
      const resetToken = new URL(forgotJson.resetPreviewUrl).searchParams.get('token');
      assert.ok(resetToken);

      const resetRes = await fetch(`${handle.origin}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ token: resetToken, password: 'NewStrongPassword456!' })
      });
      assert.equal(resetRes.status, 200);

      // Old session cookie should now be unauthenticated
      const meAfterReset = await fetch(`${handle.origin}/api/auth/me`, {
        headers: { Cookie: cookie }
      });
      const meAfterResetJson = (await meAfterReset.json()) as { authenticated: boolean };
      assert.equal(meAfterResetJson.authenticated, false);

      // New password works
      const signinNew = await fetch(`${handle.origin}/api/auth/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ email, password: 'NewStrongPassword456!' })
      });
      assert.equal(signinNew.status, 200);
      cookie = extractSessionCookie(signinNew.headers.get('set-cookie'));
      assert.ok(cookie);
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });
});
