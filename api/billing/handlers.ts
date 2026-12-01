import crypto from 'node:crypto';
import { z } from 'zod';
import type { ApiRequest, ApiResponse } from '../_http.js';
import { readJsonBody, sendError, sendIfRejected, sendJson } from '../_http.js';
import { BODY_LIMITS } from '../_validate.js';
import {
  checkRateLimit,
  getBillingSandboxSecret,
  getClientIp,
  isBillingSandboxEnabled,
  isHostedProduction,
  logEvent,
  timingSafeEqualStrings,
  verifyHmacSha256Hex
} from '../_security.ts';
import {
  activateStarterFromPayment,
  createPaymentOrder,
  getUserEntitlementSummary
} from '../../src/db/repository.ts';
import {
  STARTER_MODELS,
  STARTER_OUTPUT_ROUTING,
  STARTER_PLAN
} from '../../src/lib/starterRouting.ts';
import { getFeatureFlagsSettings } from '../../src/db/adminRepository.ts';
import { requireAuthenticatedUser } from '../../src/middleware/auth.ts';

const VerifyRazorpaySchema = z.object({
  razorpay_order_id: z.string().trim().min(4).max(120),
  razorpay_payment_id: z.string().trim().min(4).max(120),
  razorpay_signature: z.string().trim().min(8).max(256)
});

function readSandboxSecretHeader(req: ApiRequest): string | null {
  const raw = req.headers['x-billing-sandbox-secret'];
  if (raw === undefined) return null;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value.trim() : '';
}

function isSandboxOrderId(orderId: string | undefined): boolean {
  return typeof orderId === 'string' && orderId.startsWith('order_sandbox_');
}

function isSandboxPaymentId(paymentId: string | undefined): boolean {
  return typeof paymentId === 'string' && paymentId.startsWith('pay_sandbox_');
}

export async function entitlementHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res);
    if (!user) return;
    const entitlement = await getUserEntitlementSummary(user.id);
    sendJson(res, 200, {
      ok: true,
      entitlement,
      starterOffer: {
        id: 'starter',
        name: STARTER_PLAN.name,
        priceInr: STARTER_PLAN.priceInr,
        oneTime: STARTER_PLAN.oneTime,
        autoRenew: false,
        baseInputTokens: STARTER_PLAN.baseInputTokens,
        giftInputTokens: STARTER_PLAN.giftInputTokens,
        inputTokens: STARTER_PLAN.inputTokens,
        baseOutputTokens: STARTER_PLAN.baseOutputTokens,
        giftOutputTokens: STARTER_PLAN.giftOutputTokens,
        outputTokens: STARTER_PLAN.outputTokens,
        models: STARTER_MODELS,
        outputRouting: STARTER_OUTPUT_ROUTING
      },
      stripeEnabled: process.env.ENABLE_STRIPE === '1' && Boolean(process.env.STRIPE_SECRET_KEY)
    });
  } catch (error) {
    logEvent('error', 'entitlement_fetch_failed', { error });
    sendError(res, 500, 'Failed to load plan entitlement.');
  }
}

