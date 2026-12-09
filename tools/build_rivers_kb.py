#!/usr/bin/env python3
"""
build_rivers_kb.py — the data behind the 🌊 Rivers & Catchments tab.

WHAT IT MAKES
    data/rivers-kb.json, read when the tab first opens. Everything in it is
    worked out from files already in this repository; nothing is fetched:

      stations.json                    the stations, their basin, stream, type,
                                       flood classes
      data/rivers-au.json (+ tiles)    the Geofabric river lines (build_rivers.py)
      data/catchments-au/index.json    the area draining to each station
                                       (build_catchments.py)
      data/qld-basins.geojson          the 77 Queensland basin outlines
      data/flood-peaks.json            61,000 past flood peaks with their times

WHAT IT WORKS OUT
    * Which river feeds which. The Geofabric's NextDownID did not survive into
      rivers-au.json, so it is found again from the lines: a river's mouth is
      the downstream end of its line, and
      the river it flows into is the larger river whose line passes within
      JOIN_KM of that point. (The Geofabric draws each run downstream; this
      turns them round, so here every line starts at the mouth.)
    * Where each water-level station sits along its river, in km from the
      river's mouth ("chainage"), by projecting it onto the river's line. A
      station is put on the river its `stream` names, within MATCH_KM.
    * How long a flood takes to get from one station to the next, from the
      flood peaks both have recorded: for each peak upstream, the highest peak
      downstream inside a window that grows with the distance; the median of
      those gaps over at least MIN_EVENTS floods is the typical travel time.
      These are estimates from past peaks, not the Bureau's published travel
      times, and the tab says so.
    * Per basin: its area and outline, its rivers, its stations, and its
      flood history (peaks above the minor flood level, by year, and the
      floods that reached the most gauges).

    python3 tools/build_rivers_kb.py            # writes data/rivers-kb.json
"""
import json, glob, math, os, re, statistics, sys
from collections import defaultdict, Counter
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'rivers-kb.json')
Q = 10000
NEAR_KM = 0.6          # a gauge with no usable stream name this close to a river is on it
MATCH_KM = 4.0          # a station this close to a river of its stream's name is on it
GAP_KM = 60.0          # a lake or weir pool the line jumps
JOIN_KM = 1.5           # a mouth this close to a bigger river flows into it
MIN_AREA_SHOWN = 1500   # km²: rivers with no station still drawn when this big
SIMPLIFY_DEG = 0.004    # the tab draws a basin, not a reach: ~400 m is plenty
MIN_EVENTS = 3          # floods needed before a travel time is quoted
WL_TYPES = ('auto_water_level', 'manual_water_level')
# The network's own patch of the country (Queensland and northern NSW).
BOX = (137.5, -34.5, 154.0, -10.0)


def rel(p):
    return os.path.join(ROOT, p)


# ── Encoded polylines (Google's algorithm, latitude first) ──────────────────
def dec(s, q=Q):
    pts, i, lat, lon = [], 0, 0, 0
    while i < len(s):
        for k in (0, 1):
            sh = r = 0
            while True:
                b = ord(s[i]) - 63; i += 1
                r |= (b & 0x1f) << sh; sh += 5
                if b < 0x20:
                    break
            v = ~(r >> 1) if r & 1 else r >> 1
            if k == 0:
                lat += v
            else:
                lon += v
        pts.append((lat / q, lon / q))
    return pts


def enc(pts, q=1000):
    out, plat, plon = [], 0, 0
    for lat, lon in pts:
        a, b = round(lat * q), round(lon * q)
        for v in (a - plat, b - plon):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63)); v >>= 5
            out.append(chr(v + 63))
        plat, plon = a, b
    return ''.join(out)


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(h)))


