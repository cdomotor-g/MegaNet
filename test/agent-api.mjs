// The agent API and MCP server (worker/api.js), end to end, offline.
//
// worker/api.js is a public door onto the database with no identity in front
// of it, so the properties that matter most are the ones that fail silently:
//
//   * that it only ever READS — every upstream request a GET, to PostgREST, of
//     a relation on the public list, with the publishable key and nothing of
//     the caller's. A door that forwarded a caller's token, or reached an RPC,
//     would still answer every question correctly;
//   * that its limits hold — a list cap, a reading window or a rate limit that
//     stopped holding breaks nothing anyone would see until the database's
//     egress is billed past its quota or the Worker's allowance is gone;
//   * that its queries are ones PostgREST accepts. The stub it runs against
//     (test/lib/postgrest-stub.mjs) is strict the way the real server is —
//     unknown column, unknown relation, private relation, bad logic tree are
//     all errors — and its tables are built out of the real stations.json and
//     data/sls-locations.json, so the answers have the real shapes.
//
// Also: every route's shape, both MCP eras (the 2025 handshake and the
// 2026-07-28 stateless revision), the Origin rule, batching, errors, the edge
// cache, and that /api/db and /api/session behave exactly as before.
//
// The ACMA licences (/stations/{id}/acma, /acma, the dossier's acma section)
// read data/acma-licensing.json through the static-assets binding, stood in
// for here by the repository's own files: that the committed file says what
// acma-devices.json and acma-sites.json say, that the answers are the
// register's own rows around the station, that it is read once per isolate
// and only by GET of that path, and that no private individual is named.
//
// Run:  npm run agentapi        (node agent-api.mjs; -v lists what passed)

import fs from 'node:fs';
import { repo } from './lib/paths.mjs';
import { PostgrestStub } from './lib/postgrest-stub.mjs';
import worker, { dbProxyTarget } from '../worker/index.js';
import * as api from '../worker/api.js';
import { metresBetween, licensee as acmaLicensee } from '../worker/acma.js';
import * as rp from '../worker/radio-path.js';
import * as siting from '../worker/siting.js';
import { sitingFixture } from './lib/siting-fixture.mjs';
import vm from 'node:vm';
import { CARD_WINDOWS } from '../tools/health/cards.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  if (!ok || VERBOSE) console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}
function section(title) { if (VERBOSE) console.log(`\n${title}`); }

// ── The tables, out of the real files ────────────────────────────────────────

const DOC = JSON.parse(fs.readFileSync(repo('stations.json'), 'utf8'));
const SLS = JSON.parse(fs.readFileSync(repo('data/sls-locations.json'), 'utf8'));
const NOW = Date.now();
const iso = t => new Date(t).toISOString();
const day = t => iso(t).slice(0, 10);

const COLUMNS = Object.fromEntries(Object.entries({
  station: 'id ord name station_number lat lon elevation_ahd elevation_source roles radio_network_ids catchment_ids alert_ids satcom rm_system_id enabled notes legacy_unit_id site lga basin location_types hub_id owner awrc_number stream urbs_label tbrg_bucket_size inspection_config_key alert2_station_id proposed station_type proposed_year decommissioned decommissioned_year antenna_height_m deleted_at updated_at updated_by',
  station_json: 'id ord updated_at doc',
  sensor: 'station_id sensor_id type ord alert_id device_id alert2_sensor_id updated_at updated_by',
  repeater: 'station_id acma_licence rx_mhz tx_mhz notes delay_ms updated_at updated_by',
  pass_range: 'repeater_id kind lo hi ord span updated_at updated_by',
  station_flood_class: 'station_id ord as_at first_report_m crossing_height_m crossing_type minor_m crops_grazing_m moderate_m towns_m major_m note updated_at updated_by',
  station_crossing: 'station_id ord as_at stream name height_m crossing_type note updated_at updated_by',
  station_gauge_survey: 'station_id ord valid_from valid_to gauge_zero_m datum amtd_km catchment_area_km2 note updated_at updated_by',
  // 0102: the Bureau's benchmarks in numbers — no description, no comment.
  station_benchmark_public: 'station_id station_number bureau_number ord mark level_m datum gauge_zero_m gauge_datum gauge_zero_from on_gauge_m printed_on',
  station_bureau_listing: 'station_id ord section as_at note updated_at updated_by',
  station_flood_effect: 'station_id ord as_at height_m effect detail note updated_at updated_by',
  station_aep_level: 'station_id ord as_at source point_lat point_lon ground_m aep_1_m aep_0_5_m aep_0_2_m aep_0_066_m data_quality level_difference confidence setting slope slope_basis manning_n note updated_at updated_by',
  station_frequency: 'station_id ord rx_mhz tx_mhz label acma_licence updated_at updated_by',
  catchment: 'id ord name basin_no area_sqkm region border division division_no updated_at updated_by',
  hub: 'id ord name area_sqkm updated_at updated_by',
  radio_network: 'id ord name description updated_at updated_by',
  rm_system: 'id ord name tx_power_w line_loss_db supp_loss_db_m antenna_type antenna_gain_dbi antenna_height_m rx_threshold_dbm updated_at updated_by',
  crossing_type: 'code label meaning ord updated_at updated_by',
  gauge_datum: 'code label ord updated_at updated_by',
  bureau_index: 'code label title ord updated_at updated_by',
  sls_location: 'bureau_number name owner gauge_type data_type basin_no catchment_name class_minor class_moderate class_major prediction_type lead_time lead_time_hours trigger_height peak_accuracy priority schedules forecast_location information_location river_data_location bureau_owned bureau_assists bureau_colocated multi_schedule source_note station_id station_name catchment_id jurisdiction awrc_number gauge_datum classes_undefined fast_response interim_service',
  sls_doc: 'jurisdiction title version source place published url schedules loaded_at updated_by',
  station_health: 'station_key station_id station_name online since last_seen_at last_reading_at minutes_since_seen minutes_since_reading last_status reported_by updated_at',
  reading: 'alert_id station_number channel addr station_id reading_ts received_at value_raw value unit conversion quality protocol source path dup_count dup_paths last_dup_at raw_id ingest_token_id a2_station a2_sensor freq_mhz rssi_dbm level_dbfs snr_db',
  reading_hourly: 'addr bucket alert_id station_number channel station_id unit n n_dup n_val raw_min raw_max raw_sum raw_last raw_mean val_min val_max val_sum val_last val_mean first_ts last_ts rolled_at',
  reading_daily: 'addr bucket alert_id station_number channel station_id unit n n_dup n_val raw_min raw_max raw_sum raw_last raw_mean val_min val_max val_sum val_last val_mean first_ts last_ts rolled_at',
  // The view 0057 makes: the reading's own columns, none of its bookkeeping.
  reading_latest: 'addr alert_id a2_station a2_sensor station_number channel station_id reading_ts received_at value_raw value unit conversion quality protocol source path dup_count freq_mhz rssi_dbm level_dbfs snr_db',
  inspection_chart_visit: 'id station_id inspected_on date_precision origin',
  inspection_chart_power: 'inspection_id battery_existing_v battery_existing_v_under_load lithium_battery_v dp_existing_v consumption_standby_ma consumption_transmit_ma consumption_sleep_ma consumption_operating_ma consumption_interrogation_ma telephone_socket_v solar_output_v solar_short_circuit_ma solar_regulator_v solar_charge_current_ma solar_step_up_v mains_charge_current_ma mains_regulated_v',
  inspection_chart_radio: 'inspection_id tx_size_w tx_deviation_khz existing_frequency_mhz existing_forward_w existing_reflected_w existing_swr replacement_forward_w replacement_reflected_w replacement_swr',
  inspection_chart_gas: 'inspection_id existing_cylinder_pressure_kpa replacement_cylinder_pressure_kpa existing_feed_pressure_kpa existing_bubble_rate_bpm compressor_pump_cycle_from_kpa consumption_kpa_per_month',
  inspection_chart_water_level: 'inspection_id shaft_encoder_increments_per_rev',
  inspection_chart_data: 'inspection_id phase rssi_dbm gas_pressure_kpa dp_counter',
  inspection_chart_fade_margin: 'inspection_id phase load_db',
  link_fade_margin: 'station_a_id station_b_id kind margin_db margin_ab_db margin_ba_db distance_km freq_mhz verdict signature model good_db ok_db band computed_at computed_by',
  app_meta: 'key value updated_at',
  health_finding: 'id source kind subject station_id ingest_token_id rx_key severity title detail evidence first_seen last_seen cleared_at',
  health_refresh: 'source at took_ms detail',
  // 0085: each station as Station Health shows it, per window.
  health_card: 'days station_id status worst findings attention card changed_at',
  health_card_run: 'days at detail',
  // 0115: base stations by name — no position, no hardware, no token.
  base_station_name: 'name receiver station_id last_seen_at',
  // 0116: the fixed base stations' receptions — no position, payload or token —
  // and the repeater carriers each stick found by the day.
  reception_public: 'id heard_at base_station receiver path protocol alert_id value_raw ok fault copy a2_source a2_path freq_mhz level_dbfs rssi_dbm snr_db cfo_hz cfo_split fmt',
  repeater_carrier_public: 'day base_station receiver path station_id centre_hz addresses',
}).map(([k, v]) => [k, new Set(v.split(' '))]));

const T = Object.fromEntries(Object.keys(COLUMNS).map(k => [k, []]));
const LISTS = {
  flood_classes: 'station_flood_class', crossings: 'station_crossing', gauge_survey: 'station_gauge_survey',
  bureau_listings: 'station_bureau_listing', flood_effects: 'station_flood_effect',
  aep_levels: 'station_aep_level', frequencies: 'station_frequency',
};
const stationUpdated = '2026-09-26T04:00:00+00:00';

DOC.stations.forEach((s, ord) => {
  T.station.push({
    id: s.id, ord, name: s.name, station_number: s.station_number ?? '', lat: s.lat ?? null, lon: s.lon ?? null,
    elevation_ahd: s.elevation_ahd ?? null, elevation_source: s.elevation_source ?? null, roles: s.roles || [],
    radio_network_ids: s.radio_network_ids || [], catchment_ids: s.catchment_ids || [], alert_ids: s.alert_ids || {},
    satcom: s.satcom || {}, rm_system_id: s.rm_system_id, enabled: s.enabled !== false, notes: s.notes || '',
    legacy_unit_id: s.legacy_unit_id ?? null, site: s.site ?? null, lga: s.lga ?? null, basin: s.basin ?? null,
    location_types: s.location_types ?? null, hub_id: s.hub_id ?? null, owner: s.owner ?? null,
    awrc_number: s.awrc_number ?? null, stream: s.stream ?? null, urbs_label: s.urbs_label ?? null,
    tbrg_bucket_size: s.TBRGbucketSize ?? null, inspection_config_key: s.inspection_config_key ?? null,
    alert2_station_id: s.alert2_station_id ?? null, proposed: s.proposed === true, station_type: s.station_type ?? null,
    proposed_year: s.proposed_year ?? null, decommissioned: s.decommissioned === true,
    decommissioned_year: s.decommissioned_year ?? null, antenna_height_m: s.antenna_height_m ?? null,
    deleted_at: null, updated_at: stationUpdated, updated_by: null,
  });
  T.station_json.push({ id: s.id, ord, updated_at: stationUpdated, doc: s });
  (s.sensors || []).forEach((x, i) => T.sensor.push({ station_id: s.id, sensor_id: x.sensor_id, type: x.type, ord: i,
    alert_id: x.alert_id ?? null, device_id: x.device_id ?? null, alert2_sensor_id: x.alert2_sensor_id ?? null }));
  for (const [key, rel] of Object.entries(LISTS)) {
    (s[key] || []).forEach((row, i) => T[rel].push({ station_id: s.id, ord: i, ...row }));
  }
  if (s.repeater) {
    T.repeater.push({ station_id: s.id, acma_licence: s.repeater.acma_licence, rx_mhz: s.repeater.rx_mhz,
      tx_mhz: s.repeater.tx_mhz, notes: s.repeater.notes, delay_ms: s.repeater.delay_ms ?? null });
    (s.repeater.pass_ranges || []).forEach((p, i) => T.pass_range.push({ repeater_id: s.id, kind: 'pass', lo: p.low, hi: p.high, ord: i }));
    (s.repeater.exclusions || []).forEach((p, i) => T.pass_range.push({ repeater_id: s.id, kind: 'exclusion', lo: p.low, hi: p.high, ord: i }));
  }
});
DOC.catchments.forEach((c, ord) => T.catchment.push({ ord, border: null, region: null, ...c }));
DOC.hubs.forEach((h, ord) => T.hub.push({ ord, ...h }));
DOC.radio_networks.forEach((n, ord) => T.radio_network.push({ ord, ...n }));
DOC.rm_systems.forEach((r, ord) => T.rm_system.push({ ord, ...r }));
T.crossing_type.push(...[['B', 'Bridge', 'the height at which the bridge goes under'], ['C', 'Causeway', 'the height at which the causeway goes under'],
  ['A', 'Approaches', 'the height at which the approaches to the crossing go under'], ['X', 'Crossing', 'the height at which the crossing goes under'],
  ['R', 'Road', 'the height at which the road goes under'], ['O', 'Old Bridge', 'the height at which the old bridge goes under'],
  ['H', 'Highway', 'the height at which the highway goes under'], ['F', 'Full Supply', 'the storage\'s full supply level'],
  ['W', 'Weir', 'the height of the weir'], ['S', 'Spillway', 'the height of the spillway'], ['T', 'Highest Astronomical Tide', 'the highest astronomical tide']]
  .map(([code, label, meaning], ord) => ({ code, label, meaning, ord })));
T.gauge_datum.push(...[['AHD', 'Australian Height Datum'], ['ASSUM', 'Assumed datum'], ['STATE', 'State datum'], ['UNKNOWN', 'Datum unknown']]
  .map(([code, label], ord) => ({ code, label, ord })));
T.bureau_index.push(...[['1', 'FloodWarn rainfall', 'Index of Queensland FloodWarn rainfall stations'], ['2', 'Daily rainfall', 'Index of Queensland daily reporting rainfall stations'],
  ['3', 'River height', 'Index of Queensland river height stations']].map(([code, label, title], ord) => ({ code, label, title, ord })));
T.app_meta.push({ key: 'schema_version', value: '39' });

// A soft-deleted station: in `station` with deleted_at set, absent from station_json.
const deletedTwin = { ...T.station[0], id: 'zz_deleted_twin', name: `${T.station[0].name} (deleted)`, deleted_at: '2026-01-01T00:00:00+00:00' };
T.station.push(deletedTwin);

// A proposed station (0039): where one is meant to go, with no number yet. Its
// record says so, and so do its columns, which the compact rows and a
// dossier's nearby list read.
const PROPOSED = { id: 'zz_proposed_gauge', name: 'Proposed Creek Gauge', station_number: '', lat: -27.57, lon: 152.39,
  elevation_ahd: null, roles: ['field'], radio_network_ids: [], catchment_ids: [], alert_ids: {},
  satcom: { enabled: false, provider: '', terminal_id: '' }, rm_system_id: 1, enabled: true, notes: '',
  proposed: true, station_type: 'auto_rain_gauge', proposed_year: 2027 };
T.station.push({ ...T.station[0], id: PROPOSED.id, name: PROPOSED.name, station_number: '', lat: PROPOSED.lat, lon: PROPOSED.lon,
  catchment_ids: [], alert_ids: {}, site: null, lga: null, basin: null, location_types: null, hub_id: null, owner: null,
  awrc_number: null, stream: null, urbs_label: null, legacy_unit_id: null, elevation_ahd: null, elevation_source: null,
  proposed: true, station_type: PROPOSED.station_type, proposed_year: PROPOSED.proposed_year });
T.station_json.push({ id: PROPOSED.id, ord: T.station_json.length, updated_at: stationUpdated, doc: PROPOSED });

// The SLS, merged per (document, bureau number) and joined to the live stations
// as the view does (0038): a station both documents list is two rows.
const bureauKey = n => ((n || '').trim().replace(/^0+/, '') || null);
const stationByKey = new Map();
for (const s of T.station) if (!s.deleted_at && bureauKey(s.station_number)) stationByKey.set(bureauKey(s.station_number), s);
for (const r of SLS.locations) {
  const st = stationByKey.get(bureauKey(r.bureau_number));
  const cat = T.catchment.find(c => c.basin_no === r.basin_no);
  T.sls_location.push({
    bureau_number: r.bureau_number, name: r.name, owner: r.owner ?? null, gauge_type: r.gauge_type ?? null,
    data_type: r.data_type ?? null, basin_no: r.basin_no ?? null, catchment_name: r.catchment_name ?? null,
    class_minor: r.class_minor ?? null, class_moderate: r.class_moderate ?? null, class_major: r.class_major ?? null,
    prediction_type: r.prediction_type ?? null, lead_time: r.lead_time ?? null, lead_time_hours: r.lead_time_hours ?? null,
    trigger_height: r.trigger ?? null, peak_accuracy: r.peak_accuracy ?? null, priority: r.priority ?? null,
    schedules: r.schedules || [], forecast_location: !!r.forecast_location, information_location: !!r.information_location,
    river_data_location: !!r.river_data_location, bureau_owned: !!r.bureau_owned, bureau_assists: !!r.bureau_assists,
    bureau_colocated: !!r.bureau_colocated, multi_schedule: (r.schedules || []).length > 1, source_note: r.source_note ?? null,
    station_id: st ? st.id : null, station_name: st ? st.name : null, catchment_id: cat ? cat.id : null,
    jurisdiction: r.jurisdiction, awrc_number: r.awrc_number ?? null, gauge_datum: r.gauge_datum ?? null,
    classes_undefined: r.classes_undefined ?? null, fast_response: !!r.fast_response, interim_service: !!r.interim_service,
  });
}
// One row per document, as load_sls_doc() writes it — its schedules read off
// the rows file, as the loader reads them.
for (const [j, file] of [['QLD', 'data/sls-qld.json'], ['NSW', 'data/sls-nsw.json']]) {
  const rows = JSON.parse(fs.readFileSync(repo(file), 'utf8'));
  const m = SLS.documents[j];
  T.sls_doc.push({ jurisdiction: j, title: m.title, version: m.version, source: m.source, place: m.place,
    published: m.published, url: m.url, loaded_at: '2026-09-28T00:00:00+00:00', updated_by: 'load_sls_doc',
    schedules: Object.fromEntries(Object.entries(rows.schedules).map(([k, v]) =>
      [k, { label: v.label, title: v.title, role: v.role, pages: v.pages, rows: v.rows.length }])) });
}

// ── The stations the checks are about ────────────────────────────────────────

const live = DOC.stations;
const RICH = live.find(s => s.flood_classes && s.aep_levels && s.crossings && s.flood_effects
  && (s.gauge_survey || []).some(g => g.datum === 'AHD' && !g.valid_to) && (s.sensors || []).some(x => x.alert_id != null)
  && s.catchment_ids && s.catchment_ids.length && s.station_number && s.lat != null);
const slsById = new Map(T.sls_location.filter(r => r.station_id).map(r => [r.station_id, r]));
const MANUAL = live.find(s => slsById.get(s.id)?.gauge_type === 'Manual');
const SPARSE = live.find(s => !s.flood_classes && !s.aep_levels && !s.gauge_survey && !s.crossings && !s.flood_effects
  && !s.bureau_listings && !slsById.has(s.id) && !(s.sensors || []).length && s.lat != null && !s.repeater);
const LIST_WL = live.find(s => Array.isArray(s.alert_ids && s.alert_ids.water_level));
check('the fixtures exist in stations.json', RICH && MANUAL && SPARSE && LIST_WL,
  `rich ${RICH && RICH.id}, manual ${MANUAL && MANUAL.id}, sparse ${SPARSE && SPARSE.id}, list water_level ${LIST_WL && LIST_WL.id}`);
if (!(RICH && MANUAL && SPARSE && LIST_WL)) {
  console.log('\nFAIL — stations.json no longer has a station of every kind these checks are about; see the predicates above.\n');
  process.exit(1);
}

const RICH_ADDRS = [...new Set((RICH.sensors || []).map(x => x.alert_id).filter(x => x != null))];

// RICH's benchmarks, invented in 0102's view's shape (the real ones are the
// Bureau's, read by tools/ingest/benchmarks.py out of the private repository):
// an AHD mark with a number over RICH's AHD zero, an assumed one, which is
// never put on the gauge, and an AHD mark with no number.
const RICH_ZERO = newestOpen(RICH.gauge_survey.filter(g => g.datum === 'AHD' && !g.valid_to));
function newestOpen(rows) { return rows.slice().sort((a, b) => String(b.valid_from || '').localeCompare(String(a.valid_from || '')))[0]; }
const zr = Number(RICH_ZERO.gauge_zero_m);
const BM_ROW = (ord, mark, level, datum, onGauge) => ({ station_id: RICH.id, station_number: RICH.station_number,
  bureau_number: String(RICH.station_number).padStart(6, '0'), ord, mark, level_m: level, datum,
  gauge_zero_m: zr, gauge_datum: 'AHD', gauge_zero_from: RICH_ZERO.valid_from || null, on_gauge_m: onGauge, printed_on: '2026-10-15' });
T.station_benchmark_public.push(
  BM_ROW(0, 'PSM 99001', Math.round((zr + 1.23) * 100) / 100, 'AHD', 1.23),
  BM_ROW(1, null, 8.57, 'ASSUM', null),
  BM_ROW(2, null, Math.round((zr + 6.4) * 100) / 100, 'AHD', 6.4));
const WL_SENSOR = RICH.sensors.find(x => /^Water Level/.test(x.type) && x.alert_id != null) || RICH.sensors.find(x => x.alert_id != null);
const WL_ADDR = `a:${WL_SENSOR.alert_id}`;
const OTHER_ADDR = `a:${RICH_ADDRS.find(a => a !== WL_SENSOR.alert_id) ?? WL_SENSOR.alert_id}`;

// A repeater that passes one of RICH's addresses: an existing one if the data
// has it, else the first repeater given a range that covers it.
const passes = (rep, a) => T.pass_range.some(p => p.repeater_id === rep && p.kind === 'pass' && p.lo <= a && a <= p.hi)
  && !T.pass_range.some(p => p.repeater_id === rep && p.kind === 'exclusion' && p.lo <= a && a <= p.hi);
let REPEATER = live.find(s => s.repeater && s.id !== RICH.id && RICH_ADDRS.some(a => passes(s.id, a)));
if (!REPEATER) {
  REPEATER = live.find(s => s.repeater && s.id !== RICH.id);
  T.pass_range.push({ repeater_id: REPEATER.id, kind: 'pass', lo: RICH_ADDRS[0], hi: RICH_ADDRS[0], ord: 99 });
}
// …and one whose pass range covers RICH's address but whose exclusion takes it
// back: it must not be listed.
const EXCLUDER = live.find(s => s.repeater && s.id !== RICH.id && s.id !== REPEATER.id && !RICH_ADDRS.some(a => passes(s.id, a)));
T.pass_range.push({ repeater_id: EXCLUDER.id, kind: 'pass', lo: RICH_ADDRS[0], hi: RICH_ADDRS[0], ord: 98 },
  { repeater_id: EXCLUDER.id, kind: 'exclusion', lo: RICH_ADDRS[0], hi: RICH_ADDRS[0], ord: 98 });

// Telemetry, health, visits and a link for RICH — synthetic, in the real shapes.
const hour = 3600000;
T.station_health.push({ station_key: RICH.id, station_id: RICH.id, station_name: RICH.name, online: true,
  since: iso(NOW - 30 * hour), last_seen_at: iso(NOW - 5 * 60000), last_reading_at: iso(NOW - 15 * 60000),
  minutes_since_seen: 5.2, minutes_since_reading: 15.1, last_status: { battery_v: 12.9 }, reported_by: 'bridge-test', updated_at: iso(NOW) });
for (let t = NOW - 2 * 24 * hour; t < NOW; t += 15 * 60000) {
  for (const addr of [WL_ADDR, OTHER_ADDR]) {
    const alert = Number(addr.slice(2));
    T.reading.push({ alert_id: alert, station_number: null, channel: '', addr, station_id: RICH.id, reading_ts: iso(t),
      received_at: iso(t + 20000), value_raw: 1000 + ((t / 60000) % 500), value: null, unit: null, quality: 0, protocol: 0,
      source: 0, path: null, dup_count: 0, dup_paths: [] });
  }
}
for (let t = Math.floor((NOW - 12 * 24 * hour) / hour) * hour; t < NOW; t += hour) {
  for (const addr of [WL_ADDR, OTHER_ADDR]) {
    T.reading_hourly.push({ addr, bucket: iso(t), alert_id: Number(addr.slice(2)), station_number: null, channel: '',
      station_id: RICH.id, unit: null, n: 4, n_dup: 1, n_val: 0, raw_min: 1000, raw_max: 1010, raw_sum: 4020, raw_last: 1010,
      raw_mean: 1005, val_min: null, val_max: null, val_sum: null, val_last: null, val_mean: null, first_ts: iso(t), last_ts: iso(t + 45 * 60000) });
  }
}
for (let d = 40; d >= 0; d--) {
  const t = NOW - d * 24 * hour;
  for (const addr of [WL_ADDR, OTHER_ADDR]) {
    T.reading_daily.push({ addr, bucket: day(t), alert_id: Number(addr.slice(2)), station_number: null, channel: '',
      station_id: RICH.id, unit: null, n: 96, n_dup: 12, n_val: 0, raw_min: 990 + d, raw_max: 1100 + d, raw_sum: 100000,
      raw_last: 1050 + d, raw_mean: 1041, val_min: null, val_max: null, val_sum: null, val_last: null, val_mean: null,
      first_ts: iso(t), last_ts: iso(t + 23 * hour) });
  }
}
const VISITS = [['v-2024', '2024-05-01'], ['v-2025', '2025-06-10'], ['v-2026', '2026-03-15']];
VISITS.forEach(([id, date]) => T.inspection_chart_visit.push({ id, station_id: RICH.id, inspected_on: date, date_precision: 'day', origin: 'typed' }));
T.inspection_chart_visit.push({ id: 'v-undated', station_id: RICH.id, inspected_on: null, date_precision: null, origin: 'imported' });
T.inspection_chart_power.push({ inspection_id: 'v-2026', battery_existing_v: 12.7, solar_output_v: 19.1, battery_existing_v_under_load: null });
T.inspection_chart_radio.push({ inspection_id: 'v-2026', existing_forward_w: 4.8, existing_reflected_w: 0.1, existing_swr: 1.2 });
T.inspection_chart_data.push({ inspection_id: 'v-2026', phase: 'initial', rssi_dbm: -96, gas_pressure_kpa: null, dp_counter: 12 });
T.inspection_chart_fade_margin.push({ inspection_id: 'v-2026', phase: 'this_visit', load_db: 18 },
  { inspection_id: 'v-2026', phase: 'this_visit', load_db: 22 }, { inspection_id: 'v-2025', phase: 'original', load_db: 16 });
T.inspection_chart_gas.push({ inspection_id: 'v-2025', existing_cylinder_pressure_kpa: 9000 });
const [la, lb] = [RICH.id, REPEATER.id].sort();
T.link_fade_margin.push({ station_a_id: la, station_b_id: lb, kind: 'field', margin_db: 17.5, margin_ab_db: 17.5, margin_ba_db: 19,
  distance_km: 21.4, freq_mhz: 170.2, verdict: 'clear', signature: 'sig', model: 'itm-v1', good_db: 15, ok_db: 6, band: 'good',
  computed_at: '2026-09-01T00:00:00+00:00', computed_by: null });

// Latest readings (#230): besides RICH, a station in a radio network RICH is
// not in, a rain gauge whose clock runs half an hour fast, the ELPRO test rig
// (placed nowhere), Test Bench reporting by station-number address, two addresses no
// station can be named for, and the deleted twin, whose readings must not
// bring it back.
const firstAlert = s => (s.sensors || []).find(x => x.alert_id != null);
const NETWORKED = live.find(s => (s.radio_network_ids || []).length && s.basin && s.basin !== RICH.basin && s.lat != null
  && firstAlert(s) && !(RICH.radio_network_ids || []).some(n => s.radio_network_ids.includes(n)));
const RAINY = NETWORKED && live.find(s => JSON.stringify(api.stationKinds(s)) === '["rain"]' && s.lat != null && firstAlert(s)
  && s.basin !== RICH.basin && s.basin !== NETWORKED.basin && !(s.radio_network_ids || []).includes(NETWORKED.radio_network_ids[0]));
const ELPRO = live.find(s => s.id === 'elpro_test');
// Test Bench: since 0119 the workshop rig's channels are the site's own, so a
// placed station that reports on a station-number address.
const TEST_BENCH = live.find(s => s.id === 'test_bench');
// …and a second ELPRO channel, last heard hours before the first: a station's
// latest_at is the newest of its channels, which only differing channels show.
const ELPRO_SECOND = ELPRO && firstAlert(ELPRO)
  && (ELPRO.sensors || []).filter(x => x.alert_id != null && x.alert_id !== firstAlert(ELPRO).alert_id)[0];
const latestFixtures = NETWORKED && RAINY && ELPRO && TEST_BENCH && ELPRO_SECOND && ELPRO.lat == null && TEST_BENCH.lat != null;
check('the latest-readings fixtures exist in stations.json', latestFixtures,
  `networked ${NETWORKED && NETWORKED.id}, rain-only ${RAINY && RAINY.id}, rigs ${ELPRO && ELPRO.id} ${TEST_BENCH && TEST_BENCH.id}`);
if (!latestFixtures) {
  console.log('\nFAIL — stations.json no longer has a station of every kind the latest-readings checks are about; see the predicates above.\n');
  process.exit(1);
}
const plainReading = (addr, stationId, t, valueRaw, extra = {}) => ({ alert_id: /^a:/.test(addr) ? Number(addr.slice(2)) : null,
  station_number: null, channel: '', addr, station_id: stationId, reading_ts: iso(t), received_at: iso(t + 20000),
  value_raw: valueRaw, value: null, unit: null, quality: 0, protocol: 0, source: 0, path: null, dup_count: 0, dup_paths: [], ...extra });
