# Tendril Launch Plan: user pain points vs. what we have

Created 2026-12-09. Inputs: the two user-pain-point research docs (Dec 9 2026), the roadmap in `plan-out-next-set-fluffy-river-…md`, the Phase A/B plan in `~/.claude/plans/…adaptive-wozniak.md`, and an audit of the code on `feature/github-sync`.

Caveat on the research: Reddit could not be read directly. Findings come from review sites, HN, Indie Hackers and vendor blogs (several written by competitors). Treat frequencies as directional. Ranking of pains is by how often and how strongly they recur.

## 1. Gap analysis: pain point → what Tendril has → what is missing

Legend: ✅ have, 🟡 partial, ❌ missing.

| # | User pain (research) | Status | What we have (verified in code/docs) | What is missing |
|---|---|---|---|---|
| 1 | Credits burned on the tool's own mistakes | ✅ | `credit_ledger`, `chargeRun`; repair rounds (`llm_usage.is_repair`) and failed/guard-reverted runs are free; 402 gate; history dialog; per-screen cost hint | Credit packs can now be bought (Razorpay, L1.1, test mode only so far). "Free on failure" is not yet shown to users or in marketing. Cost estimate range comes from only 3 early builds |
| 2 | Endless fix loops | ✅ | Repair capped: 1 attempt + 3 repairs, then `needs_user` with "app is unchanged"; attempt log per screen | No cross-request memory ("you already tried this and it failed"). The user can still re-prompt the same bug forever with no hint |
| 3 | AI breaks existing features / edits unrelated files | 🟡 | Manifest + compiler own structure; ChangeSet edits; fast-router for small edits; codemod for tap-to-edit (no AI); "only adds screens" guard; render gate mounts changed screens and their importers and clicks up to 12 buttons. (`ui-freeze` exists but only guards the backend-conversion step, not normal edits) | No guard that a normal edit stays inside the files the request is about. No change-impact summary shown to the user ("touched these files"). Render gate checks "renders and doesn't crash", not "login still works". No saved user flows to re-run |
| 3b | "Review the plan before code is written" (Indie Hackers: the most important feature for saving credits) | ✅ | Planner → plan approval in chat before generation, with a credit estimate | Nothing |
| 4 | No rollback / version control | ✅ | Versioned snapshots, auto-commit per verified change, diff, restore, undo; GitHub push/pull/import | Rollback of an OTA update is not built. Per-operation revert is "restore a version", fine for launch |
| 5 | Preview ≠ real phone | ✅ | Hosted device preview (QR → Expo Go, static `expo export` manifest), hosted Fast Refresh verified on a real phone, SDK pinned, `ALLOWED_PACKAGES` allowlist (all Expo-Go-safe) | **Runtime errors on the phone/preview are not captured and not fed back to the agent.** No "Fix this error" button. This is the biggest hole in the "validated" story |
| 6 | Dependency/SDK mismatch, native modules | ✅ | Allowlist of ~30 packages with a type bundle; policy gate rejects imports outside it; fingerprint runtime for OTA; "needs new build" detection | Nothing blocking launch |
| 7 | Complex logic stalls | 🟡 | Verified coder + kit + motion; data layer with real relations/access rules; first-pass baseline measured (42% first-pass, 77% verified-and-committed on the `notes` fixture) | Quality number is low and measured on one fixture. No public eval. No templates for hard things (subscriptions, streaks, offline) |
| 8 | Backend/auth are mocks | ✅ | Connect Backend (real Postgres/Auth/Storage, FKs, access rules, owner scoping), `useAuth` local and connected variants (`auth-layer.ts`: email/password sign-in, sign-up, sign-out), in-memory backend that follows the same rules in the render gate | Generated apps have **no delete-account and no password reset** (checked `connectedAuthHook`). No social login in generated apps, so Sign in with Apple (4.8) doesn't apply yet. Access rules are not scanned for "table is public" mistakes |
| 9 | Security: leaked keys, no RLS | 🟡 | Server-side secrets kept out of the frontend; `eval`/`XHR`/`WebSocket` and `fetch` outside hooks blocked; access rules per collection; `none` rule returns 403 | No gate that detects a hardcoded secret/API key in generated source. No pre-publish "security check" report. Collections created without an access rule are not flagged |
| 10 | Store publish fails / rejections | 🟡 | EAS build via the user's GitHub; AAB/IPA/APK; store settings tab (icon, splash, permission texts, privacy URL, bundle ID); readiness list; submit via `eas submit` (Play + ASC); binary files in exports; publish reliability sweeper; OTA verified on a phone | **Store submission UI is hidden (`TEMP`) and untested on real stores.** Readiness list is missing the rejection causes the research names: account deletion (5.1.1v), Sign in with Apple (4.8), incomplete/dead buttons (2.1), web-wrapper/min functionality (4.2), privacy manifests, content moderation for UGC, unused permissions. iOS signing needs a manual `eas credentials` step. `PUBLISH_WEBHOOK_URL` must be a stable Render URL |
| 11 | Lock-in / ownership | ✅ | ZIP export, GitHub push/pull/import, self-host export with real source, `.tendril/project.json` round trip | Import of arbitrary Expo Router repos (future). "Your code stays yours after you stop paying" is not stated anywhere |
| 12 | Support / billing trust | ❌ | Nothing. The home page footer's Privacy and Terms links point to `#` (`frontend/app/page.tsx:53-54`) | A working support address, a billing-dispute path, real Terms/Privacy/Refund pages. Cheap but needed before taking money |
| 12b | (Ours, not in the research) Operating Tendril with paying users | ❌ | `console.error` only; no error tracking or structured logs in backend/frontend `package.json` | Error tracking for Tendril itself, an AI-spend alert, confirmed Supabase DB backups. Without these, a broken build or a cost spike is found by users first |
| 13 | Payments, push, maps, camera, AI APIs inside generated apps | ❌ | `expo-notifications`, `expo-image-picker`, `expo-location` are allowed packages | Router/prompt tell users push, camera, payments, maps "can't be done yet". No token storage/sender, no RevenueCat/Stripe pattern, no map package, no AI API for generated apps |
| 14 | Automated testing / regression | ❌ | Render gate (mount, blank-screen, loop detection, button clicks) is a smoke test only | No saved user flows, no Maestro/Detox, no screenshot diffs, no "test my app" button |
| 15 | Post-launch: crash monitoring, health | ❌ | Version history, OTA | Crash reports from published apps, analytics for creators |
| 16 | Competition from Cursor/Copilot | n/a | Strategy question, not a feature | Position around reliability + shipping, not generation speed |

