import type { IncomingMessage, ServerResponse } from 'node:http';

import byokValidate from './byok/_validate.js';
import aiChat from './ai/_chat.js';
import aiFim from './ai/_fim.js';
import aiCommitMessage from './ai/_commit-message.js';
import promptRefine from './prompt/_refine.js';
import githubValidate from './github/_validate.js';
import githubCreateRepo from './github/_create-repo.js';
import githubPush from './github/_push.js';
import { publicReleasesHandler, RELEASES_VERSION } from './_releases.js';
import {
  createDesktopKeyHandler,
  firebaseSessionHandler,
  forgotPasswordHandler,
  listDesktopKeysHandler,
  meHandler,
  oauthCallbackHandler,
  oauthStartHandler,
  resendVerificationHandler,
  resetPasswordHandler,
  revokeDesktopKeyHandler,
  signinHandler,
  signoutHandler,
  signupHandler,
  supabaseSessionHandler,
  verifyEmailHandler
} from './auth/_handlers.js';
import {
  createRazorpayOrderHandler,
  entitlementHandler,
  razorpayWebhookHandler,
  stripeCheckoutHandler,
  verifyRazorpayPaymentHandler
} from './billing/_handlers.js';
import { modelRouteHandler, usageHandler } from './usage/_handlers.js';
import {
  adminAuditExportCsvHandler,
  adminAuditListHandler,
  adminBlockUserHandler,
  adminBootstrapStatusHandler,
  adminChangeRoleHandler,
  adminClaimHandler,
  adminConfirmTotpHandler,
  adminCreateReviewTokenHandler,
  adminGrantTokensHandler,
  adminImpersonateUserHandler,
  adminLedgerExportCsvHandler,
  adminLedgerListHandler,
  adminModelsListHandler,
  adminModelUpdateHandler,
  adminOverviewHandler,
  adminPaymentsListHandler,
  adminPlansListHandler,
  adminPlanUpsertHandler,
  adminRefundPaymentHandler,
  adminResetUsageHandler,
  adminSendTwoFactorChallengeHandler,
  adminSessionHandler,
  adminSettingsGetHandler,
  adminSettingsUpdateHandler,
  adminSetupTotpHandler,
  adminSoftDeleteUserHandler,
  adminUserDetailHandler,
  adminUsersListHandler
} from './admin/_handlers.js';
import { isSqlConfigured } from '../src/db/index.js';
import { sendJson, type ApiRequest, type ApiResponse, bodyTooLargeMessage } from './_http.js';
import { RequestRejectedError } from './_validate.js';

const MAX_RAW_BODY_BYTES = 20 * 1024 * 1024;

/**
 * Capture the exact request body so HMAC signatures (Razorpay webhook) verify
 * byte-for-byte. `server.ts` sets `rawBody` via `express.json`'s verify hook;
 * serverless (Vercel) does not, so recover it here from the unparsed body or
 * the raw stream. An already-parsed object body cannot be re-serialized
 * losslessly, so `rawBody` is left unset in that case (signature fails closed).
 */
