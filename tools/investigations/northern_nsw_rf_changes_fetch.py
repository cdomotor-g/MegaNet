#!/usr/bin/env python3
"""Flood-Net investigation 06: the ACMA register round the northern NSW repeaters.

    python tools/investigations/northern_nsw_rf_changes_fetch.py

Runs the RF Changes tab's own pipeline (tools/acma_fetch.py, then tools/acma_diff.py) on the
committed ACMA subset (data/acma-raw/, its monthly archives included). It first sets 151.5 MHz on
the northern NSW repeaters, whose receive channel stations.json leaves blank: without that the
pipeline skips them. Then it keeps only what touches the area and writes

    data/investigations/2026-12-northern-nsw-rf-changes/register_area.json

Nothing in the repository is changed except that file: the pipeline runs on a copy of stations.json
in a temporary folder. Licensees that ACMA lists as a person are written as "a private licensee".
Contains data from the Australian Communications and Media Authority, Register of
Radiocommunications Licences (CC BY 4.0).
"""

import csv
import json
import math
import os
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RAW = os.path.join(ROOT, 'data', 'acma-raw')
D4 = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data')
OUT = os.path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-rf-changes', 'register_area.json')

NSW = ['limpinwood_bald_mountain', 'numinbah', 'kunghur_the_junction', 'murwillumbah_hartigans_hill',
       'burringbar_reservo', 'mullumbimby_chincoga', 'tweed_heads_duranba', 'dunoon',
       'coopers_shoot_repeat', 'goonellabah_wyreem', 'tuckombil']
QLD = ['tallai_al', 'tallebudgera_ck_rd_al', 'tomewin_al', 'lower_springbrook_al', 'o_reillys_al',
       'molendinar_al', 'mt_tamborine_al', 'laheys_lookout_al']
AREA = NSW + QLD
BOX = (-29.0, -27.9, 152.9, 153.7)      # lat min, lat max, lon min, lon max
VHF = (148.0, 155.0)                    # MHz: the band listed whole, Bureau or not
NEAR_KM = 1.0                           # every licence this close to a NSW repeater, any band
PRIVATE = 'a private licensee'


def hav(a, b, c, d):
    p = math.pi / 180
    x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))


def bearing(a, b, c, d):
    p = math.pi / 180
    y = math.sin((d - b) * p) * math.cos(c * p)
    x = math.cos(a * p) * math.sin(c * p) - math.sin(a * p) * math.cos(c * p) * math.cos((d - b) * p)
    return round((math.atan2(y, x) / p) % 360, 1)


def patch_stations(src, dst):
    s = json.load(open(src, encoding='utf-8'))
    done = set()

    def walk(o):
        if isinstance(o, dict):
            if o.get('id') in NSW and isinstance(o.get('repeater'), dict):
                r = o['repeater']
                if not r.get('rx_mhz'):
                    r['rx_mhz'] = 151.5
                if not r.get('tx_mhz'):
                    r['tx_mhz'] = 151.5
                done.add(o['id'])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(s)
    missing = set(NSW) - done
    if missing:
        sys.exit(f'stations.json has no repeater record for {sorted(missing)}')
    json.dump(s, open(dst, 'w', encoding='utf-8'))


