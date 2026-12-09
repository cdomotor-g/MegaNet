// MegaNet — suspect-finder.js
//
//   SuspectFinder   the sums behind 🕵️ Suspect repeater, the Radio tool on the
//                   Stations map that asks: these stations send bad data, those
//                   don't — which repeater, or which hop between two repeaters,
//                   would explain that pattern best?
//
// After core.js. No DOM, no `state`, nothing at load: test/suspect.mjs runs this
// file in Node's vm, and tools/investigations/northern_nsw_bad_routes_score.mjs
// runs it over a saved link model for Flood-Net investigation 07, so the page
// and the tool rank by the same rule. map-suspect.js is the tool; this is only
// the arithmetic.
//
// ── The question ─────────────────────────────────────────────────────────────
// A legacy ALERT frame has no checksum, so a frame damaged on any hop arrives
// as a real-looking reading. Every repeater that hears a station and passes
// its address relays it, and every copy goes on to the base. So a bad hop, or
// a bad repeater, shows up as bad copies at *every* station whose copies go
// through it — and not at stations whose copies don't. A station that stays
// clean while a suspect would hear and pass it is evidence against that
// suspect (docs/investigation-guide.md, "Map it").
//
// ── Two ways to say who a repeater passes ───────────────────────────────────
//   'records'  the pass ranges on file (pass_range): a repeater passes a
//              station when one of the station's addresses is in its windows
//              and the modelled hop reaches it (hearDb or better).
//   'radio'    the pass ranges set aside, for the case where somebody has
//              opened a range that the records don't show: a repeater could
//              pass any station it hears. Then "would also pass" — the good
//              stations counted against it — is narrowed to the good stations
//              whose addresses fall inside the blocks of addresses that cover
//              the bad stations it hears: the ranges somebody would have had
//              to open for it to pass them all. A pass range is a block, lo to
//              hi; bad addresses less than BLOCK_GAP apart are taken as one
//              block, further apart as two.
//
// ── The suspects ─────────────────────────────────────────────────────────────
//   kind 'repeater'  one repeater R: the hop into it from each station, or
//                    the gear at R. A station goes through R when R passes it.
//   kind 'hop'       a second hop R1 → R2: the copies R1 relays, heard by R2
//                    (R2's reception of R1, or R2's gear). A station goes
//                    through it when R1 passes it, R2 hears R1 (hearDb or
//                    better) and R2 passes it on (its windows, in 'records';
//                    always, in 'radio').
//
// ── The points (written out on the page and in the tool) ─────────────────────
//   +2  each bad station (bad, or worse from a date) that goes through it
//   +1  more for each of those whose own hop into the suspect is weak
//       (under okDb, 6 dB: a poor path is one way to make bad copies)
//   −2  each good station that goes through it (it would carry clean copies
//       beside the bad ones)
//   +1  each station that got better from a date and went through it — fits a
//       change made there — but only when some station that got worse through
//       it changed within DATE_DAYS of that date
//   A guide to where to look first, never a measure of cause.
//
// A 'hop' suspect is listed only where it scores apart from its first
// repeater alone (in 'records', R2's windows leave some stations out). Every
// repeater suspect also lists its ways on — each repeater that would hear it,
// with the modelled hop — because the bad hop may be the second one, and a
// weak way on (under okDb) is where to look for it.
//
// Exposes: score, blocksOf, inWindows, passes, DATE_DAYS, BLOCK_GAP, MARKS.

