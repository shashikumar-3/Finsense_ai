# FinSense remediation verification â€” 30 December 2026

Verdict: NOT READY FOR DEPLOYMENT. No commits, pushes, deployment, production credential changes, database migrations, or production financial-record writes were performed.

## Implemented

- Separate public marketing component and authenticated application layout. `/` and `/home` are public; `/app` is protected. Legacy dashboard URLs remain compatible. Public navigation contains Home, Features, How it works, About, Sign in, Get started, with no research-dashboard link or workspace sidebar.
- Dashboard cache failures no longer prevent provider requests. Independent stock requests settle separately; optional store statistics do not block rendering. Fresh cache reuse reduces duplicate calls. Missing values remain unavailable, not zero. Refresh has a bounded timeout and releases its busy state. News ingestion rejects quote pages masquerading as articles. Signal bars render RSI and attention on a shared 0â€“100 scale.
- Profile editing validates supported fields and updates the verified user's profile through authenticated Supabase PostgREST. Unsupported inferred profile attributes were removed. Real-account persistence was not tested by modifying a production account.
- Supabase authenticator enrollment, verification, cancellation, removal and other-session revocation are implemented. Removal verifies the selected factor even if another enrollment is pending. Client and API assurance guards reject sessions that have not completed enrolled MFA. Device history is not fabricated.
- Persistent Python workers replace per-request interpreter startup. Request-local stage timings, cancellation, bounded queues, genuine Gemini streaming, transient-error retries, incomplete-stream detection and a validated correction attempt are implemented. Conversation history is isolated by user and stock in session storage. Embedding cache writes are atomic; existing Chroma data is preserved.
- Answer checks cover missing company evidence, conditional macro exposure, internal score leakage, and named financial metric conversions into Indian currency units. Reporting timestamps are formatted as dates. Exact calculated crore conversions are supplied to the model.
- Docker now includes the working pandas-ta dependency on a compatible Python runtime, runs as a non-root user, and provides a writable Numba cache. Durable Chroma and embedding-cache paths can be configured.

## Root causes confirmed

1. Public and authenticated routing/layout concerns were mixed.
2. Dashboard loading coupled cache/statistics failures to otherwise usable provider data; repeated navigation amplified provider requests. Its chart container and plotted series were incompatible.
3. Profile presentation included unsupported metrics without a reliable source or editable persistence path.
4. Security settings were placeholders rather than actual Supabase operations.
5. Interpreter/import/database startup was repeated per chat request; retrieval and provider work included avoidable sequential overhead.
6. Provider errors and incomplete generation required bounded handling; answer validation both missed factual mistakes and rejected some explicit missing-evidence statements.
7. Docker lacked a technical-analysis dependency present locally, and its earlier Python version was incompatible with that dependency.

## Verification evidence

- Frontend: 30 files, 111 tests passed (`frontend-test-results.txt`). Includes routing, dashboard provider failures, profile ownership/validation, security controls, MFA fail-closed behavior, chat authentication/history and streaming.
- Backend: 79 tests passed (`backend-test-results.txt`).
- Python: 175 tests passed after the named-metric conversion refinement (`python-test-results.txt`). The company-evidence subset was then rerun: 28 tests passed, including additional missing-evidence and scenario-language assertions.
- Frontend production build succeeded in 29.74 seconds (`build-results.txt`).
- ESLint: zero errors, three warnings (`remediation-lint-results.txt`).
- npm dependency audits: zero reported vulnerabilities for backend production dependencies and frontend dependency tree.
- API smoke checks passed on 30 December.
- Docker image builds succeeded. A dummy-credential container returned backend `ok` and RAG `ok`; synthetic RSI calculation passed. The final image (`sha256:32dac6742ce12f489b386bf5ee811c2f444b165bb6cf41b6bbedc77de247e95f`) ran all 175 Python tests with network disabled in 2.014 seconds. Empty container Chroma count is expected: no production collection or secrets were copied in. Temporary verification containers were stopped.
- Browser: public navigation inspected; no sidebar or Market overview on `/`. On signed-out `localhost:4173`, `/app` redirected to `/login`; login and signup forms rendered their existing Google actions. Earlier read-only workspace inspection showed four real stock records, sector allocation and an existing 126-record, 3,072-dimensional collection. No claim of live profile/MFA mutation testing is made.
- Mobile screenshot: `home-mobile-verification.jpg`. Desktop screenshot attempts timed out in browser tooling; no successful desktop screenshot is claimed. Browser automation emitted a CSP unsafe-eval error; production CSP was not weakened to accommodate the automation extension.

