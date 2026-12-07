# Northern NSW bad data — Boat Harbour (58204) and Tyalgum Bridge (558088)

Inputs for the investigation requested 2026-12-07. Nothing here is a finding.

- `aem_Boat_Harbour_…58204_1_H_7153.csv` — ARRO export, Boat Harbour (Rous River), Water Level AHD, about 7 Nov to 7 Dec 2026.
- `aem_Tyalgum_Bridge_…558088_1_H_3468.csv` — ARRO export, Tyalgum Bridge, Water Level LGH, same window.
- `chart_boat_harbour_58204.png`, `chart_tyalgum_bridge_558088.png` — the ARRO trace screenshots. Red crosses are "Data Quality" points; yellow triangles are "Out of Service" points.

What the charts show (observation only): Boat Harbour has a normal trace near 0 to 1 m with red crosses scattered up to about 20 m, much denser near 0 to 1 m from about 28 Nov. Tyalgum Bridge has many yellow and red points jumping between about 0 and 21 m, very dense from about 26 Nov.

## Added by the investigation (report: `investigations/2026-12-northern-nsw-bad-data.html`)

Fetched with `tools/investigations/northern_nsw_bad_data_fetch.py` from Flood-Net's public agent API on 7 Dec 2026:

- `area_stations.json` — every station within 45 km of Boat Harbour.
- `radio_paths.json` — each one's repeaters and modelled paths.
- `floodnet_raw.csv`, `floodnet_raw_october.csv` — every copy Flood-Net took in from the two sites, 6 Nov – 7 Dec and 15 Oct – 6 Nov.
- `floodnet_receptions.json` — the two sites' receptions with their ALERT2 path, 4–7 Dec.

Written by `tools/investigations/northern_nsw_bad_data.py --area` from the raw readings of every station in the area (tens of MB, not kept; `area_raw()` in the fetch script makes them again while the API still holds the days):

- `area_summary.csv` (per station), `area_addresses.csv` (per address), `area_bits.csv` (which bits differ in bad copies), `area_hours.csv` (by hour, Brisbane time), `area_together.json` (do bad copies at different stations come together).


Read from the register on 7 Dec 2026: `pass_ranges.json` — the pass ranges and frequencies of the repeaters the area's addresses go through (the 2019 North Coast diagram's, as the register holds them).

Modelled on 7 Dec 2026: `link_model.json` — every station's own hop to every repeater and base within 60 km, whatever the pass ranges say, from Flood-Net's best repeater finder (`map-bestrep.js`) run on a local copy of the app against the live station list (Longley–Rice over ~30 m terrain, omnidirectional antennas, each station's radio on file). Per station: `[hub, km, carries, first_db, verdict]`; `carries` is whether the hub's recorded pass ranges include the station's addresses. Modelled, nothing measured.
