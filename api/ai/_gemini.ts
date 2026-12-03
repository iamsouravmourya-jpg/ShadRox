import { createSseDecoder } from '../../src/lib/sse.js';
import { DEFAULT_MAX_OUTPUT, resolveBudgetCapabilities } from '../../src/lib/modelCapabilities.js';
import { estimateTokens, readErrorPayload, sanitizeErrorMessage } from '../_http.js';
import { promptCacheReport, shapeStablePrefix } from './_promptCache.js';
import { UpstreamError, mergeGeminiUsage, usageFields, type ChatMessage, type StreamRequest, type StreamResult, type StreamSink, type TokenUsage, type ToolCallEntry } from './_types.js';
import { rejectsNativeTools, rejectsToolCall, geminiFunctionParameters } from './_toolCalls.js';
import { AttemptCounter, fetchUpstream, type MeteredStreamResult } from './_upstream.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Gemini's cache placement, the `system_instruction_prefix` mode of
 * `./_promptCache.ts`: the REST format has no per-message cache field and no
 * `cachedContent` marker is created here (see that file's header for why), but
 * `systemInstruction` is the one block the API keeps outside the turn list, and
 * implicit context caching bills the reused leading prefix back as
 * `usageMetadata.cachedContentTokenCount`. So the marker this family gets is:
 * every stable block — the caller's instruction and any inline system turn —
 * hoisted into `systemInstruction` in a fixed order, `contents` append-only,
 * volatile turn last.
 *
 * `shapeStablePrefix` is idempotent, so routes that already shaped their
 * messages (`chat.ts`) are unaffected and routes that did not get the same
 * guarantee.
 */
function cacheShaped(request: StreamRequest): ChatMessage[] {
  return shapeStablePrefix(request.provider, request.model, request.messages).messages;
}

function isInlineSystemInstruction(message: ChatMessage): boolean {
  return message.role === 'system' && !message.content.trimStart().startsWith('[WORKING MEMORY');
}

function buildSystemInstruction(request: StreamRequest, shaped: readonly ChatMessage[]): string {
  const inline = shaped
    .filter(isInlineSystemInstruction)
    .map((message) => message.content);
  return [request.systemInstruction, ...inline]
    .filter((value): value is string => Boolean(value && value.trim()))
    .join('\n\n');
}

function buildContents(request: StreamRequest, shaped: readonly ChatMessage[]) {
  const entries = shaped
    .filter((message) => !isInlineSystemInstruction(message))
    .map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [
        { text: message.content },
        ...(message.imageData ? [{
          inlineData: {
            mimeType: message.imageData.slice(5, message.imageData.indexOf(';')),
            data: message.imageData.slice(message.imageData.indexOf(',') + 1)
          }
        }] : [])
      ]
    }));
  // Gemini 400s unless turns strictly alternate user/model. Tool observations
  // arrive as user turns and empty assistant turns are stripped upstream
  // (chat.ts), so adjacent same-role entries must become ONE content whose
  // parts keep their original order — never reordered or dropped.
  const contents: typeof entries = [];
  for (const entry of entries) {
    const previous = contents[contents.length - 1];
    if (previous && previous.role === entry.role) previous.parts.push(...entry.parts);
    else contents.push(entry);
  }
  return contents;
}