## Chatbot measurements and limits

`rag-startup-benchmark.json`: cold process stats requests 5,457 / 5,557 / 6,583 ms; warm worker requests 20 / 13 / 9 ms. This isolates startup overhead, not model generation speed.

Earlier same-question CAGR baseline: 15,815 ms. The latest complete ten-question run recorded CAGR 10,568 ms, with first generated content at 9,675 ms. This is a single-query comparison with provider variability, not a statistically controlled end-to-end benchmark.

The complete run in `chatbot-evaluation.json` produced nine Gemini responses and one appropriate clarification. Recorded-answer contract checks passed 10/10 (`chatbot-contract-results.json`). These are narrow checks for calculations, citations, context and limitations; they are not independent verification of every factual claim. Subsequent stricter checks caught incorrect crore conversions and unsupported currency exposure. The final targeted outlook checks both returned validated Gemini answers: 21,672 ms / 10,207 ms total, with first content at 13,816 ms / 3,890 ms. They demonstrate recovery after the fixes but also substantial provider variability. Earlier rejected attempts must not be concealed by the final two successes. No claim of broad model-quality parity or consistently subsecond AI responses is justified.

## Remaining deployment gates

- Owner authorization and isolated-database validation of `supabase/pending/20261229000000_enforce_enrolled_mfa.sql`. Direct database access must enforce MFA as well as the frontend/API. The policy has NOT been applied to MAIN.
- Authorized isolated accounts/fixtures for end-to-end Google OAuth, MFA enrollment/removal, profile persistence across re-login and cross-user RLS tests. Production users were not modified to obtain a passing test.
- Durable deployment storage for the existing Chroma collection and embedding cache. The current free Render configuration does not provision a persistent disk; code supports mount paths but no paid service was provisioned.
- Operator-approved privacy/terms details and retention/contact information. Existing policy pages explicitly disclose the missing launch information.
- Live model responses remain probabilistic and require ongoing quality monitoring. Final targeted checks passed twice; broader quality parity is not established. Validation deliberately rejects unsupported answers rather than silently accepting them.

## Main implementation files

Frontend: `client/src/App.jsx`, `pages/PublicHomePage.jsx`, `pages/PolicyPage.jsx`, `pages/DashboardPage.jsx`, `pages/ProfilePage.jsx`, `pages/StockDetailPage.jsx`, `components/AppShell.jsx`, `components/Charts.jsx`, `components/ProfileEditor.jsx`, `components/SecuritySettings.jsx`, `components/MfaBoundary.jsx`, `context/AuthContext.jsx`, `api/profileApi.js`, `api/agentApi.js`, `api/intelligenceApi.js`, `lib/conversationHistory.js` and associated tests (paths after the first are relative to `client/src`).

Backend/RAG: `server/server.js`, `server/ragWorker.js`, `server/mfaPolicy.js`, `Rag_model/pipeline/{worker,telemetry,rag_service,embed_store,retrieve}.py`, `Rag_model/llm/{finrobot_agent,question_understanding}.py`, `Rag_model/analysis/strength_analyzer.py`, `Rag_model/news/{article_quality,fetch_news,news_processor}.py` and regression tests.

