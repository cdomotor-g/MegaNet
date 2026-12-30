# BCC relays — second run, fetched locally (23 Dec 2026)

Complements `summary.md` (committed earlier the same day by another run). Same folder, different files; nothing there was changed. Modelled or counted from public data; nothing measured on site.

## Files
- `bcc_sensors.csv` — all 98 BCC telemetry sensors (ALERT ID, name, type, lat/lon, flags for 1700–1800 and 1767–1797). Source: BCC open data metadata table (`telemetry-sensors-rainfall-and-stream-heights-metadata`); the readings dataset `170171cc-…` has no coordinates. `E1607` (Hawthorne AL rain) is in the metadata but not the readings table.
- `bcc_vs_floodnet.csv` — each BCC ID against `stations.json` (database not touched): 86 ok, 8 position differs by 0.7–1.3 km (1531, 1578, 1722, 1745, 2114, 2116, 2138, 6205), 4 missing.
- `floodnet_ids_1700_1800.csv`, `heard_1767_1800_test_bench.csv`, `terrain_paths.csv`, `rx_by_frequency.csv`, scripts `compare_bcc.py`, `terrain_paths.py`, `rx_by_frequency.py`.

## Missing or wrong in Flood-Net
- **Missing IDs:** 1602 (Kenmore District Kindergarten, rain; no station), 1792 and 1793 (Kentia St, Carseldine rain and stream; no station — yet Test Bench hears both), 1607 (Hawthorne AL rain; station `hawthorne_al` exists without the ID).
- **ID collision:** 1766 and 1768 are on `thomson_river_d_s_of_thomson_dam` (Victoria, −37.85), but Test Bench hears 1768 ~8,000 times in 60 days on the BCC relays, so it is a Brisbane address.
- **Unlisted by BCC:** Flood-Net has battery/repeater IDs for BCC sites that the open data omits (e.g. 1700/1701 repeater and 1704/1705 battery at The Summit, 1703, 1708, 1711, 1721 …), and **none** of 1767–1797 except 1768 above.

## What 1767–1797 are
Live ALERT addresses on the same BCC relays: every one is heard at Test Bench on both 151.550 and 151.575 (and 1793 almost only on .550), from 24 Oct to 23 Dec, in numeric sequences with readings every ~1–5 minutes. 1783 (~107k copies), 1776 (~43k), 1782, 1772, 1775, 1795, 1770 are the busiest. Only 1792/1793 are named by BCC (Kentia St, Carseldine). So: **BCC-network sensors (probably the rest of Council's rain/level gauges and their batteries) that the open data leaves out and Flood-Net has no station for.** Their sites, types and meaning are unconfirmed. This is the most useful gap to close.

## Which relay does Test Bench hear?
Evidence, strongest first:
1. The Summit's own Flood-Net addresses are heard at Test Bench on the two channels: **1700/1704 on 151.550, 1701/1705 on 151.575** (`rx_by_frequency.csv`; the 151.575 pair at SNR ≈ 26 dB, the same level as every BCC address on that channel). Those are the repeater and battery addresses of The Summit's two repeater units, so each channel's transmitter identifies itself as The Summit. (Their assignment to The Summit comes from the station record; not confirmed on site.)
2. Every BCC packet arrives on 151.550 first and the same value again **4.8 s later on 151.575** (`ashgrove_royal_pde_al`, `hendra_al`, `jindalee…`). A second unit re-sends the first one's output. Both are constant-level at Test Bench for all senders, so both are relays, not the gauges.
3. Mt Gravatt Lookout's repeater (1900/1901) is heard on 151.550 only, ~8 dB weaker: a different, farther relay.
4. Terrain (Copernicus 30 m, antennas 10 m): The Summit about 114 dB, Brisbane Square 115, Mt Coot-tha 116, Constitution Hill 118. The same high ground blocks all four, so terrain cannot separate them. (Worked out from the receiver's real position, which is not published; `terrain_paths.py` now reads the rough one in stations.json, so it gives different figures.)
5. ACMA lists BCC licences at Brisbane Square on 151.475/.550/.575/.600; BCC's The Summit site has none in the register on those channels.

**Most likely: The Summit / Mt Coot-tha, on both 151.550 (first unit) and 151.575 (second unit, 4.8 s later and ~9 dB stronger).** Brisbane Square is the alternative if the register, rather than the self-identifying addresses, is right. Because the ID assignment is the weak link, a bearing check from Test Bench would settle it.
