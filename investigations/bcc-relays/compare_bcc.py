"""Compare Brisbane City Council's telemetry sensor list with Flood-Net's stations.json.
Inputs (downloaded read-only from data.brisbane.qld.gov.au, see README.md):
  bcc_telemetry_metadata.csv  (dataset telemetry-sensors-rainfall-and-stream-heights-metadata)
  bcc_telemetry_readings_header.txt (column names of the readings dataset 170171cc-...)
Outputs: bcc_sensors.csv, bcc_vs_floodnet.csv, floodnet_ids_1700_1800.csv
Run: python compare_bcc.py   (from this folder; reads ../../stations.json)"""
import csv, json, math, collections, os
here = os.path.dirname(os.path.abspath(__file__))
P = lambda f: os.path.join(here, f)
meta = list(csv.DictReader(open(P('bcc_telemetry_metadata.csv'), encoding='utf-8-sig')))
hdr = open(P('bcc_telemetry_readings_header.txt'), encoding='utf-8').read().strip().split(',')
in_readings = {h.upper() for h in hdr if h.startswith('e') and h[1:].isdigit()}
st = json.load(open(os.path.join(here, '..', '..', 'stations.json'), encoding='utf-8'))['stations']

def hav(a, b, c, d):
    R = 6371.0088; p = math.pi/180
    x = math.sin((c-a)*p/2)**2 + math.cos(a*p)*math.cos(c*p)*math.sin((d-b)*p/2)**2
    return 2*R*math.asin(math.sqrt(x))

by_alert = collections.defaultdict(list)       # alert id -> [(station, kind)]
for s in st:
    seen = set()
    for sn in s.get('sensors', []):
        if sn.get('alert_id') is not None: seen.add((int(sn['alert_id']), sn['type']))
    for k, v in (s.get('alert_ids') or {}).items():
        for x in (v if isinstance(v, list) else [v]):
            seen.add((int(x), k))
    for a, k in seen: by_alert[a].append((s, k))
by_num = collections.defaultdict(list)
for s in st:
    if s.get('station_number'): by_num[str(s['station_number'])].append(s)

# 1) clean BCC list
rows = []
for m in meta:
    n = int(m['sensor_id'][1:])
    rows.append(dict(alert_id=n, bcc_sensor_id=m['sensor_id'], location_id=m['location_id'],
        name=m['location_name'].strip(), sensor_type=m['sensor_type'], unit=m['unit_of_measure'],
        latitude=m['latitude'], longitude=m['longitude'],
        in_readings_dataset='yes' if m['sensor_id'].upper() in in_readings else 'NO (metadata only)',
        in_1700_1800='yes' if 1700 <= n <= 1800 else '',
        in_1767_1797='yes' if 1767 <= n <= 1797 else ''))
rows.sort(key=lambda r: r['alert_id'])
with open(P('bcc_sensors.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)

# 2) compare
out = []
for r in rows:
    n = r['alert_id']; lat = float(r['latitude']); lon = float(r['longitude'])
    hits = by_alert.get(n, [])
    bylid = by_num.get(r['location_id'], [])
    near = sorted(((hav(lat, lon, s['lat'], s['lon']), s) for s in st if s.get('lat') is not None and s.get('lon') is not None and s['id'] != '18_bateson'), key=lambda t: t[0])[:1]
    if hits:
        s, k = hits[0]
        d = hav(lat, lon, s['lat'], s['lon']) if s.get('lat') is not None else 9999
        kinds = {x for _, x in hits}
        want = 'rain' if r['sensor_type'] == 'Rainfall' else 'level'
        tm = any(want in x.lower() or (want == 'level' and ('water' in x.lower() or 'height' in x.lower())) for x in kinds)
        status = 'ok'
        if d > 0.5: status = 'POSITION_DIFFERS'
        if not tm: status = 'TYPE_DIFFERS' if status == 'ok' else status + '+TYPE_DIFFERS'
        out.append(dict(alert_id=n, status=status, bcc_name=r['name'], bcc_type=r['sensor_type'], bcc_location_id=r['location_id'],
            bcc_lat=lat, bcc_lon=lon, floodnet_station=s['id'], floodnet_name=s['name'], floodnet_station_number=s.get('station_number', ''),
            floodnet_kind='/'.join(sorted(kinds)), distance_km=round(d, 3), n_stations_with_id=len({x['id'] for x, _ in hits}),
            number_match=('yes' if any(x['id'] == s['id'] for x in bylid) else ('no' if bylid else 'bcc location_id not in Flood-Net')),
            nearest_floodnet_station=near[0][1]['name'], nearest_km=round(near[0][0], 3),
            in_1700_1800=r['in_1700_1800'], in_1767_1797=r['in_1767_1797']))
    else:
        out.append(dict(alert_id=n, status='MISSING_ID', bcc_name=r['name'], bcc_type=r['sensor_type'], bcc_location_id=r['location_id'],
            bcc_lat=lat, bcc_lon=lon, floodnet_station=(bylid[0]['id'] if bylid else ''), floodnet_name=(bylid[0]['name'] if bylid else ''),
            floodnet_station_number=(bylid[0].get('station_number', '') if bylid else ''), floodnet_kind='',
            distance_km=(round(hav(lat, lon, bylid[0]['lat'], bylid[0]['lon']), 3) if bylid else ''), n_stations_with_id=0,
            number_match=('station exists under location_id, ID not on it' if bylid else 'no station with this location_id'),
            nearest_floodnet_station=near[0][1]['name'], nearest_km=round(near[0][0], 3),
            in_1700_1800=r['in_1700_1800'], in_1767_1797=r['in_1767_1797']))
with open(P('bcc_vs_floodnet.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(out[0])); w.writeheader(); w.writerows(out)

# 3) every Flood-Net ID 1700-1800
bcc_ids = {r['alert_id'] for r in rows}
rr = []
for n in range(1700, 1801):
    hs = by_alert.get(n, [])
    rr.append(dict(alert_id=n, in_bcc_list='yes' if n in bcc_ids else '', in_1767_1797='yes' if 1767 <= n <= 1797 else '',
        floodnet_stations='; '.join(f"{s['id']} ({k})" for s, k in hs)))
with open(P('floodnet_ids_1700_1800.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rr[0])); w.writeheader(); w.writerows(rr)

c = collections.Counter(o['status'] for o in out); print(dict(c))
print('Flood-Net ids in BCC range w/o BCC entry:', [r['alert_id'] for r in rr if r['floodnet_stations'] and not r['in_bcc_list']])
print('1767-1797 BCC:', [r['alert_id'] for r in rows if r['in_1767_1797']], ' Flood-Net:', [r['alert_id'] for r in rr if r['in_1767_1797'] and r['floodnet_stations']])
