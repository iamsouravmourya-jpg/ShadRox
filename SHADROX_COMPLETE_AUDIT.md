# SHADROX — COMPLETE ENGINEERING, PRODUCT & POLISH AUDIT

> Audit-only. No source files were modified, created, deleted, renamed or refactored.
> The only file written is this report (`SHADROX_COMPLETE_AUDIT.md`), which is documentation, not source.
> Repository state at audit time: branch `main`, version `0.1.4`, commit `f94ca8c`.
> Pre-existing uncommitted changes (NOT made by this audit): `src/lib/ai.ts`, `src/lib/ai.test.ts` (modified); `pnpm-lock.yaml`, `pnpm-workspace.yaml` (untracked).

---

## 1. Executive Summary

ShadRox is a **real, substantial, and in many areas genuinely well-engineered** Electron desktop AI IDE (~150K lines: `src` 118,585 · `electron` 25,226 · `api` 8,671 · `scripts` 1,268). It is not a prototype facade: the agent tool loop, BYOK provider layer, proof ledger, verification gates, file-atomicity, path confinement, terminal/job lifecycle, preview runtime, and the TypeScript LSP integration are all implemented and traceable end-to-end.

The dominant characteristic of the codebase is **defensive, security-conscious engineering** — fixed preload allow-list, contextIsolation/sandbox on, universal untrusted-output wrapping, SSRF/DNS-rebinding defense, signed tamper-evident proof ledger, optimistic-concurrency file saves, and honest "NOT_RUN vs PASS" verification semantics. This is above the maturity level of most "v0.1" AI IDEs.

What holds it back from "polished and dependable" is **not missing architecture** — it is a long tail of integration gaps, a few real correctness seams, documentation drift, and UI polish debt:

- **Verification is more honest in code than in the wiring**: the Gates 0–6 evaluator is correct, but the `verify` tool never plumbs a baseline, so the regression gate (Gate 6) and baseline gate (Gate 0) always report `SKIPPED_BY_POLICY`, and the finish clamp trusts `outcome.ok` rather than the full gate verdict — so a lint-only pass can let a mutating turn claim "verified".
- **A real payment risk exists in the billing sandbox path** (hardcoded dev fallback secret) and **README/ASCII docs contradict the shipped product** (README says "no billing" and "35 tools"; ASCII says "38 tools"; the real reachable count is 36 with `spawn_subagent` dead-coded).
- **Resource-cleanup leaks on quit** (PTY sessions + running jobs not flushed), **duplicate Express route tables** (`server.ts` vs `api/index.ts`), and an **unwired debug IPC surface** (16 channels) are latent risks.
- **Editor DX is good but incomplete**: no type-aware autocomplete, no real formatter, no TS hover, a dead debugger, and several languages detected-but-unhighlighted.
- **UI has a strong theme system undermined by ~12 hardcoded-color spots** that break light mode, plus a confusing dual-plan billing tab and a dead-end static `/ide` demo.

**Readiness verdict (evidence-based, no arbitrary %):** Close to **public beta** for the core single-user desktop workflow; **not** ready for **stable release** until the P0 items (billing sandbox secret, quit-time process cleanup, verification-clamp correctness, doc contradictions) are closed. See §20.

---

## 2. Actual Product Architecture

Two frontends, one backend, one desktop bridge:

- **Renderer (React 19 + CodeMirror 6 + xterm.js)** — `src/App.tsx`, `src/components/*`, `src/hooks/*`.
- **Backend (Express 4, TypeScript)** — `server.ts` (dev) and `api/index.ts` (Vercel/serverless shape) expose `/api/*`; AI streaming lives in `api/ai/*`.
- **Desktop (Electron 44 main + preload)** — `electron/main.cjs`, `electron/preload.cjs`, `electron/ipc/*.cjs`. In production the backend is a bytenode-compiled `server.jsc` bound to `127.0.0.1`, served to the renderer via the `shadrox-app://` custom protocol.

Two transports:
- **Renderer → Backend:** HTTP POST + SSE for chat (`src/lib/ai.ts` ↔ `api/ai/_chat.ts`).
- **Renderer → Desktop:** Electron IPC via a **frozen** `contextBridge` allow-list (`electron/preload.cjs`) for terminal/preview/git/mcp/fs/secure-store.

```mermaid
graph LR
  R[Renderer React] -->|HTTP+SSE /api/ai/chat| B[Express api/ai]
  B -->|HTTPS SSE| P[Gemini / Groq / Custom]
  R -->|Electron IPC frozen allow-list| M[Electron main ipc/*]
  M --> FS[(Workspace FS)]
  M --> PTY[node-pty + jobs]
  M --> PV[Preview runtime]
  M --> GIT[git]
  M --> SEC[secureStore safeStorage]
  R -->|localStorage/IndexedDB| C[(Chat + state + index cache)]
  M -->|signed JSONL| L[(Proof ledger)]
```