const NETWORKED_ADDR = `a:${firstAlert(NETWORKED).alert_id}`;
const RAINY_ADDR = `a:${firstAlert(RAINY).alert_id}`;
const ELPRO_ADDR = `a:${firstAlert(ELPRO).alert_id}`;
const TEST_BENCH_ADDR = 's:999998/level_1';
T.reading.push(
  plainReading(`a:${ELPRO_SECOND.alert_id}`, ELPRO.id, NOW - 3 * hour, 17),
  plainReading(NETWORKED_ADDR, NETWORKED.id, NOW - 3 * hour, 640), plainReading(NETWORKED_ADDR, NETWORKED.id, NOW - 2 * hour, 650),
  plainReading(RAINY_ADDR, RAINY.id, NOW - 26 * hour, 11), plainReading(RAINY_ADDR, RAINY.id, NOW + 30 * 60000, 12),
  plainReading(ELPRO_ADDR, ELPRO.id, NOW - 9 * 60000, 248, { path: 'meganet/v1/elpro_test/logger' }),
  plainReading(TEST_BENCH_ADDR, TEST_BENCH.id, NOW - 70 * 60000, 1.21, { alert_id: null, station_number: '999998', channel: 'level_1', unit: 'm', value: 1.21 }),
  plainReading(TEST_BENCH_ADDR, TEST_BENCH.id, NOW - 10 * 60000, 1.234, { alert_id: null, station_number: '999998', channel: 'level_1', unit: 'm', value: 1.234 }),
  plainReading('a:7', null, NOW - 40 * 60000, 3),
  plainReading('a2:1001/0', null, NOW - 5 * 60000, 248, { alert_id: null }),
  plainReading('a:65000', deletedTwin.id, NOW - 60000, 1));
// The view, by its own rule: per address, the newest reading_ts, then the
// later received, then the larger value (tools/check_reading_latest.sql
// proves the SQL keeps that rule; this only has to keep it too).
function latestOf(readings) {
  const best = new Map();
  const later = (a, b) => (a.reading_ts !== b.reading_ts ? Date.parse(a.reading_ts) > Date.parse(b.reading_ts)
    : a.received_at !== b.received_at ? Date.parse(a.received_at) > Date.parse(b.received_at) : a.value_raw > b.value_raw);
  for (const r of readings) if (!best.has(r.addr) || later(r, best.get(r.addr))) best.set(r.addr, r);
  return [...best.values()].map(r => Object.fromEntries([...COLUMNS.reading_latest].map(c => [c, r[c] ?? null])));
}
T.reading_latest = latestOf(T.reading);

// ── The stub, the worker and a few ways to call it ───────────────────────────

const stub = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: COLUMNS, tables: T });
globalThis.fetch = (input, init) => stub.fetch(input, init);
// The siting screen reads the State's services and Elvis, never the database:
// it gets a stand-in of its own, so the database stub sees none of it.
const SITE = sitingFixture();
siting.useFetch(SITE.fetch);

// The static-assets binding, serving the repository's files as the deploy
// does, and recording every read.
const assetReads = [];
const ASSETS = {
  async fetch(req) {
    const u = new URL(typeof req === 'string' ? req : req.url);
    assetReads.push({ method: typeof req === 'string' ? 'GET' : req.method, path: u.pathname });
    try {
      return new Response(fs.readFileSync(repo(decodeURIComponent(u.pathname).replace(/^\/+/, ''))), { headers: { 'Content-Type': 'application/json' } });
    } catch (_) {
      return new Response('Not found', { status: 404 });
    }
  },
};
const ENV = { ASSETS };

let ipCounter = 0;
const freshIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;
const ctx = { waitUntil: () => {} };

async function send(path, { method = 'GET', headers = {}, body, env = ENV, ip } = {}) {
  const h = new Headers(headers);
  if (!h.has('CF-Connecting-IP')) h.set('CF-Connecting-IP', ip || freshIp());
  const init = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://floodwarning.net${path}`, init), env, ctx);
  const text = res.status === 204 || res.status === 304 || method === 'HEAD' ? '' : await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { /* not JSON */ }
  return { res, status: res.status, text, json, headers: res.headers };
}

const get = (path, opts) => send(path, opts);
const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
const mcp = (body, { headers = {}, ...rest } = {}) => send('/api/mcp', { method: 'POST', body, headers: { ...MCP_HEADERS, ...headers }, ...rest });
let rpcId = 1;
const rpc = (method, params, opts) => mcp({ jsonrpc: '2.0', id: rpcId++, method, ...(params !== undefined ? { params } : {}) }, opts);

// ── Index and OpenAPI ────────────────────────────────────────────────────────
section('Index and OpenAPI');

{
  const r = await get('/api/v1/');
  check('GET /api/v1/ answers 200 JSON', r.status === 200 && r.json && r.json.read_only === true, `status ${r.status}`);
  check('the index lists every endpoint', api.ENDPOINTS.every(e => r.json.endpoints.some(x => x.path === e.path)),
    `${r.json.endpoints.length} endpoints`);
  check('the index names the MCP server, the OpenAPI document and the docs',
    r.json.mcp.url === 'https://floodwarning.net/api/mcp' && r.json.openapi.endsWith('/api/v1/openapi.json') && r.json.docs === api.DOCS_URL);
  check('the index carries the disclaimer from about.html', /not a flood warning service/.test(r.json.disclaimer));
  check('CORS is open for GET', r.headers.get('access-control-allow-origin') === '*');
  check('a 200 is cacheable for 60 s and has an ETag',
    r.headers.get('cache-control') === 'public, max-age=60' && /^W\/"[0-9a-f]+"$/.test(r.headers.get('etag') || ''), r.headers.get('etag'));
  check('without the binding the isolate limiter answers, and says so', r.headers.get('x-ratelimit-limiter') === 'isolate');
  check('the rate policy header states the three rules', r.headers.get('x-ratelimit-policy') === api.RATE_LIMIT_POLICY, r.headers.get('x-ratelimit-policy'));
  check('the API asks not to be indexed', r.headers.get('x-robots-tag') === 'noindex');
  const bare = await get('/api/v1');
  check('/api/v1 without the slash is the index too', bare.status === 200 && bare.json.name === r.json.name);
  const unknown = await get('/api/v1/nothing-here');
  check('an unknown endpoint is a JSON 404', unknown.status === 404 && unknown.json.error === 'not found', unknown.json && unknown.json.detail);
}

{
  const r = await get('/api/v1/openapi.json');
  const doc = r.json;
  check('the OpenAPI document is valid JSON, version 3.1', r.status === 200 && doc && doc.openapi === '3.1.0');
  check('it describes every endpoint', api.ENDPOINTS.every(e => doc.paths[e.path] && doc.paths[e.path].get),
    Object.keys(doc.paths).join(' '));
  check('every operation has a unique operationId',
    new Set(Object.values(doc.paths).map(p => p.get.operationId)).size === Object.keys(doc.paths).length);
  const longDesc = Object.values(doc.paths).filter(p => (p.get.description || '').length > 300 || (p.get.summary || '').length > 300);
  check('no operation description is over 300 characters (GPT Actions\' limit)', longDesc.length === 0, longDesc.map(p => p.get.operationId).join(', '));
  const params = Object.values(doc.paths).flatMap(p => p.get.parameters || []).filter(p => p.description);
  check('no parameter description is over 700 characters', params.every(p => p.description.length <= 700));
  const refs = JSON.stringify(doc).match(/"#\/components\/[^"]+"/g) || [];
  const dangling = refs.map(x => x.slice(2, -1).split('/').slice(1)).filter(pathParts => {
    let node = doc; for (const p of pathParts) node = node && node[p]; return !node;
  });
  check('every $ref resolves', dangling.length === 0, dangling.map(d => d.join('/')).join(', '));
  check('the server is this origin', doc.servers[0].url === 'https://floodwarning.net');
  check('the document is under GPT Actions\' size limit', r.text.length < 100000, `${r.text.length} bytes`);
}

// ── /api/v1/stations ─────────────────────────────────────────────────────────
section('Station search');

// Every live row of the station table — the file's stations and the proposal above.
const liveCount = T.station.filter(s => !s.deleted_at).length;
{
  const r = await get('/api/v1/stations');
  const s = r.json && r.json.stations;
  check('the default page is 25 compact rows', r.status === 200 && s.length === 25 && r.json.limit === 25, `${s && s.length}`);
  check('the total is the live station count, soft deletes excluded', r.json.total === liveCount, `${r.json.total} vs ${liveCount}`);
  check('there is a next page link', typeof r.json.next === 'string' && r.json.next.includes('offset=25'), r.json.next);
  const keys = ['id', 'name', 'station_number', 'lat', 'lon', 'elevation_ahd_m', 'elevation_source', 'roles', 'kinds', 'catchments',
    'basin', 'stream', 'lga', 'hub_id', 'radio_network_ids', 'telemetry', 'sls', 'has'];
  check('a row has the compact shape', s.every(x => keys.every(k => k in x)), keys.filter(k => !(k in s[0])).join(', '));
  check('the deleted twin never appears', !(await get('/api/v1/stations?q=deleted')).json.stations.some(x => x.id === 'zz_deleted_twin'));
}

{
  const word = RICH.name.split(' ')[0];
  const r = await get(`/api/v1/stations?q=${encodeURIComponent(RICH.name)}`);
  check('q by full name puts the station first', r.status === 200 && r.json.stations[0] && r.json.stations[0].id === RICH.id,
    r.json.stations[0] && r.json.stations[0].id);
  const w = await get(`/api/v1/stations?q=${encodeURIComponent(word)}`);
  check('q by one word of the name finds it', w.json.stations.some(x => x.id === RICH.id) || w.json.total > w.json.count, `${w.json.total} matches`);
  const n = await get(`/api/v1/stations?q=${RICH.station_number}`);
  check('q by Bureau number puts the station first', n.json.stations[0] && n.json.stations[0].id === RICH.id, n.json.stations[0] && n.json.stations[0].id);
  const padded = await get(`/api/v1/stations?q=0${RICH.station_number}`);
  check('a zero-padded Bureau number (as the SLS writes it) still finds it', padded.json.stations.some(x => x.id === RICH.id));
  const a = await get(`/api/v1/stations?q=${WL_SENSOR.alert_id}`);
  check('q by ALERT address finds the station that carries it', a.json.stations.some(x => x.id === RICH.id), `${a.json.total} matches`);
  const row = n.json.stations[0];
  check('the row carries its SLS words, flood-level flags and kinds',
    row.has.flood_classes && row.has.aep_levels && row.has.crossings && row.has.gauge_survey && Array.isArray(row.kinds),
    JSON.stringify(row.has));
  check('the row names its catchment', row.catchments.length && row.catchments[0].name, JSON.stringify(row.catchments));
  const quoted = await get(`/api/v1/stations?q=${encodeURIComponent('St. George, "x" (y)')}`);
  check('punctuation in q cannot break the query', quoted.status === 200, `${quoted.status} ${quoted.json && quoted.json.detail}`);
  const short = await get('/api/v1/stations?q=a');
  check('a one-letter q is refused', short.status === 400, short.json && short.json.detail);
}

