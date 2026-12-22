#!/usr/bin/env python3
"""Flood-Net investigation 05 — the Limpinwood (Bald Mountain) repeater, from the
radio links' point of view.

    python tools/investigations/limpinwood_repeater.py

Writes two pages:

  investigations/2026-12-limpinwood-repeater.html       the report (no script; prints to A4)
  investigations/3d/2026-12-limpinwood-repeater.html    its 3-D companion (three.js, from
                                                        tools/investigations/limpinwood_repeater_3d.html)

Reads investigation 04's data (data/investigations/2026-12-northern-nsw-bad-data/: the raw
copies, the area summary, the bit counts, the pass ranges, link_model.json) and this one's
(data/investigations/2026-12-limpinwood-repeater/: terrain_grid.json and link_geometry.json from
limpinwood_repeater_terrain.mjs, and the what-if runs of link_model.mjs). Nothing here is
measured: the fade margins are the app's model, the line-of-sight figures are geometry.
"""

import base64
import collections
import csv
import html
import json
import math
import os
import random
import re
import struct
import sys
import zlib

sys.path.insert(0, os.path.dirname(__file__))
import northern_nsw_bad_data_lib as L  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D4 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
D5 = os.path.join(ROOT, 'data', 'investigations', '2026-12-limpinwood-repeater')
OUT = os.path.join(ROOT, 'investigations', '2026-12-limpinwood-repeater.html')
OUT3D = os.path.join(ROOT, 'investigations', '3d', '2026-12-limpinwood-repeater.html')
TEMPLATE3D = os.path.join(os.path.dirname(__file__), 'limpinwood_repeater_3d.html')
PDF = 'pdf/floodnet-investigation-05-limpinwood-repeater.pdf'
MODEL = '3d/2026-12-limpinwood-repeater.html'
CSS_FROM = os.path.join(ROOT, 'investigations', '2026-11-hillcrest-wine-glass.html')

TYALGUM = 'tyalgum_br_tya'
LIMP = 'limpinwood_bald_mountain'
BAUD = 300                       # alert-dsp.js: AFSK, 300 baud
SLOT_MS = 1000 / BAUD
# Where each value bit sits in the 40-bit frame (alert-dsp.js: four 10-bit UART bytes, start bit,
# 8 data bits LSB first, stop bit; alert2.js: byte 3 = 1 1 D4..D0 A12, byte 4 = 1 1 D10..D5).
SLOT = {**{f'D{i}': 22 + i for i in range(5)}, **{f'D{i}': 31 + (i - 5) for i in range(5, 11)}}
C_KM_US = 299.792458 / 1000      # km per µs

NAMES = {
    TYALGUM: 'Tyalgum Bridge', LIMP: 'Limpinwood', 'murwillumbah_hartigans_hill': 'Hartigans Hill',
    'mullumbimby_chincoga': 'Chincogan', 'tallai_al': 'Tallai AL', 'eungella_oxley_rive': 'Eungella',
    'tweed_heads_duranba': 'Duranbah', 'kunghur_the_junction': 'Kunghur', 'numinbah': 'Numinbah',
}


def esc(s):
    return html.escape(str(s), quote=True)


def nf(n):
    return f'{n:,}'


def pct(a, b, d=0):
    return f'{100 * a / b:.{d}f}%' if b else '–'


def db(v):
    return f'{v:+.1f}'.replace('-', '−')


def term(text, meaning):
    return f'<span class="term" title="{esc(meaning)}">{esc(text)}</span>'


WORDS = [
    ('Copy', 'One reading as one receiver heard it; one reading can arrive as several.'),
    ('Bad copy', "16 counts or more from its transmission's clean value (investigation 04's rule)."),
    ('Legacy ALERT', 'The older format on 151.5 MHz: four bytes of tones at 300 bits a second, 133 ms, no checksum.'),
    ('Mark', 'The tone a legacy ALERT line rests on between bytes, read as a 1.'),
    ('Pass range', 'The block of station addresses a repeater is set to relay.'),
    ('Concentrator', 'A site that decodes legacy ALERT and sends it on in ALERT2, here Tallai AL.'),
    ('Fade margin', 'How far a signal is modelled above what the receiver needs, in dB: ok from 6, good from 15.'),
    ('Fresnel zone', 'The space round the line between two antennas a radio wave needs clear: about 55 m out at '
                     'the middle of a 6 km hop, 90 m on a 17 km one.'),
    ('Multipath', 'Copies of one signal arriving by different ways, over a ridge and off a slope.'),
    ('Interference', 'Copies adding when in step, cancelling when out of step; at 151.5 MHz about 1 m of path '
                     'turns one into the other.'),
    ('Fade', 'A drop in received strength, as when copies cancel.'),
    ('Repeating transmission', 'Copies of one reading arriving for more than 20 s, often 9–14 s apart.'),
    ('PLL', 'Phase-locked loop: the part of a radio that holds it on its frequency.'),
    ('Attenuator test', 'A site check that weakens a signal step by step until it is lost.'),
]
W = dict(WORDS)
T = lambda k: W[k]  # noqa: E731


# ── data ────────────────────────────────────────────────────────────────────────

def area():
    rows = {}
    for r in csv.DictReader(open(os.path.join(D4, 'area_summary.csv'), encoding='utf-8')):
        r['copies'], r['bad'], r['long'] = int(r['copies']), int(r['bad']), int(r['long'])
        r['share'] = r['bad'] / r['copies'] if r['copies'] else 0
        r['lat'], r['lon'] = float(r['lat']), float(r['lon'])
        rows[r['station_id']] = r
    addrs = collections.defaultdict(list)
    for r in csv.DictReader(open(os.path.join(D4, 'area_addresses.csv'), encoding='utf-8')):
        addrs[r['station_id']].append((r['addr'], int(r['copies']), int(r['bad'])))
    return rows, addrs


