#!/usr/bin/env python3
"""Investigation 08 — McGarrigal Rd AL (540722): noise on its water level
(December 2026). Builds the report page from the four exports.

    python3 tools/investigations/mcgarrigal_rd.py

Reads   data/investigations/2026-12-mcgarrigal-rd/*.csv, stations.json
Writes  investigations/2026-12-mcgarrigal-rd.html

The exports come from tools/investigations/mcgarrigal_rd.sql, which says what
each holds; none names a receiver. Standard library only. Every number the
page quotes is computed here from the exports or stations.json. The page keeps
to docs/investigation-guide.md, "How a report is worded".
"""

import csv
import html
import json
import os
from collections import defaultdict
from datetime import datetime, date

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, 'data', 'investigations', '2026-12-mcgarrigal-rd')
OUT = os.path.join(ROOT, 'investigations', '2026-12-mcgarrigal-rd.html')
PDF = 'pdf/floodnet-investigation-08-mcgarrigal-rd.pdf'

LEVEL = 4063                                  # McGarrigal's water level address
REPEATERS = [('schultz_lookout_aler', 'Schultz'), ('mt_petersen_al', 'Mt Petersen'),
             ('toowoomba_al', 'Toowoomba'), ('mt_glorious_al_rptr', 'Mt Glorious')]
NAMES = {'toowoomba_al': 'Toowoomba', 'mt_petersen_al': 'Mt Petersen', 'mt_glorious_al_rptr': 'Mt Glorious',
         'schultz_lookout_aler': 'Schultz', 'mcgarrigal_rd_al': 'McGarrigal Rd (its own transmitter)'}

# Words a reader may not know: explained on hover where they are used, and
# listed at the foot of the page, where a finger or a keyboard can read them.
TERMS = {
    'Field station': 'A rain or river gauge that sends its own readings by radio.',
    'Repeater': 'A radio on a hill that hears field stations and sends their reports on again, louder.',
    'Hop': 'One radio step: station to repeater, or repeater to repeater.',
    'Pass range': 'The block of addresses a repeater is set to send on. Reports from any other address are ignored.',
    'Pass ranges on record': 'The pass ranges written down for each repeater. What is set on the repeaters now may differ.',
    'Address': 'The number at the front of every report that says which sensor it is from. McGarrigal Rd\'s '
               'water level is 4063.',
    'Bit': 'One of the 0s and 1s a report is sent as. An address or a value is 11 or 12 of them.',
    'Fade': 'A moment when the radio signal dips. On this kind of radio a bit lost in a fade usually reads as a 1.',
    'Bad reading': 'A value 16 counts (160 mm) or more away from the station\'s real level.',
    'Moved report': 'Another station\'s report that arrived as McGarrigal Rd\'s water level because some 0 bits '
                    'of its address read as 1.',
    'Carrier offset': 'How far a transmitter sits from the channel\'s exact frequency, as our receiver measures it. '
                      'Each transmitter is off by its own amount, so it tells them apart, like a fingerprint.',
    'Path': 'The way a copy reached our receivers: which transmitter we heard it from.',
    'Our data capture': 'Our own receivers and the records they keep, separate from the Bureau\'s.',
    'The Bureau\'s own record': 'The readings as the Bureau\'s own system received them.',
}


def term(word, label=None):
    return f'<span class="term" title="{html.escape(TERMS[word])}">{html.escape(label or word.lower())}</span>'


def rows(name):
    with open(os.path.join(DATA, name), newline='') as f:
        return list(csv.DictReader(f))


def ranges(sid, stations):
    rep = stations[sid].get('repeater') or {}
    return [(r['low'], r['high']) for r in rep.get('pass_ranges', [])]


def carries(rngs, addr):
    return any(lo <= addr <= hi for lo, hi in rngs)


def bits(n):
    return format(n, '012b')


# ── Reading the exports ──────────────────────────────────────────────────────

stations = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'stations.json')))['stations']}
RANGES = {sid: ranges(sid, stations) for sid, _ in REPEATERS}

