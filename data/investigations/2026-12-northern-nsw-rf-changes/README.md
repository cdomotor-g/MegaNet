# Northern NSW repeaters and the radio register

Inputs for investigation 06 (`investigations/2026-12-northern-nsw-rf-changes.html`), made 7 December 2026. It reads
investigation 04's `data/investigations/2026-12-northern-nsw-bad-data/area_summary.csv` for each repeater's own bad
share and does not copy it. Nothing here is measured: the register lists what is licensed, not what is on the air.

- `register_area.json` — the ACMA Register of Radiocommunications Licences round the eleven northern NSW repeaters and
  the eight Gold Coast repeaters round Tallai AL. Made by `tools/investigations/northern_nsw_rf_changes_fetch.py`, which
  runs the RF Changes tab's own pipeline (`tools/acma_fetch.py`, then `tools/acma_diff.py`) on the committed ACMA
  subset (`data/acma-raw/`, extract of 6 Dec 2026, and its monthly snapshots 2026-07, 2026-11, 2026-12) after setting
  151.5 MHz on the NSW repeaters, whose channel `stations.json` leaves blank. It holds:
  - `anchors`: each repeater's scored list of possible problems (co-channel, adjacent, harmonic, IMD, co-sited);
  - `events`: every register entry scored against one of these repeaters, dated by its authorisation date;
  - `changes`: what was added, removed or changed between snapshots near them, and any new IMD products;
  - `vhf`: every transmitter licensed on 148–155 MHz in the box 27.9–29.0°S, 152.9–153.7°E, straight from the extract;
  - `near`: every transmitter licensed within 1 km of a NSW repeater, any band.

  Licensees ACMA lists as a person are written as "a private licensee", their site as "a private site", and their
  position to two decimal places. Contains data from the Australian Communications and Media Authority, Register of
  Radiocommunications Licences (CC BY 4.0).

Re-run: `python tools/investigations/northern_nsw_rf_changes_fetch.py` (stdlib Python; writes only this folder), then
`python tools/investigations/northern_nsw_rf_changes.py` and `node tools/investigations/pdf.mjs 06` (Playwright's
Chromium, or `CHROMIUM_PATH` set to Edge). Set `PYTHONIOENCODING=utf8` on Windows.
