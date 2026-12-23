#!/usr/bin/env python3
"""Flood-Net investigation 10: Hartigans Hill, does its pass range take in the worst stations?

A supplement to investigation 07. Reads data/investigations/2026-12-hartigans-hill-ranges/ranges.json
and investigation 07's addresses.json and stations.csv, and writes
investigations/2026-12-hartigans-hill-ranges.html. Then print it: node tools/investigations/pdf.mjs 10
"""
import csv, html, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data/investigations/2026-12-hartigans-hill-ranges'
D07 = ROOT / 'data/investigations/2026-12-northern-nsw-bad-routes'
OUT = ROOT / 'investigations/2026-12-hartigans-hill-ranges.html'
PDF = 'pdf/floodnet-investigation-10-hartigans-hill-ranges.pdf'

CSS = '''
    :root { color-scheme: light; --ink:#0b0b0b; --ink-2:#52514e; --muted:#898781; --bg:#fff; --map:#f6f4ee; --land-w:#efe6d2; --land-e:#e2eddb; --river:#8fb9d8; --panel:#f6f7f8;
            --line:#e1e0d9; --axis:#c3c2b7; --brand:#0b5cab; --s1:#2a78d6; --s2:#eb6834; }
    @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { color-scheme: dark; --ink:#f0efec;
            --ink-2:#c3c2b7; --bg:#121212; --panel:#1a1a19; --line:#2c2c2a; --axis:#383835; --brand:#6fb4ff;
            --s1:#3987e5; --s2:#d95926; --map:#1d1d1b; --land-w:#29251d; --land-e:#1e281e; --river:#3f7398; } }
    * { box-sizing: border-box; }
    body { margin:0; padding:1.5rem 16px 3rem; background:var(--bg); color:var(--ink);
           font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
    main { max-width:760px; margin:0 auto; } a { color:var(--brand); }
    .topbar { display:flex; justify-content:space-between; align-items:center; gap:.4rem .8rem; flex-wrap:wrap; margin:0 0 .4rem; }
    .crumb { font-size:12.5px; color:var(--ink-2); margin:0; }
    .btn { display:inline-flex; align-items:center; min-height:36px; padding:.3rem .8rem; border-radius:6px;
           border:1px solid var(--axis); background:var(--panel); color:var(--ink); font-size:12.5px; font-weight:600;
           text-decoration:none; white-space:nowrap; }
    .btn:hover { border-color:var(--brand); color:var(--brand); }
    h1 { font-size:22px; line-height:1.25; margin:0 0 .35rem; }
    h2 { font-size:15px; margin:1.1rem 0 .3rem; color:var(--brand); }
    p { margin:.35rem 0; } .meta { color:var(--ink-2); font-size:12.5px; margin:0 0 .7rem; }
    .pill { display:inline-block; padding:0 .5rem; border-radius:999px; border:1px solid var(--axis); font-size:11.5px; color:var(--ink-2); }
    .term { text-decoration:underline dotted var(--muted); text-underline-offset:2px; cursor:help; }
    .short { background:var(--panel); border:1px solid var(--line); border-left:3px solid var(--brand); border-radius:4px;
             padding:.55rem .9rem; margin:.5rem 0 .6rem; }
    .short ul { margin:.2rem 0; padding-left:1.1rem; } .short li { margin:.2rem 0; }
    .aside { border-left:3px solid var(--axis); padding-left:.6rem; color:var(--ink-2); font-size:13px; margin:.4rem 0; }
    figure { margin:.4rem 0 .6rem; } figcaption { font-size:12px; color:var(--ink-2); margin-top:.15rem; }
    .scroll { overflow-x:auto; } @media (max-width:620px) { .scroll svg.fig { min-width:600px; } }
    svg.fig { width:100%; height:auto; display:block; overflow:visible; font-family:system-ui,-apple-system,"Segoe UI",sans-serif; }
    .grid { stroke:var(--line); } .axis { stroke:var(--axis); }
    .tick { fill:var(--muted); font-size:9.5px; font-variant-numeric:tabular-nums; } .tick.strong { fill:var(--ink); font-weight:600; }
    .key { fill:var(--ink-2); font-size:10.5px; } .key.strong { fill:var(--ink); font-weight:600; }
    .note { fill:var(--ink-2); font-size:10px; } .maplab { fill:var(--ink-2); font-size:11px; }
    .mapbg { fill:var(--map); } .halo { fill:var(--map); stroke:var(--map); } .mapframe { stroke:var(--line); }
    .land-w { fill:var(--land-w); } .land-e { fill:var(--land-e); } .river { stroke:var(--river); }
    .quiet { fill:var(--line); opacity:.8; } .unused { fill:none; stroke:var(--axis); stroke-dasharray:2 2; }
    .rptr { fill:var(--ink); } .test-ring { stroke:var(--ink); stroke-width:1.6; }
    .link-ok { stroke:var(--ink-2); stroke-width:1.4; } .link-no { stroke:var(--muted); stroke-width:1.2; stroke-dasharray:4 3; }
    table.tally { border-collapse:collapse; width:100%; font-size:12.5px; margin:.3rem 0; }
    table.tally th, table.tally td { padding:.2rem .4rem; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
    table.tally thead th { color:var(--ink-2); font-weight:600; border-bottom:1px solid var(--axis); }
    table.tally td:first-child { font-weight:600; }
    table.verdicts td:first-child { width:24%; } table.verdicts td:nth-child(2) { width:9%; }
    .dot { display:inline-block; width:.7em; height:.7em; border-radius:50%; margin-right:.3em; vertical-align:-.05em; }
    .v-in { color:var(--s2); font-weight:600; } .v-open { color:var(--s1); font-weight:600; } .v-out { color:var(--ink-2); font-weight:600; }
    .two { display:grid; grid-template-columns:1fr 1fr; gap:1.2rem; } @media (max-width:620px) { .two { grid-template-columns:1fr; } }
    ul.tight, ol.tight { margin:.2rem 0; padding-left:1.1rem; } ul.tight li, ol.tight li { margin:.12rem 0; }
    .small { font-size:11.5px; color:var(--ink-2); }
    .chip { display:inline-block; padding:0 .35em; margin:.06em .2em .06em 0; border:1px solid var(--axis); border-radius:.3em; white-space:nowrap; font-variant-numeric:tabular-nums; }
    table.outcome td:first-child { width:30%; } table.steps td:nth-child(2) { width:46%; } table.steps td:nth-child(3), table.steps td:nth-child(4) { text-align:right; white-space:nowrap; }
    footer { margin-top:.8rem; padding-top:.5rem; border-top:1px solid var(--line); }
    .words { columns:3; column-gap:1.2rem; } .words p { margin:0 0 .1rem; break-inside:avoid; }
    @media print {
      .words { columns:5; column-gap:.6rem; font-size:6.2pt; }
      @page { size:A4; margin:10mm 11mm; }
      body { padding:0; font-size:8.2pt; line-height:1.27; } h1 { font-size:14.5pt; } h2 { font-size:10.2pt; margin:.4rem 0 .12rem; }
      p { margin:.18rem 0; } figure { margin:.15rem 0 .25rem; } figcaption { font-size:7.6pt; }
      .short { padding:.3rem .65rem; margin:.25rem 0; } .short li { margin:.06rem 0; }
      .small { font-size:6.9pt; } table.tally { font-size:7.4pt; } table.tally th, table.tally td { padding:.1rem .3rem; } .term { text-decoration:none; }
      main { max-width:none; } .topbar { display:none; } a { color:inherit; text-decoration:none; }
      .sheet { break-after:page; } .sheet:last-child { break-after:auto; }
      figure, .short, table.tally, .aside { break-inside:avoid; }
      .aside { font-size:8pt; }
    }
'''

