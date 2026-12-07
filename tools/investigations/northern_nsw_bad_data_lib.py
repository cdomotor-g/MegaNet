"""Flood-Net investigation 04: the counting, kept apart from the page.

Every rule the report quotes is here, once:

- A *copy* is one row: one reading as one receiver heard it.
- A *transmission* is the copies of one address that arrive with no gap over
  GAP_S seconds between them. A legacy ALERT frame has no time of its own, so
  every copy of one transmission (by every repeater) lands within seconds.
- A transmission's *reference value* is its lowest copy, unless that lowest copy
  is itself a spike against the transmissions either side (both more than
  BAD_COUNTS away, and they agree with each other), when it is the mean of those
  two. Damage nearly always reads high (see `only_ones_added`), which is why the
  lowest copy is the starting point.
- A copy is *bad* when it is BAD_COUNTS or more from its transmission's reference.
  16 counts is 0.16 m of water level or 16 tips of rain; a real change between
  two copies seconds apart is never that large.
- A *repeating* transmission lasts more than LONG_S seconds and has at least
  LONG_N copies.
"""
import bisect
import collections
import csv
import datetime as dt

GAP_S = 15
BAD_COUNTS = 16
LONG_S = 20
LONG_N = 4
AEST = dt.timedelta(hours=10)


def popcount(n):
    return bin(n).count('1')


def parse_utc(s):
    t = dt.datetime.fromisoformat(s)
    return t.replace(tzinfo=None) - (t.utcoffset() or dt.timedelta(0))


def elements_rows(path):
    """An Elements 360 export: (utc time, raw value, quality code, receive time utc).
    Its times are UTC+10 (checked against Flood-Net's copies: 0 matches at +9 or
    +11 hours, 973 and 1,272 at +10)."""
    out = []
    for r in csv.DictReader(open(path, newline='')):
        out.append((dt.datetime.fromisoformat(r['Reading']) - AEST, int(r['Raw Value']),
                    r['Data Quality'], dt.datetime.fromisoformat(r['Receive']) - AEST,
                    float(r['Value'])))
    out.sort()
    return out


def transmissions(copies):
    """copies: sorted [(t, value, ...)] of one address -> list of lists."""
    out, cur = [], []
    for c in copies:
        if cur and (c[0] - cur[-1][0]).total_seconds() > GAP_S:
            out.append(cur)
            cur = []
        cur.append(c)
    if cur:
        out.append(cur)
    return out


def classify(copies):
    """Mark every copy good or bad. Returns a list of dicts, one a transmission:
    {t0, t1, ref, copies: [(t, v, bad, extra...)], long}."""
    tx = transmissions(copies)
    mins = [min(c[1] for c in b) for b in tx]
    out = []
    for i, b in enumerate(tx):
        ref = mins[i]
        if 0 < i < len(tx) - 1:
            p, n = mins[i - 1], mins[i + 1]
            if abs(ref - p) >= BAD_COUNTS and abs(ref - n) >= BAD_COUNTS and abs(p - n) < BAD_COUNTS:
                ref = round((p + n) / 2)
        cs = [(c[0], c[1], abs(c[1] - ref) >= BAD_COUNTS) + tuple(c[2:]) for c in b]
        dur = (b[-1][0] - b[0][0]).total_seconds()
        out.append({'t0': b[0][0], 't1': b[-1][0], 'ref': ref, 'copies': cs,
                    'long': dur > LONG_S and len(b) >= LONG_N})
    return out


def flat(txs):
    return [(c, tx['ref']) for tx in txs for c in tx['copies']]


def summary(txs):
    cs = flat(txs)
    bad = [(c, ref) for c, ref in cs if c[2]]
    up = sum(1 for c, ref in bad if c[1] > ref)
    ones = sum(1 for c, ref in bad if (c[1] & ref) == ref)
    rep = 0
    for tx in txs:
        cnt = collections.Counter(c[1] for c in tx['copies'] if c[2])
        rep += sum(n for n in cnt.values() if n >= 2)
    b3 = sum(1 for c, ref in bad if (c[1] ^ ref) & 0x1f)
    b4 = sum(1 for c, ref in bad if (c[1] ^ ref) & 0x7e0)
    return {
        'copies': len(cs), 'bad': len(bad), 'tx': len(txs),
        'tx_bad': sum(1 for tx in txs if any(c[2] for c in tx['copies'])),
        'long': sum(1 for tx in txs if tx['long']),
        'up': up, 'only_ones_added': ones, 'repeated_bad': rep,
        'byte3': b3, 'byte4': b4,
    }


