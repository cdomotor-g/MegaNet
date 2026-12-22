#!/usr/bin/env python3
"""Flood-Net investigation 07: which repeater could be sending the northern NSW stations' bad data into ARRO?

    python tools/investigations/northern_nsw_bad_routes_fetch.py      # stations, radio paths, raw copies (once)
    python tools/investigations/northern_nsw_bad_routes_weeks.py      # weekly bad shares, our own marks
    node   tools/investigations/northern_nsw_bad_routes_sim.mjs       # the Suspect repeater finder, owner's marks
    node   tools/investigations/northern_nsw_bad_routes_sim.mjs --set floodnet
    python tools/investigations/northern_nsw_bad_routes.py            # this page
    node   tools/investigations/pdf.mjs 07                            # its PDF

Reads data/investigations/2026-12-northern-nsw-bad-routes/ (finder_*.json from the app's 🕵️ Suspect repeater
tool, weekly.csv, stations.csv, addresses.json, area_stations.json, marks.json) and investigation 04's pass
ranges (the North Coast record) and exports of the Bureau's own record. Writes investigations/2026-12-northern-nsw-bad-routes.html.
The fade margins and frame damage are modelled; only the bad shares are counted.
"""

import csv
import datetime as dt
import html
import json
import math
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-routes')
D4 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
OUT = os.path.join(ROOT, 'investigations', '2026-12-northern-nsw-bad-routes.html')
PDF = 'pdf/floodnet-investigation-07-northern-nsw-bad-routes.pdf'
CSS_FROM = os.path.join(ROOT, 'investigations', '2026-11-hillcrest-wine-glass.html')

OK_DB = 6        # a hop under this is thin
MIN_WEEK = 20    # copies in a week before its share is shown

BAD5 = ['boat_harbour_rous_r', 'tyalgum_br_tya', 'banora_sewerage_tre', 'kynnumboon', 'cudgera_ck_potts']
OWNER = BAD5 + ['brays_creek_misty_mountain', 'limpinwood_bald_mountain', 'chillingham', 'durrumbul_brunswick',
                'jiggi_gwynne_rd', 'eungella_oxley_rive', 'mullumbimby_chincoga']
NAME = {
    'boat_harbour_rous_r': 'Boat Harbour', 'tyalgum_br_tya': 'Tyalgum Bridge', 'banora_sewerage_tre': 'Banora WWTP',
    'kynnumboon': 'Kynnumboon', 'cudgera_ck_potts': 'Pottsville West Reservoir',
    'brays_creek_misty_mountain': 'Brays Creek', 'limpinwood_bald_mountain': 'Limpinwood', 'chillingham': 'Chillingham',
    'durrumbul_brunswick': 'Durrumbul', 'jiggi_gwynne_rd': 'Jiggi', 'eungella_oxley_rive': 'Eungella',
    'mullumbimby_chincoga': 'Chincogan',
    'murwillumbah_hartigans_hill': 'Hartigans Hill', 'tweed_heads_duranba': 'Duranbah', 'numinbah': 'Numinbah',
    'burringbar_reservo': 'Burringbar Reservoir', 'kunghur_the_junction': 'Kunghur', 'goonellabah_wyreem': 'Goonellabah',
    'tallai_al': 'Tallai AL', 'tomewin_al': 'Tomewin AL', 'laheys_lookout_al': 'Laheys Lookout AL',
    'molendinar_al': 'Molendinar AL', 'coopers_shoot_repeat': 'Coopers Shoot', 'dunoon': 'Dunoon',
    'tuckombil': 'Tuckombil', 'tallebudgera_ck_rd_al': 'Tallebudgera Ck Rd AL',
}
# the owner's own words for two of them
OWN_NAME = {'mullumbimby_chincoga': 'Mullumbimby (Chincogan)', 'limpinwood_bald_mountain': 'Limpinwood (Bald Mountain)',
            'brays_creek_misty_mountain': 'Brays Creek (Misty Mountain)', 'boat_harbour_rous_r': 'Boat Harbour (Rous River)'}
KIND = {
    'field': ['Boat Harbour', 'Tyalgum Bridge', 'Tyalgum', 'Banora WWTP', 'Banora', 'Kynnumboon', 'Pottsville West Reservoir',
              'Pottsville', 'Brays Creek', 'Chillingham', 'Durrumbul', 'Jiggi', 'Eungella', 'Mullumbimby',
              'Extended Range AL', 'Burleigh Waters AL', 'Lower Springbrook AL', 'Upper Burringbar Rd'],
    'repeater': ['Hartigans Hill', 'Duranbah', 'Limpinwood', 'Chincogan', 'Burringbar Reservoir', 'Numinbah', 'Tallai AL',
                 'Tallai', 'Goonellabah', 'Kunghur', 'Tomewin AL', 'Laheys Lookout AL', 'Molendinar AL', 'Dunoon'],
}
_ALIAS = {'Tyalgum': 'Tyalgum Bridge', 'Banora': 'Banora WWTP', 'Pottsville': 'Pottsville West Reservoir',
          'Tallai': 'Tallai AL'}


def esc(s):
    return html.escape(str(s), quote=True)


def nf(n):
    return f'{n:,}'


def pct(x, d=0):
    return '–' if x is None else f'{100 * x:.{d}f}%'


def day(s):
    d = dt.date.fromisoformat(s) if isinstance(s, str) else s
    return f'{d.day} {d:%b %Y}'


def term(text, meaning):
    return f'<span class="term" title="{esc(meaning)}">{esc(text)}</span>'


