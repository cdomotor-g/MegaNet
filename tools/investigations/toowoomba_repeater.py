#!/usr/bin/env python3
"""Investigation 09 — the Toowoomba repeater: which stations does it damage,
and how badly? (December 2026). Builds the report page from the exports.

    python3 tools/investigations/toowoomba_repeater.py

Reads   data/investigations/2026-12-toowoomba-repeater/*.csv
Writes  investigations/2026-12-toowoomba-repeater.html

The exports come from tools/investigations/toowoomba_repeater.sql, which says
what each holds; none names a receiver, and no organisation is named on the
page (docs/investigation-guide.md, "How a report is worded"). Standard library
only. Every number the page quotes is computed here from the exports.

How a station is grouped
────────────────────────
From the saved fade margins (link_fade_margin): a link of 6 dB or more is
usable. "Another way in" is a usable link to Mt Glorious, Mt Petersen or
Schultz Lookout (Paradise Ck Rd only reaches Toowoomba, so it does not count).
  A  Toowoomba usable, no other way in      -> keep in Toowoomba's pass range
  D  no usable link modelled, heard anyway  -> keep, and check
  B  Toowoomba weak, another way in         -> take out first
  C  both usable                            -> take out once the test is done
"""

import csv
import html
import json
import math
import os
from collections import defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, 'data', 'investigations', '2026-12-toowoomba-repeater')
OUT = os.path.join(ROOT, 'investigations', '2026-12-toowoomba-repeater.html')
PDF = 'pdf/floodnet-investigation-09-toowoomba-repeater.pdf'
USABLE = 6.0                      # dB: the fade-margin tool's "ok" band starts here
TEST = 'mcgarrigal_rd_al'


def rows(name):
    with open(os.path.join(DATA, name), newline='') as f:
        return list(csv.DictReader(f))


def num(v):
    return None if v in ('', None) else float(v)


stations = {r['station_id']: r for r in rows('stations.csv')}
margins = {r['station_id']: {k: num(v) for k, v in r.items() if k != 'station_id'} for r in rows('margins.csv')}
pos = {r['station_id']: (float(r['lat']), float(r['lon'])) for r in rows('positions.csv')}
bases = rows('bases.csv')
daily = [dict(day=date.fromisoformat(r['day']), **{k: int(v) for k, v in r.items() if k != 'day'})
         for r in rows('daily.csv')]
copies = defaultdict(dict)
for r in rows('copies.csv'):
    copies[r['station_id']][r['carrier']] = {k: int(r[k]) for k in ('clean', 'bad', 'moved')}


def short(sid):
    return stations[sid]['name'].replace(' (repeater)', '')


# ── Damage by carrier ────────────────────────────────────────────────────────
CARRIERS = [('own', 'Each station\'s own transmitter, heard direct'), ('mt_glorious', 'Mt Glorious'),
            ('mt_petersen', 'Mt Petersen'), ('schultz', 'Schultz Lookout'), ('toowoomba', 'Toowoomba')]
tot = defaultdict(lambda: {'clean': 0, 'bad': 0, 'moved': 0})
for sid, by in copies.items():
    for c, v in by.items():
        for k in v:
            tot[c][k] += v[k]
rate = {c: tot[c]['bad'] / (tot[c]['clean'] + tot[c]['bad']) for c, _ in CARRIERS}
REPEATED = [c for c in tot if c not in ('own', 'unknown')]
rep_copies = sum(tot[c]['clean'] + tot[c]['bad'] for c in REPEATED)
rep_bad = sum(tot[c]['bad'] for c in REPEATED)
too = tot['toowoomba']
TOO_N = too['clean'] + too['bad']
TOO_SHARE_COPIES = TOO_N / rep_copies
TOO_SHARE_BAD = too['bad'] / rep_bad
ALL_BAD = sum(v['bad'] for v in tot.values())
UNKNOWN_SHARE = tot['unknown']['bad'] / ALL_BAD
PINNED_BAD = ALL_BAD - tot['unknown']['bad']
TOO_SHARE_PINNED = too['bad'] / PINNED_BAD
TOO_MOVED_SHARE = too['moved'] / too['bad']
OTHER_REP_RATE = (rep_bad - too['bad']) / (rep_copies - TOO_N)

# ── Per station ──────────────────────────────────────────────────────────────
FIELD = [s for s in stations]


def group(sid):
    m = margins.get(sid, {})
    t = m.get('toowoomba')
    other = max((m.get(k) for k in ('mt_glorious', 'mt_petersen', 'schultz') if m.get(k) is not None), default=None)
    t_ok = t is not None and t >= USABLE
    o_ok = other is not None and other >= USABLE
    return 'A' if t_ok and not o_ok else 'D' if not t_ok and not o_ok else 'B' if not t_ok else 'C'


GROUP = {s: group(s) for s in FIELD}
GROUPS = {
    'A': ('Keep', 'Toowoomba is its only usable way in, on the model', '#2a78d6'),
    'D': ('Keep, and check', 'No usable way in on the model, yet it is heard', '#8a63d2'),
    'B': ('Take out first', 'Weak link to Toowoomba, and another repeater carries it well', '#eb6834'),
    'C': ('Maybe take out later', 'Good links to Toowoomba and to another repeater', '#9a9890'),
}
via = {s: copies[s].get('toowoomba', {'clean': 0, 'bad': 0, 'moved': 0}) for s in FIELD}
HIT_ALL = sorted([s for s in FIELD if via[s]['bad']], key=lambda s: (-via[s]['bad'], s))
HIT = [s for s in HIT_ALL if via[s]['bad'] >= 3]
FEW = [s for s in HIT_ALL if s not in HIT]
HEARD_VIA = [s for s in FIELD if via[s]['clean'] + via[s]['bad']]
WORST = [s for s in HIT_ALL if via[s]['bad'] / (via[s]['clean'] + via[s]['bad']) >= .5 and via[s]['bad'] >= 5]


def addrs(sid):
    out = []
    for part in stations[sid]['addresses'].split(';'):
        a, _, b = part.partition('-')
        out += list(range(int(a), int(b or a) + 1))
    return out


ADDR = {a: s for s in FIELD for a in addrs(s)}


def runs(keep):
    alist = sorted(a for s in keep for a in addrs(s))
    out, start, prev = [], None, None
    for a in alist:
        if start is None:
            start = prev = a
        elif a == prev + 1:
            prev = a
        else:
            out.append((start, prev))
            start = prev = a
    if start is not None:
        out.append((start, prev))
    return out


