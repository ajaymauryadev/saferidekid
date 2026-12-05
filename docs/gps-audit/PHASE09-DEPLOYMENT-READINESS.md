# Phase 09 — GPS production deployment readiness

**Checked:** 5 December 2026 (Asia/Calcutta). **Decision:** not ready for live GPS. This was a read-only deployment review plus an isolated local synthetic measurement. No deployment, live setting, credential, identity, or location was changed.

The final master prompt pack, final HTML simulation, and Premium UI/UX Blueprint required by `AGENTS.md` are absent from this checkout, as already recorded in Phase 00. No requirements were inferred from them. The working tree already contained extensive earlier-phase changes; Phase 09 added only the benchmark script and this report/progress entry.

## Production HTTPS and secure context

- `https://saferidekid-ui-one.vercel.app/` answered 200 over HTTPS with a trusted TLS connection. Browser GPS code checks `window.isSecureContext`; HTTPS is the required deployment scheme. A physical browser/device secure-context and permission result was not measured.
- `server.ts` refuses production `WEB_ORIGIN` values that are not HTTPS. Production session cookies are `Secure`, `HttpOnly`, `SameSite=Lax`, path `/`.
- A single-origin deployment must terminate TLS before the one Express process, preserve the browser Host and Origin, and route `/api` and `/socket.io/` including upgrade traffic to it. The current Render blueprint serves API only (`SERVE_WEB_DIST=false`).

## Current deployed build identifier

- Public HTML served `/assets/index-rUa2nWm8.js` during this check; the response carried Vercel request ID `bom1::rq7ql-1796459447142-5dcf59897233`. Neither is the app build identifier.
- The current checkout's Vite build ID is `0.1.0+<short git SHA>.<UTC build time>`; the checkout SHA was `61a592b`. It appears in the booking GPS diagnostic only when the diagnostic is enabled in a build. The served JS did not contain `Application build` or `0.1.0+`, so the deployed app build ID and source revision cannot be established from public assets. Record the exact ID from an enabled diagnostic or deployment artifact before cutover; do not equate the asset hash with the source revision.

## Vercel API and Socket.IO long-polling rewrites

- `vercel.json` rewrites `/api/live` to `https://saferidekid.onrender.com/socket.io/` and `/api/:path*` to `https://saferidekid.onrender.com/api/:path*`. Its Vercel build selects Socket.IO HTTP polling at `/api/live`; the single-origin build selects direct WebSocket at `/socket.io`.
- Public `GET /api/ready` and `GET /api/live?EIO=4&transport=polling` on the Vercel origin both returned **404 `text/plain` `Not Found`**. Direct `GET https://saferidekid.onrender.com/api/ready` also returned **404**. Thus the configured backend path is currently unusable. The responses alone do not identify whether the Render service, its hostname, or the deployed rewrite differs from the repository. Do not assume polling packets, cookie forwarding, or readiness work.
- Before release, verify the actual backend host and deployment ID, then require 200 JSON from both direct and proxied `/api/ready`; require an Engine.IO open packet from proxied `/api/live?EIO=4&transport=polling`, an authenticated join acknowledgment, and a subsequent GPS update. The static transport tests do not exercise the hosted proxy.

## Session cookie forwarding and authentication

- The login response sets a host-only `sr_session`; browser requests to same-origin `/api` and `/api/live` should carry it. The server resolves its hashed token in MongoDB and checks expiry, revocation, active user, and auth version. Socket.IO authenticates the handshake cookie and rechecks before room join and event delivery.
- Hosted sign-in, cookie persistence across a proxied request, refresh, logout, and authenticated Socket.IO join are **unverified** because both public API paths returned 404. Test with a designated staging account and inspect only cookie attributes, status codes, and redacted request headers. Do not record cookie values.

## CSRF and trusted origin

- Writes require the exact configured `WEB_ORIGIN` and a session-bound `x-csrf-token`; production accepts no loopback exception. CORS allows that origin with credentials. The API checks exact allowed Host values; `server.ts` includes the configured web host, `RENDER_EXTERNAL_HOSTNAME`, and optional comma-separated `API_ALLOWED_HOSTS`.
- Android requires build-time `saferideApiBaseUrl=https://<api-host>/api` and `saferideWebOrigin=<exact WEB_ORIGIN>`. It sends that Origin and the CSRF header on writes, rejects redirects, and uses HTTPS. Its default `example.invalid` URL cannot operate. No credentials are embedded by this configuration.
- The public proxy's forwarded Host/Origin values are unverified. A 421 indicates Host rejection; a 403 indicates origin/CSRF rejection. Inspect an authorized staging request before changing the exact-host list.