WORDS = [
    ('Field station', 'A rain or river gauge that sends its own readings by radio.'),
    ('Repeater', 'A radio on a hill that hears field stations and sends their reports on again, louder.'),
    ('Pass range', 'The block of addresses a repeater is set to send on. It drops reports from any other address.'),
    ('Pass ranges on record', 'The pass ranges written down for each repeater. What is set on the repeaters now may differ.'),
    ('Slot', 'One of the repeater\'s numbered pass ranges, as its settings list them.'),
    ('Address', 'The number a field station sends with each reading, one per sensor.'),
    ('Copy', 'One report as heard. One report can be heard several times: from the station and from each repeater.'),
    ('Bad copy', 'A copy whose value is 16 counts or more from the clean value, investigation 04\'s rule.'),
    ('Hop', 'One radio step: station to repeater, or repeater to repeater or base.'),
    ('Fade margin', 'Decibels a link has to spare before it stops working, from the radio model. 6 dB or more is usable, 15 dB good, below 0 it should not work.'),
    ('Off-air capture', 'Receivers that listen to the channel and keep what they hear, apart from the network\'s own systems.'),
    ('The network\'s own record', 'The readings as the network\'s own receiving system took them in.'),
]
MEAN = dict(WORDS)


def esc(s):
    return html.escape(str(s), quote=True)