WORDS = [
    ('Pass range', 'The block of station addresses a repeater is set to relay. Frames from any other address are ignored.'),
    ('On record', "Inside a repeater's pass range as our data capture has it: the North Coast pass-range diagram. "
                  'What is set on the repeaters now may differ.'),
    ('Radio-possible', 'The repeater can hear the station by the model, whatever its pass range says: the finder\'s '
                       '"ignore the pass ranges" switch.'),
    ('Fade margin', 'How far, in dB, a hop\'s modelled signal is above the weakest a receiver decodes. Thin under '
                    f'{OK_DB} dB, good from 15 dB.'),
    ('Thin', f'A hop with a fade margin under {OK_DB} dB: a little fading or an obstruction loses or spoils frames.'),
    ('Hop', 'One radio step: station to repeater, or repeater to repeater.'),
    ('Second hop', "The step after the first repeater, on to the next repeater or base."),
    ('Points', 'The finder\'s score for a repeater: 2 for each bad or worse station it can carry, 1 more when that hop is '
               'thin, minus 2 for each good station whose address it would carry too, 1 for each station that got better '
               'within 30 days of a worse one.'),
    ('Echoes', 'Copies of the signal bouncing off the hills, arriving a little after the direct one (the Echoes tool).'),
    ('Delay spread', 'How smeared in time the echoes are, in microseconds (µs). An ALERT bit lasts 3,333 µs.'),
    ('Damaged frames', 'The share of 3,000 simulated frames that arrive with wrong bits: what the receiver would pass on '
                       'as a reading that is not true.'),
    ('Lost frames', 'The share of simulated frames that do not arrive at all.'),
    ('Bad share', "The part of a station's copies 16 counts or more from the clean value (investigation 04's rule)."),
    ('Copy', 'One reading as our data capture heard it. The same reading can arrive as several copies, by several repeaters.'),
    ('Bureau export', 'A CSV of a sensor\'s readings downloaded from the Bureau\'s own record (Elements360).'),
]
W = dict(WORDS)
T = W.get


# ── data ────────────────────────────────────────────────────────────────────────

def jload(*p):
    return json.load(open(os.path.join(*p), encoding='utf-8'))


def load():
    st = {s['id']: s for s in jload(D, 'area_stations.json')}
    addr = jload(D, 'addresses.json')
    marks = jload(D, 'marks.json')['sets']
    pr = jload(D4, 'pass_ranges.json')['repeaters']
    fr = {m: jload(D, f'finder_{m}.json') for m in ('radio', 'records')}
    ff = {m: jload(D, f'finder_floodnet_{m}.json') for m in ('radio', 'records')}
    weekly = {}
    for r in csv.DictReader(open(os.path.join(D, 'weekly.csv'), encoding='utf-8')):
        weekly.setdefault(r['station_id'], {})[r['week']] = (int(r['copies']), int(r['bad']))
    shares = {r['station_id']: r for r in csv.DictReader(open(os.path.join(D, 'stations.csv'), encoding='utf-8'))}
    return st, addr, marks, pr, fr, ff, weekly, shares


def on_record(pr, addr, sid, rep):
    win = pr.get(rep, {}).get('pass')
    if win is None:
        return None
    return any(lo <= a <= hi for a in addr.get(sid, []) for lo, hi in win)


def arro_bits():
    """Boat Harbour's export from the Bureau's own record: how a count maps to metres, and the highest value."""
    fn = next(f for f in os.listdir(D4) if f.startswith('aem_Boat_Harbour'))
    rows = [r for r in csv.DictReader(open(os.path.join(D4, fn), encoding='utf-8-sig')) if r['Raw Value']]
    pts = sorted({(int(float(r['Raw Value'])), float(r['Value'])) for r in rows})
    (r0, v0), (r1, v1) = pts[0], pts[-1]
    per = (v1 - v0) / (r1 - r0)
    times = sorted(r['Reading'] for r in rows)
    return {'per': per, 'top_raw': r1, 'top_m': v1, 'from': times[0][:10], 'to': times[-1][:10], 'n': len(rows)}


# ── figures ─────────────────────────────────────────────────────────────────────

MARK_COL = {'worse': '#c62828', 'bad': '#ef6c00', 'good': '#2a78d6', 'better': '#2e7d32'}


def heat(weekly, shares, marks):
    """Weekly bad share for the owner's twelve stations, as a table of coloured cells."""
    weeks = sorted({w for s in OWNER for w in weekly.get(s, {})})
    own = marks['owner']['stations']

    def cell(c, b):
        if c < MIN_WEEK:
            return f'<td class="hc none">{c or ""}</td>'
        sh = b / c
        a = min(1, sh / 0.5) * .85 + .05
        ink = '#fff' if a > .5 else 'var(--ink)'
        return (f'<td class="hc" style="background:rgba(198,40,40,{a:.2f});color:{ink}" '
                f'title="{nf(b)} bad of {nf(c)} copies">{100 * sh:.0f}</td>')
    head = ''.join(f'<th class="hc">{dt.date.fromisoformat(w).day} {dt.date.fromisoformat(w):%b}</th>' for w in weeks)
    rows = []
    for sid in OWNER:
        m = own[sid]
        wk = weekly.get(sid, {})
        first = min((w for w, (c, _) in wk.items() if c), default=None)
        s = shares.get(sid)
        mk = m['mark'] + (f', from {day(m["date"])}' if m.get('date') else '')
        rows.append(f'<tr><td class="l nt"><i class="dot" style="background:{MARK_COL[m["mark"]]}"></i>{esc(NAME[sid])}</td>'
                    f'<td class="l">{mk}</td>'
                    + ''.join(cell(*wk.get(w, (0, 0))) for w in weeks)
                    + f'<td>{nf(int(s["copies"])) if s else "0"}</td><td>{pct(float(s["share"]), 0) if s else "–"}</td></tr>')
    return weeks, f'''<table class="tally heat">
    <thead><tr><th class="l">Station</th><th class="l">Owner's mark (Bureau's graphs)</th>{head}<th>Copies</th>
      <th>{term("Bad share", T("Bad share"))}</th></tr></thead>
    <tbody>{''.join(rows)}</tbody></table>'''