## Direct WebSocket support for single-origin deployment

- `server.ts` attaches Socket.IO to the same HTTP server at `/socket.io`. The production web transport requests WebSocket directly. The local integration suite connected, joined a private room, delivered an accepted point, rejoined after reconnect, and rejected an unrelated viewer.
- Public HTTPS WebSocket upgrade through a production TLS edge was not exercised. Keep one backend instance: `tracking-events.ts` has process-local listeners and Socket.IO rooms. More replicas without measured need would lose cross-process fanout.

## MongoDB connectivity and indexes

- `/api/ready` returns 200 only when Mongoose is connected. `server.ts` retries failed connections every five seconds; the pool has maximum 10 connections. Production disables automatic index creation.
- `render.yaml` runs `node apps/api/dist/ensure-indexes.js` at build time. `TripLocation` declares unique `{businessId,kind,tripId}` and TTL `{expiresAt}` indexes. The index command creates declared indexes; it must connect to the intended replica set with a permitted database user. An isolated in-memory replica set supported the workload and focused tests.
- Live MongoDB connectivity, actual index state, replication/transaction capability, pool use, and backup state are **unverified**. The direct Render readiness URL returned 404, so it supplied no database signal. Before cutover, verify direct/proxied readiness and inspect index names/options against an authorized staging or production connection without exposing the URI.

## Tracking session expiry and retention

- Server lease defaults to 45 seconds (configurable 30–60 seconds), heartbeat target 15 seconds, accepted upload minimum 15 seconds, recent window 15 seconds, delayed window 60 seconds. Upload observations older than 60 seconds are rejected. An expired lease cannot accept a heartbeat or upload; the parent read becomes disabled. Heartbeats never refresh the observation timestamp.
- One latest-point document per duty has `expiresAt` set at start and accepted upload using the business `gpsRetentionDays` (default one day, bounded 1–365 days). MongoDB TTL deletion is asynchronous and is not an immediate privacy deletion guarantee. Auth sessions expire after seven days. There is no GPS history collection in this path.

## Server restart and reconnect behavior

- `SIGTERM`/`SIGINT` closes Socket.IO and the HTTP server and disconnects Mongoose. On restart, the API reconnects to MongoDB; session and lease records survive there. Socket clients must reconnect, reauthenticate and rejoin. The browser falls back to 20-second REST polling while socket join is unhealthy and reconciles every 60 seconds when joined. Android never resumes GPS automatically after process recreation; it revalidates identity and closes an orphaned publisher when possible.
- Existing tests cover socket reconnect and lease expiry, but a real host restart, rolling deployment, Vercel proxy reconnection, and Android rejoin were not measured. An interrupted driver stream should show lost/stale/expired state, not an invented live point.

## GPS ingestion latency

`node scripts/phase09-tracking-load.mjs` used a disposable in-memory MongoDB replica set, one API process, one active synthetic school run, one driver, five authorized synthetic parents, and three accepted points at 15.1-second intervals. API upload time from request start to response: **p50 48 ms, p95 54 ms, max 54 ms** (n=3). These small-sample local figures exclude phone GPS acquisition, radio, TLS, internet, proxy, and Atlas latency.

## Parent update latency

The same fixture delivered 15 authorized Socket.IO events: request start to parent event **p50 127 ms, p95 155 ms, max 155 ms**. Three authenticated REST reads after uploads were **p50 30 ms, p95 31 ms**. This is local WebSocket fanout, not deployed Vercel polling or two-phone end-to-end latency. The product's earliest accepted upload interval is 15 seconds; a fresh parent map cannot promise a shorter physical update cadence. Set and approve a measurable live-service availability and end-to-end latency target, then test it on two consenting phones.

## Tile provider and reverse geocoder availability

- One HEAD check of `https://tile.openstreetmap.org/0/0/0.png` returned 200 `image/png`. This checks a single tile at one instant, not coverage, uptime, or production suitability. The UI includes attribution and a tile-failure fallback. OSMF's [tile policy](https://operations.osmfoundation.org/policies/tiles/) says service is best effort with no SLA and warns access may be withdrawn; avoid bulk tests.
- Reverse lookup is optional. It requires a configured HTTPS `REVERSE_GEOCODER_URL`, uses a six-second timeout and a one-second gate, and falls back to typed landmark entry. This checkout's local `.env` has no reverse URL, and the live setting/provider response is unknown. No provider availability or rural address accuracy is claimed.

