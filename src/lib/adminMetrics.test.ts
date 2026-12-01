import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsv,
  calculateUsageCostInr,
  computeOverviewAnalytics,
  detectSuspiciousActivity,
  sanitizeCsvCell
} from './adminMetrics';
import {
  buildTotpUri,
  generateTotpCode,
  generateTotpSecret,
  getConfiguredAdminEmails,
  isEmailInAdminAllowlist,
  signAdminSecretSessionToken,
  signReadOnlyReviewToken,
  signTwoFactorChallenge,
  verifyAdminSecret,
  verifyAdminSecretSessionToken,
  verifyReadOnlyReviewToken,
  verifyTotpCode,
  verifyTwoFactorChallenge
} from './adminSecurity';

test('calculateUsageCostInr computes accurate input, output, and cached costs', () => {
  const haikuCost = calculateUsageCostInr({
    modelId: 'anthropic/claude-haiku-5.5',
    inputTokens: 1_000_000,
    outputTokens: 0,
    cacheReadTokens: 1_000_000
  });
  // 9.78 + 0.98 = 10.76
  assert.equal(haikuCost, 10.76);

  const deepseekCost = calculateUsageCostInr({
    modelId: 'deepseek/deepseek-v4.1-flash',
    inputTokens: 0,
    outputTokens: 1_000_000,
    cacheReadTokens: 0
  });
  assert.equal(deepseekCost, 117.37);
});

test('computeOverviewAnalytics calculates heavy share %, burn/user, near-limit flags, and suspicious spikes', () => {
  const now = new Date('2026-11-30T10:00:00.000Z');
  const overview = computeOverviewAnalytics({
    now,
    rangeDays: 7,
    burnAlertThresholdInr: 250,
    users: [
      { id: 'u1', email: 'a@test.com', role: 'user', status: 'active', createdAt: now.toISOString(), lastActiveAt: now.toISOString() },
      { id: 'u2', email: 'b@test.com', role: 'user', status: 'active', createdAt: '2026-11-28T10:00:00.000Z', lastActiveAt: '2026-11-28T10:00:00.000Z' },
      { id: 'u3', email: 'c@test.com', role: 'user', status: 'deleted', createdAt: now.toISOString(), lastActiveAt: null }
    ],
    entitlements: [
      {
        id: 'e1',
        userId: 'u1',
        planId: 'starter',
        status: 'active',
        inputBaseAllowance: 6_000_000,
        inputGiftAllowance: 4_000_000,
        inputRemaining: 500_000, // 95% used -> near limit
        outputBaseAllowance: 2_000_000,
        outputGiftAllowance: 1_000_000,
        outputRemaining: 1_500_000,
        limitReached: false,
        purchasedAt: now.toISOString()
      }
    ],
    ledger: [
      {
        id: 'l1',
        userId: 'u1',
        kind: 'usage',
        modelId: 'qwen/qwen3.8-flash',
        role: 'output',
        inputDelta: 0,
        outputDelta: 900_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        costInr: 41.37,
        actorId: null,
        createdAt: now.toISOString()
      },
      {
        id: 'l2',
        userId: 'u1',
        kind: 'usage',
        modelId: 'deepseek/deepseek-v4.1-flash',
        role: 'output',
        inputDelta: 0,
        outputDelta: 100_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        costInr: 11.74,
        actorId: null,
        createdAt: now.toISOString()
      },
      {
        id: 'l3',
        userId: 'u1',
        kind: 'grant',
        modelId: 'admin_manual',
        role: 'admin',
        inputDelta: 25_000_000,
        outputDelta: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        costInr: 0,
        actorId: 'adm1',
        createdAt: now.toISOString()
      }
    ],
    payments: [
      {
        id: 'p1',
        userId: 'u1',
        provider: 'razorpay',
        externalOrderId: 'ord_1',
        externalPaymentId: 'pay_1',
        amountInr: 649,
        status: 'paid',
        signatureVerified: true,
        createdAt: now.toISOString()
      }
    ]
  });

  assert.equal(overview.cards.totalUsers, 2); // soft-deleted excluded
  assert.equal(overview.cards.starterGrants, 1);
  assert.equal(overview.cards.heavyModelPct, 10);
  assert.equal(overview.cards.totalRevenueInr, 649);
  assert.equal(overview.cards.nearLimitCount, 1);
  assert.equal(overview.cards.tokensUsedToday, 1_000_000);
  assert.ok(overview.alerts.some((a) => a.code === 'LARGE_GRANT'));
});

