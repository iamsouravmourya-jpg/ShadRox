# ShadRox — AI Workflow (ASCII Deep Dive)

> Ye file ShadRox ke andar ek prompt submit karne se lekar streamed AI response + tool
> execution + persistence tak ka **pura end-to-end flow** ASCII me dikhata hai.
> Section 21 hosted website ke auth, user dashboard, Starter usage aur admin routes ka
> current flow bhi map karta hai. Phases ke saath real file paths aur function names diye hain.

Legend:
```
  -->   data / control flow
  <--   streamed / response flow
  [ ]   tool ya event
  { }   state / store
  ( )   decision
  |     boundary (process / transport)
```

> NOTE — Repo Map: ShadRox ke andar ka internal repo map feature **OryTree** ke naam se
> jaana jaata hai (`buildOryTree` / `renderOryTree` / `classifyOryDomain`, `src/lib/agent/repoMap.ts`).
> Poora detail section 16 ("ORYTREE — unified RepoMap + Feature-Grouped Architecture Tree") me hai.

================================================================================
 0. BIG PICTURE — ek prompt ka poora safar (10,000 ft view)
================================================================================

  USER
   |  type prompt + Enter
   v
┌──────────────────────────── RENDERER (React) ────────────────────────────┐
│ ChatPanel.tsx  -->  useOrchestrationController.handleChatSend()          │
│        |                    |                                            │
│        |                    +--> useContextBuilder.ts  (context assemble)  │
│        |                    +--> detectIntentToolBundles()  (unlock plan) │
│        |                    +--> streamChat()  (src/lib/ai.ts)            │
│        v                                                                 │
│   POST /api/ai/chat  (HTTP + SSE)                                        │
└────────────────────────────────|─────────────────────────────────────────┘
                                 |  (same machine: Express in Electron main)
                                 v
┌──────────────────────────── MAIN PROCESS (Node/Express) ─────────────────┐
│ server.ts  -->  api/ai/_chat.ts                                           │
│     |  parseProviderId()  resolveKeyAccess() (BYOK)  budget check        │
│     |  nativeToolDefinitions()                                           │
│     v                                                                    │
│   ADAPTERS[provider].stream()   (_gemini | _openai | _compatible)        │
│     |  HTTPS  -->  LLM PROVIDER (Gemini / Groq / OpenAI-compatible)      │
│     <--  SSE deltas (text / reasoning / tool_calls)                      │
│     |  emit()  -->  sseSend(res, {type,...})                             │
└────────────────────────────────|─────────────────────────────────────────┘
                                 |  SSE  (text/event-stream)
                                 v
┌──────────────────────────── RENDERER (React) ────────────────────────────┐
│ streamChat() parses events: delta / reasoning / tool_calls / done /error │
│     |  text -> chat bubble (live)                                        │
│     |  tool_calls -> runToolRounds()  (src/lib/agent/toolLoop.ts)        │
│     |        |  runTool()  (src/lib/agent/tools.ts)                      │
│     |        |     +--> Electron IPC bridge (electron/preload.cjs)       │
│     |        |            terminal | preview | git | mcp | fs | jobs     │
│     |        +--> results -> model (next round)                          │
│     v                                                                    │
│   finish tool -> final answer + activity + staged changes                │
└────────────────────────────────|─────────────────────────────────────────┘
                                 v
                          { chatHistory (localStorage)
                            proof ledger (JSONL, signed)
                            secure store (BYOK keys) }

================================================================================
 1. PHASE 1 — PROMPT ENTRY (Frontend UI)
================================================================================

  src/components/ChatPanel.tsx
    |
    |  user types in chat input, Enter / Send
    v
  src/App.tsx:889   handleChatSend(prompt)   (from useOrchestrationController)
    |
    v
  src/hooks/useOrchestrationController.ts :: handleChatSend()
    |
    +-- validate: empty prompt? workspace open?
    +-- resolve provider/model  (src/lib/providers.ts : ProviderId + ModelTier)
    +-- build context           (useContextBuilder.ts)
    +-- detect tool intent      (detectIntentToolBundles)
    |
    +--> (A) chat turn      -> streamChat()            src/lib/ai.ts
    +--> (B) autonomous turn -> runAutonomousTurn() -> runAgentTurn()
                                                        src/lib/agents/turnRunner.ts

  Supporting UI:
    src/components/chat/ChatEmptyState.tsx
    src/components/chat/chatUx.ts
    src/components/chat/PendingChangesBar.tsx      (Auto-Save OFF)
    src/components/chat/AssistantActivityView.tsx  (tool/subagent activity)

================================================================================
 2. PHASE 2 — CONTEXT ASSEMBLY
================================================================================

  src/hooks/useContextBuilder.ts
    |
    +-- projectBrain            (repo knowledge base facts)
    +-- projectMemory           (cross-session persistent memory)
    +-- mcpTools                (connected MCP server tool defs)
    +-- repoMap                 (file tree overview)
    +-- conversationalContext   (prior turns in this workspace)
    +-- contextDedup            (remove duplicate context items)
    +-- targetLock              (TRI-LAYER TARGET LOCK, src/lib/agents/targetLock.ts)
    |     symbol  = pinnedSymbols (LSP)   dom = active file   style = query .class
    |     resolveTargetLock() -> confidence 0..1 + FNV content-hash staleness
    |     corroborated lock (>=0.70, pinned line/@symbol/2-layer) -> "TARGET LOCK" core line
    |
    v
  serialized to  ChatTurn[]   (system + user + assistant messages)
    |
    v
  request body  ChatRequestBody  { messages, provider, model, tools, temperature }

================================================================================
 3. PHASE 3 — CLIENT STREAM REQUEST  (src/lib/ai.ts + src/lib/sse.ts)
================================================================================

  src/lib/ai.ts :: streamChat(body, { onDelta, onToolCalls, onDone, signal })
    |
    |  fetch('/api/ai/chat', { method:'POST', body: JSON, signal })
    v
  src/lib/sse.ts :: createSseDecoder()   (shared client+server SSE parser)
    |
    |  reads  "data: {...}"  lines, parses event.type
    v
  event router (src/lib/ai.ts:610-665)
    |
    +-- 'delta'     -> append text to assistant bubble      (live typing)
    +-- 'reasoning' -> show thinking / reasoning panel
    +-- 'tool_calls'-> hand to tool loop (Phase 6)
    +-- 'done'      -> finalize message + token usage
    +-- 'error'     -> surface error, allow retry (REFINE_MODES)

  Transport note:
    Frontend -> Backend : HTTP POST + SSE   (no websocket for chat)
    Frontend -> Desktop : Electron IPC      (terminal/preview/git/mcp/fs)

