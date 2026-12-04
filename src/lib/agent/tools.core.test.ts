import assert from 'node:assert/strict';
import test from 'node:test';
import { locateUniqueMatch, runTool } from './tools';

function withBridge(stub: Record<string, unknown>, body: () => Promise<void>) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
	Object.defineProperty(globalThis, 'window', { value: { shadroxDesktop: stub }, configurable: true, writable: true });
	return body().finally(() => {
		if (previous) Object.defineProperty(globalThis, 'window', previous);
		else delete (globalThis as { window?: unknown }).window;
	});
}

function readFileStub(files: Record<string, string>) {
	return {
		readFile: async (_id: string, path: string) => {
			const content = files[path];
			if (content === undefined) throw Object.assign(new Error(`ENOENT: no such file '${path}'`), { code: 'ENOENT' });
			return { name: path, content, version: 'v1' };
		}
	};
}

function globFilesStub(files: string[]) {
	return {
		globFiles: async (_id: string, _pattern: string, _cap: number) => ({ files, truncated: false })
	};
}

// --- Task 2: smart quote / em-en dash canonicalization via locateUniqueMatch ---

test('locateUniqueMatch canonicalizes curly double quotes to straight quotes', () => {
	const content = 'const msg = "hello world";\n';
	const snippet = 'const msg = \u201Chello world\u201D;\n';
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'found');
	assert.equal((result as { mode?: string }).mode, 'quote-canonicalized');
});

test('locateUniqueMatch canonicalizes curly single quotes', () => {
	const content = "it's fine\n";
	const snippet = "it\u2019s fine\n";
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'found');
	assert.equal((result as { mode?: string }).mode, 'quote-canonicalized');
});

test('locateUniqueMatch canonicalizes em dash and en dash to hyphen', () => {
	const content = 'items = [a-b, c-d]\n';
	const snippet = 'items = [a\u2014b, c\u2013d]\n';
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'found');
	assert.equal((result as { mode?: string }).mode, 'quote-canonicalized');
});

test('locateUniqueMatch canonicalizes when content has curly quotes and snippet is straight', () => {
	const content = 'const msg = \u201Chello world\u201D;\n';
	const snippet = 'const msg = "hello world";\n';
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'found');
	assert.equal((result as { mode?: string }).mode, 'quote-canonicalized');
});

test('locateUniqueMatch reports ambiguous when canonical match occurs multiple times', () => {
	const content = 'say("hi")\nsay("hi")\n';
	const snippet = 'say(\u201Chi\u201D)\n';
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'ambiguous');
	assert.deepEqual(result.lines, [1, 2]);
});

test('locateUniqueMatch returns not_found when nothing canonicalizes', () => {
	const content = 'nothing here\n';
	const snippet = 'totally different\n';
	const result = locateUniqueMatch(content, snippet);
	assert.equal(result.status, 'not_found');
});

// --- Task 4: closestRegion returns exactly a 10-line numbered snippet ---

	test('patch_lines anchor mismatch hint shows exactly 10 numbered lines around the closest region', async () => {
		const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}: ordinary content`);
		lines[14] = 'line 15: keep this line here';
		const content = lines.join('\n');
		await withBridge(readFileStub({ 'src/lines.ts': content }), async () => {
			const outcome = await runTool('ws', {
				name: 'patch_lines',
				args: { path: 'src/lines.ts', start_line: 1, end_line: 3, replacement: 'replaced\n', expected_anchor: 'keep this line' }
			});
			assert.equal(outcome.ok, false);
			assert.ok(outcome.error, 'expected an error with a closest-region hint');
			const numbered = (outcome.error as string).split('\n').filter((line) => /^\d+\| /.test(line));
			assert.equal(numbered.length, 10, 'closestRegion excerpt must be exactly 10 lines');
			assert.ok(outcome.error.includes('around line 15'), 'hint reports the closest line');
		});
	});

// --- Task 3: camelCase fuzzy ranking in find_files ---

test('find_files ranks camelCase shorthand queries (uoc -> useOrchestrationController.ts)', async () => {
	const files = [
		'src/useOrchestrationController.ts',
		'src/useOtherThing.ts',
		'src/utils/helper.ts',
		'src/App.ts',
		'src/components/Button.tsx'
	];
	await withBridge(globFilesStub(files), async () => {
		const outcome = await runTool('ws', { name: 'find_files', args: { query: 'uoc' } });
		assert.equal(outcome.ok, true);
		assert.ok((outcome.content as string).includes('useOrchestrationController.ts'), 'fuzzy ranking surfaces the camelCase shorthand target');
	});
});
