import express from 'express';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import type { ViteDevServer } from 'vite';

import byokValidate from './api/byok/_validate';
import aiChat from './api/ai/_chat';
import aiFim from './api/ai/_fim';
import aiCommitMessage from './api/ai/_commit-message';
import promptRefine from './api/prompt/_refine';
import githubValidate from './api/github/_validate';
import githubCreateRepo from './api/github/_create-repo';
import githubPush from './api/github/_push';
import { publicReleasesHandler, RELEASES_VERSION } from './api/_releases.ts';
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
} from './api/auth/_handlers.ts';
import {
  createRazorpayOrderHandler,
  entitlementHandler,
  razorpayWebhookHandler,
  stripeCheckoutHandler,
  verifyRazorpayPaymentHandler
} from './api/billing/_handlers.ts';
import { modelRouteHandler, usageHandler } from './api/usage/_handlers.ts';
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
} from './api/admin/_handlers.ts';
import { isSqlConfigured } from './src/db/index.ts';
import type { ApiRequest, ApiResponse } from './api/_http';
import { sendJson } from './api/_http';


const serverFile = typeof __filename === 'string' ? __filename : fileURLToPath(import.meta.url);
const serverDirectory = path.dirname(serverFile);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseHostname(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end >= 0 ? trimmed.slice(0, end + 1) : '';
  }
  return trimmed.split(':')[0] || '';
}

