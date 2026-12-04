# newversion.md — ShadRox End-to-End Core Execution Engine

Strictly read-only architectural study of the ShadRox End-to-End Core Execution Engine:

`Prompt -> Context/OryTree -> ToolLoop -> Tools -> Verify -> Finish`

Scope: the agent execution core only. Explicitly excluded: UI/UX, preview pane, terminal panels, editor/explorer chrome, SCM panel, billing, auth, web pages, landing, installer/packaging, Electron main process. No code is copied; references to aider/cline/OpenHands/void/zed are pattern-level only (manifests at `reference/manifests/*.md`), kept to constants and design ideas.

Sources (ShadRox, `src/lib/agent/` unless noted):
- `promptDiscipline.ts` — Prompt
- `repoMap.ts`, `semanticIndex.ts` — Context / OryTree
- `toolLoop.ts` — ToolLoop
- `tools.ts` — Tools
- `verifyProject.ts`, `finishTool.ts` — Verify / Finish
- `runPolicy.ts`, `toolGatekeeper.ts` — permission modes + tool gating
- `turnState.ts` — per-turn read/change/verify state
- `useContextBuilder.ts` (`src/hooks/`) — context assembly into the system prompt

---

## 1. Prompt — `src/lib/agent/promptDiscipline.ts`

The prompt is a static array of rule strings kept at index 0 so provider prefix caching is stable. Three rule blocks plus an investigation protocol:

### `CONVERSATIONAL_PROMPT_CORE` (lines 5–9)
Senior AI software engineering partner persona. Zero claims without proof; no invented files/edits/runs; single language per sentence.

### `CHAT_PROMPT_CORE` (lines 11–24)
Engineer-to-engineer personality: brutal honesty, zero sugar-coating, unverified items stated at end as `Not checked: <what>` or `Unverified: <reason>`. Style: <=200 words questions, <=500 reviews, lead with the result, crisp bullets, bold for verdicts, backticks for code only.

### `TOOL_DISCIPLINE_RULES` (lines 26–47)
The load-bearing tool contract:
- Exploration asks must run read/search tools first — never answer from memory or write fake checklists via `update_tasks` (line 28).
- Never cite file contents not read this turn (line 29).
- Architecture first: inspect `package.json`, router/framework configs, conventions via `read_file`/`list_directory` before writing (line 30).
- Read before write: `read_files` for several files in one call, `read_file` with `start_line`/`end_line` on >400-line files, 300–400 line chunks, copy original lines verbatim (line 31).
- Verify once, honestly: after write/edit/patch_lines/apply_patch/delete, run `verify` (or `problems` on changed files) exactly once and fix real failures before `finish`. Docs-only turns exempt. Trust a passing `run_command` exit 0 over a disagreeing check — never re-run to double-check (line 36).
- Never output code blocks in chat as a substitute for tool calls; never claim to run commands without `run_command` (line 37).
- Finish honestly & evidence-only: name touched files in `files_changed`, set `verified` strictly from observed checks, report unverified items in `could_not_do`, give concrete `how_to_test` (line 42).

### `INVESTIGATION_PROTOCOL` (lines 49–55)
Read-only audit contract: do not guess from a directory tree or 1–2 files; batch reads via `read_files`, cross-reference via `outline`/`get_symbol`/`find_references`/`get_dependents`; on broad audits inspect >=6 distinct workspace source files and cite verified `file:line` evidence before `finish`; strict audit rule — never run full production builds or heavy test suites during read-only audits unless explicitly asked (line 54).

### `isBroadInvestigationOrAuditPrompt(prompt)` (lines 69–81)
Regex-gated classifier (`BROAD_AUDIT_OR_INVESTIGATION_RE` line 57, `BROAD_REVIEW_SCOPE_RE` line 59, `SINGLE_FILE_EXPLICIT_RE` line 61). A prompt is broad when it names codebase/repo/workspace/project scope plus a review/audit verb, unless it mentions exactly one file. Used by the tool loop to enforce the 6-file inspection floor (toolLoop.ts:713–714).

**Reference cross-check:** OpenHands' planning boundaries (`reference/openhands.md` rows 1, 10) and the "anti-chattering" rule ("DO NOT show the entire updated function/file") echo ShadRox's read-before-write and verify-once rules. aider's edit-format system prompts (`reference/aider.md` row 29) mirror `TOOL_DISCIPLINE_RULES` line 31's verbatim-line requirement.

---

## 2. Context / OryTree — `src/lib/agent/repoMap.ts`, `semanticIndex.ts`, `src/hooks/useContextBuilder.ts`

### 2.1 Ranked repo map (aider port) — `repoMap.ts` lines 1–48

`repoMap.ts` is a port of aider's `repomap.py`/`special.py` (Apache-2.0, aider's "Building a better repository map"). The file header (lines 13–48) documents what is 1:1 vs adapted:

**1:1 with aider:**
- Identifier -> definitions graph; file-node personalization (`100 / num_files` prior scale, max-not-sum for mentioned files, path-component matching against mentioned identifiers).
- Edge multipliers: mentioned ident ×10, long snake/kebab/camel names ×10, `_`-prefixed ×0.1, >5 definers ×0.1, referencer-is-a-chat-file ×50, `sqrt(reference count)` dampening.
- 0.1 self-edge for definitions nobody references; PageRank distribution across out-edges into per-(file, identifier) ranks; descending (rank, file, ident) sort; chat-file exclusion from rendered map; important-files prefix; binary search packing ranked tags into token budget.
- Power iteration identical to networkx pagerank (alpha/damping 0.85, tol 1e-6, max_iter 100), with aider's ZeroDivisionError fallback to an unpersonalized run.

