# Copilot instructions — Flood-Net

Flood-Net (https://floodwarning.net) is the engineering register of the Bureau of
Meteorology's Queensland flood-warning telemetry network: field stations,
repeaters, base stations and radio paths. It is not a flood warning service.
`AGENTS.md` at the repository root is the canonical agent file; this repeats the
essentials.

## Station data for agents

See [`docs/agent-api.md`](../docs/agent-api.md).

- REST: `https://floodwarning.net/api/v1` — OpenAPI at
  `https://floodwarning.net/api/v1/openapi.json`.
- MCP: `https://floodwarning.net/api/mcp` (Streamable HTTP, no auth). VS Code
  `.vscode/mcp.json`:
  `{ "servers": { "floodnet": { "type": "http", "url": "https://floodwarning.net/api/mcp" } } }`
- Read-only; public data only.
- Rate limits: 60 requests / 60 s per client, 20 requests / 10 s per client
  (burst), 240 requests / 60 s per address; honour `Retry-After` on 429. Name
  your client with `X-FloodNet-Client`.
- Station ids are lowercase slugs (`abergowrie_br_al`); Bureau numbers also work.
  `get_station_dossier` (`/api/v1/stations/{id}/dossier`) returns everything
  about a station with sources and `ok` / `not recorded` / `unavailable` status.
- `get_latest_readings` (`/api/v1/readings/latest`) is what every gauge
  reporting into Flood-Net is saying now, in one call; `format=geojson` on it
  and on station search answers GeoJSON for a map (`[lon, lat]`).
- `list_base_stations` (`/api/v1/base-stations`) names the base stations; a
  reading's `base_station` is that name. Use it, not the `rpi-…` code.
- `get_receiver_readings` (`/api/v1/readings/heard?receiver=<name>`) lists what
  one base station took in since a time, copies another receiver
  posted first included; poll it with `since` = `next_since`.
- `get_receptions` (`/api/v1/stations/{id}/receptions`) lists every copy the
  fixed base stations heard of a station (for a repeater, of what it passes)
  in the last 3 days, each with its signal and `sent_by` — the station or the
  repeater that relayed it. At most 6 hours a call.
- `get_silent_stations` (`/api/v1/health/silent`) lists what Flood-Net has stopped
  hearing — stations silent (not heard) now and groups that went unheard together.
  A station may still be reporting to the Bureau: ARRO (`arro_site`) says whether.
- `get_station_health` (`/api/v1/stations/{id}/health?days=3|7|14`) is what
  Station Health says about one station — findings, check schedule day by day,
  battery night lows; `get_health_findings` (`/api/v1/health/findings`) the
  same for a page of stations, by owner or station ids.
- `get_acma_licences` (`/api/v1/stations/{id}/acma`) gives the ACMA licences
  Flood-Net records for a station and the ACMA register's licences around it;
  `acma_licences_near` (`/api/v1/acma?near=lat,lon`) the same for a point. The
  register is a weekly extract — quote its `source_date`.
- `get_siting_report` (`/api/v1/stations/{id}/siting`, or `/api/v1/siting?near=lat,lon`)
  is a flood station siting screen: FloodCheck's regional 1% AEP depth class,
  the State's flood studies near the pin, the nearest State gauges, the ground
  height. Screening only — never quote it as a depth at the pin.
- `get_radio_path` (`/api/v1/stations/{id}/radio-path`) follows a station's
  readings to a base station: its repeaters, the backbone on, each hop's saved
  fade margin and whether it is stale, the best path and its weakest hop, and
  the measured margins from site visits.
- Flood classes are metres on the gauge, AEP levels modelled m AHD (indicative);
  quote each figure's source and datum.

## Working in this repository

- Process rules are in `CLAUDE.md` (summarised in `AGENTS.md`): ask the owner
  when instructions conflict; patches go straight to `main`; issue titles carry
  `[Standalone|Epic|Sub-issue of #n]` and `[Model/Effort]` or `[Human]` tags;
  update `roadmap/roadmap-113.md` whenever issues change; and every app change
  bumps the `?v=` version stamp in `index.html`, `about.html`, `privacy.html`
  and `terms.html`, or the service worker keeps serving the old files.
- Any word that means something particular on a page ("Clear", "Apart", a
  state, an abbreviation) gets its meaning on hover — `termHtml(text, meaning)`
  in `core.js`, a plain sentence — and the page lists the same meanings without
  hover too (`docs/design-system.md`, "Words that mean something here").
- No build step: classic scripts loaded in a fixed order by `index.html`; only
  `init.js` runs at load. Migrations in `db/migrations/` are forward-only (see
  `db/README.md`). The Worker is `worker/` and deploys with `wrangler.toml`.
- Tests: `cd test && npm run all`; `npm run agentapi` and `npm run agentdocs`
  cover the agent API and these instructions.
