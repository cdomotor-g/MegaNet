// A stand-in for the State's FloodCheck, flood study and gauge services and
// for Elvis, so the siting tests (and the API sweep) never touch the network.
// Its answers copy the shape the real services gave for Bilwon (531036) on
// 17 Dec 2026: a 40 m Basins model, the Bilwon Level 2 study, and a gauge.
// Every request is recorded so the tests can hold it to the read-only rules.

const ok = j => ({ status: 200, async json() { return j; }, async text() { return JSON.stringify(j); } });

export function sitingFixture(opts = {}) {
  const requests = [];
  const cls = opts.pinClass === undefined ? 5 : opts.pinClass;     // null: dry inside the model
  const mapped = opts.mapped !== false;                            // false: no basin model here
  const down = new Set(opts.down || []);                           // 'floodcheck' | 'studies' | 'gauges' | 'ground'

  async function fetch(url, init = {}) {
    const u = new URL(url);
    requests.push({ url, method: (init.method || 'GET').toUpperCase(), headers: { ...(init.headers || {}) } });
    const kind = u.pathname.includes('BasinOnePercentAEP') ? 'floodcheck'
      : u.pathname.includes('FloodStudies') ? 'studies'
        : u.pathname.includes('GroundAndSurfaceWaterMonitoring') ? 'gauges'
          : u.hostname === 'api-elevation.fsdf.org.au' ? 'ground' : null;
    if (!kind) throw new Error(`the siting fixture was asked for ${url}`);
    if (down.has(kind)) return { status: 503, async json() { return {}; } };

    if (kind === 'floodcheck') {
      const layers = u.searchParams.get('layers') || '';
      const pin = layers.includes('15');
      const results = [];
      if (mapped) {
        const px = pin ? cls : (u.searchParams.get('geometry').endsWith('0') ? 4 : 'NoData');
        results.push({ layerId: 0, layerName: 'Image', attributes: {
          'Service Pixel Value': px == null ? 'NoData' : String(px), 'Classify.Pixel Value': px == null ? 'NoData' : String(px),
          Name: 'Barron_Mulgrave_40m_100yr_peakpeak_003_d_Max_filtered_clipped_Barron', LowPS: 40, HighPS: 40,
          LEVEL: '1% AEP Event (1 in 100 years)', Study: 'Basins', Location: 'Barron Basin' } });
        if (pin) results.push({ layerId: 1, layerName: 'Basin 1 percent AEP', attributes: { TOWN: 'Barron River Basin', STATUS: 'COMPLETE', RIVER_GAUGE_TYPE: 'BOM' } });
      }
      return ok({ results });
    }
    if (kind === 'studies') {
      const layer = Number(u.pathname.split('/').slice(-2)[0]);
      if (u.searchParams.get('where')) {      // a document table
        return ok({ features: layer === 5 ? [
          { attributes: { docid: 2282, studyid: 701, doctitle: 'Bilwon Map01 Extent', doctype: 'PDF Map', docurl: '../FloodplainMaps/Docs/MrSC-L2-701/PDF-Maps/Bilwon_Map01_Extent_022000.pdf', oktopublish: 1 } },
          { attributes: { docid: 2288, studyid: 701, doctitle: 'Bilwon Map07 Flood Hazard Map - Flood Depth - AEP 1% Flood Event Map', doctype: 'PDF Map', docurl: '../FloodplainMaps/Docs/MrSC-L2-701/PDF-Maps/Bilwon_Map07.pdf', oktopublish: 1 } },
          { attributes: { docid: 2299, studyid: 701, doctitle: 'Not for publishing', doctype: 'PDF', docurl: 'x.pdf', oktopublish: 0 } },
        ] : [] });
      }
      const near = u.searchParams.has('distance');
      if (layer === 0) return ok({ features: [{ attributes: { studyid: 701, studyname: 'Bilwon Level 2 Flood Investigation', name: 'Bilwon',
        sstatus: 'Complete', status: 'Phase 3 Level 2', startdate: 1397520000000, enddate: 1409529600000, lga: 'MrSC',
        outputs: 'Design event flood level maps for the 1% AEP', isgisprovided: 0, url: null,
        contactname: 'NOT TO BE COPIED', contactemail: 'not-to-be-copied@example.com' } }] });
      if (layer === 4 && near) return ok({ features: [{ attributes: { studyid: 9001, studyname: 'Barron Basin study', name: 'Barron',
        sstatus: 'Complete', enddate: 1500000000000, outputs: 'Regional flood extent' } }] });
      return ok({ features: [] });
    }
    if (kind === 'gauges') {
      return ok({ features: [
        { attributes: { identifier: '110003A', title: 'Barron River at Myola', basin: 'Barron', latitude: -16.80, longitude: 145.61 } },
        { attributes: { identifier: '110001D', title: 'Barron River at Picnic Crossing', basin: 'Barron', latitude: -17.26, longitude: 145.54 } },
      ] });
    }
    return ok({ 'HEIGHT AT LOCATION': '411.94m', 'DEM RESOLUTION': '1m', SOURCE: 'QLD Government - https://www.qld.gov.au/', DATASET: 'Barron 2019 LiDAR' });
  }
  return { fetch, requests };
}