{
  const r = await get(`/api/v1/stations?near=${RICH.lat},${RICH.lon}&radius_km=20`);
  const s = r.json.stations;
  const sorted = s.every((x, i) => i === 0 || x.distance_km >= s[i - 1].distance_km);
  check('near puts the station at the point first, at 0 km', s[0] && s[0].distance_km === 0 && s.some(x => x.id === RICH.id && x.distance_km === 0),
    s[0] && `${s[0].id} ${s[0].distance_km}`);
  check('near sorts by distance and stays inside the radius', sorted && s.every(x => x.distance_km <= 20), s.map(x => x.distance_km).slice(0, 6).join(', '));
  check('near rows carry a bearing and a compass direction', s.slice(1).every(x => Number.isInteger(x.bearing_deg) && /^[NSEW]{1,3}$/.test(x.direction)));
  const expected = live.filter(x => x.lat != null && x.lon != null)
    .filter(x => haversine(RICH.lat, RICH.lon, x.lat, x.lon) <= 20).length;
  check('near counts what is really inside the radius', r.json.total === expected, `${r.json.total} vs ${expected}`);
  const big = await get(`/api/v1/stations?near=${RICH.lat},${RICH.lon}&radius_km=251`);
  check('a radius over 250 km is refused', big.status === 400, big.json.detail);
  const orphan = await get('/api/v1/stations?radius_km=5');
  check('radius_km without near is refused', orphan.status === 400);
  const badNear = await get('/api/v1/stations?near=brisbane');
  check('a malformed near is refused with the format', badNear.status === 400 && /lat,lon/.test(badNear.json.detail));
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

{
  const cid = RICH.catchment_ids[0];
  const inCat = live.filter(s => (s.catchment_ids || []).includes(cid)).length;
  const r = await get(`/api/v1/stations?catchment=${cid}&limit=100`);
  check('catchment by id filters to that basin', r.json.total === inCat && r.json.stations.every(s => s.catchments.some(c => c.id === cid)),
    `${r.json.total} vs ${inCat}`);
  const name = DOC.catchments.find(c => c.id === cid).name;
  const byName = await get(`/api/v1/stations?catchment=${encodeURIComponent(name)}`);
  check('catchment by name does the same', byName.json.total === inCat, `${byName.json.total}`);
  const none = await get('/api/v1/stations?catchment=atlantis');
  check('an unknown catchment is an empty answer that says why', none.status === 200 && none.json.count === 0 && /No catchment/.test(none.json.notes.join(' ')));

  const river = await get(`/api/v1/stations?catchment=${cid}&type=river&limit=100`);
  const riverExpected = live.filter(s => (s.catchment_ids || []).includes(cid) && api.stationKinds(s).includes('river')).length;
  check('type=river keeps exactly the river stations', river.json.total === riverExpected && river.json.stations.every(s => s.kinds.includes('river')),
    `${river.json.total} vs ${riverExpected}`);
  const rain = await get('/api/v1/stations?type=rain&limit=100');
  const rainExpected = live.filter(s => api.stationKinds(s).includes('rain')).length;
  check('type=rain keeps exactly the rain stations', rain.json.total === rainExpected && rain.json.stations.every(s => s.kinds.includes('rain')),
    `${rain.json.total} vs ${rainExpected}`);
  const reps = await get('/api/v1/stations?type=repeater&limit=100');
  check('type=repeater is the repeaters', reps.json.total === live.filter(s => (s.roles || []).includes('repeater')).length
    && reps.json.stations.every(s => s.roles.includes('repeater')));
  const base = await get('/api/v1/stations?role=base');
  check('role=base is the base stations', base.json.total === live.filter(s => (s.roles || []).includes('base')).length);
  const both = await get(`/api/v1/stations?q=${encodeURIComponent(RICH.name.split(' ')[0])}&type=river`);
  check('q and type together (two logic groups) are accepted', both.status === 200, both.json && both.json.detail);
}

{
  const manualExpected = live.filter(s => slsById.get(s.id)?.gauge_type === 'Manual').length;
  const r = await get('/api/v1/stations?manual=true&limit=100');
  check('manual=true keeps what the SLS calls Manual, all of it', r.json.total === manualExpected
    && r.json.stations.every(s => s.sls && s.sls.gauge_type === 'Manual'), `${r.json.total} vs ${manualExpected}`);
  const autoExpected = live.filter(s => slsById.get(s.id)?.gauge_type === 'Automatic').length;
  const a = await get('/api/v1/stations?manual=false&limit=5');
  check('manual=false keeps what it calls Automatic', a.json.total === autoExpected, `${a.json.total} vs ${autoExpected}`);
  const m = await get(`/api/v1/stations?q=${MANUAL.station_number}&manual=true`);
  check('a manual station is found with manual=true', m.json.stations.some(s => s.id === MANUAL.id));
  api.resetApiState();
  stub.maxRows = 300;      // a server cap below the page size: paging must trust the count, not a short page
  const capped = await get('/api/v1/stations?manual=true&limit=5');
  stub.maxRows = 1000;
  check('the candidate and SLS reads page past a server max-rows below the page size', capped.json.total === manualExpected,
    `${capped.json.total} vs ${manualExpected}`);
  const bad = await get('/api/v1/stations?manual=maybe');
  check('manual must be true or false', bad.status === 400);
}

{
  const r = await get('/api/v1/stations?limit=500');
  check('a limit over 100 is clamped, with a note', r.status === 200 && r.json.limit === 100 && r.json.count === 100
    && r.json.notes.some(n => /maximum of 100/.test(n)), r.json.notes.join(' '));
  check('a zero limit is refused', (await get('/api/v1/stations?limit=0')).status === 400);
  check('a non-numeric limit is refused', (await get('/api/v1/stations?limit=ten')).status === 400);
  const past = await get(`/api/v1/stations?offset=${liveCount + 10}`);
  check('an offset past the end is an empty last page, not an error', past.status === 200 && past.json.count === 0 && past.json.next === null,
    `${past.status}`);
  const unk = await get('/api/v1/stations?name=x');
  check('an unknown parameter is refused, naming the accepted ones', unk.status === 400 && /Accepted: q, near/.test(unk.json.detail), unk.json.detail);
  const dup = await get('/api/v1/stations?q=ab&q=cd');
  check('a repeated parameter is refused', dup.status === 400);
  const all = [];
  let next = '/api/v1/stations?type=base&limit=2';
  for (let i = 0; i < 10 && next; i++) {
    const p = await get(next.replace('https://floodwarning.net', ''));
    all.push(...p.json.stations.map(s => s.id));
    next = p.json.next;
  }
  check('following next pages through without repeats', new Set(all).size === all.length
    && all.length === live.filter(s => (s.roles || []).includes('base')).length, `${all.length} rows`);
}

// ── One station ──────────────────────────────────────────────────────────────
section('One station');

{
  const r = await get(`/api/v1/stations/${RICH.id}`);
  check('GET /stations/{id} returns the register record as it is', r.status === 200
    && JSON.stringify(r.json.station) === JSON.stringify(RICH), `status ${r.status}`);
  check('…with its SLS rows and health row', Array.isArray(r.json.sls) && r.json.health && r.json.health.online === true);
  check('…and links to its other routes', r.json.links.dossier.endsWith(`/stations/${RICH.id}/dossier`));
  const upper = await get(`/api/v1/stations/${RICH.id.toUpperCase()}`);
  check('an id is not case-sensitive', upper.status === 200 && upper.json.id === RICH.id);
  const byNum = await get(`/api/v1/stations/${RICH.station_number}`);
  check('a Bureau number stands in for the id, and says so', byNum.status === 200 && byNum.json.id === RICH.id
    && /station number/.test(byNum.json.resolved_from || ''), byNum.json && (byNum.json.resolved_from || byNum.json.detail));
  const missing = await get('/api/v1/stations/no_such_station_here');
  check('an unknown id is 404 with advice', missing.status === 404 && /stations\?q=/.test(missing.json.detail));
  const badId = await get('/api/v1/stations/%3Cscript%3E');
  check('a malformed id is 400', badId.status === 400, badId.json && badId.json.detail);
  const deleted = await get('/api/v1/stations/zz_deleted_twin');
  check('a soft-deleted station is not found', deleted.status === 404);
}

// ── The dossier ──────────────────────────────────────────────────────────────
section('Dossier');

let dossier;
{
  stub.requests = [];
  const r = await get(`/api/v1/stations/${RICH.id}/dossier`);
  dossier = r.json;
  const calls = stub.requests.length;
  check('the dossier answers 200', r.status === 200, `status ${r.status} ${r.json && r.json.detail}`);
  check(`it stays inside the fan-out cap (${api.LIMITS.upstreamPerRequest} reads)`, calls <= api.LIMITS.upstreamPerRequest, `${calls} reads`);
  const sections = ['identity', 'location', 'networks_and_radio', 'telemetry', 'service_level', 'bureau_listings', 'flood_levels',
    'inspections', 'nearby_stations', 'acma'];
  check('every section is there, each with a status', sections.every(k => dossier[k] && typeof dossier[k].status === 'string'),
    sections.filter(k => !dossier[k]).join(', '));
  check('it has sources, a generated_at, links and the disclaimer', dossier.sources.length >= 5 && dossier.generated_at
    && dossier.links.readings && /not a flood warning service/.test(dossier.disclaimer));
  check('the summary is plain sentences', Array.isArray(dossier.summary) && dossier.summary.length >= 3 && dossier.summary[0].includes(RICH.name),
    dossier.summary[0]);
  const loc = dossier.location;
  check('location carries the height and where it came from', loc.elevation_ahd_m === (RICH.elevation_ahd ?? null)
    && (loc.elevation_ahd_m == null || /surveyed|modelled/.test(loc.elevation_source)), `${loc.elevation_ahd_m} ${loc.elevation_source}`);
  check('location names the catchment and hub', loc.catchments[0].name && (!RICH.hub_id || loc.hub.name), JSON.stringify(loc.hub));

  const fl = dossier.flood_levels;
  const zero = RICH.gauge_survey.find(g => g.datum === 'AHD' && !g.valid_to);
  const cur = [...RICH.flood_classes].sort((a, b) => (b.as_at || '').localeCompare(a.as_at || ''))[0];
  check('the current flood classes are the newest edition', fl.flood_classes.status === 'ok' && fl.flood_classes.current.as_at === cur.as_at);
  const minorAhd = cur.minor_m != null ? Math.round((zero.gauge_zero_m + cur.minor_m) * 1000) / 1000 : null;
  check('a class is put in AHD by the AHD gauge zero in force', minorAhd == null || fl.flood_classes.current_m_ahd.minor === minorAhd,
    `${fl.flood_classes.current_m_ahd && fl.flood_classes.current_m_ahd.minor} vs ${minorAhd}`);
  check('the AEP levels are flagged indicative, in m AHD', fl.aep_levels.status === 'ok' && fl.aep_levels.indicative === true && fl.aep_levels.unit === 'm AHD');
  check('the ladder is in m AHD, lowest first', fl.ladder_m_ahd.levels.length > 0
    && fl.ladder_m_ahd.levels.every((l, i, a) => i === 0 || l.m_ahd >= a[i - 1].m_ahd));
  check('the datum caveats are stated', fl.caveats.some(c => /on the station's gauge/.test(c)) && fl.caveats.some(c => /indicative/.test(c)));
  const aepRow = fl.aep_levels.selected;
  const apart = aepRow.ground_m != null && Math.abs(aepRow.ground_m - zero.gauge_zero_m) > 10;
  check('the ladder warns when the AEP sheet\'s ground is far from the gauge zero, and only then',
    apart === /Compare the two sets with care/.test(fl.ladder_m_ahd.note), `ground ${aepRow.ground_m}, zero ${zero.gauge_zero_m}`);
  check('crossings carry the legend\'s words', fl.crossings.status === 'ok' && fl.crossings.items.every(c => !c.crossing_type || c.crossing_type_label));

  const tel = dossier.telemetry;
  check('health says when Flood-Net last heard it', tel.health.status === 'ok' && tel.health.last_seen_at && tel.health.minutes_since_seen === 5);
  const ch = tel.recent_daily.channels || [];
  check('recent daily rollups are summarised per channel over exactly 30 UTC days', tel.recent_daily.status === 'ok' && ch.length === 2
    && ch.every(c => c.days_with_data === 30), ch.map(c => `${c.addr}:${c.days_with_data}`).join(' '));
  check('a channel is labelled with its sensor type', ch.some(c => Array.isArray(c.sensor_types) && c.sensor_types.length));

  const insp = dossier.inspections;
  check('inspections: the count, the last visit, and its numbers', insp.status === 'ok' && insp.visits_recorded === 4
    && insp.last_visit.date === '2026-03-15' && insp.recent_visits[0].power.battery_existing_v === 12.7, JSON.stringify(insp.last_visit));
  check('fade margins fold to the best reading per phase', insp.recent_visits[0].fade_margin_db_by_phase.this_visit === 22);
  check('no null leaks into the visit numbers', !JSON.stringify(insp.recent_visits).includes('null'));

  const near = dossier.nearby_stations;
  check('the five nearest stations, nearest first, not itself', near.status === 'ok' && near.stations.length === 5
    && near.stations.every((s, i, a) => s.id !== RICH.id && (i === 0 || s.distance_km >= a[i - 1].distance_km)));

  const radio = dossier.networks_and_radio;
  check('repeaters listening includes the repeater that passes its address',
    radio.repeaters_listening.status === 'ok' && radio.repeaters_listening.repeaters.some(x => x.id === REPEATER.id),
    JSON.stringify(radio.repeaters_listening.repeaters && radio.repeaters_listening.repeaters.map(x => x.id)));
  check('…and not one whose exclusion takes the address back', !radio.repeaters_listening.repeaters.some(x => x.id === EXCLUDER.id), EXCLUDER.id);
  check('the saved link margin is there, with the other end named', radio.link_margins.status === 'ok'
    && radio.link_margins.links[0].other_station.id === REPEATER.id && radio.link_margins.links[0].other_station.name === REPEATER.name);
  check('the Radio Mobile system is named', radio.rm_system && radio.rm_system.name);

  check('the Bureau listings name their index, not just its number', !RICH.bureau_listings
    || (dossier.bureau_listings.status === 'ok' && dossier.bureau_listings.items.every(i => /^Index of Queensland/.test(i.index))),
    JSON.stringify(dossier.bureau_listings.items && dossier.bureau_listings.items[0]));
  const sl = dossier.service_level;
  check('the SLS section is present either way and names every document\'s edition', ['ok', 'not recorded'].includes(sl.status)
    && sl.editions.length === 2 && sl.editions.every(e => e.version === SLS.documents[e.jurisdiction].version
      && e.current_edition_url === SLS.documents[e.jurisdiction].url) && sl.edition && sl.edition.version,
    JSON.stringify(sl.editions));
  check('the dossier stays well inside an MCP client\'s output budget', r.text.length < 60000, `${r.text.length} bytes`);
}

{
  const r = await get(`/api/v1/stations/${SPARSE.id}/dossier`);
  const d = r.json;
  const empties = ['service_level', 'bureau_listings', 'inspections'];
  check('a sparse station\'s dossier still has every section', r.status === 200 && empties.every(k => d[k].status === 'not recorded' && d[k].detail),
    empties.map(k => `${k}:${d[k] && d[k].status}`).join(' '));
  check('…and says "not recorded" for each flood list rather than leaving it out',
    ['gauge_zero', 'flood_classes', 'crossings', 'flood_effects', 'aep_levels'].every(k => d.flood_levels[k].status === 'not recorded' && d.flood_levels[k].detail));
  check('no telemetry is "not recorded" with the reason', d.telemetry.health.status === 'not recorded' && /Bureau/.test(d.telemetry.health.detail)
    && d.telemetry.recent_daily.status === 'not recorded');
}

{
  // A proposal is one in its identity, and said to be one before anything else.
  const r = await get(`/api/v1/stations/${PROPOSED.id}/dossier`);
  const id = r.json && r.json.identity;
  check('a proposed station\'s identity says so, with its type and its year', r.status === 200 && id.proposed === true
    && id.station_type === 'auto_rain_gauge' && id.proposed_year === 2027, JSON.stringify(id));
  check('…and its summary says it next after its name, in words',
    /^It is proposed, not yet established: an automatic rain gauge, proposed for 2027/.test(r.json.summary[1] || ''),
    JSON.stringify(r.json.summary.slice(0, 2)));
  const st = await get(`/api/v1/stations/${PROPOSED.id}`);
  check('…and its record carries the three keys', st.status === 200 && st.json.station.proposed === true
    && st.json.station.proposed_year === 2027);
  // An established station has no proposal; its type is the one on record, if any.
  const est = dossier.identity;
  check('an established station is not proposed, has no year and only its own type', est.proposed === false
    && est.station_type === (RICH.station_type || null) && est.proposed_year === null,
    JSON.stringify({ proposed: est.proposed, station_type: est.station_type }));

  // The compact rows carry it too, now the columns are there (0039 is live):
  // found by a search, a proposal says what it is; an established row says not.
  const found = await get(`/api/v1/stations?q=${encodeURIComponent('Proposed Creek')}`);
  const row = found.json && (found.json.stations || []).find(x => x.id === PROPOSED.id);
  check('a search row for a proposal says so, with its type and its year', found.status === 200 && row
    && row.proposed === true && row.station_type === 'auto_rain_gauge' && row.proposed_year === 2027, JSON.stringify(row));
  const plain = await get(`/api/v1/stations?q=${encodeURIComponent(RICH.name)}`);
  const prow = plain.json && (plain.json.stations || []).find(x => x.id === RICH.id);
  check('…and an established station\'s row is not proposed, with no year and only its own type', plain.status === 200 && prow
    && prow.proposed === false && prow.station_type === (RICH.station_type || null) && prow.proposed_year === null, JSON.stringify(prow && {
      proposed: prow.proposed, station_type: prow.station_type, proposed_year: prow.proposed_year }));

  // A dossier's nearby list marks a proposed neighbour: a station with the
  // proposal among its nearest (within four, for a margin on ties).
  const placed = T.station.filter(x => !x.deleted_at && x.lat != null && x.lon != null);
  const nearestTo = (lat, lon, not) => placed.filter(x => x.id !== not)
    .map(x => ({ id: x.id, d: haversine(lat, lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d);
  const host = nearestTo(PROPOSED.lat, PROPOSED.lon, PROPOSED.id).slice(0, 20).map(c => placed.find(x => x.id === c.id))
    .find(x => nearestTo(x.lat, x.lon, x.id).slice(0, 4).some(c => c.id === PROPOSED.id));
  const near = host && await get(`/api/v1/stations/${host.id}/dossier`);
  const hood = (near && near.json && near.json.nearby_stations && near.json.nearby_stations.stations) || [];
  const mark = hood.find(x => x.id === PROPOSED.id);
  check('a dossier\'s nearby list marks a proposed neighbour, and only that one', !!host && mark && mark.proposed === true
    && hood.filter(x => x.id !== PROPOSED.id).every(x => x.proposed === false), JSON.stringify({ host: host && host.id, hood }));
}

{
  const r = await get(`/api/v1/stations/${LIST_WL.id}/dossier`);
  check('a station whose water_level address is a list is handled', r.status === 200
    && Array.isArray(r.json.networks_and_radio.repeaters_listening.addresses || []), `status ${r.status}`);
}

{
  stub.fault = rel => (rel === 'station_health' ? new Response('{"message":"boom"}', { status: 500 }) : null);
  const r = await get(`/api/v1/stations/${RICH.id}/dossier`);
  stub.fault = null;
  check('one failed read degrades its section to "unavailable", not the dossier',
    r.status === 200 && r.json.telemetry.health.status === 'unavailable' && /outage/.test(r.json.telemetry.health.detail),
    r.json && r.json.telemetry && r.json.telemetry.health.status);
}

// ── Flood levels, service level, readings ────────────────────────────────────
// ── ACMA licences ────────────────────────────────────────────────────────────
section('ACMA licences');

// The register three ways: the two files the app reads, and the agent API's
// copy of them — which has to say exactly what they say.
const DEVICES = JSON.parse(fs.readFileSync(repo('data/acma-devices.json'), 'utf8'));
const SITES = JSON.parse(fs.readFileSync(repo('data/acma-sites.json'), 'utf8'));
const LICENSING = JSON.parse(fs.readFileSync(repo('data/acma-licensing.json'), 'utf8'));
{
  const m = LICENSING.meta || {};
  check('acma-licensing.json is from the same extract as acma-devices.json', m.source_date === DEVICES.meta.source_date
    && m.generated === DEVICES.meta.generated && m.attribution === DEVICES.meta.attribution, `${m.source_date} ${m.generated}`);
  const siteKey = x => JSON.stringify([String(x.id), x.name ?? null, x.lat, x.lon, x.state ?? null, x.precision ?? null]);
  const wantSites = new Set(SITES.sites.map(siteKey));
  const gotSites = new Set(LICENSING.sites.map(([id, name, lat, lon, state, precision]) => siteKey({ id, name, lat, lon, state, precision })));
  check('…with every site acma-sites.json has, as it has it, and no other', wantSites.size === gotSites.size && [...wantSites].every(k => gotSites.has(k)),
    `${wantSites.size} vs ${gotSites.size}`);
  const txKey = (site, lic, d) => JSON.stringify([String(site), lic, d.f_mhz ?? null, d.bw_khz ?? null, d.emission ?? null, d.tx_w ?? null, d.eirp_w ?? null, d.authorised ?? null]);
  const wantTx = new Map(), gotTx = new Map();
  for (const d of DEVICES.devices) { const k = txKey(d.site_id, d.lic, d); wantTx.set(k, (wantTx.get(k) || 0) + 1); }
  for (const [si, li, f_mhz, bw_khz, emission, tx_w, eirp_w, authorised, count] of LICENSING.transmitters) {
    const k = txKey(LICENSING.sites[si][0], LICENSING.licences[li][0], { f_mhz, bw_khz, emission, tx_w, eirp_w, authorised });
    gotTx.set(k, (gotTx.get(k) || 0) + count);
  }
  check('…every transmitter acma-devices.json has, as many times, and no other', wantTx.size === gotTx.size && [...wantTx].every(([k, n]) => gotTx.get(k) === n),
    `${wantTx.size} vs ${gotTx.size} distinct`);
  const licOk = LICENSING.licences.every(([no, status, kind, issued, expiry, ci]) => {
    const l = DEVICES.licences[no], k = LICENSING.kinds[kind] || [];
    return l && l.status === status && l.type === k[0] && l.category === k[1] && l.service === k[2] && l.subservice === k[3]
      && (l.issued ?? null) === (issued ?? null) && (l.expiry ?? null) === (expiry ?? null) && LICENSING.clients[ci] && l.client_no === LICENSING.clients[ci][0];
  });
  check('…every licence as the register gives it — status, kind, dates, licensee', licOk
    && LICENSING.licences.length === new Set(DEVICES.devices.map(d => d.lic)).size);
  const persons = LICENSING.clients.filter(c => c[3] === 'Person');
  const clientsOk = LICENSING.clients.every(([no, name, trading, type]) => {
    const c = DEVICES.clients[no];
    return c && c.type === type && (type === 'Person' ? name === null && trading === null : name === c.name && (trading ?? null) === (c.trading ?? null));
  });
  check('…every licensee by name, except a private individual, who has none there', clientsOk && persons.length > 0, `${persons.length} individuals`);
}

// Fixtures, found in the data rather than named, and the answers they should
// get worked out here from acma-devices.json and acma-sites.json, not by the
// code under test.
const kHzApart = (a, b) => Math.abs(a - b) * 1000;
const baseOf = n => String(n || '').split('/')[0].trim();
const devicesAt = new Map();
for (const d of DEVICES.devices) { if (!devicesAt.has(String(d.site_id))) devicesAt.set(String(d.site_id), []); devicesAt.get(String(d.site_id)).push(d); }
const registerBases = new Set(Object.keys(DEVICES.licences).map(baseOf));
const recordedNumbers = st => [...(st.repeater ? [st.repeater.acma_licence] : []), ...(st.frequencies || []).map(f => f && f.acma_licence)]
  .flatMap(x => String(x || '').match(/\d{3,10}(?:\/\d{1,3})?/g) || []).filter((x, i, a) => a.indexOf(x) === i);
const recordedFreqs = st => [...(st.repeater ? [st.repeater.rx_mhz, st.repeater.tx_mhz] : []),
  ...(st.frequencies || []).flatMap(f => [f.rx_mhz, f.tx_mhz])].filter(f => f != null).map(Number);
function registerAround(lat, lon, radiusM) {
  const pairs = new Map();
  for (const site of SITES.sites) {
    const m = metresBetween(lat, lon, site.lat, site.lon);
    if (m > radiusM) continue;
    for (const d of devicesAt.get(String(site.id)) || []) {
      const k = `${d.lic}@${site.id}`;
      if (!pairs.has(k)) pairs.set(k, { lic: d.lic, site: String(site.id), m, f: [] });
      pairs.get(k).f.push(d.f_mhz);
    }
  }
  return pairs;
}
const addrsOf = st => [...new Set([...Object.values(st.alert_ids || {}).flatMap(v => [].concat(v)), ...(st.sensors || []).map(x => x.alert_id)]
  .filter(x => x != null && Number.isInteger(Number(x))).map(Number))].slice(0, 12);
const byIdLive = new Map(live.map(x => [x.id, x]));
function relayersOf(st) {
  const addrs = addrsOf(st);
  return live.filter(r => r.repeater && r.id !== st.id && addrs.some(a => passes(r.id, a)))
    .map(r => ({ r, km: r.lat != null ? Math.round(metresBetween(st.lat, st.lon, r.lat, r.lon) / 10) / 100 : null }))
    .filter(x => x.km == null || x.km <= api.LIMITS.relayKmMax)
    .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || (a.r.id < b.r.id ? -1 : 1)).slice(0, api.LIMITS.relayListMax).map(x => x.r);
}
// A repeater whose own licence is at a site within 500 m, on its own frequency
// — of those, the one with the most licences around it, so the order and the
// default listing have something to sort and leave out.
const ACMA_REP = live.filter(st => st.repeater && st.lat != null && recordedNumbers(st).length && (() => {
  const bases = new Set(recordedNumbers(st).map(baseOf)), fs_ = recordedFreqs(st);
  return [...registerAround(st.lat, st.lon, 500).values()].some(x => bases.has(baseOf(x.lic)) && x.f.some(f => fs_.some(g => kHzApart(f, g) <= 6.25)));
})()).map(st => ({ st, n: registerAround(st.lat, st.lon, 500).size })).sort((a, b) => b.n - a.n || (a.st.id < b.st.id ? -1 : 1))
  .map(x => x.st)[0];
// One whose licence is recorded without the register's "/n".
const BY_BASE = live.find(st => st.repeater && /^\d+$/.test(String(st.repeater.acma_licence || '').trim())
  && registerBases.has(String(st.repeater.acma_licence).trim()) && !DEVICES.licences[String(st.repeater.acma_licence).trim()]);
// A field station relayed by a repeater with a licence recorded.
const ACMA_FIELD = live.find(st => !st.repeater && st.lat != null && !(st.roles || []).includes('repeater') && !(st.frequencies || []).length
  && relayersOf(st).some(r => recordedNumbers(r).length));
// A licence held by a private individual, and where it is.
const PERSON_DEV = DEVICES.devices.find(d => (DEVICES.clients[(DEVICES.licences[d.lic] || {}).client_no] || {}).type === 'Person');
const PERSON_SITE = PERSON_DEV && SITES.sites.find(x => String(x.id) === String(PERSON_DEV.site_id));
const PERSON_NAME = PERSON_DEV && DEVICES.clients[DEVICES.licences[PERSON_DEV.lic].client_no].name;
check('the ACMA fixtures exist in the data', ACMA_REP && BY_BASE && ACMA_FIELD && PERSON_SITE && PERSON_NAME && PERSON_NAME.length > 3
  && registerAround(ACMA_REP.lat, ACMA_REP.lon, 500).size >= 10,
  `repeater ${ACMA_REP && ACMA_REP.id}, by base ${BY_BASE && BY_BASE.id}, field ${ACMA_FIELD && ACMA_FIELD.id}`);
const noGenerated = o => JSON.parse(JSON.stringify(o, (k, v) => (k === 'generated_at' ? undefined : v)));
const rankOf = x => (x.recorded_by_floodnet ? 0 : x.matches_station_frequency ? 1 : x.licensee.is_bureau ? 2 : x.vhf_high_band ? 3 : 4);
const ROW_FIELDS = ['licence', 'status', 'service', 'subservice', 'expiry', 'expiry_passed', 'licensee', 'site', 'frequencies_mhz', 'emissions',
  'tx_power_w', 'eirp_w', 'authorised', 'transmitters', 'vhf_high_band', 'recorded_by_floodnet', 'matches_station_frequency', 'matched_frequencies_mhz'];

if (ACMA_REP && BY_BASE && ACMA_FIELD && PERSON_SITE) {
  api.resetApiState();
  assetReads.length = 0;
  stub.requests = [];
  const r = await get(`/api/v1/stations/${ACMA_REP.id}/acma`);
  const a = r.json || {};
  check('GET /api/v1/stations/{id}/acma answers 200', r.status === 200, `${r.status} ${a.detail || ''}`);
  check('…from a few database reads', stub.requests.length > 0 && stub.requests.length <= 6, `${stub.requests.length} reads`);
  check('…and the register by one GET of /data/acma-licensing.json through the assets binding, and nothing else',
    assetReads.length === 1 && assetReads[0].path === '/data/acma-licensing.json' && assetReads[0].method === 'GET', JSON.stringify(assetReads));
  const nums = recordedNumbers(ACMA_REP);
  check('recorded: every licence number the station record carries, in its order', a.recorded.status === 'ok'
    && JSON.stringify(a.recorded.licences.map(x => x.licence)) === JSON.stringify(nums), JSON.stringify(a.recorded.licences && a.recorded.licences.map(x => x.licence)));
  check('…each looked up: the register\'s number for it, status, expiry, licensee and where its transmitters are, nearest first',
    a.recorded.licences.some(x => x.in_register) && a.recorded.licences.filter(x => x.in_register).every(x => x.register_licence && x.status && 'expiry' in x
      && x.licensee && 'is_bureau' in x.licensee && x.sites.length && x.sites.every((y, i, s2) => i === 0 || y.distance_m >= s2[i - 1].distance_m)));

  const all = (await get(`/api/v1/stations/${ACMA_REP.id}/acma?all=true`)).json;
  const want = registerAround(ACMA_REP.lat, ACMA_REP.lon, 500);
  const gotKeys = all.register.licences.map(x => `${x.licence}@${x.site.id}`);
  check('all=true lists exactly the register\'s licences at the sites within 500 m, one row per licence and site',
    gotKeys.length === want.size && gotKeys.every(k => want.has(k)) && all.register.licences_total === want.size && all.register.listing === 'all',
    `${gotKeys.length} rows vs ${want.size}`);
  check('…each with every field a scope sheet reads, the distance within the radius and the site\'s stated precision',
    all.register.licences.every(x => ROW_FIELDS.every(f => f in x) && x.site.distance_m <= 500 && x.site.precision && x.frequencies_mhz.length
      && x.transmitters >= 1), ROW_FIELDS.filter(f => !(f in (all.register.licences[0] || {}))).join(', '));
  const fs_ = recordedFreqs(ACMA_REP);
  check('matches_station_frequency is true exactly where a transmitter is within 6.25 kHz of a frequency the station records',
    all.register.licences.every(x => x.matches_station_frequency === want.get(`${x.licence}@${x.site.id}`).f.some(f => fs_.some(g => kHzApart(f, g) <= 6.25))));
  const own = all.register.licences.filter(x => x.recorded_by_floodnet);
  check('the station\'s own licences are flagged recorded_by_floodnet, by base number', own.length > 0
    && all.register.licences.every(x => x.recorded_by_floodnet === new Set(nums.map(baseOf)).has(baseOf(x.licence))));
  check('rows come its own first, then on its frequencies, the Bureau\'s, the VHF high band, the rest — nearest first within each',
    all.register.licences.every((x, i, rows) => i === 0 || rankOf(rows[i - 1]) < rankOf(x)
      || (rankOf(rows[i - 1]) === rankOf(x) && rows[i - 1].site.distance_m <= x.site.distance_m)));
  const relevant = all.register.licences.filter(x => x.recorded_by_floodnet || x.matches_station_frequency === true || x.licensee.is_bureau || x.vhf_high_band);
  check('by default only those rows are listed, in that order; the counts and sites still cover them all',
    JSON.stringify(a.register.licences) === JSON.stringify(relevant) && relevant.length < all.register.licences.length && a.register.listing === 'relevant'
      && a.register.licences_total === all.register.licences_total && a.register.site_count === all.register.site_count
      && JSON.stringify(a.register.counts) === JSON.stringify(all.register.counts), `${a.register.licences.length} of ${all.register.licences_total}`);
  check('sites: each site within the radius once, nearest first, with how many licences it has and how many are listed',
    a.register.sites.length === a.register.site_count && a.register.sites.every((x, i, s2) => (i === 0 || x.distance_m >= s2[i - 1].distance_m)
      && x.precision && x.licences === all.register.licences.filter(y => y.site.id === x.id).length
      && x.listed === a.register.licences.filter(y => y.site.id === x.id).length));
  const now = Date.now();
  check('expiry_passed is true exactly where the expiry date has gone by', all.register.licences.every(x =>
    x.expiry_passed === (x.expiry ? Date.parse(`${x.expiry}T23:59:59Z`) < now : false)));
  const src = a.sources[0];
  check('sources name the ACMA register, its extract\'s date, the attribution and when Flood-Net refreshed it',
    /Register of Radiocommunications Licences/.test(src.name) && src.source_date === DEVICES.meta.source_date && src.licence === 'CC BY 4.0'
      && /CC BY 4\.0/.test(src.attribution) && src.refreshed_at === DEVICES.meta.generated && src.file === '/data/acma-licensing.json', JSON.stringify(src));
  check('register_extract says how old the extract is, and says it is stale past two weeks', a.register_extract.source_date === DEVICES.meta.source_date
    && Number.isInteger(a.register_extract.age_days) && a.register_extract.stale === (a.register_extract.age_days > 14) && (!a.register_extract.stale || /ACMA/.test(a.register_extract.note)));
  check('the summary is plain sentences naming the station and its licence', Array.isArray(a.summary) && a.summary[0].includes(ACMA_REP.name)
    && a.summary.some(l => l.includes(nums[0])) && a.summary.some(l => /Within 500 m/.test(l)), a.summary && a.summary.join(' | '));
  check('the notes state the subset and the matching rule', a.notes.some(n => /subset/.test(n) && /60 km/.test(n)) && a.notes.some(n => /6\.25 kHz/.test(n)));
  await get(`/api/v1/stations/${ACMA_REP.id}/acma?radius_m=1000`);
  await get(`/api/v1/acma?near=${ACMA_REP.lat},${ACMA_REP.lon}`);
  check('the register is read once per isolate, then answered from its index', assetReads.length === 1, `${assetReads.length} reads`);

  const b = (await get(`/api/v1/stations/${BY_BASE.id}/acma`)).json;
  const e = b.recorded.licences.find(x => x.recorded_on === 'repeater');
  check('a licence recorded without its "/n" is found by its base number, and the register\'s number given', e && e.in_register === true
    && e.matched_by === 'base number' && baseOf(e.register_licence) === e.licence && /\//.test(e.register_licence), JSON.stringify(e && { l: e.licence, r: e.register_licence }));

  const f = (await get(`/api/v1/stations/${ACMA_FIELD.id}/acma`)).json;
  const relayers = relayersOf(ACMA_FIELD);
  check('relayed_by: the nearest repeaters within 150 km whose pass ranges cover a field station\'s addresses',
    f.relayed_by.status === 'ok' && JSON.stringify(f.relayed_by.repeaters.map(x => x.id)) === JSON.stringify(relayers.map(x => x.id)),
    `${JSON.stringify(f.relayed_by.repeaters && f.relayed_by.repeaters.map(x => x.id))} vs ${JSON.stringify(relayers.map(x => x.id))}`);
  check('…each with the licences recorded for it, looked up in the register, and the frequency it receives on',
    f.relayed_by.repeaters.every(x => JSON.stringify(x.licences.map(y => y.licence)) === JSON.stringify(recordedNumbers(byIdLive.get(x.id)))
      && x.rx_mhz === (byIdLive.get(x.id).repeater.rx_mhz ?? null)) && f.relayed_by.repeaters.some(x => x.licences.some(y => y.in_register)));
  check('with no frequency recorded, every match is null — not false — and the count is null', f.frequencies.status === 'not recorded'
    && f.register.counts.matching_frequency === null && f.register.licences.every(x => x.matches_station_frequency === null));
  check('…and the summary says it is relayed', f.summary.some(l => /relayed by/.test(l)), f.summary.join(' | '));
  const rx = relayers.map(x => x.repeater.rx_mhz).find(x => x != null);
  const fq = await get(`/api/v1/stations/${ACMA_FIELD.id}/acma?freq_mhz=${rx}&radius_m=5000`);
  check('freq_mhz matches the register against a frequency it names', fq.status === 200 && fq.json.frequencies.asked[0] === rx
    && fq.json.query.freq_mhz[0] === rx && fq.json.query.radius_m === 5000 && fq.json.register.counts.matching_frequency !== null);

  const p = await get(`/api/v1/acma?near=${ACMA_REP.lat},${ACMA_REP.lon}&all=true&freq_mhz=${fs_.join(',')}`);
  check('GET /api/v1/acma?near= answers the register around a point — the same rows as around the station there',
    p.status === 200 && JSON.stringify(p.json.register.licences.map(x => `${x.licence}@${x.site.id}:${x.matches_station_frequency}`).sort())
      === JSON.stringify(all.register.licences.map(x => `${x.licence}@${x.site.id}:${x.matches_station_frequency}`).sort()), `${p.status}`);
  const empty = await get('/api/v1/acma?near=-20,160');
  check('…and with nothing near, says so and names the nearest registered site', empty.status === 200 && empty.json.register.status === 'not recorded'
    && empty.json.register.nearest_site && empty.json.register.nearest_site.distance_m > 5000 && /no transmitter/.test(empty.json.summary.join(' ')));
  for (const [q, what] of [['', 'no point'], ['?near=north', 'a point that is not lat,lon'], [`?near=${ACMA_REP.lat},${ACMA_REP.lon}&radius_m=5001`, 'a radius over 5 km'],
    [`?near=${ACMA_REP.lat},${ACMA_REP.lon}&freq_mhz=abc`, 'a frequency that is not a number'], [`?near=${ACMA_REP.lat},${ACMA_REP.lon}&freq_mhz=1,2,3,4,5,6,7,8,9`, 'nine frequencies'],
    [`?near=${ACMA_REP.lat},${ACMA_REP.lon}&all=maybe`, 'all that is not true or false'], [`?near=${ACMA_REP.lat},${ACMA_REP.lon}&radius_km=1`, 'an unknown parameter']]) {
    const x = await get(`/api/v1/acma${q}`);
    check(`GET /api/v1/acma refuses ${what} with a 400 saying what to change`, x.status === 400 && x.json.detail, `${x.status} ${x.json && x.json.detail}`);
  }

  // The same channel and not the next: a transmitter 6 kHz off a frequency
  // asked about matches it, one 12.5 kHz off — the next channel — does not.
  const ch = all.register.licences.find(x => x.vhf_high_band && x.frequencies_mhz.length === 1);
  const chSite = ch && SITES.sites.find(x => String(x.id) === ch.site.id);
  const at = f => get(`/api/v1/acma?near=${chSite.lat},${chSite.lon}&radius_m=5&all=true&freq_mhz=${f}`)
    .then(x => x.json.register.licences.find(y => y.licence === ch.licence && y.site.id === ch.site.id));
  const sameCh = chSite && await at((ch.frequencies_mhz[0] + 0.006).toFixed(4));
  const nextCh = chSite && await at((ch.frequencies_mhz[0] + 0.0125).toFixed(4));
  check('a frequency matches on the same channel (6 kHz off) and not on the next one (12.5 kHz off)', sameCh && nextCh
    && sameCh.matches_station_frequency === true && nextCh.matches_station_frequency === false, ch && `${ch.licence} ${ch.frequencies_mhz[0]}`);

  // The Bureau's licences are listed by default whatever their band.
  const bureauDev = DEVICES.devices.find(x => x.f_mhz != null && (x.f_mhz < 148 || x.f_mhz > 174)
    && /bureau of meteorology/i.test((DEVICES.clients[(DEVICES.licences[x.lic] || {}).client_no] || {}).name || ''));
  const bureauSite = bureauDev && SITES.sites.find(x => String(x.id) === String(bureauDev.site_id));
  const bureau = bureauSite && (await get(`/api/v1/acma?near=${bureauSite.lat},${bureauSite.lon}&radius_m=5`)).json;
  const brow = bureau && bureau.register.licences.find(x => x.licence === bureauDev.lic);
  check('the Bureau of Meteorology\'s licences are listed by default, whatever their band', brow && brow.licensee.is_bureau === true
    && brow.vhf_high_band === false, bureauDev && `${bureauDev.lic} ${bureauDev.f_mhz} MHz`);

  check('licensee() never names a private individual, even one the file named', (() => {
    const o = acmaLicensee({ client_no: '1', name: 'A Person', trading_name: 'A Person', type: 'Person' });
    return o.name === null && o.trading_name === null && o.type === 'Person' && !JSON.stringify(o).includes('A Person');
  })());

  const person = await get(`/api/v1/acma?near=${PERSON_SITE.lat},${PERSON_SITE.lon}&radius_m=25&all=true`);
  const prow = person.json.register.licences.find(x => x.licence === PERSON_DEV.lic);
  check('a licensee registered as a private individual is never named', prow && prow.licensee.type === 'Person' && prow.licensee.name === null
    && prow.licensee.trading_name === null && !person.text.includes(PERSON_NAME), prow && JSON.stringify(prow.licensee));

  const d = (await get(`/api/v1/stations/${ACMA_REP.id}/dossier`)).json;
  check('the dossier\'s acma section is what /acma answers by default', d.acma.status === 'ok'
    && JSON.stringify(noGenerated({ ...d.acma, status: undefined, link: undefined, source: undefined }))
      === JSON.stringify(noGenerated({ summary: a.summary, recorded: a.recorded, frequencies: a.frequencies, register: a.register, relayed_by: a.relayed_by, register_extract: a.register_extract }))
    && d.acma.link.endsWith(`/api/v1/stations/${ACMA_REP.id}/acma`));
  check('…its summary carries the recorded licences, and its sources the register', d.summary.some(l => /ACMA licence/.test(l))
    && d.sources.some(x => x.file === '/data/acma-licensing.json'), d.summary.join(' | '));

  const tool = await rpc('tools/call', { name: 'get_acma_licences', arguments: { id: ACMA_REP.id } });
  check('get_acma_licences answers what the REST route does', tool.json.result && tool.json.result.isError === false
    && JSON.stringify(noGenerated(tool.json.result.structuredContent)) === JSON.stringify(noGenerated(a)));
  const toolNear = await rpc('tools/call', { name: 'acma_licences_near', arguments: { lat: ACMA_REP.lat, lon: ACMA_REP.lon, radius_m: 300, freq_mhz: fs_[0], all: true } });
  check('acma_licences_near takes a point, a radius, a frequency and all', toolNear.json.result && toolNear.json.result.isError === false
    && toolNear.json.result.structuredContent.query.radius_m === 300 && toolNear.json.result.structuredContent.query.freq_mhz[0] === fs_[0]
    && toolNear.json.result.structuredContent.register.listing === 'all');

  api.resetApiState();
  const unbound = await get(`/api/v1/stations/${ACMA_REP.id}/acma`, { env: {} });
  check('without the assets binding the route says so: 503, and no Retry-After', unbound.status === 503 && unbound.json.error === 'not available'
    && /ASSETS/.test(unbound.json.detail) && !unbound.headers.get('retry-after'), `${unbound.status} ${unbound.json && unbound.json.detail}`);
  const unboundDossier = await get(`/api/v1/stations/${ACMA_REP.id}/dossier`, { env: {} });
  check('…and a dossier still answers, its acma section unavailable', unboundDossier.status === 200 && unboundDossier.json.acma.status === 'unavailable');
  api.resetApiState();
}

// ── A station's radio path to the base stations ──────────────────────────────
section('Radio path');

// The app's own signature for a line — map-fade.js sigFor, with endSys and
// freqFor, over path-profile.js's radio helpers and core.js's defaults — run
// here as the app runs it, so the Worker's copy is held to the real thing and
// not to a restatement of it. A function that moves or is renamed fails here,
// which is the moment worker/radio-path.js needs looking at again.
const appSource = f => fs.readFileSync(repo(f), 'utf8');
function sourceOf(src, name, file) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`${file} has no function ${name}`);
  let depth = 0, i = src.indexOf('{', at);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(at, i + 1);
}
function objectOf(src, name, file) {
  const at = src.search(new RegExp(`const ${name}\\s*=\\s*\\{`));
  if (at < 0) throw new Error(`${file} has no const ${name} = {…}`);
  let depth = 0, i = src.indexOf('{', at);
  const from = i;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(from, i + 1);
}
const scalarOf = (src, name, file) => {
  const m = new RegExp(`const ${name}\\s*=\\s*('[^']*'|-?[\\d.]+)`).exec(src);
  if (!m) throw new Error(`${file} has no const ${name}`);
  return m[1];
};
let APP = null;
try {
  const core = appSource('core.js'), pp = appSource('path-profile.js'), mf = appSource('map-fade.js');
  const script = [
    `const RM_NET_DEFAULTS = ${objectOf(core, 'RM_NET_DEFAULTS', 'core.js')};`,
    `const FN_MODEL_DEFAULTS = ${objectOf(core, 'FN_MODEL_DEFAULTS', 'core.js')};`,
    `const PATH_DEFAULT_MHZ = ${scalarOf(pp, 'PATH_DEFAULT_MHZ', 'path-profile.js')};`,
    `const PATH_DEFAULT_AGL = ${scalarOf(pp, 'PATH_DEFAULT_AGL', 'path-profile.js')};`,
    `const MODEL = ${scalarOf(mf, 'MODEL', 'map-fade.js')};`,
    `const SAMPLES = ${scalarOf(mf, 'SAMPLES', 'map-fade.js')};`,
    ...['rmSystemOf', 'stationIsMast', 'stationAntenna', 'pathPropOf'].map(n => sourceOf(pp, n, 'path-profile.js')),
    ...['endSys', 'freqFor', 'sigFor'].map(n => sourceOf(mf, n, 'map-fade.js')),
    'this.consts = { RM_NET_DEFAULTS, FN_MODEL_DEFAULTS, PATH_DEFAULT_MHZ, PATH_DEFAULT_AGL, MODEL, SAMPLES };',
  ].join('\n');
  APP = vm.createContext({ state: { data: { rm_systems: DOC.rm_systems }, link: {} } });
  vm.runInContext(script, APP);
} catch (err) {
  APP = { error: err.message };
}
check('the app\'s sigFor (map-fade.js) and its helpers run here as they run in the app', APP && typeof APP.sigFor === 'function',
  APP && APP.error);
const C = (APP && APP.consts) || {};
const coreSrc = appSource('core.js'), delaySrc = appSource('delay-plan.js');
check('the Worker models with the app\'s model, samples and defaults', rp.FADE_MODEL === C.MODEL && rp.FADE_SAMPLES === C.SAMPLES
  && rp.FADE_DEFAULT_MHZ === C.PATH_DEFAULT_MHZ && rp.FADE_DEFAULT_AGL_M === C.PATH_DEFAULT_AGL
  && JSON.stringify(rp.FADE_SETTINGS) === JSON.stringify(C.FN_MODEL_DEFAULTS),
  `${rp.FADE_MODEL}/${C.MODEL}, ${JSON.stringify(rp.FADE_SETTINGS)} / ${JSON.stringify(C.FN_MODEL_DEFAULTS)}`);
const D = C.RM_NET_DEFAULTS || {};
check('…and core.js\'s propagation defaults, as pathPropOf reads them', JSON.stringify(rp.FADE_PROPAGATION) === JSON.stringify({
  climate: D.Climate, N0: D.Refractivity, epsilon: D.Permittivity, sigma: D.Conductivity, pol: D.Polarization,
  mdvar: D['Stat. mode'], time: D['%Time'], location: D['%Location'], situation: D['%Situation'] }), JSON.stringify(rp.FADE_PROPAGATION));
check('the backbone is the Stations map\'s Max TX distance, and a route the delay plan\'s hops',
  rp.BACKBONE_KM === Number((/mapMaxLinkKm:\s*(\d+)/.exec(coreSrc) || [])[1])
  && rp.MAX_REPEATERS === Number((/maxHops:\s*(\d+)/.exec(delaySrc) || [])[1]),
  `${rp.BACKBONE_KM} km, ${rp.MAX_REPEATERS} repeaters`);

const SYS = new Map(DOC.rm_systems.map(r => [r.id, r]));
const nodeOfDoc = st => rp.stationNode(st, st.repeater);
const isBaseSt = s => (s.roles || []).includes('base');
const placed = s => s && s.lat != null && s.lon != null;
const kmApart = (a, b) => metresBetween(a.lat, a.lon, b.lat, b.lon) / 1000;
const BASES = live.filter(s => isBaseSt(s) && placed(s));
const basesNear = r => BASES.filter(b => b.id !== r.id && kmApart(r, b) <= rp.BACKBONE_KM).sort((a, b) => kmApart(r, a) - kmApart(r, b));
// A field station whose nearest carrying repeater has base stations within
// the backbone's reach — Fifteen Mile AL where the data still has it.
const RP_FIELD = [byIdLive.get('fifteen_mile_al'), ...live].find(st => st && placed(st) && !(st.roles || []).includes('repeater')
  && !isBaseSt(st) && addrsOf(st).length && relayersOf(st).some(r => !isBaseSt(r) && basesNear(r).length >= 2));
const RP_FIRST = RP_FIELD && relayersOf(RP_FIELD).find(r => !isBaseSt(r) && basesNear(r).length >= 2);
const RP_BASE_NEAR = RP_FIRST && basesNear(RP_FIRST)[0];
// A repeater with a base station in reach — Toowoomba AL, else the first.
const RP_REPEATER = [byIdLive.get('toowoomba_al'), ...live].find(st => st && st.repeater && (st.roles || []).includes('repeater')
  && !isBaseSt(st) && placed(st) && basesNear(st).length);
const RP_BASE = [byIdLive.get('test_bench'), ...BASES].find(Boolean);
check('the radio path fixtures exist in stations.json', RP_FIELD && RP_FIRST && RP_BASE_NEAR && RP_REPEATER && RP_BASE,
  `field ${RP_FIELD && RP_FIELD.id} via ${RP_FIRST && RP_FIRST.id} to ${RP_BASE_NEAR && RP_BASE_NEAR.id}; repeater ${RP_REPEATER && RP_REPEATER.id}`);

{
  // The signature, the app's and the Worker's, for every kind of line: a
  // field station to its repeater, a repeater to a base, both ways round.
  const pairs = [[RP_FIELD, RP_FIRST], [RP_FIRST, RP_BASE_NEAR], [RP_BASE_NEAR, RP_FIRST], [RP_REPEATER, basesNear(RP_REPEATER)[0]]];
  const differ = pairs.filter(([a, b]) => APP.sigFor && APP.sigFor(a, b) !== rp.fadeSignature(nodeOfDoc(a), nodeOfDoc(b), SYS));
  check('the Worker builds the signature the app saves, for every kind of line, either way round', APP.sigFor && differ.length === 0,
    differ.map(([a, b]) => `${a.id}>${b.id}: app ${APP.sigFor(a, b)} | worker ${rp.fadeSignature(nodeOfDoc(a), nodeOfDoc(b), SYS)}`).join(' ; '));

  // Three saved rows: the first hop fresh from the app's own sigFor, worked
  // out with a different figure each way; the hop on to a base saved with the
  // land-cover model (itm-p2p/2) and its antennas at their system's height.
  // Nothing else on these routes is saved.
  const [fa, fb] = [RP_FIELD.id, RP_FIRST.id].sort();
  T.link_fade_margin.push({ station_a_id: fa, station_b_id: fb, kind: 'field', margin_db: fa === RP_FIELD.id ? 21.5 : 18,
    margin_ab_db: 21.5, margin_ba_db: 18, distance_km: Math.round(kmApart(RP_FIELD, RP_FIRST) * 10) / 10,
    freq_mhz: APP.freqFor ? APP.freqFor(RP_FIELD, RP_FIRST) : null, verdict: 'clear',
    signature: APP.sigFor ? APP.sigFor(RP_FIELD, RP_FIRST) : 'x', model: rp.FADE_MODEL, good_db: 15, ok_db: 6, band: 'good',
    computed_at: '2026-10-30T01:00:00+00:00', computed_by: null });
  const fresh = APP.sigFor ? APP.sigFor(RP_FIRST, RP_BASE_NEAR).split('|') : [];
  const sysAgl = s => { const x = SYS.get(s.rm_system_id); return x && x.antenna_height_m != null ? x.antenna_height_m : 4; };
  const [ba, bb] = [RP_FIRST, RP_BASE_NEAR].sort((x, y) => (x.id < y.id ? -1 : 1));
  const older = fresh.length ? ['itm-p2p/2', ...[1, 2].map(i => { const e = fresh[i].split(','); e[3] = String(sysAgl(i === 1 ? ba : bb)); return e.join(','); }),
    fresh[3], fresh[4], 'cover', ...fresh.slice(6)].join('|') : 'x';
  T.link_fade_margin.push({ station_a_id: ba.id, station_b_id: bb.id, kind: 'backbone', margin_db: 7, margin_ab_db: 7, margin_ba_db: 7,
    distance_km: Math.round(kmApart(RP_FIRST, RP_BASE_NEAR) * 10) / 10, freq_mhz: fresh[3] ? Number(fresh[3]) : null,
    verdict: 'obstructed', signature: older, model: 'itm-p2p/2', good_db: 15, ok_db: 6, band: 'ok',
    computed_at: '2026-09-03T06:29:42+00:00', computed_by: null });

  api.resetApiState();
  stub.requests = [];
  const r = await get(`/api/v1/stations/${RP_FIELD.id}/radio-path`);
  const reads = stub.requests.length;
  const p = r.json || {};
  check('GET /stations/{id}/radio-path answers 200 for a field station', r.status === 200 && p.id === RP_FIELD.id
    && p.starts_as === 'field station', `${r.status} ${p.detail || ''}`);
  check(`…from a few database reads (${reads})`, reads > 0 && reads <= 8, stub.requests.map(q => new URL(q.url).pathname.split('/').pop()).join(' '));
  check('…every read a GET of a public relation, the topology in one read with its repeaters and pass ranges embedded',
    stub.requests.every(q => q.method === 'GET') && stub.requests.filter(q => /\/station\?/.test(q.url)
      && decodeURIComponent(q.url).includes('repeater(rx_mhz,tx_mhz,pass_range(kind,lo,hi))')).length === 1);
  const want = relayersOf(RP_FIELD).map(x => x.id);
  const items = (p.repeaters && p.repeaters.items) || [];
  check('its first repeaters are relayed_by\'s: the nearest that pass its addresses, within the limit',
    p.repeaters.status === 'ok' && JSON.stringify(items.map(i => i.id)) === JSON.stringify(want),
    `${items.map(i => i.id)} vs ${want}`);
  check('…each with the addresses it passes, and the hop to it', items.every(i => i.passes_addresses.length
    && i.passes_addresses.every(a => addrsOf(RP_FIELD).includes(a) && passes(i.id, a))
    && i.first_hop && i.first_hop.from === RP_FIELD.id && i.first_hop.to === i.id));

  // Every route listed, held to the rules independently of the code.
  const routes = items.flatMap(i => (i.to_base.routes || []).map(rt => ({ via: i.id, rt })));
  const byId = new Map([...live, RP_FIELD].map(s => [s.id, s]));
  const broken = routes.filter(({ via, rt }) => {
    const ids = rt.stations;
    const reps = ids.slice(1, -1);
    if (ids[0] !== RP_FIELD.id || ids[1] !== via || new Set(ids).size !== ids.length) return true;
    if (!isBaseSt(byId.get(ids[ids.length - 1])) || reps.some(x => isBaseSt(byId.get(x)))) return true;
    if (reps.length > rp.MAX_REPEATERS || rt.hop_count !== ids.length - 1 || rt.hops.length !== ids.length - 1) return true;
    let carried = addrsOf(RP_FIELD).filter(a => passes(via, a));
    for (let k = 2; k < ids.length; k++) {
      if (kmApart(byId.get(ids[k - 1]), byId.get(ids[k])) > rp.BACKBONE_KM + 1e-9) return true;
      if (k < ids.length - 1) {
        carried = carried.filter(a => passes(ids[k], a));
        if (!carried.length) return true;
      }
    }
    return rt.hops.some((h, k) => h.from !== ids[k] || h.to !== ids[k + 1]);
  });
  check('every route listed starts at the station and its repeater, ends at a base, repeats no station, keeps within the backbone\'s '
    + `${rp.BACKBONE_KM} km a hop and ${rp.MAX_REPEATERS} repeaters, and every repeater on it passes the station's address`,
    routes.length > 0 && broken.length === 0, broken.map(x => x.rt.route).join(' | '));
  check('…each repeater lists at most three, best first', items.every(i => !i.to_base.routes || (i.to_base.routes.length <= 3
    && i.to_base.routes_found >= i.to_base.routes.length)));

  const hops = new Map((p.hops || []).map(h => [`${h.from.id}>${h.to.id}`, h]));
  check('every hop a route names is in hops, once', routes.every(({ rt }) => rt.hops.every(h => hops.has(`${h.from}>${h.to}`)))
    && hops.size === (p.hops || []).length);
  const first = hops.get(`${RP_FIELD.id}>${RP_FIRST.id}`);
  const there = RP_FIELD.id < RP_FIRST.id ? 21.5 : 18, back = RP_FIELD.id < RP_FIRST.id ? 18 : 21.5;
  check('a saved hop gives its figure the way the traffic runs, and the other way', first && first.status === 'ok'
    && first.margin_db === there && first.margin_back_db === back && first.band === (there >= 15 ? 'good' : 'ok')
    && first.thresholds_db.good === 15 && first.kind === 'field', JSON.stringify(first));
  check('…and one saved from the app\'s own signature is not stale', first && first.stale === false && first.ends_changed === false
    && first.stale_reasons.length === 0 && first.model === rp.FADE_MODEL, JSON.stringify(first && first.stale_reasons));
  const onward = hops.get(`${RP_FIRST.id}>${RP_BASE_NEAR.id}`);
  check('one worked out with the land-cover model is stale for that alone, and says so in words', onward && onward.status === 'ok'
    && onward.stale === true && onward.ends_changed === false && onward.stale_reasons.length === 1
    && onward.stale_reasons[0].reason === 'model' && /land-cover model \(itm-p2p\/2\)/.test(onward.stale_reasons[0].detail)
    && onward.band === 'ok' && onward.kind === 'backbone' && onward.to.role === 'base', JSON.stringify(onward && onward.stale_reasons));
  const bare = [...hops.values()].filter(h => h.status !== 'ok');
  check('a hop nobody saved says it is not modelled yet, and how one is', bare.length > 0 && bare.every(h => h.status === 'not modelled'
    && /Not modelled yet/.test(h.detail) && h.margin_db === undefined));
  const best = p.best_path;
  check('the best path is the one route with every hop modelled, and its weakest hop the weaker of the two',
    best.status === 'ok' && best.complete === true && JSON.stringify(best.stations) === JSON.stringify([RP_FIELD.id, RP_FIRST.id, RP_BASE_NEAR.id])
    && best.weakest_hop.from === RP_FIRST.id && best.weakest_hop.margin_db === 7 && best.stale_hops === 1, JSON.stringify(best));
  check('the summary says the best path, its weakest hop, what is stale and what is not modelled, in sentences',
    p.summary.some(l => l.startsWith('Best path to a base station, every hop modelled:') && l.includes(`${RP_FIRST.name} → ${RP_BASE_NEAR.name}, +7.0 dB, ok`))
    && p.summary.some(l => /^1 of the 2 saved figures on these routes is stale/.test(l)) && p.summary.some(l => /not modelled yet/.test(l)),
    p.summary.join(' | '));
  check('…with the rules, the model, notes, sources and links', p.rules.backbone_km === rp.BACKBONE_KM && p.model.current === rp.FADE_MODEL
    && p.model.saved_models['itm-p2p/2'] === 1 && /land-cover model/.test(p.model.note) && p.notes.length >= 3
    && p.sources.some(x => x.relation === 'meganet.link_fade_margin') && p.links.radio_path.endsWith(`/stations/${RP_FIELD.id}/radio-path`)
    && p.links.app === `https://floodwarning.net/?station=${RP_FIELD.id}`);
  check('the answer stays well inside an MCP client\'s output budget', r.text.length < 40000, `${r.text.length} bytes`);

  const tool = await rpc('tools/call', { name: 'get_radio_path', arguments: { id: RP_FIELD.id } });
  check('get_radio_path answers what the REST route does', tool.json.result && tool.json.result.isError === false
    && JSON.stringify(noGenerated(tool.json.result.structuredContent)) === JSON.stringify(noGenerated(p)));
  const extra = await get(`/api/v1/stations/${RP_FIELD.id}/radio-path?hops=9`);
  check('the route takes no parameters, and says so', extra.status === 400 && /takes none/.test(extra.json.detail));
}

{
  // A repeater starts at itself.
  const r = await get(`/api/v1/stations/${RP_REPEATER.id}/radio-path`);
  const p = r.json || {};
  const it = p.repeaters && p.repeaters.items && p.repeaters.items[0];
  check('a repeater\'s routes start at itself: no first hop', r.status === 200 && p.starts_as === 'repeater' && p.repeaters.items.length === 1
    && it.id === RP_REPEATER.id && it.first_hop === null && it.to_base.status === 'ok'
    && it.to_base.routes.every(rt => rt.stations[0] === RP_REPEATER.id && isBaseSt(byIdLive.get(rt.stations[rt.stations.length - 1]))),
    JSON.stringify(it && it.to_base.routes.map(x => x.route)));
  check('…and its summary says so, with the base stations it reaches', /is a repeater, so its routes to a base station start at itself/.test(p.summary[0])
    && it.to_base.bases_reachable.length >= 1, p.summary[0]);
  check('…the nearest base in reach among them', it.to_base.bases_reachable.some(b => b.id === basesNear(RP_REPEATER)[0].id));

  const b = await get(`/api/v1/stations/${RP_BASE.id}/radio-path`);
  check('a base station has no path on from it, and says so', b.status === 200 && b.json.starts_as === 'base station'
    && b.json.best_path.status === 'not recorded' && b.json.repeaters.status === 'not recorded' && /is a base station/.test(b.json.summary[0]));
  const none = await get(`/api/v1/stations/${PROPOSED.id}/radio-path`);
  check('a station with no ALERT address: not recorded, and why', none.status === 200 && none.json.repeaters.status === 'not recorded'
    && /no ALERT addresses/.test(none.json.repeaters.detail) && /is proposed, not yet built/.test(none.json.summary[0]));
  const missing = await get('/api/v1/stations/no_such_station_here/radio-path');
  check('an unknown station is 404', missing.status === 404);

  // The attenuator tests: newest first, each phase's largest load, a nought
  // or a visit with none left out, and read as the step it is.
  const m = (await get(`/api/v1/stations/${RICH.id}/radio-path`)).json.measured;
  check('measured margins are the site visits\' attenuator tests, newest first, read as steps', m.status === 'ok'
    && JSON.stringify(m.tests) === JSON.stringify([{ date: '2026-03-15', date_precision: 'day', this_visit_db: 22, this_visit_range_db: [22, 23] },
      { date: '2025-06-10', date_precision: 'day', original_db: 16 }]), JSON.stringify(m.tests));
}

{
  // The dossier carries the same, shorter.
  const d = (await get(`/api/v1/stations/${RP_FIELD.id}/dossier`)).json;
  const route = (await get(`/api/v1/stations/${RP_FIELD.id}/radio-path`)).json;
  const s = d.radio_path;
  check('the dossier has a radio_path section: the route\'s summary and best path', s && s.status === 'ok'
    && JSON.stringify(s.summary) === JSON.stringify(route.summary) && JSON.stringify(s.best_path) === JSON.stringify(route.best_path)
    && s.link.endsWith(`/stations/${RP_FIELD.id}/radio-path`), JSON.stringify({ d: s && s.summary, r: route.summary }));
  const onBest = new Set(s.best_path.hops.map(h => `${h.from}>${h.to}`));
  check('…one route per repeater, and full hops only for the best path and the first hops', s.repeaters.items.every(i => i.to_base.routes.length <= 1
    && !i.to_base.bases_reachable) && s.hops.every(h => onBest.has(`${h.from.id}>${h.to.id}`) || h.from.id === RP_FIELD.id)
    && s.hops.length < route.hops.length, `${s.hops.length} of ${route.hops.length}`);
  check('…its measured margins from the dossier\'s own inspections section', s.measured && /inspections section/.test(s.measured.source));
}

{
  // The pure parts, on their own.
  check('open windows: pass ranges less exclusions, an inverted range dropped', JSON.stringify(rp.openWindows([
    { kind: 'pass', lo: 100, hi: 199 }, { kind: 'exclusion', lo: 150, hi: 160 }, { kind: 'pass', lo: 50, hi: 40 }]))
    === JSON.stringify([[100, 149], [161, 199]]));
  const n = (id, extra = {}) => ({ id, name: id, lat: -27.5, lon: 152.5, elevation_ahd: 100, roles: ['field'], rm_system_id: 1,
    rx_mhz: null, isRepeater: false, isBase: false, windows: [], ...extra });
  const A = n('aa'), B = n('bb', { roles: ['repeater'], rx_mhz: 151.525, lat: -27.4, isRepeater: true });
  const sig = rp.fadeSignature(A, B, SYS);
  const row = { station_a_id: 'aa', station_b_id: 'bb', signature: sig };
  check('a figure whose signature is today\'s holds', rp.staleReasons(row, A, B, SYS).length === 0, JSON.stringify(rp.staleReasons(row, A, B, SYS)));
  const why = (a, b, s = sig) => rp.staleReasons({ ...row, signature: s }, a, b, SYS).map(x => x.reason).join(',');
  check('…an end moved, its ground height, its radio, or the frequency changed: each named',
    why({ ...A, lat: -27.501 }, B) === 'moved' && why({ ...A, elevation_ahd: 101 }, B) === 'height'
    && why({ ...A, rm_system_id: 2 }, B) === 'antenna,radio' && why(A, { ...B, rx_mhz: 152.4 }) === 'frequency',
    [why({ ...A, lat: -27.501 }, B), why({ ...A, elevation_ahd: 101 }, B), why({ ...A, rm_system_id: 2 }, B), why(A, { ...B, rx_mhz: 152.4 })].join(' / '));
  check('…the field allowance, or a signature it cannot read', why(A, B, sig.replace(`field-${rp.FADE_SETTINGS.allowance}`, 'field-16')) === 'settings'
    && why(A, B, 'sig') === 'unreadable');
  check('…how far an end moved, in words', /has moved 111 m since/.test(rp.staleReasons(row, { ...A, lat: -27.501 }, B, SYS)[0].detail));
  check('a repeater is modelled on its mast under the field model, on its system\'s antenna before it',
    rp.antennaAgl(B, SYS.get(1), 'itm-p2p/3') === rp.FADE_SETTINGS.mastAgl && rp.antennaAgl(B, SYS.get(1), 'itm-p2p/2') === 4
    && rp.antennaAgl(A, SYS.get(1), 'itm-p2p/3') === 4);
  check('an attenuator reading is the step it is', JSON.stringify([24, 19, 30, 33].map(rp.attenuatorRange)) === '[[24,27],[19,20],[30,null],[33,null]]');
  check('dates in words', rp.dateSpanWords('2026-09-03T06:29:42Z', '2026-09-04T01:00:00Z') === 'between 3 and 4 September 2026'
    && rp.dateSpanWords('2026-09-03', '2026-09-03') === 'on 3 September 2026');

  // The walk on a made-up network: a station's repeater S, a base 50 km from
  // it, repeaters beside it — one whose windows overlap S's but not the
  // station's address — and one out of reach; a route takes only what the one
  // before it passed on, and goes one repeater past the fewest.
  const at = (id, lon, extra) => ({ id, name: id, lat: -27, lon, elevation_ahd: null, roles: ['repeater'], rm_system_id: 1,
    rx_mhz: null, isRepeater: true, isBase: false, windows: [[1000, 1999]], ...extra });
  const net = rp.buildTopology([]);
  for (const x of [at('s', 150), at('r1', 150.5), at('r2', 151), at('r3', 151.5, { windows: [[5000, 5999]] }),
    at('r4', 150.25, { windows: [[1000, 1400]] }),
    at('base1', 150.5, { roles: ['base'], isRepeater: false, isBase: true, windows: [] })]) net.nodes.set(x.id, x);
  net.repeaters = [...net.nodes.values()].filter(x => x.isRepeater && !x.isBase);
  net.bases = [...net.nodes.values()].filter(x => x.isBase);
  const w = rp.walkRoutes(net, [{ node: net.nodes.get('s'), carried: [[1500, 1500]] }], { beyond: 1 });
  const paths = w.routes.map(x => x.path.join('>')).sort();
  check('the walk: straight to the base, and through one repeater more, never through one that does not pass the address',
    JSON.stringify(paths) === JSON.stringify(['s>base1', 's>r1>base1', 's>r2>base1']), JSON.stringify(paths));
  const own = rp.walkRoutes(net, [{ node: net.nodes.get('s'), carried: null }], { beyond: 1 }).routes.map(x => x.path.join('>')).sort();
  check('…while a repeater\'s own walk takes any repeater whose windows overlap what it relays',
    JSON.stringify(own) === JSON.stringify(['s>base1', 's>r1>base1', 's>r2>base1', 's>r4>base1']), JSON.stringify(own));
  check('…and stops at its cap, saying so', rp.walkRoutes(net, [{ node: net.nodes.get('s'), carried: null }], { cap: 1 }).truncated === true);
  // On the channel (the owner, 9 Nov 2026): a hop on only where the next
  // station listens on one the station before it sends on; none on record
  // rules nothing out. s sends on 151.500; r2 listens on 152.400 and so is
  // not taken; r1 listens on 151.500; the base has no channel on record.
  const chNet = rp.buildTopology([]);
  for (const [id, x] of net.nodes) chNet.nodes.set(id, { ...x });
  Object.assign(chNet.nodes.get('s'), { tx: [151.5], rx: [151.5] });
  Object.assign(chNet.nodes.get('r1'), { tx: [151.5], rx: [151.5] });
  Object.assign(chNet.nodes.get('r2'), { tx: [152.4], rx: [152.4] });
  chNet.repeaters = [...chNet.nodes.values()].filter(x => x.isRepeater && !x.isBase);
  chNet.bases = [...chNet.nodes.values()].filter(x => x.isBase);
  const chPaths = rp.walkRoutes(chNet, [{ node: chNet.nodes.get('s'), carried: [[1500, 1500]] }], { beyond: 1 }).routes.map(x => x.path.join('>')).sort();
  check('the walk takes a hop on only where the next station listens on a channel the one before sends on',
    JSON.stringify(chPaths) === JSON.stringify(['s>base1', 's>r1>base1']), JSON.stringify(chPaths));
  Object.assign(chNet.nodes.get('base1'), { rx: [152.4] });
  chNet.near = new Map();
  const offBase = rp.walkRoutes(chNet, [{ node: chNet.nodes.get('s'), carried: [[1500, 1500]] }], { beyond: 1 }).routes.length;
  check('…and to a base only on a channel the base is on record as listening on', offBase === 0, String(offBase));
  // The same rule as the app's: map-backbone.js channelTo, run here over every
  // repeater and base pair in the document, on the same channels.
  let chApp = null;
  try {
    const bb = appSource('map-backbone.js');
    chApp = vm.createContext({});
    vm.runInContext([`const BB_SAME_MHZ = ${scalarOf(bb, 'BB_SAME_MHZ', 'map-backbone.js')};`,
      sourceOf(bb, 'stationChannels', 'map-backbone.js'), sourceOf(bb, 'channelTo', 'map-backbone.js')].join('\n'), chApp);
  } catch (err) { chApp = { error: err.message }; }
  const hubs = (DOC.stations || []).filter(x => Array.isArray(x.roles) && (x.roles.includes('repeater') || x.roles.includes('base')));
  let pairsN = 0, differ = [];
  if (chApp && typeof chApp.channelTo === 'function') {
    for (const x of hubs) for (const y of hubs) {
      if (x === y) continue;
      pairsN++;
      const w = rp.channelTo(rp.stationNode(x, x.repeater), rp.stationNode(y, y.repeater)), app = chApp.channelTo(x, y);
      if (w !== app) differ.push(`${x.id}>${y.id}: ${w} vs ${app}`);
    }
  }
  check('the Worker\'s channel rule is the app\'s (map-backbone.js channelTo), on every repeater and base pair',
    chApp && typeof chApp.channelTo === 'function' && pairsN > 0 && !differ.length && rp.SAME_MHZ === Number(scalarOf(appSource('map-backbone.js'), 'BB_SAME_MHZ', 'map-backbone.js')),
    JSON.stringify({ error: chApp && chApp.error, pairsN, differ: differ.slice(0, 5) }));
  T.link_fade_margin.length = 1;   // leave RICH's row only, as the rest of the checks expect
}

// ── The API's own changes ────────────────────────────────────────────────────
section('API changelog');

{
  api.resetApiState();
  assetReads.length = 0;
  const file = JSON.parse(fs.readFileSync(repo('docs/api-changelog.json'), 'utf8'));
  const r = await get('/api/v1/changelog');
  const c = r.json || {};
  check('GET /api/v1/changelog answers the committed list, newest first', r.status === 200
    && JSON.stringify(c.entries.map(e => e.id)) === JSON.stringify(file.entries.map(e => e.id)) && c.count === file.entries.length
    && c.latest && c.latest.id === file.entries[0].id, `${r.status} ${c.detail || ''}`);
  check('…each entry with its date, title, plain summary, breaking and links', c.entries.every(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date)
    && e.title && e.summary && typeof e.breaking === 'boolean' && Array.isArray(e.links)));
  check('…and where to sign up for the emails', c.notify && /\/api#notify$/.test(c.notify.sign_up));
  check('…read by one GET of /docs/api-changelog.json through the assets binding', assetReads.length === 1
    && assetReads[0].path === '/docs/api-changelog.json' && assetReads[0].method === 'GET', JSON.stringify(assetReads));
  const idx = (await get('/api/v1/')).json;
  check('the index links the changelog and the sign-up', idx.changelog === 'https://floodwarning.net/api/v1/changelog'
    && /\/api#notify$/.test(idx.notify.sign_up));
  const extra = await get('/api/v1/changelog?since=2026-01-01');
  check('the changelog takes no parameters, and says so', extra.status === 400 && /takes none/.test(extra.json.detail));
  api.resetApiState();
  const unbound = await get('/api/v1/changelog', { env: {} });
  check('without the assets binding: 503, and no Retry-After', unbound.status === 503 && unbound.json.error === 'not available'
    && !unbound.headers.get('retry-after'));
  api.resetApiState();
}

section('Benchmarks');

{
  const r = await get(`/api/v1/stations/${RICH.id}/benchmarks`);
  const b = r.json;
  check('GET /stations/{id}/benchmarks answers the station\'s marks in the order printed', r.status === 200 && b.id === RICH.id
    && b.count === 3 && b.benchmarks.map(x => x.ord).join() === '0,1,2', `${r.status} ${b && b.count}`);
  check('…each with its number, level and datum, and on the gauge only where the datums agree',
    b.benchmarks[0].mark === 'PSM 99001' && b.benchmarks[0].datum === 'AHD' && b.benchmarks[0].datum_label === 'Australian Height Datum'
    && b.benchmarks[0].on_gauge_m === 1.23 && b.benchmarks[1].datum === 'ASSUM' && !('on_gauge_m' in b.benchmarks[1])
    && !('mark' in b.benchmarks[2]) && b.benchmarks[2].on_gauge_m === 6.4, JSON.stringify(b.benchmarks));
  check('…the gauge zero they were worked from, and the report it came from',
    b.gauge_zero && b.gauge_zero.m === zr && b.gauge_zero.datum === 'AHD' && b.report.printed === '2026-10-15'
    && /Benchmark Details/.test(b.report.title), JSON.stringify([b.gauge_zero, b.report]));
  check('…and nothing of what a mark is or where — the answer has no description or comment anywhere',
    !/description|comment/i.test(JSON.stringify(b.benchmarks)) && b.notes.some(n => /kept for Flood-Net's editors/.test(n)));
  check('…and the station\'s links name the route', (await get(`/api/v1/stations/${RICH.id}`)).json.links.benchmarks
    .endsWith(`/stations/${RICH.id}/benchmarks`));
  const n = await get(`/api/v1/stations/${SPARSE.id}/benchmarks`);
  check('a station the Bureau lists no benchmark for: none, said in words, and no gauge zero to quote', n.status === 200
    && n.json.count === 0 && n.json.benchmarks.length === 0 && n.json.gauge_zero === null
    && /list no benchmark/.test(n.json.notes[0]), JSON.stringify(n.json.notes));
  const bad = await get('/api/v1/stations/no_such_station_here/benchmarks');
  check('…and a station that is not there is a 404', bad.status === 404, bad.status);
  const t = await rpc('tools/call', { name: 'get_benchmarks', arguments: { id: RICH.id } });
  const out = t.json.result && t.json.result.structuredContent;
  check('get_benchmarks answers what the route does', t.status === 200 && t.json.result.isError === false && out
    && out.count === 3 && out.benchmarks[0].mark === 'PSM 99001', t.json.result && t.json.result.content[0].text.slice(0, 160));

  // The Worker deploys on push; 0102 lands when somebody applies it.
  const { station_benchmark_public: _notYet, ...before } = COLUMNS;
  const beforeStub = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: before, tables: T });
  globalThis.fetch = (input, init) => beforeStub.fetch(input, init);
  try {
    api.resetApiState();
    const w = await get(`/api/v1/stations/${RICH.id}/benchmarks`);
    check('before 0102 is applied: a 503 naming the missing relation and the migration', w.status === 503
      && w.json.missing_relation === 'meganet.station_benchmark_public'
      && w.json.migration === 'db/migrations/0102_benchmarks_public.sql', `${w.status} ${w.json && w.json.detail}`);
  } finally {
    globalThis.fetch = (input, init) => stub.fetch(input, init);
    api.resetApiState();
  }
}

section('Flood levels, SLS, readings');

{
  const r = await get(`/api/v1/stations/${RICH.id}/flood-levels`);
  check('flood-levels answers with the same builder as the dossier', r.status === 200
    && JSON.stringify(r.json.flood_classes) === JSON.stringify(dossier.flood_levels.flood_classes));
  const s = await get(`/api/v1/stations/${MANUAL.id}/service-level`);
  const e = s.json.service_level;
  check('service-level for a manual station says Manual, with its document and edition', s.status === 200 && e.status === 'ok'
    && e.entries[0].gauge_type === 'Manual' && e.entries[0].edition === SLS.documents[e.entries[0].jurisdiction].version
    && e.edition.version === e.entries[0].edition, e.status);
  const n = await get(`/api/v1/stations/${SPARSE.id}/service-level`);
  check('a station outside the SLS is "not recorded", with the reason, and both editions', n.json.service_level.status === 'not recorded'
    && n.json.service_level.detail && n.json.service_level.editions.length === 2, n.json.service_level.detail);
  const numbered = live.find(s => s.station_number && !T.sls_location.some(r => r.station_id === s.id));
  const nn = await get(`/api/v1/stations/${numbered.id}/service-level`);
  check('…and a numbered one is told it is in neither document, each named with its version',
    nn.json.service_level.status === 'not recorded' && /Queensland, version /.test(nn.json.service_level.detail)
      && /New South Wales and the Australian Capital Territory, version /.test(nn.json.service_level.detail),
    nn.json.service_level.detail);
}

// Two documents (0038). GOONDIWINDI is a forecast location in both, and they
// disagree about its levels; each entry is its own document's, QLD's first.
{
  const locOf = (j, n) => SLS.locations.find(l => l.jurisdiction === j && l.bureau_number === n);
  const GQ = locOf('QLD', '041500'), GN = locOf('NSW', '041500');
  const s = await get('/api/v1/stations/goondiwindi_tm/service-level');
  const e = s.json.service_level;
  check('a station both documents list has an entry from each, Queensland\'s first', s.status === 200 && e.status === 'ok'
    && e.entries.length === 2 && e.entries[0].jurisdiction === 'QLD' && e.entries[1].jurisdiction === 'NSW',
    JSON.stringify(e.entries && e.entries.map(x => x.jurisdiction)));
  check('…each with its own document\'s figures and edition, neither overwritten',
    e.entries[0].flood_classes_m_on_gauge.major === GQ.class_major && e.entries[1].flood_classes_m_on_gauge.major === GN.class_major
      && GQ.class_major !== GN.class_major && e.entries[0].edition === SLS.documents.QLD.version
      && e.entries[1].edition === SLS.documents.NSW.version,
    JSON.stringify(e.entries.map(x => [x.jurisdiction, x.flood_classes_m_on_gauge, x.edition])));
  check('…and the NSW entry carries what only that document gives: the datum and the AWRC number',
    e.entries[1].gauge_datum === GN.gauge_datum && e.entries[1].awrc_number === GN.awrc_number && !('gauge_datum' in e.entries[0]),
    JSON.stringify(e.entries[1]));
  const f = await get('/api/v1/stations/goondiwindi_tm/flood-levels');
  const rows = f.json.sls_flood_classes.rows;
  check('flood-levels gives both documents\' SLS classes, each naming its document',
    f.status === 200 && rows.length === 2 && rows[0].jurisdiction === 'QLD' && rows[1].jurisdiction === 'NSW'
      && rows[1].major_m === GN.class_major && rows[1].gauge_datum === GN.gauge_datum, JSON.stringify(rows));
  const d = await get('/api/v1/stations/goondiwindi_tm/dossier');
  check('the dossier\'s summary says what each document says, and whose it is',
    d.json.summary.filter(l => /^Service Level Specification \((QLD|NSW) v/.test(l)).length === 2, JSON.stringify(d.json.summary));
  const q = await get('/api/v1/stations?q=goondiwindi&limit=50');
  const row = q.json.stations.find(x => x.id === 'goondiwindi_tm');
  check('a compact row\'s sls is the entry the card quotes first, and says whose', !!row && row.sls && row.sls.jurisdiction === 'QLD'
    && row.sls.priority === GQ.priority, JSON.stringify(row && row.sls));

  // The NSW document's own numbering, and what it says that Queensland's does not.
  const c = await get('/api/v1/stations/chinderah_tweed_riv/service-level');
  const ce = c.json.service_level.entries || [];
  check('roles are labelled in the entry\'s own document\'s numbering (NSW: Bureau-owned is Schedule 6)',
    ce.length === 1 && ce[0].jurisdiction === 'NSW'
      && JSON.stringify(ce[0].roles) === JSON.stringify(['forecast location (Schedule 2)', 'Bureau-owned (Schedule 6)']),
    JSON.stringify(ce[0] && ce[0].roles));
  const rp = await get('/api/v1/stations/repton_bellinger_ri/flood-levels');
  const rr = (rp.json.sls_flood_classes.rows || [])[0] || {};
  check('a class the NSW SES has not defined is listed as not yet defined, not left out',
    JSON.stringify(rr.not_yet_defined) === '["moderate"]' && rr.gauge_datum === 'AHD' && rr.moderate_m === undefined,
    JSON.stringify(rr));
  const bp = await get('/api/v1/stations/byrnes_point/service-level');
  const be = (bp.json.service_level.entries || [])[0] || {};
  check('an interim service (the page\'s *) says so', be.prediction && be.prediction.interim_service === true
    && be.prediction.lead_time === 'TBC', JSON.stringify(be.prediction));
}

// Before 0038 reaches the database the Worker is already live — Cloudflare
// deploys it on push — so it must answer from 0028's shape too: one document,
// no jurisdiction column, sls_doc keyed by its one-row flag.
{
  const OLD = {
    sls_location: COLUMNS.sls_location && [...COLUMNS.sls_location].filter(c =>
      !['jurisdiction', 'awrc_number', 'gauge_datum', 'classes_undefined', 'fast_response', 'interim_service'].includes(c)),
    sls_doc: ['only_row', 'title', 'version', 'source', 'loaded_at', 'updated_by'],
  };
  const oldTables = { ...T,
    sls_location: T.sls_location.filter(r => r.jurisdiction === 'QLD').map(r => Object.fromEntries(
      Object.entries(r).filter(([k]) => OLD.sls_location.includes(k)))),
    sls_doc: [{ only_row: true, title: SLS.documents.QLD.title, version: SLS.documents.QLD.version,
      source: SLS.documents.QLD.source, loaded_at: '2026-09-20T00:00:00+00:00', updated_by: 'load_sls_doc' }] };
  const oldStub = new PostgrestStub({ base: api.SUPABASE_REST_URL,
    columns: { ...COLUMNS, sls_location: new Set(OLD.sls_location), sls_doc: new Set(OLD.sls_doc) }, tables: oldTables });
  api.resetApiState();
  globalThis.fetch = (input, init) => oldStub.fetch(input, init);
  try {
    const s = await get('/api/v1/stations/goondiwindi_tm/service-level');
    const e = s.json && s.json.service_level;
    check('before 0038 is applied, service-level still answers from the one document there is',
      s.status === 200 && e && e.status === 'ok' && e.entries.length === 1 && e.entries[0].jurisdiction === 'QLD'
        && e.editions.length === 1 && e.editions[0].version === SLS.documents.QLD.version,
      JSON.stringify(e && { status: e.status, entries: e.entries && e.entries.length, editions: e.editions }));
    const q = await get('/api/v1/stations?q=goondiwindi&limit=50');
    const row = q.json && q.json.stations && q.json.stations.find(x => x.id === 'goondiwindi_tm');
    check('…and a compact row still carries its SLS words', q.status === 200 && row && row.sls && row.sls.jurisdiction === 'QLD'
      && !(q.json.notes || []).some(n => /SLS could not be read/.test(n)), JSON.stringify(row && row.sls));
  } finally {
    globalThis.fetch = (input, init) => stub.fetch(input, init);
    api.resetApiState();
  }
}

{
  const r = await get(`/api/v1/stations/${RICH.id}/readings`);
  check('readings default to hourly over 7 days', r.status === 200 && r.json.resolution === 'hourly' && r.json.count === 2 * 7 * 24
    && r.json.total === 2 * 7 * 24, `${r.json.count} rows, total ${r.json.total}`);
  check('readings rows are in time order and label their channels', r.json.rows.every((x, i, a) => i === 0 || x.t >= a[i - 1].t)
    && r.json.channels[WL_ADDR] && r.json.channels[WL_ADDR].sensor_types);
  // One reading as a base station's receiver gives it: its frequency and signal, and the path it came by.
  const heardRaw = T.reading.filter(x => x.station_id === RICH.id && Date.parse(x.reading_ts) > NOW - 24 * hour)
    .sort((a, b) => Date.parse(b.reading_ts) - Date.parse(a.reading_ts))[0];
  Object.assign(heardRaw, { freq_mhz: 151.5375, rssi_dbm: -97.5, level_dbfs: -31.2, snr_db: 18.4, path: 'serial-monitor/rpi-test-sdr1' });
  const raw = await get(`/api/v1/stations/${RICH.id}/readings?resolution=raw&from=${encodeURIComponent(iso(NOW - 24 * hour))}`);
  check('raw readings over a day', raw.status === 200 && raw.json.count > 150 && raw.json.rows[0].value_raw != null, `${raw.json.count}`);
  const sigRow = raw.json.rows.find(x => x.t === heardRaw.reading_ts && x.addr === heardRaw.addr);
  check('…each with the frequency, signal and path the receiver gave, where it gave them, and none invented where it did not',
    sigRow && sigRow.freq_mhz === 151.5375 && sigRow.rssi_dbm === -97.5 && sigRow.level_dbfs === -31.2 && sigRow.snr_db === 18.4
      && sigRow.path === 'serial-monitor/rpi-test-sdr1'
      && raw.json.rows.filter(x => x !== sigRow).every(x => !('rssi_dbm' in x) && !('snr_db' in x)), JSON.stringify(sigRow));
  const tooLongRaw = await get(`/api/v1/stations/${RICH.id}/readings?resolution=raw&from=${day(NOW - 8 * 24 * hour)}`);
  check('a raw window over 7 days is refused, pointing at hourly', tooLongRaw.status === 400 && /hourly/.test(tooLongRaw.json.detail));
  const tooLongHourly = await get(`/api/v1/stations/${RICH.id}/readings?resolution=hourly&from=${day(NOW - 32 * 24 * hour)}`);
  check('an hourly window over 31 days is refused', tooLongHourly.status === 400);
  const tooLongDaily = await get(`/api/v1/stations/${RICH.id}/readings?resolution=daily&from=${day(NOW - 800 * 24 * hour)}`);
  check('a daily window over two years is refused', tooLongDaily.status === 400);
  const daily = await get(`/api/v1/stations/${RICH.id}/readings?resolution=daily&from=${day(NOW - 60 * 24 * hour)}&channel=${WL_SENSOR.alert_id}`);
  check('daily rollups for one channel, by ALERT address', daily.status === 200 && daily.json.rows.length === 41
    && daily.json.rows.every(x => x.addr === WL_ADDR), `${daily.json.rows && daily.json.rows.length}`);
  const byType = await get(`/api/v1/stations/${RICH.id}/readings?channel=${encodeURIComponent(WL_SENSOR.type)}`);
  check('a channel can be named by sensor type', byType.status === 200 && byType.json.rows.length && byType.json.rows.every(x => x.addr === WL_ADDR));
  const badCh = await get(`/api/v1/stations/${RICH.id}/readings?channel=teapot`);
  check('an unknown channel is refused, listing the station\'s types', badCh.status === 400 && badCh.json.detail.includes(WL_SENSOR.type));
  const paged = await get(`/api/v1/stations/${RICH.id}/readings?resolution=raw&from=${encodeURIComponent(iso(NOW - 2 * 24 * hour))}&limit=100`);
  const second = paged.json.next ? await get(paged.json.next.replace('https://floodwarning.net', '')) : null;
  check('readings page with next, without overlap', paged.json.count === 100 && second && second.json.count === 100
    && second.json.rows[0].t >= paged.json.rows[99].t && second.json.offset === 100);
  stub.maxRows = 100;       // a server cap below the page size the API asks for
  const big = await get(`/api/v1/stations/${RICH.id}/readings?resolution=raw&from=${encodeURIComponent(iso(NOW - 2 * 24 * hour))}&limit=9000`);
  stub.maxRows = 1000;
  check('a readings limit over 5,000 is clamped, and rows are paged upstream past the server\'s max-rows',
    big.json.limit === 5000 && big.json.count === T.reading.filter(x => x.station_id === RICH.id && Date.parse(x.reading_ts) >= NOW - 2 * 24 * hour).length
    && big.json.count > 100, `${big.json.count} rows`);
  const future = await get(`/api/v1/stations/${RICH.id}/readings?to=2099-01-01`);
  check('a window ending years ahead is refused', future.status === 400);
  const backwards = await get(`/api/v1/stations/${RICH.id}/readings?from=2026-09-10&to=2026-09-01`);
  check('from after to is refused', backwards.status === 400);
  const badDate = await get(`/api/v1/stations/${RICH.id}/readings?from=yesterday`);
  check('a date that is not ISO 8601 is refused with an example', badDate.status === 400 && /2026-09-01/.test(badDate.json.detail));
  const empty = await get(`/api/v1/stations/${SPARSE.id}/readings`);
  check('no readings is an empty answer that explains itself', empty.status === 200 && empty.json.count === 0
    && empty.json.notes.some(n => /ingested/.test(n)));
}

// ── Latest readings (#230) ───────────────────────────────────────────────────
section('Latest readings');

// What the route should answer, worked out from the fixtures rather than read
// back from it: every live station with an address in the view, in id order,
// kept by the same rules /stations filters with.
const liveById = new Map(T.station.filter(s => !s.deleted_at).map(s => [s.id, s]));
const heardIds = [...new Set(T.reading_latest.map(r => r.station_id).filter(id => id && liveById.has(id)))].sort();
const expectLatest = (keep = () => true) => heardIds.filter(id => keep(liveById.get(id)));
const inBox = ([w, s, e, n]) => st => st.lat != null && st.lon != null && st.lat >= s && st.lat <= n && st.lon >= w && st.lon <= e;
const idsOf = r => ((r.json && (r.json.stations || (r.json.features || []).map(f => f.properties))) || []).map(s => s.id);
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// A row with its ages taken out, for comparing two answers a minute could fall between.
const ageless = row => JSON.parse(JSON.stringify(row, (k, v) => (/^minutes_since/.test(k) ? undefined : v)));

{
  stub.requests = [];
  const r = await get('/api/v1/readings/latest');
  const reads = stub.requests.length;
  const j = r.json || {};
  check('GET /api/v1/readings/latest answers every live station with a reading, in id order, in one call', r.status === 200
    && sameList(idsOf(r), heardIds) && j.total === heardIds.length && j.count === heardIds.length && j.total_exact === true
    && heardIds.length >= 5, `${r.status} ${idsOf(r).join(' ')} ${j.detail || ''}`);
  const fullReads = stub.requests.filter(q => /\/reading_latest\?/.test(q.url) && /select=addr%2Calert_id|select=addr,alert_id/.test(q.url));
  const stationPages = Math.ceil(liveById.size / 1000);
  check('…in a handful of reads in two round trips: each address\'s station, the live stations and the unattributed count side by side, then the page\'s readings and rows',
    reads <= 1 + stationPages + 1 + 2 && fullReads.length >= 1
      && fullReads.every(q => /station_id=in\./.test(decodeURIComponent(q.url))), `${reads} reads, ${fullReads.length} full`);
  check('…never the deleted twin, though its address has the newest reading of all', !idsOf(r).includes(deletedTwin.id));
  const unattributed = T.reading_latest.filter(x => !x.station_id).length;
  check('…and counts the addresses no single station can be named for, rather than guessing',
    unattributed === 2 && j.unattributed_addresses === unattributed && j.notes.some(n => /no single live station/.test(n)),
    `${j.unattributed_addresses}`);
  const keys = ['id', 'name', 'station_number', 'lat', 'lon', 'kinds', 'basin', 'stream', 'radio_network_ids', 'latest_at',
    'minutes_since_latest', 'channels'];
  check('a row has the latest-reading shape', (j.stations || []).every(s => keys.every(k => k in s)),
    keys.filter(k => !(k in ((j.stations || [])[0] || {}))).join(', '));

  const row = id => (j.stations || []).find(s => s.id === id);
  const newestOf = addr => T.reading.filter(x => x.addr === addr).map(x => x.reading_ts).sort().pop();
  const rich = row(RICH.id);
  check('a station\'s row has each channel\'s newest reading, labelled with its sensor types', rich && rich.channels.length === 2
    && rich.channels.every(c => c.t === newestOf(c.addr) && Array.isArray(c.sensor_types) && c.sensor_types.length)
    && rich.channels.some(c => c.addr === WL_ADDR && c.sensor_types.includes(WL_SENSOR.type)), JSON.stringify(rich && rich.channels));
  check('…latest_at is the newest of its channels, and the minutes since it count from now',
    rich && rich.latest_at === [WL_ADDR, OTHER_ADDR].map(newestOf).sort().pop()
      && Math.abs(rich.minutes_since_latest - (Date.now() - Date.parse(rich.latest_at)) / 60000) <= 1
      && rich.channels.every(c => Math.abs(c.minutes_since - (Date.now() - Date.parse(c.t)) / 60000) <= 1),
    rich && `${rich.latest_at} ${rich.minutes_since_latest}`);
  const rainy = row(RAINY.id);
  check('a clock running ahead is the newest reading still, and its minutes since are negative', rainy
    && rainy.channels[0].value_raw === 12 && rainy.channels[0].minutes_since < 0 && rainy.minutes_since_latest < 0,
    JSON.stringify(rainy && rainy.channels));
  const bench = row(TEST_BENCH.id);
  const bc = bench && bench.channels[0];
  check('a satellite address is a channel like any other: its channel name, value and unit', bc && bench.channels.length === 1
    && bc.addr === TEST_BENCH_ADDR && bc.channel === 'level_1' && bc.value_raw === 1.234 && bc.value === 1.234 && bc.unit === 'm'
    && !('sensor_types' in bc) && bench.lat != null, JSON.stringify(bench));
  const elpro = row(ELPRO.id);
  check('…and a rig with no position is still a row, its ALERT address named by its sensor', elpro && elpro.lat === null
    && JSON.stringify(elpro.channels[0].sensor_types) === JSON.stringify([firstAlert(ELPRO).type])
    && elpro.channels[0].path === 'meganet/v1/elpro_test/logger', JSON.stringify(elpro));
  check('a station\'s latest_at is the newest of its channels when they differ', elpro && elpro.channels.length === 2
    && elpro.latest_at === newestOf(ELPRO_ADDR) && elpro.latest_at > elpro.channels[1].t
    && JSON.stringify(elpro.channels[1].sensor_types) === JSON.stringify([ELPRO_SECOND.type])
    && Math.abs(elpro.minutes_since_latest - 9) <= 1, elpro && `${elpro.latest_at} ${elpro.minutes_since_latest}`);
  check('…and what the readings are, and are not, is said', j.notes.some(n => /Bureau/.test(n)) && /reading_latest/.test(j.source));
}

{
  const net = NETWORKED.radio_network_ids[0];
  const byNet = await get(`/api/v1/readings/latest?network=${net}`);
  const wantNet = expectLatest(s => (s.radio_network_ids || []).includes(net));
  check('network= keeps the stations in that radio network', byNet.status === 200 && sameList(idsOf(byNet), wantNet)
    && wantNet.includes(NETWORKED.id) && wantNet.length < heardIds.length, `${idsOf(byNet).join(' ')} vs ${wantNet.join(' ')}`);
  const word = NETWORKED.basin.split(' ')[0];
  const byBasin = await get(`/api/v1/readings/latest?basin=${encodeURIComponent(word.toUpperCase())}`);
  const wantBasin = expectLatest(s => (s.basin || '').toLowerCase().includes(word.toLowerCase()));
  check('basin= keeps the stations whose basin names it, in any case', byBasin.status === 200 && sameList(idsOf(byBasin), wantBasin)
    && wantBasin.includes(NETWORKED.id) && wantBasin.length < heardIds.length, `${idsOf(byBasin).join(' ')} vs ${wantBasin.join(' ')}`);
  for (const type of ['rain', 'river', 'base']) {
    const t = await get(`/api/v1/readings/latest?type=${type}`);
    const want = expectLatest(s => api.stationKinds(s).includes(type));
    check(`type=${type} keeps exactly the ${type} stations, by /stations' own rule`, t.status === 200 && sameList(idsOf(t), want)
      && want.length > 0 && want.length < heardIds.length && t.json.stations.every(s => s.kinds.includes(type)),
      `${idsOf(t).join(' ')} vs ${want.join(' ')}`);
  }
  const box = [RICH.lon - 0.05, RICH.lat - 0.05, RICH.lon + 0.05, RICH.lat + 0.05].map(x => Math.round(x * 1e4) / 1e4);
  const inside = await get(`/api/v1/readings/latest?bbox=${box.join(',')}`);
  check('bbox=west,south,east,north keeps the stations inside it, and none without a position', inside.status === 200
    && sameList(idsOf(inside), expectLatest(inBox(box))) && idsOf(inside).includes(RICH.id) && !idsOf(inside).includes(ELPRO.id),
    `${inside.status} ${idsOf(inside).join(' ')} ${inside.json && inside.json.detail}`);
  // A box around one site is the quick path: no read of the whole network.
  const small = [RICH.lon - 0.01, RICH.lat - 0.01, RICH.lon + 0.01, RICH.lat + 0.01].map(x => Math.round(x * 1e4) / 1e4);
  stub.requests = [];
  api.resetApiState();
  const site = await get(`/api/v1/readings/latest?bbox=${small.join(',')}`);
  const latestReads = stub.requests.filter(q => /\/reading_latest\?/.test(q.url));
  check('a small box asks for its stations\' readings by station id, never every address in the network — four quick reads',
    site.status === 200 && sameList(idsOf(site), expectLatest(inBox(small))) && idsOf(site).includes(RICH.id)
      && stub.requests.length <= 4 && latestReads.length === 2
      && latestReads.every(q => /station_id=(in\.|is\.null)/.test(decodeURIComponent(q.url))),
    `${stub.requests.length} reads: ${stub.requests.map(q => decodeURIComponent(new URL(q.url).pathname.split('/').pop() + new URL(q.url).search).slice(0, 90)).join(' | ')}`);
  check('…and still counts the whole network\'s addresses no station can be named for',
    site.json.unattributed_addresses === T.reading_latest.filter(x => !x.station_id).length, `${site.json.unattributed_addresses}`);
  const both = await get(`/api/v1/readings/latest?type=rain&bbox=${box.join(',')}&network=${net}`);
  check('filters combine', both.status === 200 && sameList(idsOf(both),
    expectLatest(s => inBox(box)(s) && api.stationKinds(s).includes('rain') && (s.radio_network_ids || []).includes(net))));
  const latFirst = await get(`/api/v1/readings/latest?bbox=${[box[1], box[0], box[3], box[2]].join(',')}`);
  check('a box written lat-first is refused, saying longitude comes first', latFirst.status === 400
    && /longitude first|latitudes/.test(latFirst.json.detail), latFirst.json && latFirst.json.detail);
  for (const [b, why] of [['1,2,3', 'three numbers'], ['153,-27,152,-28', 'west east of east'], ['152,-28,153,-27,1', 'five numbers'],
    ['x,y,z,w', 'words']]) {
    const r = await get(`/api/v1/readings/latest?bbox=${b}`);
    check(`a malformed bbox (${why}) is refused`, r.status === 400 && /bbox/.test(r.json.detail), r.json && r.json.detail);
  }
  const unknown = await get('/api/v1/readings/latest?station=x');
  check('an unknown parameter is refused, naming the accepted ones', unknown.status === 400
    && /Accepted: network, basin, type, bbox, format, limit, offset/.test(unknown.json.detail), unknown.json.detail);
  const badType = await get('/api/v1/readings/latest?type=wind');
  check('a kind there is no rule for is refused', badType.status === 400);
}

{
  const all = [];
  let next = '/api/v1/readings/latest?limit=2';
  let pages = 0;
  for (; pages < 10 && next; pages++) {
    const p = await get(next.replace('https://floodwarning.net', ''));
    all.push(...idsOf(p));
    next = p.json.next;
  }
  check('following next pages through gives every station once, in order', sameList(all, heardIds) && pages === Math.ceil(heardIds.length / 2),
    `${all.length} rows in ${pages} pages`);
  const big = await get('/api/v1/readings/latest?limit=5000');
  check(`a limit over ${api.LIMITS.latestMax} is clamped to it, with a note`, big.status === 200 && big.json.limit === api.LIMITS.latestMax
    && big.json.notes.some(n => /maximum of 1000/.test(n)), big.json && big.json.notes.join(' '));
  const past = await get('/api/v1/readings/latest?offset=50');
  check('an offset past the end is an empty last page with the total', past.status === 200 && past.json.count === 0
    && past.json.next === null && past.json.total === heardIds.length);
}

{
  // Past a few hundred stations the second path: the filtered station table's
  // ids read whole, then the page's stations by id, a hundred to a read.
  const many = T.station.filter(s => !s.deleted_at && s.lat != null).slice(0, 350);
  const manyReadings = [...many.map((s, i) => plainReading(`a:${20000 + i}`, s.id, NOW - (i + 1) * 60000, i)),
    plainReading('a:19999', deletedTwin.id, NOW - 1000, 1), plainReading('a:19998', null, NOW - 1000, 1)];
  const manyStub = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: COLUMNS, tables: { ...T, reading_latest: latestOf(manyReadings) } });
  globalThis.fetch = (input, init) => manyStub.fetch(input, init);
  try {
    api.resetApiState();
    const wantIds = many.map(s => s.id).sort();
    const r = await get('/api/v1/readings/latest?limit=1000');
    const reads = manyStub.requests.length;
    check('past a few hundred stations, the same answer by the second path', r.status === 200 && sameList(idsOf(r), wantIds)
      && r.json.total === wantIds.length && r.json.unattributed_addresses === 1 && r.json.total_exact === true,
      `${r.status} ${r.json && (r.json.total ?? r.json.detail)}`);
    const bound = Math.ceil(manyReadings.length / 1000) + Math.ceil(liveById.size / 1000) + 1
      + 2 * Math.ceil(wantIds.length / api.LIMITS.idsPerRead);
    check('…in a bounded number of reads, however many stations there are', reads <= bound && reads <= api.LIMITS.upstreamPerRequest,
      `${reads} reads, bound ${bound}`);
    const longest = Math.max(...manyStub.requests.map(q => ((new URL(q.url).searchParams.get('id') || '').match(/","/g) || []).length + 1));
    check(`…and no id list longer than ${api.LIMITS.idsPerRead}`, longest <= api.LIMITS.idsPerRead, `${longest}`);
    const rain = await get('/api/v1/readings/latest?type=rain&limit=1000');
    check('…filtering by the same rule', rain.status === 200
      && sameList(idsOf(rain), wantIds.filter(id => api.stationKinds(liveById.get(id)).includes('rain'))));
    const page = await get('/api/v1/readings/latest?limit=100&offset=100');
    check('…and paging', page.status === 200 && sameList(idsOf(page), wantIds.slice(100, 200)) && /offset=200/.test(page.json.next));
    manyStub.maxRows = 300;
    api.resetApiState();
    const short = await get('/api/v1/readings/latest?limit=1000&offset=0&client=short-pages');
    manyStub.maxRows = 1000;
    check('…and pages read side by side still get every row from a server whose max-rows is below the page asked for',
      short.status === 200 && sameList(idsOf(short), wantIds) && short.json.total === wantIds.length && short.json.total_exact === true,
      `${short.status} ${short.json && short.json.total}`);
  } finally {
    globalThis.fetch = (input, init) => stub.fetch(input, init);
    api.resetApiState();
  }
}

{
  // Nothing heard at all — the bridge down, say — is an empty answer, not an error.
  const quietStub = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: COLUMNS, tables: { ...T, reading_latest: [] } });
  globalThis.fetch = (input, init) => quietStub.fetch(input, init);
  try {
    api.resetApiState();
    const r = await get('/api/v1/readings/latest?format=geojson');
    check('no readings anywhere is an empty answer, not an error, and no reading asked for by station', r.status === 200 && r.json.total === 0
      && r.json.count === 0 && r.json.features.length === 0 && r.json.next === null
      && !quietStub.requests.some(q => /station_id=in\./.test(decodeURIComponent(q.url)))
      && r.json.unattributed_addresses === 0, `${r.status} ${quietStub.requests.length} reads`);
  } finally {
    globalThis.fetch = (input, init) => stub.fetch(input, init);
    api.resetApiState();
  }
}

{
  // The Worker deploys on push; 0057 lands when somebody applies it. Until
  // then the route must say so — not 500, and not a 502 calling it a bug.
  const { reading_latest: _notYet, ...before } = COLUMNS;
  const beforeStub = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: before, tables: T });
  globalThis.fetch = (input, init) => beforeStub.fetch(input, init);
  try {
    api.resetApiState();
    const r = await get('/api/v1/readings/latest');
    check('before 0057 is applied: a 503 naming the missing relation and the migration', r.status === 503
      && r.json.error === 'not available yet' && r.json.missing_relation === 'meganet.reading_latest'
      && r.json.migration === 'db/migrations/0057_reading_latest.sql' && /has not been applied/.test(r.json.detail),
      `${r.status} ${r.json && JSON.stringify(r.json)}`);
    check('…with no Retry-After, since a minute will not apply a migration', r.headers.get('retry-after') === null, r.headers.get('retry-after'));
    const tool = await rpc('tools/call', { name: 'get_latest_readings', arguments: {} });
    const text = (tool.json.result && tool.json.result.content[0].text) || '';
    check('…and the tool says the same, without suggesting a retry', tool.json.result && tool.json.result.isError === true
      && /not available yet/.test(text) && /0057_reading_latest/.test(text) && !/retrying/.test(text), text.slice(0, 200));
    const other = await get(`/api/v1/stations/${RICH.id}/readings`);
    check('…while every other route answers as before', other.status === 200);
  } finally {
    globalThis.fetch = (input, init) => stub.fetch(input, init);
    api.resetApiState();
  }
  stub.fault = rel => (rel === 'catchment' ? new Response('{"code":"PGRST205","message":"Could not find the table"}', { status: 404 }) : null);
  const vanished = await get('/api/v1/catchments');
  stub.fault = null;
  api.resetApiState();
  check('a relation that should be there and is not is still the 502 it was', vanished.status === 502
    && vanished.json.error === 'database refused the query', `${vanished.status}`);
}

