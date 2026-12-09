# Investigation 07: northern NSW, which repeater could be sending the bad data?

Page: `investigations/2026-12-northern-nsw-bad-routes.html` (PDF in `investigations/pdf/`), made by
`tools/investigations/northern_nsw_bad_routes.py`. Everything here was read or made on 9 Dec 2026.

| File | What it is | Made by / from |
|---|---|---|
| `area_stations.json` | Every station within 55 km of (-28.40, 153.33): position, number, ALERT addresses, radios. | `northern_nsw_bad_routes_fetch.py`, Flood-Net's public API (`/api/v1/stations`). |
| `radio_paths.json` | Radio paths on file for those stations. | Same, `/api/v1`. |
| `area_raw.csv` | Every copy Flood-Net heard from those stations, 12 Oct – 9 Dec 2026. **Not committed** (48 MB, in `.gitignore`); run the fetch script to remake it. | Same, `/api/v1` readings (kept 90 days). |
| `addresses.json` | Each station's ALERT addresses as heard. | `meganet.reading_daily` (rollup). |
| `weekly.csv` | Copies and bad copies per station per week, by investigation 04's rule (16 counts or more from the clean value). | `northern_nsw_bad_routes_weeks.py` over `area_raw.csv`, using `northern_nsw_bad_data_lib.py`. |
| `stations.csv` | The same per station: whole window, first three and last three weeks. | Same. |
| `marks.json` | Two sets of marks for the finder: `owner` (the owner's list from the ARRO graphs, dates unconfirmed; Extended Range AL left out) and `floodnet` (from Flood-Net's own copies: bad 10% or more, good under 3%, 100 copies or more). | Owner's message of 9 Dec 2026; `northern_nsw_bad_routes_weeks.py`. |
| `finder_radio.json`, `finder_records.json` | The 🕵️ Suspect repeater tool's results on the owner's marks, pass ranges ignored / on record, with the Echoes simulation of the top three suspects' hops. | `northern_nsw_bad_routes_sim.mjs` driving `map-suspect.js` in the app (live station list, fade margin layer). |
| `finder_floodnet_radio.json`, `finder_floodnet_records.json` | The same on the `floodnet` marks. | `northern_nsw_bad_routes_sim.mjs --set floodnet`. |
| `suspects.json` | The finder's engine run offline on investigation 04's link model (Limpinwood at its old position), both mark sets, both modes: a cross-check. | `northern_nsw_bad_routes_score.mjs`. |

Pass ranges are investigation 04's (`../2026-12-northern-nsw-bad-data/pass_ranges.json`, the North Coast diagram of
1 Oct 2019). The fade margins and simulated frames are modelled; only the copies and bad shares are counted.
Limpinwood's position on file changed on 7 Dec 2026, so the live finder's hops for it differ from `suspects.json`.