export function isTrustedApiRequest(
  headers: Record<string, string | string[] | undefined>,
  options: { enforceLoopbackHost?: boolean } = {}
): boolean {
  const hostHeader = typeof headers.host === 'string' ? headers.host.trim() : '';
  if (options.enforceLoopbackHost) {
    const hostname = parseHostname(hostHeader);
    if (!LOOPBACK_HOSTS.has(hostname)) return false;
  }

  const originHeader = typeof headers.origin === 'string' ? headers.origin.trim() : '';
  if (originHeader === 'shadrox-app://localhost') return true;

  const secFetchSite = typeof headers['sec-fetch-site'] === 'string'
    ? headers['sec-fetch-site'].trim().toLowerCase()
    : '';
  if (secFetchSite === 'cross-site') return false;

  if (originHeader) {
    if (originHeader === 'null') return false;
    try {
      const parsedOrigin = new URL(originHeader);
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
      if (hostHeader && parsedOrigin.host.toLowerCase() !== hostHeader.toLowerCase()) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function isPublicOrExternalRoute(reqPath: string): boolean {
  return (
    reqPath === '/api/health' ||
    reqPath === '/api/releases' ||
    reqPath.startsWith('/api/auth/oauth/') ||
    reqPath === '/api/billing/razorpay/webhook'
  );
}

/**
 * Local & production Express server.
 *
 * Every /api route works both inside the unified Node server and in serverless
 * deployments.
 */
export async function startServer(options: {
  mode?: 'development' | 'production';
  host?: string;
  port?: number;
  staticDirectory?: string;
} = {}) {
  const app = express();
  app.disable('x-powered-by');

  const enforceLoopbackHost = options.mode === 'production' && (!options.host || LOOPBACK_HOSTS.has(options.host));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const allowedCorsOrigin = process.env.CORS_ALLOWED_ORIGIN?.trim();
    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (allowedCorsOrigin && requestOrigin && requestOrigin === allowedCorsOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedCorsOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Review-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    if (req.path.startsWith('/api/') || req.path === '/usage') {
      res.setHeader('Cache-Control', 'no-store');
      if (!isPublicOrExternalRoute(req.path) && !isTrustedApiRequest(req.headers, { enforceLoopbackHost })) {
        sendJson(res, 403, { error: 'Cross-origin or untrusted API request rejected.' });
        return;
      }
    }
    next();
  });

  app.use(
    express.json({
      limit: '20mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: string }).rawBody = buf.toString('utf8');
      }
    })
  );

  const mount = (
    method: 'post' | 'get' | 'delete' | 'patch' | 'put',
    route: string,
    handler: (req: ApiRequest, res: ApiResponse) => Promise<void>
  ) => {
    app[method](route, (req, res) => {
      handler(req as unknown as ApiRequest, res as unknown as ApiResponse).catch((error) => {
        console.error(`[api] ${route} failed`, error);
        if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
      });
    });
  };

  const healthPayload = () => ({
    status: 'ok',
    brand: 'ShadRox',
    version: RELEASES_VERSION,
    database: isSqlConfigured() ? 'postgresql' : 'local-fallback',
    stripeEnabled: process.env.ENABLE_STRIPE === '1' && Boolean(process.env.STRIPE_SECRET_KEY),
    timestamp: new Date().toISOString()
  });

  mount('get', '/health', async (_req, res) => {
    sendJson(res, 200, healthPayload());
  });

  mount('get', '/api/health', async (_req, res) => {
    sendJson(res, 200, healthPayload());
  });

  // Public unauthenticated releases catalog (Windows .exe, macOS .dmg, Linux)
  mount('get', '/api/releases', publicReleasesHandler);

  // Auth routes (email/password + verification + reset + OAuth + Firebase + desktop tokens)
  mount('post', '/api/auth/signup', signupHandler);
  mount('post', '/api/auth/signin', signinHandler);
  mount('post', '/api/auth/signout', signoutHandler);
  mount('get', '/api/auth/me', meHandler);
  mount('post', '/api/auth/verify-email', verifyEmailHandler);
  mount('post', '/api/auth/resend-verification', resendVerificationHandler);
  mount('post', '/api/auth/forgot-password', forgotPasswordHandler);
  mount('post', '/api/auth/reset-password', resetPasswordHandler);
  mount('post', '/api/auth/firebase', firebaseSessionHandler);
  mount('post', '/api/auth/supabase', supabaseSessionHandler);
  mount('get', '/api/auth/oauth/google', (req, res) => oauthStartHandler(req, res, 'google'));
  mount('get', '/api/auth/oauth/google/callback', (req, res) => oauthCallbackHandler(req, res, 'google'));
  mount('get', '/api/auth/oauth/github', (req, res) => oauthStartHandler(req, res, 'github'));
  mount('get', '/api/auth/oauth/github/callback', (req, res) => oauthCallbackHandler(req, res, 'github'));
  mount('get', '/api/auth/desktop/keys', listDesktopKeysHandler);
  mount('post', '/api/auth/desktop/keys', createDesktopKeyHandler);
  app.delete('/api/auth/desktop/keys/:id', (req, res) => {
    revokeDesktopKeyHandler(
      req as unknown as ApiRequest,
      res as unknown as ApiResponse,
      req.params.id
    ).catch((error) => {
      console.error('[api] revoke desktop key failed', error);
      if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
    });
  });

  // Billing & Entitlement routes
  mount('get', '/api/entitlement', entitlementHandler);
  mount('post', '/api/billing/razorpay/order', createRazorpayOrderHandler);
  mount('post', '/api/billing/razorpay/verify', verifyRazorpayPaymentHandler);
  mount('post', '/api/billing/razorpay/webhook', razorpayWebhookHandler);
  mount('post', '/api/billing/stripe/checkout', stripeCheckoutHandler);

  // Token Usage Metering & 90/10 Model Routing
  mount('post', '/usage', usageHandler);
  mount('post', '/api/usage', usageHandler);
  mount('post', '/api/models/route', modelRouteHandler);

  // Admin Console & Read-Only Review routes
  mount('get', '/api/admin/bootstrap-status', adminBootstrapStatusHandler);
  mount('post', '/api/admin/claim', adminClaimHandler);
  mount('get', '/api/admin/session', adminSessionHandler);
  mount('post', '/api/admin/review-token', adminCreateReviewTokenHandler);
  mount('post', '/api/admin/2fa/totp/setup', adminSetupTotpHandler);
  mount('post', '/api/admin/2fa/totp/confirm', adminConfirmTotpHandler);
  mount('post', '/api/admin/2fa/challenge', adminSendTwoFactorChallengeHandler);
  mount('get', '/api/admin/overview', adminOverviewHandler);
  mount('get', '/api/admin/users', adminUsersListHandler);

  const mountParam = (
    method: 'get' | 'post' | 'patch' | 'delete' | 'put',
    route: string,
    handler: (req: ApiRequest, res: ApiResponse, param: string) => Promise<void>,
    paramName = 'id'
  ) => {
    app[method](route, (req, res) => {
      const value = (req.params as Record<string, string>)[paramName] ?? '';
      handler(req as unknown as ApiRequest, res as unknown as ApiResponse, value).catch((error) => {
        console.error(`[api] ${route} failed`, error);
        if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
      });
    });
  };

  mountParam('get', '/api/admin/users/:id', adminUserDetailHandler);
  mountParam('post', '/api/admin/users/:id/grant', adminGrantTokensHandler);
  mountParam('post', '/api/admin/users/:id/reset-usage', adminResetUsageHandler);
  mountParam('patch', '/api/admin/users/:id/block', adminBlockUserHandler);
  mountParam('patch', '/api/admin/users/:id/role', adminChangeRoleHandler);
  mountParam('post', '/api/admin/users/:id/impersonate', adminImpersonateUserHandler);
  mountParam('delete', '/api/admin/users/:id', adminSoftDeleteUserHandler);

  mount('get', '/api/admin/ledger', adminLedgerListHandler);
  mount('get', '/api/admin/ledger/export.csv', adminLedgerExportCsvHandler);
  mount('get', '/api/admin/payments', adminPaymentsListHandler);
  mountParam('post', '/api/admin/payments/:orderId/refund', adminRefundPaymentHandler, 'orderId');
  mount('get', '/api/admin/models', adminModelsListHandler);
  mountParam('patch', '/api/admin/models/:id', adminModelUpdateHandler);
  mount('get', '/api/admin/plans', adminPlansListHandler);
  mount('post', '/api/admin/plans', async (req, res) => adminPlanUpsertHandler(req, res));
  mountParam('patch', '/api/admin/plans/:id', adminPlanUpsertHandler);
  mount('get', '/api/admin/audit', adminAuditListHandler);
  mount('get', '/api/admin/audit/export.csv', adminAuditExportCsvHandler);
  mount('get', '/api/admin/settings', adminSettingsGetHandler);
  mount('patch', '/api/admin/settings', adminSettingsUpdateHandler);

  // Existing ShadRox Desktop IDE routes
  mount('post', '/api/byok/validate', byokValidate);
  mount('post', '/api/ai/chat', aiChat);
  mount('post', '/api/ai/fim', aiFim);
  mount('post', '/api/ai/commit-message', aiCommitMessage);
  mount('post', '/api/prompt/refine', promptRefine);

  mount('post', '/api/github/validate', githubValidate);
  mount('post', '/api/github/create-repo', githubCreateRepo);
  mount('post', '/api/github/push', githubPush);

  const mode = options.mode ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development');
  // Reaching this function means the API is running as a local process: the
  // desktop app starts it in-process on 127.0.0.1 and `npm run dev` starts it
  // here. The Vercel deployment mounts `api/**` functions directly and never
  // calls `startServer`, so the flag is what separates "the user's own machine
  // is making this request" from "we are an open proxy" for the BYOK custom
  // endpoint. See api/ai/_endpoint.ts.
  process.env.SHADROX_LOCAL_BACKEND = '1';
  let vite: ViteDevServer | null = null;

  if (mode === 'development') {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const staticDirectory = options.staticDirectory ?? path.join(serverDirectory, 'dist');
    app.use(express.static(staticDirectory));
    app.get('*', (_req, res) => res.sendFile(path.join(staticDirectory, 'index.html')));
  }

  const host = options.host ?? (process.env.HOST?.trim() || '127.0.0.1');
  const port = options.port ?? Number(process.env.PORT || 3000);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const listener = app.listen(port, host, () => resolve(listener));
    listener.once('error', reject);
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await vite?.close();
    throw new Error('Local backend did not bind to a TCP port.');
  }

  const origin = `http://${host === '0.0.0.0' || host === '::' ? 'localhost' : host}:${address.port}`;
  console.log(`ShadRox ${mode} server running at ${origin}`);

  return {
    origin,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await vite?.close();
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === serverFile) {
  dotenv.config();
  void startServer().catch((error) => {
    console.error('[server] failed to start', error);
    process.exitCode = 1;
  });
}