def tyalgum_bits():
    """Tyalgum's bad copies, bit by bit: which bits are set that the clean value has at 0, and
    whether the damage looks like the signal lost from one bit to the end of the frame."""
    copies = collections.defaultdict(set)
    for f in ('floodnet_raw_october.csv', 'floodnet_raw.csv'):
        for r in csv.DictReader(open(os.path.join(D4, f), encoding='utf-8')):
            if r['station_id'] == TYALGUM:
                copies[r['addr']].add((L.parse_utc(r['t']), int(r['value_raw'])))

    def kind(v, ref):
        ch = v ^ ref
        if v & ref != ref:
            return 'clears'
        bits = [i for i in range(11) if ch >> i & 1]
        k, last = bits[0], bits[-1]
        if all(v >> i & 1 for i in range(k, 11)):
            return 'tail'
        if all(v >> i & 1 for i in range(k, last + 1)):
            return 'dip'
        return 'scattered'

    rnd = random.Random(1)
    set1 = collections.Counter()
    kinds, cut, base = collections.Counter(), collections.Counter(), collections.Counter()
    n = 0
    for a, cs in copies.items():
        for tx in L.classify(sorted(cs)):
            for c in tx['copies']:
                if not c[2]:
                    continue
                v, ref = c[1], tx['ref']
                n += 1
                for i in range(11):
                    if v >> i & 1 and not ref >> i & 1:
                        set1[i] += 1
                k = kind(v, ref)
                kinds[k] += 1
                if k == 'tail':
                    cut[min(i for i in range(11) if (v ^ ref) >> i & 1)] += 1
                if k != 'clears':          # the same number of bits set at random among the clean value's 0s
                    m = bin(v ^ ref).count('1')
                    zeros = [i for i in range(11) if not ref >> i & 1]
                    for _ in range(20):
                        vv = ref
                        for i in rnd.sample(zeros, m):
                            vv |= 1 << i
                        base[kind(vv, ref)] += 1
    only1 = n - kinds['clears']
    return {'n': n, 'kinds': kinds, 'only1': only1, 'tail': kinds['tail'] / only1,
            'tail_chance': base['tail'] / sum(base.values()), 'cut': cut, 'set1': set1,
            'cut_byte4': sum(v for k, v in cut.items() if k >= 5) / max(1, sum(cut.values()))}


def geometry():
    g = json.load(open(os.path.join(D5, 'link_geometry.json')))
    return g, {(x['from'], x['to']): x for x in g['links']}


def whatif():
    out = {}
    for key, f in (('registered', 'whatif_registered.json'), ('spur', 'whatif_spur_247m.json'),
                   ('ridge', 'whatif_ridge_576m.json')):
        s = json.load(open(os.path.join(D5, f)))['stations']
        out[key] = {sid: {h: dbv for h, _, _, dbv, _ in lst} for sid, lst in s.items()}
    return out


def limp_could_hear():
    """Stations the model gives a hop of 0 dB or more into Limpinwood, and whether its pass ranges carry them."""
    lm = json.load(open(os.path.join(D4, 'link_model.json')))['stations']
    out = []
    for sid, lst in lm.items():
        for h, km, car, dbv, _ in lst:
            if h == LIMP and dbv is not None and dbv >= 0:
                out.append((sid, km, car, dbv))
    return sorted(out, key=lambda x: -x[3])


# ── figures ─────────────────────────────────────────────────────────────────────

def png_rgb(w, h, rows):
    raw = b''.join(b'\x00' + bytes(r) for r in rows)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)  # noqa: E731
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


RAMP = [(-10, (188, 214, 238)), (2, (214, 230, 205)), (150, (178, 205, 160)), (400, (150, 180, 128)),
        (700, (196, 182, 140)), (1000, (226, 216, 196)), (1250, (245, 242, 236))]


def ramp(h):
    for (h0, c0), (h1, c1) in zip(RAMP, RAMP[1:]):
        if h <= h1:
            t = max(0, min(1, (h - h0) / (h1 - h0)))
            return [c0[i] + (c1[i] - c0[i]) * t for i in range(3)]
    return list(RAMP[-1][1])


def hillshade(grid):
    nx, ny, hh, st = grid['nx'], grid['ny'], grid['h'], grid['step']
    lat0 = (grid['box']['s'] + grid['box']['n']) / 2
    dx, dy = st * 111320 * math.cos(math.radians(lat0)), st * 110574
    az, alt = math.radians(315), math.radians(40)
    sun = (math.cos(alt) * math.sin(az), math.cos(alt) * math.cos(az), math.sin(alt))
    rows = []
    for jj in range(ny - 1, -1, -1):           # PNG rows run north to south
        row = []
        for i in range(nx):
            z = lambda a, b: hh[max(0, min(ny - 1, b)) * nx + max(0, min(nx - 1, a))]  # noqa: E731
            gx = (z(i + 1, jj) - z(i - 1, jj)) / (2 * dx) * 2.0
            gy = (z(i, jj + 1) - z(i, jj - 1)) / (2 * dy) * 2.0
            n = (-gx, -gy, 1)
            ln = math.sqrt(n[0] ** 2 + n[1] ** 2 + 1)
            sh = max(0, (n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]) / ln)
            c = ramp(z(i, jj))
            f = 0.45 + 0.6 * sh
            row += [max(0, min(255, int(v * f))) for v in c]
        rows.append(row)
    return base64.b64encode(png_rgb(nx, ny, rows)).decode()


def band_colour(v):
    return '#2e7d32' if v >= 15 else '#e0a100' if v >= 6 else '#c62828'