const GEO = /^application\/geo\+json/;

// ── Silent stations (#230, over #215's findings) ─────────────────────────────
section('Silent stations');
{
  const liveSt = T.station.filter(st => !st.deleted_at && st.lat != null && st.lon != null);
  const [A, B, C, D] = liveSt;
  const dead = T.station.find(st => st.deleted_at);
  const ago = m => iso(NOW - m * 60000);
  const fnd = (o) => ({ id: T.health_finding.length + 1, source: 'stations', ingest_token_id: null, rx_key: null,
    detail: '', evidence: {}, first_seen: ago(60), last_seen: ago(5), cleared_at: null, ...o });
  T.health_finding.push(
    fnd({ kind: 'silent', subject: `silent:${A.id}`, station_id: A.id, severity: 'warn', title: 'Silent — missed its last 2 checks',
      evidence: { since: ago(400), periodMin: 180, trailingMisses: 2, action: 'Check power and radio.' } }),
    fnd({ kind: 'silent', subject: `silent:${B.id}`, station_id: B.id, severity: 'critical', title: 'Silent — missed its last 9 checks',
      evidence: { since: ago(1700), periodMin: 180, trailingMisses: 9 } }),
    fnd({ kind: 'silent', subject: `silent:${C.id}`, station_id: C.id, severity: 'warn', title: 'Silent — missed its last 3 checks',
      evidence: { since: ago(900), periodMin: 180, trailingMisses: 3 } }),
    fnd({ kind: 'silent', subject: `silent:${D.id}`, station_id: D.id, severity: 'warn', title: 'cleared', cleared_at: ago(30),
      evidence: { since: ago(100) } }),
    fnd({ kind: 'battery-low', subject: `battery-low:${D.id}`, station_id: D.id, severity: 'warn', title: 'Battery low' }),
    fnd({ source: 'base-stations', kind: 'receiver-deaf', subject: 'rx:x', station_id: null, severity: 'critical', title: 'not for anon' }),
    fnd({ kind: 'area-silence', subject: `area-silence:area:${A.id}`, station_id: null, severity: 'warn',
      title: `2 stations around ${A.name} went quiet together`, evidence: { since: ago(500), stations: [A.id, C.id] } }),
    ...(dead ? [fnd({ kind: 'silent', subject: `silent:${dead.id}`, station_id: dead.id, severity: 'critical', title: 'gone' })] : []),
  );
  T.health_refresh.push({ source: 'stations', at: ago(6), took_ms: 4000, detail: {} },
    { source: 'stations', at: ago(21), took_ms: 4000, detail: {} });
  api.resetApiState();

  const r = await get('/api/v1/health/silent');
  const j = r.json || {};
  const ids = (j.stations || []).map(x => x.id);
  check('GET /api/v1/health/silent: the open silent stations, worst first then longest quiet — not the cleared, not another kind, not a deleted station',
    r.status === 200 && JSON.stringify(ids) === JSON.stringify([B.id, C.id, A.id]) && j.total === 3, JSON.stringify(ids));
  const b = (j.stations || [])[0] || {};
  check('…each with its station, when it was last heard and how long ago, its checks and the finding',
    b.name === B.name && b.lat === Number(B.lat) && b.severity === 'critical' && b.last_heard_at === ago(1700)
      && b.minutes_since_heard >= 1699 && b.minutes_since_heard <= 1701 && b.checks_every_minutes === 180 && b.checks_missed === 9
      && /9 checks/.test(b.title), JSON.stringify(b));
  check('…the group that went quiet together, with its stations',
    Array.isArray(j.groups) && j.groups.length === 1 && j.groups[0].kind === 'area-silence'
      && JSON.stringify(j.groups[0].station_ids) === JSON.stringify([A.id, C.id]), JSON.stringify(j.groups));
  check('…and when the server last looked, the newest run', j.checked_at === ago(6) && j.minutes_since_checked === 6
    && !j.notes.some(n => /may have stopped/.test(n)), `${j.checked_at} ${j.minutes_since_checked}`);
  const crit = await get('/api/v1/health/silent?severity=critical');
  check('severity=critical: only those', crit.status === 200 && crit.json.stations.length === 1 && crit.json.stations[0].id === B.id
    && crit.json.groups.length === 0);
  const box = [Number(A.lon) - 0.0001, Number(A.lat) - 0.0001, Number(A.lon) + 0.0001, Number(A.lat) + 0.0001];
  const inBox = await get(`/api/v1/health/silent?bbox=${box.join(',')}`);
  const boxIds = inBox.json.stations.map(x => x.id);
  const cInBox = Number(C.lon) >= box[0] && Number(C.lon) <= box[2] && Number(C.lat) >= box[1] && Number(C.lat) <= box[3];
  check('bbox: only the stations inside it, and a group only with its stations inside', inBox.status === 200 && boxIds.includes(A.id)
    && !boxIds.includes(B.id) && inBox.json.groups.length === 1 && inBox.json.groups[0].station_ids.includes(A.id)
    && inBox.json.groups[0].station_ids.includes(C.id) === cInBox, JSON.stringify({ boxIds, groups: inBox.json.groups }));
  const p1 = await get('/api/v1/health/silent?limit=2');
  const p2 = p1.json.next ? await get(new URL(p1.json.next).pathname + new URL(p1.json.next).search) : null;
  check('paging: limit and next, through to the end', p1.json.stations.length === 2 && !!p2 && p2.json.stations.length === 1
    && p2.json.stations[0].id === A.id && p2.json.next === null, p1.json.next);
  const geo = await get('/api/v1/health/silent?format=geojson');
  check('format=geojson: a Point per silent station at [lon, lat], the groups alongside', geo.status === 200 && GEO.test(geo.headers.get('content-type'))
    && geo.json.type === 'FeatureCollection' && geo.json.features.length === 3
    && geo.json.features.every(f => f.geometry.coordinates[0] === f.properties.lon && f.geometry.coordinates[1] === f.properties.lat)
    && Array.isArray(geo.json.groups));
  const bad = await get('/api/v1/health/silent?severity=info');
  const unknown = await get('/api/v1/health/silent?station=x');
  check('a severity it does not take, and a parameter it does not know, are 400s', bad.status === 400 && unknown.status === 400, `${bad.status} ${unknown.status}`);
  const tool = await rpc('tools/call', { name: 'get_silent_stations', arguments: { severity: 'critical' } });
  const text = (tool.json.result && tool.json.result.content[0].text) || '';
  check('the tool get_silent_stations answers the same', tool.json.result && !tool.json.result.isError && text.includes(B.id) && !text.includes(`"${A.id}"`),
    text.slice(0, 200));

  // A run that has stopped is said to have.
  T.health_refresh.length = 0;
  T.health_refresh.push({ source: 'stations', at: ago(180), took_ms: 4000, detail: {} });
  api.resetApiState();
  const stale = await get('/api/v1/health/silent');
  check('…and a server that last looked three hours ago is said to have maybe stopped', stale.json.notes.some(n => /180 minutes ago .*may have stopped/.test(n)),
    JSON.stringify(stale.json.notes));
  T.health_finding.length = 0;
  T.health_refresh.length = 0;
  api.resetApiState();
  const none = await get('/api/v1/health/silent');
  check('…and with no run at all, nothing is passed off as current', none.status === 200 && none.json.total === 0 && none.json.checked_at === null
    && none.json.notes.some(n => /not recorded a health run/.test(n)));
}