def term(text, word=None):
    return f'<span class="term" title="{esc(MEAN[word or text])}">{esc(text)}</span>'


def covered(addrs, ranges):
    return [a for a in addrs if any(lo <= a <= hi for lo, hi in ranges)]


def strip(before, now, marks):
    """Figure 1: station numbers 3445–3495, the range on record and the range set now."""
    x0, x1, w = 3445, 3495, 720
    X = lambda v: 70 + (v - x0) / (x1 - x0) * (w - 90)
    span = lambda lo, hi: (X(lo - .5), X(hi + .5) - X(lo - .5))
    o = [f'<svg class="fig" viewBox="0 0 {w} 170" role="img" aria-label="Pass range slot 3 before and now, with three of the worst stations marked">']
    for y, label, (lo, hi), col in [(14, 'On record', before, '#b9b8ad'), (42, 'Set now', now, '#2a78d6')]:
        a, b = span(lo, hi)
        o.append(f'<text x="62" y="{y + 13}" text-anchor="end" font-size="11" font-weight="600" fill="#898781">{label}</text>')
        o.append(f'<rect x="{a:.1f}" y="{y}" width="{b:.1f}" height="18" rx="3" fill="{col}"><title>{label}: {lo}–{hi}</title></rect>')
        o.append(f'<text x="{a + b + 6:.1f}" y="{y + 13}" font-size="10.5" fill="#898781">{lo}–{hi}</text>' if label == 'On record' else '')
    for v in range(3450, 3491, 10):
        o.append(f'<line stroke="#b9b8ad" x1="{X(v):.1f}" y1="66" x2="{X(v):.1f}" y2="72"/><text x="{X(v):.1f}" y="84" text-anchor="middle" font-size="10" fill="#898781">{v}</text>')
    for i, (name, lo, hi) in enumerate(marks):
        a, b = span(lo, hi)
        mid = a + b / 2
        anchor, dx = ('end', -4) if i == 0 else ('start', 4)
        o.append(f'<rect x="{a:.1f}" y="92" width="{b:.1f}" height="9" fill="#eb6834"><title>{esc(name)}: {lo}–{hi}</title></rect>')
        o.append(f'<line x1="{mid:.1f}" y1="101" x2="{mid:.1f}" y2="{112 + 18 * i}" stroke="#eb6834"/>')
        o.append(f'<text font-size="11" x="{mid + dx:.1f}" y="{122 + 18 * i}" text-anchor="{anchor}" fill="#eb6834">{esc(name)} ({lo}–{hi})</text>')
    o.append('</svg>')
    return '\n'.join(x for x in o if x)