================================================================================
 4. PHASE 4 — SERVER CHAT ENDPOINT  (api/ai/_chat.ts)
================================================================================

  Express route  POST /api/ai/chat
    |
    |  startedAt = performance.now()
    v
  1) parseProviderId(providerId)        api/ai/_access.ts
        "gemini:models/gemini-2.5-pro" -> { provider:'gemini', model:'...' }
        "groq:llama-3.3-70b"           -> { provider:'groq',   model:'...' }
        "custom:https://..."           -> { provider:'custom', model:'...' }
    |
  2) resolveKeyAccess()  (BYOK)         api/ai/_access.ts
        key from Electron secureStore  OR  request header
    |
  3) budget check  (token / TPM limits)
    |
  4) toolDefinitions = nativeToolDefinitions(...)   api/ai/_toolCalls.ts
        (max 64 defs, 24KB total; validates + normalizes)
    |
  5) shapedMessages = shapeStablePrefix()/systemInstruction()  (_gemini.ts)
    |
    v
  adapter = ADAPTERS[provider]          api/ai/_access.ts
    |
    +-- gemini  -> streamGemini()          api/ai/_gemini.ts
    +-- groq    -> streamGroq()            api/ai/_openai.ts
    +-- custom  -> streamCustomEndpoint()  api/ai/_compatible.ts
    |
    v
  adapter.stream(req, { delta, reasoning, toolCalls })
    |
    |  HTTPS  -->  UPSTREAM LLM PROVIDER
    <--  streamed chunks
    |
    |  forward('delta', text)      -> emit({ type:'delta', text })
    |  forward('reasoning', text)  -> emit({ type:'reasoning', text })
    |  toolCalls(calls)            -> emit({ type:'tool_calls', calls })
    |  on finish                   -> emit({ type:'done', tokens, usageSource,
    | ..................................................................... servedModel, attempts })
    |  on failure                  -> emit({ type:'error', ... })
    |
    v
  sseSend(res, event)  -->  text/event-stream  -->  client