def fmt_runs(rs):
    return ', '.join(f'{a}' if a == b else f'{a}–{b}' for a, b in rs)


KEEP = [s for s in FIELD if GROUP[s] in 'AD']
KEEP_RUNS = runs(KEEP)
KEEP_N = sum(len(addrs(s)) for s in KEEP)
ALL_N = len(ADDR)
RANGE_N = 100 + 2                 # 4000–4099 and 6526–6527, the pass ranges on record
CUT_BAD = sum(via[s]['bad'] for s in FIELD if GROUP[s] in 'BC')
CUT_BAD_B = sum(via[s]['bad'] for s in FIELD if GROUP[s] == 'B')
B_RUNS = runs([s for s in FIELD if GROUP[s] == 'B'])
STEP1_RUNS = runs([s for s in FIELD if GROUP[s] in 'ADC'])
STEP1_N = sum(len(addrs(s)) for s in FIELD if GROUP[s] in 'ADC')


def clean_other(sid):
    """Clean copies of a station heard through a repeater other than Toowoomba."""
    return sum(v['clean'] for k, v in copies[sid].items() if k not in ('toowoomba', 'own', 'unknown'))


def ratio(sid):
    return clean_other(sid) / max(via[sid]['clean'], 1)


B_MIN = min(ratio(s) for s in FIELD if GROUP[s] == 'B')
C_LOW = min((s for s in FIELD if GROUP[s] == 'C'), key=ratio)
C_GLORIOUS_ONLY = [s for s in FIELD if GROUP[s] == 'C' and
                   [k for k in ('mt_glorious', 'mt_petersen', 'schultz') if (margins[s].get(k) or -99) >= USABLE]
                   == ['mt_glorious']]
for s in FIELD:
    assert s in margins, s

# ── Daily ────────────────────────────────────────────────────────────────────
QUIET = [d for d in daily if d['glorious_clean'] + d['glorious_bad'] < 100]
QUIET_TOO = sum(d['toowoomba_clean'] + d['toowoomba_bad'] for d in QUIET)
ALL_TOO = sum(d['toowoomba_clean'] + d['toowoomba_bad'] for d in daily)
first_day, last_day = daily[0]['day'], daily[-1]['day']

m = {(b['from'], b['to']): float(b['margin_db']) for b in bases}

TERMS = {
    'Field station': 'A rain or river gauge that sends its own readings by radio.',
    'Repeater': 'A radio on a hill that hears field stations and sends their reports on again, louder.',
    'Copy': 'One report as heard. One report can be heard several times: from the station and from each repeater.',
    'Damaged copy': 'A copy whose address or value is not what the station sent. A fade turns 0 bits into 1s, so '
                    'most damage pushes a number up.',
    'Moved report': 'A damaged copy whose address changed, so the report landed on another sensor\'s address.',
    'Carrier': 'The transmitter a copy was heard from: the station or a repeater, told apart by each one\'s small, '
               'steady frequency offset.',
    'Pass range': 'The block of addresses a repeater is set to send on. It drops reports from any other address.',
    'Pass ranges on record': 'The pass ranges written down for each repeater. What is set on the repeaters now may '
                             'differ.',
    'Fade margin': 'Decibels a link has to spare before it stops working, from the radio model. 6 dB or more is '
                   'usable, 15 dB good, below 0 it should not work.',
    'Hop': 'One radio step: station to repeater, or repeater to repeater or base.',
    'Receiving base': 'A site that takes the network\'s reports off the air and puts them into a computer system.',
    'Off-air capture': 'Receivers that listen to the channel and keep what they hear, apart from the network\'s '
                       'own systems.',
    'The network\'s own record': 'The readings as the network\'s own receiving system took them in.',
}


CAPTURE_FIRST = "an independent off-air capture of the network's radio traffic"


def term(word, label=None):
    return f'<span class="term" title="{html.escape(TERMS[word])}">{html.escape(label or word.lower())}</span>'


def pct(x, d=0):
    return f'{x * 100:.{d}f}%'


# ── Figures ──────────────────────────────────────────────────────────────────
C_BAD, C_OK = '#eb6834', '#2a78d6'


def fig_carriers():
    W, L, rowh = 720, 250, 20
    H = 14 + rowh * len(CARRIERS) + 22
    top = .45
    x = lambda p: L + (W - L - 120) * p / top
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Share of copies damaged, by carrier">']
    for p in (0, .1, .2, .3, .4):
        out.append(f'<line class="grid" x1="{x(p):.1f}" x2="{x(p):.1f}" y1="6" y2="{H - 22}"/>'
                   f'<text class="tick" x="{x(p):.1f}" y="{H - 8}" text-anchor="middle">{p:.0%}</text>')
    for i, (c, lab) in enumerate(CARRIERS):
        t = tot[c]
        yy = 8 + i * rowh
        n = t['clean'] + t['bad']
        strong = ' strong' if c == 'toowoomba' else ''
        out.append(f'<text class="key{strong}" x="0" y="{yy + 13}">{html.escape(lab)}</text>'
                   f'<rect x="{L}" y="{yy + 3}" width="{max(x(rate[c]) - L, 1):.1f}" height="14" '
                   f'fill="{C_BAD if c == "toowoomba" else "#9a9890"}"><title>{t["bad"]:,} of {n:,}</title></rect>'
                   f'<text class="tick{strong}" x="{x(rate[c]) + 6:.1f}" y="{yy + 14}">{pct(rate[c], 1)} · '
                   f'{t["bad"]:,} of {n:,}</text>')
    out.append('</svg>')
    return ''.join(out)


def fig_share():
    """Two stacked 100% bars: share of repeated copies, share of their damage."""
    W, H, L = 720, 74, 250
    w = W - L - 10
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Toowoomba\'s share of copies and of damage">']
    for i, (lab, p) in enumerate((('Share of repeated copies Toowoomba carried', TOO_SHARE_COPIES),
                                  ('Share of their damage', TOO_SHARE_BAD))):
        yy = 6 + i * 30
        out.append(f'<text class="key" x="0" y="{yy + 13}">{html.escape(lab)}</text>'
                   f'<rect x="{L}" y="{yy + 2}" width="{w}" height="16" fill="#9a9890" opacity=".35"/>'
                   f'<rect x="{L}" y="{yy + 2}" width="{w * p:.1f}" height="16" fill="{C_BAD}"/>'
                   f'<text class="tick strong" x="{L + w * p + 6:.1f}" y="{yy + 14}">{pct(p)} Toowoomba</text>'
                   f'<text class="tick" x="{L + w - 4}" y="{yy + 14}" text-anchor="end">the other repeaters</text>')
    out.append('</svg>')
    return ''.join(out)