def simplify(pts, tol):
    """Douglas–Peucker in degrees (good enough at this scale)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (y1, x1), (y2, x2) = pts[i], pts[j]
        dx, dy = x2 - x1, y2 - y1
        L = dx * dx + dy * dy
        best, bi = -1, -1
        for k in range(i + 1, j):
            y, x = pts[k]
            if L == 0:
                d = (x - x1) ** 2 + (y - y1) ** 2
            else:
                t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / L))
                d = (x - x1 - t * dx) ** 2 + (y - y1 - t * dy) ** 2
            if d > best:
                best, bi = d, k
        if best > tol * tol:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]


def in_box(b):
    w, s, e, n = b
    return not (e < BOX[0] or w > BOX[2] or n < BOX[1] or s > BOX[3])


# ── Rivers: every run, laid out from the mouth upward ──────────────────────
def load_rivers():
    r = json.load(open(rel('data/rivers-au.json')))
    runs = defaultdict(list)
    for i, rv in enumerate(r['rivers']):
        if not in_box(rv[3]):
            continue
        for band, line, n in rv[4]:
            runs[i].append((band, dec(line)))
    for f in glob.glob(rel('data/rivers-au/*.json')):
        t = json.load(open(f))
        for ri, band, line, n in t['runs']:
            if in_box(r['rivers'][ri][3]):
                runs[ri].append((band, dec(line)))
    rivers = {}
    for i, rs in runs.items():
        name, area, length, box = r['rivers'][i][:4]
        rivers[i] = dict(i=i, name=name, area=area, length=length, box=box, runs=lay_out(rs))
        rr = rivers[i]['runs']
        rivers[i]['mouth'] = rr[0]['pts'][0]
        rivers[i]['main'] = max(x['ch'][-1] for x in rr)
    return rivers


def lay_out(brs):
    """Each run with the chainage (km up from the river's mouth) of every point.

    The mouth is where a run in the biggest drainage band ends without
    another run going on from it. Every other run hangs off
    the run its start is nearest, up to GAP_KM away (a lake, a weir pool, a
    reach the layer leaves out), taken nearest first, so a braided channel or
    an anabranch gets the chainage of the point it leaves the main line at."""
    # The Geofabric draws each run downstream, source to sea; turn them round.
    rs = [dict(band=b, pts=p[::-1], cum=cumulative(p[::-1])) for b, p in sorted(brs, key=lambda x: x[0])]
    ends = {x['pts'][-1] for x in rs}
    top = [x for x in rs if x['band'] == rs[0]['band']]
    heads = [x for x in top if x['pts'][0] not in ends] or top
    # Several runs can start where none ends (after a gap). The mouth is the
    # one whose start is furthest from where any other run ends.
    head = max(heads, key=lambda x: min([km(x['pts'][0], e) for e in ends if e != x['pts'][-1]] or [0]))
    head['base'] = 0.0
    head['ch'] = head['cum']
    left = [x for x in rs if x is not head]
    best = {id(x): (1e9, 0) for x in left}
    done, y = [head], head

    def attach(y):
        w, s_, e, n = box_of(y['pts'], GAP_KM / 100)
        for x in left:
            la, lo = x['pts'][0]
            if not (w <= lo <= e and s_ <= la <= n):
                continue
            d, c = project_run(y, x['pts'][0])
            if d < best[id(x)][0]:
                best[id(x)] = (d, c)

    attach(head)
    while left:
        x = min(left, key=lambda x: best[id(x)][0])
        d, c = best[id(x)]
        if d > GAP_KM:
            break
        x['base'] = c + d
        x['ch'] = [x['base'] + v for v in x['cum']]
        done.append(x); left.remove(x)
        attach(x)
    for x in done:
        x['ch'] = [x['base'] + c for c in x['cum']]
    return done


def box_of(pts, pad):
    return (min(p[1] for p in pts) - pad, min(p[0] for p in pts) - pad,
            max(p[1] for p in pts) + pad, max(p[0] for p in pts) + pad)


def cumulative(path):
    c = [0.0]
    for a, b in zip(path, path[1:]):
        c.append(c[-1] + km(a, b))
    return c


def project_run(run, p):
    """(distance off the run km, chainage km) of p's nearest point on it."""
    path, ch = run['pts'], run.get('ch') or [run['base'] + c for c in run['cum']]
    if len(path) == 1:
        return km(p, path[0]), ch[0]
    best = (1e9, 0)
    coslat = math.cos(math.radians(p[0]))
    for k in range(len(path) - 1):
        (y1, x1), (y2, x2) = path[k], path[k + 1]
        dx, dy = (x2 - x1) * coslat, y2 - y1
        L = dx * dx + dy * dy
        px, py = (p[1] - x1) * coslat, p[0] - y1
        t = 0 if L == 0 else max(0, min(1, (px * dx + py * dy) / L))
        q = (y1 + t * (y2 - y1), x1 + t * (x2 - x1))
        d = km(p, q)
        if d < best[0]:
            best = (d, ch[k] + t * (ch[k + 1] - ch[k]))
    return best


def project(river, p):
    best = (1e9, 0)
    for run in river['runs']:
        b = project_run(run, p)
        if b[0] < best[0]:
            best = b
    return best


# ── Basins ──────────────────────────────────────────────────────────────────
def pip(pt, ring):
    y, x = pt
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def load_basins(stations_doc):
    g = json.load(open(rel('data/qld-basins.geojson')))
    cat = {c['basin_no']: c for c in stations_doc['catchments']}
    out = {}
    for f in g['features']:
        p = f['properties']
        no = str(p.get('BASIN_NO') or p.get('basin_no') or p.get('BasinNo') or '')
        c = cat.get(no)
        if not c:
            continue
        geom = f['geometry']
        polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
        rings = [poly[0] for poly in polys]
        out[c['id']] = dict(c=c, rings=rings,
                            box=[min(x for r in rings for x, y in r), min(y for r in rings for x, y in r),
                                 max(x for r in rings for x, y in r), max(y for r in rings for x, y in r)])
    return out


def basin_of_point(basins, pt):
    for bid, b in basins.items():
        w, s, e, n = b['box']
        if not (w <= pt[1] <= e and s <= pt[0] <= n):
            continue
        if any(pip(pt, r) for r in b['rings']):
            return bid
    return None


PREFIX = {'STH': 'SOUTH', 'NTH': 'NORTH', 'NORTHERN': 'NORTH', 'SOUTHERN': 'SOUTH', 'E': 'EAST', 'W': 'WEST'}
ABBR = {'R': 'RIVER', 'CK': 'CREEK', 'CR': 'CREEK', 'BR': 'BRANCH', 'TRIB': 'TRIBUTARY'}


def stream_name(s):
    w = re.sub(r'[.]', ' ', s.upper()).split()
    if w and w[0] in PREFIX:
        w[0] = PREFIX[w[0]]
    if w and w[-1] in ABBR:
        w[-1] = ABBR[w[-1]]
    return ' '.join(w)


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')


# ── Flood peaks ─────────────────────────────────────────────────────────────
def load_peaks():
    fp = json.load(open(rel('data/flood-peaks.json')))
    out = {}
    for g in fp['gauges']:
        ps = []
        for p in g['peaks']:
            date, t, h = p[0], p[1], p[2]
            if len(date) != 10 or h is None:
                continue
            try:
                ps.append((datetime.fromisoformat(date + 'T' + (t or '12:00')), h))
            except ValueError:
                pass
        if ps:
            out[g['bureau_number']] = sorted(ps)
    return out


def travel_time(up, down, dist_km):
    """Median hours from a peak upstream to the crest downstream, or None."""
    if not up or not down:
        return None
    # A flood wave moves at about 1–6 km/h in these rivers; look as far as a
    # slow one would get, and never less than a day.
    win = timedelta(hours=max(24, min(240, dist_km / 0.8)))
    hs_up = sorted(h for _, h in up)
    big = hs_up[int(len(hs_up) * 0.5)] if len(hs_up) >= 4 else hs_up[0]
    lags, used = [], set()
    for t, h in up:
        if h < big:
            continue
        cand = [(hd, td) for td, hd in down if t - timedelta(hours=2) <= td <= t + win]
        if not cand:
            continue
        hd, td = max(cand)
        if td in used:
            continue
        used.add(td)
        lags.append((td - t).total_seconds() / 3600)
    if len(lags) < MIN_EVENTS:
        return None
    lags.sort()
    med = statistics.median(lags)
    q1, q3 = lags[len(lags) // 4], lags[(3 * len(lags)) // 4]
    # Wildly scattered gaps mean the peaks are not the same floods.
    if q3 - q1 > max(24, med * 1.5):
        return None
    return dict(h=round(med, 1), lo=round(max(0, q1), 1), hi=round(q3, 1), n=len(lags))


# ── Main ────────────────────────────────────────────────────────────────────
def main():
    sdoc = json.load(open(rel('stations.json')))
    stations = [s for s in sdoc['stations'] if s.get('enabled', True) and s.get('lat') is not None]
    areas = json.load(open(rel('data/catchments-au/index.json')))['stations']
    peaks = load_peaks()
    basins = load_basins(sdoc)
    print(f'basins with outlines: {len(basins)}', file=sys.stderr)
    rivers = load_rivers()
    by_name = defaultdict(list)
    for r in rivers.values():
        by_name[r['name']].append(r)
    print(f'rivers in the box: {len(rivers)}', file=sys.stderr)

    # Stations on rivers.
    def basin_id(s):
        if s['catchment_ids']:
            return s['catchment_ids'][0]
        return 'nsw_' + slug(s['basin']) if s.get('basin') else None

    # Every river point on a grid, for the nearest-river lookups below.
    grid = defaultdict(list)
    for r in rivers.values():
        for run in r['runs']:
            for p, c in zip(run['pts'], run['ch']):
                grid[(int(p[0] * 20), int(p[1] * 20))].append((r['i'], p, c))
    on = defaultdict(list)   # river i → [(chainage, station)]
    placed = set()
    for s in stations:
        if s.get('station_type') not in WL_TYPES or not s.get('stream'):
            continue
        p = (s['lat'], s['lon'])
        best = None
        for r in by_name.get(stream_name(s['stream']), []):
            w, so, e, n = r['box']
            if not (w - 0.1 <= p[1] <= e + 0.1 and so - 0.1 <= p[0] <= n + 0.1):
                continue
            d, c = project(r, p)
            if d <= MATCH_KM and (best is None or d < best[0]):
                best = (d, c, r)
        if best:
            on[best[2]['i']].append((best[1], s))
            placed.add(s['id'])

    # A gauge with no stream name (New South Wales' lists carry none), or one
    # whose name matched nothing: the river within NEAR_KM of it, if one is.
    for s in stations:
        if s.get('station_type') not in WL_TYPES or s['id'] in placed:
            continue
        p = (s['lat'], s['lon'])
        gy, gx = int(p[0] * 20), int(p[1] * 20)
        best = None
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for ri, q, c in grid.get((gy + dy, gx + dx), ()):
                    d = km(p, q)
                    if d <= NEAR_KM and (best is None or d < best[0]):
                        best = (d, ri)
        if best:
            d, c = project(rivers[best[1]], p)
            on[best[1]].append((c, s))
            placed.add(s['id'])

    for r in rivers.values():
        m = r['mouth']
        gy, gx = int(m[0] * 20), int(m[1] * 20)
        best = None
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for ri, q, c in grid.get((gy + dy, gx + dx), ()):
                    o = rivers[ri]
                    if ri == r['i'] or o['area'] <= r['area']:
                        continue
                    d = km(m, q)
                    if d <= JOIN_KM and (best is None or d < best[0]):
                        best = (d, ri, c)
        r['parent'], r['at_km'] = (best[1], round(best[2], 1)) if best else (None, None)

    # Which rivers to keep: those with a station, the ones they flow into, and
    # the big ones, all inside the network's box.
    keep = set(on)
    for i in list(keep):
        j = rivers[i]['parent']
        while j is not None and j not in keep:
            keep.add(j); j = rivers[j]['parent']
    for r in rivers.values():
        if r['area'] >= MIN_AREA_SHOWN:
            keep.add(r['i'])
            j = r['parent']
            while j is not None and j not in keep:
                keep.add(j); j = rivers[j]['parent']

    # A river's basin: the basin most of its stations are in; failing that,
    # the basin its middle point is in.
    for i in keep:
        r = rivers[i]
        votes = Counter(basin_id(s) for _, s in on.get(i, []) if basin_id(s))
        if votes:
            r['basin'] = votes.most_common(1)[0][0]
        else:
            pts = r['runs'][0]['pts']
            r['basin'] = basin_of_point(basins, pts[len(pts) // 2])

    # Stops: co-located stations on a river (an AL and a TM at one gauge) are
    # one stop.
    stops = {}
    river_stops = defaultdict(list)
    for i, lst in on.items():
        if i not in keep:
            continue
        lst.sort(key=lambda x: x[0])
        groups = []
        for c, s in lst:
            if groups and abs(groups[-1][0] - c) < 1.0:
                groups[-1][1].append(s)
            else:
                groups.append([c, [s]])
        for c, ss in groups:
            ss.sort(key=lambda s: (s.get('station_type') != 'auto_water_level', s['name']))
            key = ss[0]['id']
            a = [areas[s['id']][0] for s in ss if s['id'] in areas]
            fc = next((s['flood_classes'][-1] for s in ss if s.get('flood_classes')), None)
            rec = None
            for s in ss:
                for t, h in peaks.get(s['station_number'], []):
                    if rec is None or h > rec[1]:
                        rec = (t, h)
            stop = dict(key=key, ids=[s['id'] for s in ss], name=ss[0]['name'], km=round(c, 1),
                        lat=round(ss[0]['lat'], 4), lon=round(ss[0]['lon'], 4),
                        area=max(a) if a else None, river=i)
            if fc:
                stop['fc'] = [fc.get('minor_m'), fc.get('moderate_m'), fc.get('major_m')]
            if rec:
                stop['rec'] = [rec[0].strftime('%Y-%m-%d'), rec[1]]
            stops[key] = stop
            river_stops[i].append(key)

    # Legs between consecutive stops downstream, and from a tributary's last
    # stop to the first stop below the junction on the river it joins.
    def peaks_of(key):
        best = []
        for sid in stops[key]['ids']:
            s = next(x for x in stations if x['id'] == sid)
            ps = peaks.get(s['station_number'], [])
            if len(ps) > len(best):
                best = ps
        return best

    legs = []
    def add_leg(a, b, dist):
        tt = travel_time(peaks_of(a), peaks_of(b), dist)
        leg = dict(a=a, b=b, km=round(dist, 1))
        if tt:
            leg.update(tt)
        legs.append(leg)

    for i, keys in river_stops.items():
        ks = sorted(keys, key=lambda k: -stops[k]['km'])   # upstream first
        for a, b in zip(ks, ks[1:]):
            add_leg(a, b, stops[a]['km'] - stops[b]['km'])
        # Into the river it joins.
        r = rivers[i]
        dist = stops[ks[-1]]['km']
        j, at = r['parent'], r['at_km']
        while j is not None and j in keep:
            below = [k for k in river_stops.get(j, []) if stops[k]['km'] < at]
            if below:
                b = max(below, key=lambda k: stops[k]['km'])
                add_leg(ks[-1], b, dist + at - stops[b]['km'])
                break
            dist += at
            j, at = rivers[j]['parent'], rivers[j]['at_km']

    # Basins.
    bout = {}
    for bid, b in basins.items():
        c = b['c']
        bout[bid] = dict(id=bid, name=c['name'], no=c['basin_no'], area=round(c['area_sqkm']),
                         division=c.get('division'), region=c.get('region'),
                         box=[round(v, 3) for v in b['box']],
                         rings=[enc(simplify([(y, x) for x, y in r], 0.01)) for r in b['rings'] if len(r) > 20])
    for s in stations:
        bid = basin_id(s)
        if bid and bid.startswith('nsw_') and bid not in bout:
            bout[bid] = dict(id=bid, name=s['basin'], no=None, area=None, division='New South Wales',
                             region='New South Wales', box=None, rings=[])
    for b in bout.values():
        b.update(n=0, wl=0, rain=0)
    for s in stations:
        bid = basin_id(s)
        if bid in bout:
            bout[bid]['n'] += 1
            t = s.get('station_type') or ''
            if t in WL_TYPES:
                bout[bid]['wl'] += 1
            elif 'rain' in t:
                bout[bid]['rain'] += 1
    for i in keep:
        r = rivers[i]
        if r['basin'] in bout and bout[r['basin']]['area'] is None:
            pass
    # NSW basins have no outline here: their area is the area draining
    # through the mouth of their biggest river.
    for i in keep:
        r = rivers[i]
        b = bout.get(r['basin'])
        if b and b['id'].startswith('nsw_'):
            b['area'] = max(b['area'] or 0, r['area'])

    # Flood history per basin: peaks at or above a stop's minor flood level,
    # by year, and the floods that reached the most gauges.
    hist = {}
    for bid in bout:
        years = Counter()
        events = []
        for key, st in stops.items():
            if rivers[st['river']]['basin'] != bid or not st.get('fc') or st['fc'][0] is None:
                continue
            minor, mod, major = st['fc']
            for sid in st['ids'][:1]:
                s = next(x for x in stations if x['id'] == sid)
                for t, h in peaks.get(s['station_number'], []):
                    if h >= minor:
                        years[t.year] += 1
                        cls = 3 if major and h >= major else 2 if mod and h >= mod else 1
                        events.append((t, key, h, cls))
        events.sort()
        clusters = []
        for t, key, h, cls in events:
            if clusters and t - clusters[-1]['end'] <= timedelta(days=6):
                c = clusters[-1]
                c['end'] = t
                c['at'][key] = max(c['at'].get(key, (0, 0)), (cls, h))
            else:
                clusters.append(dict(start=t, end=t, at={key: (cls, h)}))
        top = sorted(clusters, key=lambda c: (-len(c['at']), -sum(v[0] for v in c['at'].values())))[:6]
        if years:
            hist[bid] = dict(
                years={str(y): n for y, n in sorted(years.items())},
                floods=[dict(start=c['start'].strftime('%Y-%m-%d'), end=c['end'].strftime('%Y-%m-%d'),
                             gauges=len(c['at']),
                             major=sum(1 for v in c['at'].values() if v[0] == 3),
                             moderate=sum(1 for v in c['at'].values() if v[0] == 2),
                             at={k: v[0] for k, v in c['at'].items()})
                        for c in sorted(top, key=lambda c: c['start'], reverse=True)])

    # The rivers out.
    rout = []
    idx = {}
    for i in sorted(keep, key=lambda i: -rivers[i]['area']):
        idx[i] = len(rout)
        rout.append(i)
    rlist = []
    for i in rout:
        r = rivers[i]
        rlist.append(dict(name=r['name'].title().replace("'S", "'s"), area=r['area'], len=round(r['length'], 1),
                          basin=r['basin'], parent=idx.get(r['parent']), at=r['at_km'],
                          main=round(r['main'], 1),
                          lines=[enc(simplify(run['pts'], SIMPLIFY_DEG)) for run in r['runs']],
                          stops=sorted(river_stops.get(i, []), key=lambda k: stops[k]['km'])))
    for st in stops.values():
        st['river'] = idx[st['river']]
    # A river whose parent is out of the kept set still says where it goes.
    for i, rr in zip(rout, rlist):
        p = rivers[i]['parent']
        if p is not None and p not in idx:
            rr['into'] = rivers[p]['name'].title()

    # The country's biggest rivers, for scale: one row per name, the largest.
    full = json.load(open(rel('data/rivers-au.json')))['rivers']
    seen, national = set(), []
    for name, area, length, box, _ in full:
        # A short stretch with a huge area is a piece of a bigger river near its
        # mouth (the Murray's channels and backwaters): only real rivers count.
        if name in seen or 'CHANNEL' in name or 'ANABRANCH' in name or length < 250:
            continue
        seen.add(name)
        # "RIVER MURRAY" is South Australia's name for the Murray River.
        alias = re.sub(r'^RIVER (.+)$', r'\1 RIVER', name)
        if alias != name:
            if alias in seen:
                continue
            seen.add(alias)
            name = alias
        national.append(dict(name=name.title(), area=area, len=round(length), lon=round((box[0] + box[2]) / 2, 2),
                             lat=round((box[1] + box[3]) / 2, 2)))
        if len(national) >= 40:
            break

    used_basins = {r['basin'] for r in rlist} | {b for b in bout if bout[b]['n']}
    doc = dict(
        meta=dict(
            built=datetime.now().strftime('%Y-%m-%d'), built_by='tools/build_rivers_kb.py',
            sources=[
                'Rivers and catchment areas: Geofabric v3.3 © Commonwealth of Australia (Bureau of Meteorology), CC BY 4.0',
                'Basin outlines: Queensland drainage basins (Bureau of Meteorology)',
                'Flood peaks and flood classes: Bureau of Meteorology flood warning station lists and peak records, as held by Flood-Net',
            ],
            travel_note=('Travel times are estimates worked out from past flood peaks recorded at both stations: '
                         'the median gap between a peak upstream and the crest downstream, over at least '
                         f'{MIN_EVENTS} floods. They are not the Bureau\'s published travel times.'),
            counts=dict(rivers=len(rlist), stops=len(stops), legs=len(legs),
                        timed=sum(1 for l in legs if 'h' in l)),
            format=('rivers[i]: name, area (km² draining through its mouth), len (km, all its reaches), basin, '
                    'parent (index of the river it flows into, or null), at (km up the parent where it joins), '
                    'main (km from the mouth to its furthest point), lines (encoded polylines at 1/1000°, each drawn mouth-first), stops (keys, mouth first), '
                    'into (name of a river it flows into that is not listed). stops[key]: ids (station ids), '
                    'name, km (up from the river\'s mouth), lat, lon, area (km² draining to it), river, '
                    'fc ([minor, moderate, major] m), rec ([date, height m] highest recorded peak). '
                    'legs: a (upstream stop), b (downstream stop), km, h/lo/hi (median and quartile hours), n (floods).'),
        ),
        basins=[bout[b] for b in sorted(bout, key=lambda b: -(bout[b]['area'] or 0)) if b in used_basins],
        rivers=rlist, stops=stops, legs=legs, history=hist, national=national,
    )
    with open(OUT, 'w') as f:
        json.dump(doc, f, separators=(',', ':'))
    print(f'wrote {OUT}: {os.path.getsize(OUT) // 1024} KB, {doc["meta"]["counts"]}', file=sys.stderr)


if __name__ == '__main__':
    main()