// ── Station Health: a station's card, and a page of them (0085) ──────────────
section('Station Health cards');
{
  const ago = m => iso(NOW - m * 60000);
  const placed = T.station.filter(st => !st.deleted_at && st.lat != null && st.lon != null && st.station_number);
  const slsRows = id => T.sls_location.filter(r => r.station_id === id);
  const oneOwner = owner => placed.find(st => slsRows(st.id).length === 1 && slsRows(st.id)[0].owner === owner);
  const BUR = oneOwner('Bureau');                       // the QLD SLS's word for the Bureau
  const SEQ = oneOwner('Seqwater');
  const JOINT = placed.find(st => slsRows(st.id).length === 1 && /^Bureau\/./.test(slsRows(st.id)[0].owner || ''));
  const QUIET = placed.find(st => ![BUR, SEQ, JOINT].includes(st) && !slsRows(st.id).length);
  const GONE = placed.find(st => ![BUR, SEQ, JOINT, QUIET].includes(st) && !slsRows(st.id).length);
  const dead = T.station.find(st => st.deleted_at);
  check('the fixtures for the cards exist', !!(BUR && SEQ && JOINT && QUIET && GONE), [BUR, SEQ, JOINT, QUIET, GONE].map(x => x && x.id).join(' '));
  const finding = (id, kind, severity, about = 'station', extra = {}) => ({ id: `${kind}:${id}`, kind, category: 'comms', severity, about,
    title: `${kind} at ${id}`, detail: `What was found at ${id}.`, action: 'Check it.', since: ago(300), cause: null, evidence: { periodMin: 180 }, ...extra });
  const card = (st, findings, { battery = null, status } = {}) => ({
    v: 1, station_id: st.id, name: st.name, station_number: st.station_number, status: status || (findings[0] ? findings[0].severity : 'ok'),
    last_heard_at: ago(400), heard_by: ['serial-monitor/rpi-test'], findings,
    schedule: { every_minutes: 180, learned_from: 'battery', tolerance_s: 324, slot_times: ['02:41', '05:41'], next_due_at: ago(-20),
      sensors_per_check: ['a:1'], checks: { due: 50, received: 45, incomplete: 1, missed: 4, missed_network_wide: 0, unknown: 2 },
      received_share: 0.92, miss_rate: 0.08, scattered_miss_rate: 0, trailing_misses: 3, clock: { offset_s: -2, drift_s_per_day: null },
      daily: [{ date: '2026-10-26', received: 8, incomplete: 0, missed: 0, missed_network_wide: 0, unknown: 0 },
              { date: '2026-10-27', received: 2, incomplete: 1, missed: 4, missed_network_wide: 0, unknown: 2 }],
      spells: [] },
    battery,
  });
  const row = (days, c, changed = ago(30)) => ({ days, station_id: c.station_id, status: c.status,
    worst: c.findings[0] ? c.findings[0].severity : null, findings: c.findings.length,
    attention: c.findings.filter(x => x.severity !== 'info').length, card: c, changed_at: changed });
  const batt = { address: 'a:2', alert_id: 2, latest: { at: ago(60), v: 12.4 }, last_night_low_v: 12.1, min_v: 12.1, max_v: 13.6,
    night_lows: [{ at: ago(2880), v: 12.3 }, { at: ago(1440), v: 12.2 }, { at: ago(600), v: 12.1 }], day_highs: [],
    trend_v_per_day: -0.1, days_to_critical: 3, daily_swing_v: 1.2, flat: false, spikes_set_aside: 0 };
  const group = finding('area', 'area-silence', 'warn', 'group', { id: `area-silence:area:${BUR.id}`, evidence: { stations: [BUR.id, JOINT.id], from: ago(400) } });
  T.health_card.push(
    row(7, card(BUR, [finding(BUR.id, 'silent', 'critical'), group])),
    row(7, card(SEQ, [finding(SEQ.id, 'battery-low', 'warn')], { battery: batt })),
    row(7, card(JOINT, [finding(JOINT.id, 'rain-reset', 'info')])),
    row(7, card(QUIET, [])),
    row(14, card(BUR, [finding(BUR.id, 'silent', 'critical'), finding(BUR.id, 'silent-spell', 'info')])),
    ...(dead ? [row(7, card(dead, [finding(dead.id, 'silent', 'critical')]))] : []),
  );
  T.health_card_run.push({ days: 3, at: ago(4), detail: { t0: ago(4 + 3 * 1440), t1: ago(4), tz: 'Australia/Brisbane', complete: true } },
    { days: 7, at: ago(4), detail: { t0: ago(4 + 7 * 1440), t1: ago(4), tz: 'Australia/Brisbane', complete: true } },
    { days: 14, at: ago(4), detail: { t0: ago(4 + 14 * 1440), t1: ago(4), tz: 'Australia/Brisbane', complete: true } });
  T.station_health.push({ station_key: GONE.id, station_id: GONE.id, station_name: GONE.name, online: null, since: ago(90000),
    last_seen_at: ago(20000), last_reading_at: ago(20000), minutes_since_seen: 20000, minutes_since_reading: 20000, last_status: null,
    reported_by: 'http', updated_at: ago(20000) });
  api.resetApiState();

  const r = await get(`/api/v1/stations/${SEQ.id}/health`);
  const j = r.json || {};
  check('GET /api/v1/stations/{id}/health: the week\'s card — its findings with what to do and since when, its schedule day by day, its battery\'s night lows',
    r.status === 200 && j.id === SEQ.id && j.days === 7 && j.status === 'warn' && j.worst === 'warn' && j.findings.length === 1
      && j.findings[0].action === 'Check it.' && j.findings[0].since === ago(300) && j.findings[0].evidence.periodMin === 180
      && j.schedule.daily.length === 2 && j.schedule.checks.missed === 4 && j.battery.night_lows.length === 3
      && j.battery.trend_v_per_day === -0.1, JSON.stringify(j).slice(0, 400));
  check('…with the battery\'s lines, its owner from the SLS, when it was last heard and how long ago',
    JSON.stringify(j.battery.thresholds_v) === JSON.stringify({ low: 12.2, critical: 11.8 })
      && j.owner && j.owner.name === 'Seqwater' && j.owner.from === 'sls'
      && j.last_heard_at === ago(400) && j.minutes_since_heard === 400 && j.lat === Number(SEQ.lat), JSON.stringify(j.owner));
  check('…the window, its time zone, when the server worked it out, and the other windows',
    j.window.days === 7 && j.window.from === ago(4 + 7 * 1440) && j.window.time_zone === 'Australia/Brisbane'
      && j.checked_at === ago(4) && j.minutes_since_checked === 4 && !j.notes.some(n => /may have stopped/.test(n))
      && /days=3$/.test(j.other_windows[3]) && /days=14$/.test(j.other_windows[14]) && !j.other_windows[7]
      && /\/health$/.test(j.links.health), JSON.stringify(j.window));
  const fort = await get(`/api/v1/stations/${BUR.id}/health?days=14`);
  check('days=14: the fortnight\'s card; a joint owner\'s parties; the Bureau by its full name',
    fort.status === 200 && fort.json.days === 14 && fort.json.findings.length === 2 && fort.json.findings[1].kind === 'silent-spell'
      && fort.json.owner.parties.join('|') === 'Bureau of Meteorology', JSON.stringify(fort.json.owner));
  const byNumber = await get(`/api/v1/stations/${SEQ.station_number}/health`);
  check('…and a Bureau number finds the station', byNumber.status === 200 && byNumber.json.id === SEQ.id && /station number/.test(byNumber.json.resolved_from || ''));
  const notHeard = await get(`/api/v1/stations/${GONE.id}/health`);
  check('a station the window holds nothing from: not heard, when Flood-Net last heard it, and a longer window offered',
    notHeard.status === 200 && notHeard.json.status === 'not heard' && notHeard.json.findings.length === 0 && notHeard.json.schedule === null
      && notHeard.json.last_heard_at === ago(20000) && notHeard.json.notes.some(n => /nothing to work out.*days=14/.test(n)),
    JSON.stringify(notHeard.json.notes));
  const badDays = await get(`/api/v1/stations/${SEQ.id}/health?days=5`);
  const badParam = await get(`/api/v1/stations/${SEQ.id}/health?window=7`);
  check('a window the tab does not have, and a parameter it does not know, are 400s', badDays.status === 400 && /3, 7, 14/.test(badDays.json.detail)
    && badParam.status === 400, `${badDays.status} ${badParam.status}`);

  // A page of them.
  const all = await get('/api/v1/health/findings');
  const ids = (all.json.stations || []).map(x => x.id);
  check('GET /api/v1/health/findings: every station with a finding, worst first — not one with none, not a deleted station',
    all.status === 200 && JSON.stringify(ids) === JSON.stringify([BUR.id, SEQ.id, JOINT.id]) && all.json.total === 3,
    JSON.stringify(ids));
  const first = all.json.stations[0];
  check('…each as the station route answers it, with its link', first.findings.length === 2 && first.findings[1].about === 'group'
    && first.schedule.daily.length === 2 && first.owner.name === 'Bureau of Meteorology' && /\/stations\/.+\/health$/.test(first.link),
    JSON.stringify(first).slice(0, 300));
  const own = Object.fromEntries((all.json.owners || []).map(o => [o.owner, o.stations]));
  check('…and the owners in it, a joint owner counted under each party', own['Bureau of Meteorology'] === 2 && own.Seqwater === 1
    && Object.keys(own).length >= 3, JSON.stringify(all.json.owners));
  const crit = await get('/api/v1/health/findings?min_severity=critical');
  const warn = await get('/api/v1/health/findings?min_severity=warn');
  check('min_severity: critical only; warn and worse', crit.json.stations.map(x => x.id).join() === BUR.id
    && warn.json.stations.map(x => x.id).join() === [BUR.id, SEQ.id].join(), `${crit.json.total} ${warn.json.total}`);
  const seq = await get('/api/v1/health/findings?owner=seqwater');
  const bur = await get('/api/v1/health/findings?owner=Bureau');
  const two = await get('/api/v1/health/findings?owner=Seqwater,Bureau%20of%20Meteorology');
  check('owner: as the SLS names it, any case, the Bureau by either name, a joint owner under each party, several at once',
    seq.json.stations.map(x => x.id).join() === SEQ.id && bur.json.stations.map(x => x.id).join() === [BUR.id, JOINT.id].join()
      && two.json.total === 3, `${seq.json.total} ${bur.json.total} ${two.json.total}`);
  const nobody = await get('/api/v1/health/findings?owner=Nobody%20Council');
  check('…an owner with no station here is an empty page that says so', nobody.status === 200 && nobody.json.total === 0
    && nobody.json.notes.some(n => /No station in this window has the owner/.test(n)));
  const named = await get(`/api/v1/health/findings?ids=${QUIET.id},${GONE.id},${SEQ.id},zz_no_such_station`);
  const namedIds = named.json.stations.map(x => x.id);
  check('ids: every station named, found or not — worst first, one not heard last — and the ids that are no station',
    named.status === 200 && JSON.stringify(namedIds) === JSON.stringify([SEQ.id, QUIET.id, GONE.id])
      && named.json.stations[1].status === 'ok' && named.json.stations[2].status === 'not heard'
      && named.json.stations[2].last_heard_at === ago(20000) && JSON.stringify(named.json.unknown_ids) === '["zz_no_such_station"]',
    JSON.stringify(namedIds));
  const namedWarn = await get(`/api/v1/health/findings?ids=${QUIET.id},${SEQ.id}&min_severity=warn`);
  check('…and with min_severity, only those of them with such a finding', namedWarn.json.stations.map(x => x.id).join() === SEQ.id);
  const p1 = await get('/api/v1/health/findings?limit=2');
  const p2 = p1.json.next ? await get(new URL(p1.json.next).pathname + new URL(p1.json.next).search) : null;
  check('paging: limit and next, through to the end', p1.json.stations.length === 2 && !!p2 && p2.json.stations.length === 1
    && p2.json.stations[0].id === JOINT.id && p2.json.next === null, p1.json.next);
  const box = [Number(SEQ.lon) - 0.0001, Number(SEQ.lat) - 0.0001, Number(SEQ.lon) + 0.0001, Number(SEQ.lat) + 0.0001];
  const inBox = await get(`/api/v1/health/findings?bbox=${box.join(',')}`);
  check('bbox: only the stations inside it', inBox.status === 200 && inBox.json.stations.map(x => x.id).includes(SEQ.id)
    && !inBox.json.stations.map(x => x.id).includes(BUR.id));
  const fortnight = await get('/api/v1/health/findings?days=14');
  check('days=14: the fortnight\'s cards', fortnight.json.stations.map(x => x.id).join() === BUR.id && fortnight.json.window.days === 14);
  const tooMany = await get(`/api/v1/health/findings?ids=${Array.from({ length: 101 }, (_, i) => `s${i}`).join(',')}`);
  const badSev = await get('/api/v1/health/findings?min_severity=dire');
  const badId = await get('/api/v1/health/findings?ids=Not%20An%20Id');
  check('more than 100 ids, a severity it does not take and something that is not an id are 400s',
    tooMany.status === 400 && badSev.status === 400 && badId.status === 400, `${tooMany.status} ${badSev.status} ${badId.status}`);

  const tool = await rpc('tools/call', { name: 'get_station_health', arguments: { id: SEQ.id, days: 7 } });
  const toolText = (tool.json.result && tool.json.result.content[0].text) || '';
  check('the tool get_station_health answers the same', tool.json.result && !tool.json.result.isError
    && JSON.parse(toolText).findings[0].kind === 'battery-low', toolText.slice(0, 160));
  const tool2 = await rpc('tools/call', { name: 'get_health_findings', arguments: { owner: 'Seqwater' } });
  check('…and get_health_findings', tool2.json.result && !tool2.json.result.isError
    && tool2.json.result.structuredContent.stations.map(x => x.id).join() === SEQ.id);

  // A run that has stopped is said to have; no run at all is not recorded.
  T.health_card_run.forEach(x => { x.at = ago(200); });
  api.resetApiState();
  const stale = await get(`/api/v1/stations/${SEQ.id}/health`);
  check('a window last worked out over three quarters of an hour ago is said to be older than it looks',
    stale.json.notes.some(n => /200 minutes ago .*may have stopped/.test(n)));
  T.health_card_run.length = 0;
  api.resetApiState();
  const unrun = await get(`/api/v1/stations/${GONE.id}/health`);
  check('…and with no run at all, not recorded, and nothing passed off as current', unrun.status === 200 && unrun.json.status === 'not recorded'
    && unrun.json.checked_at === null && unrun.json.notes.some(n => /0085_health_cards/.test(n)));

  // Before 0085 reaches the database: a 503 naming it, not a 502.
  stub.fault = rel => (rel === 'health_card' || rel === 'health_card_run'
    ? new Response('{"code":"42P01","message":"relation \\"meganet.health_card\\" does not exist"}', { status: 404 }) : null);
  const early = await get(`/api/v1/stations/${SEQ.id}/health`);
  const early2 = await get('/api/v1/health/findings');
  stub.fault = null;
  check('before 0085 is applied both answer 503 not available yet, naming it', early.status === 503 && early2.status === 503
    && early.json.error === 'not available yet' && /0085_health_cards/.test(early.json.migration || ''), `${early.status} ${early2.status}`);

  // The battery's lines are health-analysis.js' own.
  const ha = fs.readFileSync(repo('health-analysis.js'), 'utf8');
  const v = name => Number((new RegExp(`const ${name} = ([0-9.]+);`).exec(ha) || [])[1]);
  check('the battery lines the API gives are health-analysis.js\' own', api.BATTERY_THRESHOLDS_V.low === v('BATT_WARN_V')
    && api.BATTERY_THRESHOLDS_V.critical === v('BATT_CRIT_V'), `${v('BATT_WARN_V')} ${v('BATT_CRIT_V')}`);
  check('…and the windows the tab\'s, as the run makes cards for', JSON.stringify(api.HEALTH_WINDOWS) === JSON.stringify(CARD_WINDOWS));

  T.health_card.length = 0;
  T.station_health.splice(T.station_health.findIndex(x => x.station_id === GONE.id), 1);
  api.resetApiState();
}

