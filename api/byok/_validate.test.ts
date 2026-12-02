import assert from 'node:assert/strict';
import test from 'node:test';
import { BODY_LIMITS, FIELD_LIMITS } from '../_validate.js';
import { budgetRequest } from '../ai/_budget.js';
import { listCustomModels } from './_validate.js';

test('listCustomModels extracts contextWindow across standard OpenAI/OpenRouter/Gemini field aliases', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'm-window', context_window: 131_072 },
          { id: 'm-length', context_length: 200_000 },
          { id: 'm-max-length', max_context_length: 65_536 },
          { id: 'm-top-provider', top_provider: { context_length: 256_000 } },
          { id: 'm-limits', limits: { context_window: 1_000_000 } },
          { id: 'm-input-limit', input_token_limit: 524_288 },
          { id: 'm-embed', supports: { chat: false }, context_window: 8_192 }
        ]
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )) as unknown as typeof fetch;

  try {
    const models = await listCustomModels('https://gateway.example/v1', 'test-key');
    assert.deepEqual(models, [
      { id: 'm-window', contextWindow: 131_072 },
      { id: 'm-length', contextWindow: 200_000 },
      { id: 'm-max-length', contextWindow: 65_536 },
      { id: 'm-top-provider', contextWindow: 256_000 },
      { id: 'm-limits', contextWindow: 1_000_000 },
      { id: 'm-input-limit', contextWindow: 524_288 }
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chat limits and budgetRequest honour bounded clientContextWindow for unknown custom models', () => {
  assert.ok(BODY_LIMITS.chat >= 10_000_000);
  assert.ok(FIELD_LIMITS.chatMessageChars >= 600_000);

  const longPrompt = 'Refactor the distributed state machine and preserve invariants. '.repeat(3_500); // ~213k chars
  const withoutClientWindow = budgetRequest('custom', 'totally/unknown-custom-model', [{ role: 'user', content: longPrompt }]);
  assert.ok(withoutClientWindow.trimmed > 0, 'default 32k window trims a 213k prompt');

  const withClientWindow = budgetRequest(
    'custom',
    'totally/unknown-custom-model',
    [{ role: 'user', content: longPrompt }],
    undefined,
    0,
    256_000
  );
  assert.equal(withClientWindow.trimmed, 0, 'discovered 256k custom window keeps the full prompt intact');
  assert.equal(withClientWindow.messages[0].content, longPrompt);
});