daily = rows('daily.csv')
for d in daily:
    for k in ('level', 'moved', 'ones', 'other', 'max'):
        d[k] = int(d[k])
    d['day'] = date.fromisoformat(d['day'])
TOT = {k: sum(d[k] for d in daily) for k in ('level', 'moved', 'ones', 'other')}
ALL = sum(TOT.values())
BAD = TOT['moved'] + TOT['ones'] + TOT['other']
DAYS = len(daily)
STORM = [d for d in daily if date(2026, 10, 19) <= d['day'] <= date(2026, 10, 22)]
STORM_BAD = sum(d['moved'] + d['ones'] + d['other'] for d in STORM)
LATE = [d for d in daily if d['day'] >= date(2026, 11, 1)]
LATE_PER_DAY = sum(d['moved'] + d['ones'] + d['other'] for d in LATE) / len(LATE)

sources = defaultdict(lambda: {'n': 0, 'addrs': set(), 'by': {}})
for r in rows('sources.csv'):
    sid, addr = r['source'].split(':')
    sources[sid]['n'] += int(r['n'])
    sources[sid]['addrs'].add(int(addr))
    sources[sid]['by'][int(addr)] = int(r['n'])
SRC = sorted(sources.items(), key=lambda kv: -kv[1]['n'])
SRC_N = sum(v['n'] for _, v in SRC)
OTHERS = [(sid, v) for sid, v in SRC if sid != 'mcgarrigal_rd_al']
OTHERS_N = sum(v['n'] for _, v in OTHERS)


def who_carries(addrs):
    """Which of the repeaters' pass ranges on record take in all of a station's addresses seen moved."""
    return [name for sid, name in REPEATERS if all(carries(RANGES[sid], a) for a in addrs)]


tx = rows('transmitters.csv')
for t in tx:
    t['bursts'], t['bad'], t['addr_flips'] = int(t['bursts']), int(t['bad']), int(t['addr_flips'])
    t['rate'] = float(t['rate'])
TX = {t['transmitter']: t for t in tx}

copies = rows('copies.csv')
for c in copies:
    c['t'] = datetime.strptime(c['time'], '%Y-%m-%d %H:%M:%S.%f')
    c['value'] = int(c['value'])
    c['hz'] = float(c['carrier_hz']) if c['carrier_hz'] else None


def path_of(c):
    if c['receiver'] == 'A':
        if c['hz'] is None:
            return None
        return 'A1' if c['hz'] >= 500 else 'A2'
    return c['receiver']


PATHS = [('A1', 'Receiver A, carrier 520–670 Hz'), ('A2', 'Receiver A, carrier 320–470 Hz'),
         ('B', 'Receiver B'), ('C', 'Receiver A\'s link radio (151.5375)')]

# One event: copies of one value within 10 s of the first.
events = []
for c in sorted(copies, key=lambda c: c['t']):
    for e in events[-4:]:
        if e['value'] == c['value'] and (c['t'] - e['t']).total_seconds() <= 10:
            e['copies'].append(c)
            break
    else:
        events.append({'t': c['t'], 'value': c['value'], 'copies': [c]})
for e in events:
    e['paths'] = {p for p in (path_of(c) for c in e['copies']) if p}
MULTI = [e for e in events if len(e['paths']) >= 2]
GAPS = []
for e in events:
    a1 = [c['t'] for c in e['copies'] if path_of(c) == 'A1']
    a2 = [c['t'] for c in e['copies'] if path_of(c) == 'A2']
    if a1 and a2:
        GAPS.append((a2[0] - a1[0]).total_seconds())
