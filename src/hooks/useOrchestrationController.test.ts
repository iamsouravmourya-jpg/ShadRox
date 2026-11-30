import assert from 'node:assert/strict';
import test from 'node:test';
import { composeLoopAnswer } from './useOrchestrationController';

test('a structured finish summary is the final answer, not streamed or tool-only text', () => {
  const summary = [
    'Updated the footer copy.',
    'Files changed: src/Footer.tsx',
    'NOT VERIFIED: no successful check ran after the last change.',
    'Could not do: update the screenshot.',
    'How to test: run npm run dev and open the footer.'
  ].join('\n');
  const answer = composeLoopAnswer({
    text: 'Step 3 — finish:',
    finish: { summary, blocked: null }
  }, 'Earlier streamed prose');

  assert.equal(answer, summary);
  assert.match(answer, /Files changed: src\/Footer\.tsx/);
  assert.match(answer, /NOT VERIFIED/);
  assert.match(answer, /Could not do:/);
  assert.match(answer, /How to test:/);
});

test('blocked text is appended once when the finish summary does not already include it', () => {
  const appended = composeLoopAnswer({
    text: '',
    finish: { summary: 'Updated the parser.', blocked: 'The fixture is missing.' }
  });
  assert.equal(appended, 'Updated the parser.\n\n> Stopped early: The fixture is missing.');

  const rendered = 'Updated the parser.\nBlocked: The fixture is missing.';
  assert.equal(composeLoopAnswer({
    text: '',
    finish: { summary: rendered, blocked: 'The fixture is missing.' }
  }), rendered);
});

test('a successful finish never falls through to a blank or finish-placeholder answer', () => {
  assert.equal(composeLoopAnswer({
    text: 'Step 4 — finish:',
    finish: { summary: '   ', blocked: null }
  }, 'Step 2 — finish:'), 'Turn finished.');
  assert.equal(composeLoopAnswer({
    text: 'Step 4 — finish',
    finish: { summary: '', blocked: null }
  }), 'Turn finished.');
});

test('loops without finish retain the normal prose fallback order', () => {
  assert.equal(composeLoopAnswer({ text: 'Loop prose.' }, 'Earlier prose.'), 'Loop prose.');
  assert.equal(composeLoopAnswer({ text: '' }, 'Earlier prose.'), 'Earlier prose.');
});
