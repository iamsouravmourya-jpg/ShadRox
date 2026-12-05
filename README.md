<div align="center">

<img src="assets/icon.png" alt="ShadRox" width="96" />

# ShadRox

**Your project, code, AI, and preview — in one Windows workspace.**

[![Version](https://img.shields.io/badge/version-0.1.5-7c3aed?style=flat-square)](https://www.shadrox.cyou/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0f111c?style=flat-square)](https://www.shadrox.cyou/download)
[![License](https://img.shields.io/badge/license-Proprietary%20%C2%B7%20All%20Rights%20Reserved-3b82f6?style=flat-square)](./LICENSE)

[Download for Windows](https://www.shadrox.cyou/download) · [All releases](https://www.shadrox.cyou/releases) · [Support](https://www.shadrox.cyou/faq#support)

</div>

ShadRox is a native Electron desktop IDE that brings a CodeMirror 6 editor, BYOK AI chat and autonomous engineering agent, live project preview, Git source control, and an integrated terminal into one window. Open a local folder, edit files, ask your own AI provider for help, preview the running app, and commit — without leaving the workspace. Project files stay on your disk; only the prompt and selected context are sent to the provider you configure. ShadRox is free with Bring Your Own Key (BYOK), and offers an optional one-time **Starter** token pool (`₹649`, no subscription or auto-renew; BYOK always remains unlocked).

> **Beta software (v0.1.5).** Model output and generated edits can be incorrect. Review changes, keep backups or use Git, and never approve shell commands you do not understand. See [Beta terms](#beta-terms).

---

## Contents

- [Workspace Architecture & Execution Flow](#workspace-architecture--execution-flow)
- [Core Capabilities](#core-capabilities)
- [Quick Start](#quick-start)
- [37 Native Agent Tools](#37-native-agent-tools)
- [Command Approval: Risk Tiers](#command-approval-risk-tiers)
- [AI Chat, Providers & Key Storage](#ai-chat-providers--key-storage)
- [Privacy & Data Boundary](#privacy--data-boundary)
- [Live Preview & Integrated Terminal](#live-preview--integrated-terminal)
- [Tech Stack & Development](#tech-stack--development)
- [Web Platform & Admin Console (`/admin`, `/adminpanel` & `/adminreview`)](#web-platform--admin-console)
- [Production Build Protection](#production-build-protection)
- [Proof Ledger & Agent Benchmark](#proof-ledger--agent-benchmark)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Installation, Beta Terms, Privacy, Security & License](#installation)

---

## Workspace Architecture & Execution Flow

### ShadRox IDE Workspace Map

```text
+---------------------------------------------------------------------------------------------------+
| [<-] ShadRox  workspace (N files)  v0.1.5   [o Auto-save] [>_ Terminal] [Theme] [Feedback] [Gear] |
+----+-------------------+---------------------------------------+----------------------------------+
|    | EXPLORER       +  | page.tsx  layout.tsx  globals.css     | [Sparkles] Model Selector  [BYOK]|
| [] | [Search files...] | src / app / page.tsx                  +----------------------------------+
|    | > src             |---------------------------------------|                                  |
| Q  |   > components    |  1  export default function Home() {  |  You · 10:42                     |
|    |   > lib           |  2    return <main>...</main>;        |  Build the feature end-to-end    |
| Y  |   .env (masked)   |  3  }                                 |                                  |
|    |   package.json    +---------------------------------------+  ShadRox · Thinking & Progress   |
| |> |                   | Ready · N lines · UTF-8 · TypeScript  |  |- read_files (OryTree context) |
|    +-------------------+---------------------------------------+  |- edit_file / patch_lines       |
|                        | TERMINAL [Shell 1] [+]   Clear  Reset |  `- verify: 0 type errors        |
|                        | $ npm test                            +----------------------------------+
| (U)|                   | All suites passed (0 failed)          | [Accept All / Reject] (Auto OFF) |
|    |                   |                                       | [@] [Clip] [Img] [Wand]  [Send]  |
+----+-------------------+---------------------------------------+----------------------------------+
  ^          ^                              ^                                     ^
  |          |                              |                                     |
Rail:   Sidebar:                       Main Stage:                           Unified AI Panel:
Code    Explorer (Noise-Filtered) /    CodeMirror 6 Split Tabs, Ctrl+K,      Searchable Models, Staged Diff
Preview Search / Git SCM (Push/Pull/   Staged Diff Review Overlay, Live      Review Bar with Auto-Save, File &
Search  Sync/Stage/Discard/AI Commit)  Preview, or Multi-Tab xterm + PTY     Image Paste / Attachments
Git                                     (ptyBusy isolation, 45s silent-hang)  Tool progress (timer + Background/Stop buttons)
Account
```

### Autonomous Agent & Security Execution Pipeline

```text
  User Prompt (Text, @Mentions, External Files, Pasted Snippets, Image — dynamically budgeted up to model window)
         |
         v
  [Intent Router: classifyTurnIntent + detectIntentToolBundles]
         |
         +--> Pure Conversational ("hi", thanks, Q&A) ---> Lightweight Context (<250 tok), 0 Tools
         |
         +--> Advisory / Review ("explain", "audit") ----> Read-Only Policy, Code Intel & Search
         |
         +--> Code / Execution Task ---------------------> Unified Autonomous Agent (60 Rounds Max)
                                                                  |
         +--------------------------------------------------------+
         |
         v
  [toolLoop: Up to 16 Parallel Calls/Round + Native Tool Guidance + Working Memory]
   |- Round-1 Pre-Unlock: detectIntentToolBundles enables preview, code_intel, apply_patch, git, jobs by intent
   |- Parallel Read & Code Intel: read_files (<=12), find_files (**/* glob), find_by_glob, semantic_search, get_dependents
   |- Resilient Editing: shiftNormalizedIndent, atomic multi-hunk edit_file.edits, bottom-to-top patch_lines,
   |                     post-edit/patch OryTree dependent diagnostics, 2-fail -> unlocks fallback write_file
   |- Prompt-Cache & Memory: [WORKING MEMORY] pinned at volatile tail (diagnostics-first); reads deduplicated on compaction
   |- Output Guardrails: 24k balanced head+tail clip, TS/compiler error lift, config-scoped secret masking
   '- Visual Preview Loop: preview_inspect screenshot forwards multimodal imageData straight into next turn
          |
          v
  [Electron Main-Process Safety & Audit Boundary]
   |- Verified Atomic Writes & Staging: path-traversal/symlink block, Windows reserved device guard (CON/NUL), Auto-Save OFF staging
   |- Risk-Tiered Shell: READ / BUILD_TEST / INSTALL auto-run (up to 2 parallel terminals)
   |                     MUTATE / NETWORK -> consent dialog | DANGEROUS -> red warning dialog
   |- Persistent Agent PTY: one long-lived shell/folder (cd, venv/conda, nvm, env persist); interactive
   |                       prompts answered via job_control send_input; Windows .cmd/.bat shims spawn cleanly (no EINVAL)
   |                       ptyBusy flag blocks reusing a busy PTY — fresh slot spawned for concurrent run_command
   |                       runId carried on every terminal:run-command for job_control stop/background/send_input targeting
   |- Silent-Hang Watchdog: non-server jobs with 0 stdout/stderr for 45s are killed (SILENT_HANG_TIMEOUT); auto-background at 120s;
   |                       ready dev servers exempt up to the 30-minute ceiling; full ANSI-stripped log on disk per job
   |- Full Command Logs: 100% ANSI-stripped output spooled to .shadrox/logs/<job>.log (searchable by
   |                     job_control read_output range/query) + 200 KB in-memory ring + Ed25519 proof ledger
   '- Signed Audit Trail: Ed25519 command proof ledger (proof-ledgers/) + local flight recorder
```

---

## Core Capabilities

- **Unified Autonomous Agent & Intent Pre-Unlocking** — `classifyTurnIntent` scales each turn automatically (conversational `0`-tool fast path, read-only advisory inspection, or full execution), while `detectIntentToolBundles` pre-unlocks specialized tool bundles (`code_intel`, `apply_patch`, `preview`, `git`, `jobs`) on Round 1 alongside persistent `NATIVE_TOOL_NOTES` guidance.
- **37 Native Tools + Prompt-Cache Working Memory** — Up to `16` parallel tool calls per round, backed by `[WORKING MEMORY]` pinned across compaction at the volatile tail (diagnostics/failures first so compiler errors never drop, without invalidating provider prefix hashes) and automatic deduplication of superseded file reads.
- **Resilient Edits & OryTree Blast-Radius Diagnostics** — `edit_file` preserves disk indentation (`shiftNormalizedIndent`), supports atomic multi-hunk `edits`, unlocks `write_file` after repeat failures without blocking via `perFileTracker`, executes multiple `patch_lines` spans bottom-to-top per file to prevent line drift, and automatically runs diagnostics across touched files and downstream OryTree dependents.
- **Staged Diff Review Overlay & Accept/Reject Bar** — Toggle **Auto-Save ON** to write verified edits directly to disk, or **OFF** to stage diffs in the Pending Changes bar above chat and inspect line-by-line additions/removals inside `StagedReviewOverlay` before clicking **Accept** or **Reject**.
- **CodeMirror 6 + Explorer Noise Filter + TypeScript 5.9** — Split editor groups, pinned/reorderable tabs, Explorer noise toggle hiding lockfiles/`*.tsbuildinfo`/`next-env.d.ts`, go-to-definition (`F12`), find references (`Shift+F12`), atomic `rename_symbol` (`F2`), quick fixes (`Ctrl+.`), inline AI diff edits (`Ctrl+K`), and ghost-text FIM completions.
- **Full Git Source Control (`ScmPanel`)** — Stage/unstage individual files, **Stage All**, **Unstage All**, **Discard** unstaged changes, generate AI commit messages (automatically excluding lockfiles and binaries from AI diffs), commit, switch branches, resolve merge conflicts, and **Push / Pull / Sync** alongside GitHub repo creation/push.
- **2-Terminal Parallel Execution & Multimodal Live Preview** — Agents run up to `2` safe commands concurrently across managed PTYs/jobs while keeping user shells isolated. Embedded Preview detects static, Vite, Next.js, Nuxt, Astro, SvelteKit, Remix, Python, Go, PHP, Java, and .NET apps, tags runtime logs with route pathnames, and feeds `preview_inspect` screenshots back to multimodal models.
- **High-Context Composer & Searchable Models** — Dynamic model-window budgeting supporting `100k–150k+` token prompts cleanly (`50k–150k+` context with code-aware token estimation), searchable model picker, `@` file/symbol pinning, `/` skills, image paste (`Ctrl+V`), external file attachments (up to 512 KB text / 10 MB image), auto-collapsed `4000+`-char pastes, draft refinement (`Wand2`), and 5-message mid-run queueing.

---

## Quick Start

1. **Download** `ShadRox-v0.1.5-Setup.exe` (Windows 10/11, 64-bit) from [shadrox.cyou/download](https://www.shadrox.cyou/download). Because beta builds are unsigned, verify the download URL if Windows SmartScreen warns, then choose **More info → Run anyway**.
2. **Sign in** (Google, GitHub, or Email + Password; you must accept the Beta Terms and Privacy Policy first).
3. **Add your API key** in **Settings → Models & Keys** (Gemini, Groq, or a custom OpenAI-compatible URL/local server such as Ollama or LM Studio), or connect a desktop session key for Starter hosted routing.
4. **Open a project folder** from the Workspace Hub and start editing, running previews, and shipping changes.

---

## 37 Native Agent Tools

Base Tier-1 tools load immediately for execution turns; specialized bundles unlock dynamically via `unlock_tools` (and are pruned automatically on conversational/advisory turns) so prompt overhead stays minimal. Custom **MCP tools** configured in **Settings → MCP Tools** join the catalog dynamically after server consent.

| Tool | Bundle / Group | Purpose |
|---|---|---|
| `list_directory` | Core (FS) | List folder entries with sizes (depth <= 3, respects `.gitignore`) |
| `read_file` | Core (FS) | Read files in 400-line recommended chunks (`start_line`/`end_line`; `.env*` secrets masked) |
| `read_files` | Core (FS) | Batch-read up to 12 files or line ranges in a single call |
| `find_files` | Core (FS) | Fast workspace path substring search via recursive `**/*` globbing |
| `find_by_glob` | Core (FS) | Bounded workspace glob matching (e.g., `src/**/*.test.ts`), respecting `.gitignore` |
| `search_text` | Core (FS) | Exact/regex content search with automatic single literal fallback on invalid regex |
| `write_file` | Core (FS) | Create new files or rewrite existing files (erasure-guarded; unlocked after 2 failed edits) |
| `edit_file` | Core (FS) | Replace an exact unique or indent-shifted snippet (`shiftNormalizedIndent`), or atomic multi-hunk `edits`, with OryTree dependent diagnostics |
| `patch_lines` | Core (FS) | Replace inclusive 1-based `[start_line, end_line]` spans with trimmed `expected_anchor` and bottom-to-top per-file ordering |
| `apply_patch` | `apply_patch` | Atomically apply multi-file `{path, old, new}` hunks with rollback on error + post-patch diagnostics |
| `verify` | Core (Quality) | Run detected project checks (`typecheck`/`build`/`test`) and evaluate verification gates |
| `test_changed` | Quality / Testing | Run tests scoped to the files modified this turn |
| `problems` | Core (Diagnostics) | Inspect compiler diagnostics project-wide or for touched files |
| `outline` | Core (Code) | List classes, functions, and symbol line numbers in a file |
| `update_tasks` | Core (Workflow) | Track structured multi-step turn tasks (`pending`, `doing`, `done`, `blocked`) in Working Memory |
| `finish` | Core (Workflow) | Complete the turn with summary, touched files, and gate-enforced verification status |
| `unlock_tools` | Core (Meta) | Dynamically unlock specialized tool categories when not already pre-unlocked by intent |
| `run_command` | Core (Exec) | Run shell commands in a persistent per-folder PTY (cd/venv/env persist) under risk-tier rules; `>120s` foreground waiting auto-backgrounds the job, silent non-server jobs (0 output for 45s) are killed, and every job keeps a full on-disk log |
| `job_control` | `jobs` | List jobs, read/search the full saved `.shadrox/logs` output (range/query), `send_input` to a running prompt, or stop a process tree |
| `terminal_state` | `terminal` | Inspect active shell cwd, exit code, silence timer, and waiting-for-input state |
| `terminal_answer` | `terminal` | Send an approved single-line reply to an interactive prompt waiting for input |
| `preview_control` | `preview` | `start`, `stop`, `restart`, `reload`, or `status` for embedded preview and route-tagged logs |
| `preview_inspect` | `preview` | Inspect/interact with localhost preview (`screenshot` with multimodal image attachment, `console`, `network`, `dom`, `click` with Pointer+Mouse dispatch, `type` supporting `<select>`/checkboxes, `mobile` 375x812 check) |
| `git_state` | `git` | Inspect working-tree `git status` plus staged/unstaged diffs |
| `git_diff` | `git` | Inspect diff for a single path without loading the whole repo diff |
| `diff_review` | `git` | Read-only audit of working-tree diffs for secrets, debug prints, TODOs, and scope |
| `delete_file` | `delete` | Delete a file or folder recursively (`confirm: true` + native dialog + read-back verify) |
| `memory_read` | `memory` | Read persisted project notes and architectural decisions from `.shadrox/PROJECT.md` |
| `memory_note` | `memory` | Append a verified project note (secrets refused) |
| `find_references` | `code_intel` | Find TS/JS symbol references via the compiler language service |
| `go_to_definition` | `code_intel` | Resolve symbol declaration file:line and snippet |
| `rename_symbol` | `code_intel` | Verify and stage (`Auto-Save OFF`) or atomically commit multi-file TS/JS symbol renames |
| `get_dependents` | `code_intel` | Compute downstream blast radius (`src -> dst` importers) via the import-anchored, memoized OryTree v2 graph |
| `semantic_search` | `code_intel` | Search indexed workspace chunks with concept-synonym BM25 + optional embeddings |
| `web_search` | `web` | Search public web documentation (results wrapped as untrusted data) |
| `fetch_url` | `web` | Fetch an allowlisted public documentation URL as text (loopback blocked) |
| `ask_user` | `interaction` | Pause and ask the user a structured multiple-choice question mid-turn |

---

## Command Approval: Risk Tiers

`run_command` parses command chains, pipes, redirects, and substitutions via `shell-quote` + Windows shell normalization. **The highest-risk segment sets the tier for the entire command.**

| Tier | Execution Behavior | Examples |
|---|---|---|
| `READ` | Auto-runs | `ls`, `cat`, `git status`, `git diff`, `git log`, `tsc --noEmit`, `rg foo` |
| `BUILD_TEST` | Auto-runs | `npm test`, `npm run build`, `pytest`, `jest`, `cargo check`, `go test`, `eslint .` |
| `INSTALL` | Auto-runs | `npm install`, `pip install`, `pnpm add`, `winget install`, `go get` |
| `MUTATE` | Native approval dialog | `git commit`, `mkdir`, `sed -i`, `node script.js`, `eslint --fix`, file redirects, unknown binaries |
| `NETWORK` | Native approval dialog | `curl`, `wget`, `git push`, `git clone`, `ssh`, `npm publish` |
| `DANGEROUS` | **Always** red warning dialog | `rm -rf` at/outside root, writes outside root, `sudo`/`runas`, `curl \| sh`, `-EncodedCommand`, `format`/`diskpart`/`mkfs`, `shutdown`, `Invoke-Expression`, fork-bomb functions |

**Fail-safe protections:** Unrecognized commands fail closed to `MUTATE`. Reading sensitive credential files (`.env*` other than templates, `.ssh`, `.aws`, `.gnupg`, `.npmrc`, `$env:`/registry stores) via shell read/search commands escalates to `MUTATE`, and reading outside the workspace root escalates to `DANGEROUS`. Windows current-directory binary shadowing (`.cmd`/`.bat` shims in workspace root overriding `PATH` executables) is blocked before spawn, and sibling `.env` credential variables are stripped from shell environments. On Windows, `.cmd`/`.bat` shims (`pnpm`, `yarn`, `bun`, `vitest`, `tsc`, …) are spawned through `cmd.exe` so modern Node/Electron never throws `EINVAL` (CVE-2024-27980). Background non-server jobs terminate after **45 seconds of output silence** (silent-hang watchdog), ready dev servers stay exempt up to the **30-minute hard ceiling**, auto-background at **120 seconds** of foreground waiting, and each job keeps a **200 KB** in-memory ring plus a **full ANSI-stripped log on disk** (`.shadrox/logs/<job>.log`, 20 MB/job, auto-pruned) that `job_control` can read by range or search by query. Each job carries a `runId` so `job_control` can `stop`, `background`, or `send_input` to a specific running job without ambiguity.

---

## AI Chat, Providers & Key Storage

| Provider | Configuration (`Settings → Models & Keys`) | Secret Storage |
|---|---|---|
| **Google Gemini** | Gemini API key | Desktop: OS `safeStorage` (DPAPI on Windows) + session memory |
| **Groq** | Groq API key | Desktop: OS `safeStorage` (DPAPI on Windows) + session memory |
| **Custom OpenAI-Compatible** | Base URL (e.g. Ollama, LM Studio, OpenRouter) + API key; auto-adapts unsupported fields (`reasoning_effort`, `max_completion_tokens`, `tools`, `stream_options`) | Desktop: OS `safeStorage` (plaintext mirrors purged on startup) |

> **Browser dev mode (`npm run dev`) note:** When running purely in a browser without the Electron main-process bridge, provider keys sit in `localStorage` and pass to your local Express API (`server.ts`). Do not run browser dev mode on a shared machine.

---

## Privacy & Data Boundary

| Data Type | Destination | Notes |
|---|---|---|
| Project files & `.env*` secrets | Nowhere (stays on local disk) | No ShadRox cloud sync; `.env*` / config secrets and high-entropy tokens are masked (`<set>`/`<empty>`) without corrupting source code literals |
| Prompt + selected context | Your configured AI provider only | Compact **OryTree v2** repo map (import-anchored hybrid graph, query/active-file domain priority, up to 25k tree files), explicitly read/`@`-attached files, rules (`SHADROX.md`, `AGENTS.md`, `.cursorrules`), dynamically budgeted to model `contextWindow` (supporting `100k–150k+` token prompts cleanly) |
| Provider API key | Direct to your configured provider | Encrypted on desktop via OS `safeStorage`; never sent to ShadRox |
| Account profile | Supabase (Auth only) | Email, name, avatar, version, platform — zero code or prompts |
| Feedback submission | Maintainer's private Google Sheet | Triggered only when clicking **Send** in the Feedback drawer (`kind`, `message`, server timestamp) |

---

## Live Preview & Integrated Terminal

- **Live Preview (`PreviewPane`)** — Supports static HTML sites (with click-to-source), Node web frameworks (Vite, Next.js, Nuxt, Astro, Angular, SvelteKit, Remix, webpack, Parcel), and installed Python, Go, PHP, Java, and .NET runtimes. Occupies conflicting ports safely by relocating upward rather than killing foreign processes, and attaches active URL pathnames (e.g., `[Route: /settings]`) to runtime errors.
- **Integrated Terminal (`TerminalPanel`)** — Multi-tab & split-pane `xterm.js` + `node-pty` shells rooted in the workspace with OSC 133/633 cwd, exit-code, and configurable hung-silence indicators (PowerShell/bash). Up to `2` agent-managed terminal/background commands can run in parallel without hijacking your active typing tab.
- **Persistent Agent Shell & Full Logs** — Agent `run_command` reuses one long-lived PTY per folder, so `cd`, `venv`/`conda` activation, `nvm` use, and exported env vars carry across commands; colors and progress bars render correctly. Each PTY session carries a `ptyBusy` flag so a command still running is never overwritten by a new `run_command` — a fresh PTY slot is spawned instead. Interactive prompts (`[y/N]`, name/password) stay running as jobs and are answered with `job_control` `send_input`. Every command's **entire** ANSI-stripped output is spooled to `.shadrox/logs/<job>.log` (searchable via `job_control` `read_output` `range`/`query`, with a 200 KB in-memory ring as fallback), and failed builds/tests lift structured `file:line:col — message` diagnostics above the raw log so the agent fixes the real error fast.

---

## Tech Stack & Development

| Layer | Technology |
|---|---|
| Desktop Shell | Electron 44 (`electron/main.cjs` + context-isolated `preload.cjs`) |
| UI Renderer | React 19, Vite 8 (route & IDE code-split; lazy `esbuild-wasm`), Tailwind CSS 4 |
| Languages & Diagnostics | TypeScript 5.9 (`typescript-legacy` compiler worker & semantic layer) |
| Editor | CodeMirror 6 (split groups, inline Ctrl+K diff, FIM ghost text, lint gutter) |
| Terminal | `xterm.js` 5.5 + `node-pty` 1.1 |
| Local Server | Express 4 (`server.ts` + canonical `api/_routes.ts`: `ai`, `auth`, `billing`, `admin`, `usage`, `byok`, `github`, `prompt`) |
| Auth | Email/Password, Firebase Google Sign-In & Supabase / GitHub OAuth |
| Packaging & Updates | `electron-builder` (Windows NSIS / macOS DMG) & `electron-updater`; Windows icon `assets/icon.ico` (multi-resolution 16–256 px), `appx` target removed (MSIX handled by `scripts/build-msix.mjs` which auto-discovers the installed Windows SDK `makeappx.exe`) |

### Requirements & Local Commands

Requires **Node.js 22.12+**, npm, and Supabase env keys in `.env` (copy `.env.example`: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; never embed `service_role` keys).

| Command | Action |
|---|---|
| `npm run dev:desktop` | Launch Express + Vite dev middleware + Electron window |
| `npm run dev` | Run browser UI + local Express backend on port `3000` |
| `npm test` | Run all `*.test.*` suites across `src/`, `electron/`, and `api/` (`node:test` + `tsx`) |
| `npm run typecheck` | Run full workspace TypeScript check (`typescript-legacy/bin/tsc --noEmit`) |
| `npm run build` | Build production renderer bundle into `dist/` |
| `npm run benchmark` | Run the model-free end-to-end agent grading benchmark (`--case id`, `--json`) |
| `npm run verify:proofs` | Verify Ed25519-signed command proof ledgers offline |
| `npm run build:desktop` | Stage hardened desktop build (`vite-plugin-javascript-obfuscator` + Bytenode `.jsc`) |
| `npm run dist:win` / `npm run dist:mac` | Package Windows NSIS installer or macOS DMG in `dist_desktop/` |

```text
electron/    Main process: IPC, consent, command risk tiers, verify allowlist, preview runtime/inspect, PTY & job logs, MCP, proofs
src/         React UI (components/, hooks/) and core engines (lib/agent/, lib/editor/, lib/stagedDiff, lib/generatedFiles, etc.)
api/         Local Express endpoints: ai/, byok/, github/, prompt/ (dynamically budgeted up to model contextWindow)
benchmark/   Model-free fixture cases for offline agent pipeline verification
scripts/     Packaging (Bytenode/obfuscation), test runner, benchmark runner, proof verifier
server.ts    Express server entry point (port 3000, CSRF loopback/origin checks)
```

---

## Production Build Protection

`npm run build:desktop` and `npm run dist:win` set `NODE_ENV=production` and automatically run the distribution hardening pipeline:

1. **Renderer obfuscation** via `vite-plugin-javascript-obfuscator` (control-flow flattening, dead-code injection, hex identifiers, RC4 string encoding; self-defending disabled for Electron compatibility).
2. **V8 bytecode compilation** via **Bytenode** (`.jsc`) for Electron main-process modules and the local API backend, removing staging `.js`/`.cjs` sources before building the ASAR (the sandboxed `preload.cjs` stays source as required by Electron).
3. **Development mode** (`npm run dev`, `npm run dev:desktop`) bypasses obfuscation and bytecode compilation for fast debugging.

---

## Proof Ledger & Agent Benchmark

- **Ed25519 Proof Ledger (`electron/proof-service.cjs`):** Every assistant command appends a signed entry (`proof-ledgers/` in Electron user-data) containing the credential-redacted command, command/output SHA hashes, and exit code — never raw output. Signing keys reside in OS encrypted storage (`proof-keys/`). Run `npm run verify:proofs` to detect tampering or torn chains offline.
- **Model-Free Benchmark (`npm run benchmark`):** Evaluates end-to-end parse, verify, atomic apply, and Git checks against pinned cases under `benchmark/cases/<id>/` without calling an LLM. Baseline fixtures must fail before patch replay so hollow passes are rejected.

---

## Troubleshooting

### Windows SmartScreen Warning
Because `ShadRox-v0.1.5-Setup.exe` is unsigned during beta, SmartScreen may prompt **"Windows protected your PC"**. Verify you downloaded directly from [shadrox.cyou/download](https://www.shadrox.cyou/download), then click **More info → Run anyway**.

### Preview Port Conflicts or Stale Servers
- Occupied ports are **never** resolved by killing foreign processes; Vite-style servers increment upward to the next free port automatically.
- Stale-process cleanup targets only PIDs tracked against the current workspace root (`preview-orphans.json`) or stale `.next/dev/lock` files from dead PIDs.
- White or stuck preview? Click restart in the Preview pane or ask the agent to run `preview_control restart`.

### `pnpm` / `bun` / `yarn` Detection
Preview dependency resolution checks `packageManager` -> lockfiles -> existing `node_modules/.pnpm` or `.bun` store -> `npm` fallback (`--no-package-lock --legacy-peer-deps`).

### OneDrive, File Locks & External Changes
Saves write to a temporary file, hard-link/rename (or copy+unlink across OneDrive/FAT32 volumes), and verify bytes back. If a file changed externally since it was read, ShadRox refuses the silent overwrite — reload the file first.

### Where Logs Live

| Record | Location |
|---|---|
| Flight recorder traces | Renderer local storage (`shadrox.flight.*`, scrubbed, bounded to 4,000 events / 24 runs) |
| Signed command ledgers | `%APPDATA%/ShadRox/proof-ledgers/` (keys in `proof-keys/`) |
| Workspace consent, orphans & MCP | `%APPDATA%/ShadRox/`: `workspace-consent.json`, `preview-orphans.json`, `mcp-servers.json`, `secure-store.json` |
| Dev diagnostics | Terminal running `npm run dev:desktop` or `Ctrl+Shift+L` (Beta Debug Logs modal) |

---

## FAQ

- **Does ShadRox cost anything?** Core IDE + BYOK is free — your configured AI provider bills your own API key directly. An optional one-time **Starter** tier (`₹649`, 10M input + 3M output hosted tokens, no auto-renew) is available for hosted model routing.
- **Does ShadRox upload my code to a cloud workspace?** No. Files open and save strictly on your local disk.
- **Can the agent delete files or run dangerous commands silently?** No. `delete_file` and `DANGEROUS` commands always prompt via native confirmation dialogs; `read_file` masks `.env*` secrets.
- **How do I undo agent edits quickly?** Toggle **Auto-Save OFF** to stage agent edits in the **Pending Changes Bar** above chat and click **Reject** before any change hits disk, or use Git discard/restore in the Source Control panel.
- **Can I send follow-up prompts while the agent is still working?** Yes — up to 5 messages queue cleanly with the active model/workspace state.
- **Who builds ShadRox?** Founder and developer **Sourav Maurya** ([shadrox.cyou](https://www.shadrox.cyou)).

---

## Installation

1. Download `ShadRox-v0.1.5-Setup.exe` from [shadrox.cyou/download](https://www.shadrox.cyou/download).
2. If SmartScreen warns on the unsigned beta installer, verify the URL and choose **More info → Run anyway**.
3. Sign in with Google, open a folder, and save your Gemini, Groq, or OpenAI-compatible key in **Settings → Models & Keys**.

## Beta Terms

ShadRox (`v0.1.5`) is beta software provided as-is without warranty of correctness, availability, or fitness for safety-critical work. Keep backups or source control active and review model edits and approved commands before relying on them. You retain **100% ownership** of your project files and code.

## Privacy

Project files and encrypted provider keys reside on your device. Auth via Supabase records minimum beta profile metadata (`email`, `name`, `avatar`, version, platform). Only prompts and selected request context leave your machine toward the AI provider you configured.

## Security

Report suspected vulnerabilities privately to **`iamsouravmourya@gmail.com`** or via [shadrox.cyou/about](https://www.shadrox.cyou/about) with reproduction steps and affected version. Never attach API keys or private project repositories, and avoid public disclosure until a fix is released.

## License & Intellectual Property

Proprietary software — **All Rights Reserved** (see [LICENSE](./LICENSE)). Copyright (c) 2026 **ShadRox**, founded and owned by **Sourav Maurya**. Unauthorized redistribution, reverse engineering, or commercial hosting without written permission is prohibited; bundled open-source dependencies retain their respective licenses.

<div align="center">

Built by **[Sourav Maurya](https://www.shadrox.cyou/about)** · [Website](https://www.shadrox.cyou) · [Releases](https://www.shadrox.cyou/releases) · [LinkedIn](https://www.linkedin.com/in/sourav-maurya-45b272377)

</div>


---

## Web Platform, Auth, Public Downloads & Starter Billing

The web application and backend run from `server.ts` alongside the desktop IDE:

- **Public Downloads (`/download`, `GET /api/releases`)**: Accessible with **no sign-in required** for Windows (`.exe`), macOS (`.dmg`), and Linux (`.AppImage` / `.deb`) with SHA-512 verification commands.
- **Auth (`/auth`, `/api/auth/*`)**: Email + Password signup/signin, email verification, forgot/reset password, Google (Firebase + OAuth) & GitHub OAuth, and `shx_live_*` desktop API keys. Signup automatically grants a **Free · BYOK** entitlement (`0` platform tokens).
- **ShadRox Starter (`₹649 One-Time`, `/billing`, `/api/billing/razorpay/*`)**: Never auto-renews (`autoRenew: false`), no agents, no team seats, and BYOK always remains allowed. Allowance: **10M input tokens** (`6M` base + `4M` GIFT) and **3M output tokens** (`2M` base + `1M` GIFT).
- **90/10 Routing & Metering (`/api/models/route`, `POST /usage`)**:
  - Input models: `anthropic/claude-haiku-5.5`, `qwen/qwen3.7-flash`, `openai/gpt-6-luna`
  - Output models: `qwen/qwen3.8-flash` (~90% default), `deepseek/deepseek-v4.1-flash` (~10% heavy)
  - `POST /usage` atomically decrements user pools with Postgres row locks, tracks `cacheRead` separately without double-charging input remaining, and enforces `402` `"Starter limit reached"` when depleted.
- **Supabase Auth & PostgreSQL**: The web auth client needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. User/session persistence is separate and needs a PostgreSQL connection via `DATABASE_URL` (or `POSTGRES_URL`), or `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME`; without it, serverless instances fall back to non-durable in-memory storage. Drizzle ORM handles persistence (`src/db/schema.ts`, `src/db/repository.ts`).

---

## Web Platform & Admin Console

The public landing page, user account dashboard, and admin console are separate. The admin console has no navbar shortcut; administrators open `/admin` directly. Two dedicated administrative routes enforce strict separation between full operations and read-only stakeholder review:

- **`/admin` (Full Admin Control; `/adminpanel` legacy alias)**: Requires `role === 'admin'` (Firebase custom claim `admin: true`, DB `users.role === 'admin'`, `ADMIN_EMAILS` allowlist / `ADMIN_EMAIL`, `ADMIN_SECRET` signed session cookie, or first-run `POST /api/admin/claim` gated by `ADMIN_PASSCODE`). Supports user search/filtering, User Detail drawer, base+gift token grants & quota resets, block/unblock/soft-delete, impersonation session issuance, Razorpay webhook inspection & refunds, live model enabled/90-10 routing controls, plan catalog CRUD, immutable audit log inspection, CSV exports, feature flags, and rate limits.
- **`/adminreview` (Read-Only Supervisor View)**: Accessible to `role === 'review'` (`review: true` claim) or time-limited HMAC-signed `shx_rev_*` links (`?review_token=...` or `X-Review-Token`). Displays the `"Review mode — read only"` banner/badge, disables/hides all mutation controls in the UI, and enforces `requireAdmin(requireWrite)` server-side so any non-`GET` or `requireWrite=true` request returns `403 Forbidden` (`REVIEW_READ_ONLY`).
- **`/dashboard` (User Account & Billing)**: Separate from admin operations. After a successful Starter purchase it refreshes the account and displays the ₹649 one-time token pool, input/output allowances and usage, included models, BYOK status, and desktop session keys. Starter includes 10M input + 3M output tokens; it does not include agent or team seats.
- **2FA on Sensitive Mutations & Immutable Audit**: Granting tokens, role changes, soft-deleting users, impersonation, and refunds require either an Authenticator TOTP code (`RFC 6238` Base32) or a one-time Email OTP challenge. Every mutation writes an append-only diff entry to `audit_logs`, while CSV exports sanitize formula-injection prefixes.
- **Database Schema (`src/db/schema.ts`)**: Persisted in PostgreSQL via Drizzle ORM across `users`, `accounts`, `sessions`, `verification_tokens`, `plans`, `entitlements`, `payment_orders`, `token_usages`, `token_ledger`, `audit_logs`, `model_configs`, `feature_flags`, and `api_keys`.