Configuration/evaluation: `Dockerfile`, `Rag_model/requirements.txt`, `render.yaml`, `package-lock.json`, `scripts/{evaluate-chatbot,check-chatbot-evaluation,benchmark-rag-startup}.js`, staged MFA SQL and result artifacts. Other working-tree design edits predated portions of this remediation and were preserved.

## Portfolio intelligence and dashboard follow-up â€” 30 December 2026

### Root causes addressed

- Portfolio sector cards relied on page-local cached metadata and converted both lookup failures and unclassified companies into `Unknown`. The main stock intelligence pipeline already held sector records, but the portfolio did not reuse its refresh path.
- Behaviour findings were mostly ledger-count observations. They did not calculate sector exposure, and the analyzer could overstate a pattern from small samples.
- Portfolio insights accepted client-projected analysis figures as inputs. This allowed the explanation to describe calculations that were not independently recomputed for the authenticated portfolio.
- The dashboard signal plot used bar elements for two continuous 0â€“100 series, and dashboard content had uneven spacing and chart proportions.

### Changes implemented

- Added a shared server company-metadata resolver backed by the existing RAG stock document service. It normalizes NSE symbols and sector aliases, checks cached records first, refreshes missing or stale sector data, coalesces concurrent symbol lookups, and distinguishes available, confirmed unknown, stale, and temporary provider failure states.
- Portfolio UI sector lookup now uses canonical symbols and the shared metadata endpoint. Allocation is market-value weighted. Confirmed unknown and temporary metadata failure are separate groups; missing prices withhold the complete allocation. Largest-sector and concentration warnings use confirmed sectors only. Equivalent provider labels are normalized before grouping.
- Backend portfolio insights now fetch authorized holdings, obtain current compatible quotes and shared metadata, and calculate stock/sector weights, cost basis, realised and unrealised ledger P&L, missing quotes, and concentration on the server. Browser-supplied summary figures are not used as the analysis source. AI output is checked against computed evidence; unsupported numerical claims use the deterministic evidence-grounded explanation. Existing Gemini model selection is unchanged. Concurrent identical generation requests are coalesced, and the insight cache is keyed by user, portfolio, and computed facts.
- Behaviour analysis now reports sector exposure from the same metadata and compatible current quote inputs, ledger-sourced realised P&L by currency, purchase flows by month/quarter, and current stock concentration. FIFO duration matching remains separate from the existing weighted-average accounting. Short-exit findings require at least five completed sale matches and three short episodes; activity-change findings require at least twelve transactions across ninety days. Insufficient histories return an explicit data-quality finding. Duplicate recurring-purchase observations are suppressed when a stronger regular-interval observation exists.
- Dashboard signal visualization now uses two readable line series on a shared 0â€“100 axis. Sector labels use the same alias normalization. Dashboard intro, chart grid, whitespace, and responsive breakpoints were refined. Behaviour cards now show concentration coverage, supported sector concentration, and ledger realised P&L.
- Adjusted the StocksPage hydration regression to wait for its asynchronous request while preserving the exact one-request assertion; this removed a full-suite timing race.

### Verification

- Frontend: `npm test -- --run` â€” 30 files, 113 tests passed.
- Backend: `node --test server/*.test.js` â€” 87 tests passed.
- Python/RAG: `Rag_model/venv/Scripts/python.exe -m unittest discover -s Rag_model -t . -p 'test_*.py' -q` â€” 175 tests passed.
- ESLint: 0 errors, 3 warnings (AuthContext fast-refresh export, unused `start` test argument, and existing StocksPage ref cleanup warning).
- Production frontend build: passed; 34.03 seconds in the final run.
- Focused portfolio/behaviour/metadata/insight regression set: 19 tests passed.
- No browser session or Docker operation was performed in this follow-up, per the user's instruction.

### Performance evidence and limits