GAP_MED = sorted(abs(g) for g in GAPS)[len(GAPS) // 2] if GAPS else None


# ── Drawing ──────────────────────────────────────────────────────────────────

C_MOVED, C_ONES, C_OTHER = 'var(--s2)', 'var(--s1)', 'var(--ink-2)'
# Each class also gets plain attributes, so the figures draw in a renderer that ignores the page's CSS;
# in a browser the CSS (and its dark colours) wins.
PLAIN = {
    'class="grid"': 'stroke="#e1e0d9"', 'class="axis"': 'stroke="#c3c2b7"',
    'class="tick"': 'font-size="9.5" fill="#898781"', 'class="key"': 'font-size="10.5" fill="#52514e"',
    'class="key strong"': 'font-size="10.5" font-weight="600" fill="#0b0b0b"',
    'class="note"': 'font-size="10" fill="#52514e"',
    'class="mono"': 'font-size="10" fill="#52514e" font-family="monospace"',
    'class="flip"': 'fill="#eb6834" font-weight="700"',
}
FILLS = {'var(--s2)': ('moved', '#eb6834'), 'var(--s1)': ('ones', '#2a78d6'), 'var(--ink-2)': ('other', '#52514e')}


def plain(svg):
    for k, v in PLAIN.items():
        svg = svg.replace(k, f'{k} {v}')
    for k, (cls, hexv) in FILLS.items():
        svg = svg.replace(f'fill="{k}"', f'class="c-{cls}" fill="{hexv}"')
    return svg


def fig_daily():
    W, H, L, R, T, B = 720, 210, 34, 8, 14, 30
    n = len(daily)
    bw = (W - L - R) / n
    top = max(d['moved'] + d['ones'] + d['other'] for d in daily)
    top = (top // 10 + 1) * 10
    y = lambda v: T + (H - T - B) * (1 - v / top)
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Bad readings at the water level address each day">']
    for v in range(0, top + 1, 10):
        out.append(f'<line class="grid" x1="{L}" x2="{W - R}" y1="{y(v):.1f}" y2="{y(v):.1f}"/>'
                   f'<text class="tick" x="{L - 4}" y="{y(v) + 3:.1f}" text-anchor="end">{v}</text>')
    for i, d in enumerate(daily):
        x = L + i * bw
        base = 0
        for k, col in (('moved', C_MOVED), ('ones', C_ONES), ('other', C_OTHER)):
            if d[k]:
                out.append(f'<rect x="{x + .6:.1f}" width="{bw - 1.2:.1f}" y="{y(base + d[k]):.1f}" '
                           f'height="{y(base) - y(base + d[k]):.1f}" fill="{col}"><title>{d["day"]:%d %b}: '
                           f'{d[k]} {k}</title></rect>')
                base += d[k]
        if d['day'].day == 1 or i == 0:
            out.append(f'<text class="tick" x="{x:.1f}" y="{H - B + 12}">{d["day"]:%-d %b}</text>')
    i0 = next(i for i, d in enumerate(daily) if d['day'] == date(2026, 10, 19))
    out.append(f'<text class="note" x="{L + (i0 + 4) * bw + 4:.1f}" y="{T + 10}">wet days, 19–22 Oct</text>')
    out.append(f'<line class="axis" x1="{L}" x2="{W - R}" y1="{y(0):.1f}" y2="{y(0):.1f}"/>')
    lx = L + 8
    for lab, col in (('Another station\'s report, moved onto 4063', C_MOVED),
                     ('McGarrigal\'s own level with bits set to 1', C_ONES), ('Other bad value', C_OTHER)):
        out.append(f'<rect x="{lx}" y="{H - 12}" width="9" height="9" fill="{col}"/>'
                   f'<text class="key" x="{lx + 13}" y="{H - 4}">{html.escape(lab)}</text>')
        lx += 13 + len(lab) * 5.6 + 18
    out.append('</svg>')
    return ''.join(out)


def fig_sources():
    W, rowh, L, A = 720, 19, 128, 330
    shown = OTHERS[:9]
    H = 22 + rowh * (len(shown) + 1) + 8
    top = max(v['n'] for _, v in shown)
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Whose reports were moved onto 4063">']
    out.append(f'<text class="key strong" x="0" y="11">Station</text>'
               f'<text class="key strong" x="{L}" y="11">Reports moved onto 4063</text>'
               f'<text class="key strong" x="{A}" y="11">Its address, and its bits</text>'
               f'<text class="key strong" x="{W}" y="11" text-anchor="end">Repeaters on record that pass it</text>'
               f'<text class="key" x="0" y="34">(McGarrigal level)</text>'
               f'<text class="mono" x="{A}" y="34">{LEVEL}  {bits(LEVEL)}</text>')
    for i, (sid, v) in enumerate(shown):
        yy = 22 + (i + 1) * rowh
        name = stations.get(sid, {}).get('name', sid).replace(' AL', '').replace('Overflow', 'Ovfl')
        w = 150 * v['n'] / top
        a = max(v['by'], key=v['by'].get)          # its address moved most often
        diff = ''.join(f'<tspan class="flip">{b}</tspan>' if b != l else b for b, l in zip(bits(a), bits(LEVEL)))
        flips = bin(a ^ LEVEL).count('1')
        cw = ', '.join(who_carries(v['addrs'])) or 'none on record'
        out.append(f'<text class="key" x="0" y="{yy + 12}">{html.escape(name)}</text>'
                   f'<rect x="{L}" y="{yy + 3}" width="{w:.1f}" height="12" fill="{C_MOVED}"/>'
                   f'<text class="tick" x="{L + w + 4:.1f}" y="{yy + 13}">{v["n"]}</text>'
                   f'<text class="mono" x="{A}" y="{yy + 13}">{a}  {diff}</text>'
                   f'<text class="note" x="{A + 118}" y="{yy + 13}">{flips} bit{"s" if flips > 1 else ""}</text>'
                   f'<text class="key" x="{W}" y="{yy + 12}" text-anchor="end">{html.escape(cw)}</text>')
    out.append('</svg>')
    return ''.join(out)


def fig_tx():
    order = ['toowoomba_al', 'mt_petersen_al', 'mt_glorious_al_rptr', 'schultz_lookout_aler', 'mcgarrigal_rd_al']
    W, rowh, L = 720, 22, 230
    H = 12 + rowh * len(order) + 22
    x = lambda p: L + (W - L - 60) * p / 0.5
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Share of bad copies by transmitter">']
    for p in (0, .1, .2, .3, .4, .5):
        out.append(f'<line class="grid" x1="{x(p):.1f}" x2="{x(p):.1f}" y1="6" y2="{H - 22}"/>'
                   f'<text class="tick" x="{x(p):.1f}" y="{H - 10}" text-anchor="middle">{p:.0%}</text>')
    for i, k in enumerate(order):
        t = TX[k]
        yy = 8 + i * rowh
        addr = t['addr_flips'] / t['bursts']
        val = (t['bad'] - t['addr_flips']) / t['bursts']
        out.append(f'<text class="key" x="0" y="{yy + 12}">{html.escape(NAMES[k])}</text>'
                   f'<rect x="{L}" y="{yy + 2}" width="{x(addr) - L:.1f}" height="13" fill="{C_MOVED}"/>'
                   f'<rect x="{x(addr):.1f}" y="{yy + 2}" width="{x(addr + val) - x(addr):.1f}" height="13" fill="{C_ONES}"/>'
                   f'<text class="tick" x="{x(t["rate"]) + 5:.1f}" y="{yy + 12}">{t["rate"]:.0%} · {t["bad"]} of {t["bursts"]}</text>')
    out.append('</svg>')
    return ''.join(out)


def fig_events():
    ev = events
    W, L, T, rowh = 720, 190, 40, 20
    H = T + rowh * len(PATHS) + 6
    cw = (W - L) / len(ev)
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Each bad copy and the paths it came by">']
    for j, (p, lab) in enumerate(PATHS):
        yy = T + j * rowh
        out.append(f'<text class="key" x="0" y="{yy + 13}">{html.escape(lab)}</text>'
                   f'<line class="grid" x1="{L}" x2="{W}" y1="{yy + 9}" y2="{yy + 9}"/>')
    for i, e in enumerate(ev):
        cx = L + (i + .5) * cw
        out.append(f'<text class="tick" transform="translate({cx + 3:.1f},{T - 4}) rotate(-60)">{e["value"]}</text>')
        for j, (p, _) in enumerate(PATHS):
            if p in e['paths']:
                col = C_MOVED if 100 <= e['value'] <= 160 else C_ONES
                out.append(f'<circle cx="{cx:.1f}" cy="{T + j * rowh + 9}" r="4.2" fill="{col}">'
                           f'<title>{e["t"]:%d %b %H:%M:%S}: {e["value"]}</title></circle>')
    out.append('</svg>')
    return ''.join(out)


# ── The page ─────────────────────────────────────────────────────────────────

too = TX['toowoomba_al']
pet = TX['mt_petersen_al']
glo = TX['mt_glorious_al_rptr']
sch = TX['schultz_lookout_aler']
own = TX['mcgarrigal_rd_al']
narda = sources['narda_lagoon_al']
NARDA_BATT = narda['by'].get(4061, 0)          # 4061 is Narda Lagoon's battery
batt = sum(1 for e in events if 100 <= e['value'] <= 160)
only_tw = [stations[sid]['name'].replace(' AL', '') for sid, v in OTHERS
           if not any(n in who_carries(v['addrs']) for n in ('Schultz', 'Mt Petersen'))]
sch_only = sum(v['n'] for sid, v in OTHERS if 'Schultz' in who_carries(v['addrs']) and 'Mt Petersen' not in who_carries(v['addrs']))
pet_only = sum(v['n'] for sid, v in OTHERS if 'Mt Petersen' in who_carries(v['addrs']) and 'Schultz' not in who_carries(v['addrs']))

VERDICTS = [
    ('Toowoomba', 'Ruled in: first place to look',
     f'{too["rate"]:.0%} of the copies we heard from its transmitter were bad ({too["bad"]} of {too["bursts"]}), and '
     f'{too["addr_flips"]} of those {too["bad"]} had a changed address: the kind of damage that moves a report onto 4063. '
     f'Its pass ranges on record take in the whole 4000–4099 block, so it is one of only two repeaters that could carry '
     f'every station found moved onto 4063.'),
    ('Mt Glorious', 'Still open',
     f'Every bad copy we hear reaches us through it, so damage at it or on the hop into it would show on every path. '
     f'Its own share is {glo["rate"]:.0%} ({glo["bad"]} of {glo["bursts"]}), spread over everything it sends on. Its '
     f'pass ranges on record are a best guess, not from a configuration document.'),
    ('Mt Petersen', 'Leaning out',
     f'{pet["rate"]:.0%} bad ({pet["bad"]} of {pet["bursts"]}). Its pass ranges on record leave out Narda Lagoon and '
     f'Whiteway Rd, which give {sch_only} of the {OTHERS_N} moved reports, so it cannot be the only source.'),
    ('Schultz', 'Leaning out',
     f'{sch["rate"]:.0%} bad ({sch["bad"]} of {sch["bursts"]}). Its pass ranges on record leave out Goltz Rd, Junction '
     f'View and Woodlands Rd ({pet_only} moved reports), so it cannot be the only source either.'),
    ('The station itself', 'Leaning out',
     f'Its own transmitter, heard directly, sent {own["bad"]} bad copies in {own["bursts"]}. A fault at the station '
     f'cannot put Narda Lagoon\'s battery voltage on 4063, which happened {NARDA_BATT} times.'),
]

SETTLE = [
    ('The Bureau\'s own record of 4063 at a few of the times in Figure 3', 'Whether the Bureau sees the same spikes. '
     'If it does, the damage is before the point where its route and ours part.'),
    ('Toowoomba\'s pass range narrowed to what it needs, or its relay turned off for a day',
     'If the moved reports and spikes drop, Toowoomba is the source.'),
    ('A receiver that hears Toowoomba\'s own transmitter well', 'Whether its copies of 4032–4062 already carry the '
     'changed addresses when it sends them.'),
    ('What is set on Toowoomba and Mt Glorious now: pass ranges, power, antenna, any work since October',
     'Whether the pass ranges on record are right, and whether anything changed around 19 Oct.'),
]

ASSUME = [
    'The pass ranges on record for all four repeaters are right. Mt Glorious\'s are a best guess.',
    'A report counts as moved when another station sent the same value 2 to 15 seconds earlier from an address that '
    'becomes 4063 with only 0s read as 1. A small level value can match by chance; a battery voltage much less so.',
    'Which transmitter sent each copy comes from its carrier offset. The two carriers at receiver A are not yet tied '
    'to a named repeater.',
    'The radio model of each hop was not run for this report.',
]


def table(head, body, cls='tally'):
    h = ''.join(f'<th>{x}</th>' for x in head)
    b = ''.join('<tr>' + ''.join(f'<td>{x}</td>' for x in r) + '</tr>' for r in body)
    return f'<table class="{cls}"><thead><tr>{h}</tr></thead><tbody>{b}</tbody></table>'


CSS = """
    :root { color-scheme: light; --ink:#0b0b0b; --ink-2:#52514e; --muted:#898781; --bg:#fff; --panel:#f6f7f8;
            --line:#e1e0d9; --axis:#c3c2b7; --brand:#0b5cab; --s1:#2a78d6; --s2:#eb6834; }
    @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { color-scheme: dark; --ink:#f0efec;
            --ink-2:#c3c2b7; --bg:#121212; --panel:#1a1a19; --line:#2c2c2a; --axis:#383835; --brand:#6fb4ff;
            --s1:#3987e5; --s2:#d95926; } }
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
    .tick { fill:var(--muted); font-size:9.5px; font-variant-numeric:tabular-nums; }
    .key { fill:var(--ink-2); font-size:10.5px; } .key.strong { fill:var(--ink); font-weight:600; }
    .note { fill:var(--ink-2); font-size:10px; }
    .mono { fill:var(--ink-2); font-size:10px; font-family:ui-monospace,Menlo,Consolas,monospace; }
    .flip { fill:var(--s2); font-weight:700; }
    .c-moved { fill:var(--s2); } .c-ones { fill:var(--s1); } .c-other { fill:var(--ink-2); }
    table.tally { border-collapse:collapse; width:100%; font-size:12.5px; margin:.3rem 0; }
    table.tally th, table.tally td { padding:.2rem .4rem; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
    table.tally thead th { color:var(--ink-2); font-weight:600; border-bottom:1px solid var(--axis); }
    table.tally td:first-child { font-weight:600; white-space:nowrap; }
    table.settle td:first-child { white-space:normal; width:58%; }
    .v-in { color:var(--s2); font-weight:600; } .v-open { color:var(--s1); font-weight:600; } .v-out { color:var(--ink-2); font-weight:600; }
    .two { display:grid; grid-template-columns:1fr 1fr; gap:1.2rem; } @media (max-width:620px) { .two { grid-template-columns:1fr; } }
    ul.tight, ol.tight { margin:.2rem 0; padding-left:1.1rem; } ul.tight li, ol.tight li { margin:.12rem 0; }
    .small { font-size:11.5px; color:var(--ink-2); }
    footer { margin-top:.8rem; padding-top:.5rem; border-top:1px solid var(--line); }
    .words { columns:2; column-gap:1.2rem; } .words p { margin:0 0 .1rem; break-inside:avoid; }
    @media print {
      @page { size:A4; margin:12mm 13mm; }
      body { padding:0; font-size:9pt; line-height:1.32; } h1 { font-size:15pt; } h2 { font-size:10.5pt; margin:.45rem 0 .15rem; }
      p { margin:.2rem 0; } figure { margin:.2rem 0 .3rem; } figcaption { font-size:8pt; }
      .short { padding:.35rem .7rem; margin:.3rem 0; } .short li { margin:.08rem 0; }
      .small { font-size:7.6pt; } table.tally { font-size:8pt; } .term { text-decoration:none; }
      main { max-width:none; } .topbar { display:none; } a { color:inherit; text-decoration:none; }
      .sheet { break-after:page; } .sheet:last-child { break-after:auto; }
      figure, .short, table.tally, .aside { break-inside:avoid; }
      .aside { font-size:8.3pt; }
    }
"""


def verdict_class(v):
    return 'v-in' if v.startswith('Ruled in') else 'v-open' if v.startswith('Still') else 'v-out'


first_day = daily[0]['day']
page = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>McGarrigal Rd: why is its water level so noisy? — Flood-Net investigation 08</title>
  <meta name="description" content="Why McGarrigal Rd AL's water level trace is noisy: other stations' reports landing on its address, damaged on a hop that every copy shares, with Toowoomba the first repeater to look at.">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-mcgarrigal-rd">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/mcgarrigal_rd.py from data/investigations/2026-12-mcgarrigal-rd/:
       edit the script and run it again rather than this file. Self-contained: no script, font or stylesheet to fetch. -->
  <style>{CSS}</style>
</head>
<body>
<main>
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <!-- This page as printed, made by tools/investigations/pdf.mjs: run it again after this script. -->
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as A4 pages">⬇ Download PDF</a>
  </div>
  <h1>McGarrigal Rd: why is its water level so noisy?</h1>
  <p class="meta">Investigation 08 · 22 December 2026 · McGarrigal Rd AL (540722), Lockyer Creek, 151.525 MHz ·
    <span class="pill">Open: Toowoomba is the first place to look, nothing is proven yet</span></p>

  <div class="short">
    <p><strong>The short answer: most of the noise looks like other stations' reports, damaged on the radio, landing on
      McGarrigal Rd's water level address. The damage seems to happen on a {term('Hop', 'hop')} that every copy we hear
      shares, and Toowoomba is the first {term('Repeater', 'repeater')} to look at. This is a lead, not a proof.</strong></p>
    <ul>
      <li><strong>{BAD} of the {ALL} readings</strong> at 4063 from {first_day:%-d %b} to 21 Dec were
        {term('Bad reading', 'bad')}: about {LATE_PER_DAY:.0f} a day since November, and {STORM_BAD} in the four wet
        days of 19–22 October (Figure 1).</li>
      <li><strong>{SRC_N} of them were another report {term('Moved report', 'moved')} onto 4063.</strong> McGarrigal's
        water level {term('Address', 'address')}, 4063, is {bits(LEVEL)} in {term('Bit', 'bits')}: all 1s but one. When a
        {term('Fade', 'fade')} turns 0s into 1s, the reports of thirty nearby addresses can land on it. Narda Lagoon's
        reports did, {narda["n"]} times, {NARDA_BATT} of them its battery voltage (Figure 2).</li>
      <li><strong>Toowoomba's copies were {too["rate"]:.0%} bad</strong>, and most of its damage was to the address
        (Figure 4). The others: Mt Petersen {pet["rate"]:.0%}, Mt Glorious {glo["rate"]:.0%}, Schultz
        {sch["rate"]:.0%}, the station itself {own["rate"]:.0%}.</li>
      <li><strong>The same bad value arrives by every {term('Path', 'path')}</strong> we hear, in {len(MULTI)} of
        {len(events)} cases last week (Figure 3). So the damage is done before the paths split, not at our receivers.</li>
    </ul>
  </div>

  <h2>Figure 1 · Bad readings at McGarrigal Rd's water level, each day</h2>
  <figure class="scroll">{plain(fig_daily())}
    <figcaption>Readings at address 4063 in our data capture that are not a plausible level. The real level sat at 0 to
      23 counts (0 to 230 mm) the whole time. Hover a bar for the day.</figcaption></figure>

  <p class="aside"><b>Why 160 mm?</b> One count is 10 mm. A change of 16 counts or more between two reports a few
    minutes apart is far beyond what Lockyer Creek does here, so we call that a bad reading.</p>

  <h2>Figure 2 · Whose reports landed on 4063</h2>
  <figure class="scroll">{plain(fig_sources())}
    <figcaption>Each station's address next to 4063's. The orange digits are the 0s that would have to read as 1. Right:
      which repeaters' {term('Pass ranges on record', 'pass ranges on record')} take that address in. McGarrigal's own
      rainfall (4062, one bit away) landed on 4063 {sources["mcgarrigal_rd_al"]["n"]} more times.</figcaption></figure>
</section>

<section class="sheet">
  <h2>Figure 3 · One bad value, every path</h2>
  <figure class="scroll">{plain(fig_events())}
    <figcaption>Each column is one bad value at 4063, 16–21 Dec, oldest first; a dot is a path it reached us by. Orange:
      a value the size of a battery voltage. Receiver A hears two transmitters, told apart by their
      {term('Carrier offset', 'carrier offsets')}; the second copy comes about {GAP_MED:.1f} s after the first.
      Receivers are letters, not names.</figcaption></figure>

  <h2>Figure 4 · How much of each transmitter's sending was damaged</h2>
  <figure class="scroll">{plain(fig_tx())}
    <figcaption>Copies our data capture put down to each transmitter by its carrier offset, last 28 days. Orange: the
      address was changed. Blue: only the value was.</figcaption></figure>

  <h2>Repeater by repeater: the verdicts</h2>
  {table(['Where', 'Verdict', 'The deciding evidence, in plain words'],
         [(w, f'<span class="{verdict_class(v)}">{v}</span>', html.escape(e)) for w, v, e in VERDICTS])}

  <h2>The case for and against Toowoomba</h2>
  <div class="two">
    <div><p><b>For:</b></p><ul class="tight">
      <li>The highest share of bad copies of any transmitter on the route, {too["rate"]:.0%}, mostly changed
        addresses.</li>
      <li>Its pass range takes in every station found moved onto 4063, including {', '.join(only_tw) or 'none'},
        which neither Schultz nor Mt Petersen passes on.</li>
      <li>Its hop in from the station is long, about 46 km, against 4 km to Schultz and 18 km to Mt Petersen, so it is the likeliest of the three to fade.</li>
    </ul></div>
    <div><p><b>Against:</b></p><ul class="tight">
      <li>We rarely hear Toowoomba's own copy of McGarrigal Rd, so we cannot see the damage leave it.</li>
      <li>Mt Glorious passes the same block and sits on every path we hear; it could be the hop into Mt Glorious
        instead.</li>
      <li>Some of the noise is McGarrigal's own level with bits set to 1, which any weak hop could do.</li>
    </ul></div>
  </div>

  <h2>Other causes looked at</h2>
  <ul class="tight">
    <li><b>A sensor or logger fault at the station.</b> Leaning out: it cannot explain other stations' battery voltages
      arriving as McGarrigal's water level.</li>
    <li><b>Our own receivers.</b> Ruled out: the same bad value reached three different receiving radios, by different
      transmitters.</li>
    <li><b>Rain or a real rise.</b> Ruled out as the noise itself: the real level stayed under 230 mm. The wet days of
      19–22 October did bring the worst of it, which fits fades in bad weather.</li>
  </ul>
</section>

<section class="sheet">
  <h2>What would settle it</h2>
  {table(['Check', 'Settles'], [(html.escape(a), html.escape(b)) for a, b in SETTLE], 'tally settle')}

  <h2>Side discovery</h2>
  <p>Any address that is all 1s but a few, like 4063, collects other stations' damaged reports. The same is likely at
    the top of other blocks (for example 4079 and 4095 here). A noisy trace at such an address is worth checking for
    moved reports before anyone visits the site.</p>

  <h2>What this rests on</h2>
  <ul class="tight">{''.join(f'<li>{html.escape(a)}</li>' for a in ASSUME)}</ul>

  <footer class="small">
    <p>Method: our data capture's readings of McGarrigal Rd AL, {first_day:%-d %b} – 21 Dec 2026; copies of 4063 heard
      16–21 Dec; the bad-copy check of 22 Dec 2026; pass ranges on record from the station list. Files:
      <code>data/investigations/2026-12-mcgarrigal-rd/</code>, <code>tools/investigations/mcgarrigal_rd.*</code>.</p>
    <div class="words"><p><b>Words used here.</b></p>{''.join(f'<p><b>{html.escape(k)}</b> {html.escape(v)}</p>' for k, v in TERMS.items())}</div>
  </footer>
</section>
</main>
</body>
</html>
"""

with open(OUT, 'w') as f:
    f.write(page)
print(f'wrote {os.path.relpath(OUT, ROOT)}: {ALL} readings, {BAD} bad, {SRC_N} moved, {len(events)} events '
      f'({len(MULTI)} on 2+ paths, A gap {GAP_MED} s)')