def fig_stations():
    W, rowh, L, A = 720, 12.5, 170, 330
    shown = HIT
    H = 20 + rowh * len(shown) + 4
    top = max(via[s]['bad'] for s in shown)
    bx = lambda v: L + (A - L - 40) * v / top
    rx = lambda p: A + 30 + (W - A - 130) * p
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Damaged copies through Toowoomba, by station">',
           f'<text class="key strong" x="0" y="11">Station</text>'
           f'<text class="key strong" x="{L}" y="11">Damaged copies via Toowoomba</text>'
           f'<text class="key strong" x="{A + 30}" y="11">Share of its Toowoomba copies damaged</text>']
    for p in (0, .5, 1):
        out.append(f'<line class="grid" x1="{rx(p):.1f}" x2="{rx(p):.1f}" y1="16" y2="{H - 2}"/>')
    for i, s in enumerate(shown):
        v = via[s]
        n = v['clean'] + v['bad']
        p = v['bad'] / n
        yy = 18 + i * rowh
        col = GROUPS[GROUP[s]][2]
        out.append(f'<text class="key" x="0" y="{yy + 10}">{html.escape(short(s))}</text>'
                   f'<rect x="{L}" y="{yy + 2}" width="{bx(v["bad"]) - L:.1f}" height="9" fill="{C_BAD}"/>'
                   f'<text class="tick" x="{bx(v["bad"]) + 4:.1f}" y="{yy + 10}">{v["bad"]}</text>'
                   f'<rect x="{rx(0)}" y="{yy + 2}" width="{rx(p) - rx(0):.1f}" height="9" fill="{col}">'
                   f'<title>{short(s)}: {v["bad"]} of {n} damaged, group {GROUP[s]}</title></rect>'
                   f'<text class="tick" x="{rx(p) + 4:.1f}" y="{yy + 10}">{pct(p)} of {n}</text>')
    out.append('</svg>')
    return ''.join(out)


def legend(x0, y, W):
    out, lx = [], x0
    for g in 'ADBC':
        lab = GROUPS[g][0]
        out.append(f'<rect x="{lx}" y="{y - 9}" width="10" height="10" rx="5" fill="{GROUPS[g][2]}"/>'
                   f'<text class="key" x="{lx + 14}" y="{y}">{html.escape(lab)}</text>')
        lx += 14 + len(lab) * 5.8 + 18
    return ''.join(out)


def _poly(line, q=10000):
    """Google polyline, latitude first, at 1/q degree -> [(lat, lon), ...]."""
    pts, i, la, lo = [], 0, 0, 0
    while i < len(line):
        vals = []
        for _ in range(2):
            res = shift = 0
            while True:
                b = ord(line[i]) - 63
                i += 1
                res |= (b & 0x1f) << shift
                shift += 5
                if b < 0x20:
                    break
            vals.append(~(res >> 1) if res & 1 else res >> 1)
        la += vals[0]
        lo += vals[1]
        pts.append((la / q, lo / q))
    return pts


def map_ground(X, Y, box):
    """A drawn background from data already in the repository: the drainage basins as soft fills
    (their shared edge on the range is the divide Toowoomba stands on) and the rivers."""
    la0, la1, lo0, lo1 = box
    out = []
    west = {'Balonne-Condamine', 'Border Rivers', 'Moonie'}   # the inland side of the range
    names = []
    with open(os.path.join(ROOT, 'data', 'qld-basins.geojson')) as f:
        basins = json.load(f)['features']
    for b in basins:
        rings = b['geometry']['coordinates'] if b['geometry']['type'] == 'Polygon' else \
            [r for poly in b['geometry']['coordinates'] for r in poly]
        if not any(lo0 - .5 < x < lo1 + .5 and la0 - .5 < y < la1 + .5 for r in rings for x, y in r):
            continue
        d = ' '.join('M' + ' L'.join(f'{X(x):.1f},{Y(y):.1f}' for x, y in r) + 'Z' for r in rings)
        side = 'land-w' if b['properties']['name'] in west else 'land-e'
        out.append(f'<path d="{d}" class="{side}" fill-rule="evenodd"/>')
        inside = [(x, y) for r in rings for x, y in r if lo0 < x < lo1 and la0 < y < la1]
        if len(inside) > 20:
            names.append(b['properties']['name'])
    with open(os.path.join(ROOT, 'data', 'rivers-au.json')) as f:
        idx = json.load(f)
    q = idx.get('quant', 10000)
    runs = []
    for rv in idx['rivers']:
        w, so, e, n = rv[3]
        if e < lo0 or w > lo1 or n < la0 or so > la1:
            continue
        runs += [(band, line) for band, line, _ in rv[4]]
    td = idx.get('tile_deg', 2)
    for tx in range(int(math.floor(lo0 / td) * td), int(lo1) + 1, td):
        for ty in range(int(math.floor(la0 / td) * td), int(math.ceil(la1)) + 1, td):
            fn = os.path.join(ROOT, 'data', 'rivers-au', f'{tx}_{ty}.json')
            if os.path.exists(fn):
                with open(fn) as f:
                    runs += [(band, line) for _, band, line, _ in json.load(f)['runs'] if band <= 4]
    width = {0: 2.6, 1: 2.2, 2: 1.7, 3: 1.2, 4: .7}
    for band, line in sorted(runs, key=lambda r: -r[0]):
        pts = _poly(line, q)
        if not any(lo0 - .05 < lo < lo1 + .05 and la0 - .05 < la < la1 + .05 for la, lo in pts):
            continue
        d = 'M' + ' L'.join(f'{X(lo):.1f},{Y(la):.1f}' for la, lo in pts)
        out.append(f'<path d="{d}" class="river" stroke-width="{width.get(band, .7)}"/>')
    return out, names


