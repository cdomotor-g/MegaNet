#!/usr/bin/env python3
"""Flood-Net investigation 06: is anything else on the air near the northern NSW repeaters?

    python tools/investigations/northern_nsw_rf_changes_fetch.py   # the register extract (once)
    python tools/investigations/northern_nsw_rf_changes.py         # this page
    node tools/investigations/pdf.mjs 06                           # its PDF

Reads data/investigations/2026-12-northern-nsw-rf-changes/register_area.json (the RF Changes tab's
pipeline, tools/acma_fetch.py and tools/acma_diff.py, run on the committed ACMA subset with the NSW
repeaters set to 151.5 MHz) and investigation 04's area summary for each station's bad share. Writes
investigations/2026-12-northern-nsw-rf-changes.html. Nothing here is measured: the register lists
what is licensed, not what is on the air.
"""

import csv
import datetime as dt
import html
import json
import math
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D4 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
D6 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-rf-changes')
OUT = os.path.join(ROOT, 'investigations', '2026-12-northern-nsw-rf-changes.html')
PDF = 'pdf/floodnet-investigation-06-northern-nsw-rf-changes.pdf'
CSS_FROM = os.path.join(ROOT, 'investigations', '2026-11-hillcrest-wine-glass.html')

ONSET = dt.date(2025, 10, 28)      # the change the owner reports
ONSET_ALT = dt.date(2026, 10, 28)  # the same day a year on, in case
WIN = 90                           # days either side
CH = 151.5                         # MHz
NEAR_MHZ = 0.5                     # "near the channel"
BUREAU = 'BUREAU OF METEOROLOGY'

SHORT = {
    'limpinwood_bald_mountain': 'Limpinwood', 'numinbah': 'Numinbah', 'kunghur_the_junction': 'Kunghur',
    'murwillumbah_hartigans_hill': 'Hartigans Hill', 'burringbar_reservo': 'Burringbar Reservoir',
    'mullumbimby_chincoga': 'Chincogan', 'tweed_heads_duranba': 'Duranbah', 'dunoon': 'Dunoon',
    'coopers_shoot_repeat': 'Coopers Shoot', 'goonellabah_wyreem': 'Goonellabah', 'tuckombil': 'Tuckombil',
    'tallai_al': 'Tallai AL', 'tallebudgera_ck_rd_al': 'Tallebudgera Ck Rd AL', 'tomewin_al': 'Tomewin AL',
    'lower_springbrook_al': 'Lower Springbrook AL', 'o_reillys_al': "O'Reillys AL", 'molendinar_al': 'Molendinar AL',
    'mt_tamborine_al': 'Mt Tamborine AL', 'laheys_lookout_al': 'Laheys Lookout AL',
}
KIND = {
    'field': ['Tyalgum Bridge', 'Tyalgum Creek', 'Boat Harbour', 'Eungella', 'Doon Doon', 'Uki'],
    'repeater': sorted(SHORT.values(), key=len, reverse=True) + ['Tallai', 'Molendinar'],
}


def esc(s):
    return html.escape(str(s), quote=True)


def nf(n):
    return f'{n:,}'


def pct(a, b, d=0):
    return f'{100 * a / b:.{d}f}%' if b else '–'


def mhz(f):
    s = f'{f:.4f}'.rstrip('0')
    return s + '0' if s.endswith('.') else s


def day(s):
    d = dt.date.fromisoformat(s) if isinstance(s, str) else s
    return f'{d.day} {d:%b %Y}'


def term(text, meaning):
    return f'<span class="term" title="{esc(meaning)}">{esc(text)}</span>'


def hav(a, b, c, d):
    p = math.pi / 180
    x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))


def bearing(a, b, c, d):
    p = math.pi / 180
    y = math.sin((d - b) * p) * math.cos(c * p)
    x = math.cos(a * p) * math.sin(c * p) - math.sin(a * p) * math.cos(c * p) * math.cos((d - b) * p)
    return (math.atan2(y, x) / p) % 360


def who(c):
    c = c or '?'
    fix = {'BUREAU OF METEOROLOGY': 'the Bureau', 'Bureau of Meteorology': 'the Bureau',
           'Queensland Bulk Water Supply Authority': 'Seqwater', 'ST. JOHN AMBULANCE AUSTRALIA INCORPORATED': 'St John Ambulance',
           'Director Defence Spectrum Office': 'Defence', 'Department of Defence': 'Defence',
           'Telstra - Commercial Engineering': 'Telstra', 'TELSTRA LIMITED': 'Telstra', 'Telco Authority (HGSA)': 'NSW Telco Authority',
           'NSW RURAL FIRE SERVICE': 'NSW Rural Fire Service', 'KOMET NETWORKS PTY LIMITED': 'Komet Networks',
           'Optus Mobile Pty Limited': 'Optus'}
    if c in fix:
        return fix[c]
    for k, v in fix.items():
        if c.upper().startswith(k.upper()[:18]):
            return v
    return c if len(c) <= 30 else c[:28].rstrip() + '…'


WORDS = [
    ('Register', "ACMA's Register of Radiocommunications Licences: every licensed transmitter, its frequency, power, place "
                 'and the date it was authorised.'),
    ('Authorised', 'The date ACMA authorised a transmitter: the latest it could have started, not the day it did.'),
    ('Snapshot', "A copy of the register kept by Flood-Net. The register shows only what exists today, so a removal or a "
                 'change shows only between two copies; the first was kept on 23 Jul 2026.'),
    ('Co-channel', 'Another transmitter on the same frequency, 151.5 MHz here.'),
    ('Near the channel', f'Within {NEAR_MHZ} MHz of 151.5 MHz, close enough that a receiver may hear some of it.'),
    ('Co-sited', 'On the same mast or within 250 m: a strong signal close by can deafen a receiver on another frequency '
                 '(desensitise it).'),
    ('IMD', 'Intermodulation: two strong signals mixing in a receiver or a rusty joint and making a third frequency, '
            'here checked for products landing on 151.5 MHz.'),
    ('Coincidence score', "The RF Changes tab's rank: how close and how strong a licence is, times how near its date is "
                          'to the change (falling to 0 at the window edge), times 1.5 when co-sited.'),
    ('Pass range', 'The block of station addresses a repeater is set to relay. Not on the register.'),
    ('Bad share', "The part of a station's copies 16 counts or more from the clean value (investigation 04)."),
    ('EIRP', 'Effective radiated power: the transmitter power with the antenna gain added, in watts.'),
]
W = dict(WORDS)
T = lambda k: W[k]  # noqa: E731