**Adapted:**
- tree-sitter tag extraction replaced by the regex signature extractor from `../repoMap` plus identifier tokenization of file bytes (aider's pygments Name-token backfill applied everywhere).
- aider's common-file demotion ported as a 0.1x multiplier (`isDemotedFile`, lines 211–219).
- tiktoken `token_count` replaced with chars/4 estimate (`CHARS_PER_TOKEN = 4`, line 116).

Key constants (lines 114–131):
- `DEFAULT_MAP_TOKENS = 1024` (aider `map_tokens`)
- `CHARS_PER_TOKEN = 4`
- `LARGE_REPO_THRESHOLD = 3_000` → Active-Package Mode
- `MAX_MAP_FILES = 1_500`, `MAX_MAP_TOTAL_BYTES = 6_000_000`
- `DEMOTION = 0.1`, `PAGERANK_DAMPING = 0.85`, `PAGERANK_MAX_ITERATIONS = 100`, `PAGERANK_TOLERANCE = 1e-6`, `AIDER_ERROR_TOLERANCE = 0.15`, `CHAT_REFERER_MUL = 50`

Important files (`isImportantFile`, lines 192–198): aider's `ROOT_IMPORTANT_FILES` (lines 141–189) plus `.github/workflows/*.yml`.

### 2.2 OryTree — unified RepoMap + Feature-Grouped Architecture Tree — `repoMap.ts` lines 1495–1957

OryTree reuses the same aider graph and FileTags cache (incremental, content-hash keyed, lines 349–362) so a 1,500-file repo rebuilds in milliseconds. It adds the other half a refactor needs: which product domain a file belongs to, and its blast radius.

**Domains** (`ORY_DOMAIN_ORDER`, line 1505): `LANDING`, `AUTH`, `DASHBOARD`, `BILLING`, `SETTINGS`, `API`, `SHARED`. Labels at lines 1508–1516.

**Node** (`OryFileNode`, lines 1528–1536): `relFname`, `refs` (distinct files pointing at it = blast radius), `rank` (PageRank 0..1), `symbols` (top exported names, capped at `ORY_MAX_SYMBOLS = 4`, line 1566).

**Domain** (`OryDomain`, lines 1538–1545): `id`, `label`, `files`, `totalRefs`, `relevanceScore` (query + activeFile + mentionedPaths relevance used to prioritize budget).

**Tree** (`OryTree`, lines 1547–1561): `domains`, `graph` (cached for `get_dependents`), `nodeRank`, `refCounts`, `fileCount`, `truncated`, `enterpriseMode`, `totalWorkspaceFiles`, `directoryIndex`.

`buildOryTree(rootPath, opts)` (lines 1682–): collects map inputs, parses mentions from query, classifies each file into a domain (`classifyOryDomain`, lines 1580–1624 using path keywords + concept-synonym clusters + import-edge inheritance), builds the graph, computes ranks/ref-counts, and returns the tree. `renderOryTree(tree, tokenBudget)` (lines 1869+) renders each domain as a compact tree with `[refs: N]` badges and top symbols, honoring the token budget — domains sorted by query/activeFile relevance under tight budget.

`get_dependents` reads blast radius from the OryTree import graph (`codeIntel.ts` lines 463–517): exact downstream consumers, memoized per workspace (`getCachedOryGraph`/`invalidateOryTreeCache`, repoMap.ts lines 448–475), invalidated when workspace files change.

### 2.3 Semantic index — `semanticIndex.ts`

Local incremental semantic search (lines 12–28). Index: line-bounded chunks with extracted symbols, keyed by the bridge's content-hash version (refresh re-chunks only changed files). Enumeration via `listDirectory`; contents via bounded `loadFiles` batch. Small indexes cache in localStorage; multi-MB enterprise indexes persist in Electron userData/IndexedDB with FNV-1a envelope integrity.

Ranking: BM25 over camelCase-split tokens with concept-synonym expansion, symbol boosts, path boosts — dependency-free, always available. When the user has a Gemini BYOK key, the BM25 shortlist (16 candidates, `EMBED_SHORTLIST`, line 42) is re-ranked with `text-embedding-004` cosine similarity (hybrid, `EMBED_MODEL` line 43, `EMBED_TIMEOUT_MS` line 44). No key required; embedding failure degrades honestly.

Constants: `MAX_INDEX_FILES = 3_000`, `MAX_INDEX_CHUNKS = 12_000`, `MAX_FILE_BYTES = 200_000`, `MAX_BATCH_BYTES = 3_000_000`, `LOAD_BATCH_SIZE = 40`, `MAX_DEPTH = 8`, `CHUNK_TARGET_CHARS = 1_200`, `CHUNK_MAX_LINES = 60`, `REFRESH_THROTTLE_MS = 20_000`.

### 2.4 Context assembly — `src/hooks/useContextBuilder.ts`

`useContextBuilder.ts` builds the system prompt per turn (lines 662–740):
1. Tool lines from `describeTools`/`describeNativeToolNotes` (cached by key).
2. OryTree is the live map: `buildOryTree(folder.path, { tokenBudget, query, files, signaturesByFile, openTabs, activeFile, totalFileCount, treeTruncated, allTreePaths, workspaceId })` → `renderOryTree(oryTree, mapBudget)`. Falls back to `buildRankedRepoMap` if the tree renders empty.
3. `editTargets` = active paths + lock path + semantic fallback candidates.
4. `dependentFiles` = up to 6 dependents of edit targets (via OryTree graph); TS dependents get downstream contract signatures exported via `desktop.exportedContracts` (injected into the prompt as "DIRECT DOWNSTREAM CONTRACTS").
5. Everything is budget-capped via `appendCoreSectionWithinBudget` so the context window is never exceeded.

**Reference cross-check:** OryTree's domain-grouped `[refs: N]` badges answer "blast radius" — a feature cline/OpenHands delegation discipline (`reference/cline.md` row 5, `reference/openhands.md` row 8) would use for file-disjoint sibling tasks. aider's symbol-ranked map (`reference/aider.md` rows 1–3) is the direct ancestor; ShadRox already has file-level PPR with damping 0.85 / 25 iters (aider.md line 4) — gaps are symbol-level ranking, edge weighting heuristics, budget fitting (all present in repoMap.ts).

---

## 3. ToolLoop — `src/lib/agent/toolLoop.ts`

`runToolRounds(input)` (lines 573–1864) runs the tool rounds of one assistant turn. It is a pure control loop: the caller supplies `stream`, so the same code drives a chat turn and a headless autonomous milestone.

### Phase 0 discipline (lines 42–53, owner-approved)
- 60 rounds max (`DEFAULT_MAX_TOOL_ROUNDS = 60`, line 54); one soft wrap-up note at 80% (`BUDGET_NOTE_SHARE = 0.8`, line 60); hard stop keeps `forceFinal` and exposes a resumable state summary so a Continue button can pick up later (`ToolLoopResumeState`, lines 109–119; `RESUMABLE_STOPS` line 121).
- Stuck detection is PROGRESS-based, not repetition-based: 8 consecutive zero-progress, zero-new-information steps earn one nudge, then `forceFinal`. Repeating a call is not a crime — seeing nothing new is (`ZERO_PROGRESS_LIMIT = 8`, line 56).
- Stable duplicate calls are NEVER refused. A result cache keyed by serialized call returns the earlier result prefixed `[unchanged since step N]`, invalidated by content hash / mutation epoch — never by refusal. Live job/terminal/preview observations always execute fresh.
- Every boundary lands in the local flight recorder, fail-open.

### Round lifecycle (lines 887–1863)
Each round:
1. Abort check (`isAborted`, line 579 / line 888).
2. Context compaction via `compactToolObservations(messages, input.loopContextBudgetChars)` (line 892); below trigger the array is unchanged.
3. Working-memory upsert when compaction happened or round >= 4 and memory facts exist (lines 897–904).
4. Soft budget note at 80% (once) (lines 906–910); wrap-up nudge at round 40 on long budgets (lines 913–916).
5. Hard cap chat history to 90 turns (line 917).
6. Stream one model turn via `streamWithAttempt` (lines 743–770): timed, attempt-recorded, state = pending/failed/cancelled/completed.
7. If no tool blocks: exploration nudge / audit nudge (>=6 files) / mutation nudge / agent-prose-file-work nudge / pending-task nudge / empty-after-tools nudge / else `complete` stop (lines 929–979).
8. `applyRoundPatches` lands the round's edit fences on disk BEFORE calls run (lines 984–1010); baseline diagnostics captured best-effort on first path-fence round (lines 985–1007).
9. Parse tool blocks; dedupe: unknown tools refused, policy-refused calls recorded (never silent), duplicates served from cache (never refused), cap at `MAX_CALLS_PER_ROUND = 16` (tools.ts:306) after dedupe so cached/refused calls don't steal slots (lines 1080–1088).
10. Non-finish control calls (`update_tasks`) run first; `finish` deferred until after runnable tools execute and turn state updates (lines 1150–1153).
11. Write confinement: `expectedFiles` gating via `confinePatches` (lines 1157–1194).
12. Execute batch: run_command jobs grouped into parallel terminal slots (max `MAX_PARALLEL_TERMINALS = 2`, line 62); `patch_lines` on same file bottom-to-top; sequential for non-read effects (lines 1277–1405).
13. Feed cache + recorder: epoch bumps first on a successful mutation, then path invalidation by content hash. Failed/refused calls never cached (lines 1445–1753).
14. Deferred `finish` runs `finishGate()` (lines 820–885): mutation-required nudge, audit-file floor (6 files), prose-file-work refusal (up to 2), scaffold/page nudge, preview assert (10s), `needsVerification` demand. Finish honesty: `verified` requires a passing post-change check AND Gate 0–6 PASS verdict (toolLoop.ts:483).
15. Progress tracker observe (lines 1792–1796); stuck check (lines 801–811); forceFinal on cap (lines 773–798).

### Progress tracker — `createProgressTracker()` (lines 356–435)
Per step, real signals: new file read, file content-hash change, diagnostics count decrease, command exit-code change, mutation landed, task done, first-seen call key, or result differing from last for that key. Cache hits and identical errors are not information. `zeroProgress` increments on signal-less steps; 8 consecutive → stuck.

### Stops (`ToolLoopStopReason`, lines 95–102): `complete`, `finish`, `step_cap`, `stuck`, `provider_error`, `aborted`, `no_workspace`. Resumable stops: `step_cap`, `stuck`, `aborted`, `provider_error` (line 121).

**Reference cross-check:** OpenHands' condensation FSM (`reference/openhands.md` row 4: baseline captured before request, 2.5s settle, 90s timeout, outcomes `compacted/no_change/timeout`) parallels ShadRox's progress-based stuck detector with verification records landing even on failed checks (toolLoop.ts:1492–1494). aider's `max_reflections=3` (`reference/aider.md` row 17) maps to ShadRox's `MAX_CONSECUTIVE_PARSE_FAILURES = 3` (line 58) and the 3-reflection-style finish-gate refusal budget (audit 2 refusals, prose-file-work 2 refusals).

---

## 4. Tools — `src/lib/agent/tools.ts`

### Tool definitions — `TOOL_DEFINITIONS` (lines 308–440)

Read tools: `list_directory`, `read_file`, `read_files`, `find_files`, `find_by_glob`, `search_text`, `problems`, `git_state`, `git_diff`, `outline`, `terminal_state`.
Write tools: `write_file`, `edit_file`, `patch_lines`, `apply_patch`, `delete_file`, `rename_symbol`.
Execute tools: `verify`, `test_changed`, `run_command`, `preview_control`, `terminal_answer`.
Control tools: `update_tasks`, `finish`, `unlock_tools`.
External: MCP tools (no native schema), `mcp`, `web_search`, `fetch_url`, `semantic_search`, `find_references`, `go_to_definition`, `get_dependents`, `ask_user`, `diff_review`, `memory_read`, `memory_note`, `preview_inspect`.

### Effects — `NATIVE_TOOL_EFFECTS` (lines 757–800) / `classifyToolEffect` (lines 808–810)
Read/Write/Execute/Control mapping; anything unknown → `external` (fails closed under read-only modes).

### `runTool(workspaceId, call, options?)` (lines 1724–): the dispatch
- Native argument error → refusal.
- `unlock_tools` handled inline (lines 1680–1717).
- Desktop bridge required; unknown tool → refusal.
- `syncTurnToolTracking` resets per-turn failure counters (line 1732).
- Identical-failure cap at `MAX_IDENTICAL_FAILURES = 2` per turn → refusal hint (lines 1735–1736).
- Switch on `call.name`: each case reads via `desktop.*` IPC, applies guards, returns `ToolOutcome`.

Key guards/constants (lines 275–301):
- `MAX_TOOL_OUTPUT_CHARS = 24_000`, `MAX_PREVIEW_CHARS = 600`, `MAX_SEARCH_RESULTS = 80`
- `AUTO_READ_LIMIT = 120_000` (unread file refused for writing until read)
- `LARGE_FILE_BACKUP_THRESHOLD = 20_000`
- `COMMAND_HEAD_CHARS = 6_000`, `COMMAND_TAIL_CHARS = 6_000` (head+tail, never silent middle)
- `MAX_FILE_SIZE = 10 MB` (whole-file hard ceiling)
- `MAX_PATCH_TOTAL_BYTES = 8 MB`
- `SEARCH_TIMEOUT_MS = 60_000`, `GIT_TIMEOUT_MS = 30_000`, `VERIFY_COMMAND_TIMEOUT_MS = 8 min`
- `MAX_CALLS_PER_ROUND = 16` (shared with toolLoop.ts and prompt prose)

### Unique-match locator — `locateUniqueMatch` (lines 1222–1325)
Multi-pass for `edit_file`/`apply_patch`: exact byte → CRLF-normalized → trailing-whitespace-normalized → indentation-insensitive (>=1 non-empty line, strictly unique) → collapsed-whitespace (>=3 non-empty lines, strictly unique). Never alters ambiguous edits: multiple matches refuse cleanly. Merge-conflict marker detection (`hasConflictMarkers`, lines 1454–1456) with a hint to resolve via `write_file` (lines 1463–1472).

### Verify / test_changed plumbing
- `planChangedTestCommand` (lines 1398–1431): file-targeted vitest/jest/pytest on changed files, fallback to project test script via `planVerification`.
- `waitForJobExit` (lines 1607–1678): bounded poll for backgrounded command exit; a verify that auto-backgrounded is not a failure — the honest answer is the eventual exit code.
- `isVerifyCommand` (verifyProject.ts:158–160): pattern matching typecheck/build/test/lint commands.

### Per-call shaping — `ToolOutcome` (lines 252–273): `ok`, `content`, `error`, `refused`, `proof`, `changedFiles`, `changedPaths`, `createdPaths`, `verifyReport`, `gateReport`, `imageData`. `summarizeCall` (lines 1475–1520) names calls for the UI (`read_file src/a.ts`).

**Reference cross-check:** Cline's `apply-patch-parser.ts` (`reference/cline.md` row 1) is a drop-in third edit grammar for `patchEngine.ts` alongside SEARCH/REPLACE + udiff — ShadRox already has `locateUniqueMatch` with 5 passes and conflict-marker detection, which covers the same "model-drift tolerance" niche (aider's 5–9 char marker tolerance, `reference/aider.md` row 17). Cline's `command-guard.ts` (row 3) is a shell blacklist ShadRox lacks pre-execution — ShadRox gates via `runPolicy.ts` `allowsEffect` instead. OpenHands' stuck-as-7th-status (`reference/openhands.md` row 6) parallels ShadRox's progress-based stuck detector (toolLoop.ts:356).

