# Map coverage and operations — 9 December 2026

## Implementation and audit

- Booking, urgent pickup, and vehicle tracking share one MapLibre renderer. The staged build now uses a small road-and-place style over the same OpenFreeMap vector source. The renderer updates markers in place; a vehicle observation does not create a new map. Tap or drag selects a proposed pin. Pan, zoom, recenter, and GPS recenter do not confirm a booking point.
- The previous Leaflet components directly requested `tile.openstreetmap.org`, which is a community service with limited capacity. The urgent manual map previously had no initial viewport without GPS, so it rendered no map. It now starts at a clearly labelled regional overview, not a claimed user location.
- Public forward lookup checks verified local places first. Production external lookup requires `PLACE_SEARCH_URL`. Reverse lookup remains optional via `REVERSE_GEOCODER_URL`; a missing result never becomes a GPS fix. The existing booking distance adapter remains optional ORS and manual owner quotation. No route is guessed from straight-line distance.
- The Android driver app continues to enforce its consent, assignment, and freshness policy. It does not consume map tiles. There is no service worker or tile precache in `apps/web`; standard browser HTTP caching applies.
- Business-scoped `MapPlace` records support village/town/school/stop/landmark, Hindi and alternative names, postal code, coordinates, source, verification status and date. Owner CRUD is available on **More**. Coordinate edits reset verification to pending. Public map/search endpoints expose only verified records. Maps now show a short verified-place button list while vector tiles load; tapping a name only centers the map and never confirms a pickup. No fixed place coordinates were imported from the read-only HTML simulation.

## Coverage checks

The checked identities below come from OSM place nodes returned by Photon on 9 December 2026, with county/state/postal metadata checked against the intended locality. The seed is idempotent and does not overwrite owner edits. It was run against the `saferide_preview` staging database on 9 December 2026; the staged `/api/public/places` endpoint then returned all five verified records. It has **not been run against production**. For another environment, run `npx tsx apps/api/src/seed-map-places.ts` after configuring the primary business and `MONGODB_URI`.

| Place | Evidence | Registry decision |
| --- | --- | --- |
| Nighasan | OSM node 245764684, town, Nighasan, UP, 262903 | Seeded on staging |
| Singahi | OSM node 245764944, village, Nighasan, UP, 262905 | Seeded on staging |
| Tikunia | OSM node 245765211, village, Nighasan, UP, 262906 | Seeded on staging |
| Palia Kalan | OSM node 245765361, town, Palia, UP, 262902 | Seeded on staging |
| Lakhimpur | OSM node 1193155059, city, Lakhimpur, UP, 262701 | Seeded on staging |
| Lalpur near Nighasan | A Lalpur gram panchayat appears in Nighasan sources, but Photon did not return a uniquely identifiable Lalpur place point. Lalapur is a separate name. | No coordinates seeded; owner must verify a specific point |

The earlier headless Chrome smoke run on a 390 px viewport received HTTP 200 for Liberty style, OpenFreeMap vector tiles, sprites and Noto glyphs at the regional overview. The 9 December staged rerun used the smaller style, rendered Nighasan and Singahi labels and roads, and showed the five verified names as buttons. The new staged screenshots are `docs/cloudflare-stage-map-zoom9.png` and `docs/cloudflare-stage-map-zoom12.png`. These verify the staged map, not completeness of every rural road, school, or village. Such features depend on mapped OSM data; changing tile providers cannot create missing geography.

The prior Leaflet map and the OpenFreeMap map both derive geography from OpenStreetMap. MapLibre gives this project vector label styling, Hindi glyph support, clustered business labels, and marker updates without rebuilding the map. Its WebGL bundle is larger than Leaflet's raster renderer. The staged browser evidence confirms OpenFreeMap rendering at regional and village zooms; it does not establish that its source has more villages or roads than the old OSM raster layer.

Automated verification: `npm run build` and `npm run typecheck` passed. The existing 29-file suite passed 150 tests after correcting an older saved-point test to match the existing GPS accuracy contract; the new owner place registry test passed separately. `scripts/map-smoke.mjs` confirmed vector tile loading and manual selection without GPS. The updated `scripts/map-recovery-smoke.mjs` injected one failed vector source response and confirmed recovery after Retry. Full repository lint still reports five pre-existing findings, including one in the generated Android test report; lint on the changed implementation files other than the pre-existing `pickup-location.ts` finding passed.

## Cloudflare staging check — 9 December 2026

