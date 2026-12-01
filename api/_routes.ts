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
  adminGrantReviewerHandler,
  adminGrantTokensHandler,
  adminImpersonateUserHandler,
  adminLedgerExportCsvHandler,
  adminLedgerListHandler,
  adminListReviewersHandler,
  adminModelsListHandler,
  adminModelUpdateHandler,
  adminOverviewHandler,
  adminPaymentsListHandler,
  adminPlansListHandler,
  adminPlanUpsertHandler,
  adminRefundPaymentHandler,
  adminResetUsageHandler,
  adminRevokeReviewerHandler,
  adminSecretAuthHandler,
  adminSendTwoFactorChallengeHandler,
  adminSessionHandler,
  adminSettingsGetHandler,
  adminSettingsUpdateHandler,
  adminSetupTotpHandler,
  adminSignoutHandler,
  adminSoftDeleteUserHandler,
  adminUserDetailHandler,
  adminUsersListHandler
} from './admin/_handlers.js';
import { isSqlConfigured } from '../src/db/index.js';
import { sendJson, type ApiRequest, type ApiResponse } from './_http.js';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export type RouteHandler = (
  req: ApiRequest,
  res: ApiResponse,
  params: Record<string, string>
) => Promise<void>;

export interface ApiRouteDefinition {
  method: HttpMethod;
  path: `/${string}`;
  /** Additional local/Express paths mounted on `server.ts` only. */
  expressAliases?: readonly `/${string}`[];
  handler: RouteHandler;
}

export interface ExpressRouteRequest {
  params?: Record<string, string | undefined>;
}

export interface ExpressRouteResponse {
  headersSent: boolean;
  status(code: number): { json(body: unknown): void };
}

export type ExpressRouteCallback = (req: ExpressRouteRequest, res: ExpressRouteResponse) => void;

export interface ExpressRouteRegistrar {
  get(path: string, handler: ExpressRouteCallback): unknown;
  post(path: string, handler: ExpressRouteCallback): unknown;
  patch(path: string, handler: ExpressRouteCallback): unknown;
  put(path: string, handler: ExpressRouteCallback): unknown;
  delete(path: string, handler: ExpressRouteCallback): unknown;
}

export function healthPayload() {
  return {
    status: 'ok',
    brand: 'ShadRox',
    version: RELEASES_VERSION,
    database: isSqlConfigured() ? 'postgresql' : 'local-fallback',
    stripeEnabled: process.env.ENABLE_STRIPE === '1' && Boolean(process.env.STRIPE_SECRET_KEY),
    timestamp: new Date().toISOString()
  };
}

const wrapPlain = (
  handler: (req: ApiRequest, res: ApiResponse) => Promise<void>
): RouteHandler => (req, res) => handler(req, res);

const wrapIdParam = (
  handler: (req: ApiRequest, res: ApiResponse, param: string) => Promise<void>,
  paramName = 'id'
): RouteHandler => (req, res, params) => handler(req, res, params[paramName] ?? '');

/**
 * Single canonical API route table shared by the unified Express server (`server.ts`)
 * and the Vercel catch-all serverless function (`api/index.ts`).
 */