const SuspectFinder = (function () {
  const DATE_DAYS = 30;
  const BLOCK_GAP = 16;
  const MARKS = ['bad', 'worse', 'good', 'better'];
  const isBad = m => m === 'bad' || m === 'worse';

  function inWindows(addrs, windows) {
    return (addrs || []).some(a => (windows || []).some(([lo, hi]) => lo <= a && a <= hi));
  }

  // The blocks lo..hi covering every address of these stations: addresses
  // under BLOCK_GAP apart in one block.
  function blocksOf(stations, gap) {
    const g = gap > 0 ? gap : BLOCK_GAP;
    const all = [...new Set(stations.flatMap(s => s.addrs || []))].sort((a, b) => a - b);
    const out = [];
    for (const a of all) {
      const last = out[out.length - 1];
      if (last && a - last[1] < g) last[1] = a; else out.push([a, a]);
    }
    return out;
  }

  function dayOf(d) {
    if (!d) return null;
    const t = Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
    return Number.isFinite(t) ? t / 86400000 : null;
  }

  // Does repeater `rep` pass station `s`, in this mode? (Records: its windows;
  // radio: anything it hears — the block test comes later.)
  function passes(rep, s, mode) {
    return mode === 'radio' ? true : inWindows(s.addrs, rep.windows);
  }

  //   input = {
  //     stations:  [{ id, name, addrs: [n], mark: 'bad'|'worse'|'good'|'better', date? }]
  //                (the marked stations; unmarked ones are left out)
  //     repeaters: [{ id, name, windows: [[lo, hi]] }]
  //     hop(fromId, toId) → modelled fade margin in dB, or null when unknown
  //   }
  //   opt = { mode: 'records'|'radio', hearDb: 0, okDb: 6, twoHop: true, maxHops: 400 }
  // Returns { suspects: [...ranked], bad, good, better, mode, hearDb, okDb }.
  function score(input, opt) {
    const o = opt || {};
    const mode = o.mode === 'radio' ? 'radio' : 'records';
    const hearDb = Number.isFinite(o.hearDb) ? o.hearDb : 0;
    const okDb = Number.isFinite(o.okDb) ? o.okDb : 6;
    const twoHop = o.twoHop !== false;
    const st = (input.stations || []).filter(s => MARKS.includes(s.mark));
    const reps = input.repeaters || [];
    const hop = input.hop || (() => null);
    const bad = st.filter(s => isBad(s.mark)), good = st.filter(s => s.mark === 'good');
    const better = st.filter(s => s.mark === 'better');
    const ids = new Set(st.map(s => s.id));

    const hears = (s, r) => {
      if (s.id === r.id) return null;
      const m = hop(s.id, r.id);
      return m != null && Number.isFinite(m) && m >= hearDb ? m : null;
    };

    // Who goes through one repeater (its own hop in, as heard).
    const through = r => {
      const out = [];
      for (const s of st) {
        if (s.id === r.id) continue;
        const m = hears(s, r);
        if (m == null || !passes(r, s, mode)) continue;
        out.push({ s, db: m });
      }
      return out;
    };

    const suspects = [];
    const firsts = new Map();
    for (const r of reps) firsts.set(r.id, through(r));

    function judge(kind, r1, r2, went, hopDb) {
      // In 'radio', only the good stations inside the block the bad ones need.
      const badIn = went.filter(x => isBad(x.s.mark));
      if (!badIn.length) return null;
      const blocks = mode === 'radio' ? blocksOf(badIn.map(x => x.s)) : null;
      const inBlock = x => !blocks || inWindows(x.s.addrs, blocks);
      const goodIn = went.filter(x => x.s.mark === 'good' && inBlock(x));
      const worseDays = badIn.filter(x => x.s.mark === 'worse').map(x => dayOf(x.s.date)).filter(d => d != null);
      const betterIn = went.filter(x => x.s.mark === 'better' && inBlock(x)).filter(x => {
        const d = dayOf(x.s.date);
        return d != null && worseDays.some(w => Math.abs(w - d) <= DATE_DAYS);
      });
      const weakIn = badIn.filter(x => x.db < okDb);
      const pts = 2 * badIn.length + weakIn.length - 2 * goodIn.length + betterIn.length;
      const weakHop = kind === 'hop' && hopDb != null && hopDb < okDb;
      const badIds = new Set(badIn.map(x => x.s.id));
      return {
        kind, id: kind === 'hop' ? `${r1.id}>${r2.id}` : r1.id,
        r1: r1.id, r1Name: r1.name, r2: r2 ? r2.id : null, r2Name: r2 ? r2.name : null,
        hopDb: hopDb == null ? null : hopDb, weakHop,
        points: pts,
        explains: badIn.map(x => ({ id: x.s.id, name: x.s.name, db: x.db, weak: x.db < okDb, mark: x.s.mark })),
        against: goodIn.map(x => ({ id: x.s.id, name: x.s.name, db: x.db })),
        better: betterIn.map(x => ({ id: x.s.id, name: x.s.name, db: x.db, date: x.s.date })),
        missed: bad.filter(s => !badIds.has(s.id)).map(s => ({ id: s.id, name: s.name })),
        blocks,
        weakest: badIn.length ? Math.min(...badIn.map(x => x.db)) : null,
        recorded: mode === 'records' || badIn.every(x => inWindows(x.s.addrs, r1.windows) && (!r2 || inWindows(x.s.addrs, r2.windows))),
      };
    }

    for (const r of reps) {
      const j = judge('repeater', r, null, firsts.get(r.id), null);
      if (!j) continue;
      j.onward = reps.filter(x => x.id !== r.id).map(x => ({ id: x.id, name: x.name, db: hop(r.id, x.id) }))
        .filter(x => x.db != null && Number.isFinite(x.db) && x.db >= hearDb)
        .map(x => ({ ...x, weak: x.db < okDb }))
        .sort((a, b) => b.db - a.db);
      suspects.push(j);
    }

    if (twoHop) {
      let asked = 0;
      const maxHops = o.maxHops > 0 ? o.maxHops : 400;
      for (const r1 of reps) {
        const went1 = firsts.get(r1.id);
        if (!went1.some(x => isBad(x.s.mark))) continue;
        for (const r2 of reps) {
          if (r2.id === r1.id) continue;
          if (asked++ >= maxHops) break;
          const h = hop(r1.id, r2.id);
          if (h == null || !Number.isFinite(h) || h < hearDb) continue;
          // R2 passes on what R1 relays: in 'records', only the addresses in R2's windows.
          const went = went1.filter(x => x.s.id !== r2.id && passes(r2, x.s, mode));
          const j = judge('hop', r1, r2, went, h);
          if (j) suspects.push(j);
        }
      }
    }

    // A hop suspect that scores no better than its R1 alone says nothing R1
    // doesn't (R1's ways on list it): dropped.
    const byRep = new Map(suspects.filter(s => s.kind === 'repeater').map(s => [s.id, s]));
    const kept = suspects.filter(s => {
      if (s.kind !== 'hop') return true;
      const one = byRep.get(s.r1);
      return !one || s.points > one.points;
    });

    kept.sort((a, b) => b.points - a.points || b.explains.length - a.explains.length || a.against.length - b.against.length
      || (a.kind === b.kind ? 0 : a.kind === 'repeater' ? -1 : 1) || ((a.weakest == null ? 99 : a.weakest) - (b.weakest == null ? 99 : b.weakest))
      || (a.id < b.id ? -1 : 1));
    kept.forEach((s, i) => { s.rank = i + 1; });
    return { suspects: kept, bad: bad.length, good: good.length, better: better.length, mode, hearDb, okDb, ids: [...ids] };
  }

  return { score, blocksOf, inWindows, passes, DATE_DAYS, BLOCK_GAP, MARKS };
})();
if (typeof window !== 'undefined') window.SuspectFinder = SuspectFinder;