def svg_addresses(pr, addr, marks):
    """The pass ranges on record of the Tweed repeaters along the address line, with the owner's stations on top."""
    spans = [(3448, 3492), (7146, 7202)]
    reps = ['murwillumbah_hartigans_hill', 'tweed_heads_duranba', 'mullumbimby_chincoga', 'goonellabah_wyreem',
            'limpinwood_bald_mountain', 'numinbah', 'kunghur_the_junction', 'burringbar_reservo']
    own = marks['owner']['stations']
    w, l, gap, t, rh = 720, 112, 14, 50, 11
    n = sum(b - a for a, b in spans)
    px = (w - l - gap - 6) / n
    h = t + rh * len(reps) + 26
    x0 = [l, l + (spans[0][1] - spans[0][0]) * px + gap]

    def X(a):
        for i, (lo, hi) in enumerate(spans):
            if lo <= a <= hi:
                return x0[i] + (a - lo) * px
        return None
    out = [f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="Pass ranges on record and the owner\'s stations\' addresses">']
    # station bands
    labels = {}
    for sid, m in own.items():
        for a in addr.get(sid, []):
            x = X(a)
            if x is None:
                continue
            out.append(f'<rect x="{x - px / 2:.1f}" y="{t - 4}" width="{px:.1f}" height="{h - t - 18:.1f}" '
                       f'fill="{MARK_COL[m["mark"]]}" opacity=".16"/>'
                       f'<rect x="{x - px / 2:.1f}" y="{t - 10}" width="{px:.1f}" height="6" fill="{MARK_COL[m["mark"]]}"/>')
            labels.setdefault(sid, []).append(x)
    for sid, xs in labels.items():
        x = sum(xs) / len(xs)
        nm = NAME[sid].replace(' West Reservoir', '').replace(' WWTP', '').replace(' Bridge', '')
        out.append(f'<text class="note" transform="translate({x + 2:.1f},{t - 13}) rotate(-35)">{esc(nm)}</text>')
    for i, r in enumerate(reps):
        y = t + i * rh
        hl = r == 'murwillumbah_hartigans_hill'
        out.append(f'<text class="key{" strong" if hl else ""}" x="{l - 6}" y="{y + 9}" text-anchor="end">{esc(NAME[r])}</text>')
        for lo, hi in pr[r]['pass']:
            for a, b in spans:
                s, e = max(lo, a), min(hi, b)
                if s <= e:
                    out.append(f'<rect class="bar{" tw" if hl else ""}" x="{X(s) - px / 2:.1f}" y="{y + 2}" '
                               f'width="{(e - s + 1) * px:.1f}" height="{rh - 4}" opacity=".85"/>')
    for i, (a, b) in enumerate(spans):
        for v in range(a + (5 - a % 5) % 5, b + 1, 5 if i == 0 else 10):
            out.append(f'<text class="tick" x="{X(v):.1f}" y="{h - 8}" text-anchor="middle">{v}</text>')
        out.append(f'<line class="axis" x1="{X(a):.1f}" x2="{X(b):.1f}" y1="{h - 20}" y2="{h - 20}"/>')
    # the block that Hartigans Hill would need
    xa, xb = X(3461) - px / 2, X(3471) + px / 2
    out.append(f'<rect x="{xa:.1f}" y="{t - 4}" width="{xb - xa:.1f}" height="{rh + 2}" fill="none" stroke="var(--s2)" '
               'stroke-width="1.4" stroke-dasharray="4 2"/>')
    out.append('</svg>')
    return '\n'.join(out)


def svg_map(st, pr, addr, fr):
    box = (153.12, 153.62, -28.58, -28.02)   # w, e, s, n
    w = 300
    kx = math.cos(math.radians(28.4))
    h = int(w * (box[3] - box[2]) / ((box[1] - box[0]) * kx))
    X = lambda lo: (lo - box[0]) / (box[1] - box[0]) * w  # noqa: E731
    Y = lambda la: (box[3] - la) / (box[3] - box[2]) * h  # noqa: E731
    P = lambda i: (X(st[i]['lon']), Y(st[i]['lat']))  # noqa: E731
    top = fr['radio']['result']['suspects'][0]
    hh = top['id']
    out = [f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="Map of the stations, Hartigans Hill and its hops">',
           f'<rect x="0" y="0" width="{w}" height="{h}" fill="var(--panel)" stroke="var(--line)"/>']
    for la in (-28.1, -28.3, -28.5):
        out.append(f'<line class="grid" x1="0" x2="{w}" y1="{Y(la):.1f}" y2="{Y(la):.1f}"/>'
                   f'<text class="tick" x="2" y="{Y(la) - 2:.1f}">{-la:.1f}°S</text>')
    border = [(153.12, -28.26), (153.17, -28.24), (153.22, -28.23), (153.26, -28.22),
              (153.32, -28.24), (153.37, -28.22), (153.42, -28.20), (153.47, -28.18), (153.55, -28.165)]
    out.append('<polyline fill="none" stroke="var(--axis)" stroke-dasharray="5 3" points="'
               + ' '.join(f'{X(lo):.1f},{Y(la):.1f}' for lo, la in border) + '"/>')
    out.append(f'<text class="note" x="{X(153.14):.1f}" y="{Y(-28.215):.1f}">QLD</text>'
               f'<text class="note" x="{X(153.14):.1f}" y="{Y(-28.285):.1f}">NSW</text>')
    # hops into Hartigans Hill from the five bad stations; and on to Tallai
    hx, hy = P(hh)
    for e in top['explains']:
        x, y = P(e['id'])
        rec = on_record(pr, addr, e['id'], hh)
        col = 'var(--s2)' if e['db'] < OK_DB else 'var(--ink-2)'
        out.append(f'<line x1="{x:.1f}" y1="{y:.1f}" x2="{hx:.1f}" y2="{hy:.1f}" stroke="{col}" stroke-width="1.6"'
                   + ('' if rec else ' stroke-dasharray="4 3"') + '/>')
    tx, ty = P('tallai_al')
    out.append(f'<line x1="{hx:.1f}" y1="{hy:.1f}" x2="{tx:.1f}" y2="{ty:.1f}" stroke="var(--s2)" stroke-width="1.2" '
               'stroke-dasharray="1.5 2.5"/>')
    reps = ['murwillumbah_hartigans_hill', 'tweed_heads_duranba', 'limpinwood_bald_mountain', 'mullumbimby_chincoga',
            'burringbar_reservo', 'numinbah', 'kunghur_the_junction', 'tallai_al', 'tomewin_al']
    for r in reps:
        x, y = P(r)
        big = r == hh
        s = 5 if big else 3.8
        out.append(f'<rect x="{x - s:.1f}" y="{y - s:.1f}" width="{2 * s}" height="{2 * s}" fill="var(--ink-2)" '
                   f'stroke="{"var(--s2)" if big else "#fff"}" stroke-width="{1.6 if big else .8}"/>')
        nm = NAME[r].replace(' AL', '').replace(' Reservoir', ' Res.')
        right = r in ('tweed_heads_duranba', 'mullumbimby_chincoga', 'burringbar_reservo', 'limpinwood_bald_mountain')
        dy = 4 if big else 3
        out.append(f'<text class="key" style="font-size:9px{";font-weight:600" if big else ""}" x="{x + (-7 if right else 7):.1f}" '
                   f'y="{y + dy:.1f}" text-anchor="{"end" if right else "start"}">{esc(nm)}</text>')
    own = jload(D, 'marks.json')['sets']['owner']['stations']
    for sid, m in own.items():
        if sid in reps:
            continue
        if st[sid]['lat'] < box[2]:
            continue
        x, y = P(sid)
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3.6" fill="{MARK_COL[m["mark"]]}" stroke="#fff" stroke-width=".8"/>')
        nm = NAME[sid].replace(' West Reservoir', '').replace(' WWTP', '').replace(' Bridge', '')
        left = sid in ('cudgera_ck_potts', 'banora_sewerage_tre', 'durrumbul_brunswick', 'boat_harbour_rous_r')
        dy = {'kynnumboon': -6, 'boat_harbour_rous_r': 11, 'chillingham': -6}.get(sid, 3)
        out.append(f'<text class="key" style="font-size:8.5px" x="{x + (-6 if left else 6):.1f}" y="{y + dy:.1f}" '
                   f'text-anchor="{"end" if left else "start"}">{esc(nm)}</text>')
    out.append('</svg>')
    return '\n'.join(out)


# ── page ────────────────────────────────────────────────────────────────────────

_KIND_OF = {n: k for k, ns in KIND.items() for n in ns}
_NAME_RE = re.compile(r"\b(" + "|".join(re.escape(n) for n in sorted(_KIND_OF, key=len, reverse=True))
                      + r")((?:'s)?)(?![\w\[])")
_SKIP_RE = re.compile(r'(<svg.*?</svg>|<h1.*?</h1>|<h2.*?</h2>|<p class="meta">.*?</p>|<span class="term"[^>]*>|<[^>]+>)', re.S)
_BLOCK = ('<p', '<li', '<td', '<th', '<caption', '<figcaption', '<dd')


def tag_kinds(text):
    out, seen, skip = [], set(), False
    for part in _SKIP_RE.split(text):
        if not part:
            continue
        if part.startswith('<'):
            if part.startswith(_BLOCK):
                seen, skip = set(), bool(re.search(r'class="[^"]*\bnt\b', part))
            out.append(part)
            continue
        if skip:
            out.append(part)
            continue

        def sub(m):
            key = _ALIAS.get(m.group(1), m.group(1))
            if key in seen:
                return m.group(0)
            seen.add(key)
            return f'{m.group(0)} <span class="tag">[{_KIND_OF[m.group(1)]}]</span>'
        out.append(_NAME_RE.sub(sub, part))
    return ''.join(out)


def css():
    s = open(CSS_FROM, encoding='utf-8').read()
    s = s[s.index('<style>') + 7:s.index('</style>')]
    return s + '''
    .tag { font-size: .82em; color: var(--ink-2); white-space: nowrap; }
    .assume { border-left: 3px solid var(--axis); padding-left: .5rem; margin: .25rem 0; }
    .assume b { color: var(--ink-2); }
    .words { columns: 2; column-gap: 1.2rem; } .words p { margin: 0 0 .1rem; break-inside: avoid; }
    .row.map { grid-template-columns: 290px 1fr; }
    table.tally td.l, table.tally th.l { text-align: left; }
    table.heat td.hc, table.heat th.hc { text-align: center; padding: 1px 2px; min-width: 2.1em; font-size: 11px; }
    table.heat td.none { color: var(--muted); }
    i.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: .3rem; }
    table.reps td { vertical-align: top; }
    table.rank td, table.rank th { text-align: left !important; vertical-align: top; }
    table.rank td:first-child { font-weight: 600; }
    table.rank col.c1 { width: 21%; } table.rank col.c2, table.rank col.c3 { width: 28%; }
    .thin { color: var(--s2); font-weight: 600; }
    @media (max-width: 620px) { .row.map { grid-template-columns: 1fr; } }
    @media print {
      table.rank, table.reps, table.hops, table.heat { font-size: 7.3pt; }
      table.heat td.hc, table.heat th.hc { font-size: 7pt; }
      .row.map { grid-template-columns: 190px 1fr; }
    }
  '''


def build():
    st, addr, marks, pr, fr, ff, weekly, shares = load()
    own = marks['owner']['stations']
    rad = fr['radio']['result']['suspects']
    rec = {s['id']: s for s in fr['records']['result']['suspects']}
    top = rad[0]
    hh = top['id']
    weeks, heat_html = heat(weekly, shares, marks)
    ab = arro_bits()
    first_heard = {sid: min((w for w, (c, _) in weekly.get(sid, {}).items() if c), default=None) for sid in OWNER}
    fh = sorted(d for d in first_heard.values() if d)
    E = {e['id']: e for e in top['explains']}
    off_rec = [e for e in top['explains'] if not on_record(pr, addr, e['id'], hh)]
    off_db = [e['db'] for e in off_rec]
    onward = {o['id']: o for o in top['onward']}
    best_rec = max(len(s['explains']) for s in rec.values() if s['kind'] == 'repeater')

    # every simulated hop, once
    sims = {}
    for m in ('radio', 'records'):
        for s in fr[m]['sims']:
            if s.get('state') == 'done':
                sims[s['k']] = s['summary']

    def short(sid):
        return NAME.get(sid) or st.get(sid, {}).get('name', sid)

    def hop_row_data(k, s):
        a, b = k.split('>')
        is_st = a in own and a not in ('limpinwood_bald_mountain', 'mullumbimby_chincoga')
        r = on_record(pr, addr, a, b) if is_st else None
        pts = ((1 if s['marginDb'] < OK_DB else 0) + (1 if s['marginDb'] < 1 else 0)
               + (1 if s['damaged'] >= .01 else 0) + (1 if s['damaged'] >= .05 else 0) + (1 if r else 0))
        return {'a': a, 'b': b, 's': s, 'rec': r, 'pts': pts, 'first': is_st}
    hops = sorted((hop_row_data(k, s) for k, s in sims.items()),
                  key=lambda h: (-h['pts'], -h['s']['damaged'], h['s']['marginDb']))

    def hop_row(i, h):
        s = h['s']
        rec_txt = '–' if h['rec'] is None else 'yes' if h['rec'] else 'no'
        m = s['marginDb']
        return (f'<tr{" class=hl" if i == 0 else ""}><td>{i + 1}</td>'
                f'<td class="l nt">{esc(short(h["a"]))} → {esc(short(h["b"]))}</td>'
                f'<td class="l">{"first" if h["first"] else "second"}</td><td>{rec_txt}</td>'
                f'<td{" class=thin" if m < OK_DB else ""}>{m:.1f}</td><td>{s["echoes"]}</td><td>{s["spreadUs"]:.1f}</td>'
                f'<td>{pct(s["damaged"], 1)}</td><td>{pct(s["lost"], 1)}</td><td>{h["pts"]}</td></tr>')

    def rep_row(i, s):
        ex = ', '.join(f'<span{" class=thin" if e["weak"] else ""}>{esc(short(e["id"]))} {e["db"]:.0f}</span>'
                       + ('' if on_record(pr, addr, e['id'], s['id']) else '*')
                       for e in s['explains'])
        r = rec.get(s['id'])
        nrec = sum(1 for sid in BAD5 if on_record(pr, addr, sid, s['id']))
        recd = '–' if s['id'] not in pr else f'{nrec} of 5'
        sim = s.get('sim') or (r or {}).get('sim')
        return (f'<tr{" class=hl" if i == 0 else ""}><td>{i + 1}</td><td class="l nt">{esc(short(s["id"]))}</td>'
                f'<td class="l nt">{ex}</td><td>{recd}</td><td>{s["points"]}</td>'
                f'<td>{r["points"] if r else "–"}</td><td>{pct(sim["damaged"], 1) if sim else "–"}</td></tr>')

    fn = ff['radio']['result']['suspects'][:4]
    dur = {e['id']: e['db'] for e in next(s for s in rad if s['id'] == 'tweed_heads_duranba')['explains']}
    ty = shares['tyalgum_br_tya']

    p1 = f'''
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <!-- This page as printed, made by tools/investigations/pdf.mjs: run it again after this script. -->
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as three A4 pages">⬇ Download PDF</a>
  </div>
  <h1>Northern NSW: which repeater could be sending the bad data?</h1>
  <p class="meta">Investigation 07 · 9 December 2026 · the owner's twelve northern NSW stations and the Tweed repeaters,
    151.5 MHz · follows investigations <a href="2026-12-northern-nsw-bad-data.html">04</a>,
    <a href="2026-12-limpinwood-repeater.html">05</a> and <a href="2026-12-northern-nsw-rf-changes.html">06</a> ·
    <span class="pill">Open: one repeater fits all five, but the dates can't be checked from our data capture</span></p>

  <div class="tldr">
    <ul>
      <li><strong>When did they get worse?</strong> Our data capture can't say. It has heard these stations only since the
        week of {day(fh[0])} (through Tallai AL), and the {term("exports of the Bureau's own record", T("Bureau export"))} on file start on {day(ab['from'])},
        so the owner's July and late-September dates are all before either. From {day(fh[0])} to 9 Dec there is no lasting
        step at any of the twelve (Figure 1).</li>
      <li><strong>One repeater fits all five bad stations:</strong> Hartigans Hill. With the
        {term("pass ranges", T("Pass range"))} ignored, it is the only repeater the model says can hear Boat Harbour,
        Tyalgum Bridge, Banora, Kynnumboon and Pottsville ({top['points']} {term("points", T("Points"))}; next,
        Duranbah {rad[1]['points']}). Three of them, Pottsville, Tyalgum and Banora, are not {term("on record", T("On record"))}
        for it; their addresses are one block, {min(min(addr[e['id']]) for e in off_rec)}–{max(max(addr[e['id']]) for e in off_rec)},
        and their hops to it are {term("thin", T("Thin"))}: {min(off_db):.1f}–{max(off_db):.1f} dB. A pass range opened to
        take in that block would fit the owner's theory.</li>
      <li><strong>With the pass ranges on record,</strong> no repeater can carry more than {best_rec} of the five, and Banora
        reaches no recorded repeater the model says can hear it. So either a range is set wider than the record or the Bureau
        gets these stations some way not on it.</li>
      <li><strong>The thinnest hops the radio simulation found:</strong> Boat Harbour to Chincogan (on record,
        {sims['boat_harbour_rous_r>mullumbimby_chincoga']['marginDb']:.1f} dB,
        {pct(sims['boat_harbour_rous_r>mullumbimby_chincoga']['damaged'], 1)} of frames
        {term("damaged", T("Damaged frames"))}) and to Duranbah (on record,
        {sims['boat_harbour_rous_r>tweed_heads_duranba']['marginDb']:.1f} dB,
        {pct(sims['boat_harbour_rous_r>tweed_heads_duranba']['damaged'], 1)}); on the
        {term("second hop", T("Second hop"))}, Limpinwood to Duranbah and Hartigans Hill to Tallai.</li>
      <li><strong>The 5, 10, 15 and 20 m bands</strong> fit bits being set in the reading: in Boat Harbour's export from the Bureau's own record one
        count is {100 * ab['per']:.1f} cm, so the bits worth 512 and 1,024 counts add {5.12 * ab['per'] / .01:.1f} and
        {10.24 * ab['per'] / .01:.1f} m, and the top of the range is {ab['top_m']:.1f} m. That is frame damage on the air,
        as in investigation 04, not a sensor fault.</li>
    </ul>
  </div>

  <h2>What was looked at</h2>
  <p>The owner's list of 9 Dec 2026 from the Bureau's graphs: five bad (two of them worse from a date), five less bad and two
    better. Our own copies of these stations, 12 Oct – 9 Dec 2026, scored by investigation 04's rule, a week at a
    time. The pass ranges on record (the North Coast diagram, as in investigation 04). And the new
    🕵️ Suspect repeater tool, run in the app on the owner's marks: every hop from the fade margin layer (Longley–Rice over
    30 m terrain, the positions and radios on file), each repeater and each two-hop route scored, once by the pass ranges on
    record and once {term("radio-possible", T("Radio-possible"))}, and the top three's hops simulated with the Echoes
    tool for {term("echoes", T("Echoes"))}, {term("delay spread", T("Delay spread"))} and damaged frames.</p>
  <p class="assume"><b>Assumption:</b> the owner's dates, read off the Bureau's graphs, are roughly right. Nothing here can
    confirm them.</p>
  <p class="assume"><b>Assumption:</b> Extended Range AL (531116) is left out: our data capture places it on the Atherton
    Tablelands, Queensland, far from the Tweed (question 1).</p>

  <figure>{heat_html}
    <figcaption><b>Figure 1.</b> Our weekly {term("bad share", T("Bad share"))} for the owner's twelve, in %, by
      week starting; darker is worse. Blank or grey: fewer than {MIN_WEEK} {term("copies", T("Copy"))} that week. Our data capture
      hears them only through Tallai AL, where Kynnumboon, Jiggi and Durrumbul hardly arrive. Tyalgum Bridge is
      {pct(float(ty['first3_share']))} bad in the first three weeks and {pct(float(ty['last3_share']))} in the last three;
      Eungella peaks in the week of 9 Nov. None of these is the change the owner sees in July or September.</figcaption>
  </figure>
  <p>Our own view points elsewhere: marking stations by our copies instead of the owner's, the finder
    ranks {', '.join(f'{esc(short(s["id"]))} ({s["points"]})' for s in fn)}, mostly for Burringbar and Gold Coast stations that reach
    our data capture over thin last hops to Tallai. That is our route, not the Bureau's.</p>

</section>'''

    p2 = f'''
<section class="sheet">
  <h2>Repeaters that could explain the five, ranked</h2>
  <table class="tally reps">
    <thead><tr><th>#</th><th class="l">Repeater</th><th class="l">Bad stations it can hear, fade margin in dB
      (* not on record)</th><th>On record for</th><th>Points, radio-possible</th><th>Points, on record</th>
      <th>Worst damaged frames</th></tr></thead>
    <tbody>{''.join(rep_row(i, s) for i, s in enumerate(rad[:7]))}</tbody>
    <caption>The Suspect repeater finder on the owner's marks, ranked radio-possible. Points: 2 for each bad or worse
      station the repeater can hear, 1 more when that hop is {term("thin", T("Thin"))} (orange, under {OK_DB} dB); minus 2
      for each good station inside the address blocks it would have to pass; 1 for each better station within 30 days of a
      worse one. "On record": the pass ranges must include the station. Worst damaged frames: the worst simulated hop into
      or on from it. A guide to where to look first, not a measure of cause.</caption>
  </table>

  <div class="row map">
    <figure>{svg_map(st, pr, addr, fr)}</figure>
    <div>
      <p class="small"><b>Figure 2.</b> The owner's stations: red worse, orange bad, blue less bad, green better. Squares:
        repeaters. Jiggi is off the map to the south-west. Lines: the five bad stations' hops to Hartigans Hill, solid if on record, dashed if not, orange if
        thin. Dotted: Hartigans Hill to Tallai AL. Dashed grey: the state border, roughly.</p>
      <p>Hartigans Hill's own hops in are not the weak point in the model: the Echoes simulation damages
    {pct(sims[f'banora_sewerage_tre>{hh}']['damaged'], 1)} of Banora's frames to it at {E['banora_sewerage_tre']['db']:.1f} dB and
    none of Tyalgum's or Pottsville's. A fade margin of 3–6 dB still leaves little room: a few dB of model error, a
    tree or a tired antenna takes it to nothing. Its weakest way on is to Tallai AL ({onward['tallai_al']['db']:.1f} dB,
    {pct(sims[f'{hh}>tallai_al']['damaged'], 1)} damaged), the way our data capture hears it; the strongest is to Duranbah
    ({onward['tweed_heads_duranba']['db']:.0f} dB). Which way the Bureau's copies go is not known.</p>

    </div>
  </div>
  <figure>{svg_addresses(pr, addr, marks)}
        <figcaption><b>Figure 3.</b> Pass ranges on record, addresses 3448–3492 and 7146–7202 (Mullumbimby, Jiggi and
          Durrumbul are above 7470). Bars: the addresses each repeater passes; Hartigans Hill in orange. Shaded columns:
          the owner's stations, coloured as in Figure 2. The dashed box is the block 3461–3471 (Pottsville, Tyalgum,
          Banora) that Hartigans Hill does not pass on record.</figcaption>
  </figure>

  <h2>Hops ranked by the radio simulation</h2>
  <table class="tally hops">
    <thead><tr><th>#</th><th class="l">{term("Hop", T("Hop"))}</th><th class="l">Step</th><th>On record</th>
      <th>{term("Fade margin", T("Fade margin"))}, dB</th><th>{term("Echoes", T("Echoes"))}</th>
      <th>{term("Delay spread", T("Delay spread"))}, µs</th><th>{term("Damaged", T("Damaged frames"))}</th>
      <th>{term("Lost", T("Lost frames"))}</th><th>Points</th></tr></thead>
    <tbody>{''.join(hop_row(i, h) for i, h in enumerate(hops[:8]))}</tbody>
    <caption>Every hop the finder simulated (the top three suspects' hops in, and their weakest way on), 3,000 frames each
      with the finder's fade margin. Points: fade margin under {OK_DB} dB 1, under 1 dB 1 more; damaged frames 1% or more 1,
      5% or more 1 more; on record 1 (a hop the network is set to use). The top eight of {len(hops)}. A guide to where to look
      first, not a measure of cause.</caption>
  </table>

</section>'''

    p3 = f'''
<section class="sheet">
  <h2>Possibilities, ranked by how well the data supports them</h2>
  <table class="tally rank">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup>
    <thead><tr><th>Possibility</th><th>For</th><th>Against</th><th>What would tell it apart</th></tr></thead>
    <tbody>
      <tr><td>1. A pass range on Hartigans Hill opened to take in 3461–3471 (Pottsville, Tyalgum, Banora)</td>
        <td>The only repeater that can hear all five. The three not on record are one address block, on thin hops
          ({min(off_db):.1f}–{max(off_db):.1f} dB). Legacy ALERT frames carry no checksum, so a spoiled copy arriving
          alongside a good one is passed on as a reading.</td>
        <td>The simulation spoils few frames on those hops. Boat Harbour and Kynnumboon are already on its record, so this
          doesn't explain Boat Harbour's July change. Three different dates suggest more than one change.</td>
        <td>Hartigans Hill's pass ranges as set now; whether the Bureau's own record notes which repeater or base each reading came in by.</td></tr>
      <tr><td>2. Boat Harbour's recorded thin hops, to Chincogan and Duranbah</td>
        <td>Both on record and the two worst first hops in the simulation
          ({pct(sims['boat_harbour_rous_r>mullumbimby_chincoga']['damaged'], 1)} and
          {pct(sims['boat_harbour_rous_r>tweed_heads_duranba']['damaged'], 1)} damaged; Duranbah's with
          {sims['boat_harbour_rous_r>tweed_heads_duranba']['echoes']} echoes).</td>
        <td>On record already, so something else would have had to change in July (gear, antenna, trees, a repeater
          switched back on). Nothing in our data capture shows it.</td>
        <td>Work done at Chincogan or Duranbah around July 2026; Boat Harbour's export from the Bureau's own record back to June.</td></tr>
      <tr><td>3. A thin second hop, for Tyalgum through Limpinwood</td>
        <td>Tyalgum is on record for Limpinwood, whose way on to Duranbah is the worst hop simulated
          ({pct(sims['limpinwood_bald_mountain>tweed_heads_duranba']['damaged'], 1)} damaged,
          {pct(sims['limpinwood_bald_mountain>tweed_heads_duranba']['lost'], 1)} lost). Our data capture sees Tyalgum
          {pct(float(ty['share']))} bad.</td>
        <td>Limpinwood's own sensors are on the owner's less-bad list (if they go out the same way: not known). Limpinwood's
          position on file moved on 7 Dec, which changes its hops by up to 18 dB.</td>
        <td>Limpinwood's true position and onward path; the Bureau's Tyalgum copies against Limpinwood's own.</td></tr>
      <tr><td>4. A change at the Bureau's end, not the radio path</td>
        <td>Our data capture shows no step; the owner's dates differ by station.</td>
        <td>The bands fit radio damage, and our data capture sees the same stations bad by its own route. Our window starts
          after every date, so it can't compare.</td>
        <td>Exports of the Bureau's own record for the five back to May 2026; what changed on the Bureau's receiving side then.</td></tr>
      <tr><td>5. Duranbah opened wider</td>
        <td>{rad[1]['points']} points; it can hear four of the five, Banora and Pottsville strongly, neither on record.</td>
        <td>Those hops are strong ({dur['banora_sewerage_tre']:.1f} and {dur['cudgera_ck_potts']:.1f} dB), so copies by
          Duranbah would be clean in the model.</td>
        <td>Duranbah's pass ranges as set now.</td></tr>
    </tbody>
  </table>

  <div class="two">
    <div>
      <h2>Assumptions</h2>
      <p class="assume small"><b>Assumption:</b> the owner's dates are roughly right; the pass ranges on record are the
        North Coast diagram.</p>
      <p class="assume small"><b>Assumption:</b> the positions, antennas and radios on file are right. Limpinwood's
        position changed on 7 Dec 2026; this run uses the new one.</p>
      <p class="assume small"><b>Assumption:</b> the Bureau's copies reach it through the NSW repeaters, and it keeps a spoiled
        copy when one arrives. Neither is known.</p>
      <p class="assume small"><b>Assumption:</b> the modelled fade margins are good to a few dB; a few dB either way
        reorders hops near {OK_DB} dB.</p>
      <h2>What could be considered</h2>
      <ul class="small">
        <li>Reading Hartigans Hill's pass ranges as set now against 3450–3459, 7148–7183, 7185–7199; if it passes
          3461–3471, closing that block and watching the three stations.</li>
        <li>Exports of the Bureau's own record for the five back to May 2026, to date each change.</li>
        <li>Running the 🕵️ Suspect repeater tool (map, Tools; its worked example "Northern NSW, investigation 07") again with confirmed dates,
          and opening any hop in Echoes or Radio from its results.</li>
      </ul>
    </div>
    <div>
      <h2>Questions for the equipment owner</h2>
      <ul class="small">
        <li>1. Extended Range AL, 531116: our data capture places it on the Atherton Tablelands. Is that the station meant?</li>
        <li>2. What are Hartigans Hill's, Duranbah's and Chincogan's pass ranges now, and did any change in mid-2026?</li>
        <li>3. Where does the Bureau receive the Tweed stations: which base, fed by which repeater?</li>
        <li>4. Does the Bureau's own record show which path each reading came in by?</li>
        <li>5. Was work done at Chincogan, Duranbah, Hartigans Hill or Limpinwood around early July or late September?</li>
        <li>6. Where exactly is the Limpinwood repeater?</li>
      </ul>
    </div>
  </div>

  <footer class="small">
    <p>Method: our public API, stations within 55 km of the Tweed, copies 12 Oct – 9 Dec 2026, scored by
      investigation 04's rule; pass ranges from investigation 04 (on record); the 🕵️ Suspect repeater tool
      (<code>suspect-finder.js</code>, <code>map-suspect.js</code>) run in the app on 9 Dec 2026, hops from the fade margin
      layer, frames simulated with Echoes (<code>multipath.js</code>). Files:
      <code>data/investigations/2026-12-northern-nsw-bad-routes/</code>,
      <code>tools/investigations/northern_nsw_bad_routes*</code>.</p>
    <div class="words"><p><b>Words used here.</b></p>{"".join(f"<p><b>{esc(k)}</b> {esc(v)}</p>" for k, v in WORDS)}</div>
  </footer>
</section>'''

    desc = ('Which repeater could be sending the northern NSW stations\' bad data into the Bureau\'s own record: every repeater and two-hop '
            'route scored against the owner\'s marks, with and without the pass ranges on record, and each hop simulated.')
    return f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Northern NSW: which repeater could be sending the bad data? — Flood-Net investigation 07</title>
  <meta name="description" content="{esc(desc)}">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-northern-nsw-bad-routes">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/northern_nsw_bad_routes.py from
       data/investigations/2026-12-northern-nsw-bad-routes/: edit the script and run it again rather than this file.
       Self-contained: no script, no font, no stylesheet to fetch. -->
  <style>{css()}</style>
</head>
<body>
<main>{tag_kinds(p1)}{tag_kinds(p2)}{tag_kinds(p3)}
</main>
</body>
</html>
'''


def main():
    page = build()
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(page)
    print(OUT)


if __name__ == '__main__':
    main()