---

## 5. Verify — `src/lib/agent/verifyProject.ts`

### Project-kind detection — `planVerification(manifests, options?)` (lines 78–130)
Reads the project's own manifests — `package.json` scripts + lockfile (`pnpm-lock.yaml`→pnpm, `bun.lockb`/`bun.lock`→bun, `yarn.lock`→yarn, default npm) — and picks commands the project defines: typecheck before build before test. Nothing guessed: a folder with no manifest verifies through compiler diagnostics alone.

Node candidate order: `[typecheck, type-check, tsc]` (+ `lint` optional) + `build`/`test` depending on inner-loop mode. Inner-loop (`innerLoop: true`) prioritizes fast compiler + lint + unit test and skips slow production bundles unless a build-affecting config changed. Non-interactive flags appended for vitest/jest (`-- --run`, `--watchAll=false`).

Non-node: Rust (`cargo check --quiet`, `cargo test --quiet`), Go (`go build ./...`, `go vet ./...`), Python (`python -m pytest -x -q`), Java Maven/Gradle, dotnet.

`VerifyPlan { kind, packageManager, commands[] }` (line 30). `kind`: `node` | `python` | `rust` | `go` | `java` | `dotnet` | `unknown`.

### Full-build decision — `needsFullProductionBuild(modifiedPaths, options?)` (lines 138–152)
True if explicit build ask, unknown writes > 0, no modified paths, or any modified path matches `BUILD_AFFECTING_FILE_RE` (package.json/lockfiles/tsconfig/vite/next/webpack/rollup/postcss/tailwind configs, index.html, `electron/`/`scripts/`).

