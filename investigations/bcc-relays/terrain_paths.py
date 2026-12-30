"""Radio path / clearance from the Test Bench base to the BCC relay sites, on Copernicus GLO-30 (30 m DSM).
Elevation is sampled from tiles downloaded in full from AWS Open Data (copernicus-dem-30m), so no
site position was sent to any service. Base position is from stations.json (id test_bench), a rough spot and not where the receiver is.
Usage: python terrain_paths.py <dir with Copernicus_*_S28_00_E152_00_DEM.tif and ..._E153_00_DEM.tif>
Writes terrain_paths.csv, terrain_profiles.csv.  Modelled, not measured."""
import sys, os, math, csv, json
import numpy as np, tifffile
here = os.path.dirname(os.path.abspath(__file__))
dem_dir = sys.argv[1]
A = tifffile.imread(os.path.join(dem_dir, 's28e152.tif')); B = tifffile.imread(os.path.join(dem_dir, 's28e153.tif'))
G = np.hstack([A[:, :-1], B])        # tiles share no overlap column in COG tiles of 3600; keep simple below
G = np.hstack([A, B]); N0, LON0, STEP = 3600, 152.0, 1/3600.0   # row 0 = lat -27.0
def elev(lat, lon):
    r = (-27.0 - lat) / STEP; c = (lon - LON0) / STEP
    r0 = int(math.floor(r)); c0 = int(math.floor(c)); fr = r - r0; fc = c - c0
    z = G[r0:r0+2, c0:c0+2].astype(float)
    return float(z[0,0]*(1-fr)*(1-fc) + z[0,1]*(1-fr)*fc + z[1,0]*fr*(1-fc) + z[1,1]*fr*fc)
st = json.load(open(os.path.join(here, '..', '..', 'stations.json'), encoding='utf-8'))['stations']
base = [s for s in st if s['id'] == 'test_bench'][0]
BASE = (base['lat'], base['lon'])
SITES = [  # name, lat, lon, source
 ('Mt Coot-tha (BCC ABQ-2 / Mt Coot-tha AL)', -27.464722, 152.945278, 'stations.json mt_coot_tha_al'),
 ('The Summit (ACMA BCC/Telstra site, Mt Coot-tha)', -27.46317, 152.94646, 'data/acma-sites.json site 12750; Flood-Net the_summit_alert is at -27.4636,152.9472'),
 ('Brisbane Square (BCC Site 266 George St)', -27.47041, 153.02257, 'data/acma-sites.json site 138388'),
 ('Constitution Hill', -27.479697, 152.954238, 'stations.json constitution_hill_al (repeater)'),
]
F_MHZ = [151.550, 151.575]
K = 4/3.0; RE = 6371000.0 * K
def hav(a, b, c, d):
    p = math.pi/180; x = math.sin((c-a)*p/2)**2 + math.cos(a*p)*math.cos(c*p)*math.sin((d-b)*p/2)**2
    return 2*6371008.8*math.asin(math.sqrt(x))
def bearing(a, b, c, d):
    p = math.pi/180; y = math.sin((d-b)*p)*math.cos(c*p); x = math.cos(a*p)*math.sin(c*p) - math.sin(a*p)*math.cos(c*p)*math.cos((d-b)*p)
    return (math.degrees(math.atan2(y, x)) + 360) % 360
def knife(v): return 0.0 if v <= -0.78 else 6.9 + 20*math.log10(math.sqrt((v-0.1)**2+1) + v - 0.1)
def analyse(lat2, lon2, h1, h2, fmhz):
    D = hav(*BASE, lat2, lon2); n = max(2, int(D/30)); lam = 299.792458/fmhz
    d = np.linspace(0, D, n+1); lats = BASE[0] + (lat2-BASE[0])*d/D; lons = BASE[1] + (lon2-BASE[1])*d/D
    z = np.array([elev(a, b) for a, b in zip(lats, lons)])
    zt = z + d*(D-d)/(2*RE)                       # earth bulge, k = 4/3
    e1 = z[0] + h1; e2 = z[-1] + h2
    los = e1 + (e2-e1)*d/D
    f1 = np.sqrt(lam*d*(D-d)/D); f1[0] = f1[-1] = 0
    clr = los - zt                                 # metres of clearance over terrain
    with np.errstate(divide='ignore', invalid='ignore'): ratio = np.where(f1 > 0, clr/f1, np.inf)
    i = int(np.argmin(ratio[1:-1])) + 1
    # worst single knife edge (Deygout main edge)
    with np.errstate(divide='ignore', invalid='ignore'):
        v = np.where(f1 > 0, -clr*math.sqrt(2)/f1, -9)    # v = h*sqrt(2/lam * D/(d1 d2)) ; h=-clr
    v[0] = v[-1] = -9
    j = int(np.argmax(v)); L_ke = knife(float(v[j]))
    fspl = 32.45 + 20*math.log10(fmhz) + 20*math.log10(D/1000)
    return dict(dist_km=D/1000, z1=z[0], z2=z[-1], min_clear_m=float(clr[i]), min_f1_ratio=float(ratio[i]), at_km=d[i]/1000,
        worst_edge_m=float(zt[j]), v=float(v[j]), diff_loss_db=L_ke, fspl_db=fspl, los_clear=bool(clr[1:-1].min() > 0),
        f60_clear=bool(np.all(ratio[1:-1] >= 0.6)), prof=(d, z, zt, los)), (lats, lons)
print('Test Bench DEM elevation %.1f m (stations.json elevation_ahd %s)' % (elev(*BASE), base.get('elevation_ahd')))
rows = []; prof = []
for name, la, lo, src in SITES:
    for h1, h2 in [(5, 5), (10, 10), (15, 15), (10, 20)]:
        for f in F_MHZ:
            r, ll = analyse(la, lo, h1, h2, f)
            rows.append(dict(site=name, bearing_deg=round(bearing(*BASE, la, lo), 1), dist_km=round(r['dist_km'], 2), base_ground_m=round(r['z1'], 1),
              site_ground_m=round(r['z2'], 1), base_mast_m=h1, site_mast_m=h2, freq_mhz=f, min_clearance_m=round(r['min_clear_m'], 1),
              min_clearance_over_F1=round(r['min_f1_ratio'], 2), worst_point_km_from_base=round(r['at_km'], 2), worst_terrain_m=round(r['worst_edge_m'], 1),
              knife_edge_v=round(r['v'], 2), diffraction_loss_db=round(r['diff_loss_db'], 1), free_space_loss_db=round(r['fspl_db'], 1),
              total_loss_db=round(r['fspl_db'] + r['diff_loss_db'], 1), line_of_sight=r['los_clear'], fresnel60_clear=r['f60_clear'], position_source=src))
            if h1 == 10 and h2 == 10 and f == 151.55:
                d, z, zt, los = r['prof']
                for k in range(0, len(d), 10): prof.append(dict(site=name, km=round(d[k]/1000, 3), terrain_m=round(z[k], 1), terrain_plus_bulge_m=round(zt[k], 1), los_m=round(los[k], 1)))
with open(os.path.join(here, 'terrain_paths.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
with open(os.path.join(here, 'terrain_profiles.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(prof[0])); w.writeheader(); w.writerows(prof)
for r in rows:
    if r['freq_mhz'] == 151.55 and r['base_mast_m'] in (5, 10, 15): print(r['site'][:28], r['dist_km'], 'mast', r['base_mast_m'], 'clr', r['min_clearance_m'], 'F1x', r['min_clearance_over_F1'], 'loss', r['diffraction_loss_db'], 'LOS', r['line_of_sight'], '@', r['worst_point_km_from_base'])
