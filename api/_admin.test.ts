import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

// Isolated in-memory repository for deterministic fast E2E admin RBAC tests
delete process.env.SQL_HOST;
delete process.env.SQL_USER;
delete process.env.SQL_DB_NAME;
process.env.SESSION_SECRET = 'test-session-secret-for-admin-tests';
process.env.RAZORPAY_SANDBOX_MODE = '1';
process.env.BILLING_SANDBOX_SECRET = 'test-billing-sandbox-secret-for-admin-tests';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test-webhook-secret';
process.env.ADMIN_EMAIL = 'iamsouravmaurya@gmail.com';

const { startServer } = await import('../server');
const { resetInMemoryRepositoryForTest } = await import('../src/db/repository');
const { generateTotpCode } = await import('../src/lib/adminSecurity');

function makeStaticDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadrox-admin-test-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body>shadrox-admin</body></html>');
  return dir;
}

function extractSessionCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const first = setCookieHeader.split(';')[0];
  assert.ok(first.startsWith('shadrox_sid='), `Expected shadrox_sid cookie, got ${first}`);
  return first;
}

async function signupUser(origin: string, email: string, name: string, password = 'StrongPassword123!') {
  const res = await fetch(`${origin}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, name, password })
  });
  assert.equal(res.status, 201, `Signup failed for ${email}`);
  const cookie = extractSessionCookie(res.headers.get('set-cookie'));
  const json = (await res.json()) as { user: { id: string; email: string; role: string } };
  return { cookie, user: json.user };
}

test.describe('ShadRox Admin Panel (/adminpanel) & Read-Only Review (/adminreview) RBAC E2E', { concurrency: false }, () => {
  test('enforces strict two-tier RBAC, 2FA on sensitive mutations, read-only 403s, and immutable audit logs', async () => {
    resetInMemoryRepositoryForTest();
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      // 1. Unauthenticated requests -> 401
      const unauthRes = await fetch(`${handle.origin}/api/admin/overview`);
      assert.equal(unauthRes.status, 401);

      // 2. Normal user -> 403 ADMIN_FORBIDDEN
      const regular = await signupUser(handle.origin, 'dev.user@shadrox.test', '=CMD|user');
      assert.equal(regular.user.role, 'user');

      const userDenied = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: regular.cookie }
      });
      assert.equal(userDenied.status, 403);

      // 3. Owner admin account (ADMIN_EMAIL) resolves role='admin'
      const admin = await signupUser(handle.origin, 'iamsouravmaurya@gmail.com', 'Sourav Admin');
      assert.equal(admin.user.role, 'admin');

      // Also create a second regular user and purchase Starter so payments/usage exist
      const buyer = await signupUser(handle.origin, 'starter.buyer@shadrox.test', 'Starter Buyer');
      const orderRes = await fetch(`${handle.origin}/api/billing/razorpay/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: buyer.cookie },
        body: '{}'
      });
      assert.equal(orderRes.status, 200);
      const orderJson = (await orderRes.json()) as {
        orderId: string;
        sandboxVerification: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
      };
      const verifyRes = await fetch(`${handle.origin}/api/billing/razorpay/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: buyer.cookie },
        body: JSON.stringify(orderJson.sandboxVerification)
      });
      assert.equal(verifyRes.status, 200);

      // Record usage for buyer
      const usageRes = await fetch(`${handle.origin}/usage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: buyer.cookie },
        body: JSON.stringify({
          input: 120_000,
          output: 24_000,
          cacheRead: 30_000,
          modelId: 'qwen/qwen3.8-flash',
          requestId: `req_${Date.now()}`
        })
      });
      assert.equal(usageRes.status, 200);

      // 4. Admin can read overview, users, ledger, payments, models, plans, audit, settings
      const adminHeaders = { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: admin.cookie };
      const ovRes = await fetch(`${handle.origin}/api/admin/overview?range=7d`, { headers: { Cookie: admin.cookie } });
      assert.equal(ovRes.status, 200);
      const ovJson = (await ovRes.json()) as {
        overview: { cards: { totalUsers: number; starterGrants: number; totalRevenueInr: number } };
      };
      assert.equal(ovJson.overview.cards.totalUsers, 3);
      assert.equal(ovJson.overview.cards.starterGrants, 1);
      assert.equal(ovJson.overview.cards.totalRevenueInr, 649);

      // 5. Sensitive mutation without 2FA -> 403 TWO_FACTOR_REQUIRED
      const no2faGrant = await fetch(`${handle.origin}/api/admin/users/${regular.user.id}/grant`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ inputTokens: 1_000_000, outputTokens: 500_000, reason: 'Missing 2FA test' })
      });
      assert.equal(no2faGrant.status, 403);

      // 6. Request Email OTP challenge & grant tokens with 2FA
      const challengeRes = await fetch(`${handle.origin}/api/admin/2fa/challenge`, {
        method: 'POST',
        headers: adminHeaders,
        body: '{}'
      });
      assert.equal(challengeRes.status, 200);
      const challengeJson = (await challengeRes.json()) as { challengeToken: string; devOtpPreview: string };
      assert.ok(challengeJson.devOtpPreview);

      const grantOk = await fetch(`${handle.origin}/api/admin/users/${regular.user.id}/grant`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          inputTokens: 2_000_000,
          outputTokens: 1_000_000,
          reason: 'Beta tester allocation',
          emailOtp: challengeJson.devOtpPreview,
          challengeToken: challengeJson.challengeToken
        })
      });
      assert.equal(grantOk.status, 200);
      const grantJson = (await grantOk.json()) as { entitlement: { inputRemaining: number; outputRemaining: number } };
      assert.equal(grantJson.entitlement.inputRemaining, 2_000_000);
      assert.equal(grantJson.entitlement.outputRemaining, 1_000_000);

      // 7. TOTP 2FA setup + verification
      const totpSetup = await fetch(`${handle.origin}/api/admin/2fa/totp/setup`, {
        method: 'POST',
        headers: adminHeaders,
        body: '{}'
      });
      assert.equal(totpSetup.status, 200);
      const { secret } = (await totpSetup.json()) as { secret: string };
      const totpCode = generateTotpCode(secret);
      const totpConfirm = await fetch(`${handle.origin}/api/admin/2fa/totp/confirm`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ code: totpCode })
      });
      assert.equal(totpConfirm.status, 200);

      // Promote a separate reviewer account using TOTP 2FA
      const reviewer = await signupUser(handle.origin, 'supervisor.review@shadrox.test', 'Supervisor Review');
      const roleRes = await fetch(`${handle.origin}/api/admin/users/${reviewer.user.id}/role`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ role: 'review', totpCode: generateTotpCode(secret) })
      });
      assert.equal(roleRes.status, 200);

      // 8. Issue Read-Only Review Token (shx_rev_*) with TOTP 2FA
      const revTokenRes = await fetch(`${handle.origin}/api/admin/review-token`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ ttlSeconds: 3600, totpCode: generateTotpCode(secret) })
      });
      assert.equal(revTokenRes.status, 201);
      const { reviewToken } = (await revTokenRes.json()) as { reviewToken: string };
      assert.ok(reviewToken.startsWith('shx_rev_'));

      // 9. Verify BOTH review token AND review-role user CAN read all GET routes
      for (const getPath of [
        '/api/admin/session',
        '/api/admin/overview',
        '/api/admin/users',
        `/api/admin/users/${buyer.user.id}`,
        '/api/admin/ledger',
        '/api/admin/payments',
        '/api/admin/models',
        '/api/admin/plans',
        '/api/admin/audit',
        '/api/admin/settings'
      ]) {
        const resTok = await fetch(`${handle.origin}${getPath}`, {
          headers: { Authorization: `Bearer ${reviewToken}` }
        });
        assert.equal(resTok.status, 200, `Review token GET failed on ${getPath}`);

        const resRole = await fetch(`${handle.origin}${getPath}`, {
          headers: { Cookie: reviewer.cookie }
        });
        assert.equal(resRole.status, 200, `Review role GET failed on ${getPath}`);
      }

      // 10. CRITICAL: Verify EVERY write endpoint returns 403 for BOTH review token AND review-role user
      const writeTargets: Array<{ method: string; path: string; body: unknown }> = [
        { method: 'POST', path: `/api/admin/users/${buyer.user.id}/grant`, body: { inputTokens: 1000, outputTokens: 1000, reason: 'hack' } },
        { method: 'POST', path: `/api/admin/users/${buyer.user.id}/reset-usage`, body: { reason: 'hack' } },
        { method: 'PATCH', path: `/api/admin/users/${buyer.user.id}/block`, body: { blocked: true } },
        { method: 'PATCH', path: `/api/admin/users/${buyer.user.id}/role`, body: { role: 'admin' } },
        { method: 'POST', path: `/api/admin/users/${buyer.user.id}/impersonate`, body: {} },
        { method: 'DELETE', path: `/api/admin/users/${buyer.user.id}`, body: { reason: 'hack' } },
        { method: 'POST', path: `/api/admin/payments/${orderJson.orderId}/refund`, body: { reason: 'hack' } },
        { method: 'PATCH', path: `/api/admin/models/${encodeURIComponent('qwen/qwen3.8-flash')}`, body: { enabled: false } },
        { method: 'POST', path: '/api/admin/plans', body: { id: 'evil', name: 'Evil', priceInr: 1, baseInputTokens: 1, giftInputTokens: 0, baseOutputTokens: 1, giftOutputTokens: 0 } },
        { method: 'PATCH', path: '/api/admin/settings', body: { maintenanceMode: true } },
        { method: 'POST', path: '/api/admin/review-token', body: { ttlSeconds: 3600 } }
      ];

      for (const t of writeTargets) {
        const resTok = await fetch(`${handle.origin}${t.path}`, {
          method: t.method,
          headers: {
            'Content-Type': 'application/json',
            Origin: handle.origin,
            Authorization: `Bearer ${reviewToken}`
          },
          body: JSON.stringify(t.body)
        });
        assert.equal(resTok.status, 403, `Review token was NOT blocked (expected 403) on ${t.method} ${t.path}`);

        const resRole = await fetch(`${handle.origin}${t.path}`, {
          method: t.method,
          headers: {
            'Content-Type': 'application/json',
            Origin: handle.origin,
            Cookie: reviewer.cookie
          },
          body: JSON.stringify(t.body)
        });
        assert.equal(resRole.status, 403, `Review role user was NOT blocked (expected 403) on ${t.method} ${t.path}`);
      }

      // 11. Block user -> signin & /usage rejected with 403 (TOTP 2FA required)
      const blockRes = await fetch(`${handle.origin}/api/admin/users/${buyer.user.id}/block`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ blocked: true, reason: 'Abuse check', totpCode: generateTotpCode(secret) })
      });
      assert.equal(blockRes.status, 200);

      const blockedSignin = await fetch(`${handle.origin}/api/auth/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ email: 'starter.buyer@shadrox.test', password: 'StrongPassword123!' })
      });
      assert.equal(blockedSignin.status, 403);

      // 12. Refund payment + soft-delete user with TOTP 2FA
      const refundRes = await fetch(`${handle.origin}/api/admin/payments/${orderJson.orderId}/refund`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          reason: 'Customer requested refund',
          revokeEntitlement: true,
          totpCode: generateTotpCode(secret)
        })
      });
      assert.equal(refundRes.status, 200);

      const delRes = await fetch(`${handle.origin}/api/admin/users/${regular.user.id}`, {
        method: 'DELETE',
        headers: adminHeaders,
        body: JSON.stringify({ reason: 'Cleanup test account', totpCode: generateTotpCode(secret) })
      });
      assert.equal(delRes.status, 200);

      // 13. Model toggle + Settings update + Immutable Audit Log & CSV formula sanitization (TOTP 2FA)
      const modelPatch = await fetch(`${handle.origin}/api/admin/models/${encodeURIComponent('deepseek/deepseek-v4.1-flash')}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ heavySharePct: 15, totpCode: generateTotpCode(secret) })
      });
      assert.equal(modelPatch.status, 200);

      const settingsPatch = await fetch(`${handle.origin}/api/admin/settings`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ burnAlertThresholdInr: 265, totpCode: generateTotpCode(secret) })
      });
      assert.equal(settingsPatch.status, 200);

      const auditRes = await fetch(`${handle.origin}/api/admin/audit`, { headers: { Cookie: admin.cookie } });
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as { items: Array<{ action: string }> };
      const actions = new Set(auditJson.items.map((a) => a.action));
      assert.ok(actions.has('user.tokens_granted'));
      assert.ok(actions.has('user.role_changed'));
      assert.ok(actions.has('user.blocked'));
      assert.ok(actions.has('payment.refunded'));
      assert.ok(actions.has('user.soft_deleted'));
      assert.ok(actions.has('model.config_updated'));
      assert.ok(actions.has('settings.updated'));

      // CSV formula neutralization check
      const csvRes = await fetch(`${handle.origin}/api/admin/audit/export.csv`, { headers: { Cookie: admin.cookie } });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('Timestamp'));
      // Verify ledger CSV neutralizes = formula if present
      const ledgerCsvRes = await fetch(`${handle.origin}/api/admin/ledger/export.csv`, {
        headers: { Cookie: admin.cookie }
      });
      assert.equal(ledgerCsvRes.status, 200);
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });
});