### Structured error parsing — `parseVerifyOutput(text, options?)` (lines 180–303)
`MAX_PARSED_ERRORS = 60`, `MAX_COLLECTED_ERRORS = 2_000`, `MAX_FAILED_TESTS = 30`. Parsers for: tsc classic/pretty, Next.js, Vite/Rollup/esbuild, Webpack module-not-found, eslint stylish/compact, mypy, ruff, javac/maven, dotnet/csc/msbuild, gcc/clang, go, cargo (`-->` frames), python traceback, pytest (`FAILED`), jest/vitest (`FAIL`/`✕`). Errors partitioned into modified vs untouched when `modifiedFiles` given; modified first.

### Report formatting — `formatVerifyReport(report, kind, options?)` (lines 328–356)
`verify: OK/FAILED (project kind: X)`, `commands run: ...`, errors in modified files, pre-existing errors in untouched files, failed tests, agent directive (`All checks passed. You may call finish with "verified": true.` / `Fix the errors above, then run verify again before finishing.`).

`isVerifyCommand(command)` (lines 158–160) — `VERIFY_COMMAND_PATTERN` (line 155) matches typecheck/tsc/vitest/jest/pytest/cargo/go/npm/pnpm/yarn/bun/mvn/gradle/dotnet/eslint/flake8/mypy/ruff.

### Staged verification — `formatStagedVerifyNote` (lines 318–325), `STAGED_VERIFICATION_MESSAGE` (line 310)
When Auto-Save is OFF, TypeScript diagnostics evaluate staged buffers in-memory; build/test run on-disk. The note tells the user to Accept then re-verify for a full on-disk check.

**Reference cross-check:** OpenHands' critic defaults (`reference/openhands.md` row 11: `critic_threshold: 0.6`, `max_refinement_iterations: 3`) echo ShadRox's verify-before-finish gate with a finite refusal budget (toolLoop.ts finishGate: audit 2 refusals, prose-file-work 2 refusals). aider's lint→feed→fix flow (`reference/aider.md` row 26) mirrors ShadRox's verify→finish-refuse loop.

---

## 6. Finish — `src/lib/agent/finishTool.ts`

### Argument parsing — `parseFinishDetails(raw)` (lines 65–78)
Accepts string summary or object with `summary`/`answer`/`result`, `blocked`/`reason`, `files_changed`/`filesChanged`, `verified` (boolean, null = not said → loop resolves from real verification), `could_not_do`/`couldNotDo`, `how_to_test`/`howToTest`.

### Rendering — `renderFinishSummary(details, resolution)` (lines 98–116)
Lines: summary; `Files changed: ...` (merged model + loop-observed paths); when not verified: `NOT VERIFIED: documentation-only` / `No files changed` / verification note / `no successful check ran after the last change`; `stagedNote`; `Could not do: ...`; `How to test: ...`; `Blocked: ...`. `verified=false` is ALWAYS visible in the text, never just a flag.

### Finish gate (toolLoop.ts lines 820–885)
Refuses finish with a concrete next step until satisfied: mutation required, audit floor (6 files), prose-file-work refusal (2x), scaffold/page nudge, preview assert, `needsVerification`. `verified` = docs-only false; mutated requires `satisfying.ok && gateVerdict === 'PASS'`. The stuck detector is the escape hatch if the model keeps refusing a gate (toolLoop.ts:817–818).

**Reference cross-check:** OpenHands' goal judge loop (`reference/openhands.md` row 7: verdict `{score, complete, missing}`, `missing` fed to next round, `capped ≠ failure`) parallels ShadRox's finish gate honesty — unverified finish is reported as `NOT VERIFIED` with a concrete note rather than silently promoted.