def main():
    area = {r['station_id']: r for r in csv.DictReader(open(os.path.join(D4, 'area_summary.csv'), encoding='utf-8'))}
    env = dict(os.environ, PYTHONIOENCODING='utf8')
    with tempfile.TemporaryDirectory() as tmp:
        st = os.path.join(tmp, 'stations.json')
        out = os.path.join(tmp, 'out')
        os.makedirs(out)
        patch_stations(os.path.join(ROOT, 'stations.json'), st)
        for tool in ('acma_fetch.py', 'acma_diff.py'):
            subprocess.run([sys.executable, os.path.join(ROOT, 'tools', tool), '--stations', st, '--out', out],
                           check=True, env=env, cwd=ROOT, stdout=subprocess.DEVNULL)
        J = lambda f: json.load(open(os.path.join(out, f), encoding='utf-8'))  # noqa: E731
        threats, timeline, changes, devs, sites = (J('acma-threats.json'), J('acma-timeline.json'),
                                                   J('acma-changes.json'), J('acma-devices.json'), J('acma-sites.json'))

    # Which licensees are people (kept out of the page by name).
    lic_client = {r['LICENCE_NO']: r['CLIENT_NO'] for r in csv.DictReader(open(os.path.join(RAW, 'licence.csv'), encoding='utf-8'))}
    clients = {r['CLIENT_NO']: r for r in csv.DictReader(open(os.path.join(RAW, 'client.csv'), encoding='utf-8'))}
    person_type = {clients[n]['CLIENT_TYPE_ID'] for n, c in devs['clients'].items() if c.get('type') == 'Person' and n in clients}
    people = {n for n, c in clients.items() if c['CLIENT_TYPE_ID'] in person_type}
    people_names = {clients[n]['LICENCEE'] for n in people} | {c['name'] for c in devs['clients'].values() if c.get('type') == 'Person'}

    def who(name=None, lic=None):
        cn = lic_client.get(lic or '')
        if cn in people or name in people_names:
            return PRIVATE
        if name is None and cn:
            c = clients.get(cn, {})
            name = c.get('LICENCEE') or c.get('TRADING_NAME') or ''
        return name

    site_name = {s['id']: s['name'] for s in sites['sites']}

    anchors = []
    for a in threats['anchors']:
        if a['station_id'] not in AREA:
            continue
        r = area.get(a['station_id'])   # Coopers Shoot, Goonellabah and Tuckombil: no own copies in 04's window
        anchors.append({
            'id': a['station_id'], 'name': r['name'] if r else a['name'], 'side': 'NSW' if a['station_id'] in NSW else 'QLD',
            'lat': a['lat'], 'lon': a['lon'], 'rx_mhz': a['rx_mhz'],
            'register_rx_blank': a['station_id'] in NSW,
            'copies': int(r['copies']) if r else None, 'bad': int(r['bad']) if r else None,
            'threats': [{k: t.get(k) for k in ('mechanism', 'score', 'distance_km', 'bearing_deg', 'f_mhz', 'lic',
                                                'site_id', 'detail', 'meganet')} | {'client': who(t.get('client'), t.get('lic'))}
                        for t in sorted(a['threats'], key=lambda t: -t['score'])],
        })
    anchors.sort(key=lambda a: AREA.index(a['id']))

    events = []
    for e in timeline['events']:
        hits = [h for h in e.get('anchors', []) if h['id'] in AREA]
        if hits:
            events.append({k: e.get(k) for k in ('date', 'device_id', 'site_id', 'f_mhz', 'eirp_w', 'lic', 'lic_type',
                                                 'lic_issued', 'status')}
                          | {'client': who(e.get('client'), e.get('lic')), 'site_name': site_name.get(e.get('site_id'), ''),
                             'hits': hits})

    pairs = []
    for p in changes['pairs']:
        cs = [{k: c.get(k) for k in ('class', 'cotenant', 'lic', 'site_name', 'anchor', 'anchor_km', 'f_mhz', 'eirp_w',
                                     'auth', 'status')} | {'client': who(c.get('client'), c.get('lic'))}
              for c in p['changes'] if c.get('anchor') in AREA]
        pairs.append({'from': p['from'], 'to': p['to'], 'from_date': p['from_date'], 'to_date': p['to_date'],
                      'counts': p['counts'], 'changes': cs,
                      'new_imd_area': [i for i in p.get('new_imd', []) if i.get('anchor') in AREA],
                      'new_imd_all': len(p.get('new_imd', []))})

    # Straight from the extract: every VHF transmitter in the box, and everything close to a NSW repeater.
    rsites = {r['SITE_ID']: r for r in csv.DictReader(open(os.path.join(RAW, 'site.csv'), encoding='utf-8'))}
    pts = {a['id']: (a['lat'], a['lon']) for a in anchors}
    vhf, near = [], []
    for r in csv.DictReader(open(os.path.join(RAW, 'device_details.csv'), encoding='utf-8')):
        if r['DEVICE_TYPE'] != 'T':
            continue
        s = rsites.get(r['SITE_ID'])
        if not s:
            continue
        la, lo = float(s['LATITUDE']), float(s['LONGITUDE'])
        f = float(r['FREQUENCY'] or 0) / 1e6
        d, k = min((hav(la, lo, *v), k) for k, v in pts.items())
        row = {'f_mhz': round(f, 5), 'auth': r['AUTHORISATION_DATE'], 'eirp_w': float(r['EIRP'] or 0),
               'height_m': r['HEIGHT'], 'az': r['AZIMUTH'], 'emission': r['EMISSION'],
               'site_id': r['SITE_ID'], 'site_name': s['NAME'], 'lat': la, 'lon': lo, 'elev_m': s['ELEVATION'],
               'lic': r['LICENCE_NO'], 'client': who(lic=r['LICENCE_NO']),
               'nearest': k, 'nearest_km': round(d, 2), 'bearing_from_nearest': bearing(*pts[k], la, lo)}
        if VHF[0] <= f <= VHF[1] and BOX[0] < la < BOX[1] and BOX[2] < lo < BOX[3]:
            vhf.append(row)
        if k in NSW and d <= NEAR_KM:
            near.append(row)
    vhf.sort(key=lambda r: (r['f_mhz'], r['nearest_km']))
    near.sort(key=lambda r: (r['nearest'], r['nearest_km'], r['f_mhz']))

    # A private licensee's site name is often a home address: keep it out, and blur the position to ~1 km.
    for row in [*events, *vhf, *near, *(c for p in pairs for c in p['changes'])]:
        if row.get('client') == PRIVATE:
            row['site_name'] = 'a private site'
            for k in ('lat', 'lon'):
                if k in row:
                    row[k] = round(row[k], 2)

    meta = {k: threats['meta'][k] for k in ('generated', 'source_date', 'source', 'attribution', 'radius_km', 'cosite_m')}
    meta.update({
        'made_by': 'tools/investigations/northern_nsw_rf_changes_fetch.py',
        'patched_rx_151_5': NSW,
        'area': AREA, 'box': BOX, 'vhf_mhz': VHF, 'near_km': NEAR_KM,
        'snapshots': [s['month'] + ' (' + s['extract_date'] + ')' for s in json.load(open(os.path.join(ROOT, 'data', 'acma-snapshots.json'), encoding='utf-8'))['snapshots']],
        'private': f'Licensees ACMA lists as a person are written as "{PRIVATE}", their site as "a private site", '
                   'their position to two decimal places.',
    })
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'meta': meta, 'anchors': anchors, 'events': events, 'changes': pairs, 'vhf': vhf, 'near': near},
                  f, indent=1, ensure_ascii=False)
    print(f'{OUT}: {len(anchors)} repeaters, {len(events)} events, {len(vhf)} VHF, {len(near)} near')


if __name__ == '__main__':
    main()