def match(a_copies, b_times_vals, window_s=5):
    """For each copy in a (t, v, bad, ...), what b has within window_s seconds:
    'same' (that value), 'other' (only other values) or 'none'."""
    bt = [t for t, _ in b_times_vals]
    w = dt.timedelta(seconds=window_s)
    out = []
    for c in a_copies:
        i = bisect.bisect_left(bt, c[0] - w)
        same = other = False
        while i < len(bt) and bt[i] <= c[0] + w:
            if b_times_vals[i][1] == c[1]:
                same = True
            else:
                other = True
            i += 1
        out.append('same' if same else ('other' if other else 'none'))
    return out


# ── the area-wide tests ─────────────────────────────────────────────────────────

def area_tests(raw_rows, area, paths):
    """raw_rows: dicts with station_id, t, addr, value_raw (every field station
    within 45 km, from the API). Returns (per-station rows, bit counts, hour
    counts, co-occurrence, transmissions by station)."""
    by = collections.defaultdict(set)
    for r in raw_rows:   # a reading is unique by address, time and value (reading_pkey)
        if r['addr'].startswith('a:'):
            by[(r['station_id'], r['addr'])].add((parse_utc(r['t']), int(r['value_raw'])))
    per = collections.defaultdict(collections.Counter)
    bits = collections.Counter()          # (bit, 'up'|'down') over bad copies
    hours = collections.Counter()         # (hour AEST, 'n'|'bad')
    txs_by_station = collections.defaultdict(list)
    for (sid, addr), cp in by.items():
        txs = classify(sorted(cp))
        txs_by_station[sid] += txs
        for k, v in summary(txs).items():
            per[sid][k] += v
        for tx in txs:
            for c in tx['copies']:
                h = (c[0] + AEST).hour
                hours[(h, 'n')] += 1
                if c[2]:
                    hours[(h, 'bad')] += 1
                    d = c[1] ^ tx['ref']
                    for k in range(11):
                        if d >> k & 1:
                            bits[(k, 'up' if c[1] >> k & 1 else 'down')] += 1
    rows = []
    for sid, c in per.items():
        s = area.get(sid, {})
        items = ((paths.get(sid) or {}).get('repeaters') or {}).get('items') or []
        reps = [i['id'] for i in items if i['id'] != sid]
        margins = [(i.get('first_hop') or {}).get('margin_db') for i in items if i['id'] != sid]
        margins = [m for m in margins if m is not None]
        rows.append({
            'station_id': sid, 'name': s.get('name', sid), 'lat': s.get('lat'), 'lon': s.get('lon'),
            'distance_km': s.get('distance_km'), 'repeater': 'repeater' in (s.get('roles') or []),
            'copies': c['copies'], 'bad': c['bad'], 'tx': c['tx'], 'tx_bad': c['tx_bad'], 'long': c['long'],
            'up': c['up'], 'only_ones_added': c['only_ones_added'], 'byte3': c['byte3'], 'byte4': c['byte4'],
            'repeaters': '|'.join(reps), 'best_first_hop_db': max(margins) if margins else '',
        })
    rows.sort(key=lambda r: -r['bad'] / max(r['copies'], 1))
    return rows, bits, hours, txs_by_station


def together(txs_by_station, stations, window_s=120):
    """Do stations go bad together? For each transmission of `stations`, was a
    transmission of another of them (Tyalgum Bridge left out: it would swamp
    the rest), within window_s, bad? Each group's bad transmissions are compared
    with what its stations' own overall rates predict, so a busy, often-bad
    station can't make the clustering by itself."""
    ev = []
    for sid in stations:
        for tx in txs_by_station.get(sid, []):
            ev.append((tx['t0'], sid, any(c[2] for c in tx['copies'])))
    ev.sort()
    rate = collections.Counter()
    for _, sid, bad in ev:
        rate[(sid, 'n')] += 1
        rate[(sid, 'bad')] += bad
    ts = [e[0] for e in ev]
    w = dt.timedelta(seconds=window_s)
    out = collections.Counter()
    for t, sid, bad in ev:
        i, j = bisect.bisect_left(ts, t - w), bisect.bisect_right(ts, t + w)
        nb = [e for e in ev[i:j] if e[1] != sid and e[1] != 'tyalgum_br_tya']
        if not nb or sid == 'tyalgum_br_tya':
            continue
        key = 'neighbour bad' if any(e[2] for e in nb) else 'neighbours clean'
        out[(key, 'n')] += 1
        out[(key, 'bad')] += bad
        out[(key, 'expected')] += rate[(sid, 'bad')] / rate[(sid, 'n')]
    return out


def spearman(xs, ys):
    def rank(v):
        order = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(v):
            j = i
            while j + 1 < len(v) and v[order[j + 1]] == v[order[i]]:
                j += 1
            for k in range(i, j + 1):
                r[order[k]] = (i + j) / 2
            i = j + 1
        return r
    rx, ry = rank(xs), rank(ys)
    n = len(xs)
    mx, my = sum(rx) / n, sum(ry) / n
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = (sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry)) ** 0.5
    return num / den if den else 0.0