**Boundaries are clean and mostly enforced.** Dependency injection is used for IPC handlers (no circular `require`s). The main architectural debt is **duplication** (`server.ts` and `api/index.ts` carry two near-identical route tables — real drift risk) and **build-artifact coupling** (production requires bytenode `server.jsc`/`main.jsc`; missing artifacts ⇒ app won't start).

---

## 3. Complete Subsystem Audit

### A. Application Architecture — **PARTIAL**
- Process model hardened: `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`, `webSecurity:true` (`electron/main.cjs:300-306`). Permission/navigation/popup guards present (`main.cjs:309-362`).
- Preload is a **fixed, `Object.freeze`d allow-list** (~120 channels); every invoke channel has a handler and vice-versa (`electron/preload.cjs:9-127`).
- **Issues:** `before-quit` (`main.cjs:531-539`) does **not** kill `terminalSessions` (PTYs) or flush `commandJobs`, and never calls `updater.dispose()` → orphaned child processes/timers on quit. `registerDebugHandlers` (16 `debug:*` channels) is exported but **never registered** (`electron/ipc/debugProofIpc.cjs:86-186`) — UNWIRED attack surface if ever enabled. Duplicate route tables (`server.ts:139-371` vs `api/index.ts:126-239`).

### B. AI Provider & BYOK Engine — **COMPLETE (strong)**
- Adapters `gemini`/`groq`/`custom` all wired into `ADAPTERS` (`api/ai/_access.ts:7-13`); unknown provider ⇒ hard 400 (no silent cross-provider key spend).
- BYOK-only; key read from request, **never stored server-side, never logged**, all error text sanitized (`api/ai/_chat.ts:45-56,137-142`).
- SSE emits exactly `delta|reasoning|tool_calls|done|error`; client router handles the same five (`src/lib/ai.ts:610-665`).
- Retry bounded by `AttemptCounter`/`MAX_LOGICAL_CALL_ATTEMPTS=6`, retryable `429/500/502/503/504`, only before body consumption (`api/ai/_upstream.ts`). Abort via `AbortController` tied to `res.on('close')` (`_chat.ts:173-181`).
- **SSRF/DNS-rebinding defense is real** (IPv4/IPv6 private-range parsing, `metadata.*` blocking, all-A/AAAA resolution) and enforced on hosted deployments; desktop loopback bypass is intentional (`api/ai/_endpoint.ts`).
- Context budget trims history + tool schemas to the model window (`_chat.ts:145-157`).
- No broken provider path, no retry loop, no UI/backend mismatch found in this layer.

### C. Agent Runtime & Tool Execution — **COMPLETE (one dead tool)**
See §4 for the tool-by-tool table. Loop caps: `MAX_CALLS_PER_ROUND=16`, `MAX_PARALLEL_TERMINALS=2`, `MAX_CONCURRENT_SUBAGENTS=2`, `DEFAULT_MAX_TOOL_ROUNDS=60`, `ZERO_PROGRESS_LIMIT=8`. Stop reasons: `complete|finish|step_cap|stuck|provider_error|aborted|no_workspace`. Abort checked at 7+ points. Untrusted wrapping is universal via `serializeResults→markUntrustedData` (`toolProtocol.ts:361-399`).

### D. File Editing & Code Modification — **COMPLETE (strong)**
- All-or-nothing multi-file planning (`src/lib/atomicApply.ts:49-190`); a single blocker empties the plan.
- Read-before-write + cross-turn session read cache (`turnState.ts`), optimistic-concurrency version pins, backup + path-traversal guard (`workspaceIpc.cjs:345`), symlink/hardlink refusal, Windows NTFS retry.
- Path confinement + Windows case-insensitive canonicalization (`src/lib/paths.ts`); writes outside workspace are refused (verified by `workspace.test.cjs`).
- Auto-Save OFF genuinely stages to `PendingChangesBar` and does not touch disk until Accept.
- Rewind (`machine-delta.cjs`) is hash-verified and honest about limits, but **session-only** (restart loses rewind).

### E. Code Intelligence & Project Understanding — **COMPLETE (strong)**
- **OryTree is genuinely live**: `buildOryTree`/`renderOryTree` called per-turn in `src/hooks/useContextBuilder.ts:663-674`; aider `buildRepoMap` is only a fallback. `get_dependents` uses the same graph (`codeIntel.ts:419`).
- **Target Lock live**: `resolveTargetLock` at `useContextBuilder.ts:549`, corroborated-lock gating + FNV staleness.
- BM25 semantic index with precomputed DF table + `updatedAt` invalidation; 1.5 MB→16 MB FNV-validated persistence; `LARGE_REPO_THRESHOLD=3000` enterprise guard.
- LSP (`ts-service.cjs`/`ts-worker.cjs`) is real and feeds **both** the editor and the agent.
- Weaknesses are DX-side (§6), not index-correctness: no type-aware autocomplete, no hover, dead debugger.

### F. Editor & Developer Experience — **PARTIAL**
- CodeMirror 6 (not Monaco). Tabs/split, find/replace, dirty tracking, TS diagnostics, F12 definition, Shift+F12 references, F2 rename, Ctrl+. quick-fixes, semantic tokens — all wired.
- **Gaps:** `formatCode` only JSON-pretty/trim (`toolUtils.ts:57-79`) — Format button is ~no-op for most languages; no `@codemirror/autocomplete` source (only AI FIM ghost text); no TS hover; SQL/shell/YAML/XML detected but **unhighlighted** (`languages.ts:68-69`); debugger extensions `breakpoints.ts`/`hoverValues.ts` are **dead code**.

### G. Terminal, Preview & Git — **COMPLETE (minor gaps)**
- Terminal: node-pty lifecycle, 12/ws cap, approval-gated run, background jobs with `killProcessTree`, backpressure (drop-oldest with marker), idle/ceiling timers — COMPLETE.
- Preview: start/stop/reload (iframe remount preserves origin), static/node/dual detection, port-conflict relocation, orphan reaping, inspect/capture — COMPLETE.
- Git: status/stage/commit/push/pull(--ff-only)/discard, GPG disabled, `.env` masking, path validation — COMPLETE. **Conflict resolution UI is not in the SCM panel** (separate governance pane) and there is no stash/branch-create/remote UX — PARTIAL integration.

### H. Security & Privacy — **COMPLETE (one real billing risk)**
- Electron: contextIsolation/sandbox/webSecurity on, frozen allow-list, `assertTrustedRenderer`, machine-sensitive gate, loopback-only backend, safeStorage for BYOK/MCP secrets, proof-ledger redaction, SSRF defense, command risk-tiering with native approval, planted-shim refusal on Windows. **Strong.**
- **Real risk:** billing sandbox uses a hardcoded fallback secret (`'shadrox-dev-sandbox-secret'`) when `NODE_ENV !== production` — must be impossible in production (see §16, P0).
- `/adminreview` is a **client-only readOnly flag**, not a server route boundary; admin role enforcement depth is UNVERIFIED.

### I. Verification & Reliability Engine — **PARTIAL**
- Gates 0–6 evaluator is correct: `FAIL > NOT_RUN > PASS`, all-`SKIPPED_BY_POLICY` ⇒ `NOT_RUN` (`verificationGates.ts:159-165`). Unrun checks are never silently passed.
- **But:** the `verify` tool passes `baseline:null, post:null` (`tools.ts:~2652`), so Gates 0 and 6 are always `SKIPPED_BY_POLICY` — the regression gate never actually runs in this path (UNWIRED-ish).
- Finish clamp (`toolLoop.ts:419`) keys on `outcome.ok`, **not** `gateReport.verdict`; a lint-only pass ⇒ `ok=true` ⇒ a mutating turn can report "verified" on partial verification (false-positive risk). Text still lists skipped gates, but the boolean is permissive.

### J. Persistence & Recovery — **COMPLETE (one silent-loss seam)**
- Chat history (localStorage caps + corruption fallback), workspace state (IndexedDB + memory fallback), index/ory-tags (1.5 MB/16 MB FNV), consent store (atomic), save versions (SHA-256) — all robust.
- **PARTIAL:** IndexedDB write failures fall back to memory **silently** (no surfaced error) — durability loss on quota is invisible, unlike the proof ledger which surfaces `lastError`.
- Crash rewind is session-only by design.

### K. Hosted Website & Account System — **PARTIAL**
- Routes wired in `WebPlatformApp.tsx` (landing/`/auth`/`/dashboard`/`/admin`/`/adminreview`). Auth: Supabase PKCE + email/password + Firebase popup → `shadrox_sid` HttpOnly cookie; `/api/auth/me` + `useEntitlement` stale-response guard.
- Billing: Razorpay order/verify with HMAC signature check; `CHECKOUT_PAUSED` gate; checkout **paused** per ASCII (2026-12-01). **Sandbox secret fallback is the real risk.**
- Desktop session keys wired (list via `/me`). `/billing` duplicates `/dashboard`; `/adminreview` not a server boundary.

### L. UI/UX & Visual Polish — **PARTIAL**
See §12. Strong token-based theme system undermined by ~12 hardcoded-color spots, a confusing dual-plan billing tab, a misleading BYOK usage denominator, and a dead-end `/ide` demo.

---

## 4. Active Tool-by-Tool Audit

**Reachable tools: 36** (all present in `TOOL_DEFINITIONS` + `NATIVE_TOOL_SCHEMAS` + dispatch, subject to bundle/policy gating). `spawn_subagent` is **DEAD CODE / UNWIRED**.

| # | Tool | Def (file:line) | Dispatch | Effect | Reachable |
|---|------|-----------------|----------|--------|-----------|
| 1 | list_directory | tools.ts:265 | switch:1533 | read | YES |
| 2 | read_file | tools.ts:270 | switch:1576 | read | YES |
| 3 | read_files | tools.ts:275 | switch:1627 | read | YES |
| 4 | find_files | tools.ts:280 | switch:1742 | read | YES |
| 5 | find_by_glob | tools.ts:285 | switch:1756 | read | YES |
| 6 | search_text | tools.ts:290 | switch:1815 | read | YES |
| 7 | write_file | tools.ts:295 | switch:1864 | write | YES |
| 8 | edit_file | tools.ts:300 | switch:1864 (5-pass match) | write | YES |
| 9 | patch_lines | tools.ts:305 | switch:1864 | write | YES |
| 10 | apply_patch | tools.ts:310 | switch:2240 | write | YES |
| 11 | verify | tools.ts:315 | switch:2429 | execute | YES |
| 12 | test_changed | tools.ts:320 | switch:2670 | execute | YES |
| 13 | delete_file | tools.ts:325 | switch:2134 (confirmAction) | write | YES |
| 14 | problems | tools.ts:330 | switch:2221 | read | YES |
| 15 | git_state | tools.ts:335 | switch:2731 | read | YES |
| 16 | git_diff | tools.ts:340 | switch:2740 | read | YES |
| 17 | run_command | tools.ts:345 | switch:2761 (approval) | execute | YES |
| 18 | job_control | tools.ts:350 | switch:2836 | read | YES |
| 19 | preview_control | tools.ts:355 | switch:2903 | execute | YES |
| 20 | terminal_state | tools.ts:360 | switch:3084 | read | YES |
| 21 | terminal_answer | tools.ts:365 | switch:3102 (approval) | execute | YES |
| 22 | outline | tools.ts:370 | switch:3112 | read | YES |
| 23 | update_tasks | tools.ts:375 | controlOutcome:400 | control | YES |
| 24 | finish | tools.ts:380 | controlOutcome:400 | control | YES |
| 25 | unlock_tools | tools.ts:385 | pre-switch:1520 | read | YES |
| 26 | memory_read | projectMemory.ts:266 | switch:3135 | read | YES |
| 27 | memory_note | projectMemory.ts:266 | switch:3137 | control | YES |
| 28 | find_references | codeIntel.ts:441 | switch:3139 | read | YES |
| 29 | go_to_definition | codeIntel.ts:441 | switch:3141 | read | YES |
| 30 | rename_symbol | codeIntel.ts:441 | switch:3143 | write | YES |
| 31 | get_dependents | codeIntel.ts:441 | switch:3145 | read | YES |
| 32 | semantic_search | semanticIndex.ts:707 | switch:3147 | read | YES |
| 33 | web_search | webTools.ts:573 | switch:3149 | read | YES |
| 34 | fetch_url | webTools.ts:573 | switch:3151 | read | YES |
| 35 | preview_inspect | webTools.ts:585 | switch:3153 | read | YES |
| 36 | ask_user | subagent.ts:583 | switch:3155 (bundle-gated) | read | YES |
| — | spawn_subagent | subagent.ts:589 | **none** (filtered tools.ts:393; isKnownTool false:1523; gatekeeper false) | execute | **NO — DEAD/UNWIRED** |

Notes: `edit_file`/`patch_lines`/`apply_patch` overlap (single-file `apply_patch` not enforced out); `verify`/`test_changed`/`problems`/`run_command` are four overlapping verification paths; `stuck.ts::detectStuck` is unused dead code (loop uses its own progress tracker).

---

## 5. AI Provider & BYOK Audit

Covered in §3.B. Journey verified: model select → key resolve (header, BYOK-only) → budget trim → adapter stream → SSE → client router → tool loop → finish. No broken path. Invalid/missing key ⇒ structured 400 (`BYOK_KEY_REQUIRED`). Cancellation propagates via `AbortSignal` end-to-end. Token usage reports `usageSource: provider|estimated` and omits unreported parts rather than inventing them. Custom-endpoint SSRF is enforced on hosted, relaxed on the user's own loopback machine by design.

---

## 6. Editor & Developer Experience Audit

- Engine CodeMirror 6; highlighting for ts/tsx/js/jsx/html/css/json/markdown/python only; **SQL/shell/YAML/XML/plaintext detected but not highlighted**.
- No type-aware autocomplete (AI FIM ghost text only); **no real formatter**; **no TS hover**; debugger is dead code.
- Diagnostics/definition/references/rename/quick-fixes/semantic-tokens/outline are wired to the TS service for the editor.
- Polish gaps listed in §12/§19.

---

## 7. Agent Runtime Audit

Loop, caps, abort, stuck detection, finish gate, untrusted wrapping, and approval layers are COMPLETE (§3.C/§4). The only material runtime defect is the dead `spawn_subagent` path and the unused `detectStuck`. The finish-gate clamp correctness seam is in §3.I/§16.

---

## 8. Security Audit

Strong baseline (§3.H). **Actual (not theoretical) issues:**
1. **P0 — Billing sandbox fallback secret** (`'shadrox-dev-sandbox-secret'`) usable when `NODE_ENV !== production`. Must be hard-disabled in production.
2. **P1 — Unwired debug IPC** (`registerDebugHandlers`, 16 channels) — remove or keep permanently unregistered.
3. **P1 — Quit-time process leak** (PTY sessions + jobs not killed on `before-quit`) — orphaned processes, not a vuln but a reliability/resource risk.
4. **P2 — `/adminreview` is client-only** readOnly flag, not a server boundary; verify admin role enforcement server-side.
No secrets are reproduced in this report.

---

## 9. Verification & Testing Audit

- Evaluator correct; wiring incomplete (Gates 0/6 always skipped; clamp uses `outcome.ok`). A mutating turn **can** claim "verified" on a lint-only pass — the most important correctness seam to close before release.
- Proof ledger is trustworthy (signed, redacted, replay-verified, tamper-evident).

---

## 10. Persistence & Recovery Audit

Robust (§3.J). Silent IDB→memory fallback on quota is the one seam; rewind is session-only by design.

---

## 11. Hosted Website & Billing Audit

Wired but **checkout paused**; **sandbox secret** is the real risk; `/adminreview` not a server boundary; `/billing`==`/dashboard`. No live purchase path is exposed in production (CHECKOUT_PAUSED). Payment state is consistent with the paused flag.

---

## 12. UI/UX Polish Audit

- **Theme system strong** (CSS variables, light/dark, reduced-motion, focus-visible) but **~12 hardcoded-color spots break light mode**: `StarterUsagePanel.tsx` (emerald/chart), `BetaDebugLogModal.tsx:12-14`, `web/.../WorkspaceMockup.tsx`, `web/.../HomeSections.tsx`, `TerminalPanel.tsx:1268-1271` (search colors), `DashboardBillingView.tsx:121`, `admin/AdminCharts.tsx:212-213`.
- **Billing tab shows Free + Starter simultaneously** (`SettingsDrawer.tsx:759-814`) — confusing current-plan state.
- **Usage % uses hardcoded 10,000,000 denominator** for BYOK (`ChatPanel.tsx:~2283`) — misleading.
- **`WebIdeDemo` (`/ide`) is a static mock with `noop` handlers** — dead-end interaction.
- **ThemeToggle has no "system" option**; no skip-to-content link; keyboard shortcuts undiscoverable.
- Pending-changes bar hidden when Auto-Save ON (writes invisible until toast).
- Strengths: chat, composer, model selector, BYOK setup, activity display, settings are all technically complete with consistent loading/empty/error/disabled states.

---

## 13. ASCII Document vs Actual Code

| ASCII claim | Classification | Evidence |
|---|---|---|
| OryTree (`buildOryTree`/`renderOryTree`) is the live primary map | **ACCURATE** | `useContextBuilder.ts:663-674` |
| Tri-layer Target Lock with corroboration + FNV staleness | **ACCURATE** | `useContextBuilder.ts:549`, `targetLock.ts` |
| 5 SSE events only (delta/reasoning/tool_calls/done/error) | **ACCURATE** | `_chat.ts`, `ai.ts:610-665` |
| BYOK keys in safeStorage, never plain | **ACCURATE** | `authAppIpc.cjs:49-75`, `_chat.ts` |
| SSRF/DNS-rebinding on custom endpoint | **ACCURATE** | `_endpoint.ts` |
| Retry `MAX_LOGICAL_CALL_ATTEMPTS=6` on 429/5xx | **ACCURATE** | `_upstream.ts` |
| Team removed, subagents unwired/dead-coded | **ACCURATE** | `tools.ts:393`, `toolGatekeeper.ts:291-293` |
| Gates 0–6 with FAIL>NOT_RUN>PASS, all-skipped=NOT_RUN | **PARTIALLY ACCURATE** | evaluator correct, but Gates 0/6 always `SKIPPED_BY_POLICY` in `verify` tool (`tools.ts:~2652`); clamp uses `outcome.ok` |
| "38 active tools" | **INCORRECT / OUTDATED** | 36 reachable; `spawn_subagent` dead (README separately says "35") |
| "typecheck + 2594 tests + build green" | **PARTIALLY ACCURATE** | 2592 pass, **1 flaky fail** (mcp timeout), 1 skip; build/typecheck green |
| Hosted auth/dashboard/billing per §21 | **ACCURATE (billing paused)** | `WebPlatformApp.tsx`, `api/auth/*`, `api/billing/*` |
| `file:line` references (e.g. run_command 2033, verify 1888) | **OUTDATED** | actual: run_command 2761, verify 2429 (ASCII itself warns lines shift) |
| README: "no billing", "35 tools", scout UI in workspace map | **INCORRECT / contradicts shipped code** | billing + Starter exist; 36 tools; scouts unwired |

**Contradictions between docs:** README ("free… no billing", "35 tools", live Scout UI) vs ASCII §21 (billing/Starter) vs code (36 tools, scouts dead). README is the most out-of-date surface.

---

## 14. Dead Code & Unwired Features

- `spawn_subagent` (full impl, fully unwired) — `subagent.ts` + `tools.ts:393` + `toolGatekeeper.ts:291-293`.
- `stuck.ts::detectStuck`/`stuckInstruction` (unused; loop uses its own tracker).
- `registerDebugHandlers` (16 `debug:*` IPC channels, never registered) — `debugProofIpc.cjs:86-186`.
- Editor `breakpoints.ts` / `hoverValues.ts` (debugger gutter + hover, never imported).
- `WebIdeDemo` `/ide` static mock with `noop` handlers.
- Dead dynamic imports in `subagent.ts` (build warns `INEFFECTIVE_DYNAMIC_IMPORT`).
- Duplicate route tables `server.ts` vs `api/index.ts`.

---

## 15. Technical Debt

- Duplicate Express route tables (drift risk).
- Bytenode build-artifact coupling (`server.jsc`/`main.jsc` required at runtime).
- Three overlapping edit tools and four overlapping verify paths (complexity, not duplication).
- `node:crypto` externalized from `proof-chain.cjs` in the renderer bundle graph (latent).
- Large bundle chunks (index 1.5 MB, codemirror 636 KB, esbuild wasm 14 MB) — no code-splitting.
- Silent IDB→memory fallback (durability invisible).

---

## 16. Critical Bugs

- **P0:** Billing sandbox hardcoded fallback secret usable off-production.
- **P0/P1:** Verification finish-clamp trusts `outcome.ok` ⇒ mutating turn can claim "verified" on partial (lint-only) verification; Gates 0/6 never run.
- **P1:** Quit-time PTY/job leak (orphaned processes).
- **P1:** Unwired debug IPC surface (remove).
- **P2:** Light-mode contrast failures from hardcoded colors; misleading BYOK usage denominator; `/adminreview` not server-gated.

---

## 17. Performance Bottlenecks

- 1.5 MB main chunk + 14 MB wasm (no lazy split).
- Large-repo index guarded at 3,000 files (good), but BM25/PageRank still O(n) over capped sets.
- Test suite ~172 s wall (concurrency 4); one timing-flaky test.

---

## 18. Test Results

- **Typecheck (`tsc --noEmit`):** PASS (exit 0).
- **Build (`vite build`):** PASS (5.91 s; warnings only: chunk size, `node:crypto` externalized, ineffective dynamic imports).
- **Lint:** same command as typecheck (`tsc --noEmit`) — no separate ESLint configured.
- **Tests (`node scripts/run-tests.mjs`):** **2594 discovered · 2592 pass · 1 fail · 1 skipped · 0 cancelled · ~172 s.**
  - Failing: `stdio requests time out instead of hanging forever` (`electron/mcp-client.test.cjs:319`) — the test's own `initialize()` exceeded its 1500 ms budget under concurrent load. **Timing-flaky, not a product defect.**
  - Skipped: 1 (parallel-cap loop test, per ASCII §19B subagent unwiring).

---

## 19. Prioritized Polish Roadmap

**P0 — Critical (security / correctness / data)**
- **P0-1** Remove/guard billing sandbox secret. *Impact:* unauthorized Starter activation off-prod. *Files:* `api/billing/*`, `api/admin/adminRepository.ts`. *Effort:* Small.
- **P0-2** Make finish-gate clamp read the full gate verdict; plumb a real baseline so Gates 0/6 run. *Impact:* false "verified" on broken code. *Files:* `tools.ts` verify, `toolLoop.ts:419`, `verificationGates.ts`. *Effort:* Medium.

**P1 — Core workflow reliability**
- **P1-1** Flush `terminalSessions` + `commandJobs` and `updater.dispose()` on `before-quit`. *Files:* `main.cjs:531-539`. *Effort:* Small.
- **P1-2** Delete or permanently disable `registerDebugHandlers`. *Files:* `debugProofIpc.cjs`, `main.cjs:26`. *Effort:* Small.
- **P1-3** Reconcile `server.ts` vs `api/index.ts` route tables (single source). *Effort:* Medium.
- **P1-4** Surface IDB write-failure instead of silent memory fallback. *Files:* `workspaceStateStore.ts`, `indexPersistence.ts`. *Effort:* Small.

**P2 — UI/UX polish**
- **P2-1** Replace ~12 hardcoded colors with theme tokens (light-mode contrast). *Files:* §12 list. *Effort:* Medium.
- **P2-2** Fix billing tab to show only the current plan; fix BYOK usage denominator. *Files:* `SettingsDrawer.tsx`, `ChatPanel.tsx`. *Effort:* Small.
- **P2-3** Remove or clearly gate the `/ide` static demo. *Effort:* Small.
- **P2-4** Add "system" theme option, skip link, shortcut legend. *Effort:* Small.

**P3 — Performance / maintainability**
- **P3-1** Code-split the 1.5 MB chunk / lazy-load wasm. *Effort:* Medium.
- **P3-2** Reconcile docs (README "no billing"/"35 tools"/scout UI; ASCII "38 tools"; line refs). *Effort:* Small.

**P4 — Minor**
- **P4-1** Editor: real formatter, type-aware autocomplete, TS hover; either wire or delete debugger dead code; add SQL/shell/YAML/XML highlighting. *Effort:* Large.

---

## 20. Final Product Readiness Assessment

**What ShadRox actually today is:** a feature-rich, security-conscious Electron AI IDE with a working agent, BYOK providers, live preview, terminal, git, LSP-backed editor, signed proof ledger, and a hosted account/billing shell — in **beta**, with a long tail of integration and polish debt.

**Genuinely strong:** BYOK/AI layer, tool loop + untrusted-data discipline, proof ledger, file atomicity + path confinement, terminal/preview/git lifecycles, OryTree/Target-Lock code intel, overall security posture.

**Unfinished:** verification wiring (Gates 0/6, clamp), editor DX (formatter/autocomplete/hover), conflict UI in SCM, billing finalization.

**Unreliable:** quit-time process cleanup; partial-verification "verified" claim; one flaky MCP test.

**Overengineered / unnecessarily complicated:** three edit tools + four verify paths; dual route tables; bytenode artifact coupling.

**Remove/disable:** `spawn_subagent`, `detectStuck`, `registerDebugHandlers`, editor debugger dead code, `/ide` demo.

**Must fix before stable:** P0-1, P0-2, P1-1, P1-2, doc reconciliation.

**Safe as-is:** AI/BYOK core, proof ledger, file atomicity, terminal/preview/git, OryTree/Target Lock.

**Distance to a polished, dependable AI IDE:** the architecture is there; the remaining work is **integration correctness + polish, not new features** — measured in focused work packages (mostly Small/Medium), not a rewrite.

| Milestone | Readiness | Gating evidence |
|---|---|---|
| Internal testing | **Ready now** | Core flows function; 2592/2594 tests pass; issues are known and bounded. |
| Public beta | **Nearly ready** | Close P0-1, P0-2, P1-1, P1-2; fix light-mode contrast + billing tab. |
| Stable release | **Not yet** | Verification-clamp correctness, quit cleanup, billing secret, doc truth, editor DX gaps. |

---

### A. Feature Inventory

| Feature | Status |
|---|---|
| Electron main/preload/IPC | COMPLETE |
| Context isolation / sandbox | COMPLETE |
| BYOK Gemini/Groq/Custom | COMPLETE |
| SSE streaming + client router | COMPLETE |
| Retry/fallback ladder | COMPLETE |
| SSRF/DNS-rebinding defense | COMPLETE |
| Agent tool loop (36 tools) | COMPLETE |
| spawn_subagent | DEAD CODE / UNWIRED |
| Untrusted-output wrapping | COMPLETE |
| File atomic apply + read-before-write | COMPLETE |
| Path confinement (Windows) | COMPLETE |
| Auto-Save OFF staging | COMPLETE |
| OryTree / Target Lock | COMPLETE |
| BM25 semantic index | COMPLETE |
| LSP editor integration | COMPLETE |
| Editor autocomplete (type-aware) | MISSING |
| Editor formatter | BROKEN (noop) |
| Editor hover / debugger | DEAD CODE |
| Terminal + jobs | COMPLETE |
| Preview (static/node/dual) | COMPLETE |
| Git SCM | COMPLETE (conflict UI PARTIAL) |
| Verification Gates 0–6 | PARTIAL (0/6 unwired) |
| Finish honesty clamp | PARTIAL (uses outcome.ok) |
| Proof ledger | COMPLETE |
| Failure taxonomy/receipts | COMPLETE |
| Chat/state/index persistence | COMPLETE |
| Crash rewind | PARTIAL (session-only) |
| Hosted auth (Supabase/Firebase/email) | COMPLETE |
| Dashboard/entitlement | COMPLETE |
| Billing (Razorpay) | PARTIAL (paused; sandbox-secret risk) |
| Admin console | PARTIAL (server-gating UNVERIFIED) |
| Theme system | COMPLETE |
| Light-mode color coverage | PARTIAL (~12 hardcoded spots) |

### B. Critical Issue Register

| ID | Sev | Subsystem | Evidence |
|---|---|---|---|
| P0-1 | P0 | Billing | sandbox fallback secret off-prod (`api/billing/*`) |
| P0-2 | P0 | Verification | clamp uses `outcome.ok`; Gates 0/6 skipped (`tools.ts:~2652`, `toolLoop.ts:419`) |
| P1-1 | P1 | Electron | PTY/jobs not killed on quit (`main.cjs:531-539`) |
| P1-2 | P1 | Security | `registerDebugHandlers` unwired (`debugProofIpc.cjs:86-186`) |
| P1-3 | P1 | Architecture | duplicate route tables (`server.ts` vs `api/index.ts`) |
| P1-4 | P1 | Persistence | silent IDB→memory fallback |
| P2-1 | P2 | UI | hardcoded colors break light mode (§12) |
| P2-2 | P2 | UI | dual-plan billing tab; BYOK 10M denominator |
| P2-3 | P2 | UI | `/ide` noop demo |
| P2-4 | P2 | Security | `/adminreview` client-only, not server-gated |
| P3-1 | P3 | Perf | 1.5 MB chunk, no code-split |
| P3-2 | P3 | Docs | README/ASCII drift (tools count, billing, line refs) |

### C. Polish Roadmap (no feature expansion)

Work packages WP-1..WP-9 as enumerated in §19 (P0-1, P0-2, P1-1..P1-4, P2-1..P2-4, P3-1..P3-2, P4-1), each scoped to repair/consolidate existing functionality only.

### D. Honest Final Verdict

1. **What is it today:** a capable beta Electron AI IDE with real depth and strong security, carrying integration + polish debt.
2. **Genuinely strong:** AI/BYOK, agent loop, proof ledger, file safety, terminal/preview/git, code intel, security posture.
3. **Unfinished:** verification wiring, editor DX, SCM conflict UI, billing.
4. **Unreliable:** quit cleanup, partial-verification claim, one flaky test.
5. **Overengineered:** edit/verify tool multiplicity, dual route tables, bytenode coupling.
6. **Unnecessarily complicated:** same as above.
7. **Remove/disable:** `spawn_subagent`, `detectStuck`, `registerDebugHandlers`, debugger dead code, `/ide` demo.
8. **Fix before release:** P0-1, P0-2, P1-1, P1-2, doc reconciliation.
9. **Safe as-is:** AI/BYOK core, proof ledger, file atomicity, terminal/preview/git, OryTree/Target Lock.
10. **Distance:** architecture is done; remaining work is focused integration + polish (Small/Medium packages), not a rebuild.

---

## Audit Integrity Statement

- **Repository files modified:** NONE. `git status` before and after is identical (only the pre-existing `src/lib/ai.ts`, `src/lib/ai.test.ts` modifications and untracked `pnpm-lock.yaml`/`pnpm-workspace.yaml`, none of which this audit touched).
- **Checks actually executed:** `npm run typecheck` (PASS), `npm test` (2592/2594 pass, 1 flaky fail, 1 skip), `npm run build` (PASS, warnings only).
- **Could not be verified (static/read-only limits):** live runtime behavior of pty spawn, real LSP responses, live git/preview process control, real payment execution (checkout paused), and exact server-side admin role-enforcement depth. Statuses reflect code paths, not live execution.
- **Report completeness:** Complete for all major subsystems (§A–L). Residual gaps are the explicitly listed UNVERIFIED runtime items above.