def svg_map(grid, geo, rows):
    box = grid['box']
    lat0 = (box['s'] + box['n']) / 2
    W_ = 300
    kx = W_ / (box['e'] - box['w'])
    ky = kx / math.cos(math.radians(lat0)) * (110574 / 111320)
    H_ = (box['n'] - box['s']) * ky
    X = lambda lon: (lon - box['w']) * kx  # noqa: E731
    Y = lambda lat: (box['n'] - lat) * ky  # noqa: E731
    pos = {sid: (r['lat'], r['lon']) for sid, r in rows.items()}
    pos['tallai_al'] = (-28.065844, 153.313393)
    out = [f'<svg class="fig" viewBox="-2 -2 {W_ + 4} {H_ + 4:.0f}" role="img" '
           f'aria-label="Shaded relief of the Tweed caldera with the radio links round Limpinwood">',
           f'<image href="data:image/png;base64,{hillshade(grid)}" x="0" y="0" width="{W_}" height="{H_:.1f}" '
           'preserveAspectRatio="none"/>']
    for L_ in geo['links']:
        a, b = pos[L_['from']], pos[L_['to']]
        dash = '' if L_['recorded'] else ' stroke-dasharray="4 3"'
        out.append(f'<line x1="{X(a[1]):.1f}" y1="{Y(a[0]):.1f}" x2="{X(b[1]):.1f}" y2="{Y(b[0]):.1f}" '
                   f'stroke="{band_colour(L_["db"])}" stroke-width="1.8" stroke-linecap="round"{dash}>'
                   f'<title>{esc(NAMES[L_["from"]])} → {esc(NAMES[L_["to"]])}: {db(L_["db"])} dB modelled, '
                   f'{L_["km"]} km</title></line>')
    # every station in the area, coloured by bad share (investigation 04's bands)
    for sid, r in rows.items():
        if not (box['s'] <= r['lat'] <= box['n'] and box['w'] <= r['lon'] <= box['e']) or r['copies'] < 50:
            continue
        s = r['share']
        col = '#2a78d6' if s < .02 else '#9cc1ea' if s < .05 else '#f2b134' if s < .10 else '#eb6834' if s < .20 else '#b3261e'
        if r['repeater'] == 'True':
            out.append(f'<rect x="{X(r["lon"]) - 3:.1f}" y="{Y(r["lat"]) - 3:.1f}" width="6" height="6" fill="{col}" '
                       f'stroke="#000" stroke-width=".7"><title>{esc(r["name"])} [repeater]: {100 * s:.1f}% of its own '
                       'sensors\' copies bad</title></rect>')
        else:
            out.append(f'<circle cx="{X(r["lon"]):.1f}" cy="{Y(r["lat"]):.1f}" r="2.6" fill="{col}" stroke="#000" '
                       f'stroke-width=".5"><title>{esc(r["name"])} [field]: {100 * s:.1f}% bad</title></circle>')
    a = pos['tallai_al']
    out.append(f'<rect x="{X(a[1]) - 3:.1f}" y="{Y(a[0]) - 3:.1f}" width="6" height="6" fill="#fff" stroke="#000" '
               'stroke-width=".7"><title>Tallai AL [repeater], the ALERT2 concentrator our data capture hears</title></rect>')
    lab = {TYALGUM: ('Tyalgum Bridge', -6, 10, 'end'), LIMP: ('Limpinwood', -6, -4, 'end'),
           'murwillumbah_hartigans_hill': ('Hartigans Hill', 6, -4, 'start'),
           'mullumbimby_chincoga': ('Chincogan', -6, 10, 'end'), 'tallai_al': ('Tallai AL', 6, 3, 'start'),
           'eungella_oxley_rive': ('Eungella', 5, 11, 'start'), 'tweed_heads_duranba': ('Duranbah', -5, -5, 'end'),
           'kunghur_the_junction': ('Kunghur', -6, 4, 'end')}
    for sid, (t, dx, dy, anc) in lab.items():
        la, lo = pos[sid]
        out.append(f'<text x="{X(lo) + dx:.1f}" y="{Y(la) + dy:.1f}" text-anchor="{anc}" class="maplab">{t}</text>')
    wl, wa = X(153.2705), Y(-28.3997)
    out.append(f'<text x="{wl + 5:.1f}" y="{wa + 3:.1f}" class="maplab quiet-lab">Wollumbin</text>'
               f'<path d="M{wl - 3:.1f},{wa + 2.5:.1f} l3,-5 l3,5z" fill="#333"/>')
    # scale bar, 10 km
    k10 = 10 / (111.32 * math.cos(math.radians(lat0))) * kx
    out.append(f'<g transform="translate(8,{H_ - 10:.0f})"><rect width="{k10:.1f}" height="3" fill="#000"/>'
               f'<text y="-3" class="maplab">10 km</text></g>')
    out.append('</svg>')
    return ''.join(out)


def svg_profile(link, title, w=360, h=124):
    pts = link['profile']
    D = pts[-1][0]
    za = link['ground_from'] + 4
    zb = link['ground_to'] + 4
    lam = 299.792458 / 151.5
    ys = [p[2] for p in pts] + [za, zb]
    lo, hi = min(ys) - 20, max(ys) + 40
    pl, pr, pt, pb = 30, 6, 26, 18
    X = lambda d: pl + d / D * (w - pl - pr)  # noqa: E731
    Y = lambda z: pt + (hi - z) / (hi - lo) * (h - pt - pb)  # noqa: E731
    ground = ' '.join(f'{X(d):.1f},{Y(g):.1f}' for d, _, g in pts)
    up, dn = [], []
    for d, _, _ in pts[::4] + [pts[-1]]:
        los = za + (zb - za) * d / D
        r = math.sqrt(lam * d * (D - d) / D) if 0 < d < D else 0
        up.append(f'{X(d):.1f},{Y(los + r):.1f}')
        dn.append(f'{X(d):.1f},{Y(los - r):.1f}')
    blocked = [(d, g) for d, _, g in pts if g > za + (zb - za) * d / D]
    ticks = []
    step = 100 if hi - lo < 500 else 200
    for z in range(int(math.ceil(lo / step) * step), int(hi), step):
        ticks.append(f'<line class="grid" x1="{pl}" x2="{w - pr}" y1="{Y(z):.1f}" y2="{Y(z):.1f}"/>'
                     f'<text class="tick" x="{pl - 3}" y="{Y(z) + 3:.1f}" text-anchor="end">{z}</text>')
    kms = ''.join(f'<text class="tick" x="{X(k * 1000):.1f}" y="{h - 5}" text-anchor="middle">{k}</text>'
                  for k in range(0, int(D / 1000) + 1, 2 if D < 8000 else 4))
    wd = link['worst_at_km'] * 1000
    return (f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="{esc(title)}">'
            f'{"".join(ticks)}'
            f'<polygon points="{X(0):.1f},{Y(lo):.1f} {ground} {X(D):.1f},{Y(lo):.1f}" fill="#c9b98a" stroke="#8a7a4a" stroke-width=".8"/>'
            f'<polygon points="{" ".join(up)} {" ".join(reversed(dn))}" fill="rgba(42,120,214,.16)" stroke="rgba(42,120,214,.6)" stroke-width=".6"/>'
            f'<line x1="{X(0):.1f}" y1="{Y(za):.1f}" x2="{X(D):.1f}" y2="{Y(zb):.1f}" stroke="#2a78d6" stroke-width="1.4"/>'
            + (f'<line x1="{X(blocked[0][0]):.1f}" x2="{X(blocked[-1][0]):.1f}" y1="{Y(lo) + 1:.1f}" y2="{Y(lo) + 1:.1f}" '
               f'stroke="#c62828" stroke-width="3"/>' if blocked else '')
            + f'<line class="mark" x1="{X(wd):.1f}" x2="{X(wd):.1f}" y1="{Y(hi):.1f}" y2="{Y(lo):.1f}"/>'
            f'<text class="key strong" x="{pl}" y="10">{esc(title)}</text>'
            f'<text class="note" x="{w - pr}" y="22" text-anchor="end">modelled {db(link["db"])} dB · '
            f'ground {link["worst_above_line_m"]} m above the line at {link["worst_at_km"]} km</text>'
            f'{kms}<text class="tick" x="{w - pr}" y="{h - 5}" text-anchor="end">km</text>'
            f'<text class="tick" x="2" y="{pt - 4}">m</text></svg>')