// ── GeoJSON (#230) ───────────────────────────────────────────────────────────
section('GeoJSON');

{
  const plain = await get('/api/v1/stations?q=tide&limit=100');
  const geo = await get('/api/v1/stations?q=tide&limit=100&format=geojson');
  const rows = plain.json.stations;
  const placed = rows.filter(s => s.lat != null && s.lon != null);
  const unplaced = rows.filter(s => s.lat == null || s.lon == null);
  const fc = geo.json || {};
  check('stations with format=geojson: a FeatureCollection under application/geo+json; JSON stays the default',
    geo.status === 200 && fc.type === 'FeatureCollection' && GEO.test(geo.headers.get('content-type'))
      && /^application\/json/.test(plain.headers.get('content-type')) && !('type' in plain.json), geo.headers.get('content-type'));
  const feats = fc.features || [];
  check('…a Point per placed station, at [lon, lat] — longitude first — with the JSON row as its properties',
    placed.length > 5 && feats.length === placed.length && feats.every((f, i) => f.type === 'Feature' && f.id === placed[i].id
      && f.geometry.type === 'Point' && f.geometry.coordinates.length === 2
      && f.geometry.coordinates[0] === placed[i].lon && f.geometry.coordinates[1] === placed[i].lat
      && JSON.stringify(f.properties) === JSON.stringify(placed[i])), `${feats.length} features for ${placed.length} placed`);
  check('…which in Queensland is east of 100° and south of the equator', feats.every(f => f.geometry.coordinates[0] > 100
    && f.geometry.coordinates[1] < 0), JSON.stringify(feats[0] && feats[0].geometry));
  check('…a station with no position left out, counted, named and said', unplaced.length > 0
    && fc.omitted_without_position.count === unplaced.length
    && sameList(fc.omitted_without_position.ids, unplaced.map(s => s.id)) && fc.notes.some(n => /no recorded position/.test(n)),
    JSON.stringify(fc.omitted_without_position));
  const lons = placed.map(s => s.lon), lats = placed.map(s => s.lat);
  check('…the bbox the features\' own, west, south, east, north', sameList(fc.bbox,
    [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]), JSON.stringify(fc.bbox));
  check('…and the paging and query of the JSON answer', fc.count === plain.json.count && fc.total === plain.json.total
    && fc.next === plain.json.next && fc.query.format === 'geojson');

  const near = await get(`/api/v1/stations?near=${RICH.lat},${RICH.lon}&radius_km=20&format=geojson`);
  const nf = (near.json && near.json.features) || [];
  check('near with format=geojson: nearest first, each feature carrying its distance and bearing', near.status === 200
    && nf.length > 1 && nf[0].properties.distance_km === 0 && nf.some(f => f.id === RICH.id)
    && nf.every((f, i) => i === 0 || f.properties.distance_km >= nf[i - 1].properties.distance_km)
    && nf.every(f => typeof f.properties.bearing_deg === 'number') && near.json.omitted_without_position.count === 0);

  const p1 = await get('/api/v1/stations?type=base&limit=2&format=geojson');
  const p2 = p1.json.next ? await get(p1.json.next.replace('https://floodwarning.net', '')) : null;
  check('…and a next link that asks for GeoJSON again', /format=geojson/.test(p1.json.next || '') && p2 && p2.json.type === 'FeatureCollection'
    && GEO.test(p2.headers.get('content-type')), p1.json.next);
  const empty = await get('/api/v1/stations?catchment=atlantis&format=geojson');
  check('an empty answer is an empty FeatureCollection that still says why', empty.status === 200 && empty.json.type === 'FeatureCollection'
    && empty.json.features.length === 0 && /No catchment/.test(empty.json.notes.join(' ')));
  const kml = await get('/api/v1/stations?format=kml');
  check('a format other than json or geojson is refused', kml.status === 400 && /json, geojson/.test(kml.json.detail), kml.json.detail);
  const head = await send('/api/v1/stations?q=tide&format=geojson', { method: 'HEAD' });
  check('HEAD says application/geo+json too', head.status === 200 && GEO.test(head.headers.get('content-type')));
  const tool = await rpc('tools/call', { name: 'stations_near', arguments: { lat: RICH.lat, lon: RICH.lon, radius_km: 10, format: 'geojson' } });
  check('the MCP tools take format too: stations_near answers a FeatureCollection', tool.json.result.isError === false
    && tool.json.result.structuredContent.type === 'FeatureCollection' && tool.json.result.structuredContent.features.length > 0);
}

{
  const plain = await get('/api/v1/readings/latest');
  const geo = await get('/api/v1/readings/latest?format=geojson');
  const rows = plain.json.stations;
  const placed = rows.filter(s => s.lat != null && s.lon != null);
  const fc = geo.json || {};
  check('latest readings with format=geojson: a Point per placed station at [lon, lat], its row as properties',
    geo.status === 200 && fc.type === 'FeatureCollection' && GEO.test(geo.headers.get('content-type'))
      && fc.features.length === placed.length && fc.features.every((f, i) => f.id === placed[i].id
        && f.geometry.coordinates[0] === placed[i].lon && f.geometry.coordinates[1] === placed[i].lat
        && JSON.stringify(ageless(f.properties)) === JSON.stringify(ageless(placed[i]))), `${fc.features && fc.features.length} features`);
  check('…the rig with no position named in omitted_without_position, the total unchanged',
    sameList([...fc.omitted_without_position.ids].sort(), [ELPRO.id]) && fc.total === heardIds.length
      && fc.unattributed_addresses === plain.json.unattributed_addresses, JSON.stringify(fc.omitted_without_position));
  const first = await get('/api/v1/readings/latest?format=geojson&limit=2');
  const second = first.json.next ? await get(first.json.next.replace('https://floodwarning.net', '')) : null;
  check('…its next link asking for GeoJSON again', /format=geojson/.test(first.json.next || '') && second
    && second.json.type === 'FeatureCollection' && second.json.offset === 2, first.json.next);
  const tool = await rpc('tools/call', { name: 'get_latest_readings', arguments: { type: 'river', format: 'geojson' } });
  check('…and the tool answers GeoJSON with format "geojson"', tool.json.result.isError === false
    && tool.json.result.structuredContent.type === 'FeatureCollection');
}