export async function createRazorpayOrderHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;

    const rate = checkRateLimit(`billing:${user.id}:${getClientIp(req)}`, 15, 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Too many payment attempts. Please wait a minute.', 'RATE_LIMITED');
      return;
    }

    const settings = await getFeatureFlagsSettings();
    if (!settings.starterCheckoutEnabled || settings.maintenanceMode) {
      sendError(res, 503, 'Starter checkout is temporarily paused by administrator.', 'CHECKOUT_PAUSED');
      return;
    }

    const current = await getUserEntitlementSummary(user.id);
    if (current.planId === 'starter' && !current.limitReached) {
      sendError(res, 409, 'Starter plan is already active on this account.', 'ALREADY_STARTER');
      return;
    }

    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    const amountPaise = STARTER_PLAN.priceInr * 100; // ₹649 -> 64900 paise
    const headerSandboxSecret = readSandboxSecretHeader(req);
    const sandboxFlagEnabled = process.env.RAZORPAY_SANDBOX_MODE === '1';
    const sandboxRequested = headerSandboxSecret !== null || sandboxFlagEnabled || !(keyId && keySecret);

    if (isHostedProduction()) {
      if (headerSandboxSecret !== null || sandboxFlagEnabled) {
        sendError(res, 403, 'Sandbox billing is disabled in production.', 'SANDBOX_DISABLED');
        return;
      }
      if (!keyId || !keySecret) {
        sendError(res, 503, 'Razorpay billing is not configured on this server.', 'BILLING_UNCONFIGURED');
        return;
      }
    }

    if (keyId && keySecret && !sandboxFlagEnabled && headerSandboxSecret === null) {
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const rzpResponse = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: `shx_${user.id.slice(-10)}_${Date.now()}`,
          notes: {
            userId: user.id,
            planId: 'starter',
            oneTime: 'true'
          }
        })
      });

      const orderBody = (await rzpResponse.json().catch(() => ({}))) as {
        id?: string;
        amount?: number;
        currency?: string;
        error?: { description?: string };
      };
      if (!rzpResponse.ok || !orderBody.id) {
        logEvent('error', 'razorpay_order_failed', { status: rzpResponse.status, reason: orderBody.error?.description });
        sendError(res, 502, orderBody.error?.description || 'Failed to create Razorpay checkout order.');
        return;
      }

      await createPaymentOrder({
        userId: user.id,
        provider: 'razorpay',
        externalOrderId: orderBody.id,
        amountInr: STARTER_PLAN.priceInr,
        currency: 'INR'
      });

      sendJson(res, 200, {
        ok: true,
        sandbox: false,
        keyId,
        orderId: orderBody.id,
        amount: amountPaise,
        amountInr: STARTER_PLAN.priceInr,
        currency: 'INR',
        name: 'ShadRox Starter',
        description: '₹649 One-Time · 10M input (6M + 4M gift) + 3M output (2M + 1M gift)',
        prefill: { email: user.email, name: user.name }
      });
      return;
    }

    if (!sandboxRequested) {
      sendError(res, 503, 'Razorpay billing is not configured on this server.', 'BILLING_UNCONFIGURED');
      return;
    }

    const sandboxSecret = getBillingSandboxSecret();
    if (!sandboxSecret) {
      sendError(res, 403, 'BILLING_SANDBOX_SECRET is required for sandbox billing.', 'SANDBOX_SECRET_MISSING');
      return;
    }

    if (headerSandboxSecret !== null && !timingSafeEqualStrings(headerSandboxSecret, sandboxSecret)) {
      sendError(res, 403, 'Invalid billing sandbox secret.', 'INVALID_SANDBOX_SECRET');
      return;
    }

    if (!isBillingSandboxEnabled() && headerSandboxSecret === null) {
      sendError(res, 403, 'Sandbox billing is disabled.', 'SANDBOX_DISABLED');
      return;
    }

    const sandboxOrderId = `order_sandbox_${crypto.randomBytes(8).toString('hex')}`;
    const sandboxPaymentId = `pay_sandbox_${crypto.randomBytes(8).toString('hex')}`;
    const sandboxSignature = crypto
      .createHmac('sha256', sandboxSecret)
      .update(`${sandboxOrderId}|${sandboxPaymentId}`)
      .digest('hex');

    await createPaymentOrder({
      userId: user.id,
      provider: 'razorpay',
      externalOrderId: sandboxOrderId,
      amountInr: STARTER_PLAN.priceInr,
      currency: 'INR'
    });

    sendJson(res, 200, {
      ok: true,
      sandbox: true,
      keyId: 'rzp_test_sandbox',
      orderId: sandboxOrderId,
      amount: amountPaise,
      amountInr: STARTER_PLAN.priceInr,
      currency: 'INR',
      name: 'ShadRox Starter (Sandbox)',
      description: '₹649 One-Time · 10M input (6M + 4M gift) + 3M output (2M + 1M gift)',
      prefill: { email: user.email, name: user.name },
      sandboxVerification: {
        razorpay_order_id: sandboxOrderId,
        razorpay_payment_id: sandboxPaymentId,
        razorpay_signature: sandboxSignature
      }
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'create_razorpay_order_error', { error });
    sendError(res, 500, 'Could not initiate Starter checkout.');
  }
}

export async function verifyRazorpayPaymentHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.byokValidate });
    const parsed = VerifyRazorpaySchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid Razorpay verification payload.', 'INVALID_PAYMENT_PAYLOAD');
      return;
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    const isSandboxOrder = isSandboxOrderId(razorpay_order_id) || isSandboxPaymentId(razorpay_payment_id);
    const headerSandboxSecret = readSandboxSecretHeader(req);

    let secret = '';
    if (isSandboxOrder || headerSandboxSecret !== null) {
      if (isHostedProduction()) {
        sendError(res, 403, 'Sandbox billing verification is disabled in production.', 'SANDBOX_DISABLED');
        return;
      }
      const sandboxSecret = getBillingSandboxSecret();
      if (!sandboxSecret) {
        sendError(res, 403, 'BILLING_SANDBOX_SECRET is required for sandbox billing.', 'SANDBOX_SECRET_MISSING');
        return;
      }
      if (headerSandboxSecret !== null && !timingSafeEqualStrings(headerSandboxSecret, sandboxSecret)) {
        sendError(res, 403, 'Invalid billing sandbox secret.', 'INVALID_SANDBOX_SECRET');
        return;
      }
      if (!isBillingSandboxEnabled() && headerSandboxSecret === null) {
        sendError(res, 403, 'Sandbox billing is disabled.', 'SANDBOX_DISABLED');
        return;
      }
      secret = sandboxSecret;
    } else {
      secret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    }

    if (!secret) {
      sendError(res, 503, 'Payment verification secret is not configured.', 'BILLING_UNCONFIGURED');
      return;
    }

    const valid = verifyHmacSha256Hex(
      `${razorpay_order_id}|${razorpay_payment_id}`,
      secret,
      razorpay_signature
    );
    if (!valid) {
      logEvent('warn', 'razorpay_signature_invalid', { userId: user.id, orderId: razorpay_order_id });
      sendError(res, 400, 'Payment signature verification failed.', 'INVALID_SIGNATURE');
      return;
    }

    const activation = await activateStarterFromPayment({
      externalOrderId: razorpay_order_id,
      externalPaymentId: razorpay_payment_id,
      provider: 'razorpay',
      fallbackUserId: user.id,
      webhookEvent: 'checkout.verify',
      signatureVerified: true
    });

    logEvent('info', 'starter_activated', {
      userId: user.id,
      orderId: razorpay_order_id,
      alreadyProcessed: activation.alreadyProcessed
    });

    sendJson(res, 200, {
      ok: true,
      alreadyProcessed: activation.alreadyProcessed,
      entitlement: activation.entitlement
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'verify_razorpay_error', { error });
    sendError(res, 500, 'Could not verify Starter payment.');
  }
}