async function captureRawBody(req: ApiRequest): Promise<void> {
  if (typeof req.rawBody === 'string') return;

  const body = req.body;
  if (typeof body === 'string') {
    req.rawBody = body;
    return;
  }
  if (Buffer.isBuffer(body)) {
    req.rawBody = body.toString('utf8');
    return;
  }
  if (body !== undefined && body !== null) return;

  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of req) {
    received += Buffer.byteLength(chunk as Buffer);
    if (received > MAX_RAW_BODY_BYTES) {
      (req as ApiRequest & { destroy?: () => void }).destroy?.();
      throw new RequestRejectedError(413, bodyTooLargeMessage(MAX_RAW_BODY_BYTES));
    }
    chunks.push(Buffer.from(chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  req.rawBody = raw;
  // Leave `body` as the raw string so readJsonBody parses it exactly once.
  req.body = raw;
}

type Handler = (req: ApiRequest, res: ApiResponse) => Promise<void>;
type ParamHandler = (req: ApiRequest, res: ApiResponse, param: string) => Promise<void>;

const healthPayload = () => ({
  status: 'ok',
  brand: 'ShadRox',
  version: RELEASES_VERSION,
  database: isSqlConfigured() ? 'postgresql' : 'local-fallback',
  stripeEnabled: process.env.ENABLE_STRIPE === '1' && Boolean(process.env.STRIPE_SECRET_KEY),
  timestamp: new Date().toISOString()
});

function notFound(res: ApiResponse): void {
  sendJson(res, 404, { error: 'Not found.' });
}

async function dispatch(req: ApiRequest, res: ApiResponse): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  const url = new URL(req.url ?? '/', 'http://localhost');
  const seg = url.pathname.split('/').filter(Boolean);

  const route = (wantMethod: string, ...parts: string[]): boolean =>
    method === wantMethod &&
    parts.length === seg.length &&
    parts.every((part, index) => part === seg[index]);

  const run = async (handler: Handler): Promise<void> => {
    await handler(req, res);
  };
  const runParam = async (handler: ParamHandler, value: string): Promise<void> => {
    await handler(req, res, value);
  };

  if (route('GET', 'api', 'health')) {
    sendJson(res, 200, healthPayload());
    return;
  }
  if (route('GET', 'api', 'releases')) return run(publicReleasesHandler);

  if (route('POST', 'api', 'auth', 'signup')) return run(signupHandler);
  if (route('POST', 'api', 'auth', 'signin')) return run(signinHandler);
  if (route('POST', 'api', 'auth', 'signout')) return run(signoutHandler);
  if (route('GET', 'api', 'auth', 'me')) return run(meHandler);
  if (route('POST', 'api', 'auth', 'verify-email')) return run(verifyEmailHandler);
  if (route('POST', 'api', 'auth', 'resend-verification')) return run(resendVerificationHandler);
  if (route('POST', 'api', 'auth', 'forgot-password')) return run(forgotPasswordHandler);
  if (route('POST', 'api', 'auth', 'reset-password')) return run(resetPasswordHandler);
  if (route('POST', 'api', 'auth', 'firebase')) return run(firebaseSessionHandler);
  if (route('POST', 'api', 'auth', 'supabase')) return run(supabaseSessionHandler);
  if (route('GET', 'api', 'auth', 'oauth', 'google')) return run((rq, rs) => oauthStartHandler(rq, rs, 'google'));
  if (route('GET', 'api', 'auth', 'oauth', 'google', 'callback')) return run((rq, rs) => oauthCallbackHandler(rq, rs, 'google'));
  if (route('GET', 'api', 'auth', 'oauth', 'github')) return run((rq, rs) => oauthStartHandler(rq, rs, 'github'));
  if (route('GET', 'api', 'auth', 'oauth', 'github', 'callback')) return run((rq, rs) => oauthCallbackHandler(rq, rs, 'github'));
  if (route('GET', 'api', 'auth', 'desktop', 'keys')) return run(listDesktopKeysHandler);
  if (route('POST', 'api', 'auth', 'desktop', 'keys')) return run(createDesktopKeyHandler);
  if (method === 'DELETE' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'auth' && seg[2] === 'desktop' && seg[3] === 'keys') {
    return runParam(revokeDesktopKeyHandler, seg[4]);
  }

  if (route('GET', 'api', 'entitlement')) return run(entitlementHandler);
  if (route('POST', 'api', 'billing', 'razorpay', 'order')) return run(createRazorpayOrderHandler);
  if (route('POST', 'api', 'billing', 'razorpay', 'verify')) return run(verifyRazorpayPaymentHandler);
  if (route('POST', 'api', 'billing', 'razorpay', 'webhook')) return run(razorpayWebhookHandler);
  if (route('POST', 'api', 'billing', 'stripe', 'checkout')) return run(stripeCheckoutHandler);

  if (route('POST', 'api', 'usage')) return run(usageHandler);
  if (route('POST', 'api', 'models', 'route')) return run(modelRouteHandler);

  if (route('GET', 'api', 'admin', 'bootstrap-status')) return run(adminBootstrapStatusHandler);
  if (route('POST', 'api', 'admin', 'claim')) return run(adminClaimHandler);
  if (route('GET', 'api', 'admin', 'session')) return run(adminSessionHandler);
  if (route('POST', 'api', 'admin', 'review-token')) return run(adminCreateReviewTokenHandler);
  if (route('POST', 'api', 'admin', '2fa', 'totp', 'setup')) return run(adminSetupTotpHandler);
  if (route('POST', 'api', 'admin', '2fa', 'totp', 'confirm')) return run(adminConfirmTotpHandler);
  if (route('POST', 'api', 'admin', '2fa', 'challenge')) return run(adminSendTwoFactorChallengeHandler);
  if (route('GET', 'api', 'admin', 'overview')) return run(adminOverviewHandler);
  if (route('GET', 'api', 'admin', 'users')) return run(adminUsersListHandler);
  if (method === 'GET' && seg.length === 4 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users') {
    return runParam(adminUserDetailHandler, seg[3]);
  }
  if (method === 'POST' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users' && seg[4] === 'grant') {
    return runParam(adminGrantTokensHandler, seg[3]);
  }
  if (method === 'POST' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users' && seg[4] === 'reset-usage') {
    return runParam(adminResetUsageHandler, seg[3]);
  }
  if (method === 'PATCH' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users' && seg[4] === 'block') {
    return runParam(adminBlockUserHandler, seg[3]);
  }
  if (method === 'PATCH' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users' && seg[4] === 'role') {
    return runParam(adminChangeRoleHandler, seg[3]);
  }
  if (method === 'POST' && seg.length === 5 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users' && seg[4] === 'impersonate') {
    return runParam(adminImpersonateUserHandler, seg[3]);
  }
  if (method === 'DELETE' && seg.length === 4 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'users') {
    return runParam(adminSoftDeleteUserHandler, seg[3]);
  }

  if (route('GET', 'api', 'admin', 'ledger')) return run(adminLedgerListHandler);
  if (route('GET', 'api', 'admin', 'ledger', 'export.csv')) return run(adminLedgerExportCsvHandler);
  if (route('GET', 'api', 'admin', 'payments')) return run(adminPaymentsListHandler);
  if (method === 'POST' && seg.length === 6 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'payments' && seg[4] === 'refund') {
    return runParam(adminRefundPaymentHandler, seg[3]);
  }
  if (route('GET', 'api', 'admin', 'models')) return run(adminModelsListHandler);
  if (method === 'PATCH' && seg.length === 4 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'models') {
    return runParam(adminModelUpdateHandler, seg[3]);
  }
  if (route('GET', 'api', 'admin', 'plans')) return run(adminPlansListHandler);
  if (route('POST', 'api', 'admin', 'plans')) return run(adminPlanUpsertHandler);
  if (method === 'PATCH' && seg.length === 4 && seg[0] === 'api' && seg[1] === 'admin' && seg[2] === 'plans') {
    return runParam(adminPlanUpsertHandler, seg[3]);
  }
  if (route('GET', 'api', 'admin', 'audit')) return run(adminAuditListHandler);
  if (route('GET', 'api', 'admin', 'audit', 'export.csv')) return run(adminAuditExportCsvHandler);
  if (route('GET', 'api', 'admin', 'settings')) return run(adminSettingsGetHandler);
  if (route('PATCH', 'api', 'admin', 'settings')) return run(adminSettingsUpdateHandler);

  if (route('POST', 'api', 'byok', 'validate')) return run(byokValidate as Handler);
  if (route('POST', 'api', 'ai', 'chat')) return run(aiChat as Handler);
  if (route('POST', 'api', 'ai', 'fim')) return run(aiFim as Handler);
  if (route('POST', 'api', 'ai', 'commit-message')) return run(aiCommitMessage as Handler);
  if (route('POST', 'api', 'prompt', 'refine')) return run(promptRefine as Handler);
  if (route('POST', 'api', 'github', 'validate')) return run(githubValidate as Handler);
  if (route('POST', 'api', 'github', 'create-repo')) return run(githubCreateRepo as Handler);
  if (route('POST', 'api', 'github', 'push')) return run(githubPush as Handler);

  return notFound(res);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const incomingUrl = new URL(req.url ?? '/', 'http://localhost');
    const rewrittenPaths = incomingUrl.searchParams.getAll('__api_path');
    const rewrittenPath = rewrittenPaths[rewrittenPaths.length - 1];
    if (rewrittenPath?.startsWith('api/')) {
      incomingUrl.searchParams.delete('__api_path');
      req.url = `/${rewrittenPath}${incomingUrl.search}`;
    }
    await captureRawBody(req as ApiRequest);
    await dispatch(req as ApiRequest, res as ApiResponse);
  } catch (error) {
    if (error instanceof RequestRejectedError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('[api] catch-all failed', error);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error.' });
  }
}