// ── Catchments and networks ──────────────────────────────────────────────────
section('Catchments and networks');

{
  const r = await get('/api/v1/catchments');
  check('the catchment list is the 77 basins', r.status === 200 && r.json.count === DOC.catchments.length, `${r.json.count}`);
  const cid = RICH.catchment_ids[0];
  const one = await get(`/api/v1/catchments/${cid}?limit=5`);
  check('one catchment, with a page of its stations', one.status === 200 && one.json.catchment.id === cid && one.json.stations.length === 5
    && one.json.next && one.json.next.includes(`/catchments/${cid}`));
  const miss = await get('/api/v1/catchments/her');
  check('an unknown catchment is 404 with candidates', miss.status === 404 && Array.isArray(miss.json.candidates) && miss.json.candidates.length);
  const n = await get('/api/v1/networks');
  check('networks lists radio networks, hubs and RM systems', n.status === 200 && n.json.radio_networks.length === DOC.radio_networks.length
    && n.json.hubs.length === DOC.hubs.length && n.json.rm_systems.length === DOC.rm_systems.length);
  const extra = await get('/api/v1/networks?x=1');
  check('an endpoint without parameters refuses one', extra.status === 400);
}

// ── The siting screen ────────────────────────────────────────────────────────
section('Siting');

{
  SITE.requests.length = 0;
  api.resetApiState();
  const at = await get('/api/v1/siting?near=-16.8419,145.4433');
  const j = at.json || {};
  check('the siting screen at a point is 200 and screening only', at.status === 200 && j.screening_only === true && /screening only/i.test(j.caution || ''));
  check('…with the depth band at the pin and round it', j.flood_depth_band && j.flood_depth_band.status === 'ok' && j.flood_depth_band.at_pin.class === 5
    && j.flood_depth_band.neighbourhood.points_read === 8 && j.flood_depth_band.model.grid_m === 40, JSON.stringify(j.flood_depth_band && j.flood_depth_band.at_pin));
  check('…the Bilwon study first, inside its footprint, with its published documents only',
    j.flood_studies && j.flood_studies.studies[0].study_id === 701 && j.flood_studies.studies[0].pin_inside_footprint === true
    && j.flood_studies.studies[0].documents.length === 2 && j.flood_studies.studies[0].documents.every(d => /^https:\/\/floodcheck\.information\.qld\.gov\.au\//.test(d.url)));
  check('…and no contact details from the catalogue', !/not-to-be-copied|NOT TO BE COPIED|contact/i.test(JSON.stringify(j)));
  check('…the nearest State gauge and the ground', j.state_gauges.gauges[0].id === '110003A' && j.ground.height_m_ahd === 411.94);
  check('…and says what it did not search', Array.isArray(j.not_searched) && j.not_searched.length >= 3);
  const hosts = new Set(['spatial-img.information.qld.gov.au', 'spatial-gis.information.qld.gov.au', 'api-elevation.fsdf.org.au']);
  check('every siting request is a GET to the State or Elvis, with nothing of the caller in it',
    SITE.requests.length > 10 && SITE.requests.every(q => q.method === 'GET' && hosts.has(new URL(q.url).hostname)
      && !q.headers.Authorization && !q.headers.Cookie), `${SITE.requests.length} requests`);
  const st = await get(`/api/v1/stations/${RICH.id}/siting`);
  check('a station\'s siting screen carries its own flood levels, with gauge heights never called depths',
    st.status === 200 && st.json.id === RICH.id && st.json.station_flood_levels && /not depths at the pin/.test(st.json.station_flood_levels.caution)
    && st.json.station_flood_levels.flood_classes);
  const none = await get('/api/v1/siting');
  check('a siting screen with no point is 400', none.status === 400);
  const far = await get('/api/v1/siting?near=-33.86,151.2');
  check('a point outside Queensland is 400', far.status === 400 && /Queensland/.test(JSON.stringify(far.json)));
  const extra = await get('/api/v1/siting?near=-16.8,145.4&x=1');
  check('the siting screen refuses a parameter it does not know', extra.status === 400);
}

// ── Read-only by construction ────────────────────────────────────────────────
section('Read-only');

{
  stub.requests = [];
  const hostile = { Authorization: 'Bearer the-callers-own-token', Cookie: 'CF_Authorization=an-access-session',
    'Cf-Access-Jwt-Assertion': 'the-access-identity', apikey: 'someone-elses-key', Prefer: 'return=representation' };
  await get(`/api/v1/stations/${RICH.id}/dossier`, { headers: hostile });
  await get('/api/v1/stations?q=creek', { headers: hostile });
  await rpc('tools/call', { name: 'get_station', arguments: { id: RICH.id } }, { headers: hostile });
  const leaked = stub.requests.filter(q => q.headers.authorization || q.headers.cookie || q.headers['cf-access-jwt-assertion']
    || JSON.stringify(q.headers).includes('the-callers-own-token'));
  check('a caller\'s Authorization, cookie and Access identity never reach the database', stub.requests.length > 0 && leaked.length === 0,
    `${stub.requests.length} upstream reads, ${leaked.length} leaked`);
  check('the caller\'s apikey and Prefer are not forwarded either', stub.requests.every(q => q.headers.apikey === api.PUBLISHABLE_KEY
    && q.headers.prefer !== 'return=representation'));
}

// A broad sweep over every route and every tool, cold each time, and then
// everything it sent upstream is held to the read-only rules.
stub.requests = [];
assetReads.length = 0;
for (const p of ['/api/v1/', '/api/v1/stations?q=river&type=river', `/api/v1/stations?near=${RICH.lat},${RICH.lon}&manual=true`,
  `/api/v1/stations/${RICH.id}`, `/api/v1/stations/${RICH.id}/dossier`, `/api/v1/stations/${RICH.id}/readings?resolution=raw`,
  `/api/v1/stations/${RICH.id}/flood-levels`, `/api/v1/stations/${RICH.id}/benchmarks`, `/api/v1/stations/${MANUAL.id}/service-level`, '/api/v1/catchments',
  `/api/v1/catchments/${RICH.catchment_ids[0]}`, '/api/v1/networks', `/api/v1/stations/${RICH.station_number}/readings`,
  '/api/v1/readings/latest', `/api/v1/readings/latest?type=river&network=${NETWORKED.radio_network_ids[0]}&basin=river&format=geojson`,
  `/api/v1/readings/latest?bbox=${RICH.lon - 1},${RICH.lat - 1},${RICH.lon + 1},${RICH.lat + 1}`, '/api/v1/stations?q=tide&format=geojson',
  `/api/v1/stations/${RICH.id}/acma?all=true`, `/api/v1/acma?near=${RICH.lat},${RICH.lon}&radius_m=5000`, '/api/v1/changelog',
  `/api/v1/stations/${RICH.id}/siting`, '/api/v1/siting?near=-16.8419,145.4433']) {
  api.resetApiState();
  await get(p);
}
for (const t of api.MCP_TOOLS) {
  api.resetApiState();
  await rpc('tools/call', { name: t.name, arguments: toolArgs(t.name) });
}

function toolArgs(name) {
  switch (name) {
    case 'search_stations': return { q: RICH.name, limit: 3 };
    case 'stations_near': return { lat: RICH.lat, lon: RICH.lon, radius_km: 15, limit: 3 };
    case 'get_readings': return { id: RICH.id, resolution: 'daily', from: day(NOW - 10 * 24 * hour) };
    case 'get_latest_readings': return { type: 'river', limit: 3 };
    case 'get_receiver_readings': return { receiver: 'rpi-0a0b0c0d', limit: 3 };
    case 'get_silent_stations': return { limit: 3 };
    case 'get_health_findings': return { min_severity: 'warn', limit: 3 };
    case 'list_catchments': case 'list_networks': case 'list_base_stations': return {};
    case 'get_catchment': return { id: RICH.catchment_ids[0], limit: 3 };
    case 'acma_licences_near': return { lat: RICH.lat, lon: RICH.lon, radius_m: 2000 };
    case 'get_siting_report': return { lat: -16.8419, lon: 145.4433 };
    default: return { id: RICH.id };
  }
}

const everything = stub.requests.slice();
{
  const fixed = new Set(['/data/acma-licensing.json', '/docs/api-changelog.json']);
  check('every file the sweep read through the assets binding is a GET of one of two fixed public paths',
    assetReads.length > 0 && assetReads.every(x => x.method === 'GET' && fixed.has(x.path)), JSON.stringify([...new Set(assetReads.map(x => x.path))]));
  const base = `${api.SUPABASE_REST_URL}/`;
  const bad = everything.filter(q => q.method !== 'GET');
  check('every upstream request of the sweep is a GET', everything.length > 40 && bad.length === 0, `${everything.length} reads, ${bad.length} not GET`);
  const rel = q => decodeURIComponent(new URL(q.url).pathname.split('/rest/v1/')[1] || '');
  const off = everything.filter(q => !q.url.startsWith(base) || !api.READABLE_RELATIONS.has(rel(q)));
  check('…to /rest/v1/ on the public relation list, never an RPC', off.length === 0, off.map(q => q.url).slice(0, 3).join(' '));
  const embeds = everything.flatMap(q => [...(new URL(q.url).searchParams.get('select') || '').matchAll(/([a-z_]+)\(/g)].map(m => m[1]));
  check('…whose embedded relations are on the list too', embeds.length > 0 && embeds.every(e => api.READABLE_RELATIONS.has(e)), [...new Set(embeds)].join(', '));
  check('…each with the publishable key, the meganet profile and no Authorization', everything.every(q => q.headers.apikey === api.PUBLISHABLE_KEY
    && q.headers['accept-profile'] === 'meganet' && !q.headers.authorization));
  const coreJs = fs.readFileSync(repo('core.js'), 'utf8');
  const coreKey = (/const DB_ANON_KEY\s*=\s*'([^']+)'/.exec(coreJs) || [])[1];
  const coreOrigin = (/const DB_ORIGIN\s*=\s*'([^']+)'/.exec(coreJs) || [])[1];
  check('the key is the one core.js publishes, for the same project', coreKey === api.PUBLISHABLE_KEY && api.SUPABASE_REST_URL === `${coreOrigin}/rest/v1`,
    `${coreKey} ${coreOrigin}`);
  const privateRels = ['reading_raw', 'app_user', 'editor_allow', 'ingest_token', 'inspection', 'field_photo', 'stations_json',
    'reception', 'carrier_receiver_day', 'ingest_point_report'];
  check('none of the private relations is on the read list', privateRels.every(r => !api.READABLE_RELATIONS.has(r)));

  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    stub.requests = [];
    const r = await send('/api/v1/stations', { method: m, body: m === 'DELETE' ? undefined : '{}', headers: { 'Content-Type': 'application/json' } });
    check(`${m} to the REST API is 405 and reaches nothing`, r.status === 405 && /GET/.test(r.headers.get('allow') || '') && stub.requests.length === 0,
      `${r.status} ${r.headers.get('allow')}`);
  }
}

// ── CORS, HEAD, ETag ─────────────────────────────────────────────────────────
section('CORS, HEAD, ETag');

{
  const pre = await send('/api/v1/stations', { method: 'OPTIONS', headers: { Origin: 'https://example.org',
    'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-floodnet-client' } });
  check('a preflight is 204 with open CORS for GET', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*'
    && pre.headers.get('access-control-allow-methods') === 'GET, HEAD, OPTIONS' && /x-floodnet-client/i.test(pre.headers.get('access-control-allow-headers')));
  const mpre = await send('/api/mcp', { method: 'OPTIONS', headers: { Origin: 'http://localhost:6274', 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'content-type, mcp-protocol-version' } });
  check('the MCP preflight allows POST', mpre.status === 204 && mpre.headers.get('access-control-allow-methods') === 'POST, OPTIONS');
  const badPre = await send('/api/mcp', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' } });
  check('an MCP preflight from an opaque origin is refused', badPre.status === 403);

  const g = await get(`/api/v1/stations/${RICH.id}`);
  const h = await send(`/api/v1/stations/${RICH.id}`, { method: 'HEAD' });
  check('HEAD answers the headers of GET with no body', h.status === 200 && h.text === '' && h.headers.get('content-type').startsWith('application/json'));
  const etag = g.headers.get('etag');
  const again = await get('/api/v1/', { headers: {} });
  const same = await get('/api/v1/networks');
  await new Promise(resolve => setTimeout(resolve, 5));   // so the two answers' generated_at differ
  const cond = await get('/api/v1/networks', { headers: { 'If-None-Match': same.headers.get('etag') } });
  check('If-None-Match with the current ETag is 304', cond.status === 304 && cond.text === '' && etag && again.status === 200, `${cond.status}`);
}

// ── Throttling ───────────────────────────────────────────────────────────────
section('Throttling');

{
  api.resetApiState();
  const ip = '203.0.113.9';
  let first429 = null;
  for (let i = 1; i <= 21; i++) {
    const r = await get('/api/v1/', { ip });
    if (r.status === 429 && !first429) first429 = { i, r };
  }
  const burst = api.RATE_LIMITS.find(r => r.name === 'burst');
  check(`the isolate limiter lets ${burst.limit} through in ${burst.period} s and stops the next`, first429 && first429.i === burst.limit + 1, first429 && `#${first429.i}`);
  const r = first429.r;
  check('a 429 carries Retry-After and a JSON body saying how long', /^\d+$/.test(r.headers.get('retry-after') || '')
    && Number(r.headers.get('retry-after')) >= 1 && r.json.retry_after === Number(r.headers.get('retry-after')) && r.json.error === 'rate limited',
    `${r.headers.get('retry-after')} ${r.json && r.json.detail}`);
  check('…names the limiter that answered', r.headers.get('x-ratelimit-limiter') === 'isolate');
  const other = await get('/api/v1/', { ip, headers: { 'X-FloodNet-Client': 'report-bot' } });
  check('a named client behind the same address has its own allowance', other.status === 200 && other.headers.get('x-floodnet-client') === 'report-bot');
  const viaQuery = await get('/api/v1/?client=second-bot', { ip });
  check('…and so does one named with ?client=', viaQuery.status === 200 && viaQuery.headers.get('x-floodnet-client') === 'second-bot');
  const legacy = await get('/api/v1/', { ip, headers: { 'X-MegaNet-Client': 'old-bot' } });
  check('…and one still naming itself with the header\'s old name, X-MegaNet-Client', legacy.status === 200 && legacy.headers.get('x-floodnet-client') === 'old-bot');

  api.resetApiState();
  const addr = api.RATE_LIMITS.find(x => x.name === 'address');
  let tripped = null, n = 0;
  for (let c = 0; c < 20 && !tripped; c++) {
    for (let i = 0; i < 19 && !tripped; i++) {
      n++;
      const x = await get('/api/v1/', { ip: '203.0.113.10', headers: { 'X-FloodNet-Client': `bot-${c}` } });
      if (x.status === 429) tripped = { n, x };
    }
  }
  check(`the address ceiling (${addr.limit} / ${addr.period} s) holds against a caller minting client names`, tripped && tripped.n === addr.limit + 1
    && /address limit/.test(tripped.x.json.detail), tripped && `#${tripped.n}`);
}

{
  api.resetApiState();
  const counts = new Map();
  const binding = limit => ({ async limit({ key }) { const k = `${limit}|${key}`; counts.set(k, (counts.get(k) || 0) + 1); return { success: counts.get(k) <= limit }; } });
  const env = { API_RATE_LIMIT: binding(60), API_BURST_LIMIT: binding(20), API_IP_LIMIT: binding(240) };
  let first429 = null;
  for (let i = 1; i <= 21 && !first429; i++) {
    const r = await get('/api/v1/', { ip: '203.0.113.11', env });
    if (r.status === 429) first429 = { i, r };
  }
  check('with the bindings present, Cloudflare\'s limiter answers', first429 && first429.i === 21 && first429.r.headers.get('x-ratelimit-limiter') === 'cloudflare'
    && first429.r.headers.get('retry-after') === '10', first429 && `#${first429.i} ${first429.r.headers.get('retry-after')}`);
  const keys = [...counts.keys()].map(k => k.split('|')[1]);
  check('the limiter keys are hashes, not addresses', keys.every(k => /^[ca]:[0-9a-f]{32}$/.test(k)) && !keys.some(k => k.includes('203.0.113')));

  const throwing = { API_RATE_LIMIT: { limit: async () => { throw new Error('binding down'); } }, API_BURST_LIMIT: binding(20), API_IP_LIMIT: binding(240) };
  const t = await get('/api/v1/', { ip: '203.0.113.12', env: throwing });
  check('a binding that errors falls back to the isolate for its rule', t.status === 200 && t.headers.get('x-ratelimit-limiter') === 'mixed');

  api.resetApiState();
  let limited = null;
  for (let i = 0; i < 25 && !limited; i++) {
    const r = await rpc('ping', undefined, { ip: '203.0.113.13' });
    if (r.status === 429) limited = r;
  }
  check('MCP is limited too: 429 with a JSON-RPC -32000 error carrying retry_after', limited && limited.json.error.code === -32000
    && limited.json.error.data.retry_after >= 1 && limited.headers.get('retry-after'), limited && JSON.stringify(limited.json.error.data));
  api.resetApiState();
  const batch = Array.from({ length: 10 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' }));
  await mcp(batch, { ip: '203.0.113.14' });
  await mcp(batch, { ip: '203.0.113.14' });
  const third = await mcp(batch, { ip: '203.0.113.14' });
  check('every message in a batch counts against the limit', third.status === 429 && Array.isArray(third.json) && third.json.every(e => e.error.code === -32000),
    `${third.status}`);
  api.resetApiState();
}

// ── MCP ──────────────────────────────────────────────────────────────────────
section('MCP');

{
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const res = init.json.result;
  check('initialize echoes a supported protocol version', init.status === 200 && res.protocolVersion === '2025-06-18', res && res.protocolVersion);
  check('…declares tools and no list-change notifications', res.capabilities.tools && res.capabilities.tools.listChanged === false);
  check('…names the server and gives instructions', res.serverInfo.name === 'floodnet' && /READ-ONLY/.test(res.instructions) && /dossier/.test(res.instructions));
  check('…and mints no session', !init.headers.get('mcp-session-id'));
  const future = await rpc('initialize', { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  check('an unknown version in initialize is answered with the latest legacy one', future.json.result.protocolVersion === '2025-11-25');
  const old = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'old', version: '1' } });
  check('2025-03-26 is accepted', old.json.result.protocolVersion === '2025-03-26');

  const note = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' });
  check('a notification is 202 with no body', note.status === 202 && note.text === '');
  const ping = await rpc('ping');
  check('ping answers an empty result', ping.status === 200 && ping.json.result && ping.json.result.resultType === 'complete');

  const list = await rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
  const tools = list.json.result.tools;
  const expected = ['search_stations', 'get_station', 'get_station_dossier', 'get_siting_report', 'stations_near', 'get_readings', 'get_latest_readings', 'get_receiver_readings', 'get_silent_stations',
    'get_station_health', 'get_health_findings', 'list_catchments', 'get_catchment', 'get_flood_levels', 'get_benchmarks', 'get_service_level',
    'get_acma_licences', 'acma_licences_near', 'get_receptions', 'get_radio_path', 'list_networks', 'list_base_stations'];
  check('tools/list has every tool', expected.every(n => tools.some(t => t.name === n)) && tools.length === expected.length, tools.map(t => t.name).join(', '));
  check('every tool is annotated read-only and has an object input schema', tools.every(t => t.annotations.readOnlyHint === true
    && t.annotations.destructiveHint === false && t.inputSchema.type === 'object' && t.description.length > 40));
  check('tool names follow the spec\'s character rule', tools.every(t => /^[A-Za-z0-9_.-]{1,128}$/.test(t.name)));

  for (const t of api.MCP_TOOLS) {
    const r = await rpc('tools/call', { name: t.name, arguments: toolArgs(t.name) });
    const out = r.json && r.json.result;
    let parsed = null;
    try { parsed = JSON.parse(out.content[0].text); } catch (_) { /* below */ }
    check(`tools/call ${t.name} answers text and matching structuredContent`, r.status === 200 && out && out.isError === false
      && out.content[0].type === 'text' && JSON.stringify(parsed) === JSON.stringify(out.structuredContent),
      out && out.isError ? out.content[0].text.slice(0, 160) : `status ${r.status}`);
  }
  const dossierTool = await rpc('tools/call', { name: 'get_station_dossier', arguments: { id: RICH.station_number } });
  check('the dossier tool takes a Bureau number too', dossierTool.json.result.structuredContent.id === RICH.id);

  const missing = await rpc('tools/call', { name: 'get_station', arguments: {} });
  check('a missing required argument is a tool error the model can read', missing.json.result.isError === true && /Missing required argument "id"/.test(missing.json.result.content[0].text));
  const extra = await rpc('tools/call', { name: 'get_station', arguments: { id: RICH.id, verbose: true } });
  check('an unknown argument is a tool error naming the accepted ones', extra.json.result.isError === true && /Accepted: id/.test(extra.json.result.content[0].text));
  const range = await rpc('tools/call', { name: 'stations_near', arguments: { lat: 123, lon: 150 } });
  check('an out-of-range argument is a tool error', range.json.result.isError === true);
  const notFound = await rpc('tools/call', { name: 'get_station', arguments: { id: 'no_such_station_here' } });
  check('a station that does not exist is a tool error with advice', notFound.json.result.isError === true && /404/.test(notFound.json.result.content[0].text));
  const window = await rpc('tools/call', { name: 'get_readings', arguments: { id: RICH.id, resolution: 'raw', from: day(NOW - 9 * 24 * hour) } });
  check('a reading window over the cap is a tool error', window.json.result.isError === true && /7 days/.test(window.json.result.content[0].text));
  const coerced = await rpc('tools/call', { name: 'search_stations', arguments: { q: RICH.station_number, limit: '2' } });
  check('a number sent as a string is accepted', coerced.json.result.isError === false && coerced.json.result.structuredContent.limit === 2);

  const unknownTool = await rpc('tools/call', { name: 'drop_tables', arguments: {} });
  check('an unknown tool is JSON-RPC -32602', unknownTool.json.error && unknownTool.json.error.code === -32602 && /Unknown tool/.test(unknownTool.json.error.message));
  const noName = await rpc('tools/call', { arguments: {} });
  check('tools/call without a name is -32602', noName.json.error && noName.json.error.code === -32602);
  const badArgs = await rpc('tools/call', { name: 'get_station', arguments: 'gympie' });
  check('arguments that are not an object is -32602', badArgs.json.error && badArgs.json.error.code === -32602);
  const badParams = await mcp({ jsonrpc: '2.0', id: 77, method: 'tools/list', params: [1, 2] });
  check('params that are not an object is -32602', badParams.json.error && badParams.json.error.code === -32602);
  const unknownMethod = await rpc('resources/list');
  check('an unknown method is -32601', unknownMethod.status === 200 && unknownMethod.json.error.code === -32601);

  const batch = await mcp([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'b', method: 'tools/list' }]);
  check('a batch answers each request and not the notification', batch.status === 200 && Array.isArray(batch.json) && batch.json.length === 2
    && batch.json[0].id === 'a' && batch.json[1].id === 'b');
  const notes = await mcp([{ jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }]);
  check('a batch of notifications is 202', notes.status === 202);
  const emptyBatch = await mcp([]);
  check('an empty batch is -32600', emptyBatch.status === 400 && emptyBatch.json.error.code === -32600);
  const huge = await mcp(Array.from({ length: 11 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' })));
  check('a batch over 10 is refused', huge.status === 400 && huge.json.error.code === -32600);
  const parse = await mcp('{"jsonrpc": "2.0", "id": 1, "method": ');
  check('a body that is not JSON is -32700', parse.status === 400 && parse.json.error.code === -32700);
  const notRpc = await mcp({ hello: 'world' });
  check('JSON that is not JSON-RPC is -32600', notRpc.status === 400 && notRpc.json.error.code === -32600);
  const nullId = await mcp({ jsonrpc: '2.0', id: null, method: 'ping' });
  check('a null id is refused', nullId.status === 400 && nullId.json.error.code === -32600);

  const getMcp = await send('/api/mcp');
  check('GET /api/mcp is 405 with Allow: POST', getMcp.status === 405 && /POST/.test(getMcp.headers.get('allow')), getMcp.headers.get('allow'));
  const del = await send('/api/mcp', { method: 'DELETE' });
  check('DELETE /api/mcp is 405 (no sessions to end)', del.status === 405);
  const plain = await send('/api/mcp', { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } });
  check('a body that is not application/json is 415', plain.status === 415);
  const bigBody = await send('/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70000) } }),
    headers: MCP_HEADERS });
  check('a body over 64 KB is 413', bigBody.status === 413);
  const chunks = new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode('x'.repeat(8192))); c.close(); } });
  const chunked = await worker.fetch(new Request('https://floodwarning.net/api/mcp', { method: 'POST', body: chunks, duplex: 'half',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': freshIp() } }), {}, ctx);
  check('a chunked body over 64 KB with no Content-Length is refused without being buffered', chunked.status === 413, `${chunked.status}`);

  const https = await rpc('ping', undefined, { headers: { Origin: 'https://claude.ai' } });
  const local = await rpc('ping', undefined, { headers: { Origin: 'http://localhost:6274' } });
  const evil = await rpc('ping', undefined, { headers: { Origin: 'http://evil.example' } });
  const opaque = await rpc('ping', undefined, { headers: { Origin: 'null' } });
  check('Origin: https and localhost are fine, plain http from elsewhere and "null" are 403',
    https.status === 200 && local.status === 200 && evil.status === 403 && opaque.status === 403, `${https.status} ${local.status} ${evil.status} ${opaque.status}`);

  const unsupported = await rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': '2099-01-01' } });
  check('an unsupported MCP-Protocol-Version header is 400 with the supported list', unsupported.status === 400
    && unsupported.json.error.code === -32022 && unsupported.json.error.data.supported.includes('2025-06-18'), JSON.stringify(unsupported.json.error));
  const noHeader = await rpc('tools/list', {});
  check('no MCP-Protocol-Version header is taken as 2025-03-26 and served', noHeader.status === 200
    && noHeader.json.result.tools.length === api.MCP_TOOLS.length);
}

{
  // The 2026-07-28 revision: no handshake, metadata on every request, mirrored in headers.
  const V = '2026-07-28';
  const meta = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'modern-test', version: '1' } };
  const modern = (method, params = {}, extraHeaders = {}) => rpc(method, { ...params, _meta: meta },
    { headers: { 'MCP-Protocol-Version': V, 'Mcp-Method': method, ...extraHeaders } });

  const disc = await modern('server/discover');
  const d = disc.json.result;
  check('2026-07-28: server/discover lists the versions, capabilities and instructions', disc.status === 200 && d.supportedVersions.includes(V)
    && d.supportedVersions.includes('2025-06-18') && d.capabilities.tools && d.instructions && d.resultType === 'complete', JSON.stringify(d.supportedVersions));
  check('…and names the server in _meta', d._meta['io.modelcontextprotocol/serverInfo'].name === 'floodnet');
  const tl = await modern('tools/list');
  check('2026-07-28: tools/list is cacheable (ttlMs, cacheScope)', tl.status === 200 && tl.json.result.ttlMs > 0 && tl.json.result.cacheScope === 'public'
    && tl.json.result.resultType === 'complete');
  const call = await modern('tools/call', { name: 'get_station', arguments: { id: RICH.id } }, { 'Mcp-Name': 'get_station' });
  check('2026-07-28: tools/call with matching Mcp-Name works', call.status === 200 && call.json.result.isError === false);
  const b64 = await modern('tools/call', { name: 'get_station', arguments: { id: RICH.id } },
    { 'Mcp-Name': `=?base64?${Buffer.from('get_station').toString('base64')}?=` });
  check('2026-07-28: a Base64-sentinel Mcp-Name is decoded before comparing', b64.status === 200 && b64.json.result.isError === false);
  const noMethod = await rpc('tools/list', { _meta: meta }, { headers: { 'MCP-Protocol-Version': V } });
  check('2026-07-28: a missing Mcp-Method header is 400 HeaderMismatch (-32020)', noMethod.status === 400 && noMethod.json.error.code === -32020);
  const wrongName = await modern('tools/call', { name: 'get_station', arguments: { id: RICH.id } }, { 'Mcp-Name': 'get_station_dossier' });
  check('2026-07-28: an Mcp-Name that disagrees with the body is 400 -32020', wrongName.status === 400 && wrongName.json.error.code === -32020);
  const noName = await modern('tools/call', { name: 'get_station', arguments: { id: RICH.id } });
  check('2026-07-28: a tools/call without Mcp-Name is 400 -32020', noName.status === 400 && noName.json.error.code === -32020);
  const hdrMismatch = await rpc('tools/list', { _meta: meta }, { headers: { 'MCP-Protocol-Version': '2025-06-18', 'Mcp-Method': 'tools/list' } });
  check('2026-07-28: a version header that disagrees with _meta is 400 -32020', hdrMismatch.status === 400 && hdrMismatch.json.error.code === -32020);
  const noCaps = await rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': V } },
    { headers: { 'MCP-Protocol-Version': V, 'Mcp-Method': 'tools/list' } });
  check('2026-07-28: missing clientCapabilities is 400 -32602', noCaps.status === 400 && noCaps.json.error.code === -32602);
  const noMeta = await rpc('tools/list', {}, { headers: { 'MCP-Protocol-Version': V, 'Mcp-Method': 'tools/list' } });
  check('2026-07-28: a modern header with no _meta is 400 -32602', noMeta.status === 400 && noMeta.json.error.code === -32602);
  const future = await rpc('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' } },
    { headers: { 'MCP-Protocol-Version': '2027-01-01', 'Mcp-Method': 'tools/list' } });
  check('2026-07-28: an unknown future version is 400 UnsupportedProtocolVersion (-32022) listing ours', future.status === 400
    && future.json.error.code === -32022 && future.json.error.data.requested === '2027-01-01');
  const unknownMethod = await modern('resources/list');
  check('2026-07-28: an unknown method is HTTP 404 with -32601', unknownMethod.status === 404 && unknownMethod.json.error.code === -32601);
}

