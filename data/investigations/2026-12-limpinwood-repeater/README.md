# Limpinwood (Bald Mountain) repeater — the radio links' view

Inputs for investigation 05 (`investigations/2026-12-limpinwood-repeater.html`, its 3-D companion
`investigations/3d/2026-12-limpinwood-repeater.html`), made 7 December 2026. It builds on investigation 04's data in
`data/investigations/2026-12-northern-nsw-bad-data/` (raw copies, area summary, bit counts, pass ranges,
`link_model.json`), which it reads and does not copy. Nothing here is measured, and nothing here is a finding.

- `terrain_grid.json` — ground heights every 0.0025° (about 250 m) over the Tweed caldera and north to Tallai, from
  AWS Terrain Tiles (terrarium, zoom 12, ~30 m SRTM: the tiles the app's `terrain.js` reads). Made by
  `tools/investigations/limpinwood_repeater_terrain.mjs`. The tiles themselves are kept only in a scratch folder.
- `link_geometry.json` — for twelve hops: the ground along each every ~30 m, the least clearance of the first Fresnel
  zone with 4 m and 15 m antennas, the ground above the line, and, for Tyalgum → Limpinwood and Limpinwood → Hartigans
  Hill, the ground both ends can see with the extra path a reflection off it would take. Same script. Geometry only;
  its `db` figures are the app's modelled fade margins copied from investigation 04's `link_model.json`.
- `whatif_registered.json`, `whatif_spur_247m.json`, `whatif_ridge_576m.json` — the app's best repeater finder for
  Limpinwood, Tyalgum Bridge and Eungella, run by `tools/investigations/link_model.mjs` against the live station list
  with Limpinwood at its registered point, then moved (`--move`) to the highest ground within 1 km (-28.2975,
  153.22, 247 m) and within 2 km (-28.2975, 153.2325, 576 m). Neither moved point is known to be the site: they show
  how much the model depends on where the repeater stands.

Re-run: `node tools/investigations/limpinwood_repeater_terrain.mjs`, the three `link_model.mjs` runs above (Playwright's
Chromium, or `CHROMIUM_PATH` set to Edge), then `python tools/investigations/limpinwood_repeater.py` and
`node tools/investigations/pdf.mjs 05`.