Portfolio insight work now coalesces identical Gemini generation, reuses shared metadata and short-lived quote/history caches, and runs quote plus metadata retrieval in parallel. A same-account before/after end-to-end Gemini latency comparison was not run: no isolated authorized portfolio fixture was provided, and production user data was not used. Therefore no numeric portfolio-insight latency improvement is claimed. The existing cache/startup and chatbot measurements recorded earlier in this file describe different requests and are not presented as portfolio-insight measurements.

## Deployment attempt — 1 January 2027

- Preserved the existing working tree; no GitHub push, schema change, paid resource, or production data write.
- Render/Cloudflare credentials were not available in the process, User/Machine environment, or project environment-file key inventory. Requested only their local storage location.
- Existing frontend https://finsense-ai.pages.dev returned HTTP 522 for /, /login, /signup, and /app. No production deployment success claimed.
- Existing production Docker image verified: Python 3.13.18, ChromaDB 1.5.9, pandas/numpy/pandas-ta/yfinance imports successful.
- Started isolated local container finsense-deploy-check with existing environment and production mode, port 10000, exact Pages CORS origin.
- Local HTTP checks: / 200; /api/health 200; NSE search TCS 200; unauthenticated chatbot 401; restart / 200.
- Fresh Chroma initially empty. TCS intelligence load 200 (18.446 seconds) created one record with Gemini embedding dimension 3072. Semantic query returned TCS.NS, score 0.452085. Existing local Chroma directory not mounted or modified.
- MAIN Supabase Auth settings returned 200 and Google provider enabled. OAuth redirect allowlist/login completion not verified without dashboard access and a user login.
- Python respond subprocess returned valid JSON with response; this alone does not certify AI quality, streaming, or deployed chatbot functionality.
- Render free-plan filesystem remains ephemeral: the fresh-container test demonstrates on-demand stock reconstruction, not durable preservation of arbitrary uploaded knowledge.
- Deployment remains blocked on access to Render and Cloudflare. Backend production URL is not yet identified. No duplicate services/projects created.

## Local performance remediation — 1 January 2027

No push, deployment, production configuration or database changes in this pass.

Confirmed root cause: non-chat RAG commands spawned and reimported Python/pandas/ChromaDB on every request, including cached-only stock analysis. Replaced subprocess-per-call with existing bounded reusable RagWorker. Added a bounded 100-entry, 10-second read-result cache and identical-request coalescing; explicit refresh bypasses/invalidates it. Original financial timestamps and payloads retained. Added opt-in PERFORMANCE_LOGGING request IDs, route templates, total/queue/worker/Python timings without query contents or credentials. Quote rendering no longer waits for chart completion.

Matched local HTTP benchmark against HEAD (same TCS cached-only request, same machine/data): baseline first 12562 ms, second 7549 ms; modified first 9567 ms, next 12 and 6 ms. Five concurrent cache hits: 35 ms total, identical payloads. Evidence: tmp/performance-before.json and tmp/performance-measured.json. These are local observations, not measured Render improvements. Separate process benchmark: fresh subprocess 11245/4204 ms; reused worker 3734/12 ms.

Verification: backend 91/91, frontend 113/113 (30 files), Python 175/175. Frontend build succeeded in 50.38 seconds. Existing worker tests cover reuse, request IDs, cancellation, timeout and recovery. Syntax and whitespace checks passed.

Remaining measurement/engineering scope: full authenticated navigation/chatbot timings, live cold-start comparison, per-provider and Supabase query attribution, long-running data-worker queue contention and free-tier memory with both chat/data workers active; independent fundamentals/news refresh and frontend navigation caching. No claim of complete production optimization or deployment readiness from these local changes.

## Remaining-bottleneck follow-up — local only

Deferred market/technical/LLM imports in rag_service and scanner/news imports in build_documents. Cached reads no longer eagerly import provider modules. Added a fresh-interpreter regression test asserting worker import does not load pandas, ChromaDB or the financial agent. Stock detail first-load analysis now requests market/technical evidence without news, renders it, then requests news separately. Existing worker reuse, TTL cache and quote/chart rendering improvements preserved.

