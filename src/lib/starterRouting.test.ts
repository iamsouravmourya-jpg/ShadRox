import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTER_DEFAULT_OUTPUT,
  STARTER_HEAVY_OUTPUT,
  STARTER_INPUT_MODELS,
  STARTER_OUTPUT_MODELS,
  STARTER_PLAN,
  isAllowedStarterModel,
  selectStarterInputModel,
  selectStarterModels
} from './starterRouting';

test('Starter plan allowance equals 6M+4M input and 2M+1M output at ₹649 one-time', () => {
  assert.equal(STARTER_PLAN.priceInr, 649);
  assert.equal(STARTER_PLAN.oneTime, true);
  assert.equal(STARTER_PLAN.baseInputTokens, 6_000_000);
  assert.equal(STARTER_PLAN.giftInputTokens, 4_000_000);
  assert.equal(STARTER_PLAN.inputTokens, 10_000_000);
  assert.equal(STARTER_PLAN.baseOutputTokens, 2_000_000);
  assert.equal(STARTER_PLAN.giftOutputTokens, 1_000_000);
  assert.equal(STARTER_PLAN.outputTokens, 3_000_000);
});

test('Starter input models include the 3 cheap models and output models match 90/10 spec', () => {
  assert.deepEqual(
    STARTER_INPUT_MODELS.map((m) => m.id),
    ['anthropic/claude-haiku-5.5', 'qwen/qwen3.7-flash', 'openai/gpt-6-luna']
  );
  assert.deepEqual(
    STARTER_OUTPUT_MODELS.map((m) => m.id),
    ['qwen/qwen3.8-flash', 'deepseek/deepseek-v4.1-flash']
  );
  assert.equal(isAllowedStarterModel('qwen/qwen3.8-flash'), true);
  assert.equal(isAllowedStarterModel('unknown/model'), false);
});

test('selectStarterInputModel chooses task-appropriate cheap input model', () => {
  assert.equal(selectStarterInputModel('context').id, 'anthropic/claude-haiku-5.5');
  assert.equal(selectStarterInputModel('vision').id, 'qwen/qwen3.7-flash');
  assert.equal(selectStarterInputModel('indexing').id, 'openai/gpt-6-luna');
});

test('selectStarterModels routes normal prompts to default (~90%) and heavy prompts to DeepSeek (~10%)', () => {
  const normal = selectStarterModels('Fix the button padding in Navbar.tsx');
  assert.equal(normal.category, 'default');
  assert.equal(normal.outputModel.id, STARTER_DEFAULT_OUTPUT.id);

  const heavy = selectStarterModels('Refactor the core engine architecture across 8 files');
  assert.equal(heavy.category, 'heavy');
  assert.equal(heavy.outputModel.id, STARTER_HEAVY_OUTPUT.id);
});
