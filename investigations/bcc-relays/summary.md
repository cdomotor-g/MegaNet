# BCC relays heard at Test Bench — summary (23 Dec 2026)

Everything below is modelled or counted from open data. **Nothing was measured on site.** All of it is a guide, not a diagnosis.

## 1. Council sensors with ALERT ID 1700–1800
Source: Brisbane City Council's open data portal, the *metadata* table that sits beside dataset `170171cc-…` (the readings table has no names or places). 98 sensors in all; **20** fall in 1700–1800 (`alert_ids_1700_1800.csv`).
- **Only 1792 and 1793 exist in 1767–1797**: Kentia St, Carseldine, rainfall (1792) and stream height (1793). The other 29 IDs in that block are not in the open data.
- The rest of 1700–1800: 1702 Pineapple St Carseldine · 1706/1707 Old Cleveland Rd Carindale · 1710 Royal Pde Ashgrove · 1722 Fortrose St Kenmore · 1727 Oxley Ck New Beith · 1736 Inala · 1739 Wynnum STP · 1742 Pullenvale · 1745 Pinjarra Hills · 1747 Salisbury · 1749 Toowong · 1752 Brighton · 1755 Manly · 1761 Upper Kedron · 1763 Everton Park · 1764 Moggill · 1765 Jindalee.

## 2. Terrain from Test Bench (Copernicus GLO-30, 30 m, whole tiles downloaded; no position sent to any site)
`test_bench_to_relay_paths.csv`, script `tools/investigations/bcc_relays_terrain.py`.

**The receiver's position, height and terrain profiles are left out on purpose** (30 Dec 2026): its exact position is not published, and distances, bearings and profiles would give it away. The losses below were worked out from the real position; the script now carries a rough one, so running it again gives different figures.

| Site | Modelled loss (dB)* |
|---|---|
| The Summit | about 114 |
| Brisbane Square | about 115 |
| Mt Coot-tha | about 115 |
| Constitution Hill | about 118 |

\*Free-space loss plus one knife-edge, 151.550 and 151.575 alike, k = 4/3. Test Bench antenna 6 or 10 m, relay antenna 15 or 30 m.
**Assumption:** antenna heights (none on record; the ACMA register gives 0 m).
**Assumption:** Brisbane Square site position is the ACMA register's (−27.47041, 153.02257); its rooftop height is not modelled.
- Every path is blocked by the same high ground. None has line of sight.
- The four sites sit within about 4 dB of each other. Terrain alone does not separate them. Mt Coot-tha and The Summit are 0.3 km apart, so they are effectively one place.
- Fade margins were not worked out: the receiver's sensitivity and the relays' radio power are not on record.

## 3. What Test Bench hears (reception rollup, last 30 days, `test_bench_reception_*.csv`)
- Test Bench's receiver is `rpi-83071968`. On 151.550 it logged 156,916 copies of addresses 1504–1900; on 151.575, 144,491.
- On each channel every Council address arrives at the **same level** (about −40 dBFS on 151.550, −31.6 on 151.575), whatever its suburb. Sensors tens of km apart could not do that directly, so each channel looks like **one relay transmitter**.
- Exceptions on 151.550: 1752 (Brighton), 1793 and 1792 (Carseldine) arrive 4–6 dB weaker; they may be heard another way.
- Levels are per receiver stick and its gain, so 151.550 and 151.575 levels are not comparable with each other.

## 4. Which relay does Test Bench most likely hear?
**Possibilities, ranked:**
1. **Brisbane Square (BCC Site 266, George St) on both 151.550 and 151.575.** The ACMA register lists Brisbane City Council there on 151.475, 151.550, 151.575 and 151.600 MHz (5 W each). It is the only licence on those two channels in the area. The terrain figure (about 115 dB) is the same as the Mt Coot-tha group within the model's error.
2. **The Summit / Mt Coot-tha on one or both.** Same terrain result and about 0.5 dB better in the model, but no BCC licence on 151.550 or 151.575 is on the register there.
3. **Constitution Hill.** Weakest in the model (about 3 dB worse); its only 151-band licence is the Bureau's 151.500.
**What would tell them apart:** a bearing from Test Bench's own antenna, or a drive test near the CBD towers; a listing of BCC's real sites; Test Bench's receive gain per stick.
**Question for the equipment owner:** where are BCC's 151.550 and 151.575 transmitters actually mounted, and at what height?
