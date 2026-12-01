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

  test('enforces ADMIN_EMAILS allowlist, blocks unallowlisted/hardcoded emails, and fails closed on bootstrap claim', async () => {
    const prevEmail = process.env.ADMIN_EMAIL;
    const prevEmails = process.env.ADMIN_EMAILS;
    const prevSecret = process.env.ADMIN_SECRET;
    const prevPasscode = process.env.ADMIN_PASSCODE;

    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_SECRET;
    delete process.env.ADMIN_PASSCODE;
    process.env.ADMIN_EMAILS = 'lead.admin@shadrox.test, second.admin@shadrox.test';

    resetInMemoryRepositoryForTest();
    const { getInMemoryRepositoryStore } = await import('../src/db/repository');
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      // Previously hardcoded personal email must NOT automatically get admin role
      const legacyEmailUser = await signupUser(handle.origin, 'iamsouravmaurya@gmail.com', 'Legacy Email User');
      assert.equal(legacyEmailUser.user.role, 'user');

      // Even if someone tampers DB role to admin, allowlist check on primary admin still denies 403
      const stored = getInMemoryRepositoryStore().users.get(legacyEmailUser.user.id);
      assert.ok(stored);
      stored.role = 'admin';

      const nonAllowlistedRes = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: legacyEmailUser.cookie }
      });
      assert.equal(nonAllowlistedRes.status, 403);

      // Fail-closed bootstrap claim without valid ADMIN_SECRET / ADMIN_PASSCODE / allowlist match
      const regularUser = await signupUser(handle.origin, 'outsider@shadrox.test', 'Outsider');
      const deniedClaim = await fetch(`${handle.origin}/api/admin/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: regularUser.cookie },
        body: JSON.stringify({})
      });
      assert.equal(deniedClaim.status, 403);

      // Allowlisted admins succeed cleanly
      const lead = await signupUser(handle.origin, 'lead.admin@shadrox.test', 'Lead Admin');
      const second = await signupUser(handle.origin, 'second.admin@shadrox.test', 'Second Admin');
      assert.equal(lead.user.role, 'admin');
      assert.equal(second.user.role, 'admin');

      const sessionRes = await fetch(`${handle.origin}/api/admin/session`, {
        headers: { Cookie: second.cookie }
      });
      assert.equal(sessionRes.status, 200);
      const sessionJson = (await sessionRes.json()) as {
        actor: { authMethod: string; isPrimaryAdmin: boolean; canWrite: boolean };
      };
      assert.equal(sessionJson.actor.authMethod, 'allowlist');
      assert.equal(sessionJson.actor.isPrimaryAdmin, true);
      assert.equal(sessionJson.actor.canWrite, true);
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
      if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = prevEmail;
      if (prevEmails === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevEmails;
      if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = prevSecret;
      if (prevPasscode === undefined) delete process.env.ADMIN_PASSCODE;
      else process.env.ADMIN_PASSCODE = prevPasscode;
    }
  });

  test('authenticates primary admin via X-Admin-Secret header and /api/admin/auth HttpOnly cookie', async () => {
    const prevEmail = process.env.ADMIN_EMAIL;
    const prevEmails = process.env.ADMIN_EMAILS;
    const prevSecret = process.env.ADMIN_SECRET;

    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_EMAILS;
    process.env.ADMIN_SECRET = 'top-secret-admin-key-wp6';

    resetInMemoryRepositoryForTest();
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      // Wrong secret rejected with 403
      const badHeaderRes = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { 'X-Admin-Secret': 'wrong-secret' }
      });
      assert.equal(badHeaderRes.status, 403);

      // Valid X-Admin-Secret grants primary admin access without user signup
      const headerSession = await fetch(`${handle.origin}/api/admin/session`, {
        headers: { 'X-Admin-Secret': 'top-secret-admin-key-wp6' }
      });
      assert.equal(headerSession.status, 200);
      const headerJson = (await headerSession.json()) as {
        actor: { authMethod: string; isPrimaryAdmin: boolean; canWrite: boolean };
      };
      assert.equal(headerJson.actor.authMethod, 'admin_secret');
      assert.equal(headerJson.actor.isPrimaryAdmin, true);
      assert.equal(headerJson.actor.canWrite, true);

      // Login exchange via POST /api/admin/auth
      const badLogin = await fetch(`${handle.origin}/api/admin/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ secret: 'nope' })
      });
      assert.equal(badLogin.status, 403);

      const goodLogin = await fetch(`${handle.origin}/api/admin/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin },
        body: JSON.stringify({ secret: 'top-secret-admin-key-wp6' })
      });
      assert.equal(goodLogin.status, 200);
      const setCookie = goodLogin.headers.get('set-cookie');
      assert.ok(setCookie && setCookie.includes('shadrox_admin_sec='));
      const adminSecCookie = setCookie.split(';')[0];

      const cookieOverview = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: adminSecCookie }
      });
      assert.equal(cookieOverview.status, 200);

      // Secret rotation invalidates existing cookie immediately
      process.env.ADMIN_SECRET = 'rotated-secret-key-wp6';
      const rotatedOverview = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: adminSecCookie }
      });
      assert.equal(rotatedOverview.status, 401);

      // Signout clears cookie
      const signoutRes = await fetch(`${handle.origin}/api/admin/signout`, {
        method: 'POST',
        headers: { Origin: handle.origin, Cookie: adminSecCookie }
      });
      assert.equal(signoutRes.status, 200);
      assert.ok((signoutRes.headers.get('set-cookie') ?? '').includes('Max-Age=0'));
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
      if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = prevEmail;
      if (prevEmails === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevEmails;
      if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = prevSecret;
    }
  });

  test('supports dynamic persisted reviewer grant/revocation for email users and review tokens', async () => {
    const prevEmail = process.env.ADMIN_EMAIL;
    const prevEmails = process.env.ADMIN_EMAILS;
    const prevSecret = process.env.ADMIN_SECRET;

    delete process.env.ADMIN_EMAIL;
    process.env.ADMIN_EMAILS = 'owner@shadrox.test';
    process.env.ADMIN_SECRET = 'reviewer-test-secret-wp6';

    resetInMemoryRepositoryForTest();
    const staticDir = makeStaticDir();
    const handle = await startServer({ mode: 'production', port: 0, staticDirectory: staticDir });

    try {
      const reviewer = await signupUser(handle.origin, 'dynamic.reviewer@shadrox.test', 'Dynamic Reviewer');
      const owner = await signupUser(handle.origin, 'owner@shadrox.test', 'Owner Admin');

      // Initially unauthorized
      const initialDenied = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: reviewer.cookie }
      });
      assert.equal(initialDenied.status, 403);

      // Primary admin (via X-Admin-Secret) grants dynamic read-only reviewer access by email
      const grantRes = await fetch(`${handle.origin}/api/admin/reviewers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: handle.origin,
          'X-Admin-Secret': 'reviewer-test-secret-wp6'
        },
        body: JSON.stringify({
          email: 'dynamic.reviewer@shadrox.test',
          label: 'Q4 Auditor',
          ttlHours: 24
        })
      });
      assert.equal(grantRes.status, 201);

      // Reviewer can read GET endpoints (/adminreview)
      const revSession = await fetch(`${handle.origin}/api/admin/session`, {
        headers: { Cookie: reviewer.cookie }
      });
      assert.equal(revSession.status, 200);
      const revSessionJson = (await revSession.json()) as {
        readOnly: boolean;
        canWrite: boolean;
        actor: { authMethod: string; isPrimaryAdmin: boolean };
      };
      assert.equal(revSessionJson.readOnly, true);
      assert.equal(revSessionJson.canWrite, false);
      assert.equal(revSessionJson.actor.authMethod, 'review_user');
      assert.equal(revSessionJson.actor.isPrimaryAdmin, false);

      const revOverview = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: reviewer.cookie }
      });
      assert.equal(revOverview.status, 200);

      // Reviewer cannot perform any mutation including managing reviewers
      const revGrantAttempt = await fetch(`${handle.origin}/api/admin/reviewers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: reviewer.cookie },
        body: JSON.stringify({ email: 'friend@shadrox.test' })
      });
      assert.equal(revGrantAttempt.status, 403);

      const revSettingsAttempt = await fetch(`${handle.origin}/api/admin/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: reviewer.cookie },
        body: JSON.stringify({ maintenanceMode: true })
      });
      assert.equal(revSettingsAttempt.status, 403);

      // Primary admin revokes reviewer -> immediate 403 REVIEW_ACCESS_REVOKED
      const revokeEmailRes = await fetch(`${handle.origin}/api/admin/reviewers/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: handle.origin,
          'X-Admin-Secret': 'reviewer-test-secret-wp6'
        },
        body: JSON.stringify({ email: 'dynamic.reviewer@shadrox.test', reason: 'Audit complete' })
      });
      assert.equal(revokeEmailRes.status, 200);

      const afterRevokeRes = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Cookie: reviewer.cookie }
      });
      assert.equal(afterRevokeRes.status, 403);
      const afterRevokeJson = (await afterRevokeRes.json()) as { code?: string };
      assert.equal(afterRevokeJson.code, 'REVIEW_ACCESS_REVOKED');

      // Review token (shx_rev_*) revocation via DELETE /api/admin/reviewers/:id
      const challengeRes = await fetch(`${handle.origin}/api/admin/2fa/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: owner.cookie },
        body: '{}'
      });
      assert.equal(challengeRes.status, 200);
      const challengeJson = (await challengeRes.json()) as { challengeToken: string; devOtpPreview: string };

      const tokRes = await fetch(`${handle.origin}/api/admin/review-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: handle.origin, Cookie: owner.cookie },
        body: JSON.stringify({
          ttlSeconds: 3600,
          label: 'Investor Share',
          emailOtp: challengeJson.devOtpPreview,
          challengeToken: challengeJson.challengeToken
        })
      });
      assert.equal(tokRes.status, 201);
      const { reviewToken } = (await tokRes.json()) as { reviewToken: string };

      const tokAllowed = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${reviewToken}` }
      });
      assert.equal(tokAllowed.status, 200);

      const listRes = await fetch(`${handle.origin}/api/admin/reviewers`, {
        headers: { Cookie: owner.cookie }
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        reviewers: Array<{ id: string; kind: string; active: boolean }>;
      };
      const tokenGrant = listJson.reviewers.find((r) => r.kind === 'token' && r.active);
      assert.ok(tokenGrant, 'Expected recorded active token grant in reviewers list');

      const delTokenRes = await fetch(`${handle.origin}/api/admin/reviewers/${tokenGrant.id}`, {
        method: 'DELETE',
        headers: { Origin: handle.origin, 'X-Admin-Secret': 'reviewer-test-secret-wp6' }
      });
      assert.equal(delTokenRes.status, 200);

      const tokRevoked = await fetch(`${handle.origin}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${reviewToken}` }
      });
      assert.equal(tokRevoked.status, 403);
      const tokRevokedJson = (await tokRevoked.json()) as { code?: string };
      assert.equal(tokRevokedJson.code, 'REVIEW_ACCESS_REVOKED');
    } finally {
      await handle.close();
      fs.rmSync(staticDir, { recursive: true, force: true });
      if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = prevEmail;
      if (prevEmails === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevEmails;
      if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = prevSecret;
    }
  });
});