// ── Upstream failures ────────────────────────────────────────────────────────
section('Upstream failures');

{
  // Cold each time: a vocabulary remembered from earlier would answer without asking.
  const failing = (make) => { api.resetApiState(); stub.fault = make; };
  failing(() => new TypeError('fetch failed'));
  const down = await get(`/api/v1/stations/${RICH.id}`);
  check('an unreachable database is 502, and says what usually causes it', down.status === 502 && /outage/.test(down.json.detail));
  failing(() => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
  const slow = await get('/api/v1/stations?q=creek');
  check('a timed-out read is 504', slow.status === 504 && /10 s/.test(slow.json.detail));
  failing(() => new Response('{"message":"upstream exploded"}', { status: 503 }));
  const five = await get('/api/v1/networks?');
  check('a 5xx from the database is 503 with Retry-After', five.status === 503 && five.headers.get('retry-after') === '30' && /exploded/.test(five.json.detail));
  failing(() => new Response('{"code":"42703","message":"column station.nope does not exist"}', { status: 400 }));
  const refused = await get(`/api/v1/stations/${SPARSE.id}`);
  check('a query the database refuses is 502 asking for an issue', refused.status === 502 && /issue/.test(refused.json.detail));
  failing(() => new TypeError('fetch failed'));
  const tool = await rpc('tools/call', { name: 'get_station_dossier', arguments: { id: RICH.id } });
  check('a tool call during an outage is a tool error, not a protocol error', tool.json.result && tool.json.result.isError === true
    && /outage|reached/.test(tool.json.result.content[0].text));
  stub.fault = null;
  const errorsNotCached = await get(`/api/v1/stations/${RICH.id}`);
  check('errors are not cached: the next read succeeds', errorsNotCached.status === 200);
}

// ── The edge cache ───────────────────────────────────────────────────────────
section('Edge cache');

{
  class FakeCache {
    constructor() { this.store = new Map(); }
    async match(req) { const k = typeof req === 'string' ? req : req.url; const v = this.store.get(k); return v ? new Response(v.body, { headers: v.headers }) : undefined; }
    async put(req, res) { const k = typeof req === 'string' ? req : req.url; this.store.set(k, { body: await res.text(), headers: Object.fromEntries(res.headers) }); }
  }
  const cache = new FakeCache();
  globalThis.caches = { default: cache };
  api.resetApiState();
  const waits = [];
  const ctxWait = { waitUntil: p => waits.push(p) };
  const call = async p => { const r = await worker.fetch(new Request(`https://floodwarning.net${p}`, { headers: { 'CF-Connecting-IP': freshIp() } }), {}, ctxWait); await Promise.all(waits); return r; };
  stub.requests = [];
  const first = await call(`/api/v1/stations/${RICH.id}/dossier`);
  const readsFirst = stub.requests.length;
  stub.requests = [];
  const second = await call(`/api/v1/stations/${RICH.id}/dossier`);
  check('a repeated question is answered from the edge cache without the database', first.headers.get('x-floodnet-cache') === 'miss'
    && second.headers.get('x-floodnet-cache') === 'hit' && stub.requests.length === 0 && readsFirst > 0, `${readsFirst} then ${stub.requests.length}`);
  const toolCall = await rpc('tools/call', { name: 'get_station_dossier', arguments: { id: RICH.id } });
  check('an MCP tool call shares the REST answer\'s cache entry', toolCall.json.result.isError === false && stub.requests.length === 0);
  const vocabCached = [...cache.store.keys()].some(k => k.startsWith(`${api.SUPABASE_REST_URL}/catchment?`));
  check('the vocabularies are cached at the edge too, by their upstream URL', vocabCached);
  const withClient = await call(`/api/v1/stations/${RICH.id}/dossier?client=someone`);
  check('?client= is not part of the cache key', withClient.headers.get('x-floodnet-cache') === 'hit');
  const geoMiss = await call('/api/v1/readings/latest?format=geojson');
  const geoHit = await call('/api/v1/readings/latest?format=geojson');
  const jsonHit = await call('/api/v1/readings/latest');
  check('a GeoJSON answer from the edge cache is application/geo+json still, and the JSON one its own entry',
    geoMiss.headers.get('x-floodnet-cache') === 'miss' && geoHit.headers.get('x-floodnet-cache') === 'hit'
      && /^application\/geo\+json/.test(geoHit.headers.get('content-type'))
      && jsonHit.headers.get('x-floodnet-cache') === 'miss' && /^application\/json/.test(jsonHit.headers.get('content-type')),
    `${geoHit.headers.get('x-floodnet-cache')} ${geoHit.headers.get('content-type')}`);
  stub.fault = () => new TypeError('fetch failed');
  const failed = await call(`/api/v1/stations/${SPARSE.id}`);
  stub.fault = null;
  const after = await call(`/api/v1/stations/${SPARSE.id}`);
  check('an error is never cached: the next ask goes to the database and succeeds', failed.status === 502 && after.status === 200
    && after.headers.get('x-floodnet-cache') === 'miss', `${failed.status} then ${after.status} ${after.headers.get('x-floodnet-cache')}`);
  delete globalThis.caches;
}

// ── The routes that were here before ─────────────────────────────────────────
section('The existing routes');

// ── What a receiver heard (/readings/heard) ──────────────────────────────────
// One Pi's readings in arrival order: the ones it posted first, the ones
// another receiver posted first and it was counted on, and a copy that landed
// after its reading was first stored — and nobody else's.
{
  api.resetApiState();
  const RX = 'serial-monitor/rpi-0a0b0c0d', OTHER = 'serial-monitor/rpi-ffff0000-sdr0';
  const min = 60000;
  const heardRow = (name, tAgo, recvAgo, valueRaw, extra) => ({ ...plainReading(ELPRO_ADDR, ELPRO.id, NOW - tAgo, valueRaw),
    received_at: iso(NOW - recvAgo), last_dup_at: null, ...extra, _name: name });
  const added = [
    heardRow('first', 5 * hour, 10 * min, 301, { path: `${RX}-sdr1-152.400`, snr_db: 14.5, level_dbfs: -40 }),
    heardRow('copy', 5 * hour - min, 8 * min, 302, { path: OTHER, dup_count: 1, dup_paths: [`${RX}-sdr2-151.5375`],
      last_dup_at: iso(NOW - 8 * min + 3000), snr_db: 9 }),
    heardRow('others', 5 * hour - 2 * min, 7 * min, 303, { path: OTHER, dup_count: 1, dup_paths: ['DURIKAI'], last_dup_at: iso(NOW - 7 * min + 2000) }),
    heardRow('late copy', 5 * hour - 3 * min, 20 * min, 304, { path: OTHER, dup_count: 1, dup_paths: [`${RX}-sdr1-152.400`], last_dup_at: iso(NOW - 14 * min) }),
    heardRow('before', 5 * hour - 4 * min, 21 * min, 305, { path: `${RX}-sdr1-152.400` }),
    heardRow('unsettled', 5 * hour - 5 * min, 2000, 306, { path: `${RX}-sdr1-152.400` }),
    heardRow('namesake', 5 * hour - 6 * min, 6 * min, 307, { path: `${RX}9-sdr1-152.400` }),
  ].map(({ _name, ...r }) => r);
  T.reading.push(...added);
  // The base stations by name (0115): this one has had two Pis, the other one.
  const NAMES = [
    { name: 'Hill Base', receiver: RX, station_id: null, last_seen_at: iso(NOW - min) },
    { name: 'Hill Base', receiver: 'serial-monitor/rpi-0a0b0c0d9', station_id: null, last_seen_at: iso(NOW - 30 * 24 * hour) },
    { name: 'Other Base', receiver: 'serial-monitor/rpi-ffff0000', station_id: ELPRO.id, last_seen_at: iso(NOW - min) },
  ];
  T.base_station_name.push(...NAMES);
  try {
    {
      const byName = await get('/api/v1/readings/heard?receiver=' + encodeURIComponent('hill base'));
      check('readings/heard by a base station\'s name: every receiver it has had, whatever the capitals',
        byName.status === 200 && JSON.stringify(byName.json.readings.map(x => x.value_raw)) === '[304,301,302,307]'
        && byName.json.receiver === 'Hill Base' && byName.json.base_station === 'Hill Base' && byName.json.receivers.length === 2
        && new URL(byName.json.next).searchParams.get('receiver') === 'Hill Base',
        JSON.stringify({ v: (byName.json.readings || []).map(x => x.value_raw), r: byName.json.receiver, d: byName.json.detail }));
      const copyRow = byName.json.readings.find(x => x.value_raw === 302), firstRow = byName.json.readings.find(x => x.value_raw === 301);
      check('…each reading names the base station that posted it, and the ones its copies came by',
        copyRow && copyRow.base_station === 'Other Base' && JSON.stringify(copyRow.copy_base_stations) === '["Hill Base"]'
        && firstRow.base_station === 'Hill Base' && firstRow.copy_base_stations === undefined, JSON.stringify(copyRow));
      const byCode = await get('/api/v1/readings/heard?receiver=rpi-0a0b0c0d');
      check('…a receiver\'s code still works, and says whose it is', byCode.json.base_station === 'Hill Base' && byCode.json.receiver === 'rpi-0a0b0c0d'
        && byCode.json.receivers === undefined && byCode.json.count === 3, JSON.stringify({ b: byCode.json.base_station, n: byCode.json.count }));
      const list = await get('/api/v1/base-stations');
      const hill = (list.json.base_stations || []).find(b => b.name === 'Hill Base');
      check('base-stations lists each base once by name, with its receivers and where it stands',
        list.status === 200 && list.json.count === 2 && hill && hill.receivers.length === 2 && hill.receivers[0].receiver === RX
        && Date.parse(hill.last_seen_at) === NOW - min && list.json.base_stations.find(b => b.name === 'Other Base').station_id === ELPRO.id,
        JSON.stringify(list.json.base_stations));
      check('…and nothing but names, codes, the station and when seen',
        (list.json.base_stations || []).every(b => Object.keys(b).every(k => ['name', 'station_id', 'last_seen_at', 'receivers'].includes(k))
          && b.receivers.every(r => Object.keys(r).every(k => ['receiver', 'last_seen_at'].includes(k)))));
      const rawNamed = await get(`/api/v1/stations/${ELPRO.id}/readings?resolution=raw&from=${encodeURIComponent(iso(NOW - 6 * hour))}`);
      check('a station\'s raw readings name the base station each came in at',
        (rawNamed.json.rows || []).find(x => x.value_raw === 301).base_station === 'Hill Base'
        && (rawNamed.json.rows || []).find(x => x.value_raw === 302).base_station === 'Other Base');
      T.base_station_name.length = 0;
      api.resetApiState();
      const { base_station_name: _notYet, ...before } = COLUMNS;
      const real = globalThis.fetch;
      const old = new PostgrestStub({ base: api.SUPABASE_REST_URL, columns: before, tables: T });
      globalThis.fetch = (input, init) => old.fetch(input, init);
      try {
        const w = await get('/api/v1/readings/heard?receiver=rpi-0a0b0c0d');
        check('before 0115 is applied the codes still answer, with no names', w.status === 200 && w.json.count === 3
          && w.json.base_station === undefined && w.json.readings.every(x => x.base_station === undefined), `${w.status} ${w.json.detail || ''}`);
        const l = await get('/api/v1/base-stations');
        check('…and the list is empty rather than an error', l.status === 200 && l.json.count === 0, `${l.status}`);
      } finally { globalThis.fetch = real; api.resetApiState(); }
    }
    const r = await get('/api/v1/readings/heard?receiver=rpi-0a0b0c0d');
    const vals = (r.json.readings || []).map(x => x.value_raw);
    check('readings/heard: a receiver\'s readings in arrival order — first, counted as a copy, and a copy that landed late — and nobody else\'s',
      r.status === 200 && JSON.stringify(vals) === '[304,301,302]', `${r.status} ${JSON.stringify(vals)} ${r.json.detail || ''}`);
    const [late, first, copy] = r.json.readings || [];
    check('…each says how it was heard, by which of the receiver\'s paths, and names its station',
      first && first.heard === 'first' && first.via[0] === `${RX}-sdr1-152.400` && first.station_id === ELPRO.id && first.station_name === ELPRO.name
      && copy.heard === 'copy' && copy.via[0] === `${RX}-sdr2-151.5375` && copy.path === OTHER && copy.dup_count === 1
      && late.heard === 'copy' && Date.parse(late.last_copy_at) === NOW - 14 * min,
      JSON.stringify(r.json.readings));
    check('…the signal only where this receiver\'s copy was the one stored', first && first.snr_db === 14.5 && copy.snr_db === undefined);
    check('…and where to go on from: nothing more now, next_since at the call\'s end',
      r.json.more === false && r.json.next_since === r.json.until && r.json.receiver === 'rpi-0a0b0c0d'
      && new URL(r.json.next).searchParams.get('since') === r.json.next_since && new URL(r.json.next).searchParams.get('receiver') === 'rpi-0a0b0c0d',
      JSON.stringify({ more: r.json.more, next: r.json.next, until: r.json.until }));
    const again = await get(new URL(r.json.next).pathname + new URL(r.json.next).search);
    check('…and the next call starts after it: nothing twice', again.status === 200 && again.json.count === 0, JSON.stringify(again.json.readings));
    const whole = await get('/api/v1/readings/heard?receiver=' + encodeURIComponent(RX) + '&since=' + encodeURIComponent(iso(NOW - 30 * min)));
    check('…a since further back takes the earlier reading too, the receiver named whole',
      JSON.stringify(whole.json.readings.map(x => x.value_raw)) === '[305,304,301,302]', JSON.stringify(whole.json.readings.map(x => x.value_raw)));
    const one = await get('/api/v1/readings/heard?receiver=rpi-0a0b0c0d&limit=1');
    check('…limit=1: the late copy and one new reading, more to come, and next_since past what was given',
      JSON.stringify(one.json.readings.map(x => x.value_raw)) === '[304,301]' && one.json.more === true
      && one.json.next_since === iso(NOW - 10 * min).replace('Z', '000Z'), JSON.stringify({ v: one.json.readings.map(x => x.value_raw), n: one.json.next_since }));
    const two = await get(new URL(one.json.next).pathname + new URL(one.json.next).search);
    check('…and following it gives the rest, once', JSON.stringify(two.json.readings.map(x => x.value_raw)) === '[302]'
      && two.json.more === false, JSON.stringify(two.json.readings.map(x => x.value_raw)));
    const reads = stub.requests.filter(q => /\/reading\?/.test(q.url)).pop();
    check('…read off the arrival-order index: bounded both ways on received_at, in its order',
      reads && (decodeURIComponent(reads.url).match(/received_at=(gt|lte)\./g) || []).length === 2
      && /order=received_at\.asc,addr\.asc,reading_ts\.asc,value_raw\.asc/.test(decodeURIComponent(reads.url)), reads && reads.url);
    for (const [q, why] of [['', 'no receiver'], ['?receiver=a', 'a one-letter receiver'], ['?receiver=rpi*', 'a wildcard'],
      ['?receiver=rpi-0a0b0c0d&since=' + iso(NOW - 8 * 24 * hour), 'a since over a week back'],
      ['?receiver=rpi-0a0b0c0d&since=' + iso(NOW + hour), 'a since in the future'], ['?receiver=rpi-0a0b0c0d&offset=3', 'a parameter it does not take']]) {
      const b = await get('/api/v1/readings/heard' + q);
      check(`…400 for ${why}`, b.status === 400, `${b.status}`);
    }
    const none = await get('/api/v1/readings/heard?receiver=rpi-nobody');
    check('…a receiver nothing came by: an empty answer that says how a receiver is named',
      none.status === 200 && none.json.count === 0 && none.json.notes.some(n => /base-stations/.test(n)));
    const raw = await get(`/api/v1/stations/${ELPRO.id}/readings?resolution=raw&from=${encodeURIComponent(iso(NOW - 6 * hour))}`);
    const withCopy = (raw.json.rows || []).find(x => x.value_raw === 302);
    check('a station\'s raw readings carry their later copies\' paths', withCopy && JSON.stringify(withCopy.copy_paths) === JSON.stringify([`${RX}-sdr2-151.5375`])
      && (raw.json.rows || []).find(x => x.value_raw === 301).copy_paths === undefined, JSON.stringify(withCopy));
  } finally {
    for (const r of added) T.reading.splice(T.reading.indexOf(r), 1);
    api.resetApiState();
  }
}

// ── A station's receptions (/stations/{id}/receptions, 0116) ─────────────────
// Every copy the fixed base stations heard of a station's addresses, each put
// down to what sent it: the station itself, the repeater whose carrier that
// stick found that day, unexplained, not measured — and an ALERT2 message by
// its path. A repeater's own call lists the addresses it passes, and says
// which it was heard relaying.
{
  api.resetApiState();
  // A repeater (not a base) that passes an address only one other station holds.
  const holdersOf = new Map();
  for (const s of live) for (const x of s.sensors || []) {
    if (x.alert_id == null) continue;
    if (!holdersOf.has(x.alert_id)) holdersOf.set(x.alert_id, new Set());
    holdersOf.get(x.alert_id).add(s.id);
  }
  let REP = null, FIELD = null, A = null;
  for (const r of live) {
    if (!(r.roles || []).includes('repeater') || (r.roles || []).includes('base') || !r.repeater) continue;
    const win = rp.openWindows([...(r.repeater.pass_ranges || []).map(p => ({ kind: 'pass', lo: p.low, hi: p.high })),
      ...(r.repeater.exclusions || []).map(p => ({ kind: 'exclusion', lo: p.low, hi: p.high }))]);
    if (win.length !== 1 || win[0][1] - win[0][0] > 10) continue;
    const a = [...holdersOf.keys()].find(k => k >= win[0][0] && k <= win[0][1] && holdersOf.get(k).size === 1 && !holdersOf.get(k).has(r.id));
    if (a != null) { REP = r; A = a; FIELD = live.find(s => s.id === [...holdersOf.get(a)][0]); break; }
  }
  check('the receptions fixtures exist in stations.json: a repeater passing an address one field station holds', REP && FIELD && A != null,
    `${REP && REP.id} ${A} ${FIELD && FIELD.id}`);

  const min = 60000;
  const P1 = 'serial-monitor/rpi-0a0b0c0d-sdr1-151.525';
  const OTHER_P = 'serial-monitor/rpi-ffff0000-sdr1';
  const t0 = NOW - 2 * hour;
  const today = day(t0);
  // ALERT2 for the check of a path: the field station sends as 7001, through the repeater as 7002.
  const a2Field = 7001, a2Rep = 7002;
  const setA2 = (sid, v) => {
    T.station.find(s => s.id === sid).alert2_station_id = v;
    T.station_json.find(s => s.id === sid).doc = { ...T.station_json.find(s => s.id === sid).doc, alert2_station_id: v };
  };
  const reception = (id, at, extra) => ({ id, heard_at: iso(at), base_station: 'Hill Base', receiver: 'serial-monitor/rpi-0a0b0c0d', path: P1,
    protocol: 'alert', alert_id: A, value_raw: 100 + id, ok: true, fault: null, copy: false, a2_source: null, a2_path: null,
    freq_mhz: 151.525, level_dbfs: -40, rssi_dbm: null, snr_db: 20 - id, cfo_hz: null, cfo_split: false, fmt: 'ABF', ...extra });
  const rows = [
    reception(1, t0, { cfo_hz: 100 }),                                  // its own carrier: the station
    reception(2, t0 + 1500, { cfo_hz: 520, copy: true }),               // on the repeater's: relayed
    reception(3, t0 + 3000, { cfo_hz: 900, copy: true }),               // a copy on nobody's carrier: unexplained
    reception(4, t0 + 60000, { cfo_hz: null }),                         // no carrier measured
    reception(5, t0 + 90000, { alert_id: 1, cfo_hz: 100 }),             // someone else's address: not listed
    reception(6, t0 + 120000, { base_station: 'Other Base', receiver: 'serial-monitor/rpi-ffff0000', path: OTHER_P, cfo_hz: 515 }),
    reception(7, t0 + 150000, { protocol: 'alert2', alert_id: null, a2_source: a2Field, a2_path: [a2Rep], cfo_hz: 30, copy: true }),
    reception(8, t0 + 151000, { protocol: 'alert2', alert_id: null, a2_source: a2Field, a2_path: [], cfo_hz: 60 }),
  ];
  const carriers = [
    { day: today, base_station: 'Hill Base', receiver: 'serial-monitor/rpi-0a0b0c0d', path: P1, station_id: REP.id, centre_hz: 515, addresses: 6 },
  ];
  const NAMES = [
    { name: 'Hill Base', receiver: 'serial-monitor/rpi-0a0b0c0d', station_id: null, last_seen_at: iso(NOW - min) },
    { name: 'Other Base', receiver: 'serial-monitor/rpi-ffff0000', station_id: null, last_seen_at: iso(NOW - min) },
  ];
  T.reception_public.push(...rows);
  T.repeater_carrier_public.push(...carriers);
  T.base_station_name.push(...NAMES);
  setA2(FIELD.id, a2Field); setA2(REP.id, a2Rep);
  const since = encodeURIComponent(iso(t0 - 10 * min));
  try {
    stub.requests = [];
    const r = await get(`/api/v1/stations/${FIELD.id}/receptions?since=${since}`);
    const by = Object.fromEntries((r.json.receptions || []).map(x => [x.value_raw, x]));
    check('receptions: a station\'s copies, oldest first, someone else\'s address left out',
      r.status === 200 && JSON.stringify((r.json.receptions || []).map(x => x.value_raw)) === '[101,102,103,104,106,107,108]',
      JSON.stringify(r.json).slice(0, 400));
    check('…a burst on its own carrier is the station\'s, a copy on the repeater\'s carrier the repeater\'s',
      by[101] && by[101].sent_by.how === 'station' && by[101].sent_by.station_id === FIELD.id
      && by[102] && by[102].sent_by.how === 'repeater' && by[102].sent_by.station_id === REP.id && by[102].sent_by.carrier_hz === 515,
      JSON.stringify([by[101] && by[101].sent_by, by[102] && by[102].sent_by]));
    check('…a copy on nobody\'s carrier is unexplained, a burst with no offset not measured',
      by[103] && by[103].sent_by.how === 'unexplained' && by[104] && by[104].sent_by.how === 'not_measured');
    check('…the carrier is that stick\'s: another base station\'s burst near it is still the station\'s',
      by[106] && by[106].sent_by.how === 'station' && by[106].base_station === 'Other Base');
    check('…an ALERT2 message goes to the last repeater on its path, or its source when the path is empty',
      by[107] && by[107].sent_by.how === 'repeater' && by[107].sent_by.station_id === REP.id && by[107].sent_by.alert2_id === a2Rep
      && by[108] && by[108].sent_by.how === 'station' && by[108].sent_by.station_id === FIELD.id,
      JSON.stringify([by[107] && by[107].sent_by, by[108] && by[108].sent_by]));
    check('…each with its signal, and never a position, payload or token',
      by[101].snr_db === 19 && by[101].freq_mhz === 151.525 && by[101].cfo_hz === 100 && by[101].base_station === 'Hill Base'
      && !/"(lat|lon|accuracy_m|speed_mps|heading_deg|payload_hex|ingest_token_id|point_id)"/.test(r.text));
    const fromView = stub.requests.filter(q => q.url.includes('/reception_public?'));
    const u = fromView[0] && new URL(fromView[0].url);
    check('…read from the public view, bounded by heard_at both ways and filtered by address in the database',
      fromView.length === 1 && u.searchParams.getAll('heard_at').length === 2 && /^gte\./.test(u.searchParams.getAll('heard_at')[0])
      && /^lt\./.test(u.searchParams.getAll('heard_at')[1]) && /alert_id/.test(u.searchParams.get('or') || ''),
      fromView.map(q => q.url).join(' '));
    check('…and summed up by sender and base station',
      r.json.summary && r.json.summary.by_sender.some(s => s.how === 'repeater' && s.station_id === REP.id && s.receptions === 2)
      && r.json.summary.by_base_station.some(b => b.base_station === 'Other Base' && b.receptions === 1));

    const rr = await get(`/api/v1/stations/${REP.id}/receptions?since=${since}`);
    const relayed = rr.json.summary && rr.json.summary.relayed_by_this_station;
    check('a repeater\'s receptions take in the addresses it passes, and say which it was heard relaying',
      rr.status === 200 && rr.json.looked_for && rr.json.looked_for.passes && rr.json.receptions.some(x => x.value_raw === 101)
      && rr.json.receptions.filter(x => x.relayed_by_this_station).map(x => x.value_raw).join() === '102,107'
      && relayed && relayed.some(v => v.alert_id === A && v.station_id === FIELD.id && v.receptions === 1),
      JSON.stringify(rr.json.summary));

    const at = await get(`/api/v1/stations/${FIELD.id}/receptions?at=${encodeURIComponent(iso(t0 + 1000))}`);
    check('at= gives one reading\'s copies, a few seconds either side',
      at.status === 200 && JSON.stringify(at.json.receptions.map(x => x.value_raw)) === '[101,102,103]', JSON.stringify(at.json).slice(0, 300));
    const one = await get(`/api/v1/stations/${FIELD.id}/receptions?since=${since}&limit=1`);
    check('limit pages: more, and next carries the window and the offset',
      one.json.count === 1 && one.json.more === true && /offset=1/.test(one.json.next) && /until=/.test(one.json.next));
    const hill = await get(`/api/v1/stations/${FIELD.id}/receptions?since=${since}&base_station=hill%20base`);
    check('base_station takes a base station\'s name, whatever the capitals',
      hill.status === 200 && hill.json.base_station === 'Hill Base' && hill.json.receptions.every(x => x.base_station === 'Hill Base')
      && hill.json.receptions.length === 6);

    const wide = await get(`/api/v1/stations/${FIELD.id}/receptions?since=${encodeURIComponent(iso(NOW - 10 * hour))}&until=${encodeURIComponent(iso(NOW))}`);
    check(`a window over ${api.LIMITS.receptionsWindowHours} hours is refused`, wide.status === 400 && /at most/.test(wide.json.detail));
    const old = await get(`/api/v1/stations/${FIELD.id}/receptions?since=${encodeURIComponent(iso(NOW - 4 * 24 * hour))}`);
    check(`a start more than ${api.LIMITS.receptionsSinceMaxDays} days back is refused, pointing at the readings`, old.status === 400 && /readings/.test(old.json.detail));
    const both = await get(`/api/v1/stations/${FIELD.id}/receptions?at=${encodeURIComponent(iso(t0))}&since=${since}`);
    check('at with since is refused', both.status === 400);
    const nobody = await get(`/api/v1/stations/${FIELD.id}/receptions?base_station=Nowhere`);
    check('an unknown base station is refused, listing the names', nobody.status === 400 && /Hill Base/.test(nobody.json.detail));
    const unknown = await get(`/api/v1/stations/${FIELD.id}/receptions?lat=1`);
    check('an unknown parameter is refused', unknown.status === 400);
  } finally {
    for (const x of rows) T.reception_public.splice(T.reception_public.indexOf(x), 1);
    for (const x of carriers) T.repeater_carrier_public.splice(T.repeater_carrier_public.indexOf(x), 1);
    for (const x of NAMES) T.base_station_name.splice(T.base_station_name.indexOf(x), 1);
    setA2(FIELD.id, null); setA2(REP.id, null);
    api.resetApiState();
  }
}

{
  check('the database proxy still maps its paths', dbProxyTarget('/api/db/rest/v1/app_meta', '?select=value')
    === 'https://jjprlritvhdqpvphfrnu.supabase.co/rest/v1/app_meta?select=value');
  const session = await send('/api/session');
  check('GET /api/session is still 405 "POST only"', session.status === 405 && session.json.error === 'POST only');
  const sessionPost = await send('/api/session', { method: 'POST' });
  check('POST /api/session without its secrets is still 503', sessionPost.status === 503 && /SUPABASE_SECRET_KEY/.test(sessionPost.json.error));
  const nothing = await send('/api/elsewhere');
  check('any other path is still a plain 404', nothing.status === 404 && nothing.text === 'Not found');
  check('the API only claims its own paths', api.isApiPath('/api/v1') && api.isApiPath('/api/v1/stations') && api.isApiPath('/api/mcp')
    && !api.isApiPath('/api/v10') && !api.isApiPath('/api/mcpx') && !api.isApiPath('/api/db/rest/v1') && !api.isApiPath('/api/session'));
  stub.requests = [];
  const proxied = await send('/api/db/rest/v1/app_meta?select=value', { headers: { apikey: 'k', 'Accept-Profile': 'meganet', Authorization: 'Bearer user-token' } });
  check('the proxy still forwards the caller\'s own token (that is its job, and not the API\'s)', proxied.status === 200
    && stub.requests[0] && stub.requests[0].headers.authorization === 'Bearer user-token');
}

// ── Verdict ──────────────────────────────────────────────────────────────────

console.log('');
const bad = results.filter(r => !r.ok);
if (VERBOSE) console.log('');
if (bad.length) {
  console.log(`FAIL — ${bad.length} of ${results.length} check(s) failed.\n`);
  console.log('  The agent API is a public door with no identity in front of it: a check that');
  console.log('  fails here is either a query the database will refuse, a limit that no longer');
  console.log('  holds, or — worst — something read or forwarded that should not be.\n');
  process.exit(1);
}
console.log(`PASS — ${results.length} checks: every route and tool answers in shape, reads only public relations with the publishable key, and holds its limits.`);