def svg_frame(tb):
    """The 40 slots of a legacy ALERT Binary frame in time, with how often each value bit is wrongly set at Tyalgum."""
    w, h = 720, 132
    pl, pr = 34, 8
    sx = (w - pl - pr) / 40
    X = lambda s: pl + s * sx  # noqa: E731
    out = [f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="The legacy ALERT frame in time, and how often '
           'each value bit is wrongly set at Tyalgum">']
    labs = []
    for byte in range(4):
        for j in range(10):
            s = byte * 10 + j
            if j == 0:
                lab, cls = 'st', '#bdbdbd'
            elif j == 9:
                lab, cls = 'sp', '#bdbdbd'
            elif j in (7, 8):
                lab, cls = 'm', '#e0e0e0'
            else:
                dbit = j - 1
                if byte < 2:
                    lab, cls = f'A{byte * 6 + dbit}', '#e8e8e8'
                elif byte == 2:
                    lab, cls = ('A12' if dbit == 0 else f'D{dbit - 1}'), ('#e8e8e8' if dbit == 0 else '#cfe0f6')
                else:
                    lab, cls = f'D{dbit + 5}', '#cfe0f6'
            out.append(f'<rect x="{X(s) + .5:.1f}" y="86" width="{sx - 1:.1f}" height="16" fill="{cls}"/>')
            labs.append(f'<text x="{X(s) + sx / 2:.1f}" y="97" text-anchor="middle" class="tick" '
                        f'style="font-size:7.5px">{lab}</text>')
        out.append(f'<text x="{X(byte * 10 + 5):.1f}" y="113" text-anchor="middle" class="key">byte {byte + 1}</text>')
    out += labs
    mx = max(tb['set1'].values())
    for i in range(11):
        s = SLOT[f'D{i}']
        v = tb['set1'][i]
        bh = v / mx * 62
        out.append(f'<rect class="bar tw" x="{X(s) + 2:.1f}" y="{84 - bh:.1f}" width="{sx - 4:.1f}" height="{bh:.1f}">'
                   f'<title>D{i}: wrongly set in {nf(v)} of Tyalgum\'s bad copies</title></rect>'
                   f'<text x="{X(s) + sx / 2:.1f}" y="{81 - bh:.1f}" text-anchor="middle" class="tick">{nf(v)}</text>')
    for ms in range(0, 140, 20):
        x = pl + ms / SLOT_MS * sx
        out.append(f'<line class="axis" x1="{x:.1f}" x2="{x:.1f}" y1="103" y2="106"/>'
                   f'<text x="{x:.1f}" y="127" text-anchor="middle" class="tick">{ms} ms</text>')
    out.append(f'<text x="{pl}" y="10" class="key">sent first</text>'
               f'<text x="{w - pr}" y="10" text-anchor="end" class="key">sent last →</text>')
    out.append('</svg>')
    return ''.join(out)


# ── tagging station names, as investigation 04 does ────────────────────────────

KIND = {
    'field': ['Tyalgum Bridge', 'Tyalgum', 'Eungella', 'Chillingham', 'Boat Harbour'],
    'repeater': ['Limpinwood', 'Hartigans Hill', 'Chincogan', 'Tallai AL', 'Tallai', 'Duranbah', 'Kunghur',
                 'Numinbah', 'Goonellabah'],
}
_KIND_OF = {n: k for k, ns in KIND.items() for n in ns}
_NAME_RE = re.compile(r"\b(" + "|".join(re.escape(n) for n in sorted(_KIND_OF, key=len, reverse=True))
                      + r")((?:'s)?(?: \([A-Z][^)<]*\))?)(?![\w\[])")
_SKIP_RE = re.compile(r'(<svg.*?</svg>|<h1.*?</h1>|<h2.*?</h2>|<p class="meta">.*?</p>|<dt>.*?</dt>|<[^>]+>)', re.S)
_BLOCK = ('<p', '<li', '<td', '<th', '<caption', '<figcaption', '<dd')


def tag_kinds(text):
    out, seen, skip = [], set(), False
    for part in _SKIP_RE.split(text):
        if not part:
            continue
        if part.startswith('<'):
            if part.startswith(_BLOCK):
                seen, skip = set(), 'class="nt"' in part
            out.append(part)
            continue
        if skip:
            out.append(part)
            continue

        def sub(m):
            name = m.group(1)
            key = {'Tyalgum': 'Tyalgum Bridge', 'Tallai': 'Tallai AL'}.get(name, name)
            if key in seen:
                return m.group(0)
            seen.add(key)
            return f'{m.group(0)} <span class="tag">[{_KIND_OF[name]}]</span>'
        out.append(_NAME_RE.sub(sub, part))
    return ''.join(out)


def css():
    s = open(CSS_FROM, encoding='utf-8').read()
    s = s[s.index('<style>') + 7:s.index('</style>')]
    return s + '''
    .tag { font-size: .82em; color: var(--ink-2); white-space: nowrap; }
    .assume { border-left: 3px solid var(--axis); padding-left: .5rem; margin: .25rem 0; }
    .assume b { color: var(--ink-2); }
    .maplab { font-size: 8.5px; fill: #111; paint-order: stroke; stroke: rgba(255,255,255,.85); stroke-width: 2.4px; }
    .quiet-lab { fill: #444; font-style: italic; }
    .btns { display: flex; gap: .4rem; flex-wrap: wrap; }
    .btn.go { border-color: var(--brand); color: var(--brand); }
    .words { columns: 2; column-gap: 1.2rem; } .words p { margin: 0 0 .1rem; break-inside: avoid; }
    .row.map { grid-template-columns: 330px 1fr; }
    table.places th:nth-child(2), table.places td:nth-child(2), table.places th:nth-child(4) { text-align: left; }
    table.rank td, table.rank th { text-align: left !important; vertical-align: top; }
    table.rank td:first-child { font-weight: 600; }
    table.rank col.c1 { width: 18%; } table.rank col.c2, table.rank col.c3 { width: 30%; }
    table.lk td { white-space: nowrap; } table.lk th { vertical-align: bottom; }
    .legend { display: flex; flex-wrap: wrap; gap: .1rem .7rem; font-size: 11.5px; color: var(--ink-2); }
    .legend i { display: inline-block; width: 14px; height: 3px; vertical-align: middle; margin-right: .25rem; }
    .model { background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: .4rem .7rem; }
    @media (max-width: 620px) { .row.map { grid-template-columns: 1fr; } }
    @media print {
      table.rank { font-size: 7.4pt; }
      .row.map { grid-template-columns: 250px 1fr; }
      .legend { font-size: 7.4pt; }
      .model a { text-decoration: underline; }
    }
  '''