export const API_ROUTES: readonly ApiRouteDefinition[] = [
  // Health & Public Releases
  {
    method: 'GET',
    path: '/api/health',
    expressAliases: ['/health'],
    handler: async (_req, res) => {
      sendJson(res, 200, healthPayload());
    }
  },
  { method: 'GET', path: '/api/releases', handler: wrapPlain(publicReleasesHandler) },

  // Auth routes (email/password + verification + reset + OAuth + Firebase + desktop tokens)
  { method: 'POST', path: '/api/auth/signup', handler: wrapPlain(signupHandler) },
  { method: 'POST', path: '/api/auth/signin', handler: wrapPlain(signinHandler) },
  { method: 'POST', path: '/api/auth/signout', handler: wrapPlain(signoutHandler) },
  { method: 'GET', path: '/api/auth/me', handler: wrapPlain(meHandler) },
  { method: 'POST', path: '/api/auth/verify-email', handler: wrapPlain(verifyEmailHandler) },
  { method: 'POST', path: '/api/auth/resend-verification', handler: wrapPlain(resendVerificationHandler) },
  { method: 'POST', path: '/api/auth/forgot-password', handler: wrapPlain(forgotPasswordHandler) },
  { method: 'POST', path: '/api/auth/reset-password', handler: wrapPlain(resetPasswordHandler) },
  { method: 'POST', path: '/api/auth/firebase', handler: wrapPlain(firebaseSessionHandler) },
  { method: 'POST', path: '/api/auth/supabase', handler: wrapPlain(supabaseSessionHandler) },
  { method: 'GET', path: '/api/auth/oauth/google', handler: (req, res) => oauthStartHandler(req, res, 'google') },
  { method: 'GET', path: '/api/auth/oauth/google/callback', handler: (req, res) => oauthCallbackHandler(req, res, 'google') },
  { method: 'GET', path: '/api/auth/oauth/github', handler: (req, res) => oauthStartHandler(req, res, 'github') },
  { method: 'GET', path: '/api/auth/oauth/github/callback', handler: (req, res) => oauthCallbackHandler(req, res, 'github') },
  { method: 'GET', path: '/api/auth/desktop/keys', handler: wrapPlain(listDesktopKeysHandler) },
  { method: 'POST', path: '/api/auth/desktop/keys', handler: wrapPlain(createDesktopKeyHandler) },
  { method: 'DELETE', path: '/api/auth/desktop/keys/:id', handler: wrapIdParam(revokeDesktopKeyHandler) },

  // Billing & Entitlement routes
  { method: 'GET', path: '/api/entitlement', handler: wrapPlain(entitlementHandler) },
  { method: 'POST', path: '/api/billing/razorpay/order', handler: wrapPlain(createRazorpayOrderHandler) },
  { method: 'POST', path: '/api/billing/razorpay/verify', handler: wrapPlain(verifyRazorpayPaymentHandler) },
  { method: 'POST', path: '/api/billing/razorpay/webhook', handler: wrapPlain(razorpayWebhookHandler) },
  { method: 'POST', path: '/api/billing/stripe/checkout', handler: wrapPlain(stripeCheckoutHandler) },

  // Token Usage Metering & 90/10 Model Routing
  {
    method: 'POST',
    path: '/api/usage',
    expressAliases: ['/usage'],
    handler: wrapPlain(usageHandler)
  },
  { method: 'POST', path: '/api/models/route', handler: wrapPlain(modelRouteHandler) },

  // Admin Console & Read-Only Review routes
  { method: 'GET', path: '/api/admin/bootstrap-status', handler: wrapPlain(adminBootstrapStatusHandler) },
  { method: 'POST', path: '/api/admin/claim', handler: wrapPlain(adminClaimHandler) },
  { method: 'POST', path: '/api/admin/auth', handler: wrapPlain(adminSecretAuthHandler) },
  { method: 'POST', path: '/api/admin/signout', handler: wrapPlain(adminSignoutHandler) },
  { method: 'GET', path: '/api/admin/session', handler: wrapPlain(adminSessionHandler) },
  { method: 'GET', path: '/api/admin/reviewers', handler: wrapPlain(adminListReviewersHandler) },
  { method: 'POST', path: '/api/admin/reviewers', handler: wrapPlain(adminGrantReviewerHandler) },
  { method: 'POST', path: '/api/admin/reviewers/revoke', handler: wrapPlain((req, res) => adminRevokeReviewerHandler(req, res)) },
  { method: 'DELETE', path: '/api/admin/reviewers/:id', handler: wrapIdParam(adminRevokeReviewerHandler) },
  { method: 'POST', path: '/api/admin/review-token', handler: wrapPlain(adminCreateReviewTokenHandler) },
  { method: 'POST', path: '/api/admin/2fa/totp/setup', handler: wrapPlain(adminSetupTotpHandler) },
  { method: 'POST', path: '/api/admin/2fa/totp/confirm', handler: wrapPlain(adminConfirmTotpHandler) },
  { method: 'POST', path: '/api/admin/2fa/challenge', handler: wrapPlain(adminSendTwoFactorChallengeHandler) },
  { method: 'GET', path: '/api/admin/overview', handler: wrapPlain(adminOverviewHandler) },
  { method: 'GET', path: '/api/admin/users', handler: wrapPlain(adminUsersListHandler) },
  { method: 'GET', path: '/api/admin/users/:id', handler: wrapIdParam(adminUserDetailHandler) },
  { method: 'POST', path: '/api/admin/users/:id/grant', handler: wrapIdParam(adminGrantTokensHandler) },
  { method: 'POST', path: '/api/admin/users/:id/reset-usage', handler: wrapIdParam(adminResetUsageHandler) },
  { method: 'PATCH', path: '/api/admin/users/:id/block', handler: wrapIdParam(adminBlockUserHandler) },
  { method: 'PATCH', path: '/api/admin/users/:id/role', handler: wrapIdParam(adminChangeRoleHandler) },
  { method: 'POST', path: '/api/admin/users/:id/impersonate', handler: wrapIdParam(adminImpersonateUserHandler) },
  { method: 'DELETE', path: '/api/admin/users/:id', handler: wrapIdParam(adminSoftDeleteUserHandler) },
  { method: 'GET', path: '/api/admin/ledger', handler: wrapPlain(adminLedgerListHandler) },
  { method: 'GET', path: '/api/admin/ledger/export.csv', handler: wrapPlain(adminLedgerExportCsvHandler) },
  { method: 'GET', path: '/api/admin/payments', handler: wrapPlain(adminPaymentsListHandler) },
  { method: 'POST', path: '/api/admin/payments/:orderId/refund', handler: wrapIdParam(adminRefundPaymentHandler, 'orderId') },
  { method: 'GET', path: '/api/admin/models', handler: wrapPlain(adminModelsListHandler) },
  { method: 'PATCH', path: '/api/admin/models/:id', handler: wrapIdParam(adminModelUpdateHandler) },
  { method: 'GET', path: '/api/admin/plans', handler: wrapPlain(adminPlansListHandler) },
  { method: 'POST', path: '/api/admin/plans', handler: wrapPlain((req, res) => adminPlanUpsertHandler(req, res)) },
  { method: 'PATCH', path: '/api/admin/plans/:id', handler: wrapIdParam(adminPlanUpsertHandler) },
  { method: 'GET', path: '/api/admin/audit', handler: wrapPlain(adminAuditListHandler) },
  { method: 'GET', path: '/api/admin/audit/export.csv', handler: wrapPlain(adminAuditExportCsvHandler) },
  { method: 'GET', path: '/api/admin/settings', handler: wrapPlain(adminSettingsGetHandler) },
  { method: 'PATCH', path: '/api/admin/settings', handler: wrapPlain(adminSettingsUpdateHandler) },

  // Existing ShadRox Desktop IDE routes
  { method: 'POST', path: '/api/byok/validate', handler: wrapPlain(byokValidate) },
  { method: 'POST', path: '/api/ai/chat', handler: wrapPlain(aiChat) },
  { method: 'POST', path: '/api/ai/fim', handler: wrapPlain(aiFim) },
  { method: 'POST', path: '/api/ai/commit-message', handler: wrapPlain(aiCommitMessage) },
  { method: 'POST', path: '/api/prompt/refine', handler: wrapPlain(promptRefine) },
  { method: 'POST', path: '/api/github/validate', handler: wrapPlain(githubValidate) },
  { method: 'POST', path: '/api/github/create-repo', handler: wrapPlain(githubCreateRepo) },
  { method: 'POST', path: '/api/github/push', handler: wrapPlain(githubPush) }
];