Measured fresh worker cached TCS read: 3272 ms; warm reads 8/11 ms. Prior comparable worker measurement was 3734 ms first, 12 ms warm (about 12% first-request reduction; single-run measurements, not statistical proof). The earlier 9567 ms HTTP number includes server/directory overhead and is not directly comparable. Ten concurrent cached reads completed in 203 ms with identical responses; maximum worker queue wait 188 ms. Windows worker process-tree RSS 109 MiB and private memory 302 MiB across three processes. Initial launcher-only 4 MiB measurement was invalid for total worker memory and is not used. This does not establish Linux/free-tier combined chat/data-worker capacity.

Tests rerun: backend 91 passed; frontend 113 passed in 30 files; Python 176 passed. Production build passed (see followup-build.log). Existing worker regression tests cover timeout/cancellation recovery. No production changes, pushes or deployments.

Unfinished: authenticated success-path integration and chatbot quality/latency evaluation (no isolated authorized test session available); combined chat/data worker Linux memory and long-provider queue contention; full cold HTTP/page benchmark after lazy imports; cancellation and stale-response isolation across rapid frontend navigation; deeper independent news/technical endpoint separation and provider timings. Authentication rejection tests passed but do not substitute for authenticated integration tests. No database or RLS changes.

## Final performance and reliability validation — 1 January 2027

Measured live public homepage in headless Chromium: cold navigation 9,607 ms; warm reload 890 ms. Eleven completed network requests on both loads; no API calls from the public home. The cold result includes platform/network cold-start and must not be attributed solely to app code. OAuth button initiated Supabase OAuth (HTTP 302), but the returned URL did not contain the production redirect; this reproduces the existing MAIN Supabase redirect configuration issue. No login completed.

Local final regression run: backend 91 passed, frontend 113 passed (30 files), Python 176 passed; Vite production build succeeded (21.54 s). Docker available; no full combined Linux container benchmark executed in this pass.

Requested authenticated stock/portfolio/planner/chat success-path tests could not be run without a safe isolated test user/session. No production account or user record was used. Chat answer quality and stream token behavior were not benchmarked end to end. Existing tests check auth rejection and worker streaming/cancellation but do not prove authenticated feature success.

Known release blockers: MAIN Supabase Site URL/redirect still sends Google OAuth to localhost; 9.6-second cold public navigation; authenticated workflows/chat quality not end-to-end validated; combined Linux memory and cold/warm stock-page loading not measured. Recommendation: NO-GO until redirect settings and authenticated smoke tests are complete, and cold-start impact has an accepted mitigation or documented UX expectation.

## Final blocker validation rerun — 1 January 2027

The lazy import code was inspected. Worker module import excludes pandas, ChromaDB and LLM agent; lazy service wrappers import implementations when called. The startup regression passed in the Python suite (176 tests). Existing RagWorker handles timeout, cancellation, worker exit and restart; backend suite passed 91. Local cached TCS process benchmark: one-shot Python 3133 ms, reusable worker first 2332 ms, warm 14 ms.

Final local checks: backend 91/91; frontend 113/113, 30 files; Python 176/176; Vite build passed in 14.79 seconds; lint 0 errors/3 existing warnings. Docker production image build completed successfully. No production mutations.

OAuth flow from the live login button issues a Supabase authorize request with redirect_to=https://finsense-ai.pages.dev and Supabase responds 302 to Google. This proves frontend intent and provider handoff only. It does not reveal the Auth redirect allowlist/Site URL or prove callback completion. MAIN Supabase dashboard configuration and a full user callback remain external validation.

Authenticated success paths (stock page requires login, portfolio CRUD/insights, planner, chatbot stream/quality, cross-user RLS) remain UNTESTED. No test identities/credentials were configured; no production user was used. RLS enforcement remains covered only by existing code/tests/rejection checks and was not end-to-end validated.