def fig_map():
    W = 720
    pts = [pos[s] for s in FIELD] + [pos[k] for k in ('toowoomba_al', 'mt_glorious_al_rptr', 'marburg_radar',
                                                       'base_gatton')]
    la0, la1 = min(p[0] for p in pts) - .03, max(p[0] for p in pts) + .03
    lo0, lo1 = min(p[1] for p in pts) - .03, max(p[1] for p in pts) + .03
    k = math.cos(math.radians((la0 + la1) / 2))
    s_ = (W - 20) / ((lo1 - lo0) * k)       # fill the full width; the height follows the map
    H = min(int((la1 - la0) * s_) + 52, 600)
    s_ = min(s_, (H - 52) / (la1 - la0))
    X = lambda lo: 10 + (lo - lo0) * k * s_
    Y = lambda la: 8 + (la1 - la) * s_
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Which stations rely on Toowoomba">',
           f'<defs><clipPath id="mapclip"><rect x="0" y="0" width="{W}" height="{H - 34}" rx="6"/></clipPath></defs>',
           f'<rect x="0" y="0" width="{W}" height="{H - 34}" rx="6" class="mapbg"/>',
           '<g clip-path="url(#mapclip)">']
    ground, basin_names = map_ground(X, Y, (la0, la1, lo0, lo1))
    out += ground
    out.append('</g>')
    out.append(f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 35}" rx="6" class="mapframe"/>')
    km = 111.32 * k                                     # km in one degree of longitude here
    bar = 10 / km * k * s_                              # 10 km in pixels
    bx, by = W - 20 - bar, H - 46
    out.append(f'<line class="link-ok" x1="{bx:.1f}" y1="{by}" x2="{bx + bar:.1f}" y2="{by}"/>'
               f'<line class="link-ok" x1="{bx:.1f}" y1="{by - 4}" x2="{bx:.1f}" y2="{by + 1}"/>'
               f'<line class="link-ok" x1="{bx + bar:.1f}" y1="{by - 4}" x2="{bx + bar:.1f}" y2="{by + 1}"/>'
               f'<text class="key halo" x="{bx + bar / 2:.1f}" y="{by - 5}" text-anchor="middle">10 km</text>'
               f'<text class="key" x="{bx + bar / 2:.1f}" y="{by - 5}" text-anchor="middle">10 km</text>')
    tw = pos['toowoomba_al']
    # links from Toowoomba to the repeaters and bases, by modelled margin
    for to, lab in (('mt_glorious_al_rptr', 'Mt Glorious'), ('base_gatton', 'a receiving base near Gatton'),
                    ('marburg_radar', 'Marburg base')):
        mm = m[('toowoomba_al', to)]
        cls = 'link-ok' if mm >= USABLE else 'link-no'
        out.append(f'<line class="{cls}" x1="{X(tw[1]):.1f}" y1="{Y(tw[0]):.1f}" x2="{X(pos[to][1]):.1f}" '
                   f'y2="{Y(pos[to][0]):.1f}"/>')
    placed, marks, labels, unlabelled = [], [], [], []
    for key, lab in (('toowoomba_al', 'Toowoomba'), ('mt_glorious_al_rptr', 'Mt Glorious'),
                     ('marburg_radar', 'Marburg base'), ('base_gatton', 'base near Gatton')):
        la, lo = pos[key]
        shape = (f'<polygon points="{X(lo):.1f},{Y(la) - 7:.1f} {X(lo) - 6:.1f},{Y(la) + 4:.1f} {X(lo) + 6:.1f},'
                 f'{Y(la) + 4:.1f}" class="rptr"/>' if 'base' not in lab else
                 f'<rect x="{X(lo) - 5:.1f}" y="{Y(la) - 5:.1f}" width="10" height="10" class="rptr"/>')
        anchor = 'end' if lo > 152.6 else 'start'
        dx = -9 if anchor == 'end' else 9
        tw_ = len(lab) * 6.2
        x0 = X(lo) + dx - (tw_ if anchor == 'end' else 0)
        placed.append((x0, Y(la) - 16, x0 + tw_, Y(la) - 4))
        t = f'x="{X(lo) + dx:.1f}" y="{Y(la) - 6:.1f}" text-anchor="{anchor}">{lab}</text>'
        marks.append(shape + f'<text class="key strong halo" {t}<text class="key strong" {t}')
    for s in FIELD:
        if s not in pos:
            continue
        la, lo = pos[s]
        g = GROUP[s]
        r = 4 + min(via[s]['bad'], 45) / 5
        ring = ' class="test-ring"' if s == TEST else ''
        out.append(f'<circle cx="{X(lo):.1f}" cy="{Y(la):.1f}" r="{r:.1f}" fill="{GROUPS[g][2]}" fill-opacity=".85"'
                   f'{ring}><title>{html.escape(short(s))}: {GROUPS[g][0].lower()} · {via[s]["bad"]} damaged via '
                   f'Toowoomba</title></circle>')
        if g in 'AD' or via[s]['bad'] >= 20 or s == TEST:
            name, w_ = short(s), len(short(s)) * 5.9
            for bx0, by0, anchor in ((X(lo) + r + 2, Y(la) + 3, 'start'), (X(lo) - r - 2, Y(la) + 3, 'end'),
                                     (X(lo) + r + 2, Y(la) - r - 2, 'start'), (X(lo) + r + 2, Y(la) + r + 9, 'start')):
                box = (bx0 - (w_ if anchor == 'end' else 0), by0 - 8, bx0 + (0 if anchor == 'end' else w_), by0 + 1)
                if all(box[2] < q[0] or box[0] > q[2] or box[3] < q[1] or box[1] > q[3] for q in placed):
                    placed.append(box)
                    t = f'x="{bx0:.1f}" y="{by0:.1f}" text-anchor="{anchor}">{html.escape(name)}</text>'
                    labels.append(f'<text class="maplab halo" {t}<text class="maplab" {t}')
                    break
            else:
                unlabelled.append(name)
    if unlabelled:
        print('map: no room to name', ', '.join(unlabelled))
    out += marks + labels
    out.append(legend(10, H - 20, W))
    out.append(f'<text class="note" x="10" y="{H - 4}">Dot size: damaged copies via Toowoomba · '
               f'solid line: usable link from Toowoomba, dashed: not usable</text>')
    out.append('</svg>')
    return ''.join(out)


