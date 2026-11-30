import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ThinkingStatus,
  ToolActivityFeed,
  summarizeToolArguments,
  summarizeToolOutput
} from './AssistantActivityView';

test('large write arguments keep the path and size but omit the file body', () => {
  const body = `export const UNIQUE_FILE_BODY_MARKER = '${'x'.repeat(5000)}';`;
  const apiKey = 'sk-1234567890abcdef1234567890abcdef';
  const summary = summarizeToolArguments({ path: 'src/large.ts', content: body, apiKey });

  assert.match(summary, /src\/large\.ts/);
  assert.match(summary, /body omitted/);
  assert.match(summary, /5,\d{3} chars/);
  assert.match(summary, /\d+\.\d KB/);
  assert.ok(!summary.includes('UNIQUE_FILE_BODY_MARKER'));
  assert.ok(!summary.includes(apiKey));
  assert.match(summary, /REDACTED/);
});

test('edit and nested patch bodies are summarized without hiding their paths', () => {
  const original = `ORIGINAL_MARKER${'a'.repeat(1200)}`;
  const updated = `UPDATED_MARKER${'b'.repeat(1400)}`;
  const edit = summarizeToolArguments({ path: 'src/edit.ts', original, updated });
  assert.match(edit, /src\/edit\.ts/);
  assert.match(edit, /original/);
  assert.match(edit, /updated/);
  assert.ok(!edit.includes('ORIGINAL_MARKER'));
  assert.ok(!edit.includes('UPDATED_MARKER'));

  const patch = summarizeToolArguments({
    patches: [{ path: 'src/nested.ts', old: original, new: updated }]
  });
  assert.match(patch, /src\/nested\.ts/);
  assert.match(patch, /body omitted/);
  assert.ok(!patch.includes('ORIGINAL_MARKER'));
  assert.ok(!patch.includes('UPDATED_MARKER'));

  const arrayBody = `ARRAY_BODY_MARKER${'c'.repeat(1200)}`;
  const contentArray = summarizeToolArguments({ content: [arrayBody] });
  assert.match(contentArray, /body omitted/);
  assert.ok(!contentArray.includes('ARRAY_BODY_MARKER'));
});

test('small arguments redact credential-like values before display', () => {
  const token = 'Bearer abcdefghijklmnopqrstuvwxyz123456';
  const password = 'super-secret-password';
  const summary = summarizeToolArguments({
    command: `curl -H "Authorization: ${token}" https://example.test`,
    password
  });

  assert.ok(!summary.includes(token));
  assert.ok(!summary.includes(password));
  assert.match(summary, /REDACTED/);
});

test('tool output stays bounded and retains final verification evidence', () => {
  const output = `${'noise\n'.repeat(500)}FINAL_VERDICT: 12 tests passed\nVERIFICATION_OK`;
  const summary = summarizeToolOutput(output);

  assert.ok(summary.length <= 2000);
  assert.match(summary, /chars omitted/);
  assert.match(summary, /FINAL_VERDICT: 12 tests passed/);
  assert.match(summary, /VERIFICATION_OK/);
});

test('thinking status shows only duration and word count, never raw reasoning', () => {
  const reasoning = 'unrelated private provider reasoning that must not reach the DOM';
  const html = renderToStaticMarkup(React.createElement(ThinkingStatus, {
    reasoning,
    durationMs: 1234
  }));

  assert.ok(!html.includes(reasoning));
  assert.match(html, /Thought for 1\.2s/);
  assert.match(html, /10 words/);
  assert.ok(!html.includes('<details'));
  assert.ok(!html.includes('Show details'));
  assert.ok(!html.includes('<button'));
});

test('completed operations feed is collapsed and does not render raw bodies or output', () => {
  const html = renderToStaticMarkup(React.createElement(ToolActivityFeed, {
    streaming: false,
    tools: [{
      name: 'write_file',
      label: 'write_file · src/large.ts',
      ok: true,
      input: { path: 'src/large.ts', content: `RAW_BODY_${'x'.repeat(2000)}` },
      output: 'RAW_TOOL_OUTPUT_MARKER'
    }]
  }));

  assert.match(html, /Operations/);
  assert.ok(!html.includes('RAW_BODY_'));
  assert.ok(!html.includes('RAW_TOOL_OUTPUT_MARKER'));
});
