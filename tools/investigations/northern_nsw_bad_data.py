#!/usr/bin/env python3
"""Flood-Net investigation 04: bad data in northern NSW (Tweed).

    python tools/investigations/northern_nsw_bad_data.py [--area RAW.csv ...]

Draws investigations/2026-12-northern-nsw-bad-data.html from the files in
data/investigations/2026-12-northern-nsw-bad-data/:

  aem_*.csv                   the exports of the Bureau's own record (UTC+10)
  floodnet_raw.csv            what our data capture took in for the two sites, 6 Nov - 7 Dec
  floodnet_raw_october.csv    the same, 15 Oct - 6 Nov
  floodnet_receptions.json    every copy of the two sites, 4-7 Dec, with its path
  area_stations.json          every station within 45 km
  radio_paths.json            each one's repeaters and modelled first hops
  link_model.json             every station's modelled hop to every repeater within
                              60 km, pass ranges or not (the best repeater finder)
  area_summary.csv, area_bits.csv, area_hours.csv, area_together.json
                              the area-wide tests, written by --area from the raw
                              readings of every station in the area (fetched by
                              northern_nsw_bad_data_fetch.area_raw(); tens of MB,
                              so not kept here)

Then `node tools/investigations/pdf.mjs 04` prints it. The counting rules are in
northern_nsw_bad_data_lib.py.
"""
import collections
import csv
import datetime as dt
import html
import json
import math
import re
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import northern_nsw_bad_data_lib as L  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
OUT = os.path.join(ROOT, 'investigations', '2026-12-northern-nsw-bad-data.html')
PDF = 'pdf/floodnet-investigation-04-northern-nsw-bad-data.pdf'
EL = {
    'a:7153': 'aem_Boat_Harbour_Rous_River_58204_Water_Level_-_AHD_58204_1_H_7153.csv',
    'a:3468': 'aem_Tyalgum_Bridge_558088_Water_Level_-_LGH_558088_1_H_3468.csv',
}
# Which repeater feeds which, as the register's notes give the North Coast ERTS
# pass-range diagram of 1 October 2019 (meganet.repeater.notes).
FEEDS = [
    ('limpinwood_bald_mountain', 'murwillumbah_hartigans_hill'),
    ('numinbah', 'murwillumbah_hartigans_hill'), ('numinbah', 'tweed_heads_duranba'),
    ('murwillumbah_hartigans_hill', 'mullumbimby_chincoga'), ('murwillumbah_hartigans_hill', 'tweed_heads_duranba'),
    ('tweed_heads_duranba', 'murwillumbah_hartigans_hill'), ('tweed_heads_duranba', 'mullumbimby_chincoga'),
    ('kunghur_the_junction', 'mullumbimby_chincoga'), ('burringbar_reservo', 'mullumbimby_chincoga'),
    ('dunoon', 'mullumbimby_chincoga'), ('coopers_shoot_repeat', 'mullumbimby_chincoga'),
    ('mullumbimby_chincoga', 'goonellabah_wyreem'), ('tuckombil', 'goonellabah_wyreem'),
]
REPEATERS = {   # id: (short label, lat, lon) — positions from the register
    'limpinwood_bald_mountain': ('Limpinwood', -28.306, 153.217),
    'numinbah': ('Numinbah', -28.2703, 153.2483),
    'murwillumbah_hartigans_hill': ('Hartigans Hill', -28.3324, 153.3889),
    'tweed_heads_duranba': ('Duranbah', -28.274, 153.5267),
    'kunghur_the_junction': ('Kunghur', -28.467, 153.262),
    'burringbar_reservo': ('Burringbar Res.', -28.4372, 153.4729),
    'mullumbimby_chincoga': ('Chincogan', -28.5212, 153.4723),
    'dunoon': ('Dunoon', -28.677, 153.322),
    'coopers_shoot_repeat': ('Coopers Shoot', -28.6777, 153.596),
    'goonellabah_wyreem': ('Goonellabah', -28.8222, 153.3175),
    'tuckombil': ('Tuckombil', -28.8178, 153.4842),
    'tallai_al': ('Tallai (ALERT2 concentrator)', -28.065844, 153.313393),
}


def esc(s):
    return html.escape(str(s), quote=True)


def nf(n):
    return f'{n:,}'


def pct(a, b, d=0):
    return f'{100 * a / b:.{d}f}%' if b else '–'


def term(text, meaning):
    return f'<span class="term" title="{esc(meaning)}">{esc(text)}</span>'


WORDS = [
    ('Copy', 'One reading as one receiver heard it. A reading sent once can arrive as several copies, by '
             'different routes.'),
    ('Bad copy', "A copy 16 counts or more from its transmission's clean value (its lowest copy, unless that is "
                 "a spike)."),
    ('Legacy ALERT', 'The older radio format the stations on 151.5 MHz send: four bytes, with no checksum.'),
    ('Concentrator', 'A site that decodes legacy ALERT and sends it on in ALERT2. Our data capture hears these stations '
                     'almost wholly through one, Tallai AL.'),
    ('Repeater', 'A hilltop station that relays the readings it hears for the addresses in its pass range.'),
    ('Pass range', 'The block of station addresses a repeater is set to relay.'),
    ('Repeating transmission', 'Copies of one reading that keep arriving for more than 20 seconds (4 or more '
                               'copies), often 9 to 14 seconds apart.'),
    ('Rank correlation', 'How well one measure puts the stations in the same order as another: 0 means no link, '
                         '+1 or -1 the same or the reverse order.'),
    ('Attenuator test', 'A site check that weakens a radio signal step by step until it is lost, to measure '
                        'its margin.'),
    ('Fade margin', 'How far a radio signal is modelled to sit above what the receiver needs, in dB. Modelled, '
                    'not measured.'),
    ('PLL', 'Phase-locked loop: the part of a radio that holds it on its frequency.'),
]
W = dict(WORDS)


# ── loading ─────────────────────────────────────────────────────────────────────

def load_site_copies():
    rows = list(csv.DictReader(open(os.path.join(D, 'floodnet_raw_october.csv'), newline='')))
    rows += list(csv.DictReader(open(os.path.join(D, 'floodnet_raw.csv'), newline='')))
    by = collections.defaultdict(set)
    for r in rows:
        by[r['addr']].add((L.parse_utc(r['t']), int(r['value_raw'])))
    return {a: sorted(v) for a, v in by.items()}


def compare_sites(fn):
    out = {}
    for addr, f in EL.items():
        el = L.elements_rows(os.path.join(D, f))
        t0, t1 = el[0][0], el[-1][0]
        frw = [x for x in fn[addr] if t0 <= x[0] <= t1]
        elc, frc = L.classify([(t, v, q) for t, v, q, _, _ in el]), L.classify(frw)
        elcp = [c for c, _ in L.flat(elc)]
        frcp = [c for c, _ in L.flat(frc)]
        m_fe = L.match(frcp, [(c[0], c[1]) for c in elcp])
        m_ef = L.match(elcp, [(c[0], c[1]) for c in frcp])
        out[addr] = {
            'el': L.summary(elc), 'fn': L.summary(frc),
            'fn_bad': collections.Counter(k for c, k in zip(frcp, m_fe) if c[2]),
            'el_bad': collections.Counter(k for c, k in zip(elcp, m_ef) if c[2]),
            'el_rows': el, 'elc': elc,
        }
    return out


def weekly(fn, addrs):
    wk = collections.defaultdict(collections.Counter)
    for a in addrs:
        for tx in L.classify(fn[a]):
            for c in tx['copies']:
                w = (c[0] + L.AEST).date()
                w = w - dt.timedelta(days=w.weekday())
                wk[w]['n'] += 1
                wk[w]['bad'] += c[2]
    return wk


def elements_codes(el_rows):
    """Per day (AEST): how many rows, and the share coded each way."""
    day = collections.defaultdict(collections.Counter)
    for t, v, q, rc, val in el_rows:
        day[(t + L.AEST).date()][q] += 1
    late = collections.Counter()
    for t, v, q, rc, val in el_rows:
        if (rc - t).total_seconds() > 60:
            late[(rc + L.AEST).strftime('%d %b %H:%M')] += 1
    return day, late


