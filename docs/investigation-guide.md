# Investigation guide — how to look into strange data and write it up

This is the standing brief for a Flood-Net investigation. With it, a request can be as short as
"investigate the bad data at Boat Harbour, here are the exports". Everything below applies unless
the request says otherwise.

## What an investigation is

A dated write-up of strange data and what could be behind it. It lists possibilities. It is not a
diagnosis and doesn't tell anyone what to do. Each one keeps its exports, its queries and the
script behind every figure in the repository, so anyone can check it or run it again.

## Where things go

| What | Where |
|---|---|
| The report, as a self-contained page | `investigations/<yyyy>-<mm>-<short-name>.html` (no script, no font, no stylesheet to fetch) |
| Its PDF (the page printed, A4) | `investigations/pdf/floodnet-investigation-<nn>-<short-name>.pdf`, made by `node tools/investigations/pdf.mjs <nn>` |
| The inputs (the ARRO exports, screenshots, saved query answers, `link_model.json`), with a README listing every file, where it came from and the date it was read | `data/investigations/<yyyy>-<mm>-<short-name>/` |
| The script that draws the page, and any fetch script or SQL | `tools/investigations/<short_name>.py` (+ `_fetch.py`, `.sql`) |
| The list | the top of `investigations/index.html` (with its PDF link), and `sitemap.xml` |

Take the next number. The page's `<title>` ends "Flood-Net investigation <nn>"; `pdf.mjs` reads the
number from there and fails a page that prints past three A4 pages, or that has no Download PDF button
linking its own PDF. Run the script, then `pdf.mjs`, in the same push. Show the PDF in the chat as well.