def fig_daily():
    W, H, L, R, T, B = 720, 160, 34, 8, 10, 38
    n = len(daily)
    bw = (W - L - R) / n
    top = max(d['toowoomba_clean'] + d['toowoomba_bad'] for d in daily)
    top = (top // 20 + 1) * 20
    y = lambda v: T + (H - T - B) * (1 - v / top)
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Copies heard from Toowoomba each day">']
    for v in range(0, top + 1, 20):
        out.append(f'<line class="grid" x1="{L}" x2="{W - R}" y1="{y(v):.1f}" y2="{y(v):.1f}"/>'
                   f'<text class="tick" x="{L - 4}" y="{y(v) + 3:.1f}" text-anchor="end">{v}</text>')
    for i, d in enumerate(daily):
        x = L + i * bw
        q = d['glorious_clean'] + d['glorious_bad'] < 100
        if q:
            out.append(f'<rect x="{x:.1f}" y="{T}" width="{bw:.1f}" height="{y(0) - T:.1f}" class="quiet"/>')
        base = 0
        for k, col in (('toowoomba_bad', C_BAD), ('toowoomba_clean', C_OK)):
            if d[k]:
                out.append(f'<rect x="{x + .6:.1f}" width="{bw - 1.2:.1f}" y="{y(base + d[k]):.1f}" '
                           f'height="{y(base) - y(base + d[k]):.1f}" fill="{col}"><title>{d["day"]:%-d %b}: '
                           f'{d[k]} {"damaged" if "bad" in k else "clean"}</title></rect>')
                base += d[k]
        if d['day'].day in (1, 15) or i == 0:
            out.append(f'<text class="tick" x="{x:.1f}" y="{H - B + 12}">{d["day"]:%-d %b}</text>')
    out.append(f'<line class="axis" x1="{L}" x2="{W - R}" y1="{y(0):.1f}" y2="{y(0):.1f}"/>')
    lx = L
    for lab, cls, col in (('Damaged copy from Toowoomba', None, C_BAD), ('Clean copy from Toowoomba', None, C_OK),
                          ('Day the off-air capture heard little of Mt Glorious', 'quiet', None)):
        sw = (f'<rect x="{lx}" y="{H - 16}" width="9" height="9" class="quiet"/>' if cls else
              f'<rect x="{lx}" y="{H - 16}" width="9" height="9" fill="{col}"/>')
        out.append(sw + f'<text class="key" x="{lx + 13}" y="{H - 8}">{html.escape(lab)}</text>')
        lx += 13 + len(lab) * 5.6 + 18
    out.append('</svg>')
    return ''.join(out)


RING = ' class="test-ring"'


def fig_test():
    """The plan at a glance: one test, then the fix in up to two steps."""
    W, H, y, h = 720, 112, 4, 98
    boxes = [('The test', 'McGarrigal Rd only', '3 addresses out, 2 to 4 weeks',
              'Shows where the damage starts', 'Risk: very low', '#f6f4ee', GROUPS['B'][2]),
             ('Step 1 · the fix', f'{len([x for x in FIELD if GROUP[x] == "B"])} orange stations',
              f'{RANGE_N - STEP1_N} addresses out',
              f'Stops {CUT_BAD_B} of {too["bad"]} damaged copies', 'Risk: low', '#f6f4ee', GROUPS['B'][2]),
             ('Step 2 · optional, later', f'{len([x for x in FIELD if GROUP[x] == "C"])} grey stations',
              f'{STEP1_N - KEEP_N} more addresses out',
              f'Stops {CUT_BAD - CUT_BAD_B} more damaged copies', 'Risk: moderate', '#f6f4ee', GROUPS['C'][2])]
    arrows = ['if the test points at Toowoomba', 'only after a few weeks of Step 1']
    gap, bw = 46, (W - 2 * 46) / 3
    out = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="The plan: one test, then the fix">']
    for i, (top, who, what, gain, risk, fill, edge) in enumerate(boxes):
        x = i * (bw + gap)
        out.append(f'<rect x="{x + 1:.1f}" y="{y}" width="{bw - 2:.1f}" height="{h}" rx="6" fill="{fill}" '
                   f'stroke="{edge}" stroke-width="2"/>'
                   f'<rect x="{x + 1:.1f}" y="{y}" width="8" height="{h}" rx="3" fill="{edge}"/>'
                   f'<text x="{x + 18:.1f}" y="{y + 20}" font-size="12.5" font-weight="700" fill="#0b0b0b">{top}</text>'
                   f'<text x="{x + 18:.1f}" y="{y + 38}" font-size="11.5" fill="#0b0b0b">{who}</text>'
                   f'<text x="{x + 18:.1f}" y="{y + 54}" font-size="11" fill="#52514e">{what}</text>'
                   f'<text x="{x + 18:.1f}" y="{y + 72}" font-size="11" fill="#0b0b0b">{gain}</text>'
                   f'<text x="{x + 18:.1f}" y="{y + 89}" font-size="11" font-weight="600" fill="#0b0b0b">{risk}</text>')
        if i < 2:
            ax = x + bw + 4
            out.append(f'<path d="M{ax:.1f},{y + h / 2} h{gap - 14} m-7,-6 l7,6 l-7,6" fill="none" stroke="#52514e" '
                       f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>')
    out.append('</svg>')
    return ''.join(out)


def chips(rs):
    return ''.join(f'<span class="chip">{a if a == b else f"{a}–{b}"}</span>' for a, b in rs)


def fig_strip():
    W, cw, ch, L = 720, 13.1, 22, 62
    out = [f'<svg class="fig" viewBox="0 0 {W} 116" role="img" aria-label="Toowoomba\'s pass range, address by address">']
    for row, start in enumerate((4000, 4050)):
        yy = 10 + row * 40
        out.append(f'<text class="key strong" x="0" y="{yy + 15}">{start}–{start + 49}</text>')
        for i in range(50):
            a = start + i
            s = ADDR.get(a)
            x = L + i * cw
            if s is None:
                out.append(f'<rect x="{x:.1f}" y="{yy}" width="{cw - 1.4:.1f}" height="{ch}" class="unused">'
                           f'<title>{a}: no station on record</title></rect>')
                continue
            col = GROUPS[GROUP[s]][2]
            out.append(f'<rect x="{x:.1f}" y="{yy}" width="{cw - 1.4:.1f}" height="{ch}" fill="{col}"'
                       f'{RING if s == TEST else ""}><title>{a}: {html.escape(short(s))} · '
                       f'{GROUPS[GROUP[s]][0].lower()}</title></rect>')
            if a % 10 == 0:
                out.append(f'<text class="tick" x="{x:.1f}" y="{yy + ch + 10}">{a}</text>')
    # Helidon's two addresses outside the block
    yy, x = 90, L
    out.append(f'<text class="key strong" x="0" y="{yy + 15}">6526–27</text>')
    for i, a in enumerate((6526, 6527)):
        s = ADDR[a]
        out.append(f'<rect x="{x + i * cw:.1f}" y="{yy}" width="{cw - 1.4:.1f}" height="{ch}" '
                   f'fill="{GROUPS[GROUP[s]][2]}"><title>{a}: {short(s)}</title></rect>')
    mc = min(addrs(TEST))
    out.append(f'<text class="note" x="{L + (mc - 4050) * cw:.1f}" y="{50 + ch + 10 + 12}">▲ McGarrigal Rd, '
               f'the first test</text>')
    out.append(legend(L + 60, yy + 15, W))
    out.append(f'<rect x="{W - 120}" y="{yy + 6}" width="10" height="10" class="unused"/>'
               f'<text class="key" x="{W - 106}" y="{yy + 15}">no station</text>')
    out.append('</svg>')
    return ''.join(out)


# Presentation attributes on every SVG text and mark, so the figures look the same where a renderer ignores the
# page's CSS inside SVG (WeasyPrint does). The CSS still wins in a browser, so dark mode keeps working.
INLINE = {
    'tick': 'font-size="9.5" fill="#898781"', 'tick strong': 'font-size="9.5" font-weight="600" fill="#0b0b0b"',
    'key': 'font-size="10.5" fill="#52514e"', 'key strong': 'font-size="10.5" font-weight="600" fill="#0b0b0b"',
    'note': 'font-size="10" fill="#52514e"', 'maplab': 'font-size="11" fill="#52514e"',
    'maplab halo': 'font-size="11" fill="#f6f4ee" stroke="#f6f4ee" stroke-width="3" stroke-linejoin="round"',
    'key strong halo': 'font-size="10.5" font-weight="600" fill="#f6f4ee" stroke="#f6f4ee" stroke-width="3" '
                       'stroke-linejoin="round"',
    'key halo': 'font-size="10.5" fill="#f6f4ee" stroke="#f6f4ee" stroke-width="3" stroke-linejoin="round"',
    'mapbg': 'fill="#f6f4ee"', 'mapframe': 'fill="none" stroke="#d6d0c2"',
    'land-w': 'fill="#efe6d2" stroke="#c9bfa8" stroke-width="1.2" stroke-dasharray="5 3"',
    'land-e': 'fill="#e2eddb" stroke="#c9bfa8" stroke-width="1.2" stroke-dasharray="5 3"',
    'river': 'fill="none" stroke="#8fb9d8" stroke-linecap="round" stroke-linejoin="round"',
    'grid': 'stroke="#e1e0d9"', 'axis': 'stroke="#c3c2b7"', 'quiet': 'fill="#e1e0d9" opacity=".8"',
    'unused': 'fill="none" stroke="#c3c2b7" stroke-dasharray="2 2"', 'rptr': 'fill="#0b0b0b"',
    'test-ring': 'stroke="#0b0b0b" stroke-width="1.6"', 'link-ok': 'stroke="#52514e" stroke-width="1.4"',
    'link-no': 'stroke="#898781" stroke-width="1.2" stroke-dasharray="4 3"',
}


def inline(svg):
    for cls in sorted(INLINE, key=len, reverse=True):
        svg = svg.replace(f'class="{cls}"', f'class="{cls}" {INLINE[cls]}')
    return svg


def table(head, body, cls='tally'):
    h = ''.join(f'<th>{x}</th>' for x in head)
    b = ''.join('<tr>' + ''.join(f'<td>{x}</td>' for x in r) + '</tr>' for r in body)
    return f'<table class="{cls}"><thead><tr>{h}</tr></thead><tbody>{b}</tbody></table>'


def names(g):
    return ', '.join(f'{short(s)} ({stations[s]["addresses"].replace(";", ", ")})'
                     for s in sorted(FIELD, key=lambda s: min(addrs(s))) if GROUP[s] == g)


VERDICTS = [
    ('Toowoomba damages the copies it sends', 'Ruled in',
     f'{pct(rate["toowoomba"])} of its copies arrive damaged, against {pct(OTHER_REP_RATE)} for the other '
     f'repeaters together and {pct(rate["own"], 1)} heard direct from the stations.', ''),
    ('The damage is mostly moved reports', 'Ruled in',
     f'{pct(TOO_MOVED_SHARE)} of Toowoomba\'s damaged copies changed address, so they land on another sensor.', ''),
    ('The damage happens on the long hops into Toowoomba', 'Still open',
     'Many stations are 40–55 km away with weak modelled links.',
     'The test (page 3): bad readings at 4063 stop if the damage happens on the way into Toowoomba.'),
    ('Toowoomba\'s damage carries on through Mt Glorious', 'Still open',
     'Mt Glorious\'s damage rate is about the same for stations it can and cannot hear direct.',
     'One report compared as heard from both repeaters on the same day.'),
    ('Someone takes stations from Toowoomba alone', 'Still open',
     'Only the base near Gatton hears Toowoomba well on the model, and it hears the other repeaters too.',
     'Ask each receiving base which stations it takes from Toowoomba alone.'),
    ('The recent move of the repeater made it worse', 'Still open',
     'The station register still has the old site, and the off-air capture starts in October.',
     'The new site, height, aerial and set pass range from its operator, then the radio model run again.'),
]

ASSUME = [
    f'Copies heard by the off-air capture from {first_day:%-d %B} to {last_day:%-d %B} 2026, for the {len(FIELD)} '
    f'stations in Toowoomba\'s pass range on record. It hears Toowoomba only some days, so it sees part of '
    f'Toowoomba\'s traffic.',
    f'{pct(UNKNOWN_SHARE)} of all damaged copies could not be put down to a carrier. Toowoomba\'s share of them is '
    f'unknown; the shares here count only damage that could be. A copy Mt Glorious took from Toowoomba counts '
    f'under Mt Glorious.',
    'The fade margins are the radio model\'s saved runs (November and December 2026) for the site on record. The '
    f'model was not run again for this report, and it has not seen the new site. A link of {USABLE:.0f} dB or more '
    f'counts as usable; a few stations sit close to that line.',
]

CSS = """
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
"""


def verdict_class(v):
    return 'v-in' if v.startswith('Ruled in') else 'v-open' if v.startswith('Still') else 'v-out'


def dot(g):
    return f'<span class="dot" style="background:{GROUPS[g][2]}"></span>'


GROUP_ROWS = [(f'{dot(g)}{GROUPS[g][0]}', html.escape(GROUPS[g][1]), html.escape(names(g)),
               str(sum(via[s]['bad'] for s in FIELD if GROUP[s] == g))) for g in 'ADBC']
worst = ', '.join(f'{short(s)} {pct(via[s]["bad"] / (via[s]["clean"] + via[s]["bad"]))}' for s in WORST[:6])

page = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Toowoomba repeater: which stations does it damage, and how badly? — investigation 09</title>
  <meta name="description" content="A review of the Toowoomba ALERT repeater: how many copies it damages, which stations, which stations rely on it, the tightest safe pass range and an on/off test.">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-toowoomba-repeater">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/toowoomba_repeater.py from data/investigations/2026-12-toowoomba-repeater/:
       edit the script and run it again rather than this file. Self-contained: no script, font or stylesheet to fetch. -->
  <style>{CSS}</style>
</head>
<body>
<main>
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as A4 pages">⬇ Download PDF</a>
  </div>
  <h1>Toowoomba repeater: which stations does it damage, and how badly?</h1>
  <p class="meta">Investigation 09 · 22 December 2026 · Toowoomba AL repeater and the {len(FIELD)} stations in its
    {term('Pass range', 'pass range')} · 151.525 MHz ·
    <span class="pill">Open: the damage is clear, where it happens is not yet</span></p>

  <div class="short">
    <p><strong>The short answer: {pct(rate["toowoomba"])} of the {term('Copy', 'copies')} heard from Toowoomba arrive
      {term('Damaged copy', 'damaged')}, about {rate["toowoomba"] / OTHER_REP_RATE:.0f} times the rate of the other
      repeaters. It touches {len(HIT_ALL)} of the {len(FIELD)} stations it passes. Most of those stations have a better way
      in, so its pass range could shrink from {RANGE_N} addresses to {STEP1_N} at low risk. This is a lead, not a
      proof.</strong></p>
    <ul>
      <li><strong>{too["bad"]} of {TOO_N} copies damaged</strong>, {pct(TOO_MOVED_SHARE)} of them
        {term('Moved report', 'moved')} to another address. The other repeaters: {pct(OTHER_REP_RATE, 1)}; the
        stations heard direct: {pct(rate["own"], 1)} (Figure 1).</li>
      <li><strong>Toowoomba carried {pct(TOO_SHARE_COPIES)} of the repeated copies but {pct(TOO_SHARE_BAD)} of their
        damage</strong> (Figure 1).</li>
      <li><strong>Worst hit, half or more of their Toowoomba copies damaged:</strong> {worst} (Figure 2).</li>
      <li><strong>{len([s for s in FIELD if GROUP[s] in "AD"])} stations may need Toowoomba</strong> to be heard at all;
        the other {len([s for s in FIELD if GROUP[s] in "BC"])} have a good way in through another repeater (Figure 3).</li>
      <li><strong>One small test would settle it:</strong> McGarrigal Rd (4062–4064) out of Toowoomba's pass range for
        two to four weeks (page 3).</li>
    </ul>
  </div>

  <h2>Figure 1 · How much of each carrier's sending arrives damaged</h2>
  <figure class="scroll">{inline(fig_carriers())}{inline(fig_share())}
    <figcaption>Copies of the {len(FIELD)} stations heard by {term('Off-air capture', CAPTURE_FIRST)}, {first_day:%-d %b} – {last_day:%-d %b}, by {term('Carrier', 'carrier')}. Hover a
      bar for the counts.</figcaption></figure>

  <h2>Figure 2 · Each station Toowoomba damaged, and how badly</h2>
  <figure class="scroll">{inline(fig_stations())}
    <figcaption>Left: damaged copies of the station heard from Toowoomba. Right: their share of all its copies heard from
      Toowoomba, coloured by what this report suggests for it in Toowoomba's pass range (Figure 3). Small counts are
      rough. Also hit, 1 or 2 damaged copies: {', '.join(short(s) for s in FEW)}.</figcaption></figure>
  <div class="words small"><p><b>Words used here.</b></p>{''.join(f'<p><b>{html.escape(k)}</b> {html.escape(v)}</p>' for k, v in TERMS.items())}</div>
</section>

<section class="sheet">
  <h2>Figure 3 · Which stations rely on Toowoomba</h2>
  <figure class="scroll">{inline(fig_map())}
    <figcaption>Each station coloured by its saved {term('Fade margin', 'fade margins')} into Toowoomba and into the
      other repeaters. Mt Glorious takes the area to the receiving bases. Toowoomba's own modelled links to the Marburg,
      Dalby and Brisbane bases are not usable ({m[("toowoomba_al", "marburg_radar")]:+.0f},
      {m[("toowoomba_al", "dalby_base_station")]:+.0f} and {m[("toowoomba_al", "qro_turbot_st_brisbane_city")]:+.0f} dB);
      only a {term('Receiving base', 'receiving base')} near Gatton hears it well
      ({m[("toowoomba_al", "base_gatton")]:+.0f} dB). Behind them: rivers, and the river basins either side of the
      range Toowoomba stands on (tan: the inland side; green: the coast side).</figcaption></figure>

  {table(['Suggestion', 'Why', 'Stations (addresses)', 'Damaged via Toowoomba'], GROUP_ROWS)}

</section>

<section class="sheet">
  <h2>The plan: one test, then the fix</h2>
  <p>Only the first box is a test. It changes one station and tells us where the damage happens. If it points at
    Toowoomba, the fix is to narrow Toowoomba's pass range, in one safe step and a second, optional one.</p>
  <figure class="scroll">{inline(fig_test())}</figure>

  <h2>The test: take McGarrigal Rd out of Toowoomba's pass range</h2>
  <div class="two">
    <div><p><b>What changes</b></p><ul class="tight">
      <li>Toowoomba stops passing 4062–4064, McGarrigal Rd's three addresses. Nothing else changes.</li>
      <li>Leave it for two weeks, or four if the weather stays settled: the off-air capture hears Toowoomba mostly on
        unusual days (Figure 5).</li>
    </ul>
    <p><b>Why it settles it</b></p><ul class="tight">
      <li>Most bad readings at 4063 look like other stations' reports whose address was damaged into 4063.</li>
      <li>Toowoomba only sends on addresses in its range. If the damage happens on the way into Toowoomba, those
        reports now stop there.</li>
      <li>We already have the before: about 5 bad readings a day at 4063 (investigation 08).</li>
    </ul></div>
    <div><p><b>Why it is safe</b></p><ul class="tight">
      <li>McGarrigal Rd was heard clean {clean_other(TEST):,} times through other repeaters, and {via[TEST]["clean"]}
        through Toowoomba.</li>
      <li>Its link to Toowoomba is weak ({margins[TEST]["toowoomba"]:+.0f} dB). Schultz Lookout
        ({margins[TEST]["schultz"]:+.0f} dB) carries it well.</li>
    </ul>
    <p><b>What to watch</b></p><ul class="tight">
      <li>Bad readings at 4063, in the network's own record and in the off-air capture.</li>
      <li>McGarrigal Rd's own readings still reaching every receiving base, most of all the base near Gatton.</li>
    </ul></div>
  </div>
  {table(['If bad readings at 4063…', 'It means', 'Next'], [
      ('Drop to almost none', 'The damage happens on the way into Toowoomba',
       'Leave McGarrigal Rd out and go to Step 1 (it is part of it)'),
      ('Stay about the same', 'The damage happens in Toowoomba\'s own sending, or after it',
       'Put it back. Look at the repeater and its new site; a smaller range will not help'),
      ('Fall, but not to none', 'Some of each', 'Step 1, and look at the site'),
  ], 'tally outcome')}

  <h2>Figure 4 · The tightest safe pass range for Toowoomba</h2>
  <figure class="scroll">{inline(fig_strip())}
    <figcaption>Every address in Toowoomba's {term('Pass ranges on record', 'pass range on record')}, coloured by the
      suggestion (hover a box for the station).</figcaption></figure>
  <h2>The fix: Toowoomba's pass range, step by step</h2>
  {table(['Stage', 'Toowoomba passes', 'Addresses', 'Damaged copies no longer sent', 'Risk'], [
      ('Now, on record', chips([(4000, 4099), (6526, 6527)]), str(RANGE_N), '—', '—'),
      (f'{dot("B")}Step 1 · after the test', chips(STEP1_RUNS), str(STEP1_N), f'{CUT_BAD_B} of {too["bad"]}', 'Low'),
      (f'{dot("C")}Step 2 · optional, later', chips(KEEP_RUNS), str(KEEP_N), f'{CUT_BAD} of {too["bad"]}', 'Moderate'),
  ], 'tally steps')}
  <ul class="tight small">
    <li><b>Step 1 is low risk.</b> Each orange station was heard clean through another repeater at least
      {B_MIN:.0f} times for every once through Toowoomba, so almost nothing good is lost.</li>
    <li><b>Step 2 gains more but costs a backup.</b> The grey stations lose their second way in, and
      {len(C_GLORIOUS_ONLY)} of them ({', '.join(short(x) for x in C_GLORIOUS_ONLY)}) would rely on Mt Glorious alone.
      {short(C_LOW)} gets {via[C_LOW]["clean"] / (via[C_LOW]["clean"] + clean_other(C_LOW)):.0%} of its clean repeated
      copies through Toowoomba. Take it only after a few weeks of Step 1, and only for stations still heard well.</li>
    <li>Blue and purple stations stay in every step. Of the {RANGE_N} addresses on record, {ALL_N} are in use.</li>
  </ul>

</section>

<section class="sheet">
  <h2>Figure 5 · Copies heard from Toowoomba, each day</h2>
  <figure class="scroll">{inline(fig_daily())}
    <figcaption>{pct(QUIET_TOO / ALL_TOO)} of what the off-air capture heard from Toowoomba came on the {len(QUIET)}
      days it heard little of Mt Glorious (shaded). So it sees Toowoomba mostly when conditions change, and the
      {pct(rate["toowoomba"])} may not hold every day.</figcaption></figure>

  <h2>The verdicts, and what would settle them</h2>
  {table(['Question', 'Verdict', 'The deciding evidence', 'What would settle it'],
         [(html.escape(q), f'<span class="{verdict_class(v)}">{v}</span>', html.escape(e), html.escape(t) or '—')
          for q, v, e, t in VERDICTS], 'tally verdicts')}

  <h2>The case for and against Toowoomba</h2>
  <div class="two">
    <div><p><b>For:</b></p><ul class="tight">
      <li>The highest damage rate here, {pct(rate["toowoomba"])}; no other carrier passes {pct(rate["schultz"])}.</li>
      <li>When it went off air on 25 October, damaged copies on the channel fell from 53 to 19 per 1,000
        (investigation 02).</li>
      <li>The repeater was recently moved to a new site by its operator, as reported for this review. A new site
        changes every hop into and out of it. This is a suspected cause, not a proven one.</li>
    </ul></div>
    <div><p><b>Against:</b></p><ul class="tight">
      <li>The off-air capture hears Toowoomba mostly on unusual days (Figure 5).</li>
      <li>{pct(UNKNOWN_SHARE)} of damaged copies have no carrier; some of Mt Glorious's damage could be Toowoomba's
        passed on, or the reverse.</li>
      <li>The station register shows no move, so the saved margins may be for the old site.</li>
    </ul></div>
  </div>

  <h2>What this rests on</h2>
  <ul class="tight">{''.join(f'<li>{html.escape(a)}</li>' for a in ASSUME)}</ul>

  <footer class="small">
    <p>Method: copies heard by the off-air capture, {first_day:%-d %b} – {last_day:%-d %b} 2026, of every station in
      Toowoomba's pass range on record, by carrier; the saved fade-margin runs of the radio model; the station register.
      Files: <code>data/investigations/2026-12-toowoomba-repeater/</code>, <code>tools/investigations/toowoomba_repeater.*</code>.</p>
  </footer>
</section>
</main>
</body>
</html>
"""

with open(OUT, 'w') as f:
    f.write(page)
print(f'wrote {os.path.relpath(OUT, ROOT)}: Toowoomba {too["bad"]}/{TOO_N} damaged ({pct(rate["toowoomba"], 1)}), '
      f'others {pct(OTHER_REP_RATE, 1)}, own {pct(rate["own"], 1)}; share copies {pct(TOO_SHARE_COPIES, 1)} '
      f'damage {pct(TOO_SHARE_BAD, 1)}; hit {len(HIT_ALL)}/{len(FIELD)}; keep {KEEP_N}/{ALL_N}: {fmt_runs(KEEP_RUNS)}; '
      f'unknown {pct(UNKNOWN_SHARE)}; quiet days {len(QUIET)} carry {pct(QUIET_TOO / ALL_TOO)}')
for g in 'ADBC':
    print(g, names(g))