# ── data ────────────────────────────────────────────────────────────────────────

def load():
    d = json.load(open(os.path.join(D6, 'register_area.json'), encoding='utf-8'))
    area = {r['station_id']: r for r in csv.DictReader(open(os.path.join(D4, 'area_summary.csv'), encoding='utf-8'))}
    return d, area


def in_win(date, centre, win=WIN):
    return bool(date) and abs((dt.date.fromisoformat(date) - centre).days) <= win


def band_pts(f):
    off = abs(f - CH)
    return 3 if off < 0.00625 else 2 if off <= NEAR_MHZ else 1 if 148 <= f <= 155 else 0


def dist_pts(km):
    return 3 if km <= 0.25 else 2 if km <= 5 else 1 if km <= 25 else 0


def date_pts(date):
    return 2 if in_win(date, ONSET) else 1 if in_win(date, ONSET_ALT) else 0


def candidates(d):
    """Transmitters that are not simply the Bureau's own 151.5 MHz network, grouped by licensee and site."""
    anc = d['anchors']
    groups = {}

    def add(client, site, lat, lon, f, eirp, auth, lic):
        if client.upper().startswith(BUREAU) and (abs(f - CH) < 0.001 or not date_pts(auth)):
            return   # the Bureau's own network, unless new near either date
        km, near = min((hav(lat, lon, a['lat'], a['lon']), a['id']) for a in anc)
        k = (who(client), site, band_pts(f) > 0)
        g = groups.setdefault(k, {'who': who(client), 'site': site, 'f': set(), 'eirp': 0, 'auth': set(),
                                  'km': km, 'near': near, 'lic': set(), 'pos': (lat, lon)})
        g['f'].add(round(f, 4))
        g['eirp'] = max(g['eirp'], eirp or 0)
        g['auth'].add(auth)
        g['lic'].add(lic)

    for v in d['vhf']:
        if abs(v['f_mhz'] - CH) <= NEAR_MHZ or (v['nearest_km'] <= 1 and v['nearest'] in SHORT):
            add(v['client'], v['site_name'], v['lat'], v['lon'], v['f_mhz'], v['eirp_w'], v['auth'], v['lic'])
    for v in d['near']:
        if v['nearest_km'] <= 0.25 and (date_pts(v['auth']) or v['f_mhz'] < 300):
            add(v['client'], v['site_name'], v['lat'], v['lon'], v['f_mhz'], v['eirp_w'], v['auth'], v['lic'])
    sites = {}
    for e in d['events']:                      # co-sited at the Queensland repeaters, near either date
        h = min(e['hits'], key=lambda h: h['km'])
        if h['mech'] == 'cosite_desense' and h['id'] not in sites and date_pts(e['date']):
            a = next(a for a in anc if a['id'] == h['id'])
            add(e['client'], e['site_name'], a['lat'], a['lon'], e['f_mhz'], e['eirp_w'], e['date'], e['lic'])
    # the same licensee on the same frequencies at two sites under 1 km apart: one row
    merged = []
    for g in sorted(groups.values(), key=lambda g: g['km']):
        twin = next((m for m in merged if m['who'] == g['who'] and m['f'] == g['f']
                     and hav(*m['pos'], *g['pos']) < 1), None)
        if twin:
            twin['site'] += ' (and 1 more site)' if '(and' not in twin['site'] else ''
            twin['auth'] |= g['auth']
            twin['lic'] |= g['lic']
        else:
            merged.append(g)
    out = []
    for g in merged:
        fs = sorted(g['f'])
        best_f = min(fs, key=lambda f: abs(f - CH))
        best_auth = max(g['auth'], key=date_pts)
        g['score'] = band_pts(best_f) + dist_pts(g['km']) + date_pts(best_auth)
        g['bp'], g['dp'], g['tp'] = band_pts(best_f), dist_pts(g['km']), date_pts(best_auth)
        g['fs'], g['best_f'], g['best_auth'] = fs, best_f, best_auth
        out.append(g)
    out.sort(key=lambda g: (-g['score'], abs(g['best_f'] - CH), g['km']))
    return out


def repeaters(d, area, cands):
    rows = []
    for a in d['anchors']:
        if a['side'] != 'NSW' and a['id'] != 'tallai_al':
            continue
        near = [c for c in cands if c['bp'] >= 2 and hav(a['lat'], a['lon'], *pos(d, c)) <= 10]
        nearest = min(near, key=lambda c: hav(a['lat'], a['lon'], *pos(d, c)), default=None)
        nkm = hav(a['lat'], a['lon'], *pos(d, nearest)) if nearest else None
        cos = [e for e in d['events'] if any(h['id'] == a['id'] and h['mech'] == 'cosite_desense' for h in e['hits'])]
        cos_win = [e for e in cos if in_win(e['date'], ONSET)]
        snap = [c for p in d['changes'] for c in p['changes'] if c['anchor'] == a['id']]
        snap_in = [c for c in snap if c['f_mhz'] and 148 <= c['f_mhz'] <= 155]
        share = a['bad'] / a['copies'] if a['copies'] else None
        pts = ((3 if nkm is not None and nkm <= 0.25 else 2 if nearest else 0) + (1 if cos_win else 0)
               + (1 if snap_in else 0) + (1 if share is not None and share >= 0.10 else 0))
        rows.append({'a': a, 'share': share, 'nearest': nearest, 'nkm': nkm, 'cos': cos, 'cos_win': cos_win,
                     'snap': snap, 'snap_in': snap_in, 'pts': pts})
    rows.sort(key=lambda r: (-r['pts'], -(r['share'] or 0)))
    return rows