interface CompiledPattern {
  route: ApiRouteDefinition;
  path: string;
  segments: string[];
}

function splitPath(pathname: string): string[] {
  return pathname.split('/').filter(Boolean);
}

const COMPILED_API_PATTERNS: CompiledPattern[] = API_ROUTES.map((route) => ({
  route,
  path: route.path,
  segments: splitPath(route.path)
}));

const COMPILED_ALL_PATTERNS: CompiledPattern[] = API_ROUTES.flatMap((route) => {
  const entries: CompiledPattern[] = [
    { route, path: route.path, segments: splitPath(route.path) }
  ];
  for (const alias of route.expressAliases ?? []) {
    entries.push({ route, path: alias, segments: splitPath(alias) });
  }
  return entries;
});

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export interface MatchedApiRoute {
  route: ApiRouteDefinition;
  path: string;
  params: Record<string, string>;
}

export function matchApiRoute(
  method: string,
  pathname: string,
  options: { includeExpressAliases?: boolean } = {}
): MatchedApiRoute | null {
  const normalizedMethod = method.toUpperCase();
  const incomingSegments = splitPath(pathname);
  const patterns = options.includeExpressAliases ? COMPILED_ALL_PATTERNS : COMPILED_API_PATTERNS;

  for (const candidate of patterns) {
    if (candidate.route.method !== normalizedMethod) continue;
    if (candidate.segments.length !== incomingSegments.length) continue;

    const params: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < candidate.segments.length; i += 1) {
      const patternSeg = candidate.segments[i];
      const valueSeg = incomingSegments[i];
      if (patternSeg.startsWith(':')) {
        if (!valueSeg) {
          matched = false;
          break;
        }
        params[patternSeg.slice(1)] = safeDecodeSegment(valueSeg);
      } else if (patternSeg !== valueSeg) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return { route: candidate.route, path: candidate.path, params };
    }
  }

  return null;
}

export async function dispatchApiRoute(
  req: ApiRequest,
  res: ApiResponse,
  options: { pathname?: string; includeExpressAliases?: boolean } = {}
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  const pathname = options.pathname ?? new URL(req.url ?? '/', 'http://localhost').pathname;
  const match = matchApiRoute(method, pathname, {
    includeExpressAliases: options.includeExpressAliases
  });
  if (!match) return false;
  await match.route.handler(req, res, match.params);
  return true;
}

export function mountApiRoutes(app: ExpressRouteRegistrar): void {
  for (const route of API_ROUTES) {
    const expressMethod = route.method.toLowerCase() as Lowercase<HttpMethod>;
    const paths = [route.path, ...(route.expressAliases ?? [])];
    for (const routePath of paths) {
      app[expressMethod](routePath, (req, res) => {
        const params: Record<string, string> = {};
        if (req.params) {
          for (const [key, value] of Object.entries(req.params)) {
            if (typeof value === 'string') params[key] = value;
          }
        }
        route.handler(req as unknown as ApiRequest, res as unknown as ApiResponse, params).catch((error) => {
          console.error(`[api] ${routePath} failed`, error);
          if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
        });
      });
    }
  }
}