def tyalgum_example(fn):
    """The richest repeating transmission of Tyalgum's water level in the last
    week: most distinct values, with the clean value among them."""
    best = None
    for tx in L.classify(fn['a:3468']):
        if not tx['long'] or tx['t0'] < dt.datetime(2026, 11, 30):
            continue
        vals = {c[1] for c in tx['copies']}
        dur = (tx['t1'] - tx['t0']).total_seconds()
        if dur > 100 or not any(not c[2] for c in tx['copies']):
            continue
        score = (len(vals), len(tx['copies']))
        if best is None or score > best[0]:
            best = (score, tx)
    return best[1]


def repeating_growth(fn, addrs):
    """Extra 1-bits over the clean value, first half against second half of each
    repeating transmission."""
    early, late = [], []
    for a in addrs:
        for tx in L.classify(fn[a]):
            if not tx['long']:
                continue
            T = (tx['t1'] - tx['t0']).total_seconds()
            for c in tx['copies']:
                o = (c[0] - tx['t0']).total_seconds()
                (early if o < T / 2 else late).append(L.popcount(c[1]) - L.popcount(tx['ref']))
    return sum(early) / len(early), sum(late) / len(late), len(early) + len(late)


def repeat_gaps(fn, addrs):
    g = collections.Counter()
    for a in addrs:
        for tx in L.classify(fn[a]):
            if not tx['long']:
                continue
            ts = sorted({c[0] for c in tx['copies']})
            for x, y in zip(ts, ts[1:]):
                g[int((y - x).total_seconds())] += 1
    return g


def receptions_paths():
    d = json.load(open(os.path.join(D, 'floodnet_receptions.json')))
    out = {}
    for sid, rows in d.items():
        out[sid] = {
            'n': len(rows),
            'fmt': collections.Counter(r.get('format') for r in rows),
            'src': collections.Counter(r.get('a2_source') for r in rows),
            'path': collections.Counter(tuple(r.get('a2_path') or []) for r in rows),
            'base': collections.Counter((r.get('base_station'), r.get('freq_mhz')) for r in rows),
        }
    return out


# ── the area-wide tests (saved, so the page can be drawn without the raw rows) ──