_POS = {}


def pos(d, c):
    """A candidate group's position: the first VHF/near row or anchor that names its site."""
    key = (c['who'], c['site'])
    if key not in _POS:
        for v in d['vhf'] + d['near']:
            if who(v['client']) == c['who'] and v['site_name'] == c['site']:
                _POS[key] = (v['lat'], v['lon'])
                break
        else:
            a = next(a for a in d['anchors'] if a['id'] == c['near'])
            _POS[key] = (a['lat'], a['lon'])
    return _POS[key]


# ── figures ─────────────────────────────────────────────────────────────────────

def svg_timeline(d):
    """Register entries touching the area by month authorised, Jan 2025 – Dec 2026."""
    months = [(y, m) for y in (2025, 2026) for m in range(1, 13)]
    cos, inb = [0] * 24, [0] * 24
    seen = set()
    for e in d['events']:
        if not e['date'] or e['date'] < '2025-01':
            continue
        k = (e['lic'], e['site_id'], e['f_mhz'])
        if k in seen:
            continue
        seen.add(k)
        i = (int(e['date'][:4]) - 2025) * 12 + int(e['date'][5:7]) - 1
        if any(h['mech'] != 'cosite_desense' for h in e['hits']):
            inb[i] += 1
        else:
            cos[i] += 1
    w, h, l, t, b = 720, 112, 30, 14, 30
    pw, ph = w - l - 8, h - t - b
    top = max(c + i for c, i in zip(cos, inb))
    top = int(math.ceil(top / 10.0)) * 10
    bw = pw / 24
    y = lambda v: t + ph - ph * v / top  # noqa: E731
    out = [f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="Register entries near the repeaters by month">']
    for v in range(0, top + 1, max(10, top // 4 // 10 * 10)):
        out.append(f'<line class="grid" x1="{l}" x2="{w - 8}" y1="{y(v):.1f}" y2="{y(v):.1f}"/>'
                   f'<text class="tick" x="{l - 4}" y="{y(v) + 3:.1f}" text-anchor="end">{v}</text>')
    for i, (yy, mm) in enumerate(months):
        x = l + i * bw + 1.5
        if cos[i]:
            out.append(f'<rect class="bar cmp" x="{x:.1f}" y="{y(cos[i]):.1f}" width="{bw - 3:.1f}" height="{y(0) - y(cos[i]):.1f}"/>')
        if inb[i]:
            out.append(f'<rect class="bar tw" x="{x:.1f}" y="{y(cos[i] + inb[i]):.1f}" width="{bw - 3:.1f}" '
                       f'height="{y(cos[i]) - y(cos[i] + inb[i]):.1f}"/>')
        if mm in (1, 4, 7, 10):
            lab = dt.date(yy, mm, 1).strftime('%b') + (f' {yy}' if mm == 1 else '')
            out.append(f'<text class="tick" x="{x + bw / 2:.1f}" y="{h - b + 12}" text-anchor="middle">{lab}</text>')

    def mark(date, label, cls='mark'):
        x = l + ((date.year - 2025) * 12 + date.month - 1 + (date.day - 1) / 31) * bw
        return (f'<line class="{cls}" x1="{x:.1f}" x2="{x:.1f}" y1="{t - 4}" y2="{y(0):.1f}"/>'
                f'<text class="note" x="{x + 3:.1f}" y="{t + 4}">{label}</text>')
    for on in (ONSET, ONSET_ALT):
        a, z = on - dt.timedelta(days=WIN), on + dt.timedelta(days=WIN)
        xa = l + ((a.year - 2025) * 12 + a.month - 1 + (a.day - 1) / 31) * bw
        xz = l + ((z.year - 2025) * 12 + z.month - 1 + (z.day - 1) / 31) * bw
        out.insert(1, f'<rect class="quiet" x="{xa:.1f}" y="{t}" width="{xz - xa:.1f}" height="{ph}"/>')
    out.append(mark(ONSET, '28 Oct 2025'))
    out.append(mark(ONSET_ALT, '28 Oct 2026'))
    out.append(mark(dt.date(2026, 7, 23), 'first snapshot'))
    out.append(f'<line class="axis" x1="{l}" x2="{w - 8}" y1="{y(0):.1f}" y2="{y(0):.1f}"/>')
    lx = l + 4
    out.append(f'<rect class="bar cmp" x="{lx}" y="{h - 11}" width="10" height="8"/><text class="key" x="{lx + 14}" y="{h - 3}">'
               'co-sited, another band</text>'
               f'<rect class="bar tw" x="{lx + 150}" y="{h - 11}" width="10" height="8"/><text class="key" x="{lx + 164}" '
               f'y="{h - 3}">on or near 151.5 MHz, or mixing onto it</text>'
               f'<rect class="quiet" x="{lx + 400}" y="{h - 11}" width="10" height="8"/><text class="key" x="{lx + 414}" '
               f'y="{h - 3}">±{WIN} days</text>')
    out.append('</svg>')
    return '\n'.join(out), sum(cos), sum(inb)


def svg_map(d, cands, area):
    box = (153.05, 153.62, -28.86, -27.94)     # w, e, s, n
    w = 330
    kx = math.cos(math.radians(28.4))
    h = int(w * (box[3] - box[2]) / ((box[1] - box[0]) * kx))
    X = lambda lo: (lo - box[0]) / (box[1] - box[0]) * w  # noqa: E731
    Y = lambda la: (box[3] - la) / (box[3] - box[2]) * h  # noqa: E731
    out = [f'<svg class="fig" viewBox="0 0 {w} {h}" role="img" aria-label="Map of the repeaters and other transmitters">',
           f'<rect x="0" y="0" width="{w}" height="{h}" fill="var(--panel)" stroke="var(--line)"/>']
    for la in (-28.0, -28.2, -28.4, -28.6, -28.8):
        out.append(f'<line class="grid" x1="0" x2="{w}" y1="{Y(la):.1f}" y2="{Y(la):.1f}"/>'
                   f'<text class="tick" x="2" y="{Y(la) - 2:.1f}">{-la:.1f}°S</text>')
    # NSW–Queensland border, roughly, along the range tops
    border = [(153.05, -28.25), (153.13, -28.26), (153.17, -28.24), (153.22, -28.23), (153.26, -28.22),
              (153.32, -28.24), (153.37, -28.22), (153.42, -28.20), (153.47, -28.18), (153.55, -28.165)]
    out.append('<polyline fill="none" stroke="var(--axis)" stroke-dasharray="5 3" points="'
               + ' '.join(f'{X(lo):.1f},{Y(la):.1f}' for lo, la in border) + '"/>')
    out.append(f'<text class="note" x="{X(153.08):.1f}" y="{Y(-28.215):.1f}">QLD</text>'
               f'<text class="note" x="{X(153.08):.1f}" y="{Y(-28.29):.1f}">NSW</text>')
    # the Bureau's own 151.5 MHz licences
    for v in d['vhf']:
        if v['client'].upper().startswith(BUREAU) and abs(v['f_mhz'] - CH) < 0.001:
            out.append(f'<circle cx="{X(v["lon"]):.1f}" cy="{Y(v["lat"]):.1f}" r="2.2" fill="var(--muted)"/>')
    # Limpinwood: Flood-Net's point to the register's Bald Mountain site
    bm = next(v for v in d['vhf'] if v['site_name'].startswith('Met Bureau Site BALD MOUNTAIN'))
    lp = next(a for a in d['anchors'] if a['id'] == 'limpinwood_bald_mountain')
    out.append(f'<line x1="{X(lp["lon"]):.1f}" y1="{Y(lp["lat"]):.1f}" x2="{X(bm["lon"]):.1f}" y2="{Y(bm["lat"]):.1f}" '
               'stroke="var(--ink-2)" stroke-width="1.2"/>')
    # other transmitters near the channel
    for c in cands:
        if c['bp'] >= 2:
            la, lo = pos(d, c)
            if box[2] < la < box[3] and box[0] < lo < box[1]:
                x, y = X(lo), Y(la)
                out.append(f'<path d="M{x:.1f},{y - 4.5:.1f} L{x + 4:.1f},{y + 3:.1f} L{x - 4:.1f},{y + 3:.1f} Z" '
                           'fill="var(--s2)" stroke="#fff" stroke-width=".6"/>')
    for a in d['anchors']:
        if not (box[2] < a['lat'] < box[3] and box[0] < a['lon'] < box[1]):
            continue
        sh = a['bad'] / a['copies'] if a['copies'] else None
        col = '#9e9e9e' if sh is None else '#c62828' if sh >= .2 else '#ef6c00' if sh >= .1 else '#e0a100' if sh >= .02 else '#2a78d6'
        x, y = X(a['lon']), Y(a['lat'])
        out.append(f'<rect x="{x - 4:.1f}" y="{y - 4:.1f}" width="8" height="8" fill="{col}" stroke="#fff" stroke-width=".8"/>')
        lab = SHORT[a['id']].replace(' AL', '')
        anchor, dx = (('end', -6) if (a['lon'] > 153.45 and a['id'] != 'tuckombil') or a['id'] in ('limpinwood_bald_mountain', 'goonellabah_wyreem')
                      else ('start', 6))
        out.append(f'<text class="key" style="font-size:9px" x="{x + dx:.1f}" y="{y + 3:.1f}" text-anchor="{anchor}">{esc(lab)}</text>')
    for name in ('Tyalgum Bridge', 'Boat Harbour'):
        r = next(r for r in area.values() if r['name'].startswith(name))
        x, y = X(float(r['lon'])), Y(float(r['lat']))
        sh = int(r['bad']) / int(r['copies'])
        col = '#c62828' if sh >= .2 else '#ef6c00'
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3.6" fill="{col}" stroke="#fff" stroke-width=".8"/>'
                   f'<text class="key" style="font-size:9px" x="{x + 6:.1f}" y="{y + 3:.1f}">{name}</text>')
    out.append('</svg>')
    return '\n'.join(out)


# ── page ────────────────────────────────────────────────────────────────────────

_KIND_OF = {n: k for k, ns in KIND.items() for n in ns}
_NAME_RE = re.compile(r"\b(" + "|".join(re.escape(n) for n in sorted(_KIND_OF, key=len, reverse=True))
                      + r")((?:'s)?)(?![\w\[])")
_SKIP_RE = re.compile(r'(<svg.*?</svg>|<h1.*?</h1>|<h2.*?</h2>|<p class="meta">.*?</p>|<span class="term"[^>]*>|<[^>]+>)', re.S)
_BLOCK = ('<p', '<li', '<td', '<th', '<caption', '<figcaption', '<dd')
_ALIAS = {'Tallai': 'Tallai AL', 'Molendinar': 'Molendinar AL'}


def tag_kinds(text):
    out, seen, skip = [], set(), False
    for part in _SKIP_RE.split(text):
        if not part:
            continue
        if part.startswith('<'):
            if part.startswith(_BLOCK):
                seen, skip = set(), bool(re.search(r'class="[^"]*nt', part))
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
    .row.map { grid-template-columns: 300px 1fr; }
    table.tally td.l, table.tally th.l { text-align: left; }
    table.reps td { white-space: nowrap; }
    table.rank td, table.rank th { text-align: left !important; vertical-align: top; }
    table.rank td:first-child { font-weight: 600; }
    table.rank col.c1 { width: 19%; } table.rank col.c2, table.rank col.c3 { width: 29%; }
    .legend { display: flex; flex-wrap: wrap; gap: .1rem .7rem; font-size: 11.5px; color: var(--ink-2); margin: .2rem 0; }
    .legend i { display: inline-block; width: 9px; height: 9px; vertical-align: middle; margin-right: .25rem; }
    @media (max-width: 620px) { .row.map { grid-template-columns: 1fr; } }
    @media print {
      table.rank, table.reps, table.cands { font-size: 7.4pt; }
      .row.map { grid-template-columns: 175px 1fr; }
      .legend { font-size: 7.4pt; }
    }
  '''


def build():
    d, area = load()
    meta = d['meta']
    cands = candidates(d)
    reps = repeaters(d, area, cands)
    tl_svg, n_cos, n_inb = svg_timeline(d)
    A = {a['id']: a for a in d['anchors']}

    def window(centre, win):
        sel = {(e['lic'], e['site_id'], e['f_mhz']): e for e in d['events'] if in_win(e['date'], centre, win)}
        inb = [e for e in sel.values() if any(h['mech'] != 'cosite_desense' for h in e['hits'])]
        return len(sel), inb
    W25 = {w: window(ONSET, w) for w in (30, 90, 180)}
    W26 = {w: window(ONSET_ALT, w) for w in (30, 90, 180)}
    def win_text(evs):
        by = {}
        for e in evs:
            by.setdefault((who(e['client']), e['date']), set()).add(mhz(e['f_mhz']))
        return '; '.join(f'{w_} {", ".join(sorted(f))} MHz, {day(t)}' for (w_, t), f in sorted(by.items(), key=lambda x: x[0][1])) or 'none'
    cos25 = sorted({(who(e['client']), e['date']) for e in d['events'] if in_win(e['date'], ONSET)
                    and all(h['mech'] == 'cosite_desense' for h in e['hits'])}, key=lambda x: x[1])

    p_07_11, p_11_12 = d['changes'][0], d['changes'][1]
    snap_in = [c for c in p_07_11['changes'] + p_11_12['changes'] if c['f_mhz'] and 148 <= c['f_mhz'] <= 165]

    ty = area['tyalgum_br_tya']
    bh = area['boat_harbour_rous_r']
    sq = next(c for c in cands if c['who'] == 'Seqwater' and c['near'] == 'tallai_al')
    gc = [c for c in cands if c['who'] == 'Gold Coast City Council' and any(abs(f - 151.825) < .001 for f in c['fs'])]
    lsb = next(c for c in cands if c['who'] == 'the Bureau' and 151.95 in c['fs'])
    sj = [c for c in cands if c['who'] == 'St John Ambulance' and 151.125 in c['fs']]
    sj_spring = min(sj, key=lambda c: hav(*pos(d, c), A['numinbah']['lat'], A['numinbah']['lon']))
    sj_num = hav(*pos(d, sj_spring), A['numinbah']['lat'], A['numinbah']['lon'])
    sj_nardi = next(c for c in sj if 'NARDI' in c['site'].upper())
    sj_kun = hav(*pos(d, sj_nardi), A['kunghur_the_junction']['lat'], A['kunghur_the_junction']['lon'])

    # Bald Mountain on the register, and where the Bureau's field licences point
    bm = next(v for v in d['vhf'] if v['site_name'].startswith('Met Bureau Site BALD MOUNTAIN'))
    lp = A['limpinwood_bald_mountain']
    hh = A['murwillumbah_hartigans_hill']
    bm_km = hav(lp['lat'], lp['lon'], bm['lat'], bm['lon'])
    bm_to_hh = bearing(bm['lat'], bm['lon'], hh['lat'], hh['lon'])
    aims = []
    for key, label in (('EUNGELLA', 'Eungella'), ('DOON DOON', 'Doon Doon'), ('UKI', 'Uki'), ('Boat Harbour', 'Boat Harbour')):
        v = next(v for v in d['vhf'] if key.upper() in v['site_name'].upper() and abs(v['f_mhz'] - CH) < .001)
        b_hh = bearing(v['lat'], v['lon'], hh['lat'], hh['lon'])
        b_lp = bearing(v['lat'], v['lon'], bm['lat'], bm['lon'])
        aims.append((label, float(v['az']), b_hh, b_lp))
    hh_fm = next(c for c in cands if c['who'] == 'a private licensee' and c['near'] == 'murwillumbah_hartigans_hill')
    hh_fm_m = 1000 * next(t['distance_km'] for t in hh['threats'] if t['client'] == 'a private licensee' and t['f_mhz'] < 100)
    hh_grn = next(c for c in cands if c['near'] == 'murwillumbah_hartigans_hill' and 148.9875 in c['fs'])

    def off(c):
        k = abs(c['best_f'] - CH) * 1000
        return 'same channel' if k < 6.25 else f'{k:.0f} kHz off' if k < 1000 else f'{k / 1000:.1f} MHz off'

    # Table 1: repeaters judged from the register
    def rep_row(i, r):
        a = r['a']
        name = SHORT[a['id']]
        share = pct(a['bad'], a['copies'], 1) if a['copies'] else 'not heard'
        n = r['nearest']
        near = (f'{esc(n["who"])}, {mhz(n["best_f"])} MHz, ' + ('co-sited' if r['nkm'] <= 0.25 else f'{r["nkm"]:.1f} km')
                if n else '–')
        ncos = len({(e['lic'], e['f_mhz']) for e in r['cos']})
        nwin = len({(e['lic'], e['f_mhz']) for e in r['cos_win']})
        return (f'<tr{" class=hl" if i == 0 else ""}><td>{i + 1}</td><td class="l nt">{esc(name)}</td><td>{share}</td>'
                f'<td class="l nt">{near}</td><td>{ncos} / {nwin}</td><td>{len(r["snap_in"])}</td><td>{r["pts"]}</td></tr>')

    # Table 2: transmitters that could come first
    top = [c for c in cands if c['bp'] >= 1 and c['score'] >= 4]
    other = [c for c in cands if c['bp'] == 0 and c['tp'] == 2]
    by_who = {}
    for c in other:
        first = min(x for x in c['auth'] if in_win(x, ONSET))
        by_who.setdefault(c['who'], {}).setdefault(SHORT[c['near']], first)
        by_who[c['who']][SHORT[c['near']]] = min(by_who[c['who']][SHORT[c['near']]], first)
    other_text = '; '.join(f"{w_} at " + ' and '.join(f'{n} ({day(t)})' for n, t in sorted(sites.items(), key=lambda x: x[1]))
                           for w_, sites in sorted(by_who.items(), key=lambda x: min(x[1].values())))

    def cand_row(i, c):
        fs = c['fs']
        f = (f'{mhz(fs[0])}' if len(fs) == 1 else f'{mhz(fs[0])}–{mhz(fs[-1])}') + ' MHz'
        when = ', '.join(day(x) for x in sorted(c['auth'])[-2:])
        if len(c['auth']) > 2:
            when = '… ' + when
        site = c['site'] if len(c['site']) <= 34 else c['site'][:32].rstrip() + '…'
        dist = 'co-sited' if c['km'] <= 0.25 else f'{c["km"]:.1f} km'
        return (f'<tr{" class=hl" if i == 0 else ""}><td>{i + 1}</td><td class="l nt">{esc(c["who"])}<br><span class="small">'
                f'{esc(site)}</span></td><td class="l">{f}<br><span class="small">{off(c)}, {c["eirp"]:g} W</span></td>'
                f'<td class="l nt">{dist}, {esc(SHORT[c["near"]])}</td><td class="l">{when}</td>'
                f'<td>{c["bp"]}+{c["dp"]}+{c["tp"]}={c["score"]}</td></tr>')

    num = A['numinbah']

    p1 = f'''
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Flood-Net</a></p>
    <!-- This page as printed, made by tools/investigations/pdf.mjs: run it again after this script. -->
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as three A4 pages">⬇ Download PDF</a>
  </div>
  <h1>Northern NSW repeaters: is anything else on the air near them?</h1>
  <p class="meta">Investigation 06 · 7 December 2026 · the eleven northern NSW repeaters, Limpinwood to Tuckombil, and the
    eight Gold Coast repeaters round Tallai AL, 151.5 MHz · follows investigations
    <a href="2026-12-northern-nsw-bad-data.html">04</a> and <a href="2026-12-limpinwood-repeater.html">05</a> ·
    <span class="pill">Open: no outside transmitter found on the register; unlicensed ones can't be ruled out</span></p>

  <div class="tldr">
    <ul>
      <li><strong>Anything new on or near 151.5 MHz around 28 Oct 2025?</strong> Not on the {term("register", T("Register"))}.
        Within {WIN} days either side, nothing was {term("authorised", T("Authorised"))} on, near or able to mix onto 151.5 MHz
        within {meta['radius_km']:.0f} km of any of the 19 repeaters. The {W25[90][0]} entries in that window are other bands on
        shared masts, the nearest in time Gold Coast City Council's UHF and microwave links at Tallai and Molendinar
        (12 Nov 2025).</li>
      <li><strong>And 28 Oct 2026, in case?</strong> Nothing near the NSW repeaters. In Queensland, near the channel: the
        Bureau's own new {mhz(lsb['best_f'])} MHz licence at Lower Springbrook ({day(lsb['best_auth'])}) and Gold Coast City
        Council's 151.825 MHz at Tallai and Molendinar ({day(min(gc[0]['auth']))}, now expired).</li>
      <li><strong>Who else is on 151.5 MHz?</strong> Round the NSW repeaters, only the Bureau (licences of 1994–2005). The
        nearest other {term("co-channel", T("Co-channel"))} user is Seqwater, at Tallai itself, authorised
        {day(min(sq['auth']))}.</li>
      <li><strong>What the register can't show:</strong> {term("pass range", T("Pass range"))} settings, faulty or unlicensed
        transmitters, and changes before Flood-Net's first {term("snapshot", T("Snapshot"))} (23 Jul 2026). So outside
        interference is not ruled out, only found unlicensed; a change to the network's own settings would leave nothing here.</li>
      <li><strong>Found on the way:</strong> the register's Bald Mountain site is {bm_km:.1f} km east of Flood-Net's Limpinwood
        point and {int(bm['elev_m']) - 101} m higher, its antenna aimed at Hartigans Hill (page 2).</li>
    </ul>
  </div>

  <h2>What was looked at</h2>
  <p>The {term("register", T("Register"))} as ACMA published it on {day(meta['source_date'])} (<code>data/acma-raw/</code>)
    and Flood-Net's snapshots of it ({', '.join(x.split(' ')[0] for x in meta['snapshots'])}), run through the RF Changes tab's own
    scripts (<code>tools/acma_fetch.py</code>, <code>acma_diff.py</code>): every transmitter within {meta['radius_km']:.0f} km of
    each repeater, checked for {term("co-channel", T("Co-channel"))}, adjacent, harmonic, {term("IMD", T("IMD"))} and
    {term("co-sited", T("Co-sited"))} trouble, dated by when it was authorised. {term("Bad shares", T("Bad share"))}: investigation
    04 (6 Nov – 7 Dec 2026). Flood-Net's copies of these stations start in October 2026, so they can't show 28 Oct 2025.</p>
  <p class="assume"><b>Assumption:</b> the eleven NSW repeaters receive and send on 151.5 MHz. Flood-Net's records leave their
    channel blank, so the RF Changes tab skips them; the 2019 pass-range record gives 151.5 MHz for six.</p>
  <p class="assume"><b>Assumption:</b> a transmitter started near the date it was authorised, which is only the latest it
    could have. Re-issuing a licence (all the Bureau's were re-issued on 28 Sep 2026) keeps the first date.</p>

  <figure>{tl_svg}
    <figcaption><b>Figure 1.</b> Register entries within {meta['radius_km']:.0f} km of the 19 repeaters that the RF Changes
      tab scores as a possible problem, by month authorised, January 2025 – December 2026 ({n_cos + n_inb} in all). Grey:
      co-sited transmitters on other bands. Orange: on or near 151.5 MHz, or two signals that could mix onto it. Shaded:
      {WIN} days either side of each date. Within 30 / 90 / 180 days of 28 Oct 2025: {' / '.join(str(W25[w][0]) for w in (30, 90, 180))}
      entries, of them near the channel {' / '.join(str(len(W25[w][1])) for w in (30, 90, 180))}
      ({esc(win_text(W25[180][1]))}). Of 28 Oct 2026: {' / '.join(str(W26[w][0]) for w in (30, 90, 180))}, near the channel
      {' / '.join(str(len(W26[w][1])) for w in (30, 90, 180))} ({esc(win_text(W26[180][1]))}).</figcaption>
  </figure>
  <h2>Repeaters that could come first, judged from the register</h2>
  <table class="tally reps">
    <thead><tr><th>#</th><th class="l">Repeater</th><th>Own bad share</th><th class="l">Nearest other transmitter near the
      channel, within 10 km</th><th>Co-sited licences: all / near 28 Oct 2025</th><th>VHF changes between snapshots</th>
      <th>Points</th></tr></thead>
    <tbody>{''.join(rep_row(i, r) for i, r in enumerate(reps))}</tbody>
    <caption>The eleven NSW repeaters and Tallai AL, where Flood-Net hears them. Points: another transmitter
      {term("near the channel", T("Near the channel"))} (not the Bureau's own 151.5 MHz) within 10 km 2, co-sited 3; a co-sited
      licence authorised within {WIN} days of 28 Oct 2025 1; a VHF change between snapshots 1; own bad share (its own
      sensors, investigation 04) 10% or more 1. A guide to where attention could go first, not a measure of cause.</caption>
  </table>
</section>'''

    p2 = f'''
<section class="sheet">
  <p>Numinbah stands out: {pct(num['bad'], num['copies'], 0)} of its own sensors' copies are bad, the most of any repeater,
    and the nearest other transmitter near the channel is St John Ambulance's on 151.125 MHz (375 kHz off, {sj_spring['eirp']:g} W
    EIRP) {sj_num:.1f} km away at Springbrook, authorised in {min(sj_spring['auth'])[:4]} and unchanged on every snapshot. The
    same licensee has 151.125 MHz on Mt Nardi, {sj_kun:.1f} km from Kunghur. Hartigans Hill shares its ground with a narrowcast
    FM station on 88.0 MHz ({hh_fm_m:.0f} m, since {min(hh_fm['auth'])[:4]}) and has the fire brigade's
    148.9875 MHz {hh_grn['km']:.2f} km away (since {min(hh_grn['auth'])[:4]}). Nothing on any NSW repeater's mast changed
    between snapshots on VHF; the NSW Telco Authority's 418 MHz licences at Goonellabah and Coopers Shoot were
    renumbered on 30 Oct 2026, same frequencies.</p>

  <h2>Transmitters that could come first</h2>
  <table class="tally cands">
    <thead><tr><th>#</th><th class="l">Licensee and site</th><th class="l">Frequency</th><th class="l">Nearest repeater</th>
      <th class="l">Authorised</th><th>Points</th></tr></thead>
    <tbody>{''.join(cand_row(i, c) for i, c in enumerate(top))}</tbody>
    <caption>VHF licences in the area other than the Bureau's own network (its new 151.95 MHz licence aside): those on or within {NEAR_MHZ} MHz of
      151.5 MHz, and those within 1 km of a NSW repeater. Points: frequency (same channel 3, near 2, 148–155 MHz 1) + distance
      (co-sited 3, within 5 km 2, 25 km 1) + date (within {WIN} days of 28 Oct 2025 2, of 28 Oct 2026 1). Those
      scoring 4 or more; the rest are in the data. A guide to where attention could go first, not a measure of cause.</caption>
  </table>
  <p>On other bands, these co-sited licences were authorised within {WIN} days of 28 Oct 2025, all far from 151.5 MHz:
    {esc(other_text)}.</p>

  <div class="row map">
    <figure>{svg_map(d, cands, area)}

    </figure>
    <div>
      <p class="small"><b>Figure 2.</b> Squares: the repeaters, coloured by own bad share (blue under 2%, amber 2–10%, orange
        10–20%, red 20% or more, grey none heard). Grey dots: the Bureau's 151.5 MHz licences. Orange triangles: other
        transmitters near the channel. The short line runs from Flood-Net's Limpinwood point to the register's Bald
        Mountain site. Dashed: the state border, roughly.</p>
      <p><b>Bald Mountain on the register.</b> The Bureau's "Met Bureau Site Bald Mountain" licence is at
        {abs(bm['lat']):.5f}°S {bm['lon']:.5f}°E, {bm['elev_m']} m up: {bm_km:.2f} km east of the point Flood-Net uses for
        Limpinwood (101 m, valley floor), and 0.9 km from investigation 05's ridge point, where its modelled hops changed by
        20–40 dB. Its antenna is licensed at {float(bm['az']):.1f}°; Hartigans Hill lies at {bm_to_hh:.1f}°.</p>
      <p><b>Where the field licences point.</b> The Bureau's 151.5 MHz antennas at Eungella, Doon Doon, Uki and Boat Harbour
        are licensed within {max(abs(az - b) for _, az, b, _ in aims):.0f}° of the way to Hartigans Hill:
        {', '.join(f'{n} {az:.0f}° ({b:.0f}°)' for n, az, b, _ in aims)}, the way to Hartigans Hill in brackets. Bald
        Mountain lies {min(bl for *_, bl in aims):.0f}–{max(bl for *_, bl in aims):.0f}° from them. The register can't say
        which repeater passes their addresses.</p>
      <p class="assume"><b>Assumption:</b> the register's licence at "Bald Mountain" is the Limpinwood site, and its
        azimuth is the direction its antenna faces.</p>
    </div>
  </div>
</section>'''

    p3 = f'''
<section class="sheet">
  <h2>Possibilities, ranked by how well the data supports them</h2>
  <table class="tally rank">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup>
    <thead><tr><th>Possibility</th><th>For</th><th>Against</th><th>What would tell it apart</th></tr></thead>
    <tbody>
      <tr><td>1. A change in the network itself on 28 Oct 2025 (pass ranges, settings, equipment), which the register
          wouldn't show</td>
        <td>The owner reports a change that day. Nothing on or near 151.5 MHz was authorised within {WIN} days of it.
          Investigation 04 found the damage mostly turns 0-bits into 1s.</td>
        <td>Nothing in Flood-Net's data reaches back to that day.</td>
        <td>The Bureau's record of what was changed on 28 Oct 2025 and where; the pass ranges as set now against the 2019
          record.</td></tr>
      <tr><td>2. An unlicensed or faulty transmitter on or near 151.5 MHz</td>
        <td>The register can't show one, so it can't be ruled out. A carrier near the channel could spoil frames at one
          repeater and not another.</td>
        <td>No evidence for one either. Damage that is the same in Flood-Net's and ARRO's copies (Boat Harbour, 04) was
          made before the routes split.</td>
        <td>Listening on 151.5 MHz near Limpinwood and Numinbah for a few days, between frames; an ACMA interference
          check.</td></tr>
      <tr><td>3. Other users near the channel: St John Ambulance 151.125 MHz near Numinbah and Kunghur</td>
        <td>{sj_num:.1f} km from Numinbah, the worst repeater by own bad share ({pct(num['bad'], num['copies'], 0)}); 375 kHz
          off at {sj_spring['eirp']:g} W EIRP.</td>
        <td>Authorised 2008–09 and unchanged on every snapshot; nothing to tie it to Oct 2025. How well the repeaters'
          receivers reject 375 kHz off is not known.</td>
        <td>Whether Numinbah's bad copies come when St John's channel is busy; the receivers' rejection at that offset.</td></tr>
      <tr><td>4. Co-channel at Tallai AL: Seqwater on 151.5 MHz</td>
        <td>Same channel, same site as the concentrator Flood-Net hears the Tweed through.</td>
        <td>Authorised {day(min(sq['auth']))}, five months after the reported change. Tallai's own sensors are
          {pct(A['tallai_al']['bad'], A['tallai_al']['copies'], 1)} bad. Damage shared with ARRO's copies was made before Tallai,
          if ARRO's copy doesn't come through Tallai (not known).</td>
        <td>Which route ARRO's copies take; whether Seqwater's transmitter is part of the same ALERT network.</td></tr>
      <tr><td>5. New co-sited licences at Tallai, Molendinar and Goonellabah</td>
        <td>Gold Coast City Council's UHF and microwave links at Tallai and Molendinar, {day('2025-11-12')}, 15 days after the
          reported change; Telstra 3.5 GHz at Goonellabah, {day('2025-08-19')}.</td>
        <td>Far off 151.5 MHz; the Tweed damage is made before Tallai (as for 4). Flood-Net has no copies of Goonellabah's own
          sensors to check it by.</td>
        <td>When each was switched on, against the onset at Tallai's own sensors.</td></tr>
    </tbody>
  </table>

  <div class="two">
    <div>
      <h2>Assumptions</h2>
      <p class="assume small"><b>Assumption:</b> the eleven NSW repeaters receive and send on 151.5 MHz.</p>
      <p class="assume small"><b>Assumption:</b> a transmitter started near the date it was authorised.</p>
      <p class="assume small"><b>Assumption:</b> the register's "Bald Mountain" licence is the Limpinwood site, its
        azimuth the way its antenna faces.</p>
      <h2>What could be considered</h2>
      <ul class="small">
        <li>Asking what changed in the network on 28 Oct 2025, and checking the pass ranges as set now.</li>
        <li>A few days' listening on 151.5 MHz near Limpinwood and Numinbah, to see whether anything is on the channel
          between frames.</li>
        <li>Giving the NSW repeaters their channel in Flood-Net's records, so the RF Changes tab watches them from now on;
          the monthly snapshots then catch any new licence.</li>
        <li>Confirming Limpinwood's position (the register's site is {bm_km:.1f} km away and 190 m higher), and running
          investigation 05's model again from there.</li>
      </ul>
    </div>
    <div>
      <h2>Questions for the equipment owner</h2>
      <ul class="small">
        <li>What changed on 28 Oct 2025, and at which sites?</li>
        <li>Do all eleven NSW repeaters receive and send on 151.5 MHz?</li>
        <li>Is the Limpinwood repeater at the register's Bald Mountain site ({abs(bm['lat']):.4f}°S {bm['lon']:.4f}°E)?</li>
        <li>How well do the repeaters' receivers reject a strong signal 375 kHz off (St John Ambulance, 151.125 MHz)?</li>
        <li>Is Seqwater's 151.5 MHz transmitter at Tallai part of the same ALERT network?</li>
        <li>Has anything new been put on the NSW repeaters' masts, licensed or not?</li>
      </ul>
    </div>
  </div>

  <footer class="small">
    <p>Method: ACMA extract of {day(meta['source_date'])} and snapshots {', '.join(meta['snapshots'])}; the RF Changes
      pipeline (radius {meta['radius_km']:.0f} km, co-sited {meta['cosite_m']:.0f} m) with the NSW repeaters set to 151.5 MHz;
      bad shares from investigation 04. Licensees ACMA lists as a person are not named. Files:
      <code>data/investigations/2026-12-northern-nsw-rf-changes/</code>,
      <code>tools/investigations/northern_nsw_rf_changes*.py</code>. {esc(meta['attribution'])}</p>
    <div class="words"><p><b>Words used here.</b></p>{"".join(f"<p><b>{esc(k)}</b> {esc(v)}</p>" for k, v in WORDS)}</div>
  </footer>
</section>'''

    desc = ('The ACMA register round the northern NSW repeaters: no licence on or near 151.5 MHz was authorised '
            'near 28 October 2025; what the register can and cannot rule out.')
    return f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Northern NSW repeaters and the radio register — Flood-Net investigation 06</title>
  <meta name="description" content="{esc(desc)}">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-northern-nsw-rf-changes">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/northern_nsw_rf_changes.py from
       data/investigations/2026-12-northern-nsw-rf-changes/register_area.json: edit the script and run it
       again rather than this file. Self-contained: no script, no font, no stylesheet to fetch. -->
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