---

## 7. Supporting layers

### `runPolicy.ts` — permission modes + intent classification
`PermissionMode = 'ask' | 'plan' | 'agent' | 'team'` (line 3). `allowsEffect(mode, effect)` (line 19): read/control always allowed; write/execute/external require agent/team. `classifyTurnIntent(input)` (lines 308–426): conversational/advisory/execution with `ToolBundleCategory` enablement, `skipVerify`, `effectivePermissionMode`, `reason`. `promptLooksMutating` (lines 434–440) is the composer-side read-only-mode warning.

`ToolBundleCategory` (lines 55–68): core, preview, git, delete, web, memory, code_intel, review, jobs, terminal, interaction, apply_patch, mcp. `core` includes `verify` + `test_changed` (toolGatekeeper.ts:95).

### `toolGatekeeper.ts` — dynamic tool gating
`ALWAYS_ON_TOOL_NAMES` (lines 43–59), `TIER1_CORE_TOOL_NAMES` (lines 62–78), `ADVISORY_READ_ONLY_TOOLS` (lines 81–92). `TOOL_CATEGORY_MAP` (lines 94–108). `isVerifyEligible(state)` (lines 148–153): not read-only turn AND has mutated files AND touchedFiles non-empty. `resolveActiveTools(state, allTools)` (lines 291–296) filters per turn based on intent, bundles, runtime state, `unlock_tools` discovery. Advisory turns are strictly read-only even if bundles are unlocked (lines 214–235).

### `turnState.ts` — per-turn read/change/verify state
`AgentTurnState` (lines 34–73): reads, readHashes, changed, created, unknownWrites, seq/lastMutationSeq, verifications[], baselineDiagnostics, lastPostDiagnostics, checkpointId, scaffold/addPage/preview flags, turnToken. `beginTurn`/`endTurn` lifecycle; read-before-write gate, forced-verify gate, docs-only exemption — all pure data, unit-testable without a workspace.

---

## End-to-end flow summary

1. **Prompt** (`promptDiscipline.ts`): static rule blocks + `INVESTIGATION_PROTOCOL`; `isBroadInvestigationOrAuditPrompt` gates the 6-file audit floor.
2. **Context/OryTree** (`repoMap.ts` + `semanticIndex.ts`, assembled in `useContextBuilder.ts`): aider-ported PageRank symbol map → OryTree feature-domain tree with `[refs: N]` blast-radius badges; BM25 (+optional BYOK embedding) semantic index; downstream contract signatures injected; all budget-capped.
3. **ToolLoop** (`toolLoop.ts`): `runToolRounds` — 60 rounds, progress-based stuck detection, result cache (never-refused duplicates), finish gate, per-turn read/change/verify state, flight recorder.
4. **Tools** (`tools.ts`): `TOOL_DEFINITIONS` + `runTool` dispatch; unique-match 5-pass locator; conflict-marker detection; head+tail command output; verify/test_changed/job-control plumbing.
5. **Verify** (`verifyProject.ts`): manifest-driven project-kind detection → structured error parsing → OK/FAILED report with modified-vs-untouched split; staged-verification honesty.
6. **Finish** (`finishTool.ts`): structured finish args; `renderFinishSummary` with always-visible `verified` flag, `files_changed`, `could_not_do`, `how_to_test`, `blocked`; finish gate refuses unverified finishes with concrete next steps.

No UI/UX, billing, auth, web-page, preview-pane, terminal-panel, editor, SCM-panel, or installer code is in scope. No code from the reference repos is copied; manifests are consulted for pattern-level ideas only.

---

## 8. Reference IDE: aider (`reference/aider-main/`)

aider is a CLI coding agent built on a LLM-driven edit loop with an explicit reflection/repair cycle. Sources below are Python files under `reference/aider-main/aider/` unless noted.

### 8.1 Repository map — `aider/repomap.py`

- `RepoMap` class builds a ranked, token-budgeted map of the repo (identifiers → definitions graph, file-node personalization, edge multipliers: mentioned ident ×10, long names ×10, `_`-prefixed ×0.1, >5 definers ×0.1, referencer-is-a-chat-file ×50, `sqrt(reference count)` dampening). Ported 1:1 into ShadRox `repoMap.ts` (newversion.md §2.1).
- `map_tokens=1024` default budget; `map_mul_no_files=8` multiplier for repos with no mentioned files.
- `CACHE_VERSION` + `TAGS_CACHE_DIR` for persistent, content-hash-keyed file-tag caching — ShadRox mirrors this via the FileTags cache (repoMap.ts lines 349–362).

### 8.2 EditBlock coder — `aider/coders/editblock_coder.py`

- `EditBlockCoder` with `edit_format="diff"`: the model emits `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE` blocks.
- `get_edits()` parses the model's response into SEARCH/REPLACE pairs; `apply_edits()` applies them; `do_replace()` performs the actual string substitution with match verification.
- Supports fuzz: partial matches fall back through increasingly tolerant matchers (exact → indentation-insensitive → whitespace-collapsed), mirroring ShadRox's `locateUniqueMatch` 5-pass locator (tools.ts lines 1222–1325) which refuses ambiguous edits cleanly instead of guessing.

### 8.3 Base coder / reflection loop — `aider/coders/base_coder.py`

- `apply_updates()` (lines 2296–2336): applies parsed edits, then on failure enters a reflection loop — `num_malformed_responses` counts bad edits; a malformed response triggers `self.reflected_message`, a corrective message fed back to the model so it retries with the error context.
- Reflection cap `max_reflections=3` (`reference/aider.md` row 17) maps to ShadRox's `MAX_CONSECUTIVE_PARSE_FAILURES = 3` (toolLoop.ts line 58) and the finish-gate refusal budget (audit 2 refusals, prose-file-work 2 refusals).
- Lint → feed → fix flow (`reference/aider.md` row 26) mirrors ShadRox's verify→finish-refuse loop (newversion.md §5–6).

**aider ↔ ShadRox synthesis:** aider's strongest contribution is the ranked repo map + reflection loop. ShadRox already ports the map (repoMap.ts) and matches the repair budget (toolLoop.ts stuck/finish gates). Gaps aider highlights that ShadRox could adopt: explicit malformed-response reflection messages, and a `edit_format` choice (diff vs whole-file) exposed to the model.

---

## 9. Reference IDE: cline (`reference/cline-main/`)

cline (formerly DevRox) is a VS Code extension with an SDK core. Relevant sources under `reference/cline-main/sdk/packages/core/src/`.

### 9.1 Apply-patch parser — `extensions/tools/executors/apply-patch-parser.ts` (520 lines)

