import type { IncomingMessage, ServerResponse } from 'node:http';

import { dispatchApiRoute } from './_routes.js';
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

function notFound(res: ApiResponse): void {
  sendJson(res, 404, { error: 'Not found.' });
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
    const matched = await dispatchApiRoute(req as ApiRequest, res as ApiResponse);
    if (!matched) notFound(res as ApiResponse);
  } catch (error) {
    if (error instanceof RequestRejectedError) {
      sendJson(res, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error('[api] catch-all failed', error);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error.' });
  }
}