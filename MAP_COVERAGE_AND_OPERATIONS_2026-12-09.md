# Map coverage and operations — 9 December 2026

## Implementation and audit

- Booking, urgent pickup, and vehicle tracking now use one lazily loaded MapLibre renderer with the OpenFreeMap Liberty vector style. The renderer updates markers in place; a vehicle observation does not create a new map. Tap or drag selects a proposed pin. Pan, zoom, recenter, and GPS recenter do not confirm a booking point.
- The previous Leaflet components directly requested `tile.openstreetmap.org`, which is a community service with limited capacity. The urgent manual map previously had no initial viewport without GPS, so it rendered no map. It now starts at a clearly labelled regional overview, not a claimed user location.
- Public forward lookup checks verified local places first. Production external lookup requires `PLACE_SEARCH_URL`. Reverse lookup remains optional via `REVERSE_GEOCODER_URL`; a missing result never becomes a GPS fix. The existing booking distance adapter remains optional ORS and manual owner quotation. No route is guessed from straight-line distance.
- The Android driver app continues to enforce its consent, assignment, and freshness policy. It does not consume map tiles. There is no service worker or tile precache in `apps/web`; standard browser HTTP caching applies.
- Business-scoped `MapPlace` records support village/town/school/stop/landmark, Hindi and alternative names, postal code, coordinates, source, verification status and date. Owner CRUD is available on **More**. Coordinate edits reset verification to pending. Public map/search endpoints expose only verified records. No fixed place coordinates were imported from the read-only HTML simulation.

## Coverage checks

The checked identities below come from OSM place nodes returned by Photon on 9 December 2026, with county/state/postal metadata checked against the intended locality. The seed is idempotent and does not overwrite owner edits. It has **not been run against production** because no MongoDB instance was available in this workspace. Run `npx tsx apps/api/src/seed-map-places.ts` after configuring the primary business and `MONGODB_URI`.

| Place | Evidence | Registry decision |
| --- | --- | --- |
| Nighasan | OSM node 245764684, town, Nighasan, UP, 262903 | Seeded on migration |
| Singahi | OSM node 245764944, village, Nighasan, UP, 262905 | Seeded on migration |
| Tikunia | OSM node 245765211, village, Nighasan, UP, 262906 | Seeded on migration |
| Palia Kalan | OSM node 245765361, town, Palia, UP, 262902 | Seeded on migration |
| Lakhimpur | OSM node 1193155059, city, Lakhimpur, UP, 262701 | Seeded on migration |
| Lalpur near Nighasan | A Lalpur gram panchayat appears in Nighasan sources, but Photon did not return a uniquely identifiable Lalpur place point. Lalapur is a separate name. | No coordinates seeded; owner must verify a specific point |

The headless Chrome smoke run on a 390 px viewport received HTTP 200 for Liberty style, OpenFreeMap vector tiles, sprites and Noto glyphs at the regional overview. It rendered the regional road network and Nighasan label. Screenshots at approximate zoom 9, 12, and 15 are saved as `map-coverage-zoom*.png`. This verifies network and map rendering at these levels, not completeness of every rural road, school, or village. Such features depend on mapped OSM data; changing tile providers cannot create missing geography. The local verified overlay supplies independent labels after migration.

The prior Leaflet map and the new OpenFreeMap map both derive geography from OpenStreetMap. MapLibre gives this project vector label styling, Hindi glyph support, clustered business labels, and marker updates without rebuilding the map. Its WebGL bundle is larger than Leaflet's raster renderer, so it remains lazy loaded. The available browser evidence confirms OpenFreeMap rendering at three zooms; it does not establish that its source has more villages or roads than the old OSM raster layer.

Automated verification: `npm run build` and `npm run typecheck` passed. The existing 29-file suite passed 150 tests after correcting an older saved-point test to match the existing GPS accuracy contract; the new owner place registry test passed separately. `scripts/map-smoke.mjs` confirmed vector tile loading and manual selection without GPS. `scripts/map-recovery-smoke.mjs` blocked the first style request and confirmed a successful retry. Full repository lint still reports five pre-existing findings, including one in the generated Android test report; lint on the changed implementation files other than the pre-existing `pickup-location.ts` finding passed.

## Providers and capacity

| Function | Default | Production fallback |
| --- | --- | --- |
| Basemap | OpenFreeMap Liberty, configurable with `VITE_MAP_STYLE_URL` | Another licensed MapLibre style, with its HTTPS resource origins in `MAP_RESOURCE_ORIGINS` |
| Forward geocoding | Verified local registry; development uses Photon demo | Configure `PLACE_SEARCH_URL` for a suitable hosted or self-hosted Photon endpoint |
| Reverse geocoding | Optional, disabled without configuration | Configure `REVERSE_GEOCODER_URL` and optional key; typed address remains usable |
| Routing/distance | Existing optional ORS quotation adapter | Owner enters and cites a manual road distance; no invented route |

[OpenFreeMap's terms](https://openfreemap.org/tos/) describe a free, as-is service without availability warranty; offline downloads have specific tile, byte, and concurrency caps. This application does not prefetch or bulk download tiles. [OpenFreeMap's integration guide](https://openfreemap.org/quick_start/) supplies the Liberty style and attribution. Keep the visible OpenFreeMap/OpenMapTiles/OpenStreetMap attribution when replacing styles. [Photon's public server](https://github.com/komoot/photon/blob/master/README.md) is a demo that may throttle or ban extensive use; configure a production geocoder for higher traffic. The [OSM raster tile policy](https://operations.osmfoundation.org/policies/tiles/) explains why direct use of the community tile server is unsuitable as an unlimited production dependency.

## Remaining field acceptance

On a real Android device in the service area, an owner should inspect each target village at regional, village and street zoom, confirm local roads and schools, and verify Lalpur's exact identity before adding it. MapLibre requires WebGL; retain the typed address and phone workflow if the device or network cannot render maps. Provider availability is not guaranteed, and tiles should never be taken as proof that a pickup address is correct.
