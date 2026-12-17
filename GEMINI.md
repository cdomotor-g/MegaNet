# GEMINI.md — Flood-Net

Flood-Net is the engineering register of the Bureau of Meteorology's Queensland
(and neighbouring) flood-warning telemetry network — field stations, repeaters,
base stations and radio paths — served at https://floodwarning.net. It is not a
flood warning service; for warnings and observations, point people to the Bureau
of Meteorology (http://www.bom.gov.au/australia/flood/).

`AGENTS.md` is the canonical agent file for this repository; this one repeats
what Gemini needs so it stands on its own.

## Station data: the read-only API and MCP server

Documentation: [`docs/agent-api.md`](docs/agent-api.md).

- REST: `https://floodwarning.net/api/v1` (JSON over GET). OpenAPI 3.1:
  `https://floodwarning.net/api/v1/openapi.json` — usable for Gemini function
  calling.
- MCP: `https://floodwarning.net/api/mcp` (Streamable HTTP, no auth). In
  `~/.gemini/settings.json`:

  ```json
  { "mcpServers": { "floodnet": { "httpUrl": "https://floodwarning.net/api/mcp",
                                 "headers": { "X-FloodNet-Client": "your-name" } } } }
  ```

- Read-only, public data only (what an anonymous visitor can read).
- Rate limits: 60 requests / 60 s per client, 20 requests / 10 s per client
  (burst), 240 requests / 60 s per address. On 429, wait `Retry-After` seconds
  (MCP: error `-32000`, `data.retry_after`). Name your client with
  `X-FloodNet-Client` or `?client=`.
- Station ids are lowercase slugs (`abergowrie_br_al`); a Bureau number also
  works. Search first (`search_stations`, `stations_near`), then
  `get_station_dossier` — one call with everything about a station, each section
  sourced and marked `ok`, `not recorded` or `unavailable`. Also: `get_station`,
  `get_readings`, `get_flood_levels`, `get_benchmarks` (a station's survey
  marks in numbers: level, datum, what each reads on the gauge),
  `get_service_level`, `list_catchments`, `get_catchment`, `list_networks`.
- What one base station heard since a time, for polling:
  `get_receiver_readings` (`/api/v1/readings/heard?receiver=<its name>`), then
  follow `next_since`. `list_base_stations` (`/api/v1/base-stations`) lists the
  names; a reading's `base_station` is one. Use the name, not the `rpi-…` code.
- Every copy the base stations heard of a station, and whether a repeater
  relayed it: `get_receptions` (`/api/v1/stations/{id}/receptions`; the last 3
  days, ≤ 6 hours a call). For a repeater, `summary.relayed_by_this_station`
  lists the addresses it was heard passing.
- What every gauge is saying now: `get_latest_readings`
  (`/api/v1/readings/latest`) — each station's newest reading on every
  channel, in one call, by network, basin, kind or `bbox=west,south,east,north`.
  It covers only telemetry ingested into Flood-Net; a 503 "not available yet"
  means database migration 0057 has not been applied yet.
- What Flood-Net has stopped hearing: `get_silent_stations` (`/api/v1/health/silent`) — the
  stations silent (not heard) now and the groups that went unheard together, from the
  server's health run every 15 minutes (`checked_at` says when it last looked). What
  Flood-Net heard, not what the stations sent: ARRO (`arro_site`) says whether one kept reporting.
- What Station Health says about a station: `get_station_health`
  (`/api/v1/stations/{id}/health?days=3|7|14`) — its findings with what to do,
  its check schedule day by day, its battery's night lows; and for a page of
  stations, by owner or station ids, `get_health_findings`
  (`/api/v1/health/findings`).
- Radio licences: `get_acma_licences` (`/api/v1/stations/{id}/acma`) — the
  ACMA licences Flood-Net records for a station, looked up in the ACMA
  register, and the register's licences within `radius_m` of it (licensee,
  frequencies, power, distance, whether on the station's frequency); and
  `acma_licences_near` (`/api/v1/acma?near=lat,lon`) for a point. A weekly
  extract of the register: quote its `source_date`.
- Flood station siting: `get_siting_report` (`/api/v1/stations/{id}/siting`,
  or `/api/v1/siting?near=lat,lon` for a point) — FloodCheck's regional 1% AEP
  depth class at and round the pin, the State's flood studies near it, the
  nearest State gauges and the ground height. Screening only: never a depth at
  the pin.
- How a station's readings reach a base station: `get_radio_path`
  (`/api/v1/stations/{id}/radio-path`) — the repeaters that pass its
  addresses, the routes on along the backbone, every hop's saved fade margin
  and whether it is stale (and why), the best path and its weakest hop, and the
  margins measured at site visits. A figure that has gone stale (a station
  moved, a radio changed) is worked out again overnight: say so when you
  quote a stale one.
- What changed in the API: `GET /api/v1/changelog`, newest first.
- For a map, `format=geojson` (tool argument `format: "geojson"`) on station
  search, `stations_near` and the latest readings answers a GeoJSON
  FeatureCollection: points at `[lon, lat]`, properties the JSON row, stations
  with no position left out and named.
- Caveats: flood classes, crossings and flood effects are metres on the gauge,
  not AHD; AEP levels are modelled m AHD and indicative; the Bureau's lists and
  the SLS carry separate flood classes; heights say whether they are surveyed or
  modelled; health and readings cover only Flood-Net's own ingest; "not recorded"
  is not zero. Quote the source of every figure.
- Cache what you fetch and ask about the stations you need; do not walk the
  whole network through the API.

## Working in this repository

Follow the process rules in `CLAUDE.md` (summarised in `AGENTS.md`): if your
instructions conflict with it, ask the owner first; push patches straight to
`main` without branches or pull requests; tag issue titles
`[Standalone|Epic|Sub-issue of #n] [Model/Effort or Human]`; keep
`roadmap/roadmap-113.md` current whenever issues change; and give any word that means
something particular on a page its meaning on hover (`termHtml` in `core.js`,
`docs/design-system.md` "Words that mean something here").

No build step: `index.html` loads classic scripts in a fixed order. Database
migrations are `db/migrations/` (read `db/README.md` first). Tests:
`cd test && npm run all` (Node checks such as `npm run agentapi` and
`npm run agentdocs` need no browser).