- Deployed the built web and API to `saferidekids-cloudflare-stage` at [the staging URL](https://saferidekids-cloudflare-stage.ajaykmaurya-dev.workers.dev), final Worker version `ebfa926f-3e94-4a43-aca8-ac3e1c495b6d`. `/api/ready` returned 200, `/api/auth/me` without a session returned 401, and `/api/public/places` returned the five verified local names with a 60-second public cache header. Each name was returned by `/api/public/place-search`.
- The final `scripts/cloudflare-stage-map-smoke.mjs` run in 390 px headless Chrome passed: urgent form ready in **2.55 s**, verified-place buttons visible **2.35 s after opening the map**, first vector tile **2.00 s**, and full map idle/render state **10.81 s**. Regional and Singahi zoom screenshots show roads and labels. The map had no page error, manual pin selection worked, and nine vector tile responses returned 200. Aborted tile requests during zoom are expected; the browser emitted software WebGL `ReadPixels` performance warnings.
- The small style avoids a separate style and sprite request and draws ten basemap layers. The browser test shows quick access to verified names, but **10.81 s for full headless WebGL readiness is still slow**. No physical-device or representative mobile-network timing was available, so a fast map on those devices is not established. The Cloudflare staging Worker still returns 503 for `/socket.io/`; this check does not verify authenticated live GPS tracking.

## Cloudflare public preview check — 9 December 2026

- Deployed the same build to [the public preview](https://saferidekids-preview.ajaykmaurya-dev.workers.dev), Worker version `3231a133-7e85-4dcd-92fa-303cbb615762`. Its existing Durable Object initially served the older API route set; redeploying that version with Cloudflare's immediate Durable Object code update applied the current API. `/api/ready` returned 200, unauthenticated `/api/auth/me` returned 401, and `/api/public/places` returned the same five verified places. Singahi search returned the verified local result. This confirms the preview shares the configured place records; it does not test any login or GPS session.
- `node scripts/cloudflare-stage-map-smoke.mjs preview` passed in 390 px headless Chrome. The urgent form became ready in **7.64 s**; verified-place buttons appeared **1.32 s after opening the map**; first vector tile arrived in **1.65 s**; full map idle/render state took **23.36 s**. Regional and Singahi screenshots are saved as `docs/cloudflare-preview-map-zoom9.png` and `docs/cloudflare-preview-map-zoom12.png`. Nine tile responses returned 200; village buttons, labels, roads and manual pin selection worked with no page errors. The measured cold WebGL readiness remains slow and varied from the staged run, so no fast-render guarantee is claimed.
- A separate preview run captured the map five seconds after opening it and showed roads and labels already visible; screenshot: `docs/cloudflare-preview-map-after5s.png`. This confirms the 23.36-second idle result varies by run. Cloudflare preview still returns 503 for `/socket.io/`, and unauthenticated `/api/tracking/active` correctly returns 401. No authenticated live GPS journey or physical-device map timing was verified.
- Built `apps/driver-android/app/build/outputs/apk/debug/app-debug.apk` with the preview HTTPS API and matching web origin. Offline Gradle `testDebugUnitTest` and `assembleDebug` passed (9 tests, 0 failures); APK size **3,089,434 bytes**, SHA-256 `369A020FE609FA2D8B275A47504A43D9CDEDEB11A23A6AE264CBA1112C681EBE`. The APK declares Internet, coarse/fine location, foreground service/location and notifications, with no background location. ADB found no connected device, so login, actual GPS upload, notification Stop and screen-lock reliability remain unverified on a phone.

## Providers and capacity

| Function | Default | Production fallback |
| --- | --- | --- |
| Basemap | Small road-and-place style using OpenFreeMap vector tiles, configurable with `VITE_MAP_STYLE_URL` | Another licensed MapLibre style, with its HTTPS resource origins in `MAP_RESOURCE_ORIGINS` |
| Forward geocoding | Verified local registry; development uses Photon demo | Configure `PLACE_SEARCH_URL` for a suitable hosted or self-hosted Photon endpoint |
| Reverse geocoding | Optional, disabled without configuration | Configure `REVERSE_GEOCODER_URL` and optional key; typed address remains usable |
| Routing/distance | Existing optional ORS quotation adapter | Owner enters and cites a manual road distance; no invented route |

[OpenFreeMap's terms](https://openfreemap.org/tos/) describe a free, as-is service without availability warranty; offline downloads have specific tile, byte, and concurrency caps. This application does not prefetch or bulk download tiles. [OpenFreeMap's integration guide](https://openfreemap.org/quick_start/) supplies the Liberty style and attribution. Keep the visible OpenFreeMap/OpenMapTiles/OpenStreetMap attribution when replacing styles. [Photon's public server](https://github.com/komoot/photon/blob/master/README.md) is a demo that may throttle or ban extensive use; configure a production geocoder for higher traffic. The [OSM raster tile policy](https://operations.osmfoundation.org/policies/tiles/) explains why direct use of the community tile server is unsuitable as an unlimited production dependency.

## Remaining field acceptance

On a real Android device in the service area, an owner should inspect each target village at regional, village and street zoom, confirm local roads and schools, and verify Lalpur's exact identity before adding it. MapLibre requires WebGL; retain the typed address and phone workflow if the device or network cannot render maps. Provider availability is not guaranteed, and tiles should never be taken as proof that a pickup address is correct.