A latest Chromium stock-page timing attempt is invalid: Playwright request timing values used page-relative timestamps against epoch values and yielded negative request timings; the page navigated unauthenticated to /login. Do not report those values as stock-page benchmarks. Prior valid public homepage timing is cold 9607 ms, warm 890 ms. No valid authenticated cold/warm stock page measurement.

Final recommendation: NO-GO. Required blockers: validate Supabase Site URL/allowlist and callback in MAIN project; provide isolated test users (including second user) and safely run authenticated flows/RLS checks; valid authenticated stock-page plus chatbot benchmark/stream-quality checks; combined Linux Docker memory and slow-provider queue tests. Account shashikumar9731p@gmail.com was not modified or removed; deleting an account does not fix OAuth allowlist configuration.

## OAuth redirect trace — 1 January 2027

Chromium captured the production button request. Supabase authorize request targets `https://rqeokdznshryodmjipid.supabase.co/auth/v1/authorize` with provider=google, `redirect_to=https://finsense-ai.pages.dev`, and PKCE. Supabase returned HTTP 302 to accounts.google.com. Google's `redirect_uri` parameter decodes to `https://rqeokdznshryodmjipid.supabase.co/auth/v1/callback`. PKCE challenge and provider secret omitted.

Application config uses PKCE, `detectSessionInUrl`, persistent session and auto-refresh. `onAuthStateChange` and `getSession` restore sessions. The requested redirect target matches Pages production origin. The redirect to localhost therefore occurs after the provider handoff: Supabase MAIN Auth URL Configuration has an incorrect Site URL and/or excludes the requested redirect, causing fallback to Site URL. Supabase's public settings endpoint does not expose the redirect allowlist, so dashboard inspection is required to distinguish those values. Google is enabled; existing Google Cloud authorized-origin/URI values were not accessible from Supabase API.

Manual settings: Supabase Dashboard ? MAIN project `rqeokdznshryodmjipid` ? Authentication ? URL Configuration. Set Site URL to `https://finsense-ai.pages.dev`; add exact redirect URL `https://finsense-ai.pages.dev` (add `https://finsense-ai.pages.dev/**` only if redirecting to nested paths). Google Cloud Console ? APIs & Services ? Credentials ? existing Web OAuth client configured in Supabase: Authorized JavaScript origins `https://finsense-ai.pages.dev`; Authorized redirect URI `https://rqeokdznshryodmjipid.supabase.co/auth/v1/callback`. Preserve existing client ID and secret.

Application-side redirect already matches production. No auth code or provider secrets changed. A user must complete one sign-in after dashboard settings are saved to validate callback, session persistence and logout. The account `shashikumar9731p@gmail.com` was not read, modified or deleted. No push or deployment.

## Login-to-dashboard response repair - 1 January 2027

### Reproduced live bottleneck

- Browser Network capture at https://finsense-ai.pages.dev/app showed the overview's four stock-intelligence calls and /api/intelligence/store failing as ERR_FAILED with missing CORS response headers.
- Production API timing samples: /api/health 17,720 ms and returned the old response containing RAG store stats; /api/intelligence/store 17,978 ms; cached batch read for four symbols 18,026 ms. Render logs show repeated store-inspection timeout errors and service instance restarts.
- Warm public endpoints were substantially quicker: NSE directory (limit 5) 144 ms and 373 ms on repeat; market overview 1,943 ms. These responses contained actual directory/index payloads.
- Root causes: production /api/health synchronously queued a Chroma stats command on the single RAG worker, and the dashboard also requested optional store statistics at login while requesting per-symbol cached and fresh intelligence independently. Empty ephemeral Chroma storage made all four initial reads misses; the page kept its chart in loading state until fresh calls finished.

### Fixes implemented