- `PatchParser` parses cline's `apply_patch` grammar: `*** Begin Patch` / `*** End Patch` sentinels; `*** Add File: / *** Update File: / *** Delete File:` headers; `@@` section headers with `def Str` function-name anchors; `*** End of File` terminators.
- `parseUpdateFile()` locates each chunk via `findContext()` (fuzzy context matching) — on mismatch it records a `PatchWarning` (path, chunkIndex, message, context) and skips the chunk rather than failing the whole patch. `fuzz` counter tracks tolerance.
- `canonicalize()` normalizes unicode punctuation (em/en dashes → `-`, smart quotes → straight) and NFC-normalizes before matching — cross-platform paste safety.
- `PatchActionType { ADD, DELETE, UPDATE }`; `PatchWarning { path, chunkIndex?, message, context? }`.
- ShadRox equivalence: `locateUniqueMatch` (tools.ts lines 1222–1325) covers the same model-drift tolerance niche with 5 passes and conflict-marker detection (`hasConflictMarkers` lines 1454–1456). Cline's chunk-level warnings + skip are a useful refinement ShadRox lacks — currently a failed unique match refuses the whole edit.

### 9.2 Plan-mode command guard — `extensions/tools/command-guard.ts` (521 lines)

- `findFileEditingCommand(command)` inspects a `run_commands` entry and returns a short reason string if it looks file-modifying, else `undefined`.
- `BLOCKED_COMMANDS` (rm, mv, cp, touch, mkdir, chmod, patch, rsync, del, move-item, set-content, out-file, …) + `BLOCKED_SUBCOMMANDS` keyed by tool (git add/commit/push/reset/revert, npm/pip/cargo install, apt/brew install, …).
- `WRAPPERS` (sudo, env, xargs, timeout, …) and `RESERVED_WORDS` are skipped to reach the real command word; `READ_ONLY_GIT_FORMS` (git stash list/show, worktree list, submodule status) carve out safe read-only git forms.
- `maskNonCommandText()` drops heredoc bodies, masks quoted/escaped text and comments so they can't false-positive. Redirect targets to /tmp, /dev/null, nul are allowed; workspace writes are blocked.
- Python `-m pip install ...` detected; sed/perl/awk `-i` in-place flags blocked; curl/wget file writes blocked; sort -o blocked.
- `formatPlanModeBlockedCommandError()` returns a plan-mode-specific tool error telling the model to put the change in its plan for act mode.
- ShadRox gap: ShadRox gates effects via `runPolicy.ts` `allowsEffect(mode, effect)` (read/write/execute/external) but has no pre-execution shell blacklist like cline's `command-guard.ts`. A plan-mode shell guard would be a worthwhile addition to `runPolicy.ts`.

### 9.3 Checkpoint triad — `extensions/hooks/checkpoint-hooks.ts` (710 lines)

- `createCheckpointHooks()` returns `AgentHooks { beforeRun, beforeModel }`. Checkpoints are created on new user turns (span-aware `countUserRunMessages` survives compaction).
- `createWorktreeStashCommit()`: `git stash create` captures tracked changes; `createUntrackedParentCommit()` builds a third parent commit of untracked files (via a scratch `GIT_INDEX_FILE`, `git add --force --pathspec-from-file`, `write-tree`, `commit-tree`) so `git stash apply` can restore agent-created files.
- Scratch dir keyed by `sha256(cwd + sessionId)` (first 32 hex), living under the user's cline data dir (never `/tmp`), reaped after 14 days idle (`SCRATCH_DIR_MAX_AGE_MS`). `core.ignorestat=false` and `core.splitIndex=false` pinned for every scratch-index command.
- Refs stored under `refs/cline/checkpoints/{sessionId}/{runCount}` (invisible to `git stash list`, GC-reachable). `deleteCheckpointRefs()` / `retainCheckpointRefs()` manage the namespace; `readCheckpointMetadata()` validates persisted history across process restarts.
- Telemetry event `checkpoint.snapshot` with outcome (`stash`/`head_clean`/`head_fallback`/`skipped`) and durationMs — never file paths/contents.
- ShadRox parallel: ShadRox has no checkpoint/restore system. This is the clearest gap — a per-session git-stash checkpoint with an untracked-files third parent would give ShadRox reliable "revert to pre-turn" semantics for its verify/finish loop.

### 9.4 Conversation summarization (condenser) — `extensions/context/summarize-conversation.ts`

- `summarizeConversation()` requires a text-only model (rejects providers with `provider-tools` capability). System prompt asks for a concise continuation note under 800 words: goal, state, decisions, unfinished work, verification status; distinguishes facts from assumptions.
- `MAX_INPUT_TOKENS = 32_000`, `MAX_OUTPUT_CHARS = 12_000`, `DEFAULT_SUMMARY_MAX_OUTPUT_TOKENS`.
- Serializer truncates tool/file content even when reserved — noted as a known limitation.
- Custom-compaction plugins/examples exist (`sdk/examples/plugins/custom-compaction.ts`, `sdk/examples/hooks/custom-compaction-hook.example.ts`) showing first-user-message preservation + middle-history summarization.
- ShadRox parallel: `compactToolObservations(messages, input.loopContextBudgetChars)` (toolLoop.ts line 892) is ShadRox's compaction; cline's separation of "summarizer model must be text-only" and the 800-word continuation-note contract are refinements.

### 9.5 cline ↔ ShadRox synthesis

cline's distinct contributions ShadRox lacks: (1) the checkpoint triad with untracked-file third parent + per-session scratch index + refs namespace; (2) the plan-mode shell blacklist pre-execution guard; (3) chunk-level patch warnings with skip-instead-of-fail; (4) text-only summarizer enforcement + continuation-note contract. ShadRox's result-cache-never-refused-duplicates and progress-based stuck detection are cline-side gaps in the opposite direction.

---

## 10. Reference IDE: OpenHands (`reference/OpenHands-main/`)

OpenHands is a web-based agent (React + agent-server). Relevant sources under `reference/OpenHands-main/src/`.

### 10.1 Local planning agent / PLAN.md — `utils/plan-file.ts`

- `PLAN_RELATIVE_PATH = ".agents_tmp/PLAN.md"`; `PLANNING_FILE_EDITOR_TOOL_NAME = "planning_file_editor"`; `LOCAL_PLANNER_PARENT_TAG_KEY = "plannerparent"`.
- `PLAN_STRUCTURE_TEXT` enforces: OBJECTIVE / CONTEXT SUMMARY / APPROACH OVERVIEW / IMPLEMENTATION STEPS / TESTING AND VALIDATION — byte-identical to the SDK's `format_plan_structure()` so the local planner matches the canonical planning agent.
- `PLANNING_AGENT_INSTRUCTION`: "You are a Planning Agent that can ONLY create plans - you CANNOT execute code or make changes." Ends with "Do NOT ask 'Ready to proceed?'"; user clicks a **Build** button to switch to the code agent.
- `buildPlanPath(workingDir)`, `isPlanFilePath(path)`, `isPlannerConversationOf(conversation, parentId)`, `findPlannerConversationId(subConversations, parentId)` — identity via `plannerparent` tag, never `sub_conversation_ids` position.