`node tools/investigations/measure.mjs <nn>` gives each printed sheet's height without printing; about
1,035 px or less has fitted a page so far. Both scripts use Playwright's Chromium. Where that is missing
(as on the owner's Windows laptop), set `CHROMIUM_PATH` to Edge:
`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`.

## Method

1. **Read first.** `CLAUDE.md`, especially *Querying the live database by hand* and *Private data*,
   then the earlier investigations (`investigations/`). Earlier ones often found the same mechanism.
2. **Inputs.** The owner usually attaches ARRO CSV exports and chart screenshots. If the
   request mentions them and they are not there, ask for them before anything else. Note their time
   zone: the exports so far are UTC+10.
3. **Flood-Net's own copy, cheaply.**
   - Prefer the public agent API (`docs/agent-api.md`): raw readings (`/stations/{id}/readings`,
     a week a call, kept 90 days), every copy with its path (`/stations/{id}/receptions`, the last
     3 days only, so fetch it early), the radio path (`/radio-path`) and stations near a point. It
     writes to files, not the chat, and costs the database almost nothing. Send a plain
     `User-Agent` (the default Python one is refused).
   - For the database itself, ask the rollups first: `reception_hourly`, `reception_daily`,
     `reading_hourly`, `reading_daily`, `carrier_daily`, `flip_event`. Bound any query on
     `reception` or `reading` by time on its indexed column, a day or two at a time. Never
     `count(*)` a big table; `explain` first if unsure. Weeks of raw rows: `tools/archive/`
     (`docs/data-archive.md`). Aggregate in SQL so the answer is small.
4. **Match by timestamp.** Put the ARRO export and Flood-Net's copy side by side, second by
   second. A bad value both received at the same moment arrived over the air before their routes
   split. A bad value only one of them has was made on that route, or later in the chain.
5. **Map it.** Every station in the area, good and bad. The repeaters whose pass ranges carry each
   one, and the route on to a base (`/radio-path`, `pass_range`, the repeaters' register notes). A
   good station on a shared repeater is evidence against that repeater, so weigh it.
6. **Test the radio links, pass ranges or not.** The pass ranges on record may be out of date, and
   the fade margins Flood-Net saves (`link_fade_margin`, `/radio-path`) cover only the links the pass
   ranges draw, so they can't show a stale record. Run
   `node tools/investigations/link_model.mjs --csv <area_summary.csv> --out <data dir>/link_model.json`:
   the app's best repeater finder, for each station (repeaters included), modelling its own hop to every
   repeater and base within 60 km. From it:
   - each station's best hop against its bad share (rank correlation, and the median share by band:
     15 dB or more, 6–15, 0–6, under 0);
   - each repeater's best way on to the receiving site (Tallai, for the Tweed), its weakest hop, taking a
     hop only where the next repeater listens on the channel the last one sends on;
   - links the model gives that the records leave out, and the reverse;
   - stations the model says no repeater hears but Flood-Net receives: a check on the model itself.
   Modelled figures are a guide. Say so, and say nothing was measured.
7. **Tests across the network** (when the request asks for them, or the job is big): time-of-day
   pattern, onset dates, which bits change and in which direction, whether bad copies repeat,
   carrier offset and signal level (only where Flood-Net hears that hop directly), whether
   stations on one repeater go bad together, how open the pass ranges are (repeaters passing an
   address against its bad share), and the bad share of each address within a station (one
   address bad and its neighbours clean points at something tied to that reading).
8. **Check a pattern isn't simply normal** before reporting it. If it could be (a repeater relaying
   its own station's addresses, say), leave it out rather than hedge it.
9. **Second pass on the wording.** When the draft is done, read it again (or have a fresh reviewer
   read it) only for the rules below.

## Wording rules

These are the point of the document.

- **Everything is a suggestion.** Never tell the reader what to do. Write "a field visit could be
  considered", never "a field visit is needed". The document must not read as an authority or a
  diagnosis.
- **Mark every assumption where it is made**, on a line of its own starting **Assumption:**. Keep
  them few.
- **Possibilities, ranked.** Rank the possible causes by how well the data supports them. Give the
  evidence for and against each one, and what data would tell them apart.
- **Plain words.** Explain a technical word the first time it is used (on the page, with a hover
  meaning and in the *Words used here* key). Short sentences.
- **The owner's words.** The Bureau's data is the **ARRO export** (or ARRO), never "Elements" or
  "the owner's export". PLL is a phase-locked loop. If an abbreviation could mean more than one
  thing (POL was read as Point Lookout), ask.
- **Fade margins as numbers.** Wherever the text talks about a link, give its modelled fade margin
  in dB, against Flood-Net's bands: ok from 6 dB, good from 15 dB.
- **Say what kind each station is.** Tag a station's name **[field]** or **[repeater]** on its first
  mention in each paragraph, table cell or list item. Where a column heading already names the kind,
  tag the heading instead.
- **Private data.** No landholder names or contact details, and no site codes (gate, padlock,
  logger or key codes), anywhere.
- **The equipment-claims rule.** Don't say how a piece of equipment works unless the repository or
  the owner confirms it. Before you suggest a physical cause, check it against what the hardware can
  actually do, and say what you checked it against. When you're unsure, ask the owner, or put it
  in the report as a question for the equipment owner.
  - What not to do: an earlier report blamed a "stuck rain gauge switch". That can't happen. The
    gauge is a mechanical tipping bucket with a Hall-effect reed switch, and it can't stick and keep
    counting.

## The sections of an investigation

Two A4 pages, three at most when the evidence needs it, in this order. Don't drop a finding to
fit: tighten the wording or move a section first, and ask the owner before cutting one.

1. **Title and meta line**: number, date, stations (name and Bureau number), status pill (for
   example "Open: possibilities narrowed, nothing confirmed").
2. **Summary box**: the answer to each question asked, in a line each, worded as possibilities.
3. **What was looked at**: the data, the window, and what the owner observed on the chart.
4. **Evidence**: the figures and tables, each with a caption that says what to see. Two ranked
   tables, each scored by a points rule written out in its caption, and called a guide to where
   attention could go first, not a measure of cause:
   - **repeaters that could come first, judged from the radio links** (first): what each could hear,
     those stations' bad copies a day and share, its weakest hop on, and the bad stations it could hear
     with their own hops in dB;
   - **stations that could come first**: bad share, bad copies a day, repeats, what stands out.
5. **The map**: affected and unaffected stations, their repeaters and routes.
6. **Possibilities, ranked**: for each one, evidence for, evidence against, and what would tell
   it apart from the others.
7. **Assumptions**: one line each, as they appear in the text, gathered here as well.
8. **Questions for the equipment owner**.
9. **What could be considered**: options, never instructions.
10. **Footer**: method, data, queries and script paths, and *Words used here*.

## Finishing

- Push to `main` without asking, as `CLAUDE.md` says. The report then shows on the Investigations
  page.
- Tell the owner where new content sits: the page and the heading. The PDF keeps its address, so a
  browser may show the old copy until a hard refresh (Ctrl+F5); say so.
- Some machines have no git identity; commit with
  `git -c user.name=Claude -c user.email=noreply@anthropic.com commit …` (and the same `-c` flags on
  `pull --rebase`, which may need to commit too).
- Work through without stopping for approvals unless something is genuinely the owner's call.

## Confirmed hardware and network facts

Only facts that the owner has confirmed, or that the repository states with a source, go here.
Add to this list as the owner confirms more. Ask before you rely on anything that is not here.

| Fact | Source |
|---|---|
| The rain gauges are mechanical tipping buckets read by a Hall-effect reed switch. A stuck switch can't keep adding tips. | The owner, 7 Dec 2026 |
| The live 151.5 MHz network sends legacy **ALERT Binary**: four bytes, each two marker bits and six data bits, with **no checksum**. | `alert-dsp.js` (format hints); `alert2.js` (*the legacy ALERT word a record was made from*) |
| In that word the value's 11 bits travel in bytes 3 and 4: D0–D4 in byte 3, D5–D10 in byte 4, at the end of the frame. A value is 0–2047; 2047 is every bit set. | `alert2.js` (`legacyWord`, `FULL_SCALE`) |
| An ALERT2 **concentrator** decodes a legacy word it hears, keeps only the address and value, and sends them on in ALERT2. ALERT2's error correction covers only the ALERT2 hops, so a clean ALERT2 frame says nothing about the legacy hop before it. | `alert2.js` (*where the IDs come from*); `db/README.md` (`a2_source_hold`, `0126`) |
| A legacy ALERT frame carries no time of its own: each receiver stamps it when it hears it. | `docs/agent-api.md` (raw readings, `dup_count`) |
| Flood-Net hears the northern NSW (Tweed) legacy stations only as ALERT2 records from the Tallai AL concentrator (ALERT2 11762), through Mt Cotton West (11056), on one receiver on 151.5375 MHz. | `data/bulletins/daily/2026-11-03.json` (caveats); investigation 04 |
| Which repeaters pass which addresses, and which repeater feeds which, comes from the North Coast ERTS pass-range diagram of 1 October 2019, as kept in the register (`pass_range`, `repeater.notes`). It may be out of date. | `meganet.pass_range`, `meganet.repeater` |

Not yet confirmed. Ask the owner before relying on any of these:

- What the "canister" radio boards at the NSW stations and repeaters are (make and model), how
  their receivers behave when a signal fades, and what a PLL (phase-locked loop) fault would do to a frame.
- Whether a legacy repeater can relay a copy it hears from another repeater, so that copies loop,
  or whether it ignores repeats.
- What the ARRO quality codes (A, DD, MM, MX, PD, AN, ND) mean, and which marks the chart
  shows as "Data Quality" crosses or "Out of Service" triangles.
- Which route the Bureau's own copy of a reading takes to ARRO (its base stations and
  repeaters).
