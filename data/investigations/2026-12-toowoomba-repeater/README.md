# Investigation 09: Toowoomba repeater, which stations does it damage and how badly?

Page: `investigations/2026-12-toowoomba-repeater.html` (PDF in `investigations/pdf/`), made by
`tools/investigations/toowoomba_repeater.py` from the files here. Every file was read on 22 Dec 2026 with read-only
queries of the live database; the queries were not kept with this report, so each file below says in words what it
holds and where it came from. Times are Brisbane time. Legacy ALERT on 151.525 MHz only.

| File | What it is |
|---|---|
| `stations.csv` | The 39 stations whose addresses fall in Toowoomba's pass ranges on record (4000–4099, 6526–6527): name, addresses, the other repeaters whose ranges on record also take them, and distance to Toowoomba. From `stations.json`. |
| `copies.csv` | For each station and carrier (`own` = heard direct, or a repeater), how many copies the off-air capture heard clean, damaged, and damaged with a changed address (`moved`), 21 Oct – 22 Dec 2026. The carrier is the one the bad-copy check pinned by its frequency offset; a copy with no carrier pinned is not in this file. |
| `daily.csv` | Each day, clean and damaged copies heard from Toowoomba and from Mt Glorious. |
| `margins.csv` | The saved fade margins (dB) of each station's hop into Toowoomba, Mt Glorious, Mt Petersen, Schultz Lookout and Paradise, from the radio model's runs of November and December 2026. Blank = no saved run. |
| `bases.csv` | Saved fade margins from Toowoomba and the other repeaters to the receiving bases. |
| `positions.csv` | Station and repeater positions from the station register. The off-air capture's own receiver is not in it. |

**No organisation is named**, in this file or in the page: the receiving bases are `base_gatton` (a third party's base
near Gatton) and the network's own bases by place. Receivers of the off-air capture are never named or placed.

**The radio model was not run again.** The margins are the saved runs, for each site as the station register has it.
The register still shows Toowoomba at its old site; its recent move was reported for this review and is not recorded here.