def write_area(raw_paths):
    raw = []
    for p in raw_paths:
        raw += list(csv.DictReader(open(p, newline='')))
    area = {s['id']: s for s in json.load(open(os.path.join(D, 'area_stations.json')))}
    paths = json.load(open(os.path.join(D, 'radio_paths.json')))
    rows, bits, hours, txs = L.area_tests(raw, area, paths)
    # per address too: one station's addresses can fare very differently
    by = collections.defaultdict(set)
    for r in raw:
        by[(r['station_id'], r['addr'])].add((L.parse_utc(r['t']), int(r['value_raw'])))
    with open(os.path.join(D, 'area_addresses.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['station_id', 'addr', 'copies', 'bad', 'long'])
        for (sid, addr), cp in sorted(by.items()):
            t = L.classify(sorted(cp))
            w.writerow([sid, addr, sum(len(x['copies']) for x in t), sum(c[2] for x in t for c in x['copies']),
                        sum(x['long'] for x in t)])
    with open(os.path.join(D, 'area_summary.csv'), 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(D, 'area_bits.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['bit', 'set_to_1', 'cleared_to_0'])
        for k in range(11):
            w.writerow([f'D{k}', bits[(k, 'up')], bits[(k, 'down')]])
    nsw = [r['station_id'] for r in rows if r['copies'] >= 50 and r['lat'] is not None and r['lat'] < -28.17
           and not r['station_id'].endswith('_al')]
    hrs = collections.Counter()
    for sid in nsw:
        if sid == 'tyalgum_br_tya':
            continue
        for tx in txs[sid]:
            for c in tx['copies']:
                h = (c[0] + L.AEST).hour
                hrs[(h, 'n')] += 1
                hrs[(h, 'bad')] += c[2]
    with open(os.path.join(D, 'area_hours.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['hour_aest', 'copies', 'bad'])
        for h in range(24):
            w.writerow([h, hrs[(h, 'n')], hrs[(h, 'bad')]])
    tog = L.together(txs, nsw)
    json.dump({f'{k[0]}|{k[1]}': v for k, v in tog.items()} | {'stations': nsw},
              open(os.path.join(D, 'area_together.json'), 'w'), indent=1)


def read_area():
    rows = list(csv.DictReader(open(os.path.join(D, 'area_summary.csv'), newline='')))
    for r in rows:
        for k in ('copies', 'bad', 'tx', 'tx_bad', 'long', 'up', 'only_ones_added', 'byte3', 'byte4'):
            r[k] = int(r[k])
        for k in ('lat', 'lon', 'distance_km'):
            r[k] = float(r[k]) if r[k] not in ('', 'None') else None
        r['best_first_hop_db'] = float(r['best_first_hop_db']) if r['best_first_hop_db'] else None
        r['share'] = r['bad'] / r['copies'] if r['copies'] else 0
        r['reps'] = [x for x in r['repeaters'].split('|') if x]
    bits = [(r['bit'], int(r['set_to_1']), int(r['cleared_to_0']))
            for r in csv.DictReader(open(os.path.join(D, 'area_bits.csv'), newline=''))]
    hours = [(int(r['hour_aest']), int(r['copies']), int(r['bad']))
             for r in csv.DictReader(open(os.path.join(D, 'area_hours.csv'), newline=''))]
    tog = json.load(open(os.path.join(D, 'area_together.json')))
    return rows, bits, hours, tog


def read_addresses():
    out = collections.defaultdict(list)
    for r in csv.DictReader(open(os.path.join(D, 'area_addresses.csv'), newline='')):
        if int(r['copies']) >= 50:
            out[r['station_id']].append((int(r['addr'].split(':')[1]), int(r['copies']), int(r['bad']), int(r['long'])))
    return out


def pass_range_tests(addrs):
    """How open the repeaters are, against each NSW address's bad share."""
    reps = json.load(open(os.path.join(D, 'pass_ranges.json')))['repeaters']
    passes = lambda rid, a: any(lo <= a <= hi for lo, hi in reps[rid]['pass'])
    mutual = {(a, b) for a, b in FEEDS if (b, a) in FEEDS}
    pts = []
    for sid, lst in addrs.items():
        for a, n, b, _ in lst:
            if not (3440 <= a <= 3499 or 7090 <= a <= 7600):
                continue
            who = [r for r in reps if passes(r, a)]
            links = sum(1 for x, y in FEEDS if x in who and y in who)
            loop = any(x in who and y in who for x, y in mutual)
            pts.append((sid, a, b / n, len(who), links, loop, who))
    med = lambda xs: sorted(xs)[len(xs) // 2]
    return {
        'n': len(pts),
        'rho_reps': L.spearman([p[3] for p in pts], [p[2] for p in pts]),
        'rho_links': L.spearman([p[4] for p in pts], [p[2] for p in pts]),
        'med_loop': med([p[2] for p in pts if p[5]]), 'n_loop': sum(p[5] for p in pts),
        'med_rest': med([p[2] for p in pts if not p[5]]),
        'tyalgum': sorted({REPEATERS[r][0].split(' (')[0] for p in pts if p[0] == 'tyalgum_br_tya' for r in p[6]}),
        'tyalgum_loop': any(p[5] for p in pts if p[0] == 'tyalgum_br_tya'),
    }


def attention(rows, addrs, days=31):
    """A simple score for where attention could go first. Not a measure of cause."""
    out = []
    for r in rows:
        sh, perday = r['share'], r['bad'] / days
        pts = ((4 if sh >= .20 else 3 if sh >= .10 else 2 if sh >= .05 else 1 if sh >= .02 else 0)
               + (2 if perday >= 5 else 1 if perday >= 1.5 else 0)
               + (2 if r['long'] >= 10 else 1 if r['long'] >= 1 else 0))
        lst = addrs.get(r['station_id'], [])
        notes = []
        if r['station_id'] in REPEATERS:
            notes.append("its own sensors")
        if len(lst) > 1:
            sh_a = sorted(((b / n, a) for a, n, b, _ in lst), reverse=True)
            if sh_a[0][0] >= max(.10, 2 * sh) or sh_a[-1][0] >= .3:
                rest = [x for x, _ in sh_a[1:]]
                notes.append(f'{sh_a[0][1]} at {100 * sh_a[0][0]:.0f}%, its other{"s" if len(rest) > 1 else ""} '
                             f'{100 * min(rest):.0f}{"–%.0f" % (100 * max(rest)) if len(rest) > 1 else ""}%'
                             if sh_a[-1][0] < .3 else
                             (f'all {len(lst)} addresses ' if len(lst) > 2 else 'both addresses ') + f'{100 * sh_a[-1][0]:.0f}–{100 * sh_a[0][0]:.0f}%')
        if r['long'] >= 10:
            notes.append(f"{r['long']} repeats")
        if r['lat'] > -28.17 or (r['station_id'].endswith('_al') and r['station_id'] not in REPEATERS):
            notes.append('Gold Coast')
        out.append((pts, perday, r, '; '.join(notes)))
    out.sort(key=lambda x: (-x[0], -x[1]))
    return [x for x in out if x[0] >= 3]


# What each repeater listens and sends on (meganet.repeater, 7 Dec 2026). None:
# not on record; the 2019 diagram puts them on the same 151.5 MHz network, so a
# hop to or from one is allowed.
REP_MHZ = {
    'limpinwood_bald_mountain': (151.5, 151.5), 'numinbah': (151.5, 151.5),
    'murwillumbah_hartigans_hill': (151.5, 151.5), 'tweed_heads_duranba': (151.5, 151.5),
    'burringbar_reservo': (151.5, 151.5), 'mullumbimby_chincoga': (151.5, 151.5),
    'kunghur_the_junction': (None, None), 'dunoon': (None, None),
    'tallai_al': (151.5, 151.5), 'tallebudgera_ck_rd_al': (151.5, 151.5), 'tomewin_al': (151.5, 151.5),
    'molendinar_al': (151.5, 151.5), 'lower_springbrook_al': (151.95, 151.95),
    'mt_tamborine_al': (151.5, 152.4), 'laheys_lookout_al': (151.5, 152.4), 'o_reillys_al': (151.5, 152.4),
}
REP_NAME = {k: v[0] for k, v in REPEATERS.items()}
REP_NAME.update({'tallebudgera_ck_rd_al': 'Tallebudgera Ck Rd', 'tomewin_al': 'Tomewin',
                 'molendinar_al': 'Molendinar', 'lower_springbrook_al': 'Lower Springbrook',
                 'mt_tamborine_al': 'Mt Tamborine', 'laheys_lookout_al': 'Laheys Lookout',
                 'o_reillys_al': "O'Reillys", 'tallai_al': 'Tallai'})


def link_model(rows, days=31):
    """The best repeater finder's modelled first hops (link_model.json), every
    station to every repeater within 60 km whatever the pass ranges say, set
    against the bad shares; and each repeater's way on to Tallai."""
    lm = json.load(open(os.path.join(D, 'link_model.json')))['stations']
    by = {r['station_id']: r for r in rows}
    # Only repeaters that send on Tallai's channel (or whose channel is not on
    # record) can be on a way to it; the rest feed other bases.
    reps = [k for k in REP_MHZ if k in lm and REP_MHZ[k][1] in (151.5, None)]
    hop = {(a, h): db for a in reps for h, _, _, db, _ in lm[a] if db is not None}

    def can(a, b):            # b listens on what a sends on
        tx, rx = REP_MHZ.get(a, (None, None))[1], REP_MHZ.get(b, (None, None))[0]
        return tx is None or rx is None or tx == rx

    def way(a, target='tallai_al'):
        """The modelled route on to Tallai whose weakest hop is strongest, at most 3 hops."""
        best = (None, None)
        others = [r for r in reps if r not in (a, target)]
        for n in range(3):
            for mid in __import__('itertools').permutations(others, n):
                path = [a, *mid, target]
                if not all(can(path[i], path[i + 1]) and (path[i], path[i + 1]) in hop for i in range(len(path) - 1)):
                    continue
                m = min(hop[(path[i], path[i + 1])] for i in range(len(path) - 1))
                if best[0] is None or m > best[0]:
                    best = (m, path)
        return best

    field, fhop = [], {}
    heard = collections.defaultdict(list)
    for sid, lst in lm.items():
        r = by.get(sid)
        if not r or sid in REP_MHZ or sid in REPEATERS:
            continue
        hubs = [(h, km, car, db) for h, km, car, db, _ in lst if db is not None and h in REP_MHZ]
        if not hubs:
            continue
        b = max(hubs, key=lambda x: x[3])
        field.append((r, b[3], b[0], sum(1 for x in hubs if x[3] >= 0)))
        for h, km, car, db in hubs:
            fhop[(sid, h)] = db
            if db >= 0:
                heard[h].append((r, db, car))
    med = lambda xs: sorted(xs)[len(xs) // 2] if xs else None
    bands = [(lo, hi, [r['share'] for r, b, _, _ in field if lo <= b < hi]) for lo, hi in
             ((15, 999), (6, 15), (0, 6), (-999, 0))]
    out = []
    for h, lst in heard.items():
        if h == 'tallai_al' or h not in reps:
            continue
        load = sum(r['bad'] for r, _, _ in lst) / days
        bad = [(r, db, car) for r, db, car in lst if r['share'] >= .10]
        w, path = way(h)
        pts = ((3 if load >= 50 else 2 if load >= 10 else 1 if load >= 2 else 0)
               + (2 if len(bad) / len(lst) >= .25 else 1 if len(bad) / len(lst) >= .10 else 0)
               + (2 if w is None or w < 0 else 1 if w < 6 else 0))
        out.append({'id': h, 'pts': pts, 'n': len(lst), 'bad': sorted(bad, key=lambda x: -x[0]['share']),
                    'load': load, 'med': med([r['share'] for r, _, _ in lst]), 'way': w, 'path': path})
    out.sort(key=lambda x: (-x['pts'], -x['load']))
    x = [(b, r['share']) for r, b, _, _ in field]
    return {
        'n': len(field), 'rho': L.spearman([a for a, _ in x], [s for _, s in x]),
        'rho_n': L.spearman([n for _, _, _, n in field], [r['share'] for r, _, _, _ in field]),
        'bands': [(lo, hi, len(v), med(v)) for lo, hi, v in bands],
        'deaf': [r for r, b, _, _ in field if b < 0],
        'best': {r['station_id']: (b, h) for r, b, h, _ in field},
        'reps': out, 'hop': {**hop, **fhop}, 'way': way,
        'missing': {h: sum(1 for sid, lst in lm.items() if sid in by and sid not in REP_MHZ
                           for hh, _, car, db, _ in lst if hh == h and car and db is not None and db < 0)
                    for h in REP_MHZ},
        'carried': {h: sum(1 for sid, lst in lm.items() if sid in by and sid not in REP_MHZ
                           for hh, _, car, db, _ in lst if hh == h and car and db is not None)
                    for h in REP_MHZ},
    }


# Station names in the text and tables get a [field] or [repeater] tag, on their
# first mention in each paragraph, cell or list item (not in headings, the meta
# line or the figures).
KIND = {
    'field': ['Tyalgum Bridge', 'Tyalgum Creek', 'Tyalgum Ck', 'Tyalgum', 'Boat Harbour', 'Eungella', 'Doon Doon',
              'Brays Creek', 'Brays Ck', 'Uki', 'Murwillumbah Bridge', 'Burringbar Rd', 'Burleigh Waters AL',
              'Neranwood AL', 'Burringbar North Arm', 'Upper Burringbar Rd', 'Burringbar Ck', 'Yelgun',
              'Clothiers Ck Rd'],
    'repeater': ['Numinbah', 'Hartigans Hill', 'Kunghur', 'Limpinwood', 'Duranbah', 'Chincogan', 'Goonellabah',
                 'Tallai AL', 'Tallai', 'Burringbar Res.', 'Tallebudgera Ck Rd'],
}
_KIND_OF = {n: k for k, ns in KIND.items() for n in ns}
_NAME_RE = re.compile(r"\b(" + "|".join(re.escape(n) for n in sorted(_KIND_OF, key=len, reverse=True))
                      + r")((?:'s)?(?: \([A-Z][^)<]*\))?)(?![\w\[])")
_SKIP_RE = re.compile(r'(<svg.*?</svg>|<h1.*?</h1>|<h2.*?</h2>|<p class="meta">.*?</p>|<dt>.*?</dt>|<[^>]+>)',
                      re.S)
_BLOCK = ('<p', '<li', '<td', '<th', '<caption', '<figcaption', '<dd')


def tag_kinds(html_text):
    out, seen, skip = [], set(), False
    for part in _SKIP_RE.split(html_text):
        if not part:
            continue
        if part.startswith('<'):
            if part.startswith(_BLOCK):
                seen, skip = set(), 'class="nt"' in part   # a cell whose heading already names the kind
            out.append(part)
            continue
        if skip:
            out.append(part)
            continue
        def sub(m):
            name = m.group(1)
            key = 'Tyalgum Bridge' if name == 'Tyalgum' else name
            if key in seen:
                return m.group(0)
            seen.add(key)
            return f'{m.group(0)} <span class="tag">[{_KIND_OF[name]}]</span>'
        out.append(_NAME_RE.sub(sub, part))
    return ''.join(out)


# ── figures ─────────────────────────────────────────────────────────────────────

BINS = [(0.02, '#2a78d6', 'under 2%'), (0.05, '#9cc1ea', '2–5%'), (0.10, '#f2b134', '5–10%'),
        (0.20, '#eb6834', '10–20%'), (9.0, '#b3261e', '20% or more')]


def colour(share):
    return next(c for lim, c, _ in BINS if share < lim)


# Labels on the map, placed by hand so none overlap: id -> (text, dx, dy, anchor)
LABELS = {
    'tyalgum_br_tya': ('Tyalgum Bridge', -9, 3, 'end'),
    'tyalgum_creek': ('Tyalgum Ck', -7, -2, 'end'),
    'brays_creek_misty_mountain': ('Brays Ck', -7, 4, 'end'),
    'eungella_oxley_rive': ('Eungella', 7, 12, 'start'),
    'boat_harbour_rous_r': ('Boat Harbour', 0, -10, 'middle'),
    'murwillumbah_br': ('Murwillumbah Br', 8, -2, 'start'),
    'bilambil_heights_ma': ('Bilambil Hts', -7, 3, 'end'),
    'uki_tweed_river': ('Uki', -7, 3, 'end'),
    'yelgun_yelgun_creek': ('Yelgun', 7, 3, 'start'),
    'doon_doon_mccabes_road': ('Doon Doon', 7, 4, 'start'),
}
REP_LABEL = {   # dx, dy, anchor
    'limpinwood_bald_mountain': (-8, -4, 'end'), 'numinbah': (8, -3, 'start'),
    'murwillumbah_hartigans_hill': (9, 15, 'start'), 'tweed_heads_duranba': (8, -6, 'start'),
    'kunghur_the_junction': (-8, 4, 'end'), 'burringbar_reservo': (8, 6, 'start'),
    'mullumbimby_chincoga': (8, 4, 'start'), 'dunoon': (8, 4, 'start'),
    'coopers_shoot_repeat': (-8, 4, 'end'),
}


def svg_map(rows):
    W, H = 380, 446
    lon0, lon1, lat0 = 153.02, 153.62, -28.12
    kx = (W - 20) / (lon1 - lon0)
    ky = kx / math.cos(math.radians(28.4))
    def xy(lat, lon):
        return 10 + (lon - lon0) * kx, 10 + (lat0 - lat) * ky
    o = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Map of the Tweed area: every '
         'station our data capture hears, coloured by its share of bad copies, with the repeaters and which feeds which. '
         'Tyalgum Bridge is the only one over 20%; stations at 10 to 20% sit around Limpinwood, Kunghur and '
         'Burringbar, next to nearly clean ones on the same repeaters.">',
         '<defs><clipPath id="mc"><rect x="0" y="0" width="380" height="410"/></clipPath>'
         '<marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">'
         '<path d="M0,0 L8,4 L0,8 z" fill="#898781"/></marker></defs>',
         '<rect x="0.5" y="0.5" width="379" height="409.5" fill="none" class="axis"/>',
         '<g clip-path="url(#mc)">']
    # repeater feeds (2019 diagram)
    for a, b in FEEDS:
        if (b, a) in FEEDS and a > b:
            continue
        (x1, y1), (x2, y2) = xy(*REPEATERS[a][1:]), xy(*REPEATERS[b][1:])
        o.append(f'<line class="mark" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"><title>'
                 f'{esc(REPEATERS[a][0])} feeds {esc(REPEATERS[b][0])} (on record)</title></line>')
    # each station of 5% or more to the repeaters that pass it, within the frame
    pos = {r['station_id']: r for r in rows}
    for r in rows:
        if r['share'] < 0.05 or r['station_id'] in REPEATERS:
            continue
        x1, y1 = xy(r['lat'], r['lon'])
        for rep in r['reps'][:3]:
            if rep in REPEATERS and rep != 'tallai_al':
                x2, y2 = xy(*REPEATERS[rep][1:])
                if math.hypot(x2 - x1, y2 - y1) < 140:
                    o.append(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
                             f'stroke="{colour(r["share"])}" stroke-opacity=".55" stroke-width="1"/>')
    # stations
    for r in sorted(rows, key=lambda r: r['share']):
        if r['station_id'] in REPEATERS or r['lat'] is None:
            continue
        x, y = xy(r['lat'], r['lon'])
        big = r['station_id'] in ('tyalgum_br_tya', 'boat_harbour_rous_r')
        o.append(f'<g><title>{esc(r["name"])}: {pct(r["bad"], r["copies"], 1)} of {nf(r["copies"])} copies bad'
                 f'{"; " + str(r["long"]) + " repeating transmissions" if r["long"] else ""}</title>'
                 f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{6 if big else 3.6}" fill="{colour(r["share"])}" '
                 f'stroke="{"#0b0b0b" if big else "#fff"}" stroke-width="{1.4 if big else .8}"/></g>')
    # repeaters
    for rid, (lab, la, lo) in REPEATERS.items():
        x, y = xy(la, lo)
        own = pos.get(rid)
        tip = f'{lab}: repeater' + (f'; its own sensors {pct(own["bad"], own["copies"], 1)} bad of {nf(own["copies"])}'
                                    if own and own['copies'] >= 50 else '')
        fill = colour(own['share']) if own and own['copies'] >= 50 else 'var(--bg)'
        o.append(f'<g><title>{esc(tip)}</title><rect x="{x - 4.5:.1f}" y="{y - 4.5:.1f}" width="9" height="9" '
                 f'fill="{fill}" stroke="#0b0b0b" stroke-width="1.2"/></g>')
        if rid in REP_LABEL:
            dx, dy, an = REP_LABEL[rid]
            o.append(f'<text class="key strong" x="{x + dx:.1f}" y="{y + dy:.1f}" text-anchor="{an}">'
                     f'{esc(lab.split(" (")[0])}</text>')
    for sid, (lab, dx, dy, an) in LABELS.items():
        r = pos.get(sid)
        if r:
            x, y = xy(r['lat'], r['lon'])
            o.append(f'<text class="key" x="{x + dx:.1f}" y="{y + dy:.1f}" text-anchor="{an}">{esc(lab)} '
                     f'{100 * r["share"]:.0f}%</text>' if r['share'] >= .005 else
                     f'<text class="key" x="{x + dx:.1f}" y="{y + dy:.1f}" text-anchor="{an}">{esc(lab)} '
                     f'{100 * r["share"]:.1f}%</text>')
    o.append('</g>')
    o.append('<text class="note" x="186" y="13" text-anchor="middle">↑ Tallai AL (the concentrator) and on to our data capture</text>'
             '<text class="note" x="236" y="404" text-anchor="middle">↓ Chincogan feeds Goonellabah (Lismore)</text>'
             '<text class="note" x="290" y="245">+3 nearby, 10–15%</text>')
    # legend
    lx = 4
    for lim, c, lab in BINS:
        o.append(f'<circle cx="{lx + 4}" cy="424" r="3.6" fill="{c}"/><text class="key" x="{lx + 10}" y="427.5">{lab}</text>')
        lx += 16 + 5.4 * len(lab)
    o.append(f'<rect x="{lx:.0f}" y="419.5" width="9" height="9" fill="none" stroke="#0b0b0b"/>'
             f'<text class="key" x="{lx + 12:.0f}" y="427.5">repeater</text>')
    o.append('<line class="mark" x1="4" x2="22" y1="440" y2="440"/><text class="key" x="26" y="443.5">repeater feeds '
             'repeater (on record)</text><line x1="168" x2="186" y1="440" y2="440" stroke="#eb6834" stroke-opacity=".7"/>'
             '<text class="key" x="190" y="443.5">a 5%+ station to its repeaters</text>')
    o.append('</svg>')
    return '\n'.join(o)


def svg_example(tx):
    W, H = 252, 150
    x0, x1, y0, y1 = 30, 246, 10, 122
    T = max(60, (tx['t1'] - tx['t0']).total_seconds())
    def X(s): return x0 + (x1 - x0) * s / T
    def Y(v): return y1 - (y1 - y0) * v / 2047
    o = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="One repeating transmission of Tyalgum '
         f'Bridge\'s water level on {(tx["t0"] + L.AEST):%d %B at %H:%M}: the clean value {tx["ref"]} four times, '
         'and wrong values up to 1,841 in between, over about a minute.">']
    for v in (0, 512, 1024, 1536, 2047):
        o.append(f'<line class="grid" x1="{x0}" x2="{x1}" y1="{Y(v):.1f}" y2="{Y(v):.1f}"/>'
                 f'<text class="tick" x="{x0 - 4}" y="{Y(v) + 3:.1f}" text-anchor="end">{nf(v)}</text>')
    for s in range(0, int(T) + 1, 10):
        o.append(f'<text class="tick" x="{X(s):.1f}" y="{y1 + 11}" text-anchor="middle">{s}</text>')
    o.append(f'<text class="tick" x="{x1}" y="{y1 + 22}" text-anchor="end">seconds from the first copy</text>')
    o.append(f'<line class="axis" x1="{x0}" x2="{x1}" y1="{y1}" y2="{y1}"/>')
    for t, v, bad, *_ in tx['copies']:
        s = (t - tx['t0']).total_seconds()
        c = '#eb6834' if bad else '#2a78d6'
        o.append(f'<g><title>{s:.0f} s: {v} ({v:011b}){" — bad" if bad else " — clean"}</title>'
                 f'<circle cx="{X(s):.1f}" cy="{Y(v):.1f}" r="3.2" fill="{c}"/></g>')
        if bad and v > 1200:
            o.append(f'<text class="tick" x="{X(s) + 4:.1f}" y="{Y(v) + 3:.1f}">{v}</text>')
    o.append('</svg>')
    return '\n'.join(o)


def svg_bits(bits):
    W, H = 380, 150
    x0, x1, y0, y1 = 34, 372, 18, 118
    m = max(max(u, d) for _, u, d in bits)
    step = (x1 - x0) / len(bits)
    o = [f'<svg class="fig" viewBox="0 0 {W} {H}" role="img" aria-label="Which bits differ in bad copies across '
         'the area: far more set to 1 than cleared to 0, most of all in the top bits D8 to D10, which travel in the '
         'last byte of the frame.">']
    for v in range(0, m + 1, 1000):
        y = y1 - (y1 - y0) * v / m
        o.append(f'<line class="grid" x1="{x0}" x2="{x1}" y1="{y:.1f}" y2="{y:.1f}"/>'
                 f'<text class="tick" x="{x0 - 4}" y="{y + 3:.1f}" text-anchor="end">{nf(v)}</text>')
    for i, (b, u, d) in enumerate(bits):
        x = x0 + i * step + 3
        hu, hd = (y1 - y0) * u / m, (y1 - y0) * d / m
        o.append(f'<g><title>{b}: set to 1 in {nf(u)} bad copies, cleared to 0 in {nf(d)}</title>'
                 f'<rect class="bar tw" x="{x:.1f}" y="{y1 - hu:.1f}" width="{step / 2 - 3:.1f}" height="{hu:.1f}"/>'
                 f'<rect class="bar cmp" x="{x + step / 2 - 3:.1f}" y="{y1 - hd:.1f}" width="{step / 2 - 3:.1f}" '
                 f'height="{hd:.1f}"/></g>'
                 f'<text class="tick" x="{x0 + (i + .5) * step:.1f}" y="{y1 + 11}" text-anchor="middle">{b}</text>')
    xb = x0 + 5 * step
    o.append(f'<line class="axis" x1="{x0}" x2="{x1}" y1="{y1}" y2="{y1}"/>'
             f'<line class="mark" x1="{xb:.1f}" x2="{xb:.1f}" y1="{y0 - 6}" y2="{y1 + 2}"/>'
             f'<text class="note" x="{(x0 + xb) / 2:.1f}" y="{y1 + 24}" text-anchor="middle">byte 3</text>'
             f'<text class="note" x="{(xb + x1) / 2:.1f}" y="{y1 + 24}" text-anchor="middle">byte 4, end of frame</text>'
             f'<rect class="bar tw" x="{x0 + 4}" y="4" width="9" height="8"/><text class="key" x="{x0 + 17}" y="11">'
             f'set to 1</text><rect class="bar cmp" x="{x0 + 70}" y="4" width="9" height="8"/>'
             f'<text class="key" x="{x0 + 83}" y="11">cleared to 0</text>')
    o.append('</svg>')
    return '\n'.join(o)


# ── the page ────────────────────────────────────────────────────────────────────

CSS_FROM = os.path.join(ROOT, 'investigations', '2026-11-hillcrest-wine-glass.html')


def css():
    """Investigation 03's stylesheet, so the series looks alike, plus a few rules of its own."""
    s = open(CSS_FROM, encoding='utf-8').read()
    s = s[s.index('<style>') + 7:s.index('</style>')]
    return s + '''
    .tag { font-size: .82em; color: var(--ink-2); white-space: nowrap; }
    table.att td:nth-child(n+3), table.att th:nth-child(n+3) { text-align: right; }
    table.att td:nth-child(2), table.att th:nth-child(2) { text-align: left; }
    table.att th, table.att td:nth-child(2) { white-space: nowrap; }
    table.att td:last-child, table.att th:last-child { text-align: left; padding-left: .8rem; }
    table.reps th { white-space: normal; vertical-align: bottom; }
    table.reps th:last-child { width: 31%; }
    table.reps td:nth-child(7), table.reps th:nth-child(7) { text-align: left; padding-left: .8rem; }
    table.reps td:nth-child(7), table.reps td:last-child { font-size: .95em; }
    table.rank td, table.rank th { text-align: left !important; vertical-align: top; }
    table.rank td:first-child { font-weight: 600; }
    table.rank col.c1 { width: 17%; } table.rank col.c2, table.rank col.c3 { width: 31%; }
    .assume { border-left: 3px solid var(--axis); padding-left: .5rem; margin: .25rem 0; }
    .assume b { color: var(--ink-2); }
    @media print { table.rank { font-size: 7.6pt; } }
  '''


def weekly_range(fn, addr, min_n=100):
    shares = [100 * c['bad'] / c['n'] for w, c in weekly(fn, [addr]).items() if c['n'] >= min_n]
    return f'{min(shares):.0f}–{max(shares):.0f}%'


def build(area_rows, bits, hours, tog):
    fn = load_site_copies()
    cs = compare_sites(fn)
    bh, ty = cs['a:7153'], cs['a:3468']
    ex = tyalgum_example(fn)
    g0, g1, gn = repeating_growth(fn, ['a:3467', 'a:3468', 'a:3469'])
    gaps = repeat_gaps(fn, ['a:3467', 'a:3468', 'a:3469'])
    gap_share = sum(v for k, v in gaps.items() if 9 <= k <= 14) / sum(gaps.values())
    rp = receptions_paths()
    tya_rx = rp['tyalgum_br_tya']
    _, bh_late = elements_codes(bh['el_rows'])
    _, ty_late = elements_codes(ty['el_rows'])

    rows = [r for r in area_rows if r['copies'] >= 50 and r['lat'] is not None]
    addrs = read_addresses()
    prt = pass_range_tests(addrs)
    att = attention(rows, addrs)[:10]
    ash = {a: b / n for lst in addrs.values() for a, n, b, _ in lst}
    by = {r['station_id']: r for r in rows}
    nsw = [r for r in rows if r['lat'] < -28.17 and not r['station_id'].endswith('_al')]
    field = [r for r in nsw if r['station_id'] not in REPEATERS]
    qld = [r for r in rows if r not in nsw and r['station_id'] not in REPEATERS]
    med = lambda xs: sorted(xs)[len(xs) // 2]
    tier2 = sorted([r for r in field if .10 <= r['share'] < .20], key=lambda r: -r['share'])
    x = [r for r in field if r['best_first_hop_db'] is not None and r['station_id'] != 'tyalgum_br_tya']
    lm = link_model(rows)
    rho, n_rho = lm['rho'], lm['n']
    bnd = {lo: (n, m) for lo, hi, n, m in lm['bands']}
    hop = lm['hop']
    burr = [by[k] for k in ('burringbar_north_arm', 'upper_burringbar_rd', 'burringbar_burringbar_creek') if k in by]

    def short(n):
        return {'Burringbar (Burringbar Creek)': 'Burringbar Ck', 'Burringbar North Arm (Harwood Rd)': 'Burringbar N. Arm',
                'Upper Burringbar Rd': 'Upper Burringbar',
                'Doon Doon (Mccabes Road)': 'Doon Doon'}.get(n, n.split(' (')[0])

    def db(v):
        return f'{v:+.1f}'.replace('-', '−')

    def rep_row(k, r):
        name = REP_NAME[r['id']]
        via = [REP_NAME[p] for p in r['path'][1:-1]] if r['path'] else []
        way = (f'{db(r["way"])}' + (f' via {", ".join(via)}' if via else ' direct')) if r['way'] is not None else 'none'
        bad = ', '.join(f'{esc(short(b["name"]))} {db(m)}{"" if car else "*"}' for b, m, car in r['bad']) or 'none'
        return (f'<tr{" class=hl" if k == 0 else ""}><td>{k + 1}</td><td class="nt">{esc(name)}</td><td>{r["pts"]}</td>'
                f'<td>{r["n"]} ({len(r["bad"])})</td><td>{r["load"]:.1f}</td><td>{100 * r["med"]:.1f}%</td>'
                f'<td class="nt">{way}</td><td class="nt">{bad}</td></tr>')
    up = sum(u for _, u, _ in bits)
    down = sum(d for _, _, d in bits)
    top = sum(u for b, u, _ in bits if b in ('D8', 'D9', 'D10'))
    hr = [(h, b / n) for h, n, b in hours if n]
    hr_sorted = sorted(s for _, s in hr)
    together = tog['neighbour bad|bad'] / tog['neighbour bad|expected']
    rep_long = {k: by[k]['long'] for k in ('tyalgum_br_tya', 'eungella_oxley_rive', 'brays_creek_misty_mountain',
                                          'tyalgum_creek', 'doon_doon_mccabes_road') if k in by}
    T = lambda k: W[k]

    def sh(k, d=1):
        return pct(by[k]['bad'], by[k]['copies'], d)

    def trow(name, c, hl=''):
        b = c['fn_bad']
        return (f'<tr{hl}><td>{name}</td><td>{nf(c["el"]["copies"])}</td><td>{pct(c["el"]["bad"], c["el"]["copies"], 1)}</td>'
                f'<td>{nf(c["fn"]["copies"])}</td><td>{pct(c["fn"]["bad"], c["fn"]["copies"], 1)}</td>'
                f'<td>{nf(b["same"])}</td><td>{nf(b["other"])}</td><td>{nf(b["none"])}</td></tr>')

    p1 = f'''
<section class="sheet">
  <div class="topbar">
    <p class="crumb"><a href="./">Investigations</a> · <a href="../">Home</a></p>
    <!-- This page as printed, made by tools/investigations/pdf.mjs: run it again after this script. -->
    <a class="btn" href="{PDF}" download type="application/pdf" title="This report as three A4 pages">⬇ Download PDF</a>
  </div>
  <h1>Northern NSW: bad water levels at Tyalgum Bridge and Boat Harbour</h1>
  <p class="meta">Investigation 04 · 7 December 2026 · Tyalgum Bridge (558088, ALERT 3467–3469) and Boat Harbour,
    Rous River (58204, ALERT 7153–7155), {term("legacy ALERT", T("Legacy ALERT"))} on 151.5 MHz, Brisbane hub ·
    <span class="pill">Open: possibilities ranked, nothing confirmed</span></p>

  <div class="tldr">
    <ul>
      <li><strong>Where it comes from.</strong> The bad values look to be on the air before our data capture's and the
        Bureau's routes part (see the assumption below the table):
        {nf(bh['fn_bad']['same'])} of the {nf(bh['fn']['bad'])} bad Boat Harbour
        {term("copies", T("Copy"))} our data capture took in since 7 November are in the Bureau's own record too,
        with the same value within 5 seconds. At Tyalgum {nf(ty['fn_bad']['same'])} of {nf(ty['fn']['bad'])} are, and
        {nf(ty['fn_bad']['other'])} more met a different value there.</li>
      <li><strong>How many sites.</strong> Tyalgum Bridge stands alone: {sh('tyalgum_br_tya', 0)} of its copies
        are bad. {len(tier2)} more of the {len(field)} NSW field stations our data capture hears here sit at 10–20%,
        Boat Harbour at {sh('boat_harbour_rous_r')}. The NSW median is {100 * med([r['share'] for r in field]):.1f}%;
        Gold Coast stations heard the same way, {100 * med([r['share'] for r in qld]):.1f}% (Figure 1).</li>
      <li><strong>One cause or several.</strong> No single repeater fits. Most repeaters that relay a badly hit
        station also relay a nearly clean one; Limpinwood, first only for Tyalgum and Eungella, is the
        exception. Bad copies at different stations coincide only {together:.1f} times as often as chance gives.
        The pattern fits several causes, perhaps with one shared by the stations around
        the Limpinwood and Kunghur repeaters.</li>
      <li><strong>Equipment, interference or a repeater.</strong> Everywhere, the damage mostly turns bits from 0 to 1
        ({pct(up, up + down)} of changed bits), most of all in the last byte. Whether a weak
        signal or interference would favour 0-to-1 changes is a question for the equipment owner. Tyalgum has by
        far the most {term("repeating transmissions", T("Repeating transmission"))} ({rep_long.get('tyalgum_br_tya', 0)};
        Eungella next with {rep_long.get('eungella_oxley_rive', 0)}), and they carry more wrong 1-bits as they
        go.</li>
      <li><strong>Canister boards and PLL.</strong> A fault in one station's radio, such as its PLL (phase-locked
        loop, which holds a radio on frequency), would fit Tyalgum standing alone. But our data capture hears these
        stations only as ALERT2 from Tallai, so it has no measure of their frequency: the data can neither show nor
        rule it out. Whether such a fault could cause this damage is a question for the owner.</li>
    </ul>
  </div>

  <div class="row wide">
    <div>
      <h2>Every station in the area, bad and good</h2>
      <p>Our data capture hears these stations almost wholly through the Tallai AL
        {term("concentrator", T("Concentrator"))}. We counted every copy of every station within 45 km from 6 November to 7 December. A copy counts as
        {term("bad", T("Bad copy"))} when it sits 16 counts or more from its transmission's clean value.</p>
      <p class="assume"><b>Assumption:</b> a real change of 16 counts (0.16 m of water level) between copies of
        one reading, seconds apart, is unlikely, so such a copy is taken as damaged.</p>
      <p>Most repeaters carry clean stations beside bad ones: Hartigans Hill is first for Boat Harbour
        ({sh('boat_harbour_rous_r')}) and Murwillumbah Bridge ({sh('murwillumbah_br')}), Kunghur for Doon Doon
        ({sh('doon_doon_mccabes_road')}) and Uki ({sh('uki_tweed_river')}). Neither the modelled
        {term("fade margin", T("Fade margin"))} of a station's best hop to any repeater
        ({term("rank correlation", T("Rank correlation"))} {rho:+.2f}, {n_rho} stations), nor distance, nor the
        hour of day ({100 * hr_sorted[0]:.1f}–{100 * hr_sorted[-2]:.1f}%; 1–2 am {100 * max(s for _, s in hr):.1f}%)
        sorts them.</p>
      <p><b>Repeater {term("pass ranges", T("Pass range"))}.</b> How open the repeaters are doesn't sort them
        either: the number of repeaters passing an address doesn't follow its bad share ({prt['rho_reps']:+.2f},
        {prt['n']} addresses). Hartigans Hill and Duranbah are recorded as feeding each other and both pass
        7148–7199, the one place a copy could loop if a repeater relays another's relay (not confirmed). The
        addresses they pass have the same median share as the rest ({100 * prt['med_loop']:.1f}% and
        {100 * prt['med_rest']:.1f}%). Only {", ".join(prt['tyalgum'][:-1])} and {prt['tyalgum'][-1]} pass Tyalgum's
        3467–3469, with {"a" if prt['tyalgum_loop'] else "no"} path back, which counts against a loop there. One
        station's addresses differ under the same repeaters (Eungella 7157 {100 * ash[7157]:.0f}%, 7158
        {100 * ash[7158]:.0f}%), so something tied to each reading seems to matter more.</p>
    </div>
    <figure>
      {svg_map(rows)}
      <figcaption>Figure 1. Bad share by station, 6 Nov – 7 Dec. Filled squares: a repeater's own
        sensors.</figcaption>
    </figure>
  </div>

  <h2>What a bad copy looks like</h2>
  <div class="row">
    <figure>
      {svg_example(ex)}
      <figcaption>Figure 2. A Tyalgum level repeat, {(ex['t0'] + L.AEST).day} {(ex['t0'] + L.AEST):%b %H:%M}.
        Blue: clean ({ex['ref']}); orange: bad.</figcaption>
    </figure>
    <div>
      <p>At Tyalgum, {nf(by['tyalgum_br_tya']['long'])} transmissions kept arriving for more than 20 seconds,
        {100 * gap_share:.0f}% of the gaps 9 to 14 seconds. In Figure 2 the clean value arrives four times, among
        {sum(c[2] for c in ex['copies'])} bad copies with {len({c[1] for c in ex['copies'] if c[2]})} different
        wrong values. Across these repeats, bad copies carry on average {g0:.2f} extra 1-bits in the first half of
        a repeat and {g1:.2f} in the second. Weekly
        shares since 19 October: Tyalgum's three addresses {weekly_range(fn, 'a:3467')}, {weekly_range(fn, 'a:3468')}
        and {weekly_range(fn, 'a:3469')}; Boat Harbour's level {weekly_range(fn, 'a:7153')}, with no repeats.</p>
      <p><b>Not new in late November.</b> Neither share shows a lasting step from 19 October. What changes on the charts around 26–28 November is the
        Bureau's coding: every Tyalgum row is MM from 27 November, after {nf(sum(ty_late.values()))} rows were
        loaded on the evenings of 27 and 28 November; Boat Harbour's MM rows become DD from 29 November, after
        {nf(sum(bh_late.values()))} rows were loaded at 09:45 that day. Our data capture also took in more of Tyalgum: {nf(weekly(fn, ['a:3468'])[dt.date(2026, 11, 30)]['n'])}
        copies of its level in the week from 30 November, against
        {nf(weekly(fn, ['a:3468'])[dt.date(2026, 11, 23)]['n'])} the week before.</p>
    </div>
  </div>
  <h2>The Bureau's own record and our data capture see the same bad values</h2>
  <table class="tally">
    <thead><tr><th>Level, 7 Nov – 7 Dec</th><th>Bureau's record</th><th>bad</th><th>Our data capture</th>
      <th>bad</th><th>ours bad, same in the Bureau's</th><th>different</th><th>none in 5 s</th></tr></thead>
    <tbody>
      {trow('Boat Harbour (7153)', bh, ' class="hl"')}
      {trow('Tyalgum Bridge (3468)', ty)}
    </tbody>
    <caption>Same counting rules for both. The Bureau's own record holds about 4 times the copies, perhaps as the Bureau hears more.</caption>
  </table>
  <p class="assume"><b>Assumption:</b> the Bureau's own record gets its copies by a route that avoids Tallai AL. If not,
    the matches show only that the damage is made before Tallai.</p>

</section>'''

    fnb, elb = ty['fn_bad'], bh['fn_bad']
    hi_bh = max(r[4] for r in bh['el_rows'] if isinstance(r[4], float))
    hi_ty = max(r[4] for r in ty['el_rows'] if isinstance(r[4], float))
    p2 = f'''
<section class="sheet">
  <h2>Repeaters that could come first, judged from the radio links</h2>
  <p>The pass ranges on record may have changed, so this ranking sets them aside: our best repeater finder
    modelled each station's own hop to every repeater within 60 km and, for those on Tallai's channel, the best
    way on to Tallai, on ~30 m terrain with omnidirectional antennas. Figures are modelled
    {term("fade margins", T("Fade margin"))} in dB, nothing measured; our map calls a link ok from 6 dB.</p>
  <table class="tally att reps">
    <thead><tr><th>#</th><th>Repeater <span class="tag">[repeater]</span></th><th>Score</th><th>Could hear (10%+ bad)</th>
      <th>Their bad a day</th><th>Their median</th><th>Way on to Tallai, dB</th>
      <th>Bad stations it could hear <span class="tag">[field]</span>, dB</th></tr></thead>
    <tbody>
      {"".join(rep_row(k, r) for k, r in enumerate(lm['reps'][:6]))}
    </tbody>
    <caption>Could hear: a modelled hop of 0 dB or more. Score: their bad copies a day (50+ 3, 10+ 2, 2+ 1) +
      share of them 10%+ bad (25%+ 2, 10%+ 1) + weakest hop on (under 0 dB 2, under 6 dB 1). * Not in its
      pass ranges on record.</caption>
  </table>
  <p>The model fits the data only loosely ({term("rank correlation", T("Rank correlation"))} {rho:+.2f},
    {n_rho} stations): the median bad share is {100 * bnd[15][1]:.1f}% where a station's best hop is 15 dB or more
    ({bnd[15][0]} stations), {100 * bnd[6][1]:.1f}% at 6–15 dB ({bnd[6][0]}), {100 * bnd[0][1]:.1f}% at 0–6 dB
    ({bnd[0][0]}) and {100 * bnd[-999][1]:.1f}% under 0 dB ({bnd[-999][0]}). Burringbar North Arm, Upper Burringbar
    Rd and Burringbar Ck run {min(100 * r['share'] for r in burr):.0f}–{max(100 * r['share'] for r in burr):.0f}% bad
    on hops of {min(lm['best'][r['station_id']][0] for r in burr):.0f}–{max(lm['best'][r['station_id']][0] for r in burr):.0f} dB,
    which a weak first hop would not explain; Tyalgum Bridge, at
    {db(lm['best']['tyalgum_br_tya'][0])} dB (Hartigans Hill) and
    {db(hop[('tyalgum_br_tya', 'limpinwood_bald_mountain')])} dB (Limpinwood), could fit one.
    The weakest ways on are Limpinwood's recorded feed to Hartigans Hill
    ({db(hop[('limpinwood_bald_mountain', 'murwillumbah_hartigans_hill')])} dB) and Kunghur's to Chincogan
    ({db(hop[('kunghur_the_junction', 'mullumbimby_chincoga')])} dB), where the repeats were seen. Against that,
    Tallebudgera Ck Rd's is {db(next(r['way'] for r in lm['reps'] if r['id'] == 'tallebudgera_ck_rd_al'))} dB and
    its stations are clean, and Tyalgum's copies arrive though the model gives Limpinwood no working way on: the
    model may read low there, or the copies may take another way, such as Hartigans Hill directly.
    {len(lm['deaf'])} stations it says no repeater hears are received, so its figures are a guide.</p>
  <p class="assume"><b>Assumption:</b> the positions, radios and antennas on file are what is at each site.</p>
  <h2>Stations that could come first</h2>
  <table class="tally att">
    <thead><tr><th>#</th><th>Station</th><th>Score</th><th>Bad share</th><th>Bad a day</th><th>Repeats</th>
      <th>What stands out</th></tr></thead>
    <tbody>
      {"".join(f'<tr{" class=hl" if k == 0 else ""}><td>{k + 1}</td><td>{esc(r["name"])}</td><td>{p}</td><td>{100 * r["share"]:.1f}%</td><td>{d:.1f}</td><td>{r["long"]}</td><td>{esc(n)}</td></tr>' for k, (p, d, r, n) in enumerate(att))}
    </tbody>
    <caption>The ten highest scores within 45 km, 6 Nov – 7 Dec. Score: bad share (20%+ 4 points, 10–20% 3,
      5–10% 2, 2–5% 1) + bad copies a day (5+ 2, 1.5+ 1) + repeating transmissions (10+ 2, 1+ 1). A guide to
      where attention could go first, not a measure of cause.</caption>
  </table>
  <div class="row wide">
    <div>
      <h2>The same kind of damage everywhere</h2>
      <p>Across every station in the area, a bad copy mostly has bits set to 1 that the clean value has at 0
        ({nf(up)} bits set, {nf(down)} cleared). From D5 up, the higher the bit, the more often it is set: {pct(top, up)} of
        the set bits are D8 to D10, the top of the value, which travels in the frame's last byte (Figure 3). At
        Tyalgum, {pct(ty['fn']['byte4'], ty['fn']['bad'])} of bad copies differ in that byte, and
        {pct(ty['fn']['up'], ty['fn']['bad'], 1)} read higher than the clean value.</p>
      <p>A legacy ALERT frame carries no checksum, so a receiver has no built-in way to catch a damaged value:
        a wrong top bit passes as a real reading. In the Bureau's own record a count is about 0.01 m, so a wrong D10 adds
        about 10 m, and every bit set (2,047) reads about 20 m: the top of the crosses on both charts
        ({hi_bh:.1f} and {hi_ty:.1f} m). A frame received with its last bits wrong would look like this; whether a weak
        signal, interference or a radio fault would favour 0-to-1 changes at the end is a question for the
        equipment owner.</p>
      <p>Our data capture hears Tyalgum almost wholly through Tallai ({nf(tya_rx['src'].get(11762, 0))} of
        {nf(tya_rx['n'])} copies, 4–7 December). Boat Harbour also arrives through a second ALERT2 source
        (33300); in those days only its copies via Tallai were bad.</p>
    </div>
    <figure>
      {svg_bits(bits)}
      <figcaption>Figure 3. In bad copies across the area, which bits differ from the clean value: set to 1
        (orange) or cleared to 0 (grey). Hover a bar for its counts.</figcaption>
    </figure>
  </div>

</section>

<section class="sheet">
  <h2>Possible causes, ranked by how well the data supports them</h2>
  <table class="tally rank">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col></colgroup>
    <thead><tr><th>Possibility</th><th>For</th><th>Against</th><th>What would tell it apart</th></tr></thead>
    <tbody>
      <tr><td>1. Weak or fading legacy links, station by station</td>
        <td>The same damage at stations all over the area: {pct(up, up + down)} of changed bits go 0 to 1,
          {pct(top, up)} of those in the last byte (Figure 3). NSW stations run about twice the Gold Coast's
          share. Tyalgum's best modelled hop is {db(lm['best']['tyalgum_br_tya'][0])} dB.</td>
        <td>Modelled margins don't predict the share (rank correlation {rho:+.2f}). It doesn't explain the
          repeats. Not confirmed that fading damages frames this way.</td>
        <td>Measured signal levels or {term("attenuator tests", T("Attenuator test"))} at a bad and a clean
          station on the same repeater.</td></tr>
      <tr><td>2. Copies relayed again around Limpinwood and Kunghur</td>
        <td>Repeats at Tyalgum ({rep_long.get('tyalgum_br_tya', 0)}), Eungella ({rep_long.get('eungella_oxley_rive', 0)}),
          Brays Creek ({rep_long.get('brays_creek_misty_mountain', 0)}) and Tyalgum Creek
          ({rep_long.get('tyalgum_creek', 0)}), often 9–14 s apart, gaining 1-bits as they go. That could fit a
          copy heard again and resent. Limpinwood's and Kunghur's modelled ways on are the area's weakest.</td>
        <td>Not confirmed that these repeaters can relay a copy twice. The register gives Tyalgum's addresses
          no path back. Doon Doon, also Kunghur's, is {sh('doon_doon_mccabes_road', 0)} bad with
          {rep_long.get('doon_doon_mccabes_road', 0)} repeat.</td>
        <td>The owner's answer on re-relay; a recording of 151.5 MHz near Limpinwood during a repeat.</td></tr>
      <tr><td>3. Something at Tyalgum itself</td>
        <td>All three of its addresses are hit; over three times the next field station's share; among the
          least-open relaying in the area.</td>
        <td>Eungella, 9 km away on the same repeater, repeats too, though far less.</td>
        <td>A recording at Tyalgum: are the repeats sent from there or relayed?</td></tr>
      <tr><td>4. Outside interference on 151.5 MHz</td>
        <td>Bad copies come together slightly more than chance ({together:.1f}×).</td>
        <td>Interference that follows the time of day would be expected to show; none clearly does (1–2 am is
          the high). Clean stations on the same repeaters at the same hours. Whether interference could
          favour 1-bits is a question for a radio specialist.</td>
        <td>A spectrum recording near Limpinwood or Tyalgum.</td></tr>
      <tr><td>5. A PLL fault in a legacy ("canister") radio</td>
        <td>A fault in one radio would fit Tyalgum standing alone, or the group around Limpinwood.</td>
        <td>Our data capture hears these stations only as ALERT2 from Tallai, so it has no measure of their frequency:
          the data can't test it. Most repeaters also carry clean stations.</td>
        <td>A frequency check of Tyalgum's and Limpinwood's radios; the owner's answer on what a PLL fault does
          to a frame.</td></tr>
      <tr><td>6. Made later, in our data capture's or the Bureau's chain</td>
        <td>At Tyalgum {nf(fnb['other'])} of our bad copies met a different value in the Bureau's own record.</td>
        <td>{pct(elb['same'], bh['fn']['bad'])} of our bad Boat Harbour copies are in the Bureau's own record with the same
          value.</td>
        <td>An export of the Bureau's own record that shows each copy's receive path.</td></tr>
    </tbody>
  </table>
  <p class="assume"><b>Assumption:</b> the register's pass ranges and feeds (North Coast diagram) are still
    current (the repeater ranking on page 2 does not rely on them).</p>

  <div class="two">
    <div>
      <h2>Questions for the equipment owner</h2>
      <ol>
        <li>What radio boards (the "canisters") are at Tyalgum, Eungella, Limpinwood and Kunghur, and how do
          they behave as a signal fades or if the PLL drifts?</li>
        <li>Can a legacy repeater relay a copy it heard from another repeater, or does it ignore repeats?</li>
        <li>Is Tyalgum set to send a reading more than once? How often?</li>
        <li>What do the Bureau's codes A, DD, MM, MX, PD, AN and ND mean, and what changed with the loads of 27–29
          November?</li>
        <li>Which repeaters does Tallai hear, and which route do the Bureau's own copies take?</li>
      </ol>
    </div>
    <div>
      <h2>What could be considered</h2>
      <ul>
        <li>A recording of 151.5 MHz near Limpinwood or Tyalgum during a repeat could show whether the repeats
          start at Tyalgum or at a repeater.</li>
        <li>An export of the Bureau's own record with each copy's receive path could show which repeater carries the bad copies.</li>
        <li>An export of the Bureau's own record from before 19 October could show whether and when Tyalgum's share changed.</li>
        <li>A radio check and attenuator test at Tyalgum and Eungella could be considered at the next routine
          visits.</li>
      </ul>
    </div>
  </div>

  <footer class="small">
    <p>Method: our raw readings of every station within 45 km of Boat Harbour, 6 November – 7 December
      2026 (the two sites from 15 October), from the public agent API; the exports of the Bureau's own record (UTC+10), 7 November –
      7 December; repeaters, pass ranges and modelled paths from the register; modelled hops from the best repeater finder,
      run 7 December. Copies of one reading are grouped when under
      15 s apart; a copy is bad 16 counts or more from the transmission's clean value (its lowest copy, unless
      that is a spike). Stations with fewer than 50 copies are left out. Attention scores and pass-range tests
      use the same 31 days. Data, queries, script: <code>data/investigations/2026-12-northern-nsw-bad-data/</code>,
      <code>tools/investigations/northern_nsw_bad_data.sql</code>,
      <code>tools/investigations/northern_nsw_bad_data.py</code>.</p>
    <p><b>Words used here.</b></p>
    <dl class="key">{"".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in WORDS)}</dl>
  </footer>
</section>'''

    desc = (f'Tyalgum Bridge sends {sh("tyalgum_br_tya", 0)} bad copies and Boat Harbour {sh("boat_harbour_rous_r", 0)}; '
            'the damage is on the air before the routes part and fits several causes, ranked here with what would tell them apart.')
    return f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Northern NSW bad data — Flood-Net investigation 04</title>
  <meta name="description" content="{esc(desc)}">
  <link rel="canonical" href="https://floodwarning.net/investigations/2026-12-northern-nsw-bad-data">
  <link rel="icon" type="image/svg+xml" href="../assets/icon-small.svg">
  <!-- Generated by tools/investigations/northern_nsw_bad_data.py from the files in
       data/investigations/2026-12-northern-nsw-bad-data/ (queries in
       tools/investigations/northern_nsw_bad_data.sql): edit the script and run it
       again rather than this file. Self-contained: no script, no font, no
       stylesheet to fetch; two A4 pages printed. -->
  <style>{css()}</style>
</head>
<body>
<main>{tag_kinds(p1)}{tag_kinds(p2)}
</main>
</body>
</html>
'''


def main():
    args = sys.argv[1:]
    if args and args[0] == '--area':
        write_area(args[1:])
    page = build(*read_area())
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(page)
    print('wrote', os.path.relpath(OUT, ROOT))


if __name__ == '__main__':
    main()