test('detectSuspiciousActivity catches rapid grants and high per-user burn', () => {
  const now = new Date('2026-11-30T10:00:00.000Z');
  const alerts = detectSuspiciousActivity({
    now,
    burnPerStarterUserInr: 310,
    burnAlertThresholdInr: 270,
    ledger: [1, 2, 3].map((i) => ({
      id: `g${i}`,
      userId: 'u1',
      kind: 'grant',
      modelId: 'admin_manual',
      role: 'admin',
      inputDelta: 1_000_000,
      outputDelta: 100_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      costInr: 0,
      actorId: 'adm1',
      createdAt: new Date(now.getTime() - i * 60_000).toISOString()
    })),
    payments: []
  });
  assert.ok(alerts.some((a) => a.code === 'HIGH_PER_USER_BURN'));
  assert.ok(alerts.some((a) => a.code === 'RAPID_GRANTS'));
});

test('sanitizeCsvCell prevents formula injection and formats RFC-4180 CSV cleanly', () => {
  assert.equal(sanitizeCsvCell('=cmd|calc'), "'=cmd|calc");
  assert.equal(sanitizeCsvCell('+1234'), "'+1234");
  assert.equal(sanitizeCsvCell('hello, "world"'), '"hello, ""world"""');
  const csv = buildCsv(['Email', 'Note'], [['a@b.com', '@SUM(A1)']]);
  assert.equal(csv, "Email,Note\na@b.com,'@SUM(A1)");
});

test('TOTP, email OTP challenge, and read-only review tokens sign and verify cleanly', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 16);
  const uri = buildTotpUri({ secret, email: 'admin@shadrox.cyou' });
  assert.ok(uri.startsWith('otpauth://totp/'));

  const nowMs = Date.now();
  const code = generateTotpCode(secret, nowMs);
  assert.equal(verifyTotpCode(secret, code, 1, nowMs), true);
  assert.equal(verifyTotpCode(secret, '000000', 0, nowMs + 90_000), false);

  const challenge = signTwoFactorChallenge({ userId: 'usr_1', code: '482910' });
  assert.equal(verifyTwoFactorChallenge(challenge, 'usr_1', '482910'), true);
  assert.equal(verifyTwoFactorChallenge(challenge, 'usr_2', '482910'), false);
  assert.equal(verifyTwoFactorChallenge(challenge, 'usr_1', '111111'), false);

  const review = signReadOnlyReviewToken({
    issuedByUserId: 'adm_1',
    issuedByEmail: 'admin@shadrox.cyou',
    ttlSeconds: 3600
  });
  assert.ok(review.token.startsWith('shx_rev_'));
  const decoded = verifyReadOnlyReviewToken(review.token);
  assert.ok(decoded);
  assert.equal(decoded?.scope, 'read');
  assert.equal(decoded?.typ, 'admin_review');
  assert.equal(verifyReadOnlyReviewToken(`${review.token}tampered`), null);
});

test('ADMIN_EMAILS allowlist and ADMIN_SECRET session tokens enforce env-only trust and secret rotation', () => {
  const prevEmail = process.env.ADMIN_EMAIL;
  const prevEmails = process.env.ADMIN_EMAILS;
  const prevSecret = process.env.ADMIN_SECRET;

  try {
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_EMAILS;
    delete process.env.ADMIN_SECRET;

    assert.equal(getConfiguredAdminEmails().size, 0);
    assert.equal(isEmailInAdminAllowlist('iamsouravmaurya@gmail.com'), false);
    assert.equal(verifyAdminSecret('anything'), false);

    process.env.ADMIN_EMAILS = 'One@Example.com, two@example.com;three@example.com';
    assert.equal(isEmailInAdminAllowlist('one@example.com'), true);
    assert.equal(isEmailInAdminAllowlist('two@example.com'), true);
    assert.equal(isEmailInAdminAllowlist('three@example.com'), true);
    assert.equal(isEmailInAdminAllowlist('four@example.com'), false);

    process.env.ADMIN_SECRET = 'sec-alpha-123';
    assert.equal(verifyAdminSecret('sec-alpha-123'), true);
    assert.equal(verifyAdminSecret('sec-alpha-999'), false);

    const session = signAdminSecretSessionToken({ subjectId: 'adm_sec', email: 'one@example.com' });
    assert.ok(session.token.startsWith('shx_asec_'));
    assert.ok(verifyAdminSecretSessionToken(session.token));

    // Rotating ADMIN_SECRET invalidates previously issued cookie tokens
    process.env.ADMIN_SECRET = 'sec-beta-456';
    assert.equal(verifyAdminSecretSessionToken(session.token), null);
  } finally {
    if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = prevEmail;
    if (prevEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prevEmails;
    if (prevSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = prevSecret;
  }
});