### Where the research doc and reality differ
- The doc's "P0: self-healing pipeline, project context, checkpoints, dependency validation, QR preview, rollback" is **already built** (verified-code engine, manifest, snapshots, hosted QR). We should not re-plan these; we should *surface* them (users can't see what we do).
- The doc proposes a multi-agent architecture (requirements agent, context agent, debugging agent…). We should **not** build that. The planner → manifest → ChangeSet → gates → repair pipeline already does this job. Adding agents is the overengineering CLAUDE.md warns against.
- The doc's "automated UI testing on emulators" is big and not a launch need; a cheap version (saved flows run in the existing jsdom render gate) delivers most of the value.

## 2. What blocks a public paid launch (ordered)

Hard blockers, i.e. we can't take money or can't safely let strangers in:
1. Razorpay top-ups are built and work in test mode (L1.1); still needed before taking real money: live-mode activation and KYC, the webhook on the VPS, and the legal pages (item 2).
2. No support/billing contact; Privacy/Terms footer links are placeholders (`#`); no refund page.
3. Production hosting: the backend moves to a VPS before launch (Phase V below); until then `PUBLISH_WEBHOOK_URL` has no stable address. Also `NEXT_PUBLIC_APP_URL` is duplicated in `backend/.env`, custom SMTP for auth emails (Supabase's built-in email cap returned 429 during testing), password reset not yet verified end to end.
3b. No error tracking or spend alerting for Tendril itself, and DB backups not confirmed.
4. Unverified paths that the pitch depends on: store submission on a real Play account, GitHub push/pull/import on a real repo, sweeper settling a lost webhook.

Credibility gaps (we can launch without them, but the pitch is weaker):
5. Runtime error capture and one-click "Fix this" (pain #5/#2).
6. Store-readiness rules for the real rejection causes (pain #10).
7. Security gate (pain #9).
8. Low and single-fixture first-pass rate (pain #7).

## 3. The plan

Principles: each item is one branch, ships with tests next to the code, updates the docs named in CLAUDE.md, and is verified by you on a real device or account before the next. Items marked **(you)** need your account, a key, or a decision.

### Phase L0: Make what exists trustworthy (≈1 week) 
Goal: everything already built is proven, and production config is correct. No new features.
- L0.1 **Superseded by Phase V (2026-12-09: production will be a VPS, not Render).** The stable `PUBLISH_WEBHOOK_URL` becomes the VPS domain. **Done 2026-12-09:** the duplicate `NEXT_PUBLIC_APP_URL` is removed from your local `backend/.env`. Until Phase V, builds from your dev machine still need a working tunnel to report results (the sweeper settles them otherwise).
- L0.2 **Done 2026-12-09 (superseded):** the UI now offers only Google and GitHub sign-in (email + password form, forgot-password and `/auth/reset` page removed; backend routes kept; the header has one "Get started" button). Password reset and auth-email SMTP are no longer needed for launch. **Credit abuse brake (done 2026-12-09, uncommitted):** a network (IP) can create at most 5 new accounts an hour by any method, Google and GitHub included (`ensureUser`'s `mayCreate` gate, `auth.controller.ts`); returning users are never counted. It is in memory per server process, so it resets on restart and is easy to get around with a VPN or many IPv6 addresses; if farming of the 30 free credits shows up, the next step is a database-backed count or a verification step before the credits are granted. Google and GitHub sign-in confirmed by you; set up Resend only if you want support email.
- L0.3 **Done 2026-12-09 (you):** GitHub push, divergence, pull and import tried on a real repo.
- L0.4 **Done 2026-12-09 (failure path only):** with `PUBLISH_WEBHOOK_URL` pointing at a dead tunnel, an Android APK build was dispatched from the local app and stayed `dispatching`; after you cancelled its GitHub run, the sweeper moved it to `failed` ("EAS build failed. Check the workflow run log") at 15:36 UTC, about 2 minutes later, using the run's `tendril-report` artifact. Not shown: the success path (a finished build's artifact applied by the sweeper), and whether the local or the VPS sweeper did it (both share the database). Worth one uncancelled build later.
- L0.5 **Decided 2026-12-09: no real store accounts yet, so launch as "build + download + OTA".** Keep the `TEMP` submit UI hidden (Submit button in `publish-dialog.tsx`, Store keys in `account-menu.tsx`). Un-comment it later, after one real Google Play submission. No pitch claim about one-click store submission until then.
- L0.6 Re-run the eval harness (`backend/eval`) on the current engine and record numbers; this is the baseline for L3. Also record the AI cost per verified commit, which L1.3 needs. **Done 2026-12-09 (5 of 10 apps, to save credits; commit `984932a`, dirty):** social-feed, marketplace, salon-booking, fitness-tracker, recipe-book all passed; 32/32 screens built, 14/32 (44%) first try, 0 hard-coded colors, 0 layout violations. Cost ₹31.68 for 82 calls: about ₹6.3 per app and ₹1.0 per screen, of which repair calls were ₹9.06 (28.6%), which confirms the ~30% repair share behind `CREDIT_MARGIN`. The eval does not log cost itself; this was summed from `llm_usage` rows created after the run started. This is a 5-app baseline: re-run the full 10 before using it as the L3 baseline.
- L0.7 **Operate it** (platform only, not generated apps). Decided 2026-12-09: Sentry free tier on the backend, capped at 5 events per distinct error per hour so a loop can't use the quota; plus a daily-spend alert from `llm_usage`. **Built** in `backend/src/services/ops/`; off until `SENTRY_DSN` / `DAILY_SPEND_ALERT_INR` are set. Sentry project `tendril-server` created and a real test error verified on 2026-12-09. Still open: set `SENTRY_DSN` and `DAILY_SPEND_ALERT_INR` on the VPS in Phase V **(you)**; turn on "Prevent Storing of IP Addresses" in the Sentry project settings **(you)**; frontend error tracking (later, if wanted); confirm the Supabase plan's DB backups and do one restore test **(you)**.

Exit: no known "untested" flag left in the memory notes except iOS, and you'd learn about a crash or a cost spike before a user tells you.

**Optional: free closed beta right after L0.** Signup already gives 30 credits (`SIGNUP_CREDITS` in `users.ts`; this doc said 100 before) and the 402 gate already stops a user at zero, so you can invite 10–30 people before Razorpay is live. This is the cheapest way to get the 20+ real builds L1.3 needs to set the margin and estimate, and to find what hurts before you charge.

### Phase V: Move the backend to a VPS (≈1 week, done together before launch)
Decided 2026-12-09: production runs on a VPS, not Render. **Status 2026-12-09: V0-V4 done and V6's browser checklist passed on production** (details just below); what is left is listed under "Still open". Items marked **(decide)** need an answer first; **(you)** needs your accounts. Sizes and versions below are estimates to verify, not measurements.

**Production as set up 2026-12-09:** Cloud on Fire "Plus" (4 vCPU, 3.7 GB, Ubuntu 24.04), `31.42.125.234`. Measured: Supabase pooler round trip 27-52 ms (0 of 30 over 500 ms), CPU steal 0 under `stress-ng`, disk about 31.8k read and 31.8k write IOPS. Layout: user `deploy` (root and password login off, `ufw` on 22/80/443), 4 GB swap, Node 22, repo at `~/app` on `master`, systemd unit `tendril` (`OOMScoreAdjust=-500`), Caddy with a Let's Encrypt certificate for `api.tendril.co.in`, frontend on Vercel at `app.tendril.co.in`, domain `tendril.co.in` from Hostinger. Server `.env` sets `NODE_ENV=production`, `FRONTEND_URL`, `NEXT_PUBLIC_APP_URL`, `PUBLIC_API_URL`, `PUBLISH_WEBHOOK_URL`, `COOKIE_DOMAIN=tendril.co.in`, `DEVICE_MAX_BUNDLERS=2`, `DEVICE_EXPORT_CONCURRENCY=1`, `DEVICE_MIN_FREE_MB=1024`. Supabase Auth site and redirect URLs and a production GitHub OAuth app are set. Gotchas hit: `backend/vendor/type-bundle` needs `legacy-peer-deps` (the `.npmrc` there); after a hostname change `/etc/hosts` and `preserve_hostname` must match or `sudo` warns; the frontend must call `https://api.tendril.co.in` directly, because the Vercel `/api/*` rewrite changes the `Origin` header and the backend's origin check answers 400 (hard-reload a browser that cached an old bundle).

**Browser test on production, 2026-12-09 (Playwright driving Chrome, plus-address test account):** sign-up with email confirmation, sign-in, session cookie on `.tendril.co.in` (secure, httpOnly) surviving a reload, create an app from a prompt, approve the plan, build 3 screens (about 2-3 min, 14 credits), phone QR dialog (`exp://api.tendril.co.in/...`), device manifest for Android and iOS (200, 129-371 ms, live dev bundle), the 9.7 MB bundle download (7.3 s), a theme edit, sign-out then reload (signed out, no cookie left). **Bug found and fixed in the same pass:** asking to change "the accent color" changed the secondary `accent` token, so only the pale tints changed and the buttons and ring stayed coral; the router prompt now maps "accent color", "brand color", "main color" and "theme color" to `primary` (`verify/router.ts`), and a re-test turned the ring, button and icons purple. Also fixed: the Changes tab requested version 0 on a new project (`changes-view.tsx`).

**Still open:** a real phone scan of the QR over the internet, including live reload after an edit (server side passes, the device side is untested); password reset email, GitHub push/pull/import, Connect Backend, export ZIP, native build webhook, OTA, restart-mid-run Retry and the 20-minute idle SSE check from the V6 checklist; the Supabase 12d/12e callbacks if those logins are offered; `SENTRY_DSN` and `DAILY_SPEND_ALERT_INR` on the VPS; an uptime monitor; a deploy script (deploys are manual `git pull`, build, `systemctl restart` for now); a VPS snapshot or backup (none taken: the provider appears not to offer snapshots, so rebuilding from this doc plus the encrypted env file is the recovery path; ask support, or copy `~/app/backend/.env` and the Caddyfile somewhere safe); keep Render running as the fallback until V6 step 3 is done. Done for security: the Virtualizor API key was regenerated and its MCP entry removed.

**Why this is its own phase:** the backend is not a thin API. It runs `expo export` in-process for the phone preview (`services/device/build.ts`), keeps a warm jsdom render gate and TypeScript language services in memory, serves SSE for agent runs and a WebSocket for hot reload (`device/live-socket`), and receives webhooks from GitHub Actions. All of that has requirements a default Node host hides.

**V0. Decisions first**
- **Candidate (2026-12-09): Cloud on Fire "Pro"** (6 vCPU, 8 GB DDR4, 100 GB NVMe, 6 TB outgoing; about ₹799/mo plus 18% GST, from the plans page as pasted by the user, not independently verified). "Plus" (4 GB) is enough for beta after the memory fixes measured below (with swap and `DEVICE_MAX_BUNDLERS=2`); "Pro" leaves headroom. Buy **monthly**, not yearly. **Ask support before paying** (the page does not say): (1) which city is the data centre, we need Mumbai or Bangalore; (2) is it KVM, not OpenVZ/LXC; (3) are the vCPUs dedicated or shared, and what is the CPU model on Pro; (4) are snapshots or backups available and what do they cost; (5) the refund window and the exact uptime SLA. **Acceptance tests in the first days, inside the refund window:** CPU steal time under a sustained build (`vmstat 1`, `st` column stays low), disk speed (`fio`), round-trip time from the VPS to the Supabase pooler (`aws-0-ap-south-1`) and to GitHub, outbound HTTPS to the AI gateway, and one real build plus device preview build while watching memory. Fail any of these and move to another provider before going further. Keep Render as the fallback until V6 is done.
- **(decide) Domain and subdomains.** Pick the final API domain now, e.g. `api.<domain>`. Generated apps bake the backend address into their code (`apiConfig` in `app-project/api-client.ts` writes the platform endpoint into every app). Any app built or published before a later domain change keeps calling the old address, so the domain must be final before users publish real apps. If you already have published apps on the old address, keep that address answering until they are rebuilt.
- **Decided 2026-12-09: the Next.js frontend stays on its current host (Vercel or similar); only the backend moves.** The VPS needs no Next.js. The frontend and API still need sibling subdomains of one domain (see the cookie item).
- **(decide) Cookies across origins.** The session cookie is `sameSite: lax`, `secure` in production (`services/session.ts`). If the frontend and API are on different registrable domains, the cookie will not be sent on API calls. Use sibling subdomains of one domain (and set the cookie domain) or serve both behind one domain. Settle this before testing sign-in. **Done 2026-12-09:** domain `tendril.co.in` (frontend `app.`, API `api.`); the backend sets the session cookie on the parent domain when `COOKIE_DOMAIN=tendril.co.in` (`services/session.ts`), so the frontend's server-rendered pages receive it too.
- **Decided 2026-12-09: you buy the VPS yourself.** Provider is your choice, but it must meet the spec below. The database is in AWS Mumbai (`ap-south-1`), so the VPS should be in Mumbai or Bangalore. **Domain bought 2026-12-09: `tendril.co.in`.**
- **Measured 2026-12-09, second pass (Windows, 12-core dev machine, process-tree working set; re-measure on the VPS):** Metro starts one transform worker per CPU core by default, and that was most of the memory: a live Metro held 2.1 GB and one `expo export` peaked at 2.1 GB. Both now run with `DEVICE_METRO_WORKERS` (default 2) workers: **export about 0.8 GB peak** (30 s cold, 3 s and 0.3 GB when its cache is warm), **live Metro about 0.9 GB while building its first bundle, then 0.27 GB held** (edits still hot-reload in 0.3 s). API idle plus render worker 0.25 GB. The TypeScript checkers now share one parse of the type bundle: the first project adds about 0.25 GB, each further one about 0.1 GB (up to 8 kept, 10 min idle), so the API sits at roughly 0.4-1.1 GB. Frontend is not on the VPS. **Typical load about 2 GB, worst case with the default limits about 4 GB.** So 4 GB plus swap works for beta with `DEVICE_MAX_BUNDLERS=2`; 8 GB is comfortable for several people previewing at once.
- **Done 2026-12-09 (uncommitted, branch `feature/launch-l0`):** exports are queued by `DEVICE_EXPORT_CONCURRENCY` (default 1) in `device/build.ts` via `device/limiter.ts`, and `DEVICE_MAX_BUNDLERS` (default 3) sets the Metro cap in `device/hot.ts`. **Set `DEVICE_MAX_BUNDLERS=2` on the VPS.** Tradeoff: with one export at a time, a third user waits about a minute (about 30 s each, desktop numbers); the row just says "building" while waiting. A visible "queued" state is not built.
- **Required VPS spec (from the measurements above):** Ubuntu 24.04 LTS, KVM virtualization, 2-4 vCPU, 4 GB RAM minimum (8 GB for more than a few people previewing at once) plus 2-4 GB swap, 40 GB SSD/NVMe or more (repo `node_modules` 1.2 GB, shared Expo deps 0.6 GB, about 1 MB per project plus Metro caches), one static public IPv4, 2 TB/month or more of bandwidth, SSH key login with sudo, ports 80 and 443 open with outbound HTTPS unrestricted, snapshots or backups available, and a plan you can resize up without rebuilding. Set `DEVICE_MAX_BUNDLERS=2`, `DEVICE_EXPORT_CONCURRENCY=1`, `DEVICE_METRO_WORKERS=2`.

- **Done 2026-12-09 (uncommitted): many users at once.** A Metro a phone is following is never stopped; when there's no room (cap or under `DEVICE_MIN_FREE_MB` free), a new phone gets the project's last build and reloads as edits rebuild it. Exports wait for free memory (up to 2 min). Metro and exports run at lower CPU priority and `oom_score_adj` 800, so the kernel kills them, never the API. The TypeScript check runs in a worker thread: six cold checks at once froze the API for 8.1 s before and 23 ms after. Checkers are dropped after 3 min idle, one per project. A `[mem]` log line every minute, plus a Sentry warning under 300 MB free. Capacity on 4 GB: about 2 live previews at once (more on the build fallback); agent runs are bounded by model cost, not RAM.

**V1. Server baseline** **(you)**
- Ubuntu LTS, non-root deploy user, SSH keys only (password login off), firewall allowing only 22, 80 and 443, fail2ban, automatic security updates.
- Node pinned to the version CI uses; the backend needs `process.loadEnvFile` (Node 20.12+). Install the same tool versions the in-process export needs (`npx`/Expo CLI runs from the repo), and give the deploy user a writable temp and cache directory with enough disk.
- Swap file (2-4 GB, `vm.swappiness=10`) as a safety net, and a disk-usage alert (exports and caches grow).

**V2. Run the app**
- Build on the server or in CI: `npm ci`, then `npm run build` (this also builds the preview runtime with `scripts/build-preview.mjs`, and `PREVIEW_RUNTIME_JS_PATH` must point at the built file). Confirm `backend/vendor/type-bundle` and the preview runtime are present on the server; the typecheck and render gates need them.
- Process manager (systemd recommended: `Restart=always`, `OOMScoreAdjust=-500` so the kernel picks a Metro or export before the API; children raise their own score to 800) with auto-restart, one instance only. Set `DEVICE_MAX_BUNDLERS=2` (4 GB) or `3` (8 GB), `DEVICE_EXPORT_CONCURRENCY=1`, `DEVICE_MIN_FREE_MB=1024`; watch `journalctl -u <service> | grep '\[mem\]'`. The backend assumes a single process: one-run-per-project locking and the in-memory gates are per process, so do not run a cluster or two copies behind a load balancer.
- Restart behavior: the SIGTERM handler marks in-flight agent runs failed so users can Retry (decision of 2026-12-03). Deploy outside active builds when possible, and tell beta users about maintenance windows.
- Environment file outside the repo, owned by the deploy user, mode 600. Copy every variable from the current `backend/.env` and `.env.example`; add `SENTRY_DSN` and `DAILY_SPEND_ALERT_INR`; set `NODE_ENV=production` and `PORT`.
- Log rotation (journald limits or logrotate) and `TIMING_LOG_FILE` left unset unless wanted.

**V3. Reverse proxy and TLS** (Caddy for automatic certificates, or nginx plus certbot)
- HTTPS for the API domain with auto-renewal.
- **WebSocket upgrade** passed through for the hot-reload socket.
- **SSE not buffered and long timeouts** for agent event streams; a default proxy read timeout of 60 s cuts a long build stream.
- Request body limit of at least 15 MB (the app accepts 15 MB JSON) and file-upload limits matching the multer settings.
- `app.set("trust proxy", 1)` is set for one proxy hop. If Cloudflare sits in front of nginx or Caddy that is two hops: client IPs, rate limits and the signup limiter would see the wrong address. Match the number to the real chain.
- Gzip/brotli is fine for JSON; do not compress the event stream.

**V4. Everything that holds the old address**
- **GitHub Actions webhooks:** `PUBLISH_WEBHOOK_URL` (and `PUBLISH_WEB_WEBHOOK_URL`, `PUBLISH_UPDATE_WEBHOOK_URL`, `PUBLISH_SUBMIT_WEBHOOK_URL` if set) become the VPS domain. This ends the dead-tunnel problem from B6. Check whether existing user repos have the old URL stored (workflow files or secrets), and whether re-dispatching rewrites it.
- **OAuth redirect URIs and allow-lists:** GitHub OAuth app (`GITHUB_REDIRECT_URI`), CloudHike (`CLOUDHIKE_REDIRECT_URI`), Supabase OAuth (`SUPABASE_OAUTH_REDIRECT_URI`), and the Supabase Auth redirect allow-list (the password-reset link needs `{frontend}/auth/reset`). Also `FRONTEND_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL` on the frontend.
- **CORS:** `isAllowedOrigin` must allow the production frontend origin.
- **Razorpay (L1.1):** the webhook URL is configured on the VPS domain from the start.
- **Device preview:** `DEVICE_ASSET_BASE` and the manifest URLs; test a real phone scan after the move.
- **Supabase:** keep the database there. Pick the VPS region close to the Supabase region (every request pays that latency), and use the pooler/`DATABASE_URL` and `DIRECT_URL` as now. Allow-list the VPS IP if network restrictions are on.
- **S3 / ImageKit / AI gateway:** no change needed except any IP allow-lists.

**V5. Operate it**
- Health check on `/health` plus an external uptime monitor (alert by email or Telegram) **(you)**.
- Sentry and the spend alert enabled with their env vars (L0.7), and one real test error from the VPS.
- Deploy flow: a script or a GitHub Actions job that pulls, builds, restarts and checks `/health`; keep the previous build to roll back to. Do not auto-deploy on every push to `master`.
- Backups: the database is on Supabase (confirm its backup plan, L0.7). The VPS holds no user data except caches and the env file; back up the env file (encrypted) and the proxy config. A VPS snapshot schedule is cheap insurance.
- Secrets: rotate the keys that lived on Render or your laptop if they were ever pasted anywhere shared.

**V6. Cutover and checks** **(you, together)**
1. Stand up the VPS on a temporary hostname and run the full checklist below against it.
2. Lower DNS TTL, then point the API domain at the VPS.
3. Keep the Render service running for a few days as a fallback, then stop it.
Checklist: sign up, sign in, password reset email; build an app (SSE stream stays open the whole build); phone QR preview and hot reload; Connect Backend; export ZIP; GitHub push, pull and import; a native build whose report arrives by webhook; an OTA update; a generated app calling `/api/app-runtime`; restart the service mid-run and confirm Retry works; Sentry test event; a 20-minute idle SSE connection survives the proxy.

**Exit:** a stranger can use the product at the production domain, builds report back without a tunnel, and you can redeploy and recover from a reboot without guessing.

**Risks:** the in-process `expo export` can starve the API under load (two users building and previewing at once); the first sign of trouble is slow `/health`, so watch CPU and memory. A bigger plan or moving builds to a separate worker is the fix, and is out of scope for launch.

### Phase L1: Take money (≈1.5–2 weeks) — **LAUNCH POINT (private beta → paid)**
Goal: a stranger can sign up, build, run out of credits, pay, continue.
- L1.1 **Razorpay top-ups**, as designed in the roadmap Phase A: order create + checkout (UPI/cards), HMAC-verified webhook (same pattern as `publish/webhook-auth.ts`), idempotent credit by payment id, `credit_ledger` kind `topup`/`bonus`, packs ₹50/₹100/₹500 with bonus on larger packs, receipts with GST fields. Docs: `api-reference.md`, `architecture.md`.
  **Built 2026-12-10 on `feature/launch-l1`, test mode only.** Packs in `shared/credits.ts`: ₹50 → 50 credits, ₹100 → 110, ₹500 → 600 (the bonus is part of one `topup` ledger row; there is no separate `bonus` or `refund` kind). `POST /api/credits/orders` creates the order and stores it in `payment_orders` (migration `0015`); the browser opens Checkout and calls `POST /api/credits/confirm` (checkout signature checked); `POST /api/payments/webhook` (HMAC of the raw body, `payment.captured`) covers a closed tab. Both call `settlePayment`, and the unique `credit_ledger.payment_id` makes a payment credit once. "Buy credits" is in the credit history dialog and under the 402 message in chat. 8 unit tests (replayed payment, bad or missing signature, someone else's order); full suite and lint pass. **Tried by you in test mode:** card (Indian test card; `4111…` is refused as international) and netbanking credit correctly. UPI shows only a QR, no UPI ID field, in Checkout; not tried through to the end. **Not yet tried:** the webhook against a real Razorpay call (needs the branch deployed: add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` to the VPS env file, run `npm run db:push` against production, create the webhook for `payment.captured` at `https://api.tendril.co.in/api/payments/webhook`, then pay and close the tab before confirming); the out-of-credits button path in chat; live keys. Live mode needs account activation (KYC, bank, a website with Terms, Privacy and Refund pages, so L1.4 comes first) and international cards stay off unless requested. Docs updated: `api-reference.md`, `architecture.md`, `codebase-walkthrough.md`, `backend/.env.example`.
- L1.2 **"You only pay for work that lands"** surfaced in the product: show "free retry" on repair rounds and failed runs in the credit history and on the plan-approval cost hint; this is the direct answer to the #1 complaint. Mostly copy + ledger labels, since the charging rule already exists.
- L1.3 **Recalibrate the cost estimate** from real builds (the current 3–7 credits/screen came from 3 builds). Check the margin against 20+ real runs: it is `CREDIT_MARGIN`, default **4×** in `credits.service.ts` (the roadmap said 2–3×; the code comment says 4× also pays for absorbed repairs at ~30% of build cost). Confirm that 30% figure from L0.6 before pricing packs.
- L1.4 **Legal + support pages** for Tendril: Terms, Privacy, Refund policy (credits don't expire; refunds only on payment errors), support email, a "report a problem" link in the account menu. Required by Razorpay's onboarding too.
  **Built 2026-12-10 (uncommitted), wording not reviewed by a lawyer:** `/terms`, `/privacy`, `/refund` pages, a shared footer (Privacy, Terms, Refunds, Support) and "Report a problem" in the account menu, all using `support@tendril.co.in` and the operator "Pranav Bakale" (sole proprietor, India; both set in `frontend/lib/site.ts`). Refund rule chosen: only payment errors (charged without credits, charged twice); bought credits are otherwise non-refundable. **Still needed (you):** make `support@tendril.co.in` a working mailbox (forwarding or Resend/Zoho) before Razorpay reviews the site; check the operator name matches your KYC; read the three pages and have them reviewed before going live. The privacy page names the processors we use (AI providers, Supabase, Vercel, Razorpay, GitHub/Expo, ImageKit, Sentry); update it when one changes. It promises deleting an account by email; there is no self-serve delete yet.
- L1.5 **Abuse limits**: signup free credits (30) are the free tier. A signup limiter exists (`auth.controller.ts`); add a disposable-email block and require email confirmation before free credits are granted. Concurrent runs are already bounded: one per project, and `creditShortfall` holds back each running run's minimum across projects, so no new cap is needed.

**Launch recommendation: launch after L1, with Phase V done first** (a paid launch on a dev tunnel or an unstable host is not a launch). At that point every claim in the pitch is already true in the product (verified code, free retries, real backend, phone QR, versions, export, build/publish/OTA). Call it a public beta with "Android + web + OTA; iOS submission guided". L2 and L3 are what you build while real users tell you what hurts. Launching before L1 means you can't charge, so don't.

### Phase L2: Close the "does it actually work" gap (≈2 weeks) — v1.1
Goal: the verified story extends from "code compiles and renders" to "it works on the phone". Pain #2, #3, #5, #10.
- L2.1 **Runtime error capture**: the preview runtime and the hosted device bundle report uncaught errors and red-screen messages to the backend (project-scoped, rate-limited, deduped); show them in the workspace. The preview side already has an `onError` bridge in `app-preview.tsx`; the new work is the device bundle and persisting events. Decision needed **(you)**: the error hook goes in a compiler-owned file, so either only the device-preview export includes it, or every export does (which later becomes L4.5 crash reports for published apps). Recommendation: preview-only now, keep it out of store builds.
- L2.2 **"Fix this error" button**: sends the captured error, stack, and the file/line to the existing fast-router/repair path as a normal verified change. Repair rounds stay free; a fix that doesn't pass the gates costs nothing. Add a loop guard: if the same error signature was "fixed" twice in a project, stop and say what was tried instead of calling the model a third time.
- L2.3 **Change summary on every edit**: after each run show "Changed: files / screens touched / not touched" (the ChangeSet already lists files), and flag files outside the request's scope. The scope check is new: the fast router knows which screen an edit targets, so a ChangeSet touching other screens' files gets a warning (not a block, since shared components are legitimate). One-tap "Undo this change" (version restore, already built).
- L2.4 **Store-readiness rules for real rejection causes**, in `shared/app-project/store-readiness.ts`, as warnings that become submit blockers where they are certain:
  - app has accounts but no delete-account screen/endpoint (Apple 5.1.1(v)) → block
  - dead buttons/stub handlers: static scan for `onPress={() => {}}` and empty handlers, plus the render gate's clicked-button results (2.1) → warn
  - permissions declared but unused, and the reverse
  - privacy-manifest required-reason APIs for plugins in use
  - UGC without report/block (1.2) → warn
- L2.5 **Delete-account and password reset for generated apps**: `connectedAuthHook` (`auth-layer.ts`) only has sign-in/up/out. Add `deleteAccount()` (real Auth + data deletion, cascade by owner) and `resetPassword(email)`, update `AUTH_DESCRIPTION` so the coder builds the screens, and add the app-runtime routes. Local-only apps need nothing. If social login is ever added to generated apps, Sign in with Apple (4.8) comes with it.
- L2.6 **Guided iOS signing**: replace the manual `eas credentials` note with the ASC-key flow (deferred item in B3). Only do this when you have an Apple account.

Exit: break an app on purpose, capture the error on the phone, click Fix, get it free and verified.

### Phase L3: Security + quality moat (≈2 weeks) — v1.2
Goal: marketing proof against credit-burn and "vibe-coded apps leak data". Pain #7, #9.
- L3.1 **Secret scan gate** in the policy gate: block string literals that look like live keys (sk_live, service-role JWT, AWS, private keys) and `process.env` secrets in client code. Add test fixtures. Prompt already forbids; this enforces.
- L3.2 **Publish-time security report**: for connected apps, list each collection's access rule, flag any `public`/missing rule on a collection with an owner field, and flag unauthenticated write rules. Shown before Publish and Submit; non-blocking except for the clear-cut cases.
- L3.3 **Eval program**: widen fixtures beyond `notes` (decide the open question in `verified-code-pending.md` §4: add hand-written `notes`-style fixtures plus decomposed `clearlist`/`rhythm`), promote the most frequent `tsc` warning codes to errors, track first-pass and verified-commit rates per release, and publish the numbers.
- L3.4 **Cross-screen flows (cheap regression)**: the render gate already mounts and clicks per screen, so what's missing is flows across screens. Generate a few flows from the manifest (sign up → main tab renders; create a record → it appears in the list) and run them in the same jsdom gate on every change. Note the in-memory backend drops access rules, so these flows can't test "who may see what"; that stays with L3.2. No emulator.

### Phase L4: Generated-app power (≈4–6 weeks, order by user demand) — v1.3+
From roadmap Phase C; each is large and optional for launch. Pain #13.
- L4.1 **Push notifications**: token storage + send service in `app-runtime`; remove "push notifications" from the router/prompt "can't do" list when it lands.
- L4.2 **Payments pattern** (RevenueCat first for in-app purchase because Apple requires IAP for digital goods; Stripe only for physical goods/web).
- L4.3 **Maps and camera** packages into `ALLOWED_PACKAGES` with type bundle, preview shims, permission texts, and policy-gate coverage. Check Expo Go compatibility per package.
- L4.4 **Built-in AI/image APIs** for generated apps, metered through credits.
- L4.5 **Creator analytics + crash reports** from published apps.
- L4.6 **OTA rollback**, **import any Expo Router repo**, **AI-generated icon**.

## 4. Pitch the research supports (use after L1/L2)
- "Failed fixes are free." (already true, make it visible)
- "Every change is checked before you see it: compile, types, render, clicks." (true)
- "Test it on your own phone with one scan, and it updates live." (true)
- "Your code is yours: GitHub, ZIP, self-host." (true)
- After L2: "When something breaks on your phone, one tap fixes it, free."
- After L3: "Security checked before you publish."
Don't claim: automated testing, one-click App Store, payments, push, until they exist.

## 5. Risks and open decisions
- **Razorpay account/KYC** can take days; start it now in parallel with L0 **(you)**.
- **First-pass rate (42% on one fixture)** is a cost problem as much as a quality one, because repair rounds are free to users but not to us. Measure cost per verified commit in L0.6 before setting the L1.3 margin.
- **Apple scrutiny of apps that run generated code (2.5.2)**: Tendril itself is a web/platform tool and exports real source, which is the right stance; keep "real source export" central.
- **Single-process agent runs**: a backend restart or deploy (a systemd/pm2 restart on the VPS) during a build fails the run and the user must click Retry (chosen deliberately, 2026-12-03). Fine at beta scale; revisit if deploys during builds become common.
- **Docs sync** (CLAUDE.md): each item updates `architecture.md`, `codebase-walkthrough.md`, `api-reference.md` as applicable.
- Estimates are rough and exclude time waiting on accounts (Razorpay, Apple, Google Play).

## 6. Suggested order of work
1. L0.1–L0.7 (config, verification, monitoring; mostly your accounts)
2. Optional free closed beta (10–30 invited users) while L1 is built
3. Phase V (VPS) together with you; it must finish before L1.1's webhook goes live and before the launch
4. L1.1 → L1.5 (start Razorpay KYC on day 1)
5. **Launch (public paid beta)**
6. L2.5 → L2.1 → L2.2 → L2.3 → L2.4 (L2.5 first: an app with accounts and no delete-account is rejected by Apple, and L2.4's check needs it to exist)
7. L3.1 → L3.2 → L3.3 → L3.4
8. L4 by demand
