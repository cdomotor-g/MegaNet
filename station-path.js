// MegaNet — station-path.js
//
// StationPath — what the Serial Monitor's 📡 Automatic test sends needs to
// test one field station's path back to Flood-Net when the person knows the
// station (its name, number or an ALERT address) but not the repeaters
// between it and a base. All of it is worked out from the station list and
// the address register (AddressSpace.index()); nothing here touches the page.
//
//   find       a station by its number, its id, an ALERT address it holds, or
//              its name (whole, then the start, then anywhere in it).
//   route      the repeaters on record that pass the station's address and
//              are near enough to be its route: in its hub, or within
//              NEAR_KM of it. Nearest first — the likely first hop leads.
//              The register cannot say which repeater really hears the
//              station; the hop-by-hop test is how to find out.
//   standIns   addresses that take the SAME route — passed by exactly the
//              same nearby repeaters — that no station near it holds and
//              nobody has set aside. A burst on one travels as the station's
//              own would, without writing a fake reading into its record.
//              Nearest the station's own address first.
//   batteries  the station's battery addresses: the usual address for a
//              fade-margin test when no stand-in exists. A test value lands
//              in the battery's history, which the panel says.
//   check      any address someone types in: who holds it, which repeaters
//              pass it, and whether that is the station's route.
//   recent     the query for the station's own readings over the last day,
//              bounded on received_at (indexed), and the paths they took.
//
// Exposes: StationPath. Pure apart from reading AddressSpace when asked (by
// serial-send.js), so test/alert-test.mjs runs every part.