- /api/health is a lightweight backend liveness response and never starts or queues Python/RAG work. Render's health probe now targets /api/health.
- Dashboard renders its structure immediately and loads NSE index quotes independently with a bounded 12-second timeout. Market data has an explicit as-of time and unavailable state.
- Dashboard no longer calls the optional Chroma stats endpoint on login. It performs one bounded batch cache read, shows session-cached research immediately for up to 15 minutes with an updating status, then refreshes only missing or older-than-five-minute records sequentially through the existing single worker. First provider failure stops repeated queued work and gives an explicit retry action.
- RAG loading, market index loading and dashboard UI no longer gate each other. The signal empty state says research is refreshing in the background.
- Added regression coverage for fast dashboard index presentation while RAG is still pending, cache-miss recovery, provider failure/retry, and liveness independence from RAG.

### Verification for this repair

- Focused dashboard regression: 3/3 passed.
- Backend suite: 92/92 passed.
- Python/RAG suite: 176/176 passed.
- Frontend suite: 114/114 passed before the final hook-ref-only cleanup; focused tests passed after behavior changes. Full suite is rerun for the release below.
- Frontend build passed (Vite 56.87 seconds; 2,753 modules). ESLint passed with zero errors and three pre-existing warnings after removing the new dashboard hook warning.
- Root smoke tests passed. Docker image built as finsense-ai:release; an isolated local container returned /api/health HTTP 200 and NSE directory HTTP 200. The container was stopped afterward.
- This local change is not yet in production. Live timings above are the baseline, not post-deployment measurements.
## Final login performance release checks - 1 January 2027

- Final full frontend suite: 30 files, 114 tests passed.
- Final backend suite: 92 tests passed.
- Final Python/RAG suite: 176 tests passed.
- Final frontend production build passed in 57.58 seconds; ESLint passed with 0 errors and 3 pre-existing warnings.
- Root smoke tests passed.
- Docker image build passed. Isolated container verified backend health and the existing Python worker/Chroma stats subprocess: health=ok; collection=stocks_collection; count=0 in the clean local image. No user data or production collection was copied or changed.
- The deployed production API had not yet received this local repair at the time these checks ran; post-deployment timing and browser confirmation remain to be recorded after authorized push/deploy.
## Authorized production push and Render verification - 1 January 2027

- Committed release: 701b4b08b01511a7792cde09f259eeb0ba985faa (Fix fast dashboard loading and lightweight health checks). Pushed to existing origin/main; no generated reports, provider-state data, credentials, production records, or migration files were included.
- Existing Render service finsense-ai-backend deployed this commit successfully (deployment dep-dcrj6c7lot8c73fa1el0 reached live). The service health check was set to /api/health; the configuration redeploy dep-dcrj7lflot8c73fa6h20 was still updating at the final check.
- Live production API results after code deploy: /api/health HTTP 200 in 571 ms; /api/stocks/nse?limit=5 HTTP 200 in 439 ms; /api/market-overview HTTP 200 in 3,529 ms. Requests returned X-Request-ID. /api/intelligence/store returned HTTP 200 in 13,032 ms and the collection reported 0 items in the current ephemeral Render container; this remains a RAG data persistence limitation, not an API success claim about indexed stocks.
- Measured health endpoint change: 17,720 ms before (old endpoint waited for RAG stats) to 571 ms after (new liveness endpoint), about 96.8% lower latency. Stock-directory warmed sample: 144-439 ms. Market overview: 1,943 ms before release and 3,529 ms after release; provider/cache variability means no improvement is claimed for that endpoint.
- Cloudflare Pages still served the old frontend bundle at the last check (DashboardPage-DV-1bE_P.js vs new local DashboardPage-C0lvy1iP.js). Browser MCP was paused and no Cloudflare API token was present in the deployment session. The frontend is therefore not yet live; post-deployment browser/login performance cannot be claimed.- Final post-configuration live check: /api/health HTTP 200 in 441 ms; NSE directory HTTP 200 in 175 ms; CORS preflight for https://finsense-ai.pages.dev returned HTTP 204 in 138 ms with the exact allowed-origin header. Request IDs were present. Render configuration deploy dep-dcrj7lflot8c73fa6h20 reached live at commit 701b4b08.