def main():
    R = json.loads((DATA / 'ranges.json').read_text())
    addrs = json.loads((D07 / 'addresses.json').read_text())
    rows = {r['station_id']: r for r in csv.DictReader(open(D07 / 'stations.csv'))}
    before, now = R['before'], R['now']
    name = lambda sid: rows[sid]['name'] if sid in rows else sid

    gained, kept = [], []
    for sid, a in addrs.items():
        if sid == R['repeater']:
            continue
        if covered(a, now) and not covered(a, before):
            gained.append(sid)
        elif covered(a, before):
            kept.append(sid)
    gc = [s for s in gained if any(2200 <= x <= 2499 for x in addrs[s])]

    worst = []
    for sid in R['worst']:
        a = addrs[sid]
        slot = next(i + 1 for i, (lo, hi) in enumerate(now) if covered(a, [(lo, hi)]))
        worst.append((name(sid), f'{min(a)}–{max(a)}' if len(a) > 1 else str(a[0]), bool(covered(a, before)), slot, rows[sid]))
    marks = [(name(s), min(addrs[s]), max(addrs[s])) for s in R['worst'] if 3450 <= min(addrs[s]) <= 3490]
    marks.sort(key=lambda m: m[1])

    slot_rows = []
    for i, n in enumerate(now):
        b = [x for x in before if x[0] <= n[1] and x[1] >= n[0]]
        if b:
            was = b[0]
            bits = []
            if n[0] < was[0]: bits.append(f'{was[0] - n[0]} lower')
            if n[1] > was[1]: bits.append(f'{n[1] - was[1]} higher')
            ch = 'Wider: ' + ', '.join(bits) if bits else 'Same'
            slot_rows.append((i + 1, f'{was[0]}–{was[1]}', f'{n[0]}–{n[1]}', ch))
        else:
            slot_rows.append((i + 1, '–', f'{n[0]}–{n[1]}', 'New' + (' (Gold Coast numbers)' if n[0] < 3000 else '')))

    tr = lambda cells: '<tr>' + ''.join(f'<td>{c}</td>' for c in cells) + '</tr>'
    slots_html = '\n'.join(tr(r) for r in slot_rows)
    worst_html = '\n'.join(tr([esc(n), a, 'Yes' if was else 'No', f'Yes, slot #{s}',
                              f'{float(r["share"]) * 100:.1f}%' + (f' of {r["copies"]} copies' if int(r['copies']) < 100 else '')]) for n, a, was, s, r in worst)
    words_html = ''.join(f'<p><b>{esc(w)}</b> {esc(m)}</p>' for w, m in WORDS)
    cap = term('an independent off-air capture of the network\'s radio traffic', 'Off-air capture')

    page = f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Hartigans Hill: does its pass range take in the worst stations? — Flood-Net investigation 10</title>
  <meta name="description" content="A supplement to investigation 07: Hartigans Hill's pass ranges as set in the repeater now, against the pass ranges on record, and what that means for the five worst northern NSW stations.">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-hartigans-hill-ranges">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/hartigans_hill_ranges.py from data/investigations/2026-12-hartigans-hill-ranges/
       and investigation 07's files: edit the script and run it again rather than this file. Self-contained. -->
  <style>{CSS}</style>
</head>
<body>
<main>
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as A4 pages">⬇ Download PDF</a>
  </div>
  <h1>Hartigans Hill: does its pass range take in the worst stations?</h1>
  <p class="meta">Investigation 10 · 23 December 2026 · a supplement to <a href="2026-12-northern-nsw-bad-routes.html">investigation 07</a> ·
    Murwillumbah (Hartigans Hill) {term('repeater', 'Repeater')}, 58215 ·
    <span class="pill">Open: Hartigans Hill now passes all five, when it changed is not known</span></p>

  <div class="short">
    <p><strong>The short answer: yes. The {term('pass ranges', 'Pass range')} set in Hartigans Hill now take in all five of the
      worst stations, where the {term('pass ranges on record', 'Pass ranges on record')} took in two. That answers investigation 07's
      first open check, and Hartigans Hill moves from the only repeater that could fit to the first place to look. This is a lead, not a proof.</strong></p>
    <ul>
      <li><strong>{term('Slot', 'Slot')} #3 now runs 3450–3490</strong>, where the record had 3450–3459. That takes in Pottsville West
        Reservoir, Tyalgum Bridge and Banora WWTP (Figure 1).</li>
      <li><strong>Seven slots, not three:</strong> two are wider and four are new, two of them for Gold Coast stations (Table 1).</li>
      <li><strong>{len(gained)} more stations</strong> now pass through it, {len(gained) - len(gc)} in northern NSW and {len(gc)} on the Gold Coast.</li>
      <li><strong>When it changed is not known.</strong> The settings show today's ranges only, so they can't yet be lined up with the
        July and September dates.</li>
    </ul>
  </div>

  <h2>Figure 1 · Slot #3, on record and set now</h2>
  <figure class="scroll">{strip(before[0], now[2], marks)}
    <figcaption>Station {term('addresses', 'Address')} 3445 to 3495. Grey: the pass range on record. Blue: the range set in the repeater now,
      read off its own settings on 23 Dec 2026. Orange: three of the five worst stations.</figcaption></figure>

  <h2>Table 1 · Every slot, on record and set now</h2>
  <table class="tally">
    <thead><tr><th>Slot</th><th>Pass range on record</th><th>Set in the repeater now</th><th>Change</th></tr></thead>
    <tbody>
{slots_html}
    </tbody>
  </table>

  <h2>Table 2 · The five worst stations</h2>
  <table class="tally">
    <thead><tr><th>Station</th><th>Addresses</th><th>On the range on record</th><th>On the range set now</th><th>{term('Bad copies', 'Bad copy')} (inv. 07)</th></tr></thead>
    <tbody>
{worst_html}
    </tbody>
  </table>
  <p class="small">Bad copies are from {cap}, 12 Oct – 9 Dec 2026, as counted in investigation 07.</p>