export async function streamGemini(request: StreamRequest, sink: StreamSink): Promise<StreamResult> {
  const { apiKey, model, temperature, thinking, signal } = request;
  // The key travels in the documented `x-goog-api-key` header, never as a `?key=`
  // query parameter: query strings get written into proxy/CDN logs and can be
  // echoed back inside upstream error bodies.
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const shaped = cacheShaped(request);
  const contents = buildContents(request, shaped);
  const systemText = buildSystemInstruction(request, shaped);
  const attempts = new AttemptCounter();
  const droppedFeatures: string[] = [];
  const maxOutputTokens = resolveBudgetCapabilities(request.provider, model).maxOutput ?? DEFAULT_MAX_OUTPUT;
  let servedModel: string | undefined;

  const send = (generationConfig: Record<string, unknown>, withTools: boolean) =>
    fetchUpstream(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents,
          ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
          generationConfig,
          ...(withTools && request.toolDefinitions?.length
            ? {
                tools: [{
                  functionDeclarations: request.toolDefinitions.map((tool) => {
                    // Gemini only accepts its OpenAPI schema subset; the raw
                    // JSON-Schema ShadRox sends OpenAI-family providers carries
                    // keys (additionalProperties, empty properties) Gemini 400s.
                    const parameters = geminiFunctionParameters(tool.parameters);
                    return {
                      name: tool.name,
                      description: tool.description,
                      ...(parameters ? { parameters } : {})
                    };
                  })
                }],
                toolConfig: { functionCallingConfig: { mode: 'AUTO' } }
              }
            : {})
        })
      },
      signal,
      2,
      attempts
    );

  const baseConfig: Record<string, unknown> = { temperature, maxOutputTokens };
  if (thinking) {
    // Not every Gemini model exposes a thinking budget, so a rejection of this
    // field falls back to a plain request instead of failing the whole turn.
    baseConfig.thinkingConfig = { thinkingBudget: thinking === 'high' ? 8192 : 0 };
  }

  // Gemini reports schema and feature mismatches as a bare 400 "Request
  // contains an invalid argument" with no field name. Tools and thinking are
  // the two optional features this route adds, so a generic 400 drops them one
  // at a time instead of killing a turn over a capability the model never had.
  // Auth-shaped 400s are excluded: dropping features cannot fix a bad key.
  const isGenericInvalidArgument = (status: number, body: string) =>
    status === 400 &&
    /invalid argument|invalid json|unknown name|unsupported|not supported|validation/i.test(body) &&
    !/api.?key|permission|unauthenticated|credential/i.test(body);

  let withTools = Boolean(request.toolDefinitions?.length);
  let response = await send(baseConfig, withTools);
  let payload = response.ok ? '' : await readErrorPayload(response);

  if (!response.ok && withTools &&
    (rejectsNativeTools(payload) || rejectsToolCall(payload) || isGenericInvalidArgument(response.status, payload))) {
    withTools = false;
    droppedFeatures.push('tools');
    response = await send(baseConfig, withTools);
    payload = response.ok ? '' : await readErrorPayload(response);
  }

  if (!response.ok && thinking &&
    (/thinking|generation_config|Unknown name/i.test(payload) || isGenericInvalidArgument(response.status, payload))) {
    droppedFeatures.push('thinking');
    response = await send({ temperature, maxOutputTokens }, withTools);
    payload = response.ok ? '' : await readErrorPayload(response);
  }

  if (!response.ok) {
    if (isGenericInvalidArgument(response.status, payload)) {
      throw new UpstreamError(
        `${payload} Gemini kept rejecting the request after optional features were dropped — try a different Gemini model; some accept neither tools nor thinking budgets.`,
        response.status
      );
    }
    throw new UpstreamError(payload, response.status);
  }

  let fullText = '';
  let usage: TokenUsage = {};
  let finishReason: string | null = null;
  const toolCalls: ToolCallEntry[] = [];

  const decoder = createSseDecoder(({ data }) => {
    if (!data || data === '[DONE]') return;

    let parsed: any;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }

    const blockReason = parsed?.promptFeedback?.blockReason;
    if (blockReason) {
      throw new UpstreamError(`Model blocked the request (${blockReason}).`, 400);
    }

    const candidate = parsed?.candidates?.[0];
    const parts = candidate?.content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const functionCall = part?.functionCall;
        if (typeof functionCall?.name === 'string' && functionCall.name) {
          const args = functionCall.args && typeof functionCall.args === 'object' && !Array.isArray(functionCall.args)
            ? JSON.stringify(functionCall.args)
            : typeof functionCall.args === 'string' && functionCall.args.trim()
              ? functionCall.args
              : '{}';
          toolCalls.push({
            id: typeof functionCall.id === 'string' && functionCall.id ? functionCall.id : `gemini_${toolCalls.length}`,
            name: functionCall.name,
            arguments: args
          });
        }
        if (typeof part?.text !== 'string' || !part.text) continue;
        if (part.thought === true) sink.reasoning(part.text);
        else {
          fullText += part.text;
          sink.delta(part.text);
        }
      }
    }

    if (typeof candidate?.finishReason === 'string') finishReason = candidate.finishReason;
    if (typeof parsed?.modelVersion === 'string' && parsed.modelVersion.trim()) {
      servedModel = parsed.modelVersion.trim();
    }
    usage = mergeGeminiUsage(usage, parsed?.usageMetadata);
  });

  try {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Gemini returned an empty stream.');
    const textDecoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      decoder.push(textDecoder.decode(value, { stream: true }));
    }
    decoder.flush();
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof UpstreamError) throw error;
    // Scrub again: transport-level failures can quote the request.
    throw new Error(sanitizeErrorMessage(error, 'Gemini stream failed.'));
  }

  if (toolCalls.length > 0) sink.toolCalls(toolCalls);

  if (!fullText.trim() && toolCalls.length === 0) {
    if (finishReason === 'SAFETY') throw new UpstreamError('Model blocked the response due to safety filters.', 400);
    // Same length-specific honesty as the OpenAI-family adapters: an empty
    // reply cut at the output limit is not a generic "empty response".
    throw new Error(
      finishReason === 'MAX_TOKENS'
        ? 'Model hit its output limit before writing an answer. Try a higher limit or a shorter prompt.'
        : 'Model returned an empty response.'
    );
  }

  // Tool-call output is generated output too: the text-estimate fallback must
  // count it exactly like the visible prose, or a tool-only turn bills as zero.
  const toolText = toolCalls.map((call) => `${call.name}${call.arguments}`).join('');
  const result: MeteredStreamResult = {
    tokens: usage.total || estimateTokens(fullText + toolText),
    ...usageFields(usage),
    finishReason,
    usageSource: usage.total ? 'provider' : 'estimated',
    attempts: attempts.count,
    promptCache: promptCacheReport(shapeStablePrefix(request.provider, model, request.messages, {
      systemInstruction: request.systemInstruction,
      toolDefinitions: withTools ? request.toolDefinitions : undefined
    })),
    ...(servedModel ? { servedModel } : {}),
    ...(droppedFeatures.length > 0 ? { droppedFeatures: [...droppedFeatures] } : {})
  };
  return result;
}