================================================================================
 5. PHASE 5 — PROVIDER ADAPTERS & UPSTREAM  (api/ai/*)
================================================================================

  api/ai/_access.ts
    |-- ADAPTERS                { gemini, groq, custom }
    |-- parseProviderId(id)     split "provider:model"
    `-- resolveKeyAccess()      BYOK key from secure store / header

  api/ai/_openai.ts   (Groq / OpenAI-compatible)
    |-- streamGroq()
    |-- fetchUpstream()                 retry on 429/5xx
    `-- OpenAiToolCallCollector         reassembles fragmented delta.tool_calls

  api/ai/_gemini.ts
    |-- streamGemini()
    |-- cacheShaped()                   prefix caching
    |-- shapeStablePrefix()             stable cacheable prefix
    `-- systemInstruction()             Gemini system instruction

  api/ai/_compatible.ts
    `-- streamCustomEndpoint()          user-configured OpenAI-compatible URL

  api/ai/_endpoint.ts
    |-- runsOnTheUsersMachine()         local vs remote
    `-- resolveCustomEndpoint()         DNS-rebinding / SSRF protection

  api/ai/_upstream.ts
    |-- AttemptCounter
    |-- MAX_LOGICAL_CALL_ATTEMPTS = 6
    `-- fetchUpstream()                 retryable: 429,500,502,503,504

  api/ai/_toolCalls.ts
    |-- OpenAiToolCallCollector         (lines 10-53)
    |-- rejectsNativeTools()            "tools not supported"
    |-- rejectsToolCall()               "tool call validation failed"
    |-- sanitizeGeminiSchema()          strip unsupported keys
    |-- geminiFunctionParameters()
    `-- nativeToolDefinitions()         (lines 134-158)

================================================================================
 6. PHASE 6 — THE TOOL LOOP  (src/lib/agent/toolLoop.ts)   *** CORE ***
================================================================================

  runToolRounds(input: ToolLoopInput)
    |
    |  loop (round = 1,2,3,... until finish / cap / stop):
    |
    v
  +-----------------------------------------------------------------------+
  |  stream()  --> one model turn (text + optional ```shadrox:tools block)  |
  +-----------------------------------------------------------------------+
    |
    |  parse ```shadrox:tools   fenced JSON array:
    |     ```shadrox:tools
    |     [ {"name":"read_file","args":{"path":"src/App.tsx"}},
    |       {"name":"write_file","args":{...}} ]
    |     ```
    |
    v
  (calls found?)
    | yes                                   | no
    v                                       v
  execute in parallel                 treat text as reply
  (MAX_CALLS_PER_ROUND = 16)          (or wait for finish)
    |  runTool() each
    v
  results wrapped as UNTRUSTED:
     [[SHADROX_UNTRUSTED_DATA_BEGIN]]
       ...tool outputs (fs, terminal, git, mcp)...
     [[SHADROX_UNTRUSTED_DATA_END]]
    |
    v
  append tool results as next user/assistant turn  --> loop again
    |
    +-- if call.name == 'finish'  -> end turn (summary, verified, files_changed)
    +-- if round cap reached      -> force finish
    +-- if stop signal            -> abort

  Finish gate (BRUTAL HONESTY, toolLoop.ts controlOutcome + finishGate):
    verified = docsOnly ? false
             : mutated  ? (satisfyingVerification(turn)?.ok ?? false)   <-- FAIL/NOT_RUN clamp
             :            (details.verified ?? true)
    A mutated turn can NEVER report verified when the post-change check FAILed or
    did NOT run; the model's own verified:true does not override the real check.
    verify tool (tools.ts) attaches gateReport = evaluateVerificationGates()
    (src/lib/behavior/verificationGates.ts, Gates 0-6 PASS/FAIL/NOT_RUN/SKIPPED_BY_POLICY).

  Transient provider fallback (controller streamOnce + modelRouter.ts):
    buildFallbackLadder()/nextFallback() -> same-provider (user key) cheap scout,
    bounded to 1; only on rate-limit/5xx/timeout/stream errors.

  Loop state tracked:
    changedPaths[]   createdPaths[]
    activity: ToolActivity[]      (input/output/ok/refused/proof)
    failureProof: FailureReceipt  (REDACTED via redactSecrets before persist)
    stopReason: complete|finish|step_cap|stuck|provider_error|aborted|no_workspace

  Parallel execution:
    MAX_CALLS_PER_ROUND = 16 parallel tool calls per round (subagent swarm removed in WP-8)

================================================================================
 7. PHASE 7 — TOOL DISPATCH  (src/lib/agent/tools.ts :: runTool)
================================================================================

  runTool(workspaceId, call, options)   (37 active tools)  switch(call.name):

  READ
    list_directory           depth<=3, .gitignore, <=400 entries/60 dirs
    read_file                line ranges, masks .env*, <=400 lines
    read_files               batch-read <=12 files/line slices (loadFiles + staged overlay)
    find_files               path substring, <=80 results
    find_by_glob             bounded glob walk + fail-open .gitignore filter
    search_text              content search + partialWordSearch()
    outline                  symbols + line numbers (TS LSP + Py/Go/Rust/SQL/C++ fallback)

  WRITE
    write_file               create/overwrite, read-before-write, backup,
    edit_file                exact snippet; locateUniqueMatch() 5 passes:
                             exact | CRLF | trimmed | indent | whitespace
    patch_lines              1-based inclusive [start_line, end_line] + expected_anchor
    apply_patch              atomic multi-file (<=50 hunks); stage+commit

  EXECUTE
    run_command                shell via desktop bridge, risk-tiered,
                               background after 30s, failure receipts
    verify                     typecheck/build/test; modified vs pre-existing
    test_changed               scoped test runner on modified files
    preview_control            start/stop/restart/reload/status live preview
    terminal_state / answer    read terminal state; send approved interactive reply
    job_control                list/read_output/status/stop background jobs

  CONTROL (handled by loop, not disk)
    update_tasks               task plan
    finish                     end turn
    unlock_tools               unlock tool bundle categories

  MEMORY / CODE-INTEL / WEB / INTERACTION
    memory_read / memory_note
    find_references / go_to_definition / rename_symbol
    get_dependents            (OryTree cached import graph -> downstream blast radius)
    semantic_search
    web_search / fetch_url
    preview_inspect
    ask_user                   prompt user mid-turn
    diff_review

  Tool definitions: TOOL_DEFINITIONS (tools.ts, 37 active tools)
  Tool schemas: nativeSchemaForTool() / buildNativeToolSchemas()
  Effect class: classifyToolEffect() -> read|write|execute|control|external
                (MCP/unknown fail closed to 'external')

================================================================================
 8. PHASE 8 — DESKTOP BRIDGE (Electron IPC)  (electron/preload.cjs + main.cjs)
================================================================================

  tools.ts runTool()
    |  window.shadroxDesktop.<channel>(...)
    v
  electron/preload.cjs  contextBridge.exposeInMainWorld('shadroxDesktop')
    |  ipcRenderer.invoke(...)
    v
  electron/main.cjs  registers handlers:
    |-- workspaceIpc.cjs     open-folder, read-file, list-directory,
    |                        save-files, backup-file, search-content
    |-- terminalJobsIpc.cjs  terminal:create (node-pty, max 12/ws),
    |                        terminal:write, terminal:run-command (approval),
    |                        job:control (auto-background after 30s)
    |-- previewRuntimeIpc.cjs preview:start/stop/status, preview-inspect:run
    |-- gitIpc.cjs           git:read/commit/push/pull/discard
    |-- mcpIpc.cjs           mcp:list-servers/save/connect/list-tools/
    |                        call-tool (consent + per-call approval, <=20 srv)
    |-- authAppIpc.cjs       auth:start-loopback
    `-- debugProofIpc.cjs    proof:append-receipt/milestone, proof:verify

  Secure store:  secure:get/set/delete  (safeStorage.encryptString/decryptString)
                 -> BYOK API keys + MCP secrets

================================================================================
 9. PHASE 9 — SUBAGENTS & HEADLESS TURN  (subagent.ts + turnRunner.ts)
================================================================================

  src/lib/agent/subagent.ts
    `-- ask_user         ASK_USER_EVENT (mid-turn user prompt; spawn_subagent removed in WP-8)

  src/lib/agents/turnRunner.ts :: runAgentTurn(input)   (331-534)  [autonomous]
    1) buildMessages()            system context + instruction
    2) runToolRounds()            the tool loop (injected from App.tsx)
    3) extractPatches()           parse path= edit blocks
    4) confinePatches()           keep paths in-scope (scopedExpectedFiles)
    5) read-before-write verify   full read required for write
    6) partitionPatches()         auto (write now) vs review (hold)
    7) writePatches()             atomic verified apply
    8) return AgentTurnOutcome    reply, applied, pendingReview, activity

    helpers: readCoverageFromActivity (224), filesReadFromActivity (237),
             executedToolCallCount (283), sanitizeUserFacingReply (259),
             turnReviewLine (541)

================================================================================
10. PHASE 10 — STREAMING BACK & RENDER
================================================================================

  api/ai/_chat.ts  emit(event) --> sseSend(res,event)
    |
    v  SSE:  data: {"type":"delta","text":"..."}
             data: {"type":"reasoning","text":"..."}
             data: {"type":"tool_calls","calls":[...]}
             data: {"type":"done","tokens":...,"usageSource":"..."}
             data: {"type":"error", ...}
    |
    v
  src/lib/ai.ts streamChat  (event router 610-665)
    |-- delta     -> append to assistant bubble (live)
    |-- reasoning -> reasoning panel
    |-- tool_calls-> runToolRounds() -> runTool() -> IPC -> results -> model
    |-- done      -> finalize + usage
    `-- error     -> show + retry (REFINE_MODES)

  Render:
    src/components/ChatPanel.tsx
    src/components/chat/AssistantActivityView.tsx   (tool calls/results inline)
    src/components/chat/PendingChangesBar.tsx        (staged, Auto-Save OFF)

================================================================================
11. PHASE 11 — WRITE MODES (Auto-Save ON vs OFF)
================================================================================

  isAutoSaveEnabled(workspaceId)
    |
    +-- ON  : saveFiles() -> version-pinned atomic save; bridge reads back
    |          (write_file / edit_file / patch_lines handlers in tools.ts)
    |          apply_patch -> stageFiles() + commitTransaction()
    |
    `-- OFF : stagePendingChange() -> pending review; user clicks Accept
              (staged in PendingChangesBar above chat composer)

================================================================================
12. PHASE 12 — PERSISTENCE
================================================================================

  Chat history   src/lib/chatHistory.ts
    { HISTORY_KEY }  per-workspace transcript in localStorage (size-capped)

  Proof ledger   electron/proof-store.cjs
    userData/<sha256(workspaceId)>/ledger.jsonl
    appendLine() (max 32 MiB, 256 KiB/line), readLedger(), readKeys/writeKeys
    signing keys OS-encrypted via safeStorage; receipts replay after restart
    createFailureReceipt() REDACTS every text field (redactSecrets) before persist
    turn failures -> buildTurnFailureReceipt() (category from failureTaxonomy.ts)
    -> globalProofLedger.recordFailureReceipt() (durable signed chain)

  Secure store   IPC secure:get/set/delete
    BYOK keys + MCP secrets via safeStorage

================================================================================
13. ARCHITECTURE BOUNDARIES (cheat sheet)
================================================================================

  Frontend -> Backend   HTTP POST + SSE     src/lib/ai.ts, src/lib/sse.ts,
                                            api/ai/_chat.ts
  Backend  -> LLM       HTTP SSE            api/ai/_openai.ts, _gemini.ts,
                                            _compatible.ts
  Frontend -> Desktop   Electron IPC        electron/preload.cjs, main.cjs,
                                            electron/ipc/*.cjs
  Model    -> Tools     ```shadrox:tools   src/lib/agent/tools.ts, toolLoop.ts
  Tools    -> Model     [[SHADROX_UNTRUSTED_DATA_BEGIN/END]]  untrusted tool fence
  Persistence           localStorage + JSONL ledger + safeStorage

================================================================================
14. NOTES (extra / important things — last me, jaisa bola tha)
================================================================================

  1) Chat SSE events sirf 5 hain: delta, reasoning, tool_calls, done, error.
     Koi websocket nahi — sab SSE over HTTP.

  2) Model tool calls native function-calling se aate hain (tool_calls event)
     YA phir text ke andar ```shadrox:tools fenced JSON block se. Dono support.

  3) Tool outputs ko model ko wapas bhejte waqt UNTRUSTED fences me wrap kiya
     jaata hai ([[SHADROX_UNTRUSTED_DATA_BEGIN]] ... [[END]]) — prompt-injection
     se bachne ke liye. Ye data kabhi "instruction" ki tarah treat nahi hoti.

  4) Har command risk-tiered hai; approval dialog terminal:run-command pe aata
     hai. MCP tool calls pe bhi per-call approval + server consent.

  5) BYOK: API keys plain me nahi — Electron safeStorage (OS keychain) me
     encrypt hoke rehti hain; server secureStore se resolve karta hai.

  6) Custom endpoint pe DNS-rebinding / SSRF protection lagta hai
     (api/ai/_endpoint.ts) — local vs remote detect hota hai.

  7) Retry: upstream 429/5xx pe automatic retry, MAX_LOGICAL_CALL_ATTEMPTS = 6.

  8) Tool loop parallel: ek round me max 16 parallel tool calls chal sakti hain.

  9) Auto-Save OFF ho to changes stage hote hain (PendingChangesBar) — user
     Accept kare tabhi disk pe likhte hain. ON ho to atomic version-pinned save.

 10) Autonomous (headless) turns chat se alag hote hain: runAgentTurn()
     (turnRunner.ts) — patches ko scope me confine karke auto vs review me
     partition karta hai, phir atomic write.

 11) "finish" tool hi turn ko normally end karta hai (summary + verified +
     files_changed). Round cap ya stop signal pe bhi end ho sakta hai.

  12) File:line references is repo ke current state pe based hain; code badle
      to line numbers shift ho sakte hain (function names stable rahenge).

================================================================================
 15. VERIFIED CODE TRUTH — status tables (audit 2026-11-28)
================================================================================
  Legend:  EXISTS = present & wired   PARTIAL = core only, host-wiring pending
           VERIFIED = audited end-to-end this pass (typecheck+2594 tests+build green)

  PIPELINE PHASE                          STATUS     KEY FILES / SYMBOLS
  --------------------------------------  ---------  --------------------------------
  Entry & Routing (ChatPanel->controller) VERIFIED   useOrchestrationController.ts
    AbortSignal cleanup (abortRef null)   VERIFIED   every exit path (356/556/592/1007/2617)
    Transient fallback ladder             VERIFIED   modelRouter.ts buildFallbackLadder/nextFallback
    Failure receipt persistence           VERIFIED   repairProof.ts buildTurnFailureReceipt
  Context & Target Lock                   VERIFIED   useContextBuilder.ts + agents/targetLock.ts
    Staleness hash demotion (case-insens) VERIFIED   targetLock.ts normalizePath/toLowerCase
    Multi-candidate ambiguity             VERIFIED   resolveTargetLock (sort conf, then path)
    Expanded vibe nouns (dashboard/...)   VERIFIED   targetLock.ts VIBE_WORDS + tie-abstain (+tests)
    Secret exclusion (path:line only)     VERIFIED   TARGET LOCK line prints no content
    Token budget bound (1 short line)     VERIFIED   core.push before coreChars compute
  Tool Loop & Brutal Honesty Gate         VERIFIED   toolLoop.ts + tools.ts + verificationGates.ts
    finish clamp on FAIL/NOT_RUN          VERIFIED   controlOutcome verified=...satisfying.ok
    Gates 0-6 states                      VERIFIED   behavior/verificationGates.ts
    Baseline diagnostics diff             VERIFIED   newErrorsVsBaseline (touched-scoped)
    Duplicate-error termination           VERIFIED   stuck.ts failureTracker (3-strike) + ZERO_PROGRESS_LIMIT=8
  Persistence & Security                  VERIFIED   proofLedger + secrets.ts
    Proof ledger redaction (0 secrets)    VERIFIED   createFailureReceipt redactSecrets (FIXED)
    IPC boundary (contextBridge)          VERIFIED   electron/preload.cjs fixed API allow-list
  Failure Black Box taxonomy              VERIFIED   observability/failureTaxonomy.ts (F01-F12 -> 6 categories)
  BYOK capability registry                VERIFIED   modelCapabilities.ts (reused, no duplicate)
  Prefix-cache hit measurement            VERIFIED   taskUsage.ts cacheHitRate + ChatPanel metrics
  Local index freshness                   VERIFIED   semanticIndex.ts invalidateSemanticIndexPaths
  N4 Instant Tweak (one-shot)             VERIFIED   agents/instantTweak.ts + controller tweak path
  Tool pruning (lean profile)             VERIFIED   tools.ts describeTools(profile) + useContextBuilder
  Mobile overflow probe (responsive)      VERIFIED   agents/mobileOverflow.ts + preview-inspect.cjs 'mobile'
    Geometry read (no nav/mutate)         VERIFIED   buildMobileScript (scrollWidth vs innerWidth)
    TRUE 375x812 emulation + restore      VERIFIED   buildResize/Restore/Reflow + finally (preview-inspect.cjs)
    Gate 5 behavior wiring                VERIFIED   tools.ts verify -> gateChecks.behavior (allOk=false on fail)
     Pure verdict + formatter              VERIFIED   evaluateMobileOverflow/formatMobileOverflow (+tests)
     Mobile ok:false at source (overflow)  VERIFIED   preview-inspect.cjs 'mobile' + webTools (ok=result.ok)
     preview_control reload (no restart)   VERIFIED   tools.ts + previewRuntimeIpc.cjs + PreviewPane (+tests)
  Interactive/persistence verify rule     VERIFIED   promptDiscipline.ts (click-to-open / reload-before-finish)
  Secret-display refusal rule             VERIFIED   promptDiscipline.ts (no raw env/keys UI; Configured/Missing)

  AUDIT FIXES (real bugs, this pass):
    1. targetLock normalizePath now lowercases -> staleness no longer fails open on
       a case-different path key (was: currentHashes lowercased, lookup not).
    2. createFailureReceipt redacts errorMessage/stackTrace/consoleErrors/diffSummary
       via redactSecrets -> a key echoed in a failed command never reaches the ledger.
    3. TARGET LOCK is announced only when corroborated (pinned line / @symbol /
       2-layer agreement) -> a lone vague active-file hint no longer misdirects.
    4. Transient-error ladder widened (controller isTransientStreamError): 5xx/ETIMEDOUT/
       ENOTFOUND/EAI_AGAIN/ECONNREFUSED/cert -> a 500 from an overloaded upstream now
       advances the fallback instead of stopping it.
    5. Instant-tweak loop only advances its one fallback on a TRANSIENT error (was:
       any error) -> a bad key / missing model no longer burns the cheap->answer retry.
    6. Abort honored at the top of the answer while-loop -> a stop mid-stream no longer
       waits for the next round boundary.
    7. Verification gate: an all-SKIPPED_BY_POLICY report is NOT_RUN, not PASS
       (verificationGates.ts) -> "unproven" is never reported as "proven".
    8. secrets.ts redacts inline connection-string creds (postgres://user:pass@host)
       -> a DB URL echoed in a log no longer leaks the password (bare URLs untouched).
    9. Mobile probe now emulates a TRUE 375x812 viewport: the handler resizes the
       preview iframe element in the top doc (buildResizePreviewScript), waits a
       paint (buildReflowScript), measures, and ALWAYS restores the original inline
       style in finally -> a wide desktop pane can no longer pass a broken 375px
       layout; a pane that cannot be resized fails honestly (no false "ok").
   10. promptDiscipline rule: closed overlays need a click-to-open before the mobile
       probe, and persistence needs a preview_control reload + DOM assertion before
       finish -> static geometry no longer stands in for interactive/reload proof.

  ASCII — responsive gate + fallback ladder (this pass):
    verify tool (tools.ts ~L2026)
      |-- run manifest scripts + diagnostics  -> errors/failedTests
      |-- best-effort previewInspect{mobile}  -> [resize 375x812 -> reflow -> measure -> restore]
      |        inspector now returns ok:false at the SOURCE on scrollWidth>clientWidth
      |        (1px tolerance + non-empty offenders, mirrors mobileOverflow.ts) with
      |        {scrollWidth,clientWidth,offendingSelectors} attached -> allOk=false ;
      |        gateChecks.behavior={ran,ok,detail}. webTools.handlePreviewInspect evaluates
      |        mobile BEFORE the generic ok!==true bail so offenders are never swallowed.
      v
    evaluateVerificationGates -> verdict  (FAIL > NOT_RUN > PASS>all-skipped=NOT_RUN)
      |
    finish (toolLoop.ts controlOutcome L397)
      verified = docsOnly?false : mutated?(satisfying.ok) : (details.verified??true)

    preview_control reload (tools.ts + previewRuntimeIpc.cjs + preload + PreviewPane):
      action 'reload' -> desktop.reloadPreview(ws) -> ipc 'preview:reload' -> main sends
      'preview:reload' to renderer -> useLocalPreviewController re-dispatches the
      PREVIEW_AGENT_CONTROL_EVENT -> PreviewPane bumps manualReloadKey -> iframe remounts.
      The dev-server process is LEFT RUNNING (no stop/start), so localStorage/session
      on the preview origin survives -> clean persistence check after a change.

    streamOnce (controller ~L730)        instant-tweak (~L948)
      while(true){                        while(candidate){
        if aborted break;                   stream(cheap); if aborted break;
        stream(answerModel);                if !transient(err) break;  <-- FIX #5
        if !transient(err) break;           candidate=nextFallback(...);}
        candidate=nextFallback(...);}       (transient = isTransientStreamError, FIX #4)

 ================================================================================
 16. ORYTREE — unified RepoMap + Feature-Grouped Architecture Tree  (repoMap.ts)
 ================================================================================
   buildRepoMap (aider PageRank map) answers "which defs matter most".
   buildOryTree adds the refactor half: which PRODUCT DOMAIN a file is in, and
   its blast radius. Same aider graph + incremental cache (no duplicate graph):

     buildOryTree(root, {files|listFiles+readFile})
       |-- collectMapInputs()            (shared with buildRepoMap)
       |-- extractFileTagsCached()       per-file content-hash cache (FNV-1a)
       |     unchanged file -> cached tags (===) ; changed -> fresh key
       |     => 1,500-file rebuild re-folds refs, never re-tokenizes (O(n^2) fix)
       |-- buildTagGraph() + rankTags()  (PageRank reused, not reimplemented)
       |-- classifyOryDomain(path, symbols, importDomains)
       |     LANDING | AUTH | DASHBOARD | BILLING | SETTINGS | API | SHARED
       |     path/symbol keywords; SHARED inherits a one-hop import domain
       v
     OryTree { domains[], graph(cached), nodeRank, refCounts }
       |
       v  renderOryTree(tree, tokenBudget)   chars/4 budget, tail domains dropped
     [API / BACKEND] (2 files · refs 3)
       src/api/
         client.ts [refs: 2] {apiClient}      <-- blast-radius badge + top exports
         index.ts  [refs: 1] {createClient}

   get_dependents tool (codeIntel.ts, READ effect, code_intel bundle):
     handleGetDependents -> enumerateWorkspaceFiles (semanticIndex, reused)
       -> loadFiles (bounded) -> buildOryTree('' ,{files})
       -> dependentsFromGraph(graph, targets)  (edges src references dst)
     => exact downstream importers + weight + symbols BEFORE a shared refactor.

   LIVE WIRING (useContextBuilder.ts): the per-turn context map now calls
     buildOryTree(folder.path, {files, signaturesByFile, openTabs, ...})
       -> renderOryTree(tree, repoMapBudgetFor(contextWindow))
     as the PRIMARY map (header: "ORE TREE — feature-grouped architecture
     tree ... ref-count badge ... top exported symbols"). The aider
     buildRepoMap stays only as a defensive fallback when the tree renders
     empty. setSentRepoMap / repoMapForManifest carry the rendered tree.
     classifyOryDomain normalizes `\` -> `/` so Windows paths classify right.

   semantic_search speed (semanticIndex.ts):
     bm25Stats(index) cached per index.updatedAt (WeakMap) -> precomputed
     tokenized entries + document-frequency table + avgLength; a query no
     longer re-walks every chunk. MAX_BM25_ENTRIES byte cap; invalidation bumps
     updatedAt so the table rebuilds only on real change.

   STATUS (OryTree pass, typecheck + 2644 tests + vite build green):
     Incremental FileTags hash cache         VERIFIED   repoMap.ts extractFileTagsCached (LRU)
     OryTree domain grouping + badges        VERIFIED   repoMap.ts buildOryTree/renderOryTree
     Live OryTree wiring (not legacy map)    VERIFIED   useContextBuilder.ts buildOryTree+renderOryTree
     classifyOryDomain backslash/edge cases   VERIFIED   repoMap.ts (+tests)
     Blast-radius refs + dependents          VERIFIED   dependentsFromGraph (+tests)
     BM25 precomputed DF table + byte cap    VERIFIED   semanticIndex.ts bm25Stats
     get_dependents tool (read-only)         VERIFIED   codeIntel.ts + tools.ts dispatch

================================================================================
 17. DEEP CORE ENGINE AUDIT & ACTIVE TOOL HARDENING (37 active tools after WP-8)
================================================================================
  EXPANDED CORE ENGINE TOOLS (all 37 active tools in TOOL_DEFINITIONS):
    read_files       Batch-read <=12 paths/line slices via desktop.loadFiles (fallback
                     to staged PendingChanges, masks .env*, marks conflict markers,
                     250-line batch default cap, noteRead + workingMemory sync).
    patch_lines      Explicit 1-based inclusive [start_line, end_line] patch with CRLF
                     preservation, optional expected_anchor + 25k-line closestRegion
                     hint, pre-apply verifyChangeSet, Auto-Save OFF staging, and
                     post-edit compiler diagnostics.

  DEEP ENGINE & ELECTRON HARDENING VERIFIED THIS PASS:
    TargetLock -> Downstream Contracts      VERIFIED   useContextBuilder.ts passes resolvedLockPath
                                                       into selectDependentFiles; targetLock.ts
                                                       handles plurals & App Router parent folders
    OryTree Pre-Slice & Polyglot Symbols    VERIFIED   agent/repoMap.ts ranks before MAX_TOTAL_NODES
                                                       cap; extracts Go/Rust/Py/SQL/C++ exports;
                                                       repoMap.ts adds SQL/C++ patterns + LRU cache
    Cold-Cache Semantic Index Invalidation  VERIFIED   semanticIndex.ts falls back to loadPersisted()
                                                       + case-insensitive Windows key matching
    CodeIntel Staged Buffers & Regex Esc    VERIFIED   codeIntel.ts escapeRegExp(), staged readEffective(),
                                                       handleGetDependents maps MapTreeEntry properly
    Prose File-Work Nudge & Scout Retry     VERIFIED   toolLoop.ts nudges prose-only file work in
                                                       agent/team mode; subagent strips fences on 0-step
    Polyglot Verify + Monorepo Probing      VERIFIED   verifyProject.ts adds Java/Maven/Gradle/.NET +
                                                       mypy/ruff/eslint/gcc/javac parsers; tools.ts
                                                       probes monorepo subdirs on root-less repos
    Electron Large-Repo & Unborn-HEAD       VERIFIED   ts-service.cjs BFS queue walk + priority sort;
                                                       gitIpc.cjs fallback to --cached diff on init repo

================================================================================
 18. CONCEPT SYNONYMS, PRE-FLIGHT SEMANTIC FALLBACK & 50K ENTERPRISE GUARD
================================================================================
  CONCEPT-TO-CODE SYNONYM GRAPH (100% local, zero cloud, zero duplicate tables):
    src/lib/agent/conceptSynonyms.ts  (CONCEPT_SYNONYM_CLUSTERS + expandConceptTokens)
      |-- auth    <-> login, session, token, jwt, cookie, credential, guard, gatekeeper, oauth, rbac
      |-- billing <-> payment, stripe, razorpay, ledger, quota, subscription, webhook, checkout, invoice
      |-- db      <-> database, prisma, drizzle, schema, migration, query, repository, model, postgres
      |-- api/ui  <-> shared token clusters for semantic BM25 & domain classification
      |
      +--> semanticIndex.ts :: bm25Rank()     exact tokens 1.0x weight, concept synonyms 0.6x weight
      +--> agent/repoMap.ts :: classifyOryDomain()  matches hidden filenames (session_gatekeeper -> AUTH)

  PRE-FLIGHT SEMANTIC FALLBACK (<5ms, zero disk walk, zero API key):
    useContextBuilder.ts
      |-- resolveTargetLock() (VIBE_WORDS + DOM + symbol + style)
      |-- if corroborated -> emits "TARGET LOCK"
      `-- if abstained -> resolvePreFlightSemanticFallback() (semanticIndex.ts)
            queries cached BM25 index -> emits "SEMANTIC PRE-FLIGHT HINTS" (top 2 file:symbol)
            + feeds candidatePaths into selectDependentFiles() for downstream contracts

  50,000-FILE ENTERPRISE SCALE GUARD & MULTI-MB PERSISTENCE:
    agent/repoMap.ts :: LARGE_REPO_THRESHOLD = 3_000
      |-- >3,000 files -> partitionEnterprisePaths():
      |     deep-indexes ONLY active file/tabs/package + priority roots (src/server/app/api) + 1-hop imports
      |     <= MAX_MAP_FILES (1,500) + renders lightweight path-only directoryIndex summary
    agent/indexPersistence.ts + workspaceIpc.cjs (workspace:read-cache / write-cache)
      |-- payloads <= 1.5 MB -> localStorage + Electron disk / IndexedDB
      `-- payloads > 1.5 MB  -> skips localStorage quota; persists FNV-1a enveloped snapshots (<=16 MiB)
            for both semantic-index (semanticIndex.ts) and ory-tags (agent/repoMap.ts),
            hydrated early by useRepoMapFiles (useRepoMap.ts) with per-file FNV-1a validation.

================================================================================
 19. TEAM REMOVED, SUBAGENTS UNWIRED, BILLING/PLANS UI (2026-11-28)
================================================================================
  Historical snapshot: this section describes the desktop UI state on 2026-11-28.
  Hosted website auth and Razorpay billing are covered by the current Section 21.

  BIG-CHANGE PASS (typecheck + vite build + 2531 tests green, 1 skipped):

  (A) SPECIALIST TEAM (4 agents + coordinator) — FULLY DELETED
      Deleted modules + tests: agents/team-run, teamStore, plan, ports, events,
        roles (4-specialist roster), targetCheck; hooks/useTeamRun.ts.
      Trimmed shared files: runView.ts (teamRows/teamRunView/runViewFor/statusOfTeam
        removed, autonomy-only), global types.ts orchestration.kind -> 'autonomy',
        orchestrate.ts OrchestrationKind -> 'chat'|'autonomy' (team routing gone).
      Controller (useOrchestrationController.ts): `team` object + all team branches
        removed; App.tsx / ChatPanel / AssistantActivityView team UI removed.
      Inert leftovers kept to protect the base: agents/types.ts team type defs +
        a dead team-snapshot restore branch in autonomy/background.ts (never reached).

  (B) SUBAGENTS (2 parallel scouts) — REMOVED (WP-8 cleanup; ask_user preserved)
      subagent.ts + subagent.test.ts KEPT exclusively for ask_user IPC/prompt UI.
      spawn_subagent / runSubagent / parseSubagentSteps removed cleanly in WP-8;
      tools.ts TOOL_DEFINITIONS stands at 37 active tools.

  (C) BILLING / PLANS (UI only — no DB, no Razorpay, website-controlled)
      New Settings tab 'BILLING' (SettingsDrawer.tsx): Free·BYOK (current) +
        Starter ₹649 /month "Coming soon" (disabled). Agents & teams NOT in Starter.
      "Upgrade plan" button added left of the Auto-apply (auto-save) control in the
        Changes card (ChatPanel.tsx) -> opens the BILLING tab.

================================================================================
 20. MODE TOGGLE + CROSS-TURN READ CACHE + TIERED VERIFICATION (2026-11-28)
================================================================================
  THREE SURGICAL IMPROVEMENTS (typecheck + vite build + targeted tests green):

  (1) EXPLICIT MODE TOGGLE  (Ask | Plan | Build)  -- kills keyword-guess mode drift
      ChatPanel.tsx composer toolbar: segmented control, order Code(top) / Plan(mid) / Ask(bot)
        Code  -> permissionMode 'agent'  (read/write/execute, DEFAULT)
        Plan  -> 'plan'  (architecture with the user, NO code)
        Ask   -> 'ask'   (Q&A about the code, NO code)
      App.tsx: permissionMode is now useState('agent') (was hardcoded), passed to ChatPanel.
      Read-only notice: in Ask/Plan, a mutating draft (promptLooksMutating) shows a
        one-click "Switch to Code" action BEFORE any multi-step loop runs.
      runPolicy.ts :: promptLooksMutating() (reuses EXECUTION_IMPERATIVE_RE + FILE_PATH_OR_EXT_RE).
      Writes already gated in useOrchestrationController.ts (callerPermission !== ask/plan).

  (2) CROSS-TURN FNV-1a READ CACHE  (turnState.ts sessionVerifiedReads)
      sessionVerifiedReads: Map<workspaceId+path, fnv1aHash>  -- lives for the whole session.
      noteRead(turn, path, hash) now also records the session hash; read_file / read_many
        pass fnv1aHash(content). The write gate (tools.ts) treats a file whose on-disk hash
        matches a prior-turn read as satisfying read-before-write -- no forced re-read on
        follow-up turns or after a transient 429 retry. Helpers: noteSessionRead /
        sessionReadHash / isSessionReadFresh / clearSessionReads (resetTurns clears all).
      Partial-turn checkpoint: completed tool outputs already persist in resume.messages on
        provider_error (toolLoop.ts RESUMABLE_STOPS); transient 429/timeout retry lives in
        ai.ts planRetry, so retries resume instead of repeating finished work.

  (3) TIERED BRUTAL-HONESTY VERIFICATION  (full Gates 0-6 ONLY when mutated === true)
      needsVerification(turn) is false for read-only AND docs-only turns (turnState.ts),
        so the finish gate never demands a full typecheck/build for them.
      Finish clamp (toolLoop.ts ~402): docsOnly -> verified:false; mutated -> satisfying.ok;
        non-mutating -> details.verified. Full verify tool (Gates 0-6, tools.ts) runs only
        when a mutating, non-docs turn is unverified; read-only/docs rely on cached hashes
        + LSP problems. (Tiering pre-existed; confirmed intact, not duplicated.)

================================================================================
21. HOSTED WEBSITE AUTH, PERSONAL DASHBOARD & ADMIN ROUTES (2026-12-01)
================================================================================

  (A) ROUTE MAP

       /                 public landing page
       /auth             website sign-in / sign-up (Google PKCE or email)
       /dashboard        user's account, plan, usage and desktop-key dashboard
       /admin            full admin console; direct entry, role protected
       /adminpanel       legacy alias for /admin
       /adminreview      read-only supervisor console

       src/web/WebPlatformApp.tsx
         LANDING_ROUTES + isAuthRoute + isDashboardRoute
         /admin and /adminpanel -> AdminConsoleView(routeReadOnly=false)
         /adminreview          -> AdminConsoleView(routeReadOnly=true)
       src/web/components/WebNavbar.tsx
         User-facing navbar links to /dashboard; no Admin/Review shortcut.

  (B) WEBSITE SIGN-IN -> SESSION -> USER DASHBOARD

       Navbar "Sign in"
         |
         v
       /auth -> AuthView (src/web/pages/AuthView.tsx)
         |
         +-- Google (PKCE)
         |     random verifier -> SHA-256 challenge
         |     redirect_to = window.location.origin
         |     Supabase returns ?code=... at / or /auth
         |     getAuthCallbackPath() maps the root callback to /auth
         |     exchangeCode() -> POST /api/auth/supabase
         |       supabaseSessionHandler() verifies Supabase token
         |       -> upsertOAuthUser() -> createSession()
         |       -> HttpOnly shadrox_sid cookie
         |
         +-- Email/password
               POST /api/auth/signup or /api/auth/signin
               -> create account/session -> HttpOnly shadrox_sid cookie
         |
         v
       finish()
         -> onAuthSuccess()
         -> useEntitlement.refresh() -> GET /api/auth/me
         -> onNavigate('/dashboard')

       Landing-page Google CTA is a separate Firebase popup flow:
       signInWithPopup() -> POST /api/auth/firebase -> refresh -> /dashboard.

       Stale-response guard:
         useEntitlement.ts assigns each refresh a request sequence ID; an older
         /api/auth/me response cannot overwrite a newer authenticated response.
         An unauthenticated account remains loading while a new refresh is pending,
         preventing the dashboard guard from redirecting during sign-in.

  (C) PERSONAL DASHBOARD

       /dashboard -> DashboardBillingView (src/web/pages/DashboardBillingView.tsx)
         GET /api/auth/me provides user + entitlement + desktop API keys.
         Account summary cards show:
           current plan/status | input balance | output balance | active desktop keys
         Account email verification state is shown near the greeting.
         Plan & usage section -> UsageTokenVisualizer:
           Starter remaining/used input and output, base + GIFT allowance,
           cache/reasoning totals, BYOK status, and included-model usage.
         Desktop IDE Session Keys section:
           create/list/revoke keys; show key prefix, creation date, last use.

       Free · BYOK:
         no hosted token grant; user supplies their own provider key.
       Starter:
         ₹649 one-time; 10M input + 3M output tokens (6M + 4M GIFT input,
         2M + 1M GIFT output); no agents or team seats.
         Successful payment verification refreshes the account entitlement,
         so the dashboard changes to Starter and displays the token pool.

       Payment endpoints:
         POST /api/billing/razorpay/order  -> create order
         POST /api/billing/razorpay/verify -> verify signature + activate Starter
       Production checkout was intentionally left paused on 2026-12-01
       (order endpoint returns CHECKOUT_PAUSED); no live purchase was made.

================================================================================
22. WP-6..WP-9 PRODUCTION HARDENING & CODE-SPLITTING (2026-12-01)
================================================================================

  WP-6 (P1-1 / P1-2 Admin & Review Enforcement):
    /adminreview and ?review_token=... enforce read-only server-side via
    requireAdmin(req, res, requireWrite) and token prefix validation.

  WP-7 (P2-1 / P2-2 Light Mode & Responsive Overflow):
    src/index.css restores clean high-contrast light-mode theme tokens;
    HomeSections / AuthView / DownloadView avoid desktop-width overflow on 375px.

  WP-8 (P2-3 Dead Code Removal):
    Removed unreachable WebIdeDemo (/ide -> /download redirect in WebPlatformApp),
    removed dead spawn_subagent scout runner (keeping ask_user in subagent.ts),
    removed dead detectStuck/failureTracker symbols, and removed dead debug IPC
    shadroxDesktop.debug / breakpoints.ts leftovers.

  WP-9 (P3-1 / P3-2 Vite Code-Splitting & Docs Reconciliation):
    src/App.tsx lazy-loads IdeWorkspace (src/IdeWorkspace.tsx) and WebPlatformApp;
    EditorWorkspacePane + IdeWorkspace lazy-load CodeEditor, TerminalPanel,
    PreviewPane, SettingsDrawer, QuickOpen, ScmPanel, FeedbackPanel, Stage2Hub.
    WebPlatformApp lazy-loads AdminConsoleView, DashboardBillingView, AuthView,
    DownloadView; HomeSections dynamically imports Firebase Auth on click.
    vite.config.ts splits react-vendor, firebase-vendor, xterm-vendor,
    icons-vendor, esbuild-vendor, codemirror-core, codemirror-langs, agent-engine.
    esbuild-wasm (.wasm + wrapper) loads only on demand during local preview bundle.

  ── End of file ──