</section>

<section class="sheet">
  <h2>The verdict, as it stands now</h2>
  <table class="tally verdicts">
    <thead><tr><th>Where</th><th>Verdict</th><th>The deciding evidence, in plain words</th></tr></thead>
    <tbody>
      <tr><td>Hartigans Hill</td><td class="v-in">Ruled in: first place to look</td><td>It is the only repeater that can hear all five, and its
        range set now passes all five. Investigation 07 said it would fit only if its range had been opened at 3461–3471; it has been.</td></tr>
      <tr><td>Tweed Heads (Duranbah), Mullumbimby (Chincogan)</td><td class="v-open">Still open</td><td>Their settings have not been read.
        On record, Chincogan already passes 3450–3490 and Duranbah 3450–3459.</td></tr>
    </tbody>
  </table>

  <div class="two">
    <div><p><b>For:</b></p><ul class="tight">
      <li>The widened slot #3 is the very block investigation 07 pointed at.</li>
      <li>Its own sensors are bad 11.5% of the time, the most of any repeater (investigation 07).</li>
    </ul></div>
    <div><p><b>Against:</b></p><ul class="tight">
      <li>The radio model still gives Banora → Hartigans Hill and Pottsville → Hartigans Hill {term('fade margins', 'Fade margin')} of 3.2 and 5.2 dB,
        and the simulation spoils 0.1% and 0.0% of their frames.</li>
      <li>Today's settings don't say when they changed, so they don't explain the three different worsening dates, or Boat Harbour
        getting worse in July.</li>
      <li>Other repeaters pass the same block too: on record, Chincogan and Goonellabah pass all of 3450–3490.</li>
    </ul></div>
  </div>

  <h2>Side discovery</h2>
  <p>Hartigans Hill's own {term('hop', 'Hop')} on to Tallai has a modelled fade margin of 0.1 dB, and the simulation spoils 7.4% of its frames
    (investigation 07). With slots #6 and #7 it now carries Gold Coast stations on that hop too, so a weak hop there could spoil more of them.</p>

  <h2>What would settle it</h2>
  <table class="tally outcome">
    <thead><tr><th>Check</th><th>Settles</th></tr></thead>
    <tbody>
      <tr><td>Find when the ranges were last changed, from site visit notes or the repeater's own log, if it keeps one</td><td>If the date lines up with
        the July and September worsening, Hartigans Hill looks very likely; if it is much older, it leans out.</td></tr>
      <tr><td>Read the ranges set in Duranbah and Chincogan the same way</td><td>Whether either also passes the block, and so could share the blame.</td></tr>
      <tr><td>Take 3461–3471 out of slot #3 for two to four weeks, if that could be considered</td><td>If Tyalgum, Banora and Pottsville get cleaner in
        the network's own record, the damage comes through Hartigans Hill.</td></tr>
    </tbody>
  </table>

  <h2>What this rests on</h2>
  <ul class="tight small">
    <li>The ranges set now are as read off a photo of the repeater's settings and confirmed by the owner, 23 Dec 2026.</li>
    <li>The ranges before are the pass ranges on record, as used in investigation 07.</li>
    <li>Station addresses, copies and bad shares are investigation 07's own files; nothing was fetched again.</li>
    <li>Fade margins and spoiled frames are modelled, from investigation 07. Nothing was measured, and the radio model was not run again.</li>
  </ul>

  <footer class="small">
    <p>Data: <code>data/investigations/2026-12-hartigans-hill-ranges/</code> and <code>data/investigations/2026-12-northern-nsw-bad-routes/</code>.
      Script: <code>tools/investigations/hartigans_hill_ranges.py</code>. Everything here is a suggestion, not a finding.</p>
    <div class="words"><p><b>Words used here.</b></p>{words_html}</div>
  </footer>
</section>
</main>
</body>
</html>
'''
    OUT.write_text(page)
    print(f'wrote {OUT.relative_to(ROOT)}: {len(gained)} gained ({len(gc)} Gold Coast), {len(kept)} kept')


if __name__ == '__main__':
    main()