const StationPath = (function () {
  const A_MAX = 8191;
  const NEAR_KM = 250;
  const DAY_MS = 24 * 3600000;

  function km(a, b) {
    if (!a || !b || !isFinite(a.lat) || !isFinite(a.lon) || !isFinite(b.lat) || !isFinite(b.lon)) return null;
    const R = 6371, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // A station's addresses, each with what it reads ("Battery", "Rainfall"…).
  function sensorsOf(s) {
    const out = new Map();
    for (const se of (s && s.sensors) || []) {
      const a = Number(se && se.alert_id);
      if (Number.isFinite(a) && a >= 0 && a <= A_MAX && !out.has(a)) out.set(a, String(se.type || ''));
    }
    const label = { battery: 'Battery', rainfall: 'Rainfall', water_level: 'Water Level' };
    for (const [k, v] of Object.entries((s && s.alert_ids) || {})) {
      const a = Number(v);
      if (Number.isFinite(a) && a >= 0 && a <= A_MAX && !out.has(a)) out.set(a, label[k] || k);
    }
    return [...out.entries()].map(([id, type]) => ({ id, type })).sort((a, b) => a.id - b.id);
  }
  const batteries = s => sensorsOf(s).filter(x => /batt/i.test(x.type)).map(x => x.id);

  // Stations matching what was typed, best first: [{ st, why }].
  function find(stations, text, limit) {
    const q = String(text || '').trim().toLowerCase();
    if (!q) return [];
    const n = /^\d+$/.test(q) ? Number(q) : null;
    const hits = [];
    for (const st of stations || []) {
      if (!st || !st.name) continue;
      const name = String(st.name).toLowerCase();
      let rank = null, why = '';
      if (String(st.station_number || '') === q) { rank = 0; why = 'station number'; }
      else if (String(st.id).toLowerCase() === q) { rank = 0; why = 'station id'; }
      else if (n != null && sensorsOf(st).some(x => x.id === n)) { rank = 1; why = `holds ALERT address ${n}`; }
      else if (name === q) { rank = 1; why = 'name'; }
      else if (name.startsWith(q)) { rank = 2; why = 'name'; }
      else if (q.length >= 2 && name.includes(q)) { rank = 3; why = 'name'; }
      if (rank == null) continue;
      if (st.decommissioned) rank += 10;
      hits.push({ st, why, rank });
    }
    hits.sort((a, b) => a.rank - b.rank || String(a.st.name).localeCompare(String(b.st.name)));
    return hits.slice(0, limit || 8).map(({ st, why }) => ({ st, why }));
  }

  // Is repeater r near enough station st to be on its route?
  function near(st, r) {
    if (!r || !r.st || r.st.decommissioned || r.id === st.id) return false;
    if (st.hub_id && r.hub === st.hub_id) return true;
    const d = km(st, r.st);
    return d != null && d <= NEAR_KM;
  }

  // The repeaters on record that would pass address a from station st.
  function passersOf(I, st, a) {
    return ((I && I.coverBy && I.coverBy.get(a)) || []).filter(r => near(st, r));
  }
  const keyOf = reps => reps.map(r => r.id).sort().join('|');

  // The route of address `addr` from station st: nearest repeater first.
  function route(I, st, addr) {
    const reps = passersOf(I, st, Number(addr)).map(r => {
      const rr = r.st.repeater || {};
      return { id: r.id, name: r.name, hub: r.hub, km: km(st, r.st), rxMhz: Number(rr.rx_mhz) || null, txMhz: Number(rr.tx_mhz) || null, st: r.st };
    });
    reps.sort((a, b) => (a.km == null ? 1e9 : a.km) - (b.km == null ? 1e9 : b.km) || a.name.localeCompare(b.name));
    return { addr: Number(addr), reps, key: keyOf(reps) };
  }

  // The hubs whose stations an address must be free of: the station's own,
  // and every hub a repeater on its route is in.
  const hubsOf = (st, r) => [...new Set([st.hub_id].concat(r.reps.map(x => x.hub)).filter(Boolean))];

  function holdersOf(I, hubs, a) {
    const out = [];
    for (const h of hubs) for (const s of (I.held && I.held.get(h) && I.held.get(h).get(a)) || []) if (!out.includes(s)) out.push(s);
    return out;
  }
  const asideIn = (I, hubs, a) => hubs.some(h => I.allocs && I.allocs.get(h) && I.allocs.get(h).get(a));

  // Addresses that take the same route as the station's address and are free.
  function standIns(I, st, r, want) {
    const hubs = hubsOf(st, r);
    const out = [];
    for (let a = 1; a <= A_MAX; a++) {
      if (a === r.addr) continue;
      if (keyOf(passersOf(I, st, a)) !== r.key) continue;
      if (holdersOf(I, hubs, a).length || asideIn(I, hubs, a)) continue;
      out.push(a);
    }
    out.sort((p, q) => Math.abs(p - r.addr) - Math.abs(q - r.addr) || p - q);
    return out.slice(0, want || 5);
  }

  // An address someone typed: { a, holders: [{ name, own, type }], same, aside, passers: [names] }.
  function check(I, st, r, a) {
    a = Number(a);
    if (!Number.isInteger(a) || a < 1 || a > A_MAX) return { a, bad: 'An ALERT address is a whole number from 1 to 8191.' };
    const hubs = hubsOf(st, r);
    const own = sensorsOf(st).find(x => x.id === a);
    const holders = holdersOf(I, hubs, a).map(s => ({ name: s.name, own: s === st || s.id === st.id, type: s.id === st.id && own ? own.type : '' }));
    if (own && !holders.some(h => h.own)) holders.unshift({ name: st.name, own: true, type: own.type });
    const p = passersOf(I, st, a);
    return { a, holders, same: keyOf(p) === r.key, aside: asideIn(I, hubs, a), passers: p.map(x => x.name), battery: !!(own && /batt/i.test(own.type)) };
  }

  // The station's readings over the last day, for the paths they took.
  function recentQuery(ids, nowMs) {
    const list = (ids || []).map(Number).filter(Number.isFinite).join(',');
    return `reading?received_at=gte.${encodeURIComponent(new Date(nowMs - DAY_MS).toISOString())}&protocol=eq.1&alert_id=in.(${list})`
      + '&select=alert_id,received_at,path,dup_paths&order=received_at.desc&limit=300';
  }

  // Rows → the paths, most used first: [{ path, n, last, local }].
  function usualPaths(rows) {
    const m = new Map();
    for (const r of rows || []) {
      for (const p of [r.path].concat(r.dup_paths || []).filter(Boolean)) {
        const o = m.get(p) || { path: p, n: 0, last: '', local: /^serial-monitor\//.test(p) };
        o.n++;
        if (!o.last || String(r.received_at) > o.last) o.last = String(r.received_at || '');
        m.set(p, o);
      }
    }
    return [...m.values()].sort((a, b) => a.local - b.local || b.n - a.n || a.path.localeCompare(b.path));
  }

  // The frequency to send on: the first hop's input. And the one it answers
  // on — where the radio must listen to hear it pass a burst back.
  function freqs(r) {
    const first = r.reps[0];
    const ins = [...new Set(r.reps.map(x => x.rxMhz).filter(Boolean))];
    return { send: first ? first.rxMhz : null, back: first ? first.txMhz : null, others: ins.filter(f => !first || f !== first.rxMhz), split: !!(first && first.rxMhz && first.txMhz && first.rxMhz !== first.txMhz) };
  }

  return { NEAR_KM, km, sensorsOf, batteries, find, route, standIns, check, recentQuery, usualPaths, freqs };
})();
if (typeof window !== 'undefined') window.StationPath = StationPath;
