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
| The inputs (exports of the network's own record, screenshots, saved query answers, `link_model.json`), with a README listing every file, where it came from and the date it was read | `data/investigations/<yyyy>-<mm>-<short-name>/` |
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

These are the point of the document. The model is the Northern NSW summary of 22 December 2026 (a
Claude Doc, "Northern NSW: which repeater is sending the bad data?"): read like that, every report
since investigation 08 is worded like that, and investigations 01 to 07 were reworded to match.
The rule naming no organisation, and the words for the off-air capture, start at investigation 09;
older investigations still say "our data capture" and "the Bureau's own record" and have not been
reworded (the owner's call, 22 Dec 2026).

### Words to use and words to avoid

| Say | Never say | Why |
|---|---|---|
| **an independent off-air capture of the network's radio traffic** on first mention, then **the off-air capture**, its receivers, its copy | Flood-Net, MegaNet, the app, "our data", "our data capture" | The owner's rule (22 Dec 2026, from investigation 09): say what the source is (radio traffic heard off the air, kept apart from the network's own systems), never whose it is. The app's name stays only in the page's `<title>` suffix and the PDF file name, which `pdf.mjs` needs. |
| **the network's own record**, the official record | ARRO, the ARRO export, Elements, "the Bureau's own record" | The owner's rule (22 Dec 2026): say what it is, not a system's name or whose it is. |
| **a third party**, the repeater's operator, a receiving base | the name of any organisation: the Bureau, a council, a water utility, a repeater's owner | The owner's rule (22 Dec 2026, from investigation 09): name no organisation at all. A site may keep its place name (Toowoomba, Mt Glorious). |
| **pass ranges on record** | pass lists, "the 2019 record", any date or year for it | The owner's rule (22 Dec 2026). Say they may differ from what is set now. |
| **a repeater**, **a field station** (on first mention) | [field], [repeater] tags | Plain words do the same job. |
| **looks like**, **seems**, **fits**, **leans**, **could** | is, proves, confirms, needs | Everything is a suggestion. Nothing is proven until a check in *What would settle it* is done. |
| **a check that could be considered** | "a field visit is needed", "replace the antenna" | Never tell the reader what to do. |
| one count is 10 mm, a bit, a fade, a hop | jargon left unexplained | Explain a word the first time it is used: a hover meaning on the page and the *Words used here* key at the foot. |

PLL is a phase-locked loop. If an abbreviation could mean more than one thing (POL was read as Point
Lookout), ask.

### How a report reads

- **The title is the question in plain words**: "McGarrigal Rd: why is its water level so noisy?"
- **The short answer first**, in a box: one bold sentence that answers the question as a lead, ending
  with how sure it is ("This is a lead, not a proof."). Then three or four bullets, each one number
  and what it means, each pointing at the figure that shows it.
- **Pictures before words.** Every finding that can be a figure is one: a trace, bars, a strip of
  events, a bit diagram. A caption says what to see in one or two sentences. Paragraphs are short.
- **Asides answer the reader's obvious question** where it comes up, in a grey box headed with the
  question: "Why 160 mm?", "Why does 4063 catch other stations' damage?"
- **Verdicts, not scores.** Each repeater, route or cause gets one of: **Ruled in: first place to
  look**, **Still open**, **Leaning out**, **Ruled out**, or **Separate problem**, with *the deciding
  evidence, in plain words* beside it in one or two sentences. Put the numbers in the sentence.
- **The case for and against** the leading suspect, as two short lists headed **For:** and
  **Against:**. The *Against* list is never empty.
- **Other causes looked at**: the station itself, our own receivers, the weather or a real rise, each
  with its verdict and why.
- **What would settle it**: a two-column table, *Check* and *Settles*. Each row is something someone
  could do, worded as a possibility, and what its result would tell apart.
- **Side discovery**, when the work turned up something beyond the question.
- **What this rests on**: the assumptions, one line each. Mark each one where it is made, too
  ("on the pass ranges on record"). Always say here what was not run (for example the radio model).
- **Fade margins as numbers**, where the radio model was run: give a link's modelled fade margin in
  dB, against the bands ok from 6 dB, good from 15 dB.
- **Receivers are letters** (A, B, C), never names, ids or places.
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

1. **Title and meta line**: the question as the title; number, date, stations (name and station
   number), a status pill ("Open: Toowoomba is the first place to look, nothing is proven yet").
2. **The short answer**: the box above.
3. **Figures**, each with its caption, and an aside where the reader would ask why.
4. **The verdicts**: a table, *Where · Verdict · The deciding evidence, in plain words*.
5. **The case for and against** the leading suspect.
6. **Other causes looked at.**
7. **What would settle it.**
8. **Side discovery**, if there is one.
9. **What this rests on.**
10. **Footer**: method, data, queries and script paths (in our words), and *Words used here*.

Questions for the equipment owner go in *What would settle it* as checks.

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
| Which repeaters pass which addresses, and which repeater feeds which, comes from the North Coast ERTS pass-range diagram, as kept in the register; reports call these the pass ranges on record, with no date (`pass_range`, `repeater.notes`). It may be out of date. | `meganet.pass_range`, `meganet.repeater` |

Not yet confirmed. Ask the owner before relying on any of these:

- What the "canister" radio boards at the NSW stations and repeaters are (make and model), how
  their receivers behave when a signal fades, and what a PLL (phase-locked loop) fault would do to a frame.
- Whether a legacy repeater can relay a copy it hears from another repeater, so that copies loop,
  or whether it ignores repeats.
- What the ARRO quality codes (A, DD, MM, MX, PD, AN, ND) mean, and which marks the chart
  shows as "Data Quality" crosses or "Out of Service" triangles.
- Which route the Bureau's own copy of a reading takes to ARRO (its base stations and
  repeaters).