export async function razorpayWebhookHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
    const headerSandboxSecret = readSandboxSecretHeader(req);
    const sandboxSecret = getBillingSandboxSecret();

    if (isHostedProduction() && headerSandboxSecret !== null) {
      sendError(res, 403, 'Sandbox webhooks are disabled in production.', 'SANDBOX_DISABLED');
      return;
    }

    if (!isHostedProduction() && headerSandboxSecret !== null) {
      if (!sandboxSecret) {
        sendError(res, 403, 'BILLING_SANDBOX_SECRET is required for sandbox webhooks.', 'SANDBOX_SECRET_MISSING');
        return;
      }
      if (!timingSafeEqualStrings(headerSandboxSecret, sandboxSecret)) {
        sendError(res, 403, 'Invalid billing sandbox secret.', 'INVALID_SANDBOX_SECRET');
        return;
      }
    }

    if (!webhookSecret && !sandboxSecret) {
      sendError(res, 503, 'Webhook secret not configured.', 'WEBHOOK_UNCONFIGURED');
      return;
    }

    const signature = String(req.headers['x-razorpay-signature'] ?? '');
    const rawBody =
      typeof (req as ApiRequest & { rawBody?: string }).rawBody === 'string'
        ? (req as ApiRequest & { rawBody?: string }).rawBody!
        : JSON.stringify(await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.refine }));

    const matchesWebhookSecret = Boolean(webhookSecret && verifyHmacSha256Hex(rawBody, webhookSecret, signature));
    const matchesSandboxSecret = Boolean(!isHostedProduction() && sandboxSecret && verifyHmacSha256Hex(rawBody, sandboxSecret, signature));

    if (!matchesWebhookSecret && !matchesSandboxSecret) {
      logEvent('warn', 'razorpay_webhook_invalid_sig');
      sendError(res, 400, 'Invalid webhook signature.', 'INVALID_SIGNATURE');
      return;
    }

    const payload = JSON.parse(rawBody) as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            amount?: number;
            currency?: string;
            notes?: { userId?: string };
          };
        };
      };
    };

    const entity = payload.payload?.payment?.entity;
    const isSandboxPayload = isSandboxOrderId(entity?.order_id) || isSandboxPaymentId(entity?.id);

    if (isSandboxPayload) {
      if (isHostedProduction()) {
        sendError(res, 403, 'Sandbox webhooks are disabled in production.', 'SANDBOX_DISABLED');
        return;
      }
      if (!sandboxSecret) {
        sendError(res, 403, 'BILLING_SANDBOX_SECRET is required for sandbox webhooks.', 'SANDBOX_SECRET_MISSING');
        return;
      }
      if (!isBillingSandboxEnabled() && headerSandboxSecret === null) {
        sendError(res, 403, 'Sandbox billing is disabled.', 'SANDBOX_DISABLED');
        return;
      }
    } else if (!matchesWebhookSecret) {
      sendError(res, 400, 'Invalid webhook signature.', 'INVALID_SIGNATURE');
      return;
    }

    if (payload.event === 'payment.captured' || payload.event === 'order.paid') {
      const entity = payload.payload?.payment?.entity;
      if (entity?.id && entity?.order_id) {
        if (typeof entity.amount === 'number' && entity.amount < STARTER_PLAN.priceInr * 100) {
          sendError(res, 400, 'Paid amount below Starter plan price.', 'INVALID_AMOUNT');
          return;
        }
        const activation = await activateStarterFromPayment({
          externalOrderId: entity.order_id,
          externalPaymentId: entity.id,
          provider: 'razorpay',
          fallbackUserId: entity.notes?.userId,
          webhookEvent: payload.event || 'razorpay.webhook',
          signatureVerified: true
        });
        logEvent('info', 'razorpay_webhook_processed', {
          orderId: entity.order_id,
          alreadyProcessed: activation.alreadyProcessed
        });
        sendJson(res, 200, { ok: true, alreadyProcessed: activation.alreadyProcessed });
        return;
      }
    }

    sendJson(res, 200, { ok: true, ignored: true });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'razorpay_webhook_error', { error });
    sendError(res, 500, 'Webhook processing failed.');
  }
}

export async function stripeCheckoutHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (process.env.ENABLE_STRIPE !== '1' || !process.env.STRIPE_SECRET_KEY) {
    sendError(res, 404, 'Stripe checkout is disabled on this deployment.', 'STRIPE_DISABLED');
    return;
  }
  const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
  if (!user) return;
  const appUrl = process.env.APP_URL?.trim() || 'http://localhost:3000';
  try {
    const params = new URLSearchParams({
      mode: 'payment',
      'line_items[0][price_data][currency]': 'inr',
      'line_items[0][price_data][unit_amount]': String(STARTER_PLAN.priceInr * 100),
      'line_items[0][price_data][product_data][name]': 'ShadRox Starter (One-Time)',
      'line_items[0][quantity]': '1',
      success_url: `${appUrl}/billing?stripe=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/billing?stripe=cancelled`,
      customer_email: user.email,
      'metadata[userId]': user.id,
      'metadata[planId]': 'starter'
    });
    const stripeResp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });
    const session = (await stripeResp.json().catch(() => ({}))) as { id?: string; url?: string; error?: { message?: string } };
    if (!stripeResp.ok || !session.id || !session.url) {
      sendError(res, 502, session.error?.message || 'Stripe checkout initialization failed.');
      return;
    }
    await createPaymentOrder({
      userId: user.id,
      provider: 'stripe',
      externalOrderId: session.id,
      amountInr: STARTER_PLAN.priceInr,
      currency: 'INR'
    });
    sendJson(res, 200, { ok: true, url: session.url, sessionId: session.id });
  } catch (error) {
    logEvent('error', 'stripe_checkout_error', { error });
    sendError(res, 500, 'Stripe checkout failed.');
  }
}