### 10.2 Child conversation delegation — `api/launch-child-conversation-client-tool.ts`

- `LAUNCH_CHILD_CONVERSATION_CLIENT_TOOL`: starts a new independent conversation as a child, recorded with `plannerparent` tag. Cannot see parent history — everything in the task brief.
- `target="local"` (same machine, this workspace) vs `target="cloud"` (OpenHands Cloud sandbox).
- `isolation="worktree"` (default, own git worktree+branch) vs `isolation="shared"` (exact directory, expect conflicts).
- `repository`/`branch` apply to cloud only; `isolation` applies to local only. Acknowledged immediately; real outcome arrives as a follow-up message with `CHILD_CONVERSATION_RESULT_PREFIX`.
- `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: true` (cloud reaches OpenHands Cloud).
- ShadRox parallel: ShadRox has no multi-conversation/delegation primitive. This is a structural gap for parallel independent subtasks.

### 10.3 Execution status model — `utils/status.ts`

- `ExecutionStatus`: IDLE, RUNNING, WAITING_FOR_CONFIRMATION, FINISHED, PAUSED, ERROR, STUCK. **STUCK is a 7th terminal-ish status** (common.ts:74) — distinct from ERROR.
- `isExecutionActive()` (IDLE/RUNNING/WAITING_FOR_CONFIRMATION/FINISHED), `isExecutionPaused()` (PAUSED), `isExecutionErrored()` (ERROR or STUCK).
- `getStatusCode()` maps websocket state + execution status + task status to i18n keys, with reconnect-vs-first-connect distinction (`hasConnectedOnce`).
- `agent-server-adapter.ts` sets `stuck_detection: true` at lines 1021/1190/1359.
- ShadRox parallel: ShadRox's progress-based stuck detector (toolLoop.ts `createProgressTracker()`, `ZERO_PROGRESS_LIMIT = 8`) is conceptually identical; OpenHands makes STUCK an explicit status in the execution FSM, which ShadRox's `ToolLoopStopReason { stuck }` only approximates.

### 10.4 Condenser

- Settings: `condenser.enable_default_condenser` (default true), `condenser_max_size` (default 240) in `types/settings.ts:140–141`, `services/settings.ts:16–17`, surfaced in `profile-behavior-form.ts` section `"condenser" | "verification"`.
- Agent-server-adapter passes `condenser: { model_name: "condenser-model", … }` (`__tests__/api/agent-server-adapter.test.ts:798`).
- The condenser is an internal LLM call made before the agent's main loop (e2e mock-llm settings specs line 320/119/100 note "condenser call").
- OpenHands critic defaults: `critic_threshold: 0.6`, `max_refinement_iterations: 3` (`reference/openhands.md` row 11) — echo ShadRox's verify-before-finish gate with finite refusal budget.
- Condensation FSM (`reference/openhands.md` row 4): baseline captured before request, 2.5s settle, 90s timeout, outcomes `compacted/no_change/timeout` — parallels ShadRox's progress-based stuck detector with verification records landing even on failed checks (toolLoop.ts:1492–1494).

### 10.5 OpenHands ↔ ShadRox synthesis

OpenHands' distinct contributions ShadRox lacks: (1) explicit `STUCK` execution status separate from ERROR; (2) local planning agent producing PLAN.md with enforced structure + a hard build/execute boundary; (3) child-conversation delegation with worktree isolation; (4) condenser as a configured internal LLM pre-pass with critic threshold + refinement iterations. ShadRox's ranked repo map + OryTree blast-radius tree + verify-gate honesty are OpenHands-side gaps in the opposite direction.

---

## 11. Reference IDE: void (`reference/void-main/`)

void is a VS Code fork with an integrated AI coding agent (Rust + TypeScript). Relevant sources under `reference/void-main/src/`.

### 11.1 Debug protocol types — `vs/workbench/contrib/debug/common/debugProtocol.d.ts` (2492 lines)

- Auto-generated DAP declaration module: `ProtocolMessage { seq, type }`, `Request { command, arguments? }`, `Event { event, body? }`, `Response { request_seq, success, command, message?, body? }`, `ErrorResponse { body: { error?: Message } }`.
- `message` predefined values: `cancelled`, `notStopped` — a cancel request is best-effort; the cancelled request still needs a response.
- This is the transport contract void's debug adapter speaks over; relevant to any terminal/debugger integration ShadRox might layer onto its Electron shell.

### 11.2 Fuzzy scorer — `vs/base/common/filters.ts` + `vs/base/test/common/filters.test.ts`

- `fuzzyScore(pattern, lowercasePattern, patternLen, target, lowercaseTarget, targetLen, opts)` with `firstMatchCanBeWeak`, `boostFullMatch` options; `FuzzyScore`, `compareItemsByFuzzyScore`, `scoreItemFuzzy`, `matchesPrefix`, `matchesContiguousSubString`, `matchesCamelCase`, `matchesWords`.
- `abstractTree.ts:663` uses `fuzzyScore` with `{ firstMatchCanBeWeak: true, boostFullMatch: true }` for tree filtering.
- Tests document match semantics: `fuzzyScore('ab', 'abA')` → `^a^bA`; `fuzzyScore('bti', 'the_black_knight')` → undefined (non-contiguous across `_` boundary without weak first match); `fuzzyScore('g p', 'Git: Pull')` → `^Git:^ ^Pull` (space matches space).
- ShadRox relevance: void's fuzzy scorer is the engine behind quick-open / symbol / file search — the same domain as ShadRox's `find_files`/`find_by_glob`/`search_text` and semantic index ranking. ShadRox's BM25 + concept-synonym expansion (semanticIndex.ts lines 12–28) is a different, dependency-free approach; void's camelCase-aware fuzzy scoring is a proven alternative for symbol/file fuzzy matching.

### 11.3 void ↔ ShadRox synthesis

void's contributions are primarily infrastructure (DAP debug protocol types, battle-tested fuzzy scorer, tree widget) rather than agent-loop patterns. ShadRox could adopt void's fuzzy scoring for its file/symbol search tools and its DAP contract if it adds debugger integration. The agent-core patterns (prompt/context/loop/tools/verify/finish) are ShadRox's own and exceed void's documented surface in the manifests reviewed.

---