## Hosting cold starts and resource usage

- The committed `render.yaml` selects `plan: free` with one API service. Render's [Free plan documentation](https://render.com/docs/free) says it spins down after 15 minutes without inbound traffic and may take about one minute to resume; it may restart a free instance. Active inbound WebSocket messages can defer suspension, but that does not establish continuous availability between duties. The current direct API URL returned 404, so an actual cold-start duration and Render CPU/memory telemetry could not be measured.
- The isolated workload used **112 MiB process RSS**, **578 ms user CPU**, and **31 ms system CPU** over 30.7 seconds. This is a local process measurement, not a Render capacity or availability measurement.
- Current configured hosting does **not** satisfy a reliable live GPS availability gate: the public API paths fail now, and the free plan's suspension behavior can exceed the 15-second freshness window. After repairing the exact deployment configuration, use one always-on web service for backend (prefer one HTTPS origin serving built web and API if operationally suitable). Keep one instance until real capacity or availability measurements justify replicas and cross-process fanout is designed. No additional service or cache is proposed here.

## Exact deployment configuration to review

1. **Current split origin:** Vercel root builds shared plus web with `--mode vercel`; `vercel.json` rewrites `/api/live` and `/api/:path*` to the currently declared Render host. Render builds shared plus API, ensures indexes, starts `node apps/api/dist/server.js`, health-checks `/api/ready`, and sets `SERVE_WEB_DIST=false`, `NODE_ENV=production`, `WEB_ORIGIN=https://saferidekid-ui-one.vercel.app`. `MONGODB_URI` is a provider secret. Confirm the actual deployed host/build before using these values as truth.
2. **Recommended single-origin candidate:** one always-on Node 24 web instance; build `npm ci --include=dev && npm run build`, run `node apps/api/dist/ensure-indexes.js` against the intended replica set after staging validation, then start `node apps/api/dist/server.js`. Set `NODE_ENV=production`, `SERVE_WEB_DIST=true`, `WEB_ORIGIN=https://<canonical-host>`, `MONGODB_URI=<private replica-set URI>`, and provider-assigned `PORT`. Add only observed exact extra Host values to `API_ALLOWED_HOSTS`. Route `/api`, `/socket.io/` and WebSocket upgrades to that same process. Set Android Gradle API base URL and web origin to the actual HTTPS values. Keep optional reverse geocoder disabled until a suitable provider is approved. This is a configuration recommendation, not a deployment change.
3. For either topology, record the Git SHA, exact app build ID, frontend asset name, backend release ID, Node version, canonical origin, upstream host, index-command result, deployment time, and redacted health/latency results. Keep secrets in provider settings; never commit credentials or actual location fixtures.

## Rollback requirements

1. Preserve the last known working frontend and API deployment IDs and exact environment/configuration snapshot before cutover. Keep the existing MongoDB database and a tested backup; do not reset, reseed, or drop indexes during rollback.
2. Roll back frontend rewrites and assets **together** with the compatible API release. For single-origin, restore the previous one-process release and its matching `WEB_ORIGIN`, Host, TLS and Android API-origin configuration. Restore the prior backend before directing clients to it; avoid a frontend/backend mismatch in tracking session or Socket.IO paths.
3. Recheck direct and browser-origin `/api/ready`, login/cookie refresh, CSRF-protected write, private socket join and accepted synthetic GPS update after rollback. Check a real consenting device separately before declaring live tracking restored. A server restart disconnects sockets; clients rejoin, and drivers may need to reauthorize sharing if their lease expired.
4. If indexes or schemas changed, assess database compatibility before rollback. The Phase 09 work makes no schema or index change. Keep database backup restore as a separate last-resort operation with an explicit data-loss decision and recovery point.

## Verification performed

- Shared and API builds passed. Focused tracking, transport, and cache suites passed: **3 files, 18 tests**.
- Isolated benchmark completed as described above. One public HTTPS page and one tile responded; configured live API and polling paths failed with 404.
- Physical Android/parent devices, live sign-in, proxy forwarding, WebSocket upgrade, host cold-start timing, Atlas connectivity/indexes, and provider resource metrics remain unverified. The phase stops at deployment readiness; no live change was made.