# ── the report ──────────────────────────────────────────────────────────────────

def build():
    rows, addrs = area()
    ty, lp, eu = rows[TYALGUM], rows[LIMP], rows['eungella_oxley_rive']
    tb = tyalgum_bits()
    grid = json.load(open(os.path.join(D5, 'terrain_grid.json')))
    geo, lk = geometry()
    wi = whatif()
    hear = limp_could_hear()
    t_l, l_h = lk[(TYALGUM, LIMP)], lk[(LIMP, 'murwillumbah_hartigans_hill')]
    l_c, c_t = lk[(LIMP, 'mullumbimby_chincoga')], lk[('mullumbimby_chincoga', 'tallai_al')]
    h_t, e_l = lk[('murwillumbah_hartigans_hill', 'tallai_al')], lk[('eungella_oxley_rive', LIMP)]
    t_h = lk[(TYALGUM, 'murwillumbah_hartigans_hill')]
    la = {a: (n, b) for a, n, b in addrs[LIMP]}
    l7163, l7175 = la['a:7163'], la['a:7175']
    refl = {k: (lk[k]['reflect']['cells'], lk[k]['reflect']['direct']) for k in lk if 'reflect' in lk[k]}
    ex_tl = sorted(c[2] for c in refl[(TYALGUM, LIMP)][0])
    ex_lh = sorted(c[2] for c in refl[(LIMP, 'murwillumbah_hartigans_hill')][0])
    us = lambda m: m / 1000 / C_KM_US  # noqa: E731
    bit_us = 1e6 / BAUD
    set1 = tb['set1']
    s5, s10 = set1[5], set1[10]
    cut_spread = sum(1 for k in tb['cut'] if tb['cut'][k] >= 10)
    chill = [x for x in hear if x[0] == 'chillingham']
    R, S, G = wi['registered'], wi['spur'], wi['ridge']
    hh = 'murwillumbah_hartigans_hill'

    def wrow(label, d):
        L_, T_, E_ = d[LIMP], d[TYALGUM], d['eungella_oxley_rive']
        return (f'<tr><td>{label}</td><td>{db(T_[LIMP])}</td><td>{db(E_[LIMP])}</td><td>{db(L_[hh])}</td>'
                f'<td>{db(L_["mullumbimby_chincoga"])}</td><td>{db(L_["tweed_heads_duranba"])}</td><td>{db(L_["tallai_al"])}</td></tr>')

    def lrow(x, note=''):
        return (f'<tr><td>{esc(NAMES[x["from"]])} → {esc(NAMES[x["to"]])}</td><td>{x["km"]}</td><td>{db(x["db"])}</td>'
                f'<td>{"yes" if x["recorded"] else "no"}</td><td>{x["worst_above_line_m"]:+d} m</td>'
                f'<td>{x["clear4"]:.1f} / {x["clear15"]:.1f}</td></tr>').replace('+-', '−').replace('-', '−')

    p1 = f'''
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <!-- This page as printed, made by tools/investigations/pdf.mjs: run it again after this script. -->
    <div class="btns">
      <a class="btn go" href="{MODEL}" title="The country round Limpinwood in 3-D, with the radio paths, line of sight, reflections and the frame illustrations. Needs a browser that can show 3-D (WebGL).">▶ Open the 3-D model</a>
      <a class="btn" href="{PDF}" download type="application/pdf" title="This report as three A4 pages">⬇ Download PDF</a>
    </div>
  </div>
  <h1>Limpinwood (Bald Mountain): could the hills, or the repeater, be damaging Tyalgum's readings?</h1>
  <p class="meta">Investigation 05 · 7 December 2026 · Limpinwood (Bald Mountain) repeater (558032, own sensors ALERT 7163
    and 7175) and the station it relays, Tyalgum Bridge (558088, ALERT 3467–3469), {term("legacy ALERT", T("Legacy ALERT"))}
    on 151.5 MHz · follows <a href="2026-12-northern-nsw-bad-data.html">investigation 04</a> ·
    <span class="pill">Open: modelled only, nothing measured</span></p>

  <div class="tldr">
    <ul>
      <li><strong>Could the hills be doing it?</strong> Possibly. On the app's model, the ground blocks the
        straight line between the antennas on every hop Tyalgum's copies take on record. Tyalgum → Limpinwood is
        {db(t_l['db'])} dB ({term("fade margin", T("Fade margin"))}, ok from 6 dB) with a ridge {t_l['worst_above_line_m']} m
        above the line; Limpinwood's ways on are {db(l_h['db'])} dB (Hartigans Hill) and {db(l_c['db'])} dB (Chincogan).
        On a blocked hop the wave arrives bent over a ridge, and copies scattered off the slopes of the bowl can be as
        strong, so they can {term("add up or cancel", T("Interference"))} ({term("multipath", T("Multipath"))}): a {term("fade", T("Fade"))}.</li>
      <li><strong>Could a fade flip bits the way we see?</strong> It could fit. The repository's decoder notes say a
        receiver whose tone drops out reads 1s (the {term("mark", T("Mark"))}). A frame's value bits go out D0 first and D10
        last, and at Tyalgum the later a bit is sent, the more often it is wrongly set ({nf(set1[0])} at D0, {nf(s5)} at D5,
        {nf(s10)} at D10, Figure 3). Of its bad copies that only gain 1s, {pct(tb['tail'], 1)} look like a clean start
        then 1s to the end, where chance would give {pct(tb['tail_chance'], 1)}.</li>
      <li><strong>In the repeater or on the air?</strong> Our data capture can't yet tell. Limpinwood's own sensors,
        sent by the same transmitter, are {pct(lp['bad'], lp['copies'], 1)} {term('bad', T('Bad copy'))} against Tyalgum's
        {pct(ty['bad'], ty['copies'], 1)}, which counts against its transmitter; the point where the 1s start moves about
        the frame, which fits fades better than a fixed timing fault. A fault in how it receives and relays stays open:
        page 2 sets out what would tell them apart.</li>
      <li><strong>The model is unsure where Limpinwood stands.</strong> The register puts it at {t_l['ground_to']} m on a
        valley floor, with its height read off a terrain model. Stood instead on the high ground 1–2 km away, its
        modelled hops change by 20–40 dB (page 2). Its true position and mast height could come first.</li>
    </ul>
  </div>

  <p class="model small"><b>The 3-D model</b> (<a href="{MODEL}">floodwarning.net/investigations/3d/2026-12-limpinwood-repeater</a>,
    needs a browser that shows 3-D): the bowl in relief with these hops, their Fresnel zones and the ridges in the way, the
    ground both ends see, copies adding and cancelling, a fade flipping bits, and a frame through the repeater.</p>

  <h2>What was looked at</h2>
  <p>Investigation 04's data for 6 November – 7 December 2026: every {term('copy', T('Copy'))} our data capture took in from the area through the
    Tallai AL {term("concentrator", T("Concentrator"))}, and the {term("pass ranges", T("Pass range"))} on record. Added
    here: the ground from the open ~30 m terrain tiles the app uses, the {term("Fresnel zone", T("Fresnel zone"))} along
    each hop, the ground both ends of a hop can see, and the app's best repeater finder run again with Limpinwood
    stood elsewhere. Every fade margin is the app's model (Longley–Rice over ~30 m terrain, antennas 4 m up,
    omnidirectional). Nothing was measured.</p>
  <p class="assume"><b>Assumption:</b> the register's position for each station is where its antenna stands, 4 m above
    the ground, as the app models it.</p>

  <h2>The bowl</h2>
  <div class="row map">
    <figure>{svg_map(grid, geo, rows)}
      <figcaption><b>Figure 1.</b> The Tweed caldera, the ring of ranges round Wollumbin. Lines: modelled hops, solid where
        the record has them, dashed where it does not. Dots: field stations, squares: repeaters, coloured by bad share
        (blue under 2%, red 20% or more). The 3-D model shows the same in relief.</figcaption>
    </figure>
    <div>
      <p class="legend"><span><i style="background:#2e7d32"></i>15 dB or more</span><span><i style="background:#e0a100"></i>6–15 dB</span>
        <span><i style="background:#c62828"></i>under 6 dB</span></p>
      <p>Tyalgum sits on the floor of the bowl; Limpinwood, 5.9 km north, on the same floor by the register. Between them
        and every hilltop the copies go on to, the model finds a ridge.</p>
      <p>On the model, Limpinwood could hear only {len(hear)} stations at 0 dB or more: Tyalgum ({db(t_l['db'])} dB,
        {pct(ty['bad'], ty['copies'], 0)} bad) and Chillingham ({db(chill[0][3]) if chill else '–'} dB,
        {pct(rows['chillingham']['bad'], rows['chillingham']['copies'], 1)} bad), which its pass ranges leave out.
        Eungella, also on its range, is {db(e_l['db'])} dB, so it more likely reaches Hartigans Hill ({db(lk[('eungella_oxley_rive', hh)]['db'])} dB).</p>
      <p>Tyalgum's addresses are on Limpinwood's, Chincogan's and Goonellabah's ranges, not Hartigans Hill's. On that
        record its copies leave Limpinwood for Chincogan ({db(l_c['db'])} dB) and reach Tallai at {db(c_t['db'])} dB.
        Hartigans Hill would hear Tyalgum at {db(t_h['db'])} dB and Tallai at {db(h_t['db'])} dB, but is not recorded as
        passing it. Our data capture receives Tyalgum's copies all the same, so the record or the model is off somewhere.</p>
    </div>
  </div>
</section>'''

    p2 = f'''
<section class="sheet">
  <h2>Terrain in the way</h2>
  <div class="two">
    <figure>{svg_profile(t_l, 'Tyalgum Bridge → Limpinwood, 5.9 km')}</figure>
    <figure>{svg_profile(l_h, 'Limpinwood → Hartigans Hill, 17.1 km')}</figure>
  </div>
  <p class="small"><b>Figure 2.</b> The ground along the two hops (brown, earth curve added), the line of sight between
    4 m antennas (blue line) and the first Fresnel zone round it (blue band). Red under the axis: where the ground is above
    the line. Dashed: the worst point.</p>
  <table class="tally lk">
    <thead><tr><th>Hop</th><th>km</th><th>Fade margin, dB</th><th>On record</th><th>Ground above the line</th>
      <th>Clearance, 4 m / 15 m masts</th></tr></thead>
    <tbody>
      {lrow(t_l, 'Tyalgum\'s first hop')}
      {lrow(t_h, 'not on Hartigans Hill\'s range')}
      {lrow(l_h, 'Limpinwood\'s recorded feed')}
      {lrow(l_c, 'Tyalgum\'s way on, by the record')}
      {lrow(c_t)}
      {lrow(h_t)}
    </tbody>
    <caption>The first three are Tyalgum's first hop, the hop to Hartigans Hill it is not recorded on, and Limpinwood's
      recorded feed; the fourth is Tyalgum's way on by the record. Fade margin: the app's model. Clearance: the least room
      between the line and the ground in Fresnel-zone radii (1 clear, 0.6 the usual rule, below 0 blocked); geometry only.
      A 15 m mast hardly changes it: the ridges stand 95 m and more above the lines.</caption>
  </table>
  <p><b>Reflections and adding up.</b> With 4 m antennas only {len(ex_tl)} patches of ground (each about 250 m across)
    can be seen from both Tyalgum and Limpinwood, and {len(ex_lh)} from both Limpinwood and Hartigans Hill; none faces both
    like a mirror, so a reflected copy would be scattered, weaker than a clean bounce. Its way is {ex_tl[0] / 1000:.1f}–{ex_tl[-1] / 1000:.1f}
    km longer on the first hop, so it arrives {us(ex_tl[0]):.0f}–{us(ex_tl[-1]):.0f} µs late, under 1% of a bit
    ({bit_us / 1000:.1f} ms): it cannot smear one bit into the next, but it can change the strength of the whole signal. The
    wave is 1.98 m long, so about 1 m more or less on the reflected way turns adding into cancelling; slow changes in the air
    over a valley could do that.</p>
  <p class="assume"><b>Assumption:</b> reflections come off the ground on the ~250 m grid; trees and finer ground are left out.</p>

  <h2>Where Limpinwood stands changes the answer</h2>
  <table class="tally">
    <thead><tr><th>Limpinwood stood at</th><th>Tyalgum → it</th><th>Eungella → it</th><th>It → Hartigans Hill</th>
      <th>→ Chincogan</th><th>→ Duranbah</th><th>→ Tallai AL</th></tr></thead>
    <tbody>
      {wrow(f'Register, {t_l["ground_to"]} m', R)}
      {wrow('Spur 1.0 km N, 247 m', S)}
      {wrow('Ridge 1.8 km NE, 576 m', G)}
    </tbody>
    <caption>The app's best repeater finder run three times, Limpinwood moved and nothing else (link_model.mjs --move).
      The two other points are simply the highest ground within 1 and 2 km; neither is known to be the site. Fade margins
      in dB.</caption>
  </table>
  <p>Moved a kilometre or two, Limpinwood's hops swing by 20–40 dB, some better, some worse: in a bowl like this the figures
    hang on exactly where an antenna stands. "Bald Mountain" suggests a summit, which the register's point is not.</p>

  <h2>How a fade could flip bits</h2>
  <figure>{svg_frame(tb)}
    <figcaption><b>Figure 3.</b> A legacy ALERT Binary frame in time: four bytes, each a start bit (st), six data bits, two
      marker bits (m) and a stop bit (sp), 133 ms in all. Bars: how often each value bit is set to 1 in Tyalgum's
      {nf(tb['n'])} bad copies where the clean value has it at 0, 15 October – 7 December.</figcaption>
  </figure>
  <p>A receiver turns the two tones back into bits. If the signal fades below what it needs partway through a frame, the
    repository's notes (<code>alert2.js</code>) say the line falls back to the mark, read as 1, so every later bit reads 1
    and the later a bit is sent, the more often it is hit: the rise from D5 to D10. A drop in bytes 1–2 spoils their 0 1
    markers, and our own decoder (<code>alert-dsp.js</code>) throws such frames away; bytes 3–4 carry 1 1, which a
    drop leaves intact. A receiver that checks the same way would let damaged values through and keep damaged addresses
    out (not confirmed for the field radios). Of Tyalgum's {nf(tb['only1'])} bad copies that only gain 1s,
    {pct(tb['tail'], 1)} are a clean start then 1s to the end ({pct(tb['tail_chance'], 1)} by chance) and
    {pct(tb['kinds']['dip'], tb['only1'])} a run of 1s that stops (the signal back in time); {pct(tb['kinds']['clears'], tb['n'])}
    of all its bad copies also lose 1s, which a drop to the mark would not give. The clean start ends
    {pct(tb['cut_byte4'], 1)} in byte 4, the rest in byte 3, over {cut_spread} of the 11 value bits.</p>
  <p class="assume"><b>Assumption:</b> the radios at Tyalgum, Limpinwood and Tallai fall back to the mark as a signal
    fades, as the repository's notes describe an ordinary receiver of this kind doing. Not confirmed for this equipment.</p>
</section>'''

    t_score = [
        ('Inside Limpinwood: receiving and relaying', 'only relayed copies pass it', 2, '—', 0, 'yes', 1),
        ('Hop Tyalgum → Limpinwood', 'only Tyalgum\'s copies', 2, db(t_l['db']), 1, '—', 0),
        ('Hop Limpinwood → Chincogan', 'Tyalgum\'s only recorded way on', 1, db(l_c['db']), 2, '—', 0),
        ('Tyalgum Bridge\'s own radio', 'only Tyalgum\'s copies', 2, '—', 0, 'yes', 1),
        ('Hop Chincogan → Tallai AL', 'shared with Chincogan\'s cleaner stations', 0, db(c_t['db']), 2, '—', 0),
        ('Limpinwood\'s transmitter', f'also sends its own sensors, {pct(lp["bad"], lp["copies"], 1)} bad', 0, '—', 0, '—', 0),
    ]
    t_score.sort(key=lambda r: -(r[2] + r[4] + r[6]))

    p3 = f'''
<section class="sheet">
  <h2>Where along the way the damage could be made</h2>
  <table class="tally places">
    <thead><tr><th>#</th><th>Place</th><th>Score</th><th>Whose copies pass it</th><th>Hop, dB</th><th>Could repeat a copy</th></tr></thead>
    <tbody>
      {"".join(f'<tr{" class=hl" if i == 0 else ""}><td>{i + 1}</td><td class="nt">{esc(p)}</td><td>{a + b + c}</td>'
               f'<td class="nt" style="text-align:left">{esc(who)}</td><td>{h}</td><td>{rep}</td></tr>'
               for i, (p, who, a, h, b, rep, c) in enumerate(t_score))}
    </tbody>
    <caption>Score: whose copies (only Tyalgum's 2, its only way 1, shared with cleaner 0) + hop (under 0 dB 2, under
      10 dB 1) + could send a copy twice, as in Tyalgum's {nf(ty['long'])} {term("repeats", T("Repeating transmission"))} (1).
      A guide to where attention could go first, not a measure of cause.</caption>
  </table>

  <h2>Possible causes, ranked by how well the data supports them</h2>
  <table class="tally rank">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup>
    <thead><tr><th>Possibility</th><th>For</th><th>Against</th><th>What would tell it apart</th></tr></thead>
    <tbody>
      <tr><td>1. Fades from the hills on the hops either side of Limpinwood (on the air)</td>
        <td>Every hop on Tyalgum's recorded way is blocked on the model ({db(t_l['db'])}, {db(l_c['db'])}, {db(c_t['db'])} dB).
          The damage fits a signal lost partway through a frame, at a point that moves about (Figure 3).</td>
        <td>No time-of-day pattern (04). Limpinwood's position is uncertain. A fade makes no repeats, and
          {pct(tb['kinds']['clears'], tb['n'])} of bad copies also lose 1s.</td>
        <td>Limpinwood's true position and mast, and the model run again; a signal-level log near it; an
          {term("attenuator test", T("Attenuator test"))} from Tyalgum.</td></tr>
      <tr><td>2. A fault in how Limpinwood receives and relays (inside the repeater)</td>
        <td>On the model only Tyalgum's copies reach that stage. Its own sensors, sent by the same transmitter but never
          received, are {pct(lp['bad'], lp['copies'], 1)} bad. Resending a copy would fit the repeats (not confirmed).</td>
        <td>A fault fixed in time, like a transmitter dropping early, would tend to cut at one place; the cut moves. How it
          relays is not confirmed.</td>
        <td>The same frame recorded going into and out of Limpinwood: damage in the input is on the air, damage only in
          the output is inside.</td></tr>
      <tr><td>3. Tyalgum Bridge's own radio</td>
        <td>Only Tyalgum is this bad, on all three addresses (04).</td>
        <td>Our data capture hears no level or frequency for this hop, so can't test it.</td>
        <td>A recording at Tyalgum: are its frames whole as sent? A frequency and power check.</td></tr>
      <tr><td>4. Limpinwood's transmitter or its way on</td>
        <td>Its recorded ways on are weak ({db(l_h['db'])}, {db(l_c['db'])} dB).</td>
        <td>Its own sensors share the transmitter and are mostly clean (but can also go by Hartigans Hill).</td>
        <td>Which repeater carries Tyalgum's copies to Tallai AL; an export of the Bureau's own record with each copy's receive path.</td></tr>
      <tr><td>5. Two transmitters at once</td>
        <td>Repeats put several copies in the air; a stronger carrier arriving late would take a frame over.</td>
        <td>A taken-over frame would carry the other's tones, 0s and 1s alike. How these repeaters wait for a clear channel
          is not confirmed.</td>
        <td>A recording on 151.5 MHz near Limpinwood during a repeat.</td></tr>
    </tbody>
  </table>

  <div class="two">
    <div>
      <h2>Assumptions</h2>
      <p class="assume small"><b>Assumption:</b> each antenna stands at the register's position, 4 m up.</p>
      <p class="assume small"><b>Assumption:</b> reflections come off the ground on the ~250 m grid.</p>
      <p class="assume small"><b>Assumption:</b> the radios fall back to the mark as a signal fades.</p>
      <h2>What could be considered</h2>
      <ul class="small">
        <li>Confirming Limpinwood's position and mast height; the model could then be run again in minutes
          (<code>link_model.mjs --move</code>).</li>
        <li>A recording on 151.5 MHz near Limpinwood of a Tyalgum frame going in and its relay coming out.</li>
        <li>A few days' signal-level log there, to see whether bad copies come with dips.</li>
        <li>An attenuator test from Tyalgum through Limpinwood at the next routine visit.</li>
      </ul>
    </div>
    <div>
      <h2>Questions for the equipment owner</h2>
      <ul class="small">
        <li>Where exactly is Limpinwood's antenna, and how high is its mast?</li>
        <li>Does it decode each frame and send a fresh one, or pass the sound straight on? Does it check the markers?</li>
        <li>As a signal fades mid-frame, does its receiver's output fall to the mark (1s)?</li>
        <li>How long does its transmitter take to settle on frequency ({term("PLL", T("PLL"))}) after keying, and how long
          does it hold the carrier after the last bit?</li>
        <li>Can it relay one copy twice? Does Hartigans Hill now pass 3467–3469?</li>
      </ul>

    </div>
  </div>

  <footer class="small">
    <p>Method: copies, shares and bits from investigation 04's data and rule (public agent API, 6 Nov – 7 Dec 2026; Tyalgum from
      15 Oct). Fade margins: the app's best repeater finder (Longley–Rice, ~30 m terrain, 4 m antennas), 7 Dec, and with
      Limpinwood moved. Geometry on the same tiles, 151.5 MHz, k = 4/3. Frame: <code>alert-dsp.js</code>, <code>alert2.js</code>.
      Files: <code>data/investigations/2026-12-limpinwood-repeater/</code>, <code>tools/investigations/limpinwood_repeater*</code>.</p>
    <div class="words"><p><b>Words used here.</b></p>{"".join(f"<p><b>{esc(k)}</b> {esc(v)}</p>" for k, v in WORDS)}</div>
  </footer>
</section>'''

    desc = ('From the radio links: whether the hills round the Tweed caldera, or the Limpinwood repeater itself, could be '
            f'damaging Tyalgum Bridge\'s readings ({pct(ty["bad"], ty["copies"], 0)} bad). Modelled only, with a 3-D model.')
    page = f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Limpinwood repeater — Flood-Net investigation 05</title>
  <meta name="description" content="{esc(desc)}">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-limpinwood-repeater">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/limpinwood_repeater.py from the files in
       data/investigations/2026-12-limpinwood-repeater/ and 2026-12-northern-nsw-bad-data/:
       edit the script and run it again rather than this file. Self-contained: no script,
       no font, no stylesheet to fetch; three A4 pages printed. -->
  <style>{css()}</style>