## 12. Reference IDE: zed (`reference/zed-main/`)

Zed is a Rust-native code editor with an integrated AI assistant (agent protocol). Relevant sources under `reference/zed-main/crates/`.

### 12.1 Terminal tool — `crates/agent/src/tools/terminal_tool.rs` (3874 lines)

- `TerminalToolInput { command, cd, timeout_ms?, head_lines?, tail_lines? }` + `SandboxedTerminalToolInput` variant.
- `COMMAND_OUTPUT_LIMIT: u64 = 16 * 1024` — output cap returned to the model.
- Doc comments enforce: no shell substitutions/interpolations (`$VAR`, `$(...)`, backticks); `cd` via parameter not inside `command`; prefer `head_lines`/`tail_lines` over piping to `head`/`tail`; no indefinite servers; `timeout_ms` to kill long-running tasks.
- Git-specific hang-avoidance rules in the tool schema: `git --no-pager log`, `git --no-optional-locks status`, `GIT_EDITOR=true git rebase/commit/merge/tag`, `PAGER=cat`/`EDITOR=true`.
- The terminal is an interactive PTY — commands blocking on input hang until timeout.
- Related: `crates/agent_ui/src/terminal_tool_header.rs`, `crates/terminal_view/src/terminal_panel.rs`, `crates/terminal/src/terminal.rs`, `crates/agent_servers/src/acp/terminal_updates.rs`.
- ShadRox parallel: ShadRox's `run_command` / `terminal_state` tools (tools.ts) plus `electron/ipc/terminalJobsIpc.cjs` (`SILENT_HANG_TIMEOUT_MS = 45_000`, `safeSend`, PTY jobs) cover the same surface. Zed's `head_lines`/`tail_lines` output-limiting is a refinement ShadRox's `COMMAND_HEAD_CHARS`/`COMMAND_TAIL_CHARS` (tools.ts line 176) already mirrors. Zed's git hang-avoidance rules baked into the tool schema doc are a UX refinement worth porting into ShadRox's `run_command` description.

### 12.2 zed ↔ ShadRox synthesis

zed's terminal tool is the closest analogue to ShadRox's terminal tooling. The main differences are Zed's baked-in git hang-avoidance guidance in the tool schema and its `head_lines`/`tail_lines` line-based limiting vs ShadRox's char-based head+tail. Both treat the terminal as an interactive PTY with timeout-based kill. No major agent-loop gap in either direction for the terminal domain.

---

## 13. Reference IDE: vscode (`reference/vscode-main/`)

VS Code is the platform void and cline build on; its relevant surface for an agent IDE is Quick Input + the editor/buffer/tree.

### 13.1 Quick input — `src/vs/platform/quickinput/` + test `test/automation/src/quickinput.ts`

- VS Code's `QuickInput` / `QuickPick` / `InputBox` API surface is the standard for agent-driven "pick a file/symbol/command" flows. Tests in `test/automation/src/quickinput.ts` and `src/vs/platform/quickinput/test/browser/quickinput.test.ts` exercise it.
- ShadRox relevance: any "choose edit target / choose file / choose symbol" affordance ShadRox adds would map onto this Quick Input surface in its Electron/webview layer. Not in the agent-core scope of newversion.md.

### 13.2 vscode ↔ ShadRox synthesis

vscode is primarily a platform reference here. Its agent-relevant contribution is the Quick Input / editor / tree widget toolkit that extensions (cline, void) consume. ShadRox's Electron shell (`electron/main.cjs`, `electron/preload.cjs`, `src/components/*`) is its equivalent layer. No agent-core pattern gap.

---

## 14. Cross-IDE synthesis — what ShadRox has vs. lacks

| Capability | ShadRox | aider | cline | OpenHands | void | zed | vscode |
|---|---|---|---|---|---|---|---|
| Ranked repo map (Pagerank) | ✅ repoMap.ts | ✅ repomap.py | — | — | — | — | — |
| OryTree blast-radius tree | ✅ repoMap.ts | — | — | — | — | — | — |
| Semantic index (BM25+embed) | ✅ semanticIndex.ts | — | — | — | — | — | — |
| 5-pass unique-match edit | ✅ tools.ts | ✅ editblock | ✅ apply-patch-parser | — | — | — | — |
| Chunk warnings + skip | — | — | ✅ apply-patch-parser | — | — | — | — |
| Plan-mode shell blacklist | — | — | ✅ command-guard | — | — | — | — |
| Progress-based stuck | ✅ toolLoop.ts | ✅ reflection (max 3) | — | ✅ STUCK status | — | — | — |
| STUCK as explicit status | ~stop reason | — | — | ✅ | — | — | — |
| Checkpoint triad (stash+untracked) | — | — | ✅ checkpoint-hooks | — | — | — | — |
| Child conversation delegation | — | — | — | ✅ | — | — | — |
| Local planner + PLAN.md | — | — | — | ✅ | — | — | — |
| Condenser (internal LLM pre-pass) | ✅ compactToolObservations | — | ✅ summarize-conversation | ✅ | — | — | — |
| Terminal PTY + timeout kill | ✅ terminalJobsIpc.cjs | — | — | — | — | ✅ terminal_tool.rs | — |
| head+tail output limit | ✅ tools.ts | — | — | — | — | ✅ | — |
| DAP debug protocol | — | — | — | — | ✅ debugProtocol.d.ts | — | — |
| Fuzzy scorer (camelCase-aware) | BM25 only | — | — | — | ✅ filters.ts | — | — |
| Quick Input / pick affordance | Electron shell | — | — | — | — | — | ✅ |

**Top gaps ShadRox could adopt** (pattern-level, no code copied):
1. Checkpoint triad with untracked-file third parent + per-session scratch index (cline).
2. Plan-mode shell blacklist pre-execution guard (cline).
3. Chunk-level patch warnings with skip-instead-of-fail (cline).
4. Explicit `STUCK` execution status separate from ERROR (OpenHands).
5. Child-conversation delegation with worktree isolation (OpenHands).
6. Local planning agent producing structured PLAN.md with build/execute boundary (OpenHands).
7. Git hang-avoidance rules baked into `run_command` tool schema (zed).
8. Fuzzy scorer for file/symbol search (void).

**ShadRox strengths the references lack:** ranked repo map + OryTree blast-radius tree, semantic index with optional BYOK embedding, progress-based stuck detection, result-cache-never-refused-duplicates, manifest-driven verify with modified-vs-untouched error split, always-visible verified finish gate, per-turn read/change/verify state.

No UI/UX, billing, auth, web-page, preview-pane, terminal-panel, editor, SCM-panel, or installer code is in scope. No code from the reference repos is copied; manifests are consulted for pattern-level ideas only.
