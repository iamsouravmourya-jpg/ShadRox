# ShadRox — SERVER-SIDE DEEP AUDIT (ASCII)

> NAMASKAR. Ye file **sirf server side** ka deep audit hai — jaisa bola tha, desktop
> "software / ShadRox IDE" ko side me rakha gaya hai (uska apna flow `ascii.md` me hai).
> Yahan likha hai: `server.ts` (Express), `api/**` (saare handlers), `src/web/**`
> (landing + auth + dashboard + admin console jo server serve karta hai), `src/db/**`
> (Postgres schema), billing, usage metering, aur deployment (Vercel / Docker).
>
> Har section me real file paths, exported function names, aur routes diye gaye hain.
> Audit date: 2026-12-01. Line numbers current tree pe based hain — code badle to shift ho sakte hain.

Legend:
```
  -->   request / data flow
  <--   response flow
  [ ]   route / handler / event
  { }   state / table / store
  ( )   decision / gate
  |     boundary (process / network / runtime)
  !!    finding / risk (see section 13)
```

================================================================================
 0. BIG PICTURE — server par kya kya chalta hai (10,000 ft view)
================================================================================

  ┌─────────────────────────── CLIENT SURFACES ────────────────────────────────┐
  │  Browser (web platform SPA, src/web/)      Desktop app (Electron renderer) │
  │  Next.js marketing site (landing/)         External callers (kiosks, etc.) │
  └───────────────┬───────────────────────────────────┬────────────────────────┘
                  │  HTTPS / fetch (cookies + Bearer)   │
                  v                                     v
  ┌────────────────────────── TWO SERVER RUNTIMES ─────────────────────────────┐
  │                                                                            │
  │  (A) EXPRESS  server.ts  startServer()      <-- dev + desktop + Docker     │
  │      - security headers, CORS, isTrustedApiRequest() gate                  │
  │      - express.json(20mb) + rawBody capture (webhook signing)              │
  │      - mounts EVERY api/** handler on /api/* (see route map §2)            │
  │      - dev: Vite middleware ;  prod: express.static(dist) + SPA fallback   │
  │      - sets SHADROX_LOCAL_BACKEND=1  (BYOK custom-endpoint SSRF bypass)    │
  │                                                                            │
  │  (B) VERCEL SERVERLESS  api/[...path].ts  default handler                  │
  │      - dispatch() = manual segment router, same handlers, no middleware    │
  │      - each invocation stateless (no shared rate-limit memory)             │
  │                                                                            │
  └───────────────┬───────────────────────────────────┬────────────────────────┘
                  │  handler(req,res)                  │
                  v                                     v
  ┌───────────────────── api/** HANDLERS (shared) ─────────────────────────────┐
  │  auth/    signup signin signout me verify reset firebase oauth desktop-keys│
  │  admin/   28 handlers (overview, users, ledger, payments, models, plans,   │
  │           audit, settings, 2fa, review-token, impersonate, ...)            │
  │  billing/ entitlement, razorpay order/verify/webhook, stripe checkout      │
  │  usage/   POST /usage  +  POST /api/models/route  (90/10)                  │
  │  ai/      chat (SSE), fim, commit-message, budget, endpoint(SSRF), access  │
  │  byok/    validate (provider key -> live model list)                       │
  │  github/  validate, create-repo, push                                      │
  │  prompt/  refine (multilingual -> coding prompt)                           │
  │  _http _validate _security _mailer _releases  (shared helpers)             │
  └───────────────┬────────────────────────────────────────────────────────────┘
                  │  Drizzle ORM  (src/db/repository.ts, adminRepository.ts)
                  v
  ┌──────────── Cloud SQL PostgreSQL (SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB) ──┐
  │  users accounts sessions verification_tokens plans entitlements             │
  │  payment_orders token_usages token_ledger audit_logs model_configs          │
  │  feature_flags api_keys                                                     │
  │  (SQL na ho to -> in-memory fallback store, dev/tests ke liye)              │
  └────────────────────────────────────────────────────────────────────────────┘
                  ^
                  │  transactional email
  ┌───────────────┴─────────────── EXTERNAL SERVICES ──────────────────────────┐
  │  Resend (email OTP / verify / reset)  · Razorpay (INR ₹649)  · Stripe(opt)  │
  │  Google & GitHub OAuth  · Firebase Admin (ID token verify)  · GitHub API    │
  └────────────────────────────────────────────────────────────────────────────┘

  NOTE — Repo Map: is repo ka internal repo map feature **OryTree** ke naam se hai
  (`buildOryTree`/`renderOryTree`, `src/lib/agent/repoMap.ts`). Web landing page
  (src/web/pages/LandingView.tsx) isko "OryTree Repo Map & Verification Gates" bento
  ke roop me dikhata hai. (Poora client-side detail: `ascii.md` §16.)

================================================================================
 1. ENTRYPOINTS, RUNTIMES & DEPLOYMENT
================================================================================

  [A] Express  —  server.ts :: startServer({mode, host, port, staticDirectory})
  ---------------------------------------------------------------------------
    app.disable('x-powered-by')
    |
    +-- global middleware (L149-176):
    |     X-Content-Type-Options: nosniff
    |     Referrer-Policy: strict-origin-when-cross-origin
    |     Permissions-Policy: camera=(), microphone=(), geolocation=()
    |     (CORS only if CORS_ALLOWED_ORIGIN set -> ACAO + credentials + Vary)
    |     for /api/* & /usage : Cache-Control: no-store
    |     (gate) if !isPublicOrExternalRoute(path) && !isTrustedApiRequest(...)
    |            -> 403 "Cross-origin or untrusted API request rejected."
    |
    +-- express.json({ limit:'20mb', verify -> req.rawBody })   (webhook signing ke liye)
    |
    +-- mount() / mountParam() helpers  -> saare routes (§2)
    |
    +-- mode==='development' ? Vite middleware (SSR-free SPA)
    |                         : express.static(dist) + app.get('*') -> index.html
    |
    +-- process.env.SHADROX_LOCAL_BACKEND = '1'   (L325)
    |     ^ isse api/ai/_endpoint.ts :: runsOnTheUsersMachine() true hota hai
    |       -> custom OpenAI-compatible endpoint ka SSRF check skip (local Ollama/LM Studio ka point)
    |
    +-- listen(port, host)  default host=127.0.0.1  port=3000
    `-- returns { origin, close() }

    SECURITY GATES (server.ts)
      isTrustedApiRequest(headers, {enforceLoopbackHost})   L90-121
        - enforceLoopbackHost (prod + loopback bind): Host header { 127.0.0.1|localhost|::1 }
        - origin === 'shadrox-app://localhost' -> trusted (desktop renderer)
        - sec-fetch-site === 'cross-site'      -> REJECT
        - Origin present -> protocol http/https AND origin.host === Host  (warna reject)
      isPublicOrExternalRoute(path)   L123-130
        - public/no-auth:  /api/health | /api/releases | /api/auth/oauth/* | /api/billing/razorpay/webhook

  [B] Vercel serverless  —  api/[...path].ts :: dispatch(req,res)
  ---------------------------------------------------------------------------
    seg = pathname.split('/').filter(Boolean)
    route(method, ...parts)  -> exact method + segment-count + segment match
    Same handlers, par:
      - koi global security header / CORS / isTrustedApiRequest NAHI
      - rawBody set NAHI hota  (webhook verify Vercel par risk — !!F1)
      - rate-limit memory per-invocation (shared nahi — !!F6)
    error -> top-level try/catch -> 500 JSON

  [C] Deployment
  ---------------------------------------------------------------------------
    Dockerfile:  node:22-slim  ->  npm ci  ->  npm run build  ->  npx tsx server.ts
                 ENV HOST=0.0.0.0 PORT=3000 ; EXPOSE 3000
                 copies: dist, public, server.ts, api, src/db, src/lib, src/middleware, drizzle
    docker-compose.yml: single service (Postgres/Cloud SQL external)
    .env.example:  SESSION_SECRET, SQL_* , OAuth (GOOGLE_/GITHUB_), Razorpay_*, RESEND_API_KEY,
                   ADMIN_EMAIL=iamsouravmaurya@gmail.com, ADMIN_PASSCODE, RELEASES_BASE_URL

  [D] Next.js marketing site  —  landing/  (alag Vercel project, static-export)
    package.json: next 16.4.3, react 19, pnpm ; dev port 3001
    lib/site.ts :: SITE_URL -> shadrox.cyou (default) / shadrox.tech (env override)
    app/layout.tsx: metadata + JSON-LD (Organization/WebSite/SoftwareApplication/ItemList)
    routes: / , /download , /features , /how-it-works , /privacy , /beta-terms , /releases
    Iska backend se koi DB/auth link nahi — sirf marketing + downloads.

================================================================================
 2. ROUTE MAP — saare HTTP endpoints (server = single source of truth)
================================================================================

  PUBLIC / NO-AUTH
    GET    /health                       healthPayload()
    GET    /api/health                   healthPayload()
    GET    /api/releases                 publicReleasesHandler        (Win/Mac/Linux catalog)
    GET    /api/auth/oauth/google        oauthStartHandler('google')
    GET    /api/auth/oauth/google/callback
    GET    /api/auth/oauth/github        oauthStartHandler('github')
    GET    /api/auth/oauth/github/callback
    POST   /api/billing/razorpay/webhook razorpayWebhookHandler      (signature-verified)
    POST   /api/models/route             modelRouteHandler            (90/10 picker)  !!F8(no-auth)

  AUTH   (/api/auth/*)
    POST   /api/auth/signup              signupHandler
    POST   /api/auth/signin              signinHandler
    POST   /api/auth/signout             signoutHandler
    GET    /api/auth/me                  meHandler
    POST   /api/auth/verify-email        verifyEmailHandler
    POST   /api/auth/resend-verification resendVerificationHandler
    POST   /api/auth/forgot-password     forgotPasswordHandler
    POST   /api/auth/reset-password      resetPasswordHandler
    POST   /api/auth/firebase            firebaseSessionHandler
    GET    /api/auth/desktop/keys        listDesktopKeysHandler
    POST   /api/auth/desktop/keys        createDesktopKeyHandler
    DELETE /api/auth/desktop/keys/:id    revokeDesktopKeyHandler

  BILLING / ENTITLEMENT
    GET    /api/entitlement              entitlementHandler
    POST   /api/billing/razorpay/order   createRazorpayOrderHandler
    POST   /api/billing/razorpay/verify  verifyRazorpayPaymentHandler
    POST   /api/billing/stripe/checkout  stripeCheckoutHandler       (ENABLE_STRIPE=1)
    !! F2: Stripe ka koi webhook/confirm handler nahi

  USAGE / ROUTING
    POST   /usage  (alias)               usageHandler
    POST   /api/usage                    usageHandler
    POST   /api/models/route             modelRouteHandler

  ADMIN  (/api/admin/*)  — full list §5
    bootstrap-status · claim · session · review-token · 2fa/totp/{setup,confirm} · 2fa/challenge
    overview · users · users/:id · users/:id/{grant,reset-usage,block,role,impersonate} · users/:id(DELETE)
    ledger · ledger/export.csv · payments · payments/:orderId/refund
    models · models/:id · plans · plans/:id · audit · audit/export.csv · settings(GET/PATCH)

  DESKTOP IDE BACKEND (BYOK proxy)  — detail §9
    POST   /api/byok/validate            byok/_validate.ts
    POST   /api/ai/chat                  ai/_chat.ts (SSE stream)
    POST   /api/ai/fim                   ai/_fim.ts
    POST   /api/ai/commit-message        ai/_commit-message.ts
    POST   /api/prompt/refine            prompt/_refine.ts
    POST   /api/github/validate          github/_validate.ts
    POST   /api/github/create-repo       github/_create-repo.ts
    POST   /api/github/push              github/_push.ts

================================================================================
 3. AUTH SYSTEM  (api/auth/_handlers.ts)
================================================================================

  SESSION MODEL
    cookie name  : shadrox_sid
    raw token    : 32 random bytes base64url   -> client cookie me
    DB store     : SHA-256(token)  { sessions.tokenHash }  (raw kabhi store nahi)
    kinds        : 'web' | 'desktop'
    TTL          : 14 din
    cookie attrs : HttpOnly; Path=/; SameSite=Lax (http) | SameSite=None;Secure (https)
    resolution   : resolveAuthenticatedUser() -> cookie | Bearer session | Bearer desktop key | Firebase ID token

  PASSWORD
    hashing : scrypt  N=16384 r=8 p=1 keylen=64, 16-byte salt  -> "scrypt:<salt>:<key>"
    verify  : crypto.timingSafeEqual
    signup  : min 8 / max 128 chars  (koi complexity/entropy check nahi — !!F12)

  FLOWS (ASCII)
    signupHandler (L82)
      [POST /api/auth/signup] -> verifyMutationOrigin (CSRF)
        -> rateLimit signup:${ip} 10/15min
        -> zod SignupSchema
        -> getFeatureFlagsSettings() (signupsEnabled? maintenance?)
        -> duplicate email? -> 409
        -> users INSERT (scrypt hash) + accounts(provider='email')
        -> verification_tokens INSERT type='email_verify' (24h) -> email link (Resend)
        -> sessions INSERT + Set-Cookie shadrox_sid
        -> grant Free·BYOK entitlement -> respond {user, entitlement}

    signinHandler (L161)
      [POST /api/auth/signin] -> CSRF -> rateLimit signin:${ip} 15/10min -> zod
        -> find user -> status==='active'? -> verifyPassword (timingSafeEqual)
        -> sessions INSERT (kind web|desktop)
        -> if desktop -> body me sessionToken bhi (native app)
        -> admin/review login -> writeAuditLog
        (generic error text -> user-enumeration safe)

    oauthStart (L473) / oauthCallback (L524)
      GET /api/auth/oauth/{google|github}
        -> generateToken(24) state -> cookie shadrox_oauth_state (HttpOnly, 10min)
        -> 302 provider authorize URL
      GET .../callback
        -> state (query) === cookie?  (CSRF for callback)
        -> code -> access_token -> profile
           (GitHub: /user + /user/emails primary-verified ; Google: /oauth2/v2/userinfo)
        -> upsert user + accounts(provider) -> session -> 302 /dashboard

    forgot (L328)/reset (L380)
      forgot: CSRF + rateLimit forgot:${ip} 8/15min ; ALWAYS ok:true (no enumeration)
              -> password_reset token (30 min) -> email
      reset : CSRF + rateLimit reset:${ip} 10/15min
              -> consume token -> set new scrypt hash -> DELETE all sessions -> clear cookie

    desktop keys (api_keys table)
      create (L646): auth + CSRF -> "shx_live_"+base64url(24B) -> store SHA-256 + keyPrefix
                     -> raw key sirf ek baar response me
      list   (L639): auth (read)
      revoke (L665): auth + CSRF -> revokeUserApiKey(userId,keyId) (ownership check)

    firebase (L415)
      POST /api/auth/firebase -> CSRF -> Firebase Admin verifyIdToken
        -> upsert Google user (role hints: custom claims admin/review) -> session

    verifyEmail (L270): token(body) -> hash lookup -> type email_verify, unused, !expired
                        -> set usedAt + users.emailVerifiedAt   (!!F9: CSRF check nahi)

================================================================================
 4. AUTHORIZATION & SECURITY MODEL  (api/_security.ts, src/middleware/auth.ts)
================================================================================

  requireAdmin(requireWrite?: boolean) -> (req,res)=>Promise<AdminAuthContext|null>   [auth.ts L122]
    |
    (1) write-method ya requireWrite? -> verifyMutationOrigin() (CSRF) ; fail -> 403
    (2) review token? (Bearer | x-review-token header | ?review_token=)
    |     -> verifyReadOnlyReviewToken() HMAC ; fail -> 401
    |     -> write-method? -> 403 read-only
    |     -> context { mode:'review_token', canWrite:false, actorRole:'review' }
    (3) else resolveAuthenticatedUser() ; none -> 401
    (4) user.status !== 'active' -> 403
    (5) role not in {admin,review} -> 403
    (6) role==='review' && write-method -> 403
    `-> context { mode:'admin'|'review_user', canWrite: role==='admin' }

  REVIEW TOKENS  shx_rev_*   (src/lib/adminSecurity.ts)
    format   : shx_rev_<b64url(payload)>.<b64url(HMAC-SHA256)>
    payload  : { typ:'admin_review', scope:'read', sub, email, exp, jti }
    signing  : HMAC-SHA256 over "rev1.<payload>"  key = SESSION_SECRET|ADMIN_TOKEN_SECRET|ephemeral
    TTL      : 60s .. 86400s  (default 7200s)
    verify   : timingSafeEqual + typ/scope/exp check
    !! F5: secret na ho to per-process ephemeral key -> restart/multi-instance me token invalid

  2FA  (sensitive admin mutations)
    TOTP    : generateTotpSecret(20B base32) ; generateTotpCode(SHA1,30s,6-digit)
              verifyTotpCode -> +/-1 step window ; otpauth URI issuer "ShadRox Admin"
    EMAIL   : adminSendTwoFactorChallengeHandler -> 6-digit OTP email
              signTwoFactorChallenge { uid, sha256(userId:code), exp 300s }
              verifyTwoFactorChallenge -> HMAC + timingSafeEqual
    !! F3: 2FA SIRF in par: grant, change-role, soft-delete, impersonate, refund.
           NAHI hai: reset-usage, block/unblock, model-update, plan-upsert, settings-update, review-token-issue

  IMPERSONATION  (adminRepository.createImpersonationSession)
    -> normal session, userAgent = "admin-impersonation:<actorEmail>", cookie TTL 1h
    -> audit_logs "user.impersonated"
    !! F4: koi separate flag/column nahi (sirf userAgent se distinguish)

  CSRF  verifyMutationOrigin  (_security.ts L141)
    - Bearer-only (no cookie) -> skip
    - sec-fetch-site: cross-site -> reject
    - Origin present -> Origin.host === Host  (ya shadrox-app://localhost)
    - !! F10: sirf headers par bharosa (koi double-submit token nahi)

  RATE LIMIT  (_security.ts, in-memory Map<string,RateBucket>, max 10k)
    signup 10/15min·ip · signin 15/10min·ip · verify-resend 3/15min·user
    forgot 8/15min·ip · reset 10/15min·ip · admin-claim 8/15min·ip · admin-2fa 10/10min·admin
    !! F6: process-local -> Vercel multi-instance par bypass-able

  ERROR/LOG HYGIENE  (api/_http.ts)
    sanitizeErrorMessage() -> REDACT: x-goog-api-key, Authorization Bearer, *api?key=, key=,
      access/secret/refresh token, AIza*, AQ.*, gsk_*, sk-*, gh[pousr]_*, github_pat_*, AKIA/ASIA*,
      bearer *, aur koi bhi URL  -> phir 300-char cap

================================================================================
 5. ADMIN CONSOLE (server side)  (api/admin/_handlers.ts)
================================================================================

  GUARD COLUMN: RO=read (requireAdmin(false))· WR=write (requireAdmin(true))· 2FA=verifyAdminTwoFactor

  [GET ] /api/admin/bootstrap-status   adminBootstrapStatusHandler   public (admin banaya ya nahi)
  [POST] /api/admin/claim              adminClaimHandler             CSRF + rateLimit + ADMIN_PASSCODE(timing-safe)
  [GET ] /api/admin/session            adminSessionHandler           RO ; audit admin.console_viewed / review_viewed
  [POST] /api/admin/review-token       adminCreateReviewTokenHandler WR   (!! 2FA nahi) -> shx_rev_*
  [POST] /api/admin/2fa/totp/setup     adminSetupTotpHandler         WR   (secret -> users.totpSecret)
  [POST] /api/admin/2fa/totp/confirm   adminConfirmTotpHandler       WR + code verify -> totpEnabled
  [POST] /api/admin/2fa/challenge      adminSendTwoFactorChallengeHandler WR + rateLimit -> email OTP + signed token
  [GET ] /api/admin/overview           adminOverviewHandler          RO   (KPIs, 7d/30d)
  [GET ] /api/admin/users              adminUsersListHandler         RO   (filter/sort/paginate)
  [GET ] /api/admin/users/:id          adminUserDetailHandler        RO   (profile+ent+payments+sessions+ledger+audit)
  [POST] /api/admin/users/:id/grant        adminGrantTokensHandler   WR + 2FA  -> ledger kind grant|adjustment
  [POST] /api/admin/users/:id/reset-usage  adminResetUsageHandler    WR        (!! 2FA nahi) -> ledger kind reset
  [PATCH]/api/admin/users/:id/block        adminBlockUserHandler     WR        (!! 2FA nahi) self-block guard
  [PATCH]/api/admin/users/:id/role         adminChangeRoleHandler    WR + 2FA  self-demote guard
  [POST] /api/admin/users/:id/impersonate  adminImpersonateUserHandler WR + 2FA  -> 1h session cookie
  [DEL ] /api/admin/users/:id              adminSoftDeleteUserHandler WR + 2FA  self-delete guard + revoke keys
  [GET ] /api/admin/ledger · /ledger/export.csv  RO (CSV formula-injection sanitized)
  [GET ] /api/admin/payments           adminPaymentsListHandler      RO
  [POST] /api/admin/payments/:orderId/refund adminRefundPaymentHandler WR + 2FA  !! F7: DB-only (Razorpay API call nahi)
  [GET ] /api/admin/models             adminModelsListHandler        RO
  [PATCH]/api/admin/models/:id         adminModelUpdateHandler       WR        (!! 2FA nahi) enabled/rate/heavySharePct
  [GET ] /api/admin/plans              adminPlansListHandler         RO
  [POST/PATCH] /api/admin/plans/:id    adminPlanUpsertHandler        WR        (!! 2FA nahi)
  [GET ] /api/admin/audit · /audit/export.csv   RO  (append-only ; !! audit-log viewing khud audit nahi hoti)
  [GET/PATCH] /api/admin/settings      adminSettings*Handler         RO/WR     (!! 2FA nahi) maintenance/signups/checkout/byok/limits

  HAR MUTATION  ->  writeAuditLog(audit_logs: before_json/after_json/ip/ua/actor)  (append-only)

  ADMIN PANEL (UI = src/web/admin/*, routeReadOnly flag se decide)
    /adminpanel  -> AdminConsoleView routeReadOnly=false  (role==='admin', canWrite)
    /adminreview -> AdminConsoleView routeReadOnly=true   (role==='review' ya shx_rev_* token)
    sidebar: Overview | Users | Tokens/Usage | Payments | Models | Plans | Audit Log | Settings

    +---------------------------------------------------------------+
    | ShadRox [Admin|Review]     <actor email>  <mode> [Exit]        |
    |---------------------------------------------------------------|
    | Overview  Users  Tokens/Usage  Payments  Models  Plans  Audit  |
    |                                                          Settings|
    |---------------------------------------------------------------|
    | [Review mode — read only]  (yellow banner jab routeReadOnly)   |
    |  saare mutation controls disabled/hidden ; non-GET -> 403      |
    |---------------------------------------------------------------|
    | Overview: KPI cards + anomaly alerts + 4 SVG charts (30s poll) |
    | Users: search/filter -> UserDetailDrawer (grant/block/role/imp)|
    | Tokens/Usage: ledger + flagged + near-limit + CSV export       |
    | Payments: orders + webhook log + Refund (2FA)                  |
    | Models: enable toggle + heavyShare% slider                     |
    | Plans: create/edit/pause                                       |
    | Audit: before/after diff + CSV                                 |
    | Settings: flags, rate limit, TOTP setup, review-link create    |
    +---------------------------------------------------------------+

  ADMIN AUTH DECISION (server, ASCII)
    /api/admin/* -> requireAdmin(requireWrite)
      |
      +-- (write?) --CSRF--> fail -> 403
      |
      +-- review token? --yes--> verify HMAC (!! F5) --fail-> 401
      |                          write? -> 403 read-only
      |                          else context canWrite:false
      |
      +-- resolveAuthenticatedUser --none-> 401
      |        status!=active -> 403 ; role not admin/review -> 403
      |        role==review && write -> 403
      |
      `--> mutation endpoint (WR) -> 2FA required? --yes--> verifyAdminTwoFactor
                                      |                       fail -> 403
                                      `-> mutate -> writeAuditLog -> ok

================================================================================
 6. BILLING & ENTITLEMENTS  (api/billing/_handlers.ts + src/lib/starterPlan.ts)
================================================================================

  PLANS
    free    : ₹0     , input 0        , output 0        , byokAllowed true (pure BYOK)
    starter : ₹649   , input 6M+4M gift = 10M , output 2M+1M gift = 3M , one-time, autoRenew false
              agentsAllowed false, teamAllowed false, byokAllowed true

  HANDLERS
    entitlement        (L41)  GET  /api/entitlement -> {entitlement, starterOffer, stripeEnabled}
    createRazorpayOrder(L72)  POST -> auth+CSRF+rateLimit(15/min)
                              gate starterCheckoutEnabled && !maintenance
                              already starter? -> 409 ALREADY_STARTER
                              real: Razorpay /v1/orders (Basic RAZORPAY_KEY_ID:SECRET) amount=priceInr*100
                              sandbox (RAZORPAY_SANDBOX_MODE=1|dev): fake ids + sig(SESSION_SECRET)
                              -> createPaymentOrder(provider razorpay)
    verifyRazorpay     (L198) POST -> HMAC-SHA256(order|payment, KEY_SECRET) timingSafeEqual
                              sandbox order_ -> secret = SESSION_SECRET
                              -> activateStarterFromPayment(signatureVerified:true)
    razorpayWebhook    (L261) POST -> x-razorpay-signature + RAZORPAY_WEBHOOK_SECRET
                              rawBody (Express) warna JSON.stringify fallback  (!! F1 Vercel)
                              events payment.captured / order.paid ; amount guard < priceInr*100 -> 400
                              -> activateStarterFromPayment (idempotent)
    stripeCheckout     (L328) POST -> ENABLE_STRIPE=1 + STRIPE_SECRET_KEY warna 404
                              -> Stripe checkout session (mode payment)  !! F2 webhook nahi

  LIFECYCLE (ASCII)
    client                server                    razorpay/stripe         postgres
      |-- POST /order ----->|                            |                     |
      |                     |-- /v1/orders ------------->|                     |
      |                     |<-- {id,...} ---------------|                     |
      |                     |-- createPaymentOrder --------------------------->| {payment_orders}
      |<-- {orderId,keyId}--|                            |                     |
      |  (checkout UI)      |                            |                     |
      |-- POST /verify ---->|-- HMAC(order|payment)      |                     |
      |                     |-- activateStarterFromPayment (TX) ------------->| {order->paid}
      |                     |     revoke free ent ; insert starter ent ;      | {entitlements}
      |                     |     token_ledger ; audit_logs                    |
      |<-- {entitlement} ---|                            |                     |
      |   (async)           |<-- POST /webhook ----------|                     |
      |                     |-- HMAC(rawBody) -> activate (idempotent: replay++)|
      |                     |-- 200 {alreadyProcessed} ---------------------->|

  IDEMPOTENCY (src/db/repository.ts activateStarterFromPayment ~L1415, TX)
    order.status==='paid' -> replayCount++ + webhookLogJson(<=25) -> alreadyProcessed
    entitlement.razorpayPaymentId dup -> alreadyProcessed
    first time: order paid + revoke free ent + create starter ent + audit payment.starter_activated

================================================================================
 7. USAGE METERING & 90/10 ROUTING  (api/usage/_handlers.ts)
================================================================================

  usageHandler (L34)        POST /usage | /api/usage   auth+CSRF+rateLimit(globalRateLimitPerMin, def 120)
    zod UsagePayloadSchema { input, output, reasoning?, cacheRead?, cacheWrite?, modelId, role?, promptCategory?, requestId? }
    role     = data.role ?? knownModel.role ?? (output>0?'output':'input')
    category = data.promptCategory ?? (modelId==='deepseek/deepseek-v4.1-flash' ? 'heavy':'default')
    -> recordTokenUsageAtomic(...)
    error map: USER_BLOCKED 403 · MAINTENANCE_MODE 503 · MODEL_DISABLED 400
               STARTER_LIMIT_REACHED / FREE_BYOK_ONLY 402 · default 404

  modelRouteHandler (L108)  POST /api/models/route  (NO AUTH — !!F8)
    selectStarterModels(prompt, task) -> live model_configs se heavySharePct override
    returns { inputModel, outputModel, category, routingRatio{defaultPct,heavyPct} }

  90/10 MODEL SET (src/lib/starterPlan.ts)
    INPUT  : anthropic/claude-haiku-5.5 (context) · qwen/qwen3.7-flash (vision) · openai/gpt-6-luna (index)
    OUTPUT : qwen/qwen3.8-flash (~90% default) · deepseek/deepseek-v4.1-flash (~10% heavy)
    HEAVY CUE regex: refactor|architecture|multi-file|across N files|system design|deep reason|
                     complex logic|hard logic|migrate|rewrite the core/engine

  ATOMIC DECREMENT (ASCII)  recordTokenUsageAtomic (repository.ts ~L1633, Postgres path)
    POST /usage
      |
      +-- auth + CSRF + rateLimit
      +-- zod parse
      `-- BEGIN TX
            user active? --no--> USER_BLOCKED(403)
            maintenance? --yes+non-admin--> MAINTENANCE_MODE(503)
            model disabled? --yes--> MODEL_DISABLED(400)
            requestId dup? --yes--> { deduplicated:true }
            starter entitlement? --none--> FREE_BYOK_ONLY(402)
            SELECT ... FOR UPDATE   <-- ROW LOCK (entitlements)
            already exhausted? --yes--> STARTER_LIMIT_REACHED(402)
            nextIn=max(0,curIn-in) ; nextOut=max(0,curOut-out)
            UPDATE entitlements (decrement ; cache/reasoning totals += ; exhausted if 0)
            INSERT token_usages
            cost = calculateUsageCostInr(...)
            INSERT token_ledger (kind='usage', negative delta)
          COMMIT
      cacheRead -> cacheReadTotal me alag ; inputRemaining se DOUBLE-CHARGE nahi hoti

================================================================================
 8. DATABASE SCHEMA  (src/db/schema.ts — Drizzle / Postgres)
================================================================================

  users ──< accounts        (email|google|github)
    ├──< sessions          (tokenHash, kind web|desktop, expiresAt)
    ├──< verification_tokens (type email_verify|password_reset)
    ├──< entitlements ──< token_usages
    │        └──< token_ledger
    ├──< api_keys          (shx_live_* : keyPrefix + keyHash)
    └  (payment_orders.userId FK)

  plans (id,name,priceInr,oneTime,autoRenew, base/gift input+output, byok/agents/teamAllowed, active)
  entitlements (planId FK, status active|exhausted|revoked, input/output remaining, cache/reason tokens,
                razorpayOrderId, razorpayPaymentId(uniq), stripeSessionId)
  payment_orders (provider, externalOrderId(uniq), externalPaymentId(uniq), amountInr, currency,
                  status created|paid|failed|refunded, signatureVerified, webhookLogJson, replayCount,
                  refundedAt, refundReason)
  token_usages (modelId, role, input/output/reasoning/cache* tokens, promptCategory, requestId uniq)
  token_ledger (kind usage|grant|reset|adjustment|refund, deltas, costInr, reason, actorId, requestId)
  audit_logs   (actorId/email/role, targetType/Id/Label, action, before_json, after_json, ip, ua)
  model_configs(id,name,role input|output,contextWindow,ratePerM,cachedRatePerM,tag,enabled,heavySharePct)
  feature_flags(key,valueJson,description,updatedBy)   --> maintenance/signups/checkout/byok/rateLimit...
  api_keys     (userId,name,provider,keyPrefix,keyHash uniq,lastUsedAt,revokedAt)

  indexes: users_email/role/status · sessions_user · entitlement_razorpay_payment(uniq) ·
           token_usages_user/ent · token_ledger_user/created_at · audit_logs_actor/action/created_at

  repository.ts: SQL path + in-memory fallback (SQL na ho to) — dono ko sync rakhna padta hai
  adminRepository.ts: saare admin mutations + audit writes

================================================================================
 9. AI PROXY (BYOK) & SSRF DEFENSE
================================================================================

  POLICY: BYOK-only. Har chat/fim/refine request me caller ki apni key; koi shared platform key nahi.
          Key kabhi disk/log me store nahi (desktop me safeStorage, server par sirf request-scoped).

  POST /api/ai/chat  (api/ai/_chat.ts, SSE, maxDuration 60)
    readJsonBody(<=1.6MB) -> parseProviderId -> adapter + model
      -> custom? resolveCustomEndpoint(baseUrl)   (SSRF/DNS-rebinding gate)
      -> chatMessages() (<=120 msgs, <=60k chars/msg, imageData validate)
      -> resolveKeyAccess(apiKey) --empty--> BYOK_KEY_REQUIRED(400)
      -> budgetRequest(...) (context window trim) -> shapeStablePrefix + promptCacheReport
      -> adapter.stream({...}, {delta, reasoning, toolCalls})
      -> SSE events: delta | reasoning | tool_calls | done | error
         done: { tokens, usageSource, servedModel, attempts, promptCache, provider, model, tier:'byok', ... }
      -> error -> sanitizeErrorMessage() (redact)

  ADAPTERS (api/ai/_access.ts ADAPTERS)
    gemini   -> streamGemini        (_gemini.ts : shapeStablePrefix, cacheShaped, systemInstruction)
    groq     -> streamGroq          (_openai.ts : retry 429/5xx, OpenAiToolCallCollector)
    custom   -> streamCustomEndpoint(_compatible.ts : user OpenAI-compatible URL)

  SSRF / DNS-REBINDING  (api/ai/_endpoint.ts)
    resolveCustomEndpoint(raw, lookupFn?)
      - http/https only ; no creds ; no query/# ; hostname required
      - runsOnTheUsersMachine() (SHADROX_LOCAL_BACKEND=1) -> allow (local Ollama/LM Studio)
      - hosted: must be https ; block localhost/.local/.internal/metadata.google.internal/k8s
      - bare IP -> isBlockedAddress() ; DNS all A/AAAA -> har IP isPrivate check
      - private/link-local/loopback/CGNAT/multicast/NAT64 -> 400 ENDPOINT_SSRF_BLOCKED
      !! F11: DNS resolve validate-time, actual fetch resolve-again -> TOCTOU race (standard mit.)

  BYOK VALIDATE (api/byok/_validate.ts)  POST /api/byok/validate
    provider + apiKey(+baseUrl) -> live model list:
      gemini: GET /v1beta/models (x-goog-api-key HEADER, <=3 pages, generateContent filter)
      groq  : GET /openai/v1/models (Bearer)
      custom: GET {baseUrl}/models (404/405/501 -> empty list, user types model manually)
    -> { ok, provider, latencyMs, models[] }  (key in-memory, never logged)

  OTHER PROXY ROUTES
    /api/ai/fim            fill-in-the-middle completions
    /api/ai/commit-message  git commit message generator
    /api/prompt/refine      multilingual -> translate -> intent -> structured coding prompt
                            (per-provider keys: keyByProvider(body, PROVIDERS))
    /api/github/{validate,create-repo,push}  user ka apna PAT (no session auth)
                            push: <=60 files, <=100k chars/file, path-traversal block, per-file tolerant

================================================================================
 10. SHARED HELPERS
================================================================================

  api/_http.ts
    readJsonBody(req,{maxBytes|default 256KB}) -> 413 if oversize (key spend se pehle)
    sendJson/sendError/sendSseHeaders/sseSend/sseEnd
    sanitizeErrorMessage() REDACT + 300-char cap
    estimateTokens(text) = len/4
  api/_validate.ts
    RequestRejectedError(status,code,msg) ; BODY_LIMITS { chat 1.6MB, fim/commit 240KB, refine 64KB,
    githubPush 3MB, ... } ; FIELD_LIMITS { chatMessages 120, chatMessageChars 60k, apiKey 512, ... }
    helpers: optionalString/requiredString/optionalKey/clampedNumber/enumValue/chatMessages/pushFiles/keyByProvider
  api/_releases.ts
    RELEASES_VERSION = '0.1.4' ; publicReleasesHandler GET /api/releases (no auth)
    catalog: windows-nsis .exe · macos-dmg · linux-appimage · linux-deb (SHA-512 cmd + notesUrl)
    base URL env RELEASES_BASE_URL / WINDOWS_/MACOS_/LINUX_*_URL overrides
  api/_mailer.ts
    provider Resend (RESEND_API_KEY) ; warna log email_dev_preview {delivered:false}
    from EMAIL_FROM | "ShadRox <no-reply@shadrox.cyou>" ; koi template engine nahi (caller HTML)

================================================================================
 11. WEB PLATFORM FRONTEND  (src/web/** — server serve karta hai)
================================================================================

  ROUTING (WebPlatformApp.tsx) — custom history.pushState, React Router NAHI
    /adminpanel[/...]                -> AdminConsoleView routeReadOnly=false
    /adminreview[/...]               -> AdminConsoleView routeReadOnly=true
    /download                        -> DownloadView
    /auth /login /signup /verify-email /forgot-password /reset-password -> AuthView
    /dashboard /billing              -> DashboardBillingView
    /ide                             -> onOpenWebIde() callback
    *                                -> LandingView (catch-all)

  SITE MAP (ASCII)
    LandingView (/)
      |-- CTA "Download Desktop App (No Sign-In)" --> /download
      |-- CTA "Open Web Workspace"                --> /ide
      |-- inline Google sign-in -> /api/auth/firebase -> /dashboard
      |-- bento: [OryTree Repo Map & Verification Gates] BYOK Live-Preview Hunk-Diffs PTY/Secrets
      |-- 90/10 routing showcase (starterPlan.ts live constants)
      `-- Local Enclave security banner
             |
             +--> /download   (getReleases -> GET /api/releases ; SHA-512 ; platform detect)
             +--> /auth       (AuthView)
             +--> /dashboard  (DashboardBillingView)
             `--> /adminpanel | /adminreview

  AuthView          : abhi SIRF Google (Firebase popup) -> /api/auth/firebase -> /dashboard
                      !! F13: email/password + GitHub + verify/reset UI missing (endpoints exist)
  DashboardBilling  : entitlement strip · UsageTokenVisualizer · Starter ₹649 offer
                      Razorpay checkout (dynamic checkout.js -> /order -> modal -> /verify)
                      desktop API keys (create/list/revoke) · email-verify banner
  DownloadView      : releases grid + per-platform SHA-512 verify + SmartScreen guide
  apiClient.ts      : relative /api/* ; Bearer shadrox.account.token(localStorage) + credentials:include
                      X-Requested-With: ShadRox
  adminApi.ts       : adminFetch -> X-Review-Token | Authorization Bearer + credentials:include
                      review token: ?review_token= -> sessionStorage 'shadrox.admin.review_token'
  Review mode UI    : banner "Review mode — read only" ; mutations disabled/hidden

================================================================================
 12. NEXT.JS LANDING SITE  (landing/)
================================================================================
    next 16.4.3 static-export, alag Vercel project (cyou + tech).
    routes: / · /download · /features · /how-it-works · /privacy · /beta-terms · /releases
    components/landing/*: navbar hero features starter-pricing whats-new why-not beta-honesty
                          faq footer marquee stats preview-support workspace-mockup ...
    lib: site.ts (canonical URL) · download.ts (APP_VERSION) · faqs.ts contributors.ts
    Backend se link: sirf GET /api/releases + download links (desktop app installer).

================================================================================
 13. FINDINGS / RISKS  (severity-ranked; code change nahi kiya — sirf audit)
================================================================================

  !!F1  [HIGH]  Razorpay webhook Vercel par rawBody miss -> HMAC mismatch -> webhook fail
        api/billing/_handlers.ts razorpayWebhookHandler : rawBody Express ke verify() se aata hai;
        api/[...path].ts rawBody set nahi karta -> JSON.stringify fallback se signature tootegi.
        (Express/Docker deployment me theek chalti hai.)

  !!F2  [HIGH]  Stripe ka koi webhook / confirm handler nahi
        stripeCheckoutHandler session banata hai, par checkout.session.completed receive karne wala
        handler nahi -> Stripe se Starter entitlement GRANT NAHI hoga.

  !!F3  [HIGH]  2FA inconsistency on admin mutations
        2FA hai   : grant, change-role, soft-delete, impersonate, refund
        2FA NAHI  : reset-usage, block/unblock, model-update, plan-upsert, settings-update,
                    review-token issuance
        (settings ka maintenance-mode toggle / user-block jaise high-impact actions bina 2FA.)

  !!F4  [MED]   Impersonation session sirf userAgent se distinguishable (no column/flag)
  !!F5  [MED]   SESSION_SECRET/ADMIN_TOKEN_SECRET na ho to ephemeral signing key
                -> review + 2FA-challenge token restart/multi-instance par invalid
  !!F6  [MED]   Rate limiter in-memory (per-process) -> Vercel multi-instance par bypass-able
  !!F7  [MED]   Refund DB-only (Razorpay/Stripe API call nahi) -> paisa actually wapas nahi jaata
  !!F8  [MED]   POST /api/models/route bina auth -> routing ratio public (enumeration/info)
  !!F9  [LOW]   verifyEmailHandler me CSRF check nahi (token body me hone se practical risk kam)
  !!F10 [LOW]   CSRF sirf Origin/Sec-Fetch-Site headers par (koi double-submit token nahi)
  !!F11 [LOW]   resolveCustomEndpoint DNS validate-time resolve -> fetch time rebinding TOCTOU
  !!F12 [LOW]   Password sirf length-check (8..128) — complexity/entropy check nahi
  !!F13 [LOW]   Web AuthView me email/password + GitHub + verify/reset UI missing (backend ready)
  !!F14 [LOW]   adminBootstrapStatusHandler public (admin banaya ya nahi — minor info disclosure)
  !!F15 [LOW]   Audit-log VIEW khud audit nahi hoti ; adminSessionHandler ka writeAuditLog fire-and-forget
  !!F16 [INFO]  resolveDefaultRoleForEmail hardcoded default admin email iamsouravmaurya@gmail.com
                (ADMIN_EMAIL env se override karna best practice)
  !!F17 [INFO]  /pricing /beta-terms /privacy web routes WebPlatformApp me defined nahi (landing catch-all)
  !!F18 [INFO]  recordUsage POST '/usage' (no /api prefix) — baaki endpoints /api/* use karte hain

================================================================================
 14. VERIFIED STATUS TABLE
================================================================================
  RUNTIME / AREA                          STATUS     KEY FILES / SYMBOLS
  --------------------------------------  ---------  --------------------------------------------
  Express server + security gate          EXISTS     server.ts startServer/isTrustedApiRequest
  Vercel catch-all router                 EXISTS     api/[...path].ts dispatch()
  Auth: signup/signin/verify/reset        EXISTS     auth/_handlers.ts
  Auth: OAuth (Google/GitHub)             EXISTS     oauthStart/Callback + state cookie
  Auth: desktop keys shx_live_*           EXISTS     create/list/revokeDesktopKeyHandler
  Sessions (scrypt + tokenHash)           EXISTS     authCore/sessions, cookie shadrox_sid
  Admin authz requireAdmin                EXISTS     src/middleware/auth.ts
  Review tokens shx_rev_* (HMAC)          EXISTS     src/lib/adminSecurity.ts
  TOTP + email OTP 2FA                    EXISTS     adminSecurity.ts + admin handlers
  Admin mutations + audit_logs            EXISTS     admin/_handlers.ts + adminRepository
  Impersonation sessions                  EXISTS     createImpersonationSession
  Billing: Razorpay order/verify/webhook  EXISTS     billing/_handlers.ts + starterPlan.ts
  Billing: Stripe checkout                PARTIAL    checkout only, NO webhook (!!F2)
  Billing: webhook rawBody                PARTIAL    OK in Express, BREAKS on Vercel (!!F1)
  Entitlements + token_ledger + audit     EXISTS     repository.ts activateStarterFromPayment
  Usage metering atomic (FOR UPDATE)      EXISTS     recordTokenUsageAtomic
  90/10 model routing                     EXISTS     starterRouting.ts + /api/models/route
  DB schema (Drizzle/Postgres)            EXISTS     src/db/schema.ts (11 tables)
  In-memory DB fallback                   EXISTS     repository.ts (dev/tests)
  AI proxy (chat/fim/commit/refine)       EXISTS     api/ai/* + api/prompt/*
  BYOK validate (provider model list)     EXISTS     api/byok/_validate.ts
  SSRF / DNS-rebinding defense            EXISTS     api/ai/_endpoint.ts
  GitHub proxy (validate/create/push)     EXISTS     api/github/*
  Releases catalog (public)               EXISTS     api/_releases.ts
  Mailer (Resend)                         EXISTS     api/_mailer.ts
  Web platform (landing/auth/dash/dload)  EXISTS     src/web/**
  Web Auth UI (email/GitHub/verify UI)    PARTIAL    AuthView Google-only (!!F13)
  Admin console UI + review mode          EXISTS     src/web/admin/* (routeReadOnly)
  Dockerfile / docker-compose             EXISTS     tsx server.ts, port 3000
  Next.js marketing site                  EXISTS     landing/ (static export)

================================================================================
 15. QUICK INDEX — kaunsi file kya karti hai
================================================================================
  server.ts ................ Express entry + security gate + route mounting + SPA
  api/[...path].ts ......... Vercel serverless catch-all router
  api/_http.ts ............. body read / json / sse / error sanitize
  api/_validate.ts ......... RequestRejectedError + BODY/FIELD limits + parsers
  api/_security.ts ......... CSRF (verifyMutationOrigin) + rate limit + audit/event log
  api/_mailer.ts ........... Resend transactional email
  api/_releases.ts ......... public releases catalog + RELEASES_VERSION
  api/auth/_handlers.ts .... all auth flows + desktop keys
  api/admin/_handlers.ts ... 28 admin handlers (guards + 2FA + audit)
  api/billing/_handlers.ts . entitlement + razorpay order/verify/webhook + stripe
  api/usage/_handlers.ts ... POST /usage + POST /api/models/route (90/10)
  api/ai/_chat.ts .......... BYOK chat SSE endpoint
  api/ai/_access.ts ........ adapters (gemini/groq/custom) + provider parse + key access
  api/ai/_endpoint.ts ...... custom endpoint SSRF / DNS-rebinding defense
  api/ai/_budget.ts ........ context-window budgeting
  api/byok/_validate.ts .... provider key -> live model list
  api/github/*.ts .......... validate / create-repo / push
  api/prompt/_refine.ts .... multilingual prompt refinement
  src/db/schema.ts ......... Postgres tables (Drizzle)
  src/db/repository.ts ..... data access + atomic usage + payment activation
  src/db/adminRepository.ts  admin mutations + audit writes
  src/middleware/auth.ts ... requireAdmin
  src/lib/adminSecurity.ts . review tokens + TOTP + 2FA challenge
  src/lib/starterPlan.ts ... plan + 90/10 model constants
  src/web/** ............... web platform SPA (landing/auth/dashboard/admin)
  landing/** ............... Next.js marketing site

  ── End of file ──