</head>
<body>
<main>{tag_kinds(p1)}{tag_kinds(p2)}{tag_kinds(p3)}
</main>
</body>
</html>
'''
    facts = {'tb': tb, 'ty': ty, 'lp': lp, 'eu': eu, 'l7163': l7163, 'l7175': l7175}
    return page, grid, geo, rows, facts


def build_3d(grid, geo, rows, facts):
    tmpl = open(TEMPLATE3D, encoding='utf-8').read()
    st = {}
    for sid, r in rows.items():
        b = grid['box']
        if b['s'] <= r['lat'] <= b['n'] and b['w'] <= r['lon'] <= b['e'] and r['copies'] >= 50:
            st[sid] = {'name': r['name'], 'lat': r['lat'], 'lon': r['lon'], 'rep': r['repeater'] == 'True',
                       'share': round(r['share'], 4)}
    st['tallai_al'] = {'name': 'Tallai AL', 'lat': -28.065844, 'lon': 153.313393, 'rep': True, 'share': None}
    h16 = struct.pack(f'<{len(grid["h"])}h', *grid['h'])
    data = {
        'box': grid['box'], 'step': grid['step'], 'nx': grid['nx'], 'ny': grid['ny'],
        'h': base64.b64encode(h16).decode(),
        'stations': st,
        'links': [{k: v for k, v in x.items()} for x in geo['links']],
        'tyalgum': {'set1': [facts['tb']['set1'][i] for i in range(11)], 'n': facts['tb']['n'],
                    'tail': round(facts['tb']['tail'], 3), 'tail_chance': round(facts['tb']['tail_chance'], 3),
                    'share': round(facts['ty']['share'], 3), 'long': facts['ty']['long']},
        'limp_own': {'share': round(facts['lp']['share'], 3)},
    }
    blob = json.dumps(data, separators=(',', ':'))
    return tmpl.replace('/*DATA*/null', blob)


def main():
    page, grid, geo, rows, facts = build()
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(page)
    print('wrote', os.path.relpath(OUT, ROOT))
    if os.path.exists(TEMPLATE3D):
        os.makedirs(os.path.dirname(OUT3D), exist_ok=True)
        with open(OUT3D, 'w', encoding='utf-8', newline='\n') as f:
            f.write(build_3d(grid, geo, rows, facts))
        print('wrote', os.path.relpath(OUT3D, ROOT))


if __name__ == '__main__':
    main()
