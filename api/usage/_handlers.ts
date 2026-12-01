import { z } from 'zod';
import type { ApiRequest, ApiResponse } from '../_http.js';
import { readJsonBody, sendError, sendIfRejected, sendJson } from '../_http.js';
import { BODY_LIMITS } from '../_validate.js';
import { checkRateLimit, getClientIp, logEvent } from '../_security.js';
import { recordTokenUsageAtomic } from '../../src/db/repository.js';
import { getFeatureFlagsSettings, listModels } from '../../src/db/adminRepository.js';
import {
  STARTER_DEFAULT_OUTPUT,
  STARTER_HEAVY_OUTPUT,
  STARTER_MODELS,
  selectStarterModels,
  type StarterInputTask
} from '../../src/lib/starterRouting.js';
import { requireAuthenticatedUser } from '../../src/middleware/auth.js';

const UsagePayloadSchema = z.object({
  input: z.number().int().min(0).max(50_000_000),
  output: z.number().int().min(0).max(50_000_000),
  reasoning: z.number().int().min(0).max(50_000_000).optional().default(0),
  cacheRead: z.number().int().min(0).max(50_000_000).optional().default(0),
  cacheWrite: z.number().int().min(0).max(50_000_000).optional().default(0),
  modelId: z.string().trim().min(1).max(160),
  role: z.enum(['input', 'output']).optional(),
  promptCategory: z.enum(['default', 'heavy']).optional(),
  requestId: z.string().trim().min(1).max(120).optional()
});

const RouteRequestSchema = z.object({
  prompt: z.string().max(100_000).default(''),
  task: z.enum(['context', 'vision', 'indexing', 'routing']).optional().default('context')
});

export async function usageHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;

    const settings = await getFeatureFlagsSettings();
    const limitPerMin = Math.max(10, settings.globalRateLimitPerMin || 120);
    const rate = checkRateLimit(`usage:${user.id}:${getClientIp(req)}`, limitPerMin, 60_000);
    if (!rate.allowed) {
      sendError(res, 429, 'Usage reporting rate limit exceeded. Try again shortly.', 'RATE_LIMITED');
      return;
    }

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.refine });
    const parsed = UsagePayloadSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid usage payload.', 'INVALID_USAGE_PAYLOAD');
      return;
    }

    const data = parsed.data;
    const knownModel = STARTER_MODELS.find((m) => m.id === data.modelId);
    const resolvedRole = data.role ?? knownModel?.role ?? (data.output > 0 ? 'output' : 'input');
    const resolvedCategory =
      data.promptCategory ?? (data.modelId === 'deepseek/deepseek-v4.1-flash' ? 'heavy' : 'default');

    const result = await recordTokenUsageAtomic({
      userId: user.id,
      modelId: data.modelId,
      role: resolvedRole,
      input: data.input,
      output: data.output,
      reasoning: data.reasoning,
      cacheRead: data.cacheRead,
      cacheWrite: data.cacheWrite,
      promptCategory: resolvedCategory,
      requestId: data.requestId
    });

    if (!result.ok && 'code' in result) {
      const status =
        result.code === 'USER_BLOCKED'
          ? 403
          : result.code === 'MAINTENANCE_MODE'
            ? 503
            : result.code === 'MODEL_DISABLED'
              ? 400
              : result.code === 'STARTER_LIMIT_REACHED' || result.code === 'FREE_BYOK_ONLY'
                ? 402
                : 404;
      sendJson(res, status, {
        ok: false,
        error: result.error,
        code: result.code,
        entitlement: result.entitlement
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      deduplicated: result.deduplicated,
      exhausted: result.exhausted,
      limitReached: result.exhausted,
      message: result.exhausted ? 'Starter limit reached' : undefined,
      entitlement: result.entitlement
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'usage_handler_failed', { error });
    sendError(res, 500, 'Failed to record token usage.');
  }
}

export async function modelRouteHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    const user = await requireAuthenticatedUser(req, res, { checkCsrf: true });
    if (!user) return;

    const raw = await readJsonBody<Record<string, unknown>>(req, { maxBytes: BODY_LIMITS.refine });
    const parsed = RouteRequestSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message || 'Invalid model routing payload.', 'INVALID_ROUTE_PAYLOAD');
      return;
    }

    const decision = selectStarterModels(parsed.data.prompt, parsed.data.task as StarterInputTask);
    const liveModels = await listModels().catch(() => []);
    const heavyCfg = liveModels.find((m) => m.id === STARTER_HEAVY_OUTPUT.id);
    const defaultCfg = liveModels.find((m) => m.id === STARTER_DEFAULT_OUTPUT.id);
    const heavyPct = heavyCfg ? heavyCfg.heavySharePct : 10;
    const defaultPct = defaultCfg ? defaultCfg.heavySharePct : 100 - heavyPct;

    let finalOutputModel = decision.outputModel;
    let finalCategory = decision.category;
    if (heavyCfg && !heavyCfg.enabled && defaultCfg?.enabled) {
      finalOutputModel = STARTER_DEFAULT_OUTPUT;
      finalCategory = 'default';
    } else if (heavyPct === 100 && heavyCfg?.enabled) {
      finalOutputModel = STARTER_HEAVY_OUTPUT;
      finalCategory = 'heavy';
    } else if (heavyPct === 0 && defaultCfg?.enabled) {
      finalOutputModel = STARTER_DEFAULT_OUTPUT;
      finalCategory = 'default';
    }

    sendJson(res, 200, {
      ok: true,
      inputModel: decision.inputModel,
      outputModel: finalOutputModel,
      category: finalCategory,
      routingRatio: {
        defaultPct,
        heavyPct
      }
    });
  } catch (error) {
    if (sendIfRejected(res, error)) return;
    logEvent('error', 'model_route_failed', { error });
    sendError(res, 500, 'Failed to route Starter model.');
  }
}
