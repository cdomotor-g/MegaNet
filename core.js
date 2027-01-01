// MegaNet — core.js
//
// The bottom of the app.js lineage (#129 M1 / #132). Everything the feature
// modules reach *backwards* for, gathered into one file so that nothing else
// has to. Load order is the contract and it is set in index.html:
//
//   leaflet → maps-data.js → core.js → …modules… → init.js
//
// Nothing above this file may be assumed; nothing below it may be depended on
// at load time. Concretely, that means core.js never calls into a tab module —
// if you find yourself wanting to, the thing you want probably belongs here.
//
//   TABS, TAB_LIST      the left-hand nav, and the only description of it
//   HELP                per-tab help panel copy
//   APP_VERSION         read from this file's own ?v= — so keep the stamp on it
//   GITHUB_REPO, GITHUB_* , ARRO_*, AUTH_URL, DB_*   endpoints and identifiers
//   recordError, _errorLog                           uncaught-error ring buffer
//   state                                            every mutable thing there is
//   esc, escAttr, csvEscape, netName, pFloat, pInt, parseRangeLines, slug, dlText
//   KM_PER_DEG_LAT, kmPerDegLon, bearingDeg, destPoint, fmtKm, acmaHaversineKm
//   ACMA_MECH           interference-mechanism labels and colours
//   stationSensors, buildSensorIndex, buildArroUrl   ALERT address ↔ sensor lookup
//   registerTabTeardown, runTabTeardowns, registerLiveMap, liveMaps, removeMap
//                       the module registries (#142) and the one correct way to
//                       take a Leaflet map down (#143)
//
// The last three groups are the six helpers #129 found misfiled — each defined
// inside one feature and read by five to seven others. They live here now
// precisely so that the tab modules can be moved out in any order (#133–#135)
// without one of them having to load before another.
//
// This file is also the only sensible home for the Leaflet canvas guard at the
// bottom, which has to be installed before the first L.map() call.

// ── Constants ─────────────────────────────────────────────────────────────────

// The left-hand nav, and the only description of it. Each tab carries an icon
// because the nav collapses to an icon rail, and a set of `find` words because
// twenty tabs is past the point where a rail of icons — or a column of labels
// — is something you scan.
//
// ── November 2026: 62 tabs became 42, in 10 groups ───────────────────────────
//
// The owner asked for the tools to be rationalised. Where several tabs did one
// job between them, they are one tab now and each old tab is a **view** of it:
// listed in its host's `parts`, keeping its own id, address, HELP entry, Site
// Map card and teardown, and reached through the row of view buttons across
// the top of the page (viewStripHtml, app.js) rather than through the bar. The
// find box and Ctrl+K score a view on its own words and open it. Offline &
// Install and Views are `bar: false`: reached from the banner's 📲 and the
// Theme & layout menu. The history below is how the groups came to be before
// that; the groups now are the ten in TABS.
//
// ── The grouping, and where it comes from (#108) ─────────────────────────────
//
// Three groups held these tabs until #108, and one of the three held eight of
// them: RF Environment, RF Changes, the Workbench, the Bit Flipper, Network
// View, ALERT Packets, ALERT2 and the Serial Monitor, under "Radio
// investigation". The heading was defensible — all eight are radio work — but a
// group you have to read end to end to use is a list, not a grouping, and by
// then a second group had quietly grown to seven.
//
// What settled it was not taste. `HELP[id].related` is this app's own statement,
// written a tab at a time and never with the sidebar in mind, of which tabs
// belong beside which. Read as a graph it does not describe three groups:
//
//   * The eight-tab group is two clusters with nothing mutual between them.
//     rf ↔ rfchanges ↔ workbench is a closed triangle. bitflipper ↔ network,
//     bitflipper ↔ packets, packets ↔ alert2, packets ↔ serial and alert2 ↔
//     serial are a second one. The *only* edges between the halves are
//     workbench → bitflipper and network → workbench, and both are one-way —
//     neither cluster claims the other back. That is two groups being described
//     as one.
//   * The seven-tab group is likewise two closed triangles — arro ↔ arrodata ↔
//     field, and inspections ↔ maintenance ↔ history — with *no* edge of any
//     kind between them. Reading a sensor trace and filling in a paper form had
//     been filed together on the strength of the word "data".
//   * Export is the one tab that moved further than its neighbours. Its
//     `related` entries are Network-group tabs, passranges ↔ export mutual
//     among them, and what it builds is scoped by the radio networks ticked on
//     its own left rail. It was under "Data & admin" and it belongs with the
//     network it exports.
//
// So: five groups, largest of them six tabs, each one a cluster the help text
// had already drawn. Group order runs outward from the file you loaded — what
// is out there, what is interfering with it, what it actually transmitted, what
// the sensors said, and what we did about it on site.
//
// ── Three tabs said "network" and meant three things ─────────────────────────
//
// "Network Maps" is not about networks: it browses the bundled Radio-path PDF
// map sheets, so it is **Radio Path Maps**. "Network View" is not about networks
// either: it draws ALERT addresses as nodes and bit-flip ghosting between them
// as edges — README §16 already calls it the ghosting knowledge graph — so it is
// the **Ghosting Graph**. Both old labels survive as `find` words — spelled as
// the two words they were, because the find box matches from the start of a
// word and `networkview` would only ever be reached by typing it as one — so
// the rename does not strand anyone who learnt the tab under its old name. Tab
// *ids* are untouched: they key HELP, renderMain(), the teardown registry and
// everything in localStorage.
//
// The third of the three, "Networks", is gone entirely. It was a read-only
// listing of the named radio-network clusters and the catchment vocabulary, and
// every number on it is already on a tab somebody is on anyway: the network
// each station belongs to is on its card and in the Stations filter pane, and
// the ticks that scope an export now live on the Radio Mobile Files tab's own rail. A tab
// that repeats what is elsewhere still costs a row in the nav and a stop for
// every keyboard user walking it, so it was removed rather than kept for
// symmetry. `networks` as a *word* is not gone — it is a find term on the
// Stations and Export tabs, which is where the answer now is.
//
// ── `find`: the words nobody would think to look under the label ─────────────
//
// The jump box matches against the label, the group heading and these, so the
// list here is deliberately not a restatement of the label. It holds the words
// somebody would actually type — the job ("packet decoder", "com port"), the
// artefact ("csv", "pdf"), the vendor ("contrail", "elpro"), and the old name of
// anything renamed. Anything a person has called a tab out loud belongs here.
//
// ── Start here: the one group that is not part of the work ───────────────────
//
// The Site Map (site-map.js) is a guide to the other tabs, for somebody who has
// not met them yet: so it goes first, above the six groups the work runs
// through, under a heading that says what to do with it. Its find words are the
// ones a lost person types — "guide", "help", "what does each tab do" — and
// deliberately none that another tab owns: "user" and "new" would tie with
// Admin's users and RF Changes' new licences, and the tie goes to the first
// group, which is this one.
//
// 📲 Offline & Install (offline-tab.js) is the other thing done before the
// work rather than as part of it: getting a phone or laptop ready for a site
// with no signal, and putting Flood-Net on its home screen. Its find words
// are the ones somebody setting a device up types — "install", "home screen",
// "flight mode", "no signal" — and "offline", which Station Health also
// answers to for a station gone quiet: both are listed, this one first.
//
// 🎓 Radio Propagation (propagation.js) was the third, and has moved to the
// Knowledge base group with the other lessons: a lesson, not a tool — how a
// reading travels from a gauge to a base, with drawings that move. Its find
// words are the ideas it teaches ("fresnel", "multipath", "capture effect",
// "ghost") and the words somebody wanting a lesson types ("learn", "how radio
// works"). None of a lesson's may start with "the" (nav.mjs holds that no tab
// answers to it), and none is "signal", "mobile", "network", "mount" or
// "decode": a lesson that tied with the tab a probe in nav.mjs or palette.mjs
// is asking for must not be the answer.
const TABS = [
  // Before the work. 🗂️ Guide is the Site Map, 📇 Capabilities and 🎬 Videos
  // as one tab with three views: all three answer "what can Flood-Net do, and
  // where is it?" (November 2026). 📲 Offline & Install and 🎛️ Views are done
  // once per device rather than visited, so they are out of the bar
  // (`bar: false`): Offline & Install is the 📲 button in the banner, and Views
  // is opened from the Theme & layout menu. Both are still tabs — an address,
  // the find box, Ctrl+K and the Site Map all reach them.
  { group: 'Start here', tabs: [
    { id: 'home', label: 'Home', icon: '🏠',
      find: 'front page start launcher dashboard tiles shortcuts most used everything all tools at a glance network now overview' },
    { id: 'sitemap', label: 'Guide', icon: '🗂️', view: 'Site Map',
      find: 'guide overview tour index directory contents orientation beginner introduction getting started help what does each every tab do explained site map',
      parts: [
        { id: 'capabilities', label: 'Capabilities', icon: '📇', view: 'Capabilities',
          find: 'capability capabilities features feature list functions functionality abilities possible catalogue catalog inventory layers overlays outside external sources datasets feeds admin only' },
        { id: 'videos', label: 'Videos', icon: '🎬', view: 'Videos',
          find: 'video videos watch welcome tutorial tutorials explainer explainers walkthrough demo demonstration presentation meeting room projector clicker full screen animation animated' }
      ] },
    { id: 'offline', label: 'Offline & Install', icon: '📲', bar: false,
      find: 'offline no signal no reception flight mode airplane mode install app add to home screen homescreen icon pwa progressive web app phone tablet saved cache ready set up device update new version' },
    { id: 'views', label: 'Views', icon: '🎛️', bar: false,
      find: 'layout customise customize personalise personalize arrange rearrange reorder order hide hidden show sidebar left bar menu preset presets simple field fewer declutter favourites favorites my own group groups rename drag drop choose pick switch' },
  ] },
  // The stations themselves and what each repeater passes on. ⏳ Repeater
  // Delays is a view of 🔁 Repeaters: a delay is a setting of a repeater.
  { group: 'Stations & networks', tabs: [
    { id: 'stations', label: 'Stations', icon: '📍',
      find: 'sites list map filters networks repeaters draw measure terrain elevation profile photos editor digital twin 3d lidar blender glb site features ancillary pits outlets geojson relocate relocation move station new site best repeater which repeater better path rain gauge exposure canopy trees buildings shed latency data age stale freshness message animation pulse flash landing live snr signal strength noise signal bars' },
    { id: 'passranges', label: 'ALERT IDs', icon: '🔗',
      find: 'pass ranges pass range alert id ids alertids hop chain orphans gaps alertid address window coverage base allocate allocation reserve set aside spare unused free addresses fullness full blocks address space grid new id' },
    // 🧪 Path Test: the Path test planner and its Send from the radio panel
    // (alert-test.js, alert-send.js). It sat as a card at the head of ALERT
    // IDs until 18 Dec 2026, when the owner asked for a tab of its own; ALERT
    // IDs keeps a button to it, and its find words keep the planner's name.
    { id: 'pathtest', label: 'Path Test', icon: '🧪',
      find: 'path test planner test path repeater test addresses test address one id stepped ids fade margin attenuator attenuation send from the radio quansheng uv-k5 uv-k1 test burst transmit did it arrive check flood-net field test safe address' },
    { id: 'repeaters', label: 'Repeaters', icon: '🔁', view: 'Repeaters',
      find: 'repeater repeaters by repeater relay relays relaying really heard on air links between neighbours neighbors which stations carries carried passes on station number stn sort expand',
      parts: [
        { id: 'repdelays', label: 'Repeater Delays', icon: '⏳', view: 'Delays',
          find: 'repeater delay delays stagger staggered staggering wait milliseconds ms timing simultaneous same time retransmit re-transmit relay copies on top overlap plan programme program setting settings recommend recommended suggestion' }
      ] },
    // 💧 Rivers & Catchments: where the rivers the stations stand on go, how
    // big their basins are and how long a flood takes from gauge to gauge.
    // Filed here rather than with the lessons because every gauge on it opens
    // on the Stations tab, and the Learn groups are radio and Mallee
    // HydroTech's field practice.
    { id: 'rivers', label: 'Rivers & Catchments', icon: '💧',
      find: 'rivers creeks catchments drainage basins tributary tributaries flows into feeds which river mouth upstream downstream travel times flood wave how long does a flood take gauge to gauge transit subway schematic straightened river diagram size compare bigger area km2 length longest murray darling raindrop where does rain go flood history floods on record biggest floods quiz learn geography' },
  ] },
  // The network on paper and in files: the bundled radio-path PDFs, sheets
  // made to order, and the CSVs Radio Mobile reads. 📤 was "Export", which the
  // banner's ⤓ Export button (a different thing) also says; "export" stays a
  // find word so the old name still lands here.
  { group: 'Maps & files', tabs: [
    { id: 'maps', label: 'Radio Path Maps', icon: '🗺️',
      find: 'network maps navigator pdf printed sheets radio path basin catchment region queensland' },
    { id: 'mapgen', label: 'Map Generator', icon: '🖨️',
      find: 'print paper a4 svg laser cut engrave k40 whisperer contour elevation layers billet plate title block scale bar graticule sheet' },
    { id: 'export', label: 'Radio Mobile Files', icon: '📤',
      find: 'csv radio mobile networks clusters download stations.json backup escape hatch data source export' },
  ] },
  // Interference and ALERT were one subject in two groups: what is on the
  // air, who is stepping on it, and what was actually sent. Merged tabs, each
  // one bar entry with views across its top: 📶 the ACMA register now and
  // what changed in it; 📡 every burst traced to its sender — on a map, as
  // routes, and as the corrupted copies put down to a repeater; 🔀 one
  // address's bit-flip variants and the whole network's ghosting; 📦 one
  // decoder for ALERT, ERT-A2 serial and HFEM, with a box that works out which
  // a pasted message is.
  { group: 'Radio & signals', tabs: [
    { id: 'rf', label: 'Nearby Transmitters', icon: '📶', view: 'RF Environment',
      find: 'acma licensed transmitters spectrum frequency carrier register nearby candidates strip plot rf environment',
      parts: [
        { id: 'rfchanges', label: 'RF Changes', icon: '📈', view: 'RF Changes',
          find: 'acma register history new licences appeared changed timeline diff when' }
      ] },
    { id: 'workbench', label: 'Interference Workbench', icon: '🔬',
      find: 'case hypotheses scoring evidence checklist acma complaint site visit share' },
    { id: 'reception', label: 'Signal Sources', icon: '📡', view: 'Reception Map',
      find: 'where signals come from reception map drive survey site survey candidate repeater base station site signal strength rssi coverage gps vehicle bad packets bit flip repeater triangulate where heard receptions',
      parts: [
        { id: 'signalroutes', label: 'Signal Routes', icon: '🛤️', view: 'Signal Routes',
          find: 'routes route came in from where which repeater relayed relay relays carrier offset fingerprint heard via direct hop hops path paths pass range record off record unexplained copies concentrator concentration alert2 legacy binary iflows enhanced ascii format formats protocol protocols sankey flow diagram' },
        { id: 'flipsources', label: 'Bit-Flip Sources', icon: '🔎', view: 'Bit-Flip Sources',
          find: 'bit flip source sources corrupted corruption repeater suspect carrier fingerprint drift who culprit blame interference rate' }
      ] },
    { id: 'bitflipper', label: 'Bit Flipper', icon: '🔀', view: 'Bit Flipper',
      find: 'flip alert address addresses ghosting variants corruption decimal cross-reference',
      parts: [
        { id: 'network', label: 'Ghosting Graph', icon: '🧬', view: 'Ghosting Graph',
          find: 'network view knowledge graph force layout nodes edges addresses collisions' }
      ] },
    { id: 'packets', label: 'Decoder', icon: '📦', view: 'ALERT Packets',
      find: 'alert packets decoder decode encoder encode erts message frame crc check bits hex payload spec paste anything auto detect which format',
      parts: [
        { id: 'alert2', label: 'ALERT2 / ERT-A2', icon: '🛰️', view: 'ALERT2 / ERT-A2',
          find: 'erta2 elpro decode ports capture sample putty log watch follow drop' },
        { id: 'hfem', label: 'HFEM Messages', icon: '🌊', view: 'HFEM Messages',
          find: 'hydro field event message bom bureau meteorology decode paste site sensor scheme timestamp maintenance builder logger' }
      ] },
    { id: 'serial', label: 'Serial Monitor', icon: '🔌', needs: 'serial',
      find: 'com port web serial live stream terminal baud log quansheng radio uv-k5 rtl-sdr sdr usb dongle spectrum waterfall off air putty log file follow tail erta2 ert-a2 elpro alert2' },
  ] },
  // The readings themselves. 📊 Charts is Plots and Field Data — the same
  // chart and filter, fed from an ARRO export or from Flood-Net's own data —
  // and 🚀 the ARRO Launcher, kept whole as a view: its pasted-URL box is how
  // somebody knocked out of ARRO's administrator mode gets back to the page
  // they were on. 📻 was "Telemetry", which said nothing about what it charts.
  { group: 'Data', tabs: [
    { id: 'arrodata', label: 'Charts', icon: '📊', view: 'ARRO export',
      find: 'arro data csv telemetry file chart plot graph sensor continuity 3-5-7 filter noise drop demo draw line function fit curve regression trend ruler slope plots',
      parts: [
        { id: 'field', label: 'Field Data', icon: '🌡️', view: 'Flood-Net readings',
          find: 'readings telemetry datastore sensors chart plot window rainfall level quality' },
        { id: 'arro', label: 'ARRO Launcher', icon: '🚀', view: 'Open in ARRO',
          find: 'contrail telemetry open station site raw id jump launch arro admin administrator mode paste url link back' }
      ] },
    { id: 'msglog', label: 'Message Log', icon: '📨',
      find: 'messages telemetry arrivals incoming ingest raw log fade margin ingress base pathway follow live decode calibration value volts battery converted' },
    { id: 'telemetry', label: 'Base Station Traffic', icon: '📻',
      find: 'traffic bursts quality decoded undecoded failed broken frames shadows copies duplicates alert2 versus compare comparison channels frequencies heatmap chart builder pivot layered breakdown hourly rhythm weekly links edge weakest hears coverage redundancy noise snr telemetry' },
  ] },
  // What the readings say about the network. 🖥️ Base Stations moved here from
  // Admin: "is it checking in?" is a health question (it is still for
  // administrators; its own page says so). ⚖️ Methodology is a view of the
  // write-ups that lean on it, "How it is judged" in their strip — a seventh tab in the lessons group would have
  // broken the six-a-group ceiling nav.mjs holds.
  { group: 'Network health', tabs: [
    { id: 'health', label: 'Station Health', icon: '🚦',
      find: 'monitoring maintenance o&m faults alarms battery trend voltage solar charge missed checks check signals timed reports silent quiet offline outage schedule repeater down receiver stopped base station network health data quality corrupted copies bit flips ghosts rain gauge blocked tipped level stuck flatline register unknown address agent ai claude briefing triage',
      parts: [
        { id: 'bulletins', label: 'Network Bulletins', icon: '📺', view: 'Network Bulletins',
          find: 'network bulletin bulletins daily weekly summary animation animated news droggies presenter presenters video paused cost' }
      ] },
    { id: 'backbone', label: 'Backbone', icon: '🗼',
      find: 'state backbone repeaters faulty worst ranked ranking rank priority priorities criticality critical issues problems relaying corrupting off air dropouts dropping out meeting monthly fortnight' },
    { id: 'basestations', label: 'Base Stations', icon: '🖥️',
      find: 'ingest points receivers fleet devices heartbeat check-in checking in uptime temperature under-voltage uplink queue remote manage restart reboot update upgrade release log ssh keys login maintenance team public key' },
    { id: 'investigations', label: 'Investigations', icon: '🕵️', view: 'Write-ups',
      find: 'investigation investigations write-up write-ups writeup writeups case study studies why weird strange odd unexplained explained explanation root cause what happened what caused findings post-mortem postmortem',
      parts: [
        { id: 'methodology', label: 'Methodology', icon: '⚖️', view: 'How it is judged',
          find: 'methodology methodologies method methods how do we know how does it decide proof prove evidence rules criteria thresholds assumptions attribution attribute fingerprint approach caveats limitations blind spots documentation explainer methodology' }
      ] },
  ] },
  // Site visits and surveying, one group: the stations around you (a list,
  // or the phone held up), the jobs handed to a team, the forms and their
  // record, the photos taken and filed, and the levels.
  { group: 'Field work', tabs: [
    { id: 'nearby', label: 'Near Me', icon: '📌', view: 'Nearby',
      find: 'nearby nearest closest close by around me how far distance which station am i at gps position location list sorted next site visit walk drive arrive start inspection directions',
      parts: [
        { id: 'lookaround', label: 'Look Around', icon: '🔭', view: 'Look Around',
          find: 'ar augmented reality station finder which way direction directions nearby near me around bearing distance compass phone hold up turn facing horizon overlay sighting where is find stations' }
      ] },
    { id: 'tasks', label: 'Tasks', icon: '✅', who: 'tasks',
      find: 'task todo to-do job jobs work order orders assign assigned assignment hand out handout handed over follow up follow-up actions action items outstanding backlog due overdue team teams roster crew owner owners members sort forum scope builder' },
    { id: 'inspections', label: 'Inspections', icon: '🩺', view: 'New inspection',
      find: 'form paper sheet checklist calibration draft photo configuration',
      parts: [
        { id: 'maintenance', label: 'Site Maintenance', icon: '🧰', view: 'Council maintenance',
          find: 'council tasks form condition owner contact vegetation access' },
        { id: 'history', label: 'Inspection History', icon: '📋', view: 'Past records',
          find: 'past records read back print a4 csv timeline previous visits' }
      ] },
    { id: 'photos', label: 'Photos', icon: '📷', view: 'Library',
      find: 'pictures camera gps exif ocr overlay solocator geotag position heading upload bulk folder dropbox carousel unplaced field photos',
      parts: [
        { id: 'camera', label: 'Field Camera', icon: '📸', view: 'Take a photo',
          find: 'take photo picture shoot snap capture stamp stamped watermark solocator overlay gps coordinates position compass heading bearing accuracy elevation altitude height geotag timestamp station name suggest upload offline no signal phone' }
      ] },
    { id: 'levels', label: 'Level Survey', icon: '📏',
      find: 'levelling leveling level run height survey surveying rise and fall booking level book benchmark bm gauge zero datum ahd lgh assumed reduced level rl change point backsight foresight intermediate staff gauge boards orifice ctr cease to flow ctf misclose closure water check logger offset digital level lcd read reading ocr serial workbook excel xlsx' },
    { id: 'twopeg', label: 'Two-Peg Test', icon: '🎯',
      find: 'two peg 2-peg collimation line of sight level check instrument error tilt pegs adjust adjustment' },
  ] },
  // Things to learn rather than tools to work with, filed after the work
  // groups so a lesson's find words lose a tie to the tab a job is done on.
  // 🧪 Bit Faults is the bench and the lesson on the same fourteen faults.
  { group: 'Learn: radio & equipment', tabs: [
    { id: 'propagation', label: 'Radio Propagation', icon: '🎓',
      find: 'learn learning lesson teach tutorial education educational explainer course training basics physics how radio works waves wavefront rf propagation vhf uhf 150 mhz 151.5 wavelength frequency fresnel zone line of sight los multipath echo echoes reflection reflections bounce diffraction bending shadow hills ridge buildings silos trees foliage forest land cover fading null interference constructive destructive phase phasor collision collisions capture effect bit flip flipped bits ghost repeater delay delays timing aloha store and forward simulation 3d three dimensional animation animated earth curvature bulge horizon fade margin attenuator step attenuator path margin test steps decibel decibels dbm watts budget transmit power antenna gain unity collinear yagi dbd dbi' },
    { id: 'bitbench', label: 'Bit Faults', icon: '🧪', view: 'Bit Bench',
      find: 'binary decimal hex hexadecimal bits bit shift shifting shifted flipping systematic sandbox simulate experiment impulse lightning electric fence reflections multipath fading echo collision intermodulation intermod crystal ppm pll key-up keyup clock baud uart tone twist pre-emphasis wiring inverted reversed gray xor complement whodunnit quiz mystery pairs bit bench',
      parts: [
        { id: 'biterrors', label: 'Bit Errors', icon: '⚡', view: 'Bit Errors',
          find: 'bit errors error corrupted corrupt readings why wrong ghost ghosts cause causes symptom symptoms fingerprint diagnose diagnosis troubleshoot troubleshooting fault faults noise snr ber impulse lightning electric fence reflections multipath fading collision collisions capture aloha intermodulation intermod rusty bolt crystal ppm tcxo drift temperature pll lock key-up keyup vco clock baud uart stop bit twist pre-emphasis de-emphasis stuck wiring inverted reversed gray code crc rollover counter wrap learn lesson' }
      ] },
    { id: 'swr', label: 'SWR Meter', icon: '📟',
      find: 'swr vswr standing wave ratio power meter watt meter wattmeter watts forward reflected reverse fwd ref rev return loss mismatch reflection coefficient gamma antenna test antenna tests feeder coax coaxial cable lmr-400 rg-58 rg-213 heliax connector connectors n-type so-239 pl-259 dummy load surecom sw-102 sw102 moonraker swr-400 swr400 avair diamond comm-connect 3030 through-line directional coupler tx ant input load calibrate cal knob needle bursts peak hold water ingress loose jumper adaptor low power decibel dbm fade margin' },
    { id: 'pinouts', label: 'Pinouts', icon: '🪛',
      find: 'pinout pinouts pin pins wiring wire wires colours colors connector plug socket male female gender changer db9 db-9 de9 de-9 db25 db-25 db15 da15 d-sub dsub rs232 rs-232 rs485 rs-485 null modem straight through loopback dte dce txd rxd rts cts dtr dsr dcd mil milspec mil-spec circular terminal terminals block sdi-12 sdi12 4-20 4-20ma milliamp current loop shunt resistor 250 ohm hs40 wl3100 kisters bubbler al200x al200 al205 campbell cr300 cr310 cr1000x cs i/o maxon sd125 sd-125 ritron rf320 beam 9602n iridium sbd satcom modem ert-a2 canister ve.direct victron tipping bucket ptt continuity buzz out multimeter n-type bnc tnc sma rp-sma' },
    { id: 'a2firmware', label: 'Radio Simulators', icon: '💾', view: 'ERT-A2',
      find: 'firmware upgrade update upgrading updating flash flashing reflash ert-a2 erta2 a2 host bootloader boot loader radio application function image fi fi6015 fi2044 v23 wrap bin release g rel g 10366 9967 10848 reset button test button d1 d2 d3 d4 progress leds stick thumb drive flash drive fat32 format tera term teraterm putty hyperterminal realterm terminal menu unit diagnostic update device firmware show firmware version version versions repeater tx lockup simulator emulator console menus unit config communication i/o setup station address login engineer technician tx frequency tx power report format unit type accumulators settings configuration interactive demo',
      parts: [
        { id: 'a2config', label: 'ERT-A2 Sensor Setup', icon: '🎚️', view: 'ERT-A2 sensor setup',
          find: 'sensor setup set up configuration configure guide reference rain gauge tipping bucket tip tips 0.2mm 0.2 mm 1mm every tip every 5 tips five tips water level river level increments steps mm display scaling display units report sensitivity scaling per count digital 3 di3 analog 1 analogue 1 ai1 i/o setup show save configuration ert-a2 erta2 a2 elpro' },
        { id: 'qsim', label: 'Quansheng Path Test Simulator', icon: '📻', view: 'Quansheng path test',
          find: 'quansheng uv-k5 uvk5 uv-k1 uvk1 v3 radio handheld simulator emulator pretend demo practice path test send from the radio test burst tx transmit repeater relay heard back base station flood-net arrival fade margin power level step down low1 low5 mid high 1 w 5 w 25 w watt watts dbm attenuator attenuation link budget learn' }
      ] },
    { id: 'licensing', label: 'Radio Licensing', icon: '🪪',
      find: 'licence license licensing licences licensed unlicensed acma apparatus class spectrum point to multipoint pmp point to point ptp fixed base master remote supplementary fill-in service area 30 km thirty kilometres radius planning rali fx16 fx19 determination act legislation law legal rule rules condition conditions penalty offence eirp erp isotropic dbi dbd dbm decibel decibels watt watts power limit duty cycle burst antenna antennas yagi collinear dipole whip omni omnidirectional directional gain beamwidth front to back polarisation receiver receive listen label labelling communal frequency assignment emission designator register rrl accredited transmitter transmitters' },
  ] },
  // Practice for the fieldwork: the survey refresher and the re-tellings of
  // Mallee HydroTech's open training tools (knowledge-base.js). The two
  // walk-through days are 🏞️ Field Days, one tab with a scenario each.
  { group: 'Learn: field practice', tabs: [
    { id: 'surveyguide', label: 'How to Survey', icon: '📖',
      find: 'how to reference refresher instructions procedure steps levelling reminder booking rise fall datum benchmark two peg' },
    { id: 'kbstaff', label: 'Staff Simulator', icon: '🪧',
      find: 'staff reading levelling staff e staff e pattern crosshair central hair stadia hairs sight length dumpy heat haze shimmer wind gusts rocking rock plumb eyepiece reticle focus drill millimetre simulator' },
    { id: 'kblogbook', label: 'Survey Logbook', icon: '📓',
      find: 'logbook level book field book booking practice backsight foresight intermediate height of instrument hpc reduced level change point misclose closure arithmetic check cross-section cross section chainage weir recover missing readings' },
    { id: 'kblifecycle', label: 'Site Lifecycle', icon: '♻️',
      find: 'lifecycle site operations routine visit visit priority triage hydrometric gauging rating decommissioning decommission site selection arrival readings departure readings safety assessment risk controls flood operations high flow adcp bubbler dissolved oxygen tipping bucket rain gauge shaft encoder workflow flowchart escalate' },
    { id: 'kblevel', label: 'Field Days', icon: '🏞️', view: 'Levelling Day',
      find: 'day hydrographer levelling game walkthrough foot screws bubble e-face barcode bm01 weir cross-section close loop height of collimation sdl50 practice day policy tolerance peg spacing levelling day',
      parts: [
        { id: 'kbriver', label: 'River Visit Day', icon: '🛶', view: 'River Visit Day',
          find: 'river site visit routine visit hydrographer staff gauge gauge plate gauge board logger offset plate correction raw head gco bubbler hs40 sensor exchange calibration certificate gauging adcp adv flowtracker rating control debris departure arrival spot check discharge' }
      ] },
  ] },
  // Last, at the foot of the bar: the housekeeping, and designing the network
  // — reviewing it, planning the move to ALERT2 and its time slots.
  { group: 'Admin & planning', tabs: [
    { id: 'admin', label: 'Admin', icon: '🛠️',
      find: 'administration users accounts people roles privileges permissions groups allowlist editors sign in access database datastore data source schema load stations.json github file snapshot backup settings storage reset migration dashboard health stats statistics visitors analytics last seen online active size tables volume connections' },
    { id: 'review', label: 'Network Review', icon: '📐',
      find: 'network review design audit planning fade margin matrix radio mobile rm comparison calibration calibrate attenuator path margin measured field test redundancy two paths second path gateways repeater relocation move proposed site hops tdma alert2 frequency principles licence' },
    { id: 'a2plan', label: 'ALERT2 Transition Plan', icon: '🧭', who: 'a2plan',
      find: 'alert2 transition migration upgrade plan proposal business case management submission erta2 ert-a2 elpro 115e base station repeater backbone acquisition remediation equipment quantity cost estimate budget fte effort staff crews timeline gantt schedule duration catchment basin region scenario what if sliders network review' },
    { id: 'tdma', label: 'TDMA Planner', icon: '⏱️',
      find: 'tdma planner alert2 time slot slots frame length slot length offset schedule timing repeater field station aggregation latency capacity air time airlink buffer guard clock gps hop limit path service configuration sheet ert-a2 ind api legacy concentration aloha channel network planning transition' },
  ] },
];

// Each part knows the tab it is a view of, and the flat list holds both: an
// address, HELP, the Site Map, the teardowns and every lookup by id keep
// working for a part exactly as for a tab. Only the bar is drawn from TABS'
// own `tabs`, so a part is never a button there — its host's view strip
// (viewStripHtml, app.js) is how it is reached.
const TAB_LIST = TABS.flatMap(g => g.tabs.flatMap(t => [t, ...(t.parts || []).map(p => Object.assign(p, { partOf: t.id }))]));

// The bar entry a tab is reached through: itself, or the tab it is a view of.
function tabHost(id) {
  const t = TAB_LIST.find(x => x.id === id);
  if (!t) return null;
  return t.partOf ? TAB_LIST.find(x => x.id === t.partOf) : t;
}
// Its views, the host first: [host, …parts] — one entry for a tab with none.
function tabFamily(id) {
  const h = tabHost(id);
  return h ? [h, ...(h.parts || [])] : [];
}
// The TABS group a tab, or a view of one, is filed under.
function tabGroupOf(id) {
  const h = tabHost(id);
  return h ? TABS.find(g => g.tabs.includes(h)) || null : null;
}
// Whether the bar lists it: not a part, and not one of the tabs reached from
// the banner instead (`bar: false`).
function tabInBar(t) { return !!t && !t.partOf && t.bar !== false; }

// What a tab's own job needs from the browser (#223), for the tabs whose job is
// a device on a cable: a `needs` on the tab above names one of these. The nav
// marks such a tab where this browser lacks it — on a phone, or in Firefox or
// Safari anywhere — so the news comes before the tab is opened rather than
// after a button has been pressed; the tab's own banner says the rest.
// Asked of the browser itself, not guessed from the screen's width: a tablet
// with Chrome may have it, a desktop Firefox does not.
const TAB_NEEDS = {
  serial: {
    has: () => typeof navigator !== 'undefined' && 'serial' in navigator,
    why: 'needs Chrome, Edge or Opera on a computer, to reach a device on a cable',
  },
};

// '' when this browser can do what the tab is for, else why not, in words.
function tabCannot(t) {
  const n = t && t.needs && TAB_NEEDS[t.needs];
  return n && !n.has() ? n.why : '';
}

// Whether the nav lists a tab for this session. A tab with `who: 'admin'` is
// listed to an administrator and to nobody else — not in the bar, the find
// box, Ctrl+K, a view or the Site Map — where Base Stations and Network Review
// are listed to everyone and say who they are for once opened. `who: 'a2plan'`
// is the same for the people on the ALERT2 Transition Plan's list (0076),
// whom the owner nominates — administrators are not on it by being one.
// `who: 'tasks'` is ✅ Tasks (0095): an administrator, and anybody whoami()
// says has tasks — on a team, or the maker of one. Each is still a tab
// (TAB_LIST holds it, and ?tab= opens it), so the module's own render is what
// refuses anybody else; this decides only whether it is offered. The database
// is not asked anything new: Auth.isAdmin(), Auth.a2plan() and Auth.tasks()
// are whoami()'s answers, and auth.js re-renders the nav whenever they change.
function tabShown(t) {
  if (!t || !t.who) return true;
  if (typeof Auth === 'undefined' || !Auth.isSignedIn()) return false;
  if (t.who === 'a2plan') return !!(Auth.a2plan && Auth.a2plan());
  const admin = !!((Auth.isAdmin && Auth.isAdmin()) || Auth.role() === 'admin');
  if (t.who === 'tasks') return admin || !!(Auth.tasks && Auth.tasks());
  return admin;
}

// What the help panel says, keyed by the same tab ids TABS uses. Kept beside
// TABS rather than folded into it: TABS is the nav's description and reads as
// one screen of icons and labels, which prose would bury.
//
// Every field is optional but `summary`, and the renderer omits the heading for
// anything absent — so this can be filled in a tab at a time.
//
//   summary  a sentence or two: what this tab is for
//   watch    the things found out the hard way otherwise
//   related  other tab ids, for the "one investigation, four ways" groupings
//   links    "read more": { label, href } out to docs/, href through docUrl();
//            or { label, call } to open something the app already has — see the
//            migrate-or-link note below for why both belong in one list
//   figure   { title, svg, steps[], caption } — a walkthrough, on the two tabs
//            that earn one. See the note below.
//
// `summary`, `watch`, `steps` and `svg` are authored HTML, not user input: they
// are written here and nowhere else, so they may carry <code>, <strong> and
// links, and the renderer deliberately does not escape them. Anything read from
// stations.json or typed by a user must not be interpolated into them.
//
// ── Walkthroughs: two of nineteen, on purpose (#105) ─────────────────────────
//
// A drawing goes in where "click here, then type this" genuinely beats a
// sentence, which is not most tabs. Two qualify, and both for the same reason:
// the thing being explained is a *shape* rather than a sequence of words.
//
//  * Stations — Draw & measure. The README needs forty lines of prose for it,
//    and the one fact that makes it click (a snapped line is named after the
//    two stations and carries its own distance and bearing) is a picture.
//  * Pass Ranges — the hop chain. An address window is an interval, "orphaned"
//    means falling outside every one of them, and both are drawings.
//
// The SVGs are inline and use the app's own CSS custom properties, so they
// repaint with the theme and quote the map's real colours — amber #ffc400 for a
// filter match, magenta var(--draw) for the sketch layer — rather than
// inventing a second palette for the help panel to be wrong in. Each carries a
// <title> and role="img": it is the only content in the panel that prose does
// not already carry, so a screen reader must not be handed an empty box.
//
// ── What stayed where it was, and why (#105's migrate-or-link decisions) ─────
//
// Four pieces of explanation were already embedded in the app before this panel
// existed. The decision for each was made rather than defaulted:
//
//  * The 357 filter explainer (#80) — **linked, not moved.** It is a wide modal
//    carrying two drawings, one of which is a worked example coloured by what
//    walk357() actually returns for those readings. Re-typing that into a
//    side-panel pane would produce a second, worse copy that drifts from the code;
//    the panel opens the real one instead (ArroData.explain()).
//  * docs/serial-help.html — **linked, not moved.** Its whole job is to be
//    forwarded to somebody's IT department, which needs a page with its own URL
//    and no MegaNet chrome around it. Text inside the help rail cannot be sent
//    to anyone.
//  * The ARRO id disambiguation in the station editor — **stays, and is
//    restated here.** The editor labels the two boxes at the moment somebody is
//    typing into one of them, which is where that warning works; the rule
//    itself ("db_id is ARRO's, number is BoM's") is short enough to also live
//    in the panel, and does, on both the Stations and ARRO Launcher tabs.
//  * The Stations filter pane's inline hints — **stay.** They are generated
//    per block from the loaded file (counts, the "not recorded yet" bucket's
//    size) so they cannot be lifted into a static string. What moved here is
//    the part that is *not* data-dependent and that the pane never says out
//    loud: that the box highlights rather than hides, and that a "not recorded
//    yet" bucket is ticked by default.
const HELP = {
  home: {
    summary: 'The front page: how the network is right now — how many stations are reporting as they should, '
           + 'how many are on watch and how many are at fault — then the six things used most as big tiles '
           + '(the map, the stations nearest you, Station Health, an inspection, the camera and Look Around), '
           + 'and every other tab under them, each a picture in its group\'s colour. Press a tile to go there.',
    watch: [
      'The counts are Station Health\'s, asked for once when the page opens and again after fifteen minutes: '
      + 'press one to open Station Health. A count is a dash while the answer is on its way, or if it cannot '
      + 'be had — Station Health says why.',
      'The number on Station Health\'s tile is how many stations are on watch or at fault together.',
      'It is the front page of the Tiles and Signs looks, and 🏠 in their banner comes back to it. '
      + 'Theme &amp; look, under ⋯, changes the look.',
    ],
    related: ['health', 'nearby', 'sitemap'],
  },
  sitemap: {
    summary: 'A guide to the whole app for somebody new to it: how the screen is laid out, the '
           + 'groups the tabs are filed under and the order the work moves through them, a list of '
           + 'everyday jobs with the tab each one is done on, and a card for every tab saying what it '
           + 'is for and when you would reach for it. Point at a card, a job or a group — or move to '
           + 'its button with the keyboard — and a <strong>gold line</strong> runs from it to that '
           + 'tab\'s button in the bar on the left, so the next time you want it you know where it '
           + 'is. Press the button to go there.',
    watch: [
      'The line points at the bar on the left wherever it is. Shrunk to icons (« at its top), it '
      + 'points at the icon; on a phone, where the bar is put away behind <strong>☰</strong> in the '
      + 'banner, it points at ☰ instead.',
      'A card is a summary, not the manual. Each tab\'s own ❔ Help, in this side panel, says how '
      + 'that tab works in full — it changes as you change tabs.',
      'The words under each card\'s <em>Goes with</em> are the tabs its help names as related: '
      + 'the other places the same job is usually carried on. Point at one and the line goes to it.',
    ],
    related: ['stations', 'health', 'admin'],
  },
  capabilities: {
    summary: 'Everything Flood-Net can do, on one page, a line each: the tools on every tab, the layers on the '
           + 'maps and the outside sources they come from, what happens behind the scenes, and the ways in for '
           + 'scripts and AI agents. Each <strong>name</strong> opens the place it is done, and says where on that '
           + 'tab to look; a tag says when it is for <strong>admins only</strong>, for editors, or needs you signed '
           + 'in. Type in the <strong>search box</strong> to narrow the list as you go, or pick who it is for. At the foot, '
           + '<strong>Where the data comes from</strong> lists every outside organisation the app draws on — how each '
           + 'reaches it, live or copied — the services it runs on, and Flood-Net\'s own records and where they are kept.',
    watch: [
      'The search matches the start of words in a name, its description, where it is and its source, and keeps '
      + 'a line only when every word typed is on it. <kbd>Ctrl</kbd>+<kbd>F</kbd> works too: every line is on the '
      + 'page, none folded away.',
      'A tag is about who may use it, not who may look: most tabs show their admin parts to everyone and say '
      + 'they are for administrators once opened. A tab kept to a list of people is left off this page for anyone '
      + 'not on it, as it is left out of the bar.',
      'Ctrl+click or middle-click a name to open it in a new browser tab.',
      'A source\'s count, under Where the data comes from, narrows the list to the capabilities that draw on it; '
      + '<em>✕ every source</em> in the search bar puts them all back.',
      'Export, in the banner, saves the list as shown — CSV for a spreadsheet, or Markdown (with the sources) to paste into a document.',
    ],
    related: ['sitemap', 'home', 'stations'],
    links: [
      { label: 'Capabilities — how the list works (README)', href: 'README.md#39-capabilities-everything-flood-net-can-do-a-line-each' },
    ],
  },
  videos: {
    summary: 'Short drawn videos about Flood-Net itself, said by the Droggies in their own voices: a '
           + '<strong>welcome</strong> for a first look — or the start of a meeting — and how-tos that each '
           + 'show one job. Pick one from the cards and press ▶; the words are shown as they are said, and '
           + '<em>Read it instead</em> has the whole script. <strong>⛶ Full screen</strong> (or F) fills the '
           + 'screen for a meeting room: a presentation clicker moves a scene at a time, and Esc leaves. '
           + '<strong>🔗 Copy link</strong> gives an address that opens the video ready to play full screen.',
    watch: [
      'A video marked <em>Draft</em> plays without voices: its words are still being checked, and it is '
      + 'voiced once they are approved. The voices are made once, so a video never spends anything to watch.',
      'Before a meeting somewhere the Wi-Fi may not work, press <strong>📥 Keep for no signal</strong> with a '
      + 'signal: the video, its words and its voices are kept on the device.',
      '<strong>▶ Show me on the app</strong> plays the video over Flood-Net itself: each screenshot becomes the real tab, '
      + 'and each part lights up on the page as it is named. It only opens tabs and stations; <em>✋ Try it yourself</em> '
      + 'puts the guide away so you can do it, and Esc leaves.',
      'The numbers in a video (how many stations, and so on) are counted when it plays, from what this '
      + 'device has loaded — so they are always today\'s, and the voices never say them.',
      'The keys on the player: space plays and pauses, ← → or Page Up / Page Down move a scene, F is full '
      + 'screen, M turns the sound off and on, &lt; &gt; change the speed.',
    ],
    related: ['capabilities', 'sitemap', 'home'],
    links: [
      { label: 'How a video is made (tools/explainers/README.md)', href: 'tools/explainers/README.md' },
    ],
  },
  offline: {
    summary: 'Flood-Net keeps a copy of itself on the device, so it opens where there is no signal — and '
           + 'it can be installed, to sit on the home screen like any other app. This tab says what this '
           + 'device has saved (the app, the station list and the inspection and maintenance sheets\' '
           + 'pick-lists, each with when), saves it all in one go with <strong>Get this device ready for '
           + 'no signal</strong>, and shows how to install Flood-Net in the browser you are using — with an '
           + '<strong>📲 Install</strong> button where the browser offers one. It also says plainly what does '
           + 'not work with no signal.',
    watch: [
      'The first visit needs a signal, and so does signing in. After that, with no signal, Flood-Net '
      + 'opens from the saved copy and the header says <em>saved copy, … old — no signal</em>.',
      'On an iPhone or iPad, the home-screen icon keeps a copy and a sign-in of its own, separate from '
      + 'the browser\'s: open it from the icon with a signal and get it ready there too.',
      'A weak signal can be slower than none: on one bar Flood-Net may wait a while before it uses the '
      + 'copy. Flight mode makes it use the copy straight away.',
      'Clearing the browser\'s data for this site removes the copy, and any sheet drafts not yet sent.',
    ],
    related: ['sitemap', 'inspections', 'maintenance'],
    links: [
      { label: 'With no signal — what is kept, and how (README)', href: 'README.md#with-no-signal' },
    ],
  },
  views: {
    summary: 'What the bar on the left lists. A <strong>view</strong> is a choice of tabs, put into groups and an '
           + 'order, and the <strong>View</strong> box at the top of the bar picks one: <strong>All</strong> is every '
           + 'tab, <strong>Simple</strong> leaves out the desk-bound radio tabs, and '
           + '<strong>Field</strong> is what a site visit needs on a phone — Stations, Look Around, the camera and '
           + 'photos, the forms, the surveys and whether a station is reporting. Signed in, this tab makes views '
           + 'of your own: rename a group, move a tab up, down or into another group (or drag it), take a tab '
           + 'out, add one back, and they are kept with your account on every device you sign in on.',
    watch: [
      'Which view is showing is this device\'s choice: a phone can stay on Field while the desk you share an '
      + 'account with stays on All. A device that has never picked starts on the view you last picked anywhere.',
      'A view only changes what the bar <em>lists</em>. The tab you have open is always in the bar — under '
      + '<em>Not in this view</em> if the view leaves it out — and the find box at the top answers from every tab.',
      '<strong>All</strong> cannot be changed or deleted, so nothing is ever lost from the app. Changing '
      + '<strong>Simple</strong> or <strong>Field</strong> makes it yours; <em>Reset</em> puts the built-in back.',
      'Picking a view needs no account. Making or changing one does — they are saved to it, not to the browser.',
    ],
    related: ['sitemap', 'offline'],
  },
  propagation: {
    summary: 'A lesson in how radio carries a reading from a gauge to a base station, and the ways it goes wrong on '
           + 'the way — with pictures that move. A <strong>3-D catchment</strong> with field stations, hilltop repeaters '
           + 'and bases shows the wave leaving in every direction, the shadow a mountain throws, the trees it passes '
           + 'through, the echoes off silos, a scarp and the ground, and repeaters relaying what they heard — bits flipped '
           + 'and all. Below it: two waves <strong>adding up or cancelling</strong>, a path <strong>over a ridge and '
           + 'through a forest</strong> at four frequencies, two keyings <strong>colliding bit by bit</strong>, and '
           + '<strong>repeater delays</strong> on a timeline, and a <strong>fade-margin test bench</strong>: a step '
           + 'attenuator in the feeder of a 1, 5 or 25 W station, run in 3 dB or 5 dB steps by itself or by hand, with '
           + 'where the decibels go, how far each set-up reaches and what the step size does to the reading. Nothing on '
           + 'it needs a signal.',
    watch: [
      '<strong>The 3-D catchment is made up</strong>, so that every effect shows at once. Its radio is worked out properly '
      + '(free-space loss, the knife edge over a ridge, trees after ITU-R P.833, echoes by the image method, the link '
      + 'budget card\'s field allowance); only the heights are drawn four times taller than they are.',
      '<strong>Time runs on two clocks.</strong> A wave crosses the scene in about 100 µs and a keying lasts half a '
      + 'second, so flights are shown 35,000 times slower and everything else six times slower. The clock in '
      + 'the corner says which.',
      '<strong>The receiver is a model.</strong> FM capture at 6 dB, and bit errors that rise as two signals near the same '
      + 'strength: the shape real receivers follow, not any one radio\'s figures. The flips are drawn at random from a '
      + 'fixed seed, so a picture is always the same picture — 🎲 tries another moment.',
      '<strong>The fade-margin bench is a model too.</strong> The arithmetic between the boxes is exact — watts to dBm, '
      + 'the attenuator, the antennas, what a test in steps reads — but the path is Okumura–Hata over three kinds of '
      + 'country, with ITU-R P.526\'s smooth Earth past the radio horizon. A real path is priced by the link budget card '
      + 'on the Stations map.',
      'A device set to reduce motion starts every drawing still, at its most telling moment; ▶ Play runs it.',
    ],
    related: ['stations', 'bitflipper', 'reception', 'biterrors', 'swr'],
    links: [{ label: 'How Flood-Net\'s fade margin was calibrated against the field', href: 'docs/network-review.md' }],
  },
  biterrors: {
    summary: 'A lesson in why a station\'s readings arrive wrong, and how to tell the causes apart — the depth behind '
           + 'the 🧪 Bit Bench. Where in the chain from sensor to database each fault lives; the three questions that '
           + 'split most cases, and a field guide from symptom to cause; why ALERT Binary lets some flipped bits through '
           + 'and what a CRC would have caught; then a section for each fault — <strong>weak signal, impulse noise, '
           + 'reflections, collisions, intermodulation</strong> (with a calculator for the products of any two '
           + 'transmitters), <strong>crystal drift, the PLL at key-up, clock drift, tone twist</strong> and the '
           + '<strong>wiring and decoder faults</strong> — each with what it does to the bits and why, the fingerprint it '
           + 'leaves, how to confirm it in the field and what fixes it. It ends with readings that look corrupted and are '
           + 'not, and where each fault shows up in Flood-Net.',
    watch: [
      'Every figure is the Bit Bench\'s model, so the two tabs agree. The models give each fault\'s <em>shape</em> — '
      + 'where it strikes, which way, whether it is caught — not any one radio\'s figures; the crystal and PLL curves are '
      + 'illustrative, not a datasheet.',
      'Each section\'s <strong>🧪 … on the bench</strong> button opens the Bit Bench on that fault, set up to show it; '
      + 'the bench\'s <strong>in depth</strong> buttons come back to the section.',
      'The CRC figures are worked out exhaustively, over every pattern of one to four flipped bits — not estimated.',
    ],
    related: ['bitbench', 'propagation', 'flipsources', 'health'],
  },
  swr: {
    summary: 'The through-line power and SWR meters in the field kit — the <strong>Surecom SW-102</strong>, the '
           + '<strong>Moonraker SWR-400</strong> and the <strong>Comm-connect 3030</strong> — drawn and worked, and what '
           + 'their readings mean at a site. Pick your meter, then a made-up station with one fault (water in the coax, a '
           + 'loose N-type, a long run of thin cable, a bad jumper, the meter in backwards…) or <strong>your own '
           + 'readings</strong>, and the line runs: power leaving the radio, through the meter, up the feeder and out of the '
           + 'antenna, and whatever comes back — with the meter\'s own screen or needle showing what it would read, and '
           + 'what to do about it. Then the steps for hooking up the meter picked; what a meter measures (the standing wave, '
           + 'and the coupler that tells the two waves apart); watts, decibels and what a decibel costs a station\'s fade '
           + 'margin; a symptom-to-cause table for the field; and a worked case.',
    watch: [
      'The radio goes to the meter\'s <strong>TX</strong> (or INPUT) socket and the antenna or a dummy load to '
      + '<strong>ANT</strong> (or LOAD). In backwards, it reads the outgoing power as reflected.',
      'A meter cannot see anything on its radio side: a bad jumper or adaptor there shows as less power with a good SWR. '
      + 'And a lossy feeder weakens a reflection twice, so an SWR read at the radio looks better than the antenna\'s.',
      'The SWR bands are the inspection form\'s own: under 1.5 Good, 1.5–2.0 Fair, over 2.0 Poor. The fade-margin curve is '
      + 'a model, to show the shape — a decibel costs nothing at 10 dB of margin and a great deal at 2.',
      'The meters are drawn after the real ones, not photographed; a firmware\'s screen may differ in detail. The SW-102HF '
      + '(1.5–70 MHz) looks just like the SW-102 and cannot read a 151.5 MHz radio.',
      'The A2 transmits a short burst for each press of its <strong>TEST</strong> button, as on site, or is held on by its '
      + 'tones setting. A burst is hard to read: the SW-102 catches it partly and a needle never swings all the way, so go by '
      + 'the highest reading that repeats — or the 3030 with PEAK and HOLD. Calibrating the SWR-400 needs the tones setting.',
      'A device set to reduce motion starts every drawing still and settled; ▶ Animate runs it.',
    ],
    related: ['inspections', 'propagation', 'health', 'review'],
  },
  pinouts: {
    summary: 'A library of the connectors a site visit meets, each drawn as its face with every pin numbered where it really '
           + 'sits and a table beside it: <strong>RS-232</strong> on a DE-9 (male and female, DTE and DCE) and a DB-25, '
           + 'RS-485, SDI-12, 4–20 mA loops and a tipping-bucket gauge; the <strong>Campbell AL200X</strong> (and the older '
           + 'AL200 and AL205), the <strong>Maxon SD-125</strong> and Ritron radios; the <strong>Beam 9602N</strong> SBD '
           + 'modem; the <strong>CR300</strong>\'s ports and terminals and Campbell\'s CS I/O; the <strong>KISTERS '
           + 'HS40</strong> bubbler\'s 4–20 mA and SDI-12 block; Victron\'s VE.Direct; and the ELPRO ERT-A2 and its '
           + 'canister. Pick a pin on the drawing or in the table and the other follows; turn the face over to the wire '
           + 'side, or show the plug that mates with it. Then the <strong>cables</strong> — null modems, loopback plugs, '
           + 'Campbell\'s radio cables, the HS40 into a CR300 or an AL200X — drawn wire by wire with a tick box each for '
           + 'buzzing one out; a <strong>4–20 mA calculator</strong> that scales a current and checks the loop has the '
           + 'voltage to drive it; the RF connectors told apart; and how to read a pinout without getting it backwards.',
    watch: [
      'Every pinout says where it came from — a standard, the maker\'s manual, a crew\'s own field finding, a second-hand source such as a cable '
      + 'listing, or not verified — and links the document where there is one. The unit\'s own label beats anything here; meter the pins before power goes on.',
      'Drawings are of the <strong>front</strong> (the mating face) unless you turn them over. A socket\'s face, and either '
      + 'sex seen from the back, is the mirror image of a plug\'s face: pin 1 moves from the top left to the top right.',
      'RS-232\'s signal names are the computer\'s: TXD is an output on a computer (DTE) and an input on a modem (DCE). '
      + 'Campbell names its loggers\' pins from the logger\'s side; each table says which way every pin goes at that unit.',
      'The 4–20 mA presets are the HS40\'s WL3100 into the loggers on the network: a passive two-wire loop that needs '
      + '9 V and signals a fault at 24 mA. The tick boxes and the calculator are kept only while the tab is open.',
    ],
    related: ['swr', 'inspections', 'serial', 'alert2'],
  },
  a2firmware: {
    summary: 'An ELPRO ERT-A2 on the bench, simulated from the PuTTY logs of real units: its console\'s login, menus, letters, prompts '
           + 'and messages are the unit\'s own. <strong>Demo</strong> plays a job done, a step at a time — the A2\'s front panel drawn on '
           + 'the left after photographs of a unit (the stick going in, RESET tapped, TEST held, D1 to D4 lighting), the laptop\'s PuTTY on '
           + 'the right with each key shown as it is pressed and held a moment before the unit answers, and a ring round whichever one '
           + 'your hands are on. The firmware demos re-tell ELPRO\'s Release G upgrade: the whole thing, or the '
           + '<strong>host</strong> (by RESET and TEST, or from the menu on a v1.7 host), the <strong>bootloader</strong>, the '
           + '<strong>radio</strong> or its <strong>function image</strong>. The settings demos change things from the menus: the station '
           + 'address, the update and paralysis times, the channel and power, a repeater and its delay, ALERT2 format, the log to a stick; '
           + 'the sensor set-ups do the configuration guide\'s three (a river in steps, rain at 0.2 mm every tip or every 5 tips — 🎚️ ERT-A2 Sensor Setup tells them). '
           + 'Pause, step, or jump to any step. <strong>Interactive</strong> hands you the console — type, or tap a menu line — with the '
           + 'board answering a load or a restart, and Reconnect when the USB link drops. Below: the kit and the four files; how to read '
           + '<strong>Show Firmware Version</strong>, with a <strong>checker</strong> that makes a walkthrough of just what a unit needs; '
           + 'every firmware step written out with ▶ Show me and a tick box; the LEDs; and what to do when it goes wrong.',
    watch: [
      'The <strong>host goes first</strong>: it is what lets the A2\'s USB take more than one file. A radio at <strong>V1.2 or lower</strong> '
      + 'cannot be updated this way — contact ELPRO.',
      '<strong>Never pull the stick or the power while a part is loading</strong>, the bootloader above all: it can leave the A2 unable to start.',
      'RESET then TEST held for <strong>5 seconds</strong> is also ELPRO\'s factory default. Have the stick in, and let go once D1 lights.',
      'Each load takes the USB link off-line: wait for DIO4, reconnect the terminal (PuTTY: Restart Session) and press a key. After the bootloader the unit comes '
      + 'back at Unit Diagnostic; after the host, the radio or an image, at the login.',
      'The screens are marked Simulated: the dates, addresses and build numbers on them are illustrations. An option the logs never '
      + 'show used is listed, and says so when picked. The simulator takes any password but an empty one.',
      'Nothing here reaches a real unit. The settings changed in Interactive, the versions pasted into the checker and the tick boxes '
      + 'stay only while the tab is open; ⤓ saves the firmware steps as a text checklist.',
      'A device set to reduce motion starts every step still, on its telling moment; ▶ Play runs it.',
    ],
    related: ['pinouts', 'swr', 'inspections', 'serial', 'qsim', 'a2config'],
  },
  a2config: {
    summary: 'Three ways to set up an ERT-A2\'s rain gauge and river sensor, from a field reference guide for its configuration, told a step '
           + 'at a time: a <strong>river level</strong> sent in steps rather than millimetres (Analog 1), and <strong>rain at 0.2 mm</strong> a tip, '
           + 'sent <strong>every tip</strong> or <strong>every 5 tips</strong> (Digital 3). Every change is made in <strong>I/O Setup</strong> and saved '
           + 'in <strong>Show/Save Configuration</strong>. Each step shows the A2\'s console as you will see it — a picture drawn by the 💾 ERT-A2 '
           + 'simulator, where <strong>▶ Show me</strong> plays it. A table sets the four settings side by side (Scaling (per count), Display Scaling, '
           + 'Display Units, Report Sensitivity), and another counts ten tips under each rain set-up, with the reports each sends.',
    watch: [
      'Only the count goes over the radio. Display Scaling and Display Units change what the A2 shows, not what it sends — whoever reads the reports must know what a count is worth.',
      'Save every change (Show/Save Configuration, then y): an unsaved change is lost when the console times out.',
      'The pictures are simulated. No real unit\'s log shows the Analog 1 menu or the Display Scaling prompt, so those follow the guide and may be worded a little differently on a unit.',
    ],
    related: ['a2firmware', 'pinouts', 'serial'],
  },
  qsim: {
    summary: 'The 🧪 Path test\'s <strong>📡 Send from the radio</strong> panel from the Pass Ranges tab, the very same one, against a pretend '
           + 'UV-K5 V3, repeater, base station and database, so you can try it before a site visit. Send a test address and watch the strip '
           + 'follow the burst: the radio, the leg up to the repeater and back (proved when the radio hears the repeater pass it back), '
           + 'then a base and Flood-Net (proved when the reading arrives). A part moves while Flood-Net waits on it, turns green with a tick '
           + 'once proved, amber when slower than usual and red when the wait is over. <strong>⚡ Step the power down</strong> runs the '
           + 'fade-margin test: the radio sends at each of its seven power levels, strongest first, and the panel reads the margin a 1 W, 5 W or '
           + '25 W station would have off the weakest that got through. Pick a <strong>scenario</strong> to break one part of the path, and '
           + 'the <strong>path margin</strong> the pretend spot has, to see the test find it. Under it, what the radio says over USB.',
    watch: [
      'Nothing goes on air and nothing reaches Flood-Net. The licence box is ticked for you here; on the Pass Ranges tab you tick it yourself.',
      'The timings are shortened so a run fits in a minute or two: sends 3 s apart, and a wait of 90 s rather than 120.',
      'The fade-margin test needs radio firmware from 30 Nov 2026 on (its TX command takes a power level); older firmware stops the run and says so.',
    ],
    related: ['passranges', 'serial', 'a2firmware', 'swr'],
  },
  licensing: {
    summary: 'What this network\'s transmitters and receivers need by way of a radio licence, in plain words. <strong>Who needs one</strong> '
           + '(anything that sends; nothing that only listens), how a <strong>point-to-multipoint</strong> licence covers one named repeater and the '
           + 'unlisted gauges round it, and the <strong>30 km question</strong> — set out as what the law says, what the licence says and what '
           + 'ACMA\'s planning policy says, with ACMA\'s answer (a station beyond 30 km needs its own licence) and a station you can slide in and out of the circle. A <strong>checker</strong> holds a gauge\'s '
           + 'radio, cable, antenna and timing to the six limits for a remote station. Further down: a repeater\'s limits, a licence '
           + 'document read line by line, the <strong>label</strong> a transmitter at a shared site must carry, receivers, <strong>EIRP</strong> '
           + 'and decibels taken apart word by word, the antennas with their patterns, a six-question helper for one station, the Bureau\'s '
           + 'licences counted, ACMA\'s own pages and the follow-up questions to send. Every rule has a 📖 link that opens its document at the sentence.',
    watch: [
      '<strong>The network is shared</strong>: the Bureau, councils and water authorities each hold the licences for their own transmitters, and Flood-Net only shows it. <strong>Base stations only receive</strong>, so none needs a licence. Where a licence or the law says “base station” it means the transmitting station the licence names — in this network, always a repeater.',
      '<strong>A guide, not legal advice.</strong> It was written from copies of the documents saved on one day. Rules change and a licence can carry its own conditions: read the licence document and ask ACMA before acting.',
      '<strong>30 km is a hard limit.</strong> ACMA confirmed in December 2026 that the 30 km service area round a licensed repeater must be kept: a gauge beyond it is not covered by that repeater\'s licence and needs a licence of its own. The same goes for a repeater that carries the signal further.',
      'Each rule is marked <strong>The law</strong> or <strong>ACMA policy</strong>. The law binds; a RALI decides what licence is issued and what is protected.',
      'The 📖 reader shows a saved copy as plain words with the quoted sentence marked. Its two links open the saved PDF at that page and the version in force now.',
      'The checker takes the figures you type; it does not know a station\'s real radio. The antenna patterns are drawn from published figures, not measured.',
      'Hover a dotted word for its meaning; <em>What the words on this page mean</em> at the foot lists them all, each with the words it is built from.',
    ],
    related: ['stations', 'propagation', 'swr'],
    links: [
      { label: 'ACMA licences — what the stations\' own transmitters run under', href: 'docs/acma-licences.md' },
      { label: 'The licensing documents kept with Flood-Net', href: 'docs/acma/README.md' },
    ],
  },
  stations: {
    summary: 'The map fills the page, and its cards sit beside it in the <strong>side panel</strong> '
           + 'on the right. The rail on its edge names every button beside its icon — press '
           + '<strong>Collapse »</strong> at its top for icons alone, and « for the names again, the way '
           + 'the left bar folds. The rail has four buttons. <strong>Stations</strong> is the list with its '
           + 'filters, and the station details, one column that scrolls on its own. <strong>Places</strong> '
           + 'finds a town, river, catchment, council area, survey mark or coordinate. <strong>Radio</strong> '
           + 'and <strong>Site</strong> each open a list of their tools, every one with a line on what it '
           + 'does and what it needs picked first. Radio has <strong>Best repeater</strong>, <strong>Radio '
           + 'coverage</strong>, <strong>Radio link</strong> (the <strong>radio path</strong> you clicked or '
           + 'the two stations you picked, laid out like Radio Mobile\'s Radio Link window — its figures, the '
           + '<strong>elevation profile</strong>, the transmitter and the receiver — with the <strong>link '
           + 'budget</strong> and its working under it; 🗒️ <strong>Copy like RM</strong> and 📄 <strong>Copy '
           + 'for a report</strong> stay at the top of it as it scrolls), <strong>Find a better site</strong> '
           + '(a repeater moved or built, a station moved, or a spot along a river, with a tab for each), '
           + '<strong>Repeater comparison</strong> and <strong>ACMA licences</strong>. Site has <strong>Before '
           + 'you dig</strong>, <strong>What\'s here?</strong>, <strong>Draw &amp; measure</strong> and the '
           + '<strong>Digital twin</strong>. A tool\'s pane has <strong>← All radio tools</strong> (or site '
           + 'tools) at its top, and the rail\'s button stays lit while one of its tools is open. (The 🔭 AR '
           + 'station finder is a tab of its own now, <strong>Look Around</strong>, in the left bar.) Press '
           + 'the button of the pane that is showing and the side panel shuts, giving the map the width; drag '
           + 'its left edge (or focus it and use the arrow keys) to make it wider or narrower. What the map '
           + 'shows is on the map itself, at its top right: <strong>Map look</strong> opens '
           + '<strong>Layers</strong>, base maps first, with tabs for <strong>Imagery over time</strong>, the '
           + '<strong>Legend</strong> and <strong>Latency &amp; signal</strong>. Under it are the '
           + '<strong>Magnifier</strong>, the <strong>3-D view</strong> (its settings open beside the map, and '
           + 'its camera appears once tilted) and <strong>↺ Reset</strong>, which clears the filters, the '
           + 'selection, every drawing and every card. The foot of the rail stays put whatever is scrolled '
           + 'above it: <strong>Clear the selection</strong>, <strong>Full screen</strong> and '
           + '<strong>Help</strong>. <strong>Clear the selection</strong> (🧹 under Classic) is ↺ without '
           + 'the filters and without moving the map: it deselects the station and the stations you picked '
           + 'off the map, lets go of the radio path you clicked, puts the map\'s cards away, and takes off '
           + 'everything drawn on the map — drawings, the link budget\'s ends, the polar plot, the site '
           + 'finders\' answers and Find a place\'s numbered blue pins — leaving the view zoomed where it was and '
           + 'the filters as they were. It also disarms whatever was waiting for a click on the map '
           + '(a draw tool, a pick, What\'s here?, dropping pins), puts the Magnifier away, and switches off '
           + '3-D, the digital twin and Latency &amp; signal\'s colouring, so nothing is left on. Station '
           + 'details with changes not saved keeps its station. '
           + 'A rail button is <strong>gold</strong> while its pane is the one open. A tool with '
           + 'something still on — an answer on the map, ends picked, a pick armed, the map in 3-D — '
           + 'whose pane is not the open one wears a <strong>gold ring</strong> instead, so you can see '
           + 'what is on behind the pane you are in; its tooltip ends <em>on now</em>. Clear the '
           + 'selection takes the rings off. The ones it leaves are views, not selections: the 3-D view, '
           + 'the digital twin and Latency\'s colouring stay on until you leave them. '
           + '<strong>Full screen</strong> gives the map the whole window except the side panel, '
           + 'which stays beside it with the tools in it; Escape brings the page back. At or below '
           + '1,100 px, down to a phone\'s width, the cards are under the map in one long page and '
           + 'the side panel keeps the tools. On a phone the map fills the screen under the banner '
           + 'and the side panel is put away behind <strong>⋮</strong> at the top right: press it and '
           + 'the strip comes out as a rail of icons down the right-hand edge, beside the map rather than '
           + 'on it, with every button of the desktop\'s rail in it, and press it again to put the rail '
           +            + 'away. A pane opens as a drawer beside the rail — the cards and the radio link too — '
           + 'and pressing its button again, tapping the dimmed page or pressing Escape puts it '
           + 'away. The <strong>Stations</strong> card is the list and its filters in one: its head '
           + 'carries the live row count, the <strong>Filters</strong> toggle and + Propose and + New; '
           + 'under it the search box and the two clear buttons, then a line saying what the filters '
           + 'are doing and which station is selected, then the list. The filters drive the map and '
           + 'the list at once, and are built from whatever <code>stations.json</code> holds — every '
           + 'option carries the number of stations behind it, and nothing is offered that no station '
           + 'uses. <strong>Filters</strong> opens the whole panel in place of the search box. The '
           + 'heading shuts the list — it is the tallest thing there, and shutting it is how the '
           + 'editor gets onto one screen with the map — and leaves the search box and the notes. '
           + '<strong>Find a place</strong> (the blue 📍) takes a street address, the name of a town, a river or '
           + 'creek, a catchment or its basin number, a council area, a survey mark\'s number, or a '
           + 'coordinate, and lists what it means on the ground: the catchments and the rivers and '
           + 'council areas this network\'s stations are in, from the file, the houses and streets in the '
           + 'Queensland address register, the survey marks and CORS '
           + 'sites in the Queensland register by number (<em>43906</em> or <em>PSM 43906</em>) or by '
           + 'another name the register keeps (<em>BM 127K</em>), and the towns, localities, airports, '
           + 'rivers and boundaries OpenStreetMap knows. Press one and the map goes there, with a blue '
           + 'pin and its outline or course — a survey mark opens its own callout, with its AHD height '
           + 'and its report; the stations are left as they are. ✕ beside the box, or ↺, '
           + 'takes the pin away. '
           + 'Under the map the elevation profile and link budget follow the list; beside it they '
           + 'are the 〽️ pane, which opens by itself when you draw a line, click a radio path or '
           + 'ask for a link budget. The profile says how to draw a path until there is one. '
           + 'The cards are coloured by what they are about: blue for the list (every station), '
           + 'violet for the links between stations (Repeaters listening, the blast radius and the '
           + 'radio link), teal for the editor (the one station picked). The editor turns gold-orange '
           + 'once anything in it is changed and not saved: each changed field is gilded, and a bar at '
           + 'the foot of the card, kept in view while you scroll, counts the changes, names them — '
           + 'press a name to go to it — and has its own Save. A field put back as it was loses its '
           + 'gilt, and a save that lands turns the card teal again. '
           + 'Selecting a '
           + 'station opens <strong>Repeaters listening</strong> between the list and the editor: '
           + 'every repeater with a pass range open to that station\'s addresses, nearest first. '
           + 'Clicking one puts the map on it and dims everything off its paths — the filters, the '
           + 'picked selection and the station being edited all stay where they are. At the foot of '
           + 'the editor, under ARRO, <strong>Inspections</strong> charts what that station\'s past '
           + 'visits measured — fade margin and battery under load to begin with, any of the other '
           + '35 recorded parameters on request — and the pill beside the heading opens the full '
           + 'records on the Inspection History tab with this station already in its filter box. '
           + 'That chart needs no sign-in; the records behind the pill do. The editor carries every '
           + 'action the station\'s card on the map does, in the same short lists: <strong>In '
           + 'Flood-Net</strong> at the top of it — Show in list, Zoom to station, Copy link, Field '
           + 'data, Digital twin and the rest — and the other three under the coordinate boxes. '
           + '<strong>Position</strong> has <strong>Copy lat, lon</strong> — the position as '
           + 'decimal degrees on the clipboard, ready to paste into a work order, a planning tool '
           + 'or a message to whoever is standing at the site — <strong>Directions</strong> and '
           + '<strong>Move pin on map</strong>. In the editor Copy and Directions use what the two '
           + 'boxes say rather than what was last saved, so a pin you have just dragged or a figure '
           + 'you have just typed is what you get. <strong>Imagery and terrain</strong> opens Street '
           + 'View, Apple Maps and Google Earth at that position, or downloads the station as KML, and '
           + '<strong>Records</strong> searches the <strong>FWIN</strong> and <strong>OOHB</strong> '
           + 'document libraries for it. Its <strong>ARRO admin</strong> page is under '
           + '<strong>Data</strong> on the station\'s card, with <strong>Field data</strong> (in '
           + '<strong>In Flood-Net</strong> as well) and its neighbours\' plots, and in the '
           + 'editor\'s <strong>ARRO</strong> section. In the editor\'s <strong>ALERT IDs / Sensors</strong> '
           + 'list, each row carries a <strong>Flip</strong> link that opens the Bit Flipper on that '
           + 'row\'s address — what else it could have been, one or more bit-flips away. It reads '
           + 'the address out of the box rather than off the saved record, so a row you have '
           + 'retyped sends you to the number on screen. Each row also draws the <strong>last seven '
           + 'days</strong> of what its address has sent to Flood-Net, with its latest reading — volts '
           + 'for a battery, the rain that fell for a rain gauge, the raw count for a level. Press the '
           + 'line for a larger chart over 24 hours to 12 months, and <strong>Open in Field Data</strong> '
           + 'from there to filter, inspect and export the same readings.',
    watch: [
      '<strong>The address bar says where you are</strong> — this tab, the station whose card is up, '
      + 'where the map is looking, how it is drawn (the view, or your own mix of switches) and the repeater '
      + 'picked out on it — so a bookmark or a link sent to somebody with 🔗 <strong>Share</strong> opens exactly '
      + 'this. A link that changes how their map is drawn says so, and ↶ Put the map back undoes it. '
      + '<strong>🔗 Copy link</strong> on a station\'s card copies one. Back and forward move between '
      + 'the tabs and the stations you opened; moving the map is not a step, so back never replays '
      + 'your pans. A link opens the station\'s card without selecting it — the card\'s own pills do that.',
      '<strong>A station\'s card opens with its health</strong> — when it was last heard, its battery\'s '
      + 'night lows and where they are going, and what is wrong with it, worst first — and each line opens '
      + 'the <strong>Station Health</strong> tab on that station, at that part of it. Its class, OK, Watch, '
      + 'Fault or No data, is a word as well as a colour, and a datastore that cannot answer is No data, '
      + 'never OK — as is a station heard only once, or too briefly to show a rhythm, whose silence says '
      + 'nothing yet. <strong>Colour pins by health</strong>, in Layers, colours every pin the same '
      + 'way — by when Flood-Net last heard it, and by what its readings say once its card has been '
      + 'opened — for one request for the whole network. Bigger is worse, and the ring says it again: '
      + 'dashed to watch, heavy at fault, hollow for no data. The same request fills the station list\'s '
      + '<strong>Last heard</strong> column: how long since Flood-Net heard each station — green inside two '
      + 'of its checks, ⚠ amber from two, ⛔ red from four or a day — or, where the server has looked at it lately, '
      + 'amber or red only if the server calls it silent, as its card and its pin do — grey for one heard too seldom '
      + 'to judge, and <em>never</em> for one its receivers have not heard. Hover a cell for the time. The station '
      + 'editor, beside the station\'s name, and the station\'s card on the map say the same, with the time: '
      + '<em>Last heard 14:32 today · 9 min ago</em>.',
      '<strong>⏱️ Latency &amp; signal</strong>, in the side panel after 🔑, colours every pin by how fresh its data is '
      + 'instead of by its role — by <em>Age</em> (how long since Flood-Net heard it), <em>Delay</em> (how long its '
      + 'readings take to reach the database) or <em>Checks</em> (how many of its timed checks went missing) — or by '
      + '<em>SNR</em>, how strongly it is heard (its signal over the base station\'s noise, as the Message Log shows it), '
      + 'or by <em>Protocol</em>, how its readings came in — orange for legacy ALERT, purple for ALERT2 (a legacy station a '
      + 'concentrator repacks on the way in), split for some each way, a white dot for a station that sends ALERT2 itself, '
      + 'with a Protocol column in the station list while it is on — '
      + 'and keeps its shape and the Bureau\'s outlines. <strong>Signal bars</strong> put the SNR beside every pin as '
      + 'well — four bars strong, three fair, two thin, one marginal — under any colouring, so the latency and the '
      + 'signal show at once. Opening it turns the colouring on; it and <strong>Colour pins '
      + 'by health</strong> take turns. Its pane counts the stations in view as the map moves; pick a station and it '
      + 'shows that station\'s checks slot by slot, its delay reading by reading and the receivers that carried it. '
      + 'Its <strong>Messages landing</strong> card animates the map as messages land in the log — the station '
      + 'flashes green and a pulse runs along its links to its repeater and on to a base, as the loading '
      + 'screen\'s logo does, and the station and its links keep a glow for a minute after. The pulse is green '
      + 'along a hop the receivers heard (an editor\'s view: a legacy burst\'s carrier names the transmitter the '
      + 'base station heard, an ALERT2 path every hop), dashed blue along one assumed from the pass ranges, and '
      + 'dotted red along a link to a repeater that was heard not passing the message on; ⏱️ in the strip '
      + 'beats green while it is on. It and the signal bars come on with the view, each with a box of its own to turn it '
      + 'off; <strong>⏻ Latency view</strong> at the top of the pane turns the colours, the bars and the animation off together. '
      + '<strong>Activity only</strong>, under the animation, hides every pin, line and layer but the base map and shows only '
      + 'the stations that just reported — each fading out with its glow, a minute after. <strong>Replay</strong> plays the '
      + 'last hour, 24 h or 7 days of the log again on the map, faster: ▶ and ⏸, ■ to go back to the messages landing now, '
      + '− and + for the speed, and a bar to drag it to any moment.',
      '<strong>The minimap</strong>, in the map\'s bottom-right corner, is the same map further out — four '
      + 'zoom levels to begin with — with the map\'s view outlined on it in red. Scroll over it to zoom the '
      + 'minimap rather than the map; that is how far out it then stays as the map moves. Drag it and the '
      + 'red outline stays in the middle, showing where the map will go, while a grey one moves with the '
      + 'ground to show where the map is now; let go and the map follows. Click it to send the map there. '
      + 'Drag its top-left corner to make it bigger or smaller. <strong>⚙</strong> on it opens its '
      + 'settings: its own base map and place names, which stations it draws, the backbone paths, the outline, '
      + 'whether it follows the map or stays where you leave it, and its size — kept on this device. The arrow '
      + 'beside ⚙ puts it away to one button in the corner, and that button brings it back; on a phone it '
      + 'starts put away. It steps aside for the station card and the digital twin. In the 3-D view it stays, '
      + 'flat, in the same corner: it follows the camera, the outline on it is the ground the camera can see — '
      + 'a wedge widening away from you when the view is tilted — and a click or a drag on it sends the camera there.',
      '<strong>From zoom 17 the map can offer the station\'s digital twin</strong>, once '
      + '<em>Offer the digital twin at close zoom</em> is ticked in Layers (it starts off) — the ground to '
      + '1 m where the State holds LiDAR, the aerial imagery, the station as built and the radio paths '
      + 'as this map colours them — whenever a station is under the view: the one on the card, the '
      + 'selected one, or the nearest to the centre. It never jumps there by itself: a card on the map '
      + 'says what imagery covers the station (10 cm over most towns, and when it was flown) and '
      + '<em>Open the digital twin</em> hands the rectangle over. ← Map or Escape gives the map back at '
      + 'the same zoom; wheeling out steps one zoom out. <strong>🔍 Zoom to station</strong> goes all '
      + 'the way in, which is where the card appears, and <strong>🧊 Digital twin</strong> on a '
      + 'station\'s card opens its twin in one press, ticked or not. ⛰️ 3-D is the '
      + 'same idea at network scale, and offers it at the same zoom.',
      '<strong>Digital twin, under Site in the side panel\'s rail, is the twin\'s pane</strong> — what the Digital Twin tab '
      + 'used to be: find a station and open its twin, the scene\'s settings (the patch, the '
      + 'exaggeration, the imagery, the cadastre, the horizon, the water, exploring together), the '
      + 'ground truth, the ground as numbers and the <code>.glb</code> for Blender. ⚙ Settings on the '
      + 'twin\'s own bar opens it. How the twin works is at the foot of the pane.',
      '<strong>3-D view</strong> — its button on the map, under Map look — opens its settings and '
      + 'tilts the map. Pressed again while the map is in 3-D it only puts those settings away, or brings them back, '
      + 'like a button in the side panel\'s rail; the map stays in 3-D, and the button wears a gold ring to say so. '
      + '<strong>Leave 3-D</strong>, edged in red at the top of the settings, is the way out. '
      + '3-D tilts the map onto the ground it is drawn on: the base map you are already on (the most opaque one, if you have blended several), draped over '
      + '~30 m terrain, with the pins and links you are already looking at on it. Drag to move, '
      + 'right-drag (or Ctrl-drag) to turn and tilt, scroll to zoom; on a touch screen pinch to zoom, '
      + 'twist to turn and slide two fingers up or down to tilt; from the keyboard the arrows move '
      + 'and Shift with them turns and tilts. A hint at the foot of the view says so as it opens, '
      + 'and its <strong>?</strong> brings it back. The digital twin moves exactly the same way. '
      + 'It is the same map and the '
      + 'same controls, so a filter changed while it is tilted is the same filter — and the pins '
      + 'are still pins: click one and its card paints in the corner, click a repeater and its '
      + 'focus dim comes on, exactly as in 2-D. <strong>Elevation shading</strong> is draped on '
      + 'the terrain with its opacity slider and relief switch live, and <strong>ℹ️ What is '
      + 'here</strong> picks the ground the <em>camera</em> is looking at rather than the point '
      + 'underneath it on the flat map — which on a tilted view are not the same place, and can '
      + 'be kilometres apart. <strong>✏️ Draw &amp; measure</strong> works there as well: what you '
      + 'have drawn lies on the ground with its measurements, and the tools draw on the terrain '
      + 'under the pointer, snapping to the pins you can see. The one thing the tilted map cannot draw is the callout balloon on '
      + 'the pin itself. Press the mountain to tilt, and 🎚️ under it for everything about the '
      + 'tilt — and two more buttons appear under them '
      + 'while it is on: a <strong>compass</strong> that shows which way north has gone and puts '
      + 'you back facing it, and a <strong>tilt</strong> button that shows how far the camera has '
      + 'dropped, flattens it to straight down on one press and returns it to 62° on the next. '
      + 'Neither is offered on the flat map, where there is no camera to reset — except while a '
      + 'digital twin is up, when the same two buttons turn and tilt the twin. Tick '
      + '<strong>Line-of-sight sheets</strong> and each hop also grows a vertical surface between '
      + 'its line of sight and the ground under it, green where the path clears the 60% Fresnel '
      + 'zone and red where the ground is above the line — the profile card\'s own geometry, so the '
      + 'two cannot disagree. Terrain is fetched for the view you are looking at and no further, '
      + 'and the sheets are capped at 80 hops at a time with the panel saying how many it left '
      + 'out: <em>an unsheeted hop is not a clear one</em>. Vertical exaggeration opens at 1×, '
      + 'which is the truthful setting; anything above it is a taller picture of the same ground, '
      + 'not more of it. And a terrain tile that will not load is said out loud rather than drawn '
      + 'flat, because flat ground between two stations reads as a clear path. One thing to know about the picture: <em>a pin behind a hill is hidden by it</em>. That is useful both ways round — a station you cannot see from a given point has no line of sight from it, and a station you are hunting for may be over the next ridge rather than missing.',
      'Three of the map\'s tools read the <strong>ground</strong> rather than the station list, '
      + 'and all three are indicative in the same way the elevation profile is — ~30 m terrain, '
      + 'heights above the EGM96 geoid, nothing standing on the ground. <strong>Elevation</strong> '
      + 'in the base-map picker paints the country by height, in the twelve bands of the Radio '
      + 'Mobile colour file, with the slopes shaded so a ridge is visible between two contours of '
      + 'the same colour; the shading can be switched off beside it. <strong>Highest ground in '
      + 'view</strong>, in <strong>Layers</strong>, pins the three to five highest points in '
      + 'the window — hilltops, not stations, whether or not anything is on them — and lists them '
      + 'ranked, each one a button that takes the map there. <strong>Radio coverage</strong> '
      + 'is Radio Mobile\'s own dialog: a centre unit, the radio at the other end, a link '
      + 'direction, a radial and azimuth range and a threshold, and it colours the ground by how '
      + 'well the centre hears a station standing on it — the way a station reports in — or, with '
      + 'the direction turned round, what that station would hear. That plot has <em>no antenna patterns, no trees and '
      + 'no terminal clutter</em>, every one of which only ever takes coverage away — so it is the '
      + 'best case, and the elevation profile card is the authority for any path you are about to '
      + 'build.',
      '<strong>Move/New Repeater</strong> works the siting question the other way round: '
      + 'say which sites a new repeater has to serve — <em>Add the map selection</em>, '
      + '<em>Draw a circle</em> round them (Draw &amp; measure\'s own circle, so it stays on the map '
      + 'and can be typed to an exact radius), or paste a list of station numbers, names, ALERT '
      + 'addresses and <code>4021-4025</code> windows, with a <code>lat, lon</code> on its own line for '
      + 'a site that has no station yet — and <em>Find sites</em> returns the three to five best places '
      + 'nearby to put the mast. It screens every summit in a circle round the sites against every '
      + 'site over ~30 m terrain, then checks the best few the link budget card\'s way — 256 samples '
      + 'with the land cover on them — so the fade margin quoted for a result is the figure the card '
      + 'will show. Four sliders say what matters: <strong>elevation</strong>, <strong>line of '
      + 'sight</strong>, <strong>fade margin</strong> (site to repeater, the way the readings go) and '
      + '<strong>road reserve</strong>, asked of the Queensland cadastre for the finalists only — a '
      + 'mast on road reserve is rare and welcome, so it is a bonus and never a filter. '
      + '<strong>Must reach</strong> lists the repeaters and base stations the new mast has to pass its '
      + 'readings on to — for a repeater that is moving, <em>Add what the selected repeater carries</em> '
      + '(or type the repeater\'s name, station number or ALERT address in the box under it and pick it from the list) '
      + 'fills it from the network\'s pass ranges and channels, within the map\'s Max TX distance, so a '
      + 'far-off repeater whose pass ranges are left wide open is not on it. Each is priced the other way '
      + 'round, the new mast transmitting, and a place that reaches more of them always ranks above one that '
      + 'reaches fewer, whatever the sliders say. Every station in both lists shows how far away it is. Moving a '
      + 'slider re-ranks at once without re-running anything. Pick a result to draw its paths '
      + 'coloured by fade margin and list every site against it — click a row of that list to move the map '
      + 'to that station and light up its path in gold; <em>Profile the worst path</em> '
      + 'opens that path in the elevation profile, which remains the authority. Tick <em>Also score '
      + 'existing station sites</em> to weigh the masts already standing in the area against the '
      + 'bare hills — a site with power, a track and a willing landholder is worth metres. '
      + '<em>Everything else on the map</em> fades the network and every other layer — down to '
      + 'nothing — so the candidates and the sites stand out, each site keeping a dot and its name; '
      + 'the base map and the elevation keep their own sliders in Layers, and the fade only '
      + 'applies while there are sites or an answer, so Clear and ↺ put the map back. '
      + '<strong>🌏 Google Earth (KMZ)</strong> saves the whole answer for Google Earth on the '
      + 'web (earth.google.com, New → Import file to project): a folder per candidate with its '
      + 'numbered pin and its paths to every site, coloured by fade margin, #1\'s paths on and the '
      + 'others\' off so they can be compared one at a time, plus the sites and the search area; '
      + '<em>KML</em> is the same file as plain text, with Google\'s own numbered pins. In ⛰️ 3-D '
      + 'the search area, the rings, the chosen candidate\'s paths and the numbered pins stand on '
      + 'the terrain, and a pin click picks that candidate there too — and <em>Draw a circle</em> '
      + 'draws its circle on the terrain.',
      '<strong>Relocate station</strong> is for one station that has to move. Pick it — '
      + '<em>Use the selected station</em> (its card, its row, or its pin picked on the map), or find it by '
      + 'name or number — and the repeaters that carry it today come ticked, with the nearest few others '
      + 'offered beside them. A repeater brings its pass ranges too, and its paths both ways, by the way the '
      + 'readings run, by the pass ranges and the channels: <em>up to it</em> — the field stations its pass ranges '
      + 'carry and the repeaters sharing a pass-range address with it or whose own addresses they carry, on a '
      + 'channel it listens on, priced from each up to the new place on that frequency — and <em>on from it</em>, '
      + 'the repeaters it reaches the same way and the base stations on its channel; a pair joined both ways is '
      + 'listed both ways. '
      + '<em>Find a new hilltop for what it carries</em> hands the stations up to it to '
      + '<strong>Move/New Repeater</strong> for a move further afield, with the ways on you ticked as the ones '
      + 'it must reach. Say how far it '
      + 'may go (500 m by default) and <em>Find new sites</em> colours every square of ground inside '
      + 'that circle: it screens a lattice of places against every path ticked over ~30 m terrain, '
      + 'reads the tree heights (the 2020 canopy map, 10 m), the land cover and every building the '
      + 'State and OpenStreetMap have mapped round it, then checks where it is now and the best few '
      + 'the link budget card\'s way. Four sliders say what matters: <strong>fade margin</strong> to '
      + 'the worst-served repeater (the primary one), <strong>open sky</strong> for the rain gauge — '
      + 'its WMO siting class from the steepest tree or roof within 60 m — <strong>clear '
      + 'ground</strong> with no trees or roofs within 20 m, and <strong>close by</strong>. A place every '
      + 'repeater hears at the map\'s <em>ok</em> or better always ranks first, and a place on or beside '
      + 'a mapped building, or in water, is ruled out and hatched. Colour the ground by suitability, by '
      + 'fade margin, or by the change from where it is now, and point at a square for its figures. It '
      + 'only sees buildings somebody has mapped: look at the imagery before you go.',
      '<strong>Best repeater</strong> answers which mast already standing a station should talk to — '
      + 'for a new site nobody has set up yet, or a station that arrives badly. Pick the station (on '
      + 'its card, or <em>Find the best repeater for it</em> under Repeaters listening), or use the '
      + 'panel\'s one box: type a name, station number or ALERT address and pick from the list, or a '
      + 'new site\'s latitude, longitude however you write it (-27.47, 153.03 · 27.47S 153.03E · '
      + 'degrees, minutes and seconds) — it says under the box what it has understood, and Enter '
      + 'takes it. <em>Pick on the map</em> does the same with a click; choose its radio '
      + 'and antenna if they are not its own. <em>Find the best repeater</em> prices the path to every '
      + 'repeater and base within 60 km (the nearest 30, and every repeater carrying it now) the link '
      + 'budget card\'s way, follows each repeater\'s best route on along the backbone to a base on the '
      + 'fade margin layer\'s figures, and ranks them by the weaker of the two — a path is only as good '
      + 'as its weakest hop — or by the station\'s own hop alone. Its first line says whether the best '
      + 'beats what carries it now, and by how much. A hop on with no figure yet is said to be, and '
      + '<em>Work out the missing hops</em> works them out. Pick a result for its path and its route on '
      + 'the map, and a table of every hop with its ground drawn small beside it — the station\'s own '
      + 'hop, then each hop on to a base — the way 🗼 Move/New Repeater draws its paths; click a picture '
      + 'for that hop\'s chart full screen, or ↗ for its card. <em>Profile its hop</em> opens the path in the elevation profile, and <em>Allocate an '
      + 'address here</em> takes a repeater with room to the ALERT IDs tab\'s Allocate card.',
      '<strong>Repeater comparison</strong> (⚖️) sets masts already standing side by side. Give it '
      + 'two to six repeaters — type a name or station number and pick from the list, <em>Add the '
      + 'selected repeater</em>, or <em>Add the map selection</em> — and press <em>Compare</em>. It '
      + 'lists every site that two or more of them both carry (by their pass ranges, within the '
      + 'map\'s Max TX distance) in a grid: the sites down the side, a column for each repeater with '
      + 'the fade margin of the site\'s path up to it, a ★ on the one that hears it best, and the gap '
      + 'between the best and the worst. Above the grid each repeater says how many sites it '
      + 'carries, how many of those are shared, and how many only it carries — listed in a fold '
      + 'underneath, since those are what would be lost with it. Click a row and the map moves to '
      + 'that site with its paths to the repeaters drawn heavy, and the row opens to a table of each '
      + 'path — distance, line of sight, fade margin and its ground drawn small; click a picture for '
      + 'that path\'s chart full screen, or ↗ for its card. <em>Save CSV</em> writes the whole grid.',
      '<strong>ACMA licences</strong> (📜) shows the radio licences these stations\' own transmitters '
      + 'run under, from a weekly copy of ACMA\'s public register — the Bureau of Meteorology\'s, '
      + 'councils\' and water authorities\'. Tick <em>Draw the licences</em> and each appears at its '
      + 'site with what it covers shaded: a circle round a point-to-multipoint base, a line between '
      + 'the two ends of a point-to-point link. The circle is the radius ACMA plans such a licence '
      + 'on (30 km unless you change it, or the licence states its own) — the licence itself names '
      + 'only the base. ACMA has confirmed the 30 km must be kept: a gauge beyond it needs its own '
      + 'licence. Type a station, an ALERT '
      + 'address, a licence number, a holder or a frequency into the box to check one: a station '
      + 'answers with its licensing state and the licences near it, a licence zooms the map to '
      + 'itself and lists its entries, conditions and a link to ACMA\'s own licence document. '
      + '<em>Ring every transmitting station</em> colours each by whether a licence was found at '
      + 'its site, it stands inside a licence\'s circle, or none was found — with the counts, the '
      + 'stations with none and the nearest licence to each, a table by holder, and the licences '
      + 'about to expire. “None found” is a prompt to look, never a finding that a station is '
      + 'unlicensed. The <em>Guide</em> fold explains licence types, power limits and what a site '
      + 'should hold, each point linked to its source. The same check sits on every station\'s '
      + 'card, under Radio, as <em>ACMA licences near here</em>.',
      '<strong>Find a place</strong> (the blue 📍 in the strip) is where a place is looked for, '
      + 'not the filter box — which filters the stations, and would have cut the network down to '
      + 'the stations named after a town while you were only looking for the town. Paste a '
      + 'coordinate into it — decimal, degrees and minutes, degrees-minutes-seconds, with or '
      + 'without hemisphere letters, in either order — and the map goes there and drops a blue '
      + 'pin, with no network at all. Type a name and it lists, at once and offline, the '
      + 'catchments (by name or basin number), and the rivers and creeks and the council areas '
      + 'this network\'s stations are on, each with how many; then, where the place-name service '
      + 'can be reached, the towns, localities, airports, rivers and boundaries it matches. Type a '
      + 'street address — <em>12 Mary Street, Gympie</em>, <em>3/18 Smith St Mackay</em> — or a street '
      + '(<em>Old Gympie Rd</em>) and it is looked up in the Queensland Government\'s address register as '
      + 'well: a house is pinned on its property, and typed without its town it lists the towns that '
      + 'have one, nearest the map first. Outside Queensland, OpenStreetMap\'s streets answer. A '
      + 'catchment is drawn in outline, a river along its course where OpenStreetMap has it, and a '
      + 'river from the file is the stretch its stations span. Type a survey mark\'s number — '
      + '<em>43906</em>, <em>PSM 43906</em>, <em>mark no. 43906</em> — or another name the register '
      + 'keeps for a mark, such as a council\'s or a railway\'s (<em>BM 127K</em>), and it is looked up '
      + 'in the Queensland survey control register: pressed, the map goes to the mark and opens its '
      + 'callout, with the AHD height, its condition and the link to its report, whether or not the '
      + 'survey-mark layer is on. Ctrl+K finds one too with the letters in front (<em>PSM 43906</em>, <em>BM 43906</em>) — '
      + 'a bare number there is taken for a station\'s, and offered to Find a place. A lookup that cannot be made says '
      + 'so and leaves the rest of the list standing.',
      '<strong>Limit link length</strong> caps how long a signal link may be before it stops being '
      + 'drawn — it culls the <em>drawing</em>, never the data. A hop you expected to see and '
      + 'cannot may simply be past the <em>Max TX distance</em> slider, which opens at 100 km; '
      + '<strong>Layers</strong> (under Map look on the map) says how many links were drawn and how '
      + 'many were culled, so check that before concluding the path isn\'t there.',
      'The strip belongs to the box the caret is in and goes when focus leaves it — the results '
      + 'are kept, so clicking back into the box brings the same strip back without a second '
      + 'lookup.',
      '<strong>Link colour</strong> is one radio group in <strong>Layers</strong>, not two '
      + 'switches: <em>By frequency</em> (the default), <em>By fade margin</em> or <em>Plain</em>. '
      + 'They cannot both be on because both want the same thing — the colour of a link\'s core '
      + 'line. Frequency is the default because it is <em>recorded</em> rather than computed: it '
      + 'is the rx frequency of the repeater on the link\'s end, so every link either has one or '
      + 'provably has not, the moment the file loads. A fade margin has to be swept over terrain '
      + 'first, and until it is, most links have no figure and no colour. The 🔑 legend lists '
      + 'every channel in the file with how many repeaters are on it. Line of sight is not in the '
      + 'group and does not need to be: it paints crimson over whichever colouring is running.',
      '<strong>Arrows along the links</strong> show which way the traffic runs — into the repeater '
      + 'that carries a field station, on to the base station from a repeater. A '
      + 'repeater-to-repeater backbone hop runs both ways and is drawn with a head at each end '
      + 'instead of a row of one-way arrows, and a backbone path\'s arrows are black like its '
      + 'dashes. They are a function of the zoom: nothing at all until about zoom 10, then '
      + 'growing and closing up as you go in. Out at a whole-state view direction is not the '
      + 'question anybody is asking, and a mat of chevrons over a dense network is the picture '
      + 'nobody wanted.',
      '<strong>Elevation shading</strong>, under <em>Overlay layers</em>, paints the ground itself '
      + 'in the Radio Mobile colour file\'s twelve height bands — over whichever base maps are '
      + 'on, with an opacity slider. It was a fifth base map until #186 and that was the '
      + 'wrong shape: picked as a base it took the localities, the roads and the watercourses '
      + 'with it, and the ground and the place names are not alternatives. The slider is what '
      + 'makes them one picture. Heights are above the EGM96 geoid at ~30 m sampling.',
      'The <strong>What’s here?</strong> button arms a pick: click anywhere on the map and a '
      + 'card in the map\'s bottom corner says what the app knows about that point — ground height, '
      + 'land cover, wind region, drainage basin, maintenance hub, and the nearest station, '
      + 'repeater and survey mark with the distance and bearing to each. Every one of those was '
      + 'already in the app and every one of them could only be asked about a <em>station</em>; '
      + 'this asks about the ground, which is the question siting actually starts from. Ground '
      + 'height there is a terrain tile above the EGM96 geoid, not a surveyed AHD figure like '
      + 'the one on a station\'s own card, and the card says so every time.',
      'The <strong>Magnifier</strong>, on the map under Map look, is for what the network is drawn on '
      + 'top of. Switch it on and a round glass follows the mouse, showing the map under it closer '
      + 'up — whichever base maps are ticked in Layers, the satellite and the State\'s own aerial '
      + 'photos among them — with each station\'s pin shrunk to a small dot, its name barely there, '
      + 'and every line and overlay left out, so a mast, a hut or a track under a station\'s pin '
      + 'and label can be seen, and still which station it is. It starts at 4×; Shift + scroll makes it '
      + '2×, 8× or 16×, and it is remembered. A click goes through the glass as if it were not there. '
      + 'Esc, or the switch again, puts it away. On a phone, drag the glass to move it and tap it to '
      + 'change how close.',
      '<strong>Backbone paths</strong> are black dashes over the link colour, and they are of two '
      + 'kinds: two '
      + 'repeaters within the <em>Max TX distance</em> whose pass-range windows are open to at '
      + 'least one common ALERT address, and every repeater within that same distance of a base '
      + 'station — a base opens no window of its own to share, so on those the distance is the '
      + 'whole test. For backbone the slider is the <em>match</em> — moving it changes which '
      + 'pairs qualify, not just which are drawn. Clicking any radio path — field link or '
      + 'backbone — opens a card about that hop at the top of the radio link (〽️ in the side '
      + 'panel, or under the map), above the elevation profile and link budget it points at the '
      + 'same hop; × or Escape closes it. Its fade margin is the elevation profile\'s own figure — one way, '
      + 'the way the traffic runs: field station to repeater, repeater to base, since nothing transmits '
      + 'back down — in the profile\'s colour for it; ⇄ <strong>Flip direction</strong> on the profile '
      + 'prices it the other way round. A line of sight the ground cuts is named '
      + 'beside the figure, since the model has already priced it. Click the profile\'s chart, or ⛶ '
      + '<strong>Full screen</strong> in its key, to draw it again the size of the window with its figures '
      + 'over it; Escape puts it back. The dashes are what says <em>backbone</em>; the colour between them says '
      + 'whatever the link colouring says.',
      'The <strong>Layers</strong> panel has a <strong>Find a view or a control</strong> box at the very '
      + 'top of it, above Views. Type into it and the panel filters down to the views and rows that match — '
      + '"flood" shows the Flood views, "balance" opens the drawing settings on the Balance — against the '
      + 'label, its note and its tooltip, so "wind", "dB", "contour" and "licence" all land '
      + 'somewhere. A word that names a group brings in the whole group, even the rows that never '
      + 'say it: "links" shows everything under <strong>Stations &amp; links</strong>, and "radio paths" '
      + 'shows that switch with its sliders and the switches under it. '
      + 'It filters what is drawn and switches nothing off; in the side panel the '
      + 'pane is the full height of the window, so there is plenty for it to filter.',
      'Where the station cards go follows the width of the window. Above 1,100 px they are in '
      + 'the <strong>side panel</strong> beside the map (📍, and 〽️ for the radio link), the map '
      + 'filling the height of the window and the cards scrolling on their own — the single '
      + 'column put the map\'s own answer below the fold, so reading it cost you the map. At or '
      + 'below 1,100 px they are under the map in one long page, because two 400 px columns are '
      + 'two things too narrow to read rather than two things in view. On a phone they are in the '
      + 'side panel again — 📍 and 〽️ in the rail that ⋮ brings out, each a drawer over the map — '
      + 'so that the map can have the whole screen. The side panel\'s width is '
      + 'yours: drag its left edge, or focus it and use the arrow keys, and it is remembered. The '
      + 'station list in the side panel carries six columns rather than eleven — name, station '
      + 'number, roles, AlertID, <strong>SLS catchment</strong> and <strong>Last heard</strong> — '
      + 'because eleven of them in a side panel is eleven columns nothing fits in. The network, '
      + 'position, elevation, the enabled tick and the ARRO link are all on the station\'s card, which '
      + 'a click on any row opens; under the map the table has them back.',
      '<strong>Clear</strong> also clears the repeater focus — the dim that a click on a '
      + 'repeater pin puts over everything not on its own paths. Both are ways of saying "back to '
      + 'the whole network", so both buttons do both, and both are enabled by a focus even with no '
      + 'filter running.',
      '<strong>Include related repeaters</strong> widens the match itself rather than the drawing: '
      + 'repeaters whose pass ranges cover a matched station are pulled in on the map even though '
      + 'they don\'t match the filter text. The list under the map leaves those repeaters out — '
      + '<strong>Repeaters listening</strong>, below it, names them for the selected station — but '
      + 'keeps the field stations a matched repeater carries, with a <em>via pass range</em> badge.',
      'The search box <strong>highlights rather than hides</strong>. Every station stays on the '
      + 'map; matches take an amber ring, get their names drawn, and the map zooms to fit them — '
      + 'so a pin still on screen has not necessarily matched anything. <em>Hide stations that '
      + 'don\'t match</em>, in the map\'s <strong>Layers</strong> panel, is the subtractive '
      + 'behaviour if '
      + 'that is what you want: it takes the pins <em>and the link lines that run to them</em>, so '
      + 'what is left is only the subset you filtered for. Tick <strong>Include related '
      + 'repeaters</strong> to bring the carriers — and their lines — back with it. Names are '
      + 'capped at 60 either way, and the panel says when the cap is in effect.',
      'A pin\'s <strong>shape is what the station measures</strong>: a triangle for a river '
      + 'height (water level) gauge, a circle for a rain gauge or anything else — and a triangle '
      + 'for a station that measures both. <strong>Grey</strong> is a gauge read by hand: nothing '
      + 'reports it over the radio, so silence from it is not a fault. <strong>Black</strong> is a '
      + 'TM station — a data logger and modem rather than an ALERT radio, which keeps the green. '
      + 'A <strong>solid pink</strong> outline is one of the Bureau\'s forecast locations and a '
      + '<strong>dashed pink</strong> one an information location, from its Service Level '
      + 'Specifications. Each is a switch under <em>Station pins</em> in 🗺️ <strong>Map '
      + 'display</strong>, and the Filters\' <em>Gauge</em> block picks out exactly the same pins — '
      + 'what a station measures, who reads it and what the Bureau does with it.',
      '<strong>Owner</strong> is in the Filters — tick the owners you want, or press '
      + '<em>only</em> beside one, with a box to find one council among a hundred — and in 🗺️ '
      + '<strong>Layers</strong>, where <em>Owner</em> draws one owner\'s stations alone, or '
      + 'everyone\'s but theirs, and leaves the list alone. A station with no owner of its own '
      + 'takes the one the Bureau\'s Service Level Specification names, and a joint owner counts '
      + 'under each party. The Layers choice lasts the session; the line under the filters '
      + 'says how many stations it is not drawing.',
      'A name is read <strong>both ways round</strong>. This file writes the same word two ways — '
      + '243 stations say <em>Ck</em> and 218 say <em>Creek</em>, 196 say <em>Rd</em> and 63 '
      + '<em>Road</em>, 117 <em>Mt</em> and 60 <em>Mount</em> — so typing either spelling finds '
      + 'both, and the same holds for St/Street (and St/Saint), Br/Bridge, Riv/River, Stn/Station, '
      + 'Res/Reservoir, Pk/Park, Rd/Road, Hwy/Highway and about a dozen more. An abbreviation only '
      + 'counts as one when it is the whole word, so <code>ck</code> reaches "Alligator Ck" '
      + 'without dragging in "Buckley" — though "Buckley" still answers to <code>ck</code> the way '
      + 'it always did, because this only ever <em>adds</em> matches. Punctuation between words is '
      + 'ignored too, so <code>mt. stuart</code> and <code>beerburrum woodford rd</code> both land. '
      + 'Two abbreviations are deliberately left out because this file means something else by '
      + 'them: <em>HW</em> is a dam or weir <strong>headwater</strong> rather than a highway, and '
      + '<em>AL</em>/<em>TM</em> mark an ALERT or telemetry station rather than naming the place. '
      + 'Station numbers are never expanded — they are digits, with no word in them to respell.',
      'The search box is a <strong>stack of entries</strong>, and each says what it is a list '
      + '<em>of</em>. With all three fields ticked — the default — a term is tried against the '
      + 'name, the station number and the ALERT addresses at once, which is right for one term '
      + 'and wrong for a pasted list: <code>491</code> starts ten addresses and sits inside four '
      + 'station numbers, so a column of addresses comes back with stations that merely share '
      + 'the digits. Untick what an entry is not, and press <strong>+ Add filter entry</strong> '
      + 'for a list that is something else. Entries combine as <em>any</em> (the default — two '
      + 'lists looked up at once) or <em>all</em> (a name and an address range as one question). '
      + 'An entry with no field ticked is ignored rather than matching nothing, and says so '
      + 'under itself.',
      'Every tick-box block ends with a <strong>Not recorded yet</strong> bucket, and it is ticked '
      + 'like everything else — which is why the opening view is the whole network. Most stations '
      + 'have no radio network recorded and two thirds have no catchment, so unticking one of '
      + 'those buckets removes most of the file rather than a fringe. Each block header says '
      + '<em>All</em>, <em>None</em> or <em>3 of 15</em>, so a collapsed block can never be '
      + 'quietly filtering the list.',
      'Saving a station edit needs a <strong>signed-in session</strong>, and is refused outright '
      + 'while the header says the list came from <code>stations.json</code> rather than the '
      + 'datastore — writing then would put a stale screen over whatever the database has since '
      + 'been told. Two people editing one station is <strong>refused, not merged</strong>: you '
      + 'are asked to reload rather than quietly overwriting somebody\'s afternoon, and a failed '
      + 'save never clears what you typed.',
      'The <strong>Inspections</strong> chart draws <strong>two axes and never a third</strong>. '
      + 'Volts and milliamps on one scale would draw a flat line under a mountain and imply they '
      + 'are comparable, so a parameter in a third unit is listed under the chart as <em>not '
      + 'drawn</em> rather than squeezed onto somebody else\'s scale — untick one to make room. '
      + 'Everything ticked is in <em>Readings as a table</em> underneath either way, drawn or not. '
      + 'A <strong>hollow marker</strong> is a visit the archive dates only to a month or a year: '
      + 'it is plotted at the start of that period, because a 1990 row is an event in 1990 and not '
      + 'the first of January. And calibration grids — the rain-gauge tip test, the shaft-encoder '
      + 'and receiver grids — are deliberately not on the parameter list: they are a grid per '
      + 'visit rather than one number, and they are read in full on the Inspection History tab.',
      '<strong>Move pin on map</strong> is how a coordinate gets fixed without typing one. It '
      + 'arms for the one station whose card is open — pins are not draggable otherwise, because '
      + 'a map you pan by dragging and 3,174 draggable pins is a gauge moved 40 m into a river by '
      + 'a mis-started pan. Drag the pin, or click the map where the station should be; the '
      + 'station\'s old pin stays put as a "was here" mark, with a dashed line to the new '
      + 'position and the distance between them on the panel. <em>Save position</em> puts the new '
      + 'coordinates in the two boxes on the form and saves the station exactly as the card\'s own '
      + 'Save would — so it needs the same signed-in session. <em>Cancel</em>, or Escape, leaves '
      + 'the station where it was. It works the same in <strong>⛰️ 3-D</strong> — the pin stands on '
      + 'the terrain and a click lands where the terrain is under the cursor, not where the flat map '
      + 'would put it — and <strong>inside the digital twin</strong>, where the pin is an amber post '
      + 'you drag across the ground with the State\'s finest imagery (10 cm over most towns) draped '
      + 'round it: the closest look this app has at where a station really stands.',
      '<strong>📌 Site features</strong>, beside Move pin on a station\'s card and in its editor, maps '
      + 'what is round the station — the <strong>orifice outlet</strong>, the <strong>inspection pits</strong>, '
      + 'the <strong>benchmarks</strong>, the <strong>gauge boards</strong> and a crest gauge as points, and the '
      + '<strong>orifice run</strong> (or a cable run) as a line through them. Pick what to add and put it on '
      + 'the map: a point is a click, a drag, <em>Use my position</em> standing on it, or its coordinates '
      + 'typed; a line is a click at each point — from the shelter, through each pit, to the outlet — and a '
      + 'click within a finger\'s width of the station or one of its points lands on it exactly. '
      + 'Double-click, Enter or <em>Finish</em> ends a line; Backspace takes a point back; then its points '
      + 'drag, a ＋ between two adds one, and <em>Points as coordinates</em> is the whole line as text to '
      + 'type over or paste a survey into. Save keeps one feature at a time, with how it was placed — on the '
      + 'map, by GPS with its ±, or typed — and a save over somebody else\'s newer change is refused with '
      + '<em>Reload</em>. <em>⬇ GeoJSON</em> takes the station\'s features to QGIS or Google Earth. From zoom '
      + '16 the map draws every station\'s features in view (Layers, <em>Site features</em>); each '
      + 'shape says its kind — a ringed dot the outlet, a crossed square a pit, a bullseye a benchmark, a '
      + 'staff a board — and a click says what it is. Signed-in editors only, as the levels are: where a '
      + 'benchmark is, is not for the open internet.',
      '<strong>🛣️ Route on map</strong>, beside Directions on a station\'s card and in its editor, draws the '
      + 'drive to the station on this map: by road to where the station\'s mapped <em>access track</em> starts, '
      + 'then along the track to the gauge, with the distance, the time and the turns on a panel at the bottom '
      + 'left. A stretch no road or track reaches is dotted, and the panel says how long. The drive starts '
      + 'where your phone is. Without a position it starts from Pritchard Road, Virginia for a Brisbane-hub '
      + 'station, and for any other station the panel asks: where you are, the depot, a click on the map, or a '
      + 'town, a station or a coordinate typed in. <em>Change</em> picks another start. The roads are '
      + 'OpenStreetMap\'s, through the Valhalla router, so traffic, closures and floods are not taken into '
      + 'account. Signed-in editors only, as the access tracks are.',
      'Once the route is worked out, <strong>🚘 Drive</strong> (on a phone or a tablet) follows it as you drive: '
      + 'the map fills the screen in 3-D, tilted and turning with the car, with the next turn and how far to it '
      + 'across the top, said out loud as it comes up, and the time and distance to go across the foot. The '
      + 'stations ahead are named over their pins with how far each is, the one you are driving to flagged 🏁. '
      + 'Leave the route on the road and it is worked out again from where you are; drag the map to look round, '
      + 'and ◎ goes back to the car. <strong>▶ Preview the drive</strong> plays the same drive along the route, '
      + 'sped up, without using where you are. 🔊 turns the voice off, ✕ End or Escape ends it. Keep Flood-Net '
      + 'on screen while driving: a phone stops giving a page its position in the background. The route knows '
      + 'nothing of floods — if it\'s flooded, forget it.',
      'The two <strong>document searches</strong> do not send the station\'s name as written. A '
      + 'library search box requires <em>every</em> term to match, so a site filed as "Upper Sandy '
      + 'Ck" would be unreachable from a search that said "Creek" — the wrong half of the pair '
      + 'does not merely fail to help, it excludes every hit. So the link drops the telemetry '
      + 'suffix (<code>AL</code>, <code>TM</code>, <code>TBRG</code>) and the bracketed part of '
      + 'the name, and asks for the words that have two spellings as <em>either</em>: '
      + '<em>Upper Sandy Creek AL</em> is searched as '
      + '<code>upper sandy (creek OR ck OR crk)</code>. Ck/Creek, Rd/Road, Mt/Mount, Br/Bridge, '
      + 'St/Street and the rest are all handled that way. <strong>Hover a pill to see exactly '
      + 'what it will search for</strong> — and if a library turns out not to read the '
      + '<code>OR</code>s, that is the fastest way to tell, because the query is in the box when '
      + 'you land and can be edited there.',
      'The editor\'s two ARRO numbers are <strong>not the same number</strong>. <code>ARRO site '
      + 'id</code> is ARRO\'s own database key and the only one its URLs accept; <code>station '
      + 'number</code> is BoM\'s. The boxes sit side by side and are labelled, because handing '
      + 'ARRO the station number fails by opening somebody else\'s station rather than by '
      + 'erroring.',
      'Clicking a pin paints the <strong>station card</strong> in the map\'s bottom corner — '
      + 'the full details and every action — and loads the station into the <strong>station '
      + 'details</strong> as well, with the side panel scrolled to them. If the station details '
      + 'hold changes you have not saved, they stay where they are and the card says so. A gold '
      + '<strong>leader</strong> runs from the top of the card to a ring round the pin, so it is '
      + 'always plain which pin the card is about. The leader follows the pin as the map pans '
      + 'and zooms, and if the card opens over its own pin the map moves the pin clear. The '
      + 'card stays put while the filters change; <em>Station details</em> on it jumps to the '
      + 'station\'s details card — in the side panel, or under the map when the cards are '
      + 'there. <em>Directions</em> on it opens a drive to the station from wherever '
      + 'you are, in Apple Maps on an iPhone, iPad or Mac and in Google Maps anywhere else. '
      + 'Picking a repeater in <em>Repeaters listening</em> puts the map on '
      + 'it and pulses a gold ring round its pin. On a phone a tap opens a small callout with '
      + '<em>Details &amp; actions</em> and <em>Copy lat, lon</em>, and the card opens as a '
      + 'sheet across the bottom of the map, with the leader up to the pin.',
      'The <strong>📍 pill</strong> in the map\'s top row, beside the zoom buttons, names the station '
      + 'whose card you last had up: press it and a card you closed comes back, and the stations '
      + 'you have looked at this session drop down under it, the latest first. Pick one and the map '
      + 'goes there, zoomed in, the station is selected and its card comes up. Looking at a station '
      + 'again — a pin, a row, its twin — moves it back to the top, so going back and forth between '
      + 'two keeps both at the head of the list. In the digital twin the pill is at the top of the '
      + 'view, beside the flood scale, and a pick takes the twin to that station. The list lasts '
      + 'as long as the browser tab does.',
      'A <strong>proposed station</strong> is where one is meant to go, not yet built. <strong>+ '
      + 'Propose</strong> under the station list opens one: a name, its <em>Station type</em> — an '
      + 'automatic or manual water level station, an automatic or manual rain gauge — the year it is '
      + 'proposed for (this year, or any year back or forward), and where it would go; '
      + '<strong>What’s here?</strong> offers <em>Propose a station here</em> at the point it was '
      + 'asked about. It needs no station number. Anybody who may edit may propose one; adding a '
      + 'station outright, and establishing a proposal (unticking <em>Proposed</em>), are an '
      + 'administrator\'s. A proposal is drawn hollow in a dashed ring, and is tagged '
      + '<em>Proposed</em> on its card, in the list and on the trail.',
      'A station the Bureau\'s Queensland flood warning station lists name has a <strong>Bureau '
      + 'flood warning details</strong> section on its card: which of the Bureau\'s indexes list '
      + 'it (FloodWarn rainfall, daily rainfall, river height), its AWRC number, the stream it '
      + 'is on and its URBS model label; the flood classes (minor, moderate, major, and the '
      + 'first-report, crops-and-grazing and towns heights where there are any), the crossing '
      + 'the gauge is read against, and the gauge zero with its datum, its '
      + '<abbr title="Adopted Middle Thread Distance">AMTD</abbr> — kilometres along the stream '
      + 'from its mouth up to the gauge — and the catchment area; and, under <em>Flood '
      + 'effects</em>, what each height on the gauge means on the ground. It shows what holds '
      + 'now, dated by the <em>Hdb snapshot</em> line under its heading, with minor, moderate '
      + 'and major a line each in green, yellow and red; earlier editions and earlier gauge '
      + 'levels are under <em>Earlier</em>. In the '
      + 'details card the same fields and lists are editable — one line per row, opened to '
      + 'edit, <strong>+ Add</strong> for the next edition, crossing, re-levelling or effect — '
      + 'and saved with the station.',
      'A station in the Queensland or New South Wales <strong>AEP flood level</strong> sheets has a '
      + '<strong>Flood levels (AEP)</strong> section too: the modelled water level in the 1%, '
      + '0.5%, 0.2% and 0.066% <abbr title="annual exceedance probability">AEP</abbr> floods '
      + '(about 1 in 100 to 1 in 1,500 years), the ground they stand over and the sheet\'s own '
      + 'confidence — all flagged <em>indicative</em>, because a model is talking. From them '
      + 'comes the <strong>Flood velocity</strong> line beside the wind region: an estimate by '
      + 'Manning\'s equation, in the channel and on the floodplain until somebody records which '
      + 'the station is, with its slope, roughness and depths under <em>How the velocity is '
      + 'worked out</em>. The setting, slope and roughness are editable on the AEP row in the '
      + 'details card, and <em>🧊 Work it out in the digital twin</em> there works it again on the '
      + 'station\'s own ground — the slope along the channel, the roughness by what the site looks '
      + 'like, and the water coloured by its speed.',
      'Every station in Queensland has a <strong>Site exposure — tides and soils</strong> section, '
      + 'asked of the Queensland Government\'s maps when its card opens: whether it is in or near '
      + 'tidal water, the nearest Water Act tidal limit, the coastal management district and storm '
      + 'tide areas, and the acid sulfate soil mapping under it, with a plain reading of what that '
      + 'means for what is built there — indicative, and a station outside Queensland is told the '
      + 'maps do not reach it (what each row means is in the link below).',
      'A station the Bureau\'s <strong>Service Level Specification</strong> (the SLS) for '
      + 'Queensland, or for New South Wales and the ACT, lists has a <strong>Flood warning '
      + 'service</strong> section as well: its flood class levels as the SLS gives them, whether '
      + 'somebody forecasts for it and how far ahead, its priority, who owns it and the Bureau\'s '
      + 'part in the site, and a <em>Manual — read by hand</em> pill on a gauge a person reads, '
      + 'which reports nothing over the radio. The NSW document also gives the gauge\'s datum — '
      + 'where it is AHD the levels are metres AHD — its AWRC number, and which classes the SES '
      + 'has not defined yet. The section\'s heading names the state and opens the Bureau\'s own '
      + 'copy of that document, a PDF, in a new tab; it is always the Bureau\'s current edition, '
      + 'and the heading names the edition the card\'s figures are from. A station on the border '
      + 'that both documents list has a section from each, since they do not always agree.',
      'Repeaters and base stations carry <strong>Frequencies</strong>: the repeater\'s own RX/TX '
      + 'pair is the primary — the one the path, fade and ACMA tools use — and <strong>+ Add '
      + 'frequency</strong> in the details card adds a row for every other channel, with its use '
      + 'and ACMA licence. The card lists them a line each.',
      'The <strong>Layers</strong> panel starts with the <strong>base maps</strong>: tick '
      + 'more than one and give each its own opacity to blend them — Satellite at 40% over '
      + 'OSM-Topo puts the contours on the real ground — and each is drawn over the ones listed '
      + 'above it; drag a row\'s ⠿ grip (or focus it and use the arrow keys) to change the order. '
      + 'The mix and the order are remembered. Below that the panel holds more than fits its first screenful — '
      + 'LiDAR contours, wind regions, line-of-sight checks, survey marks, ACMA licensing — '
      + 'and the legend\'s last line names whichever of them are currently off.',
      '<strong>Rainfall heat map</strong>, under the rivers in Layers, paints the rain the network\'s own '
      + 'gauges have measured as a heat map between them: pick the window (the last hour to the last week, '
      + 'since 9 am, or the 24 hours to 9 am) and the rain fallen or its heaviest hour, and set its opacity '
      + 'and how far each gauge\'s figure spreads — nothing is painted beyond that, because it is the gauges, '
      + 'not radar. Zoom in for each gauge\'s figure beside its station; <strong>▶ Play the last 24 hours</strong> '
      + 'shows the rain hour by hour.',
      'In the Calm look the map starts quiet: the pale <strong>Light</strong> base map (<strong>Dark</strong> '
      + 'in the dark theme), every link in one colour, and waterways, survey marks, wind regions, road '
      + 'parcels, property boundaries, the backbone paths, the arrowheads and the forecast outlines '
      + 'all off. The top of Layers names whichever are still off, with '
      + '<em>Turn them all on</em>; tick any one to have it back, and it stays the way you leave it.',
    ],
    figure: {
      title: 'Draw & measure',
      svg: `
      <svg viewBox="0 0 300 176" role="img" aria-labelledby="fig-draw-t fig-draw-d">
        <title id="fig-draw-t">Drawing a measured path between two stations</title>
        <desc id="fig-draw-d">A line snapped between a field station and a repeater, carrying its
          own length and bearing, with a circle drawn beside it to an exact radius.</desc>
        <circle cx="68" cy="48" r="25" fill="none" stroke="var(--draw)" stroke-width="1.6"
                stroke-dasharray="4 3"/>
        <line x1="68" y1="48" x2="93" y2="48" stroke="var(--draw)" stroke-width="1.4"/>
        <circle cx="68" cy="48" r="1.8" fill="var(--draw)"/>
        <text x="72" y="43" font-size="8.5" text-anchor="middle" fill="var(--draw)">25 km</text>
        <line x1="58" y1="126" x2="228" y2="64" stroke="var(--draw)" stroke-width="2.2"
              stroke-linecap="round"/>
        <g transform="rotate(-20 143 95)">
          <text x="143" y="71" font-size="9" text-anchor="middle" fill="var(--draw)"
                font-weight="600">Mt Stuart &#8594; Durikai</text>
          <text x="143" y="83" font-size="9" text-anchor="middle" fill="var(--draw)">42.1 km @ 073&#176;</text>
        </g>
        <circle cx="58" cy="126" r="11" fill="none" stroke="#ffc400" stroke-width="1.6"
                stroke-dasharray="3 3"/>
        <circle cx="58" cy="126" r="5.5" fill="var(--role-field)" stroke="#fff" stroke-width="1.6"/>
        <text x="58" y="150" font-size="9" text-anchor="middle" fill="var(--muted)">field station</text>
        <circle cx="228" cy="64" r="7.5" fill="var(--role-repeater)" stroke="#fff" stroke-width="1.6"/>
        <text x="228" y="44" font-size="9" text-anchor="middle" fill="var(--muted)">repeater</text>
      </svg>`,
      steps: [
        'Open <strong>Draw &amp; measure</strong> from the side panel\'s rail and pick '
        + '<em>Line</em>. The cursor becomes a crosshair and clicks pass through the pins to the '
        + 'map underneath, and the panel stays open beside the map while you work. (On a phone the '
        + '✏️ is in the rail that ⋮ at the top right brings out, and its panel is a drawer over the '
        + 'map: pick <em>Line</em>, then tap the dimmed map beside the drawer to put it away and '
        + 'draw — the tool stays armed.)',
        'Click near one station, then near the other, and double-click (or <em>Finish</em>) to end '
        + 'the line. Within about 15 px of a pin the click <strong>snaps</strong> to that '
        + 'station\'s exact coordinates — the ring in the drawing is what says the next click will.',
        'The line now carries its own length and bearing, and is named after the two stations '
        + 'rather than after two lat/lon pairs.',
        'Type over its numbers in the list to make it exact — a radius of <code>25</code> km, or a '
        + 'bearing and a distance instead of a second coordinate. Typing releases the shape from '
        + 'whatever it was snapped to.',
        '<strong>&#127758; KML &#11015;</strong> at the top of the panel hands the whole drawing to '
        + 'Google Earth — every shape in the colour it was drawn in, and a pin for each station a '
        + 'circle or a box encloses or a line runs between. Each shape lists the stations it holds, '
        + 'and each of those stations lists the shapes it is in.',
      ],
      caption: 'A two-point line also feeds the elevation profile and the link budget under the '
             + 'map. Esc cancels the shape in progress; Esc again puts the tool away. Nothing here '
             + 'is saved — reloading clears it — so a drawing worth keeping goes out as a KML. '
             + 'All of it works in ⛰️ 3-D too: the drawing lies on the terrain, and a click lands '
             + 'on the ground under the pointer.',
    },
    links: [{ label: 'Who may edit, and what to do when nobody can get in', href: 'docs/access.md' },
            { label: 'Site exposure on the station card — what each row means, its sources and limits',
              href: 'docs/site-exposure.md' }],
    related: ['passranges', 'maps', 'inspections'],
  },

  lookaround: {
    summary: 'Hold a phone up and turn round: the stations the way it faces are pinned over the camera\'s '
           + 'picture, each with its type in a letter of its colour — <strong>F</strong> field (green), '
           + '<strong>R</strong> repeater (blue), <strong>B</strong> base (red) — and the Bureau\'s forecast and '
           + 'information locations ringed in pink — solid and dashed — and tagged <em>Forecast</em> or <em>Info</em>, as the '
           + 'Stations map outlines them. One pin a direction: the nearest '
           + 'station that way, named, with a count of how many more stand behind it. The slider sets how far out '
           + 'it looks, and the letters at the foot switch a type off. Tap a pin for the station\'s number, its '
           + 'ALERT IDs, how far and which way, the rest of that direction, and <em>Show on the map</em>, which '
           + 'opens the Stations tab on it.',
    watch: [
      'North is <em>true</em> north: the compass is corrected by the World Magnetic Model\'s declination, '
      + 'about 11° in Brisbane. Phone compasses are often 5–15° out — aim at a station you can see, tap its pin '
      + 'and press <em>I\'m facing it</em> to bring every pin into line.',
      'Forecast and information locations come from the Bureau\'s Service Level Specification: at a forecast '
      + 'location it predicts a height, at an information location it reports and classifies heights without '
      + 'predicting them. A station the document doesn\'t name has no tag — that is detail we don\'t have, not a '
      + 'station that is neither.',
      'It shows the stations the Stations tab\'s filters leave, so a filter set there applies here — and a '
      + 'station that seems to be missing may simply be filtered out.',
      '<em>From the map\'s centre</em> does the same without GPS or the camera, standing where the Stations map '
      + 'was last looking; on a computer, drag or press ← and → to turn. It wakes up once the Stations tab has '
      + 'been opened on this device.',
      'The camera\'s picture stays on the phone: nothing is recorded or sent. The view keeps the screen awake '
      + 'while it is open and lets it sleep again when it closes.',
    ],
    related: ['stations', 'camera', 'photos'],
  },
  nearby: {
    summary: 'The stations closest to where you are standing, nearest first, each with how far it is and '
           + 'which way. Press <strong>Use my location</strong> and allow it once; with no GPS, '
           + '<em>From the map\'s centre</em> measures from where the Stations map was last looking instead. '
           + 'Pick a station for what a visit needs in one place: <strong>Start inspection</strong> opens the '
           + 'inspection sheet already filled in with it, <strong>Photos</strong> opens the Field Camera with it '
           + 'chosen, <strong>Directions</strong> hands its position to your maps app, and <em>Show on the map</em> '
           + 'opens the Stations tab on it. Under them, whether it is reporting — the station card\'s '
           + '<em>Health</em> lines, each a way into Station Health.',
    watch: [
      'The list follows the Stations tab\'s filters, so a station that seems to be missing may simply be '
      + 'filtered out there.',
      'Your position stays on this device: it is used to sort the list and is never sent or kept. The list '
      + 'is measured once when you press the button, not tracked — press <em>Refresh</em> after you have moved.',
      'Distances are in a straight line, not by road. Directions is your maps app\'s route, from wherever it '
      + 'thinks you are.',
    ],
    related: ['inspections', 'camera', 'lookaround'],
  },
  maps: {
    summary: 'Browses the bundled Radio-path PDF maps by region, and suggests the relevant map for '
           + 'a given station. The right-hand side lists every map until you open one — with its '
           + 'region, catchments, radio networks, places, sheet size and date, and a thumbnail of '
           + 'the sheet — and the left-hand side filters that list: pick a basin on the Queensland '
           + 'drawing or a region chip, or type a station name, ALERT address or site number to '
           + 'put the maps it is likely to be on first. <strong>Tiles</strong> shows the '
           + 'thumbnails big; <strong>‹ Back to list</strong> leaves a map.',
    watch: [
      'A suggested map is a <strong>suggestion</strong>. Only a station carrying a recorded radio '
      + 'network gets an authoritative answer; for everything else the station\'s coordinates are '
      + 'projected onto the basin drawing, and that projection is a least-squares fit averaging '
      + 'about <strong>34 km</strong> of error. Near a basin boundary it will name the wrong '
      + 'catchment, which is exactly why the result is not written back into the station file as '
      + 'data.',
      'The maps are <strong>PDFs shipped with the app</strong>, not a live layer — they are as '
      + 'current as the day they were drawn, and nothing on the Stations map feeds them. This tab '
      + 'works with no station file loaded at all; only the search half needs one.',
    ],
    related: ['stations'],
  },

  passranges: {
    summary: 'Which repeaters have a pass range covering a station\'s AlertIDs. Stations no repeater '
           + 'covers are flagged as orphans. Each repeater\'s own list — its pass ranges, what it is heard '
           + 'relaying and the stations it carries — is the 🔁 Repeaters tab, beside this one. The filter '
           + 'box takes a name, a station number, an address or a pasted list of them, and the address '
           + 'cards and the orphans follow it. <strong>Allocate an ALERT address</strong> sets addresses aside for a '
           + 'new station, in the datastore for everybody, so two people planning two sites cannot pick '
           + 'the same one. Under it, a card each draws how full the addresses are: <strong>All '
           + 'addresses</strong>, every address of a hub — or of every hub together — round one wheel '
           + '(point at a wedge for the repeaters that carry it); the <strong>Address grid</strong>, the '
           + 'same a hundred to a row; the <strong>Address map</strong>, whose numbered circles are the '
           + 'free addresses a region has left; and <strong>Address space</strong>, each repeater\'s pass '
           + 'ranges, or each radio network\'s with a lane a repeater. The <strong>ALERT / ALERT2</strong> switch '
           + 'at the top turns the page to <strong>ALERT2 IDs</strong>: every ALERT2 ID from the stations, the slot table and '
           + 'what the base stations heard in 90 days, with checks — heard but held by no station, shared without sensor '
           + 'numbers, not heard — and a finder for the next free ID.',
    watch: [
      '<strong>ALERT2 IDs are their own numbers.</strong> 1–65,534, not the legacy 1–8,191: the same number in each is '
      + 'two different things. Stations at one site may share an ALERT2 ID — a weir\'s headwater and tailwater gauges on '
      + 'one logger — when each station\'s sensors carry their own sensor numbers (the editor\'s <em>A2 slot</em>).',
      '<strong>Free means free in the hub.</strong> The Bureau\'s hubs reuse addresses — Brisbane\'s '
      + '6039 is a river gauge, Perth\'s an orchard — so an address is in use when a station in the '
      + 'same hub holds it, set aside when an allocation does, and free otherwise. An allocation is '
      + 'only a reservation: the address becomes a station\'s when its sensor is saved with it in the '
      + 'station editor, and the card then says it was taken up and offers to release it.',
      'The suggestion is the <strong>smallest free run that fits</strong>, not the first, so a big '
      + 'block stays whole for a station that needs one. Type a first address to choose your own; '
      + 'the card says what is wrong with it before anything is sent, and the datastore refuses one '
      + 'a station holds or somebody has set aside even if the card could not see it.',
      'Signed out, or before your account is approved, the allocations cannot be read and the '
      + 'pictures show the register alone. Setting addresses aside needs an editor.',
      '<strong>Orphaned usually means unrecorded, not unserved.</strong> A station is orphaned '
      + 'here when no repeater\'s <em>recorded</em> pass ranges cover any of its addresses — and '
      + 'only 88 stations in the file carry a pass-range block at all. A site plainly reporting '
      + 'every day can still be listed here; what that is evidence of is a repeater whose windows '
      + 'nobody has written down.',
      'A station is only treated as a repeater when it <strong>carries pass ranges</strong>. An '
      + 'entry tagged <code>repeater</code> with no pass-range block is a field station that was '
      + 'mis-tagged on import, and it is left out of the matching rather than matching nothing.',
      'On an address search the <strong>one range that picked the station up is marked</strong>, '
      + 'which is the question this tab is usually open for. Matched stations are pulled to the '
      + 'front of the "first 10" in each row, so the mark is visible on a repeater kept because of '
      + 'a station eighty names down the list.',
    ],
    figure: {
      title: 'What a pass range is',
      svg: `
      <svg viewBox="0 0 300 150" role="img" aria-labelledby="fig-pr-t fig-pr-d">
        <title id="fig-pr-t">A hop chain, and the address windows behind it</title>
        <desc id="fig-pr-d">A field station hops through a repeater to a base station; below, two
          address windows on a number line, with one address falling outside both and so
          orphaned.</desc>
        <line x1="52" y1="30" x2="128" y2="30" stroke="var(--map-line)" stroke-width="2"/>
        <line x1="172" y1="30" x2="248" y2="30" stroke="var(--map-line)" stroke-width="2"/>
        <circle cx="38" cy="30" r="6" fill="var(--role-field)" stroke="#fff" stroke-width="1.5"/>
        <circle cx="150" cy="30" r="8" fill="var(--role-repeater)" stroke="#fff" stroke-width="1.5"/>
        <circle cx="262" cy="30" r="7" fill="var(--role-base)" stroke="#fff" stroke-width="1.5"/>
        <text x="38" y="50" font-size="8.5" text-anchor="middle" fill="var(--muted)">field</text>
        <text x="150" y="50" font-size="8.5" text-anchor="middle" fill="var(--muted)">repeater</text>
        <text x="262" y="50" font-size="8.5" text-anchor="middle" fill="var(--muted)">base</text>
        <text x="150" y="72" font-size="9" text-anchor="middle" fill="var(--text)">forwards these address windows:</text>
        <line x1="20" y1="104" x2="280" y2="104" stroke="var(--border)" stroke-width="1.5"/>
        <rect x="34" y="96" width="64" height="16" rx="3" fill="var(--role-repeater)" opacity=".22"
              stroke="var(--role-repeater)" stroke-width="1.2"/>
        <text x="66" y="128" font-size="8.5" text-anchor="middle" fill="var(--muted)">1001–1199</text>
        <rect x="126" y="96" width="58" height="16" rx="3" fill="var(--role-repeater)" opacity=".22"
              stroke="var(--role-repeater)" stroke-width="1.2"/>
        <text x="155" y="128" font-size="8.5" text-anchor="middle" fill="var(--muted)">2400–2499</text>
        <line x1="238" y1="92" x2="238" y2="116" stroke="var(--bad)" stroke-width="2"/>
        <text x="238" y="128" font-size="8.5" text-anchor="middle" fill="var(--bad)">6128</text>
        <text x="238" y="88" font-size="8.5" text-anchor="middle" fill="var(--bad)">orphaned</text>
      </svg>`,
      steps: [
        'A repeater forwards an address only if that address falls <strong>inside one of its '
        + 'windows</strong>, and outside every one of its exclusions. Nothing else decides it — '
        + 'not distance, not which network the station is on.',
        'So the hop chain is arithmetic over intervals: put an address in the filter box here or on '
        + 'the 🔁 Repeaters tab and what comes back is every repeater whose windows contain it, with '
        + 'the covering window marked.',
        'An address covered by no window anywhere is <strong>orphaned</strong> — the red mark. '
        + 'That is the tab\'s headline count, and the caveat above is what it usually means.',
      ],
      caption: 'Windows are inclusive at both ends and a repeater may carry any number of them. '
             + 'Two distant sites sharing one window is normal and is why the Stations map caps '
             + 'how long a drawn link may be.',
    },
    related: ['stations', 'repeaters', 'bitflipper', 'export', 'repdelays', 'pathtest'],
  },

  rf: {
    summary: 'Licensed transmitters near each repeater that could be stepping on it, read out of '
           + 'the ACMA register. Pick a repeater and the candidates are ranked against it, with a '
           + 'frequency strip plot of every licensed carrier around its RX channel and a helper '
           + 'for testing whether your corruption timestamps cluster in business hours.',
    watch: [
      '<strong>The register only knows what is licensed.</strong> An unlicensed transmitter, a '
      + 'faulty one splattering outside its allocation, a spurious emission and an amateur '
      + 'operator are all invisible here, and any of them can be the actual cause. An empty '
      + 'candidate list is not a clean site.',
      'A score <strong>ranks, it does not measure</strong>. Line-of-sight is not yet assessed, so '
      + 'every candidate carries the same 0.7 factor for it — a transmitter with a mountain in the '
      + 'way scores exactly like one you can see. Open the card to read the components rather than '
      + 'trusting the total.',
      'Only repeaters with a <strong>recorded RX frequency</strong> can be anchored on, which is '
      + '88 of them. A repeater absent from the picker has not been cleared; it has no frequency '
      + 'on file, and backfilling <code>rx_mhz</code> is the highest-value data task this layer '
      + 'has.',
    ],
    related: ['rfchanges', 'workbench', 'stations'],
  },

  rfchanges: {
    summary: 'What changed on the air, and when, from the same ACMA register. Use it to line a '
           + 'station going bad up against something new appearing near it.',
    watch: [
      'Register dates are <strong>administrative</strong>. An authorisation date is an upper bound '
      + 'on when a transmitter could have come on air, not the day it did — licences are often '
      + 'authorised well before anything is switched on.',
      'A single extract can never show a <strong>removal</strong> or a prior value, so the timeline '
      + 'answers "what appeared" and only the snapshot diffs answer "what changed". The diffs start '
      + 'at the second archived month — nothing before the first one is observable, and a month '
      + 'nobody captured can never be recovered, because ACMA publishes today\'s register rather '
      + 'than a back catalogue.',
      'A new carrier is often <strong>not the one on your frequency</strong>. Adding one device to '
      + 'a mast forms a new third-order product with every carrier already on it, and the tool '
      + 'reports which of those products are new — the offender can be nowhere near 151.5 MHz.',
    ],
    related: ['rf', 'workbench'],
  },

  workbench: {
    summary: 'Works one interference case end to end. Name the affected stations and the analysis, '
           + 'the candidate transmitters and a suggested next check are assembled around them. Five '
           + 'competing explanations are scored in parallel and the losing ones stay on screen, '
           + 'because which hypothesis is <em>second</em> is most of what decides the next site '
           + 'visit.',
    watch: [
      'It never says <strong>cause</strong>, and that is a rule rather than a hedge — it says '
      + '"most consistent with", shows the arithmetic behind every score, and names the one '
      + 'observation most likely to change the answer. A confound it can see, it states: your '
      + 'affected stations usually share both a repeater and a patch of ground.',
      'The <strong>misattribution check runs first</strong>, before anything else is presented. '
      + 'Two "affected" stations whose ALERT addresses are one bit apart may be one real victim '
      + 'and one ghost of the same corrupted packets — which would change the selection the whole '
      + 'case is built on. Flagged pairs link straight into the Bit Flipper.',
      'The repeater hypothesis is only as good as the <strong>pass-range data</strong>, and much '
      + 'of it is missing. The Workbench reports per case how many of your affected stations have '
      + 'no routing at all rather than quietly scoring them as unexplained.',
      'A saved case lives in <strong>this browser</strong>, and sharing one means sharing a URL '
      + 'with the whole investigation encoded in it — the station sets, the onset date and the '
      + 'symptom all travel in the link.',
    ],
    related: ['rf', 'rfchanges', 'bitflipper', 'reception'],
  },

  reception: {
    summary: 'What the receivers heard, where, and how strongly — and which transmitter is sending '
           + 'bad packets. Every frame a Quansheng, RTL-SDR or ERT-A2 card hears is logged with its level '
           + 'and the receiver\'s position, and every base station\'s <strong>stored readings</strong> '
           + 'can be read in too; bad copies are laid against the repeaters whose pass ranges could have '
           + 'carried them.',
    watch: [
      '<strong>It works without moving.</strong> A bad copy of an address can only have come through a '
      + 'repeater that passes that address, so even one fixed receiver narrows the field: blame is split '
      + 'among the possible repeaters, and the one common to several stations\' bad copies collects it.',
      '<strong>Positions sharpen it.</strong> With a GPS card on the Serial Monitor (any USB GPS puck) or a '
      + 'phone\'s location, bad copies get louder nearer the repeater sending them; the table gives the '
      + 'correlation and the map shows where they were loudest. A drive past the suspects is the test.',
      '<strong>Each packet is read in its context.</strong> A station\'s own two sensors in one burst '
      + 'are never a flip of each other; between two stations\' addresses, the frame in line with its own '
      + 'address\'s other reports is the original and the other its ghost, and two that are both in line '
      + 'are both kept; a gauge tipping through a storm is reporting. The stored readings carry no '
      + 'position, so each is placed by the area its receiver hears — enough to rule out repeaters out of '
      + 'reach.',
      'It <strong>narrows; it does not convict</strong>. Two stations with nearby addresses and no other '
      + 'reports to set them against can still look like a flip, a missing pass range hides a path, and no '
      + 'repeater delays are recorded yet, so timing is not used. Confirm on site.',
      'Receptions are <strong>kept in this browser</strong> and, from a receiver sending to Flood-Net, in '
      + 'the database (editors only — they say where a vehicle was). Export a drive as CSV or GeoJSON '
      + 'and load it on another computer.',
      '<strong>Site surveys</strong> (editors): an RPi ALERT base station left at a candidate repeater or '
      + 'base-station site for a day or three, network or not, sends what it heard there when it is next '
      + 'on a network. Pick one under <em>Site surveys</em>: each station it heard, how many of the '
      + 'transmissions the network stored from it the site caught while listening, what the site heard '
      + 'that no base station stored, and its signal and SNR — with a line on the map from the site to '
      + 'each station, coloured by how much got through.',
    ],
    links: [{ label: 'The Reception Map and a vehicle rig', href: 'docs/reception-map.md' }],
    related: ['health', 'serial', 'workbench', 'bitflipper', 'network'],
  },

  bitflipper: {
    summary: 'What else could this ALERT address have been? Flips one bit up to N bits of a decimal '
           + 'address and cross-references every variant against the station file, live as you type. '
           + 'Two ways in: the address box here, or the <strong>Flip</strong> link on any sensor row '
           + 'in the station editor, which arrives with that row\'s address already entered.',
    watch: [
      'Flipping more bits is combinatorial — <code>C(16, N)</code> variants. Past two or three bits '
      + 'the useful view is <em>show only matched addresses</em>; the render cap is there to stop '
      + 'the table, not to tell you the search finished.',
      'An ALERT address is <strong>only unique within a region</strong>: 614 of the file\'s 5,122 '
      + 'addresses belong to more than one station. So a variant that matches is a candidate, and '
      + 'a variant matching two stations 1,200 km apart is the normal case rather than a data '
      + 'error.',
      'The <strong>ARRO base URL</strong> box on this tab is not local to it — its host drives '
      + 'every ARRO link in the app, including the launcher\'s and the ones in map popups. A base '
      + 'that will not parse falls back to the default rather than producing a broken link.',
    ],
    related: ['network', 'packets', 'passranges', 'bitbench'],
  },

  flipsources: {
    summary: 'Who is corrupting the network\'s ALERT readings. Every corrupted copy a base station has '
           + 'heard — a reading one or two bits from a real one, a moment after it — is put down to a '
           + 'transmitter two ways: <strong>by carrier</strong>, the transmitter whose carrier frequency it '
           + 'came on (definite, since RPi ALERT 0.14 measures carriers), and <strong>by pass range</strong>, '
           + 'shared between every repeater that passes its address (circumstantial, but for every copy). '
           + 'Then the repeaters are ranked against the network\'s rate and put on a map, with the stations '
           + 'being corrupted, what they became, and the hours it happens.',
    watch: [
      'A repeater with a broad pass range collects a big <strong>share</strong> just by passing many '
      + 'stations. Compare the <strong>rate</strong> — its share over what it carried — against the '
      + 'network\'s, and look at <strong>only it could have</strong>.',
      'It narrows; it does not convict. A repeater whose receiver hears interference passes on what it '
      + 'heard, so the corruption entered at its site, but its radio may be fine. Confirm with a receiver '
      + 'parked beside it.',
      'Built by the server every hour from the last 7 or 30 days. Copies heard before the receivers '
      + 'measured carriers have no sender, and are weighed by pass range only.',
    ],
    links: [{ label: 'Investigations — strange data we have looked into, and what was behind it',
              call: "switchTab('investigations')" }],
    related: ['bitflipper', 'health', 'reception', 'workbench', 'bitbench', 'investigations'],
  },

  bitbench: {
    summary: 'A bench for the bits a station sends and the faults that change them. Type a number and see it as '
           + 'decimal, binary and hex, every bit a button to flip, and the operations a fault performs — shift, rotate, '
           + 'invert, reverse, Gray code — one press away. Build an ALERT frame and watch its 40 bits go out as tones. '
           + '<strong>Where faults happen</strong> is a model site in 3-D — a gauge, a repeater on the far hill, and a hill, '
           + 'a shed, a truck, another gauge, a pager mast, a phone tower, a storm and an electric fence between them — which '
           + 'tours the faults one at a time, ten seconds each, lighting the place each happens with a close-up of what goes '
           + 'wrong there; drag it sideways to turn it. The Faults section moves with it, fault for fault, and its settings '
           + 'drive the site and the close-up; picking a fault or moving a setting holds the tour there. Pick one of fourteen faults — weak signal, impulse noise, reflections, a collision, intermodulation, '
           + 'crystal drift, a PLL slow to lock, a fast or slow clock, tones out of balance, and five wiring and decoder '
           + 'faults — and see it happen to the frame, bit by bit. <strong>Send a batch</strong> and the bench reads the '
           + 'fingerprint the faults leave: where in the frame the flips land, which way they go, whether the frame was '
           + 'thrown out or got through, and at what hours. <strong>Whodunnit?</strong> hides the fault and asks you to '
           + 'name it from its fingerprint, and <strong>Your readings</strong> reads pairs you paste in — what should '
           + 'have arrived, and what did — the same way.',
    watch: [
      '<strong>The faults are models.</strong> The frame is exact — ALERT Binary, four 10-bit words at 300 baud — and '
      + 'so is the arithmetic (151.5 Hz to a ppm, 2f₁ − f₂, a UART reading each bit from its start edge). How a '
      + 'receiver turns signal into bits is a textbook model, so the bench shows the <em>shape</em> of each fault\'s '
      + 'damage, not any one radio\'s figures.',
      'ALERT Binary has <strong>no CRC</strong>: eight fixed check bits and the start and stop bits are all that guard '
      + 'a frame, so a flip in any of the 24 bits carrying the address and value passes. That is why ghosts exist — '
      + 'and why a fault that strikes the ends of words (a clock) is mostly caught while one that strikes the reading '
      + 'bits is not.',
      'A fixed rule — every reading doubled, mirrored or scrambled the same way — is wiring or a decoder setting, '
      + 'never radio. Radio faults are random in which bits they take; what they share is <em>where</em> and '
      + '<em>when</em>.',
      'A device set to reduce motion starts every drawing still, with the frame at its end; ▶ Keep sending runs it. '
      + 'The site holds on one fault too, still; ⏵ Tour the faults steps through them.',
      'The site is a model, not a map: nothing in it is to scale. Its close-ups quote the bench\'s own figures, worked from '
      + 'the fault\'s settings as they stand — where the model has a channel for the fault, the close-up sends a frame through it.',
    ],
    related: ['biterrors', 'flipsources', 'bitflipper', 'propagation'],
  },

  network: {
    summary: 'The Bit Flipper\'s question asked of the whole file at once: ALERT addresses are '
           + 'nodes, a ghosting relationship between two of them is an edge, and the answer is '
           + 'drawn as a force layout with a geographical map beside it. What can be filtered and '
           + 'coloured by is generated from the data, so a new sensor type or network appears here '
           + 'without anybody adding a checkbox.',
    watch: [
      '<strong>Two kinds of edge in one graph, deliberately.</strong> A plain line is arithmetic — '
      + 'these two addresses are one bit apart, which is symmetric and true of ~23,700 pairs. An '
      + 'arrow is an observation with an evidence file behind it. The only question worth asking '
      + 'is which of the arithmetic pairs was ever actually seen ghosting, and separating them '
      + 'into two views would have hidden it.',
      'A node that resolves to no station in the loaded file is <strong>drawn grey and dashed, not '
      + 'dropped</strong> — a confirmed relationship pointing at an address the station file has '
      + 'never heard of is a finding. Where several stations claim one address and the evidence '
      + 'names none of them, that end is left unresolved rather than attributed to whichever came '
      + 'first.',
      'The graph draws the <strong>first 400 matching nodes</strong> and says how many matched. '
      + 'The cap is drawing cost, not arithmetic — filter down rather than reading the picture as '
      + 'the whole answer.',
    ],
    related: ['bitflipper', 'stations', 'workbench'],
  },

  packets: {
    summary: 'Decodes and encodes ALERT / ERTS messages against the Bureau\'s <em>ERTS Data '
           + 'Formats</em> specification. Paste a 40-bit framed message, a 32-bit payload or eight '
           + 'hex digits and it is tried against every known format, with check bits and CRC '
           + 'validated and framing polarity detected. A colour-coded bit map shows which bits '
           + 'belong to which field.',
    watch: [
      'Several formats can decode the same bits — the one highlighted is the <strong>best '
      + 'match</strong>, being the one whose check bits and CRC all pass, not the only reading. '
      + 'The others stay on screen for that reason.',
      '<strong>A2C is decode-only, and nothing in it can be checked.</strong> It is offered for '
      + '32-bit input alone: the four-byte form an address and value take inside an ALERT2 '
      + 'concentration payload, with no framing and no CRC — its fourth byte is a time offset, the '
      + 'seconds a repeater held the reading, not a status. Whole serial lines of it belong on the ALERT2 tab.',
      'A decoded address is matched against the <strong>loaded Flood-Net file first</strong> (shown '
      + 'with a badge) and only then against the bundled 2021 national address list. An address is '
      + 'unique within a region and not nationally, so a name here is a candidate rather than an '
      + 'identification.',
    ],
    links: [{ label: 'ERTS Data Formats — the specification this decodes against',
              href: 'docs/BOM spec erts_data_formats_doc.pdf' }],
    related: ['bitflipper', 'alert2', 'serial'],
  },

  alert2: {
    summary: 'Decodes what an ELPRO ERT-A2 puts on its serial ports. The unit emits two different '
           + 'things on two different ports and they do not carry the same information, so the tab '
           + 'sniffs which of the two it has been handed rather than asking.',
    watch: [
      'Rainfall in millimetres is <code>raw × mm per tip</code>. A station\'s recorded '
      + '<code>TBRGbucketSize</code> wins where there is one, and the per-capture <em>mm per '
      + 'tip</em> box (0.2 by default) is the fallback everywhere else — which today is '
      + 'everywhere, since no station carries a recorded bucket size yet. The rule beside each '
      + 'converted value says which of the two it used; a millimetre figure headed for a report '
      + 'should be read with that.',
      '<strong>The two ports do not carry the same information</strong>, so which one a capture '
      + 'came off decides what you can ask of it. The USB binary framing is the only one carrying '
      + '<strong>RSSI</strong>; the RS232 ASCII line is the only one carrying the receiver\'s own '
      + 'clock. The tab sniffs which it was handed rather than asking, and says what is missing '
      + 'instead of inventing it.',
      'A log can be <strong>watched as it grows</strong>: drag it onto the tab from File Explorer. That still '
      + 'works where a policy has switched the browser\'s file picker off, and <em>Watch a log file…</em> says '
      + 'so when it has. For a live dashboard of the same decode, the Serial Monitor\'s ERT-A2 card follows '
      + 'a log, or the unit\'s port, the same way.',
      'Addresses matching exactly one station are what <strong>fix where a capture is</strong>, '
      + 'and an ambiguous address is then resolved to whichever candidate is near them. Two '
      + 'stations 6 km apart carrying the same addresses cannot be told apart by anything in the '
      + 'frame, so those are reported as ambiguous rather than guessed.',
      'On an ASCII capture the summary reports the gap between the receiver\'s clock and the '
      + 'network\'s frame time — a <strong>clock skew</strong> of hours is an AM/PM error on the '
      + 'unit rather than a decode fault. A binary capture has no receiver clock in it to compare, '
      + 'and says so.',
    ],
    related: ['serial', 'packets'],
  },

  hfem: {
    summary: 'Decodes the Bureau of Meteorology\'s Hydro Field Event Message format — the ASCII '
           + 'name-value line a logger pushes when a sensor trips or an inactivity timer expires. '
           + 'Paste one or a whole capture; each is decoded, matched to a station where the site '
           + 'number allows it, and reported honestly where it cannot be.',
    watch: [
      '<strong>The <code>T3</code> timestamp is the one to check.</strong> Its offset is the hours '
      + 'to <em>add</em> to reach UTC, which is the opposite of ISO 8601 and of every convention a '
      + 'reader is likely to have met: <code>20100727130000-10</code> is 03:00 UTC, not 23:00. The '
      + 'tab always shows the resolved instant beside the stamp as written so the arithmetic can '
      + 'be checked by eye, and it badges a computed UTC as computed.',
      '<strong>Raw and translated are different claims.</strong> Scheme <code>R_1-0</code> and '
      + 'scheme <code>R_1-6</code> both say rainfall: one is an integer counter whose engineering '
      + 'meaning is a site configuration that is <em>not in the message</em>, the other is '
      + 'millimetres as the logger scaled them. Nothing here converts a counter — a value shown '
      + 'with a unit was transmitted with that unit.',
      '<strong><code>M=1</code> is a property of the message, not of a reading.</strong> It means '
      + 'the station was in maintenance and the spec\'s meaning is "do not use this in '
      + 'production" — a technician may have been tipping the gauge. It is drawn as a banner '
      + 'across the whole message rather than as a column, because a column is what the eye skips.',
      'A raw counter carries the ceiling it wraps at, and the tab flags one within 5% of it. A '
      + 'rainfall counter at 2,043 of 2,047 is about to roll, and "the counter wrapped" and "the '
      + 'sensor jumped" are the same two numbers if you find out afterwards.',
      '<strong>HFEM has no checksum.</strong> The <code>|NN:</code> footer is the only integrity '
      + 'check the format has, so a structurally faulty line is rejected outright with the '
      + 'decoder\'s reason rather than half-decoded — a truncated message with three of five '
      + 'sensors intact must not land three readings. Every other message in the capture decodes '
      + 'independently of it.',
    ],
    related: ['alert2', 'packets', 'msglog'],
    links: [
      { label: 'HFEM ingest — the wire formats and what the bridge does with them', href: 'docs/ingest-hfem.md' },
      { label: 'BoM HFEM v1.0 — the specification this decoder implements', href: 'archive/BoM HFEM v1.0.pdf' },
    ],
  },

  serial: {
    summary: 'Streams live output from serial devices over the browser\'s Web Serial API — as many '
           + 'ports at once as the machine has, each an independent card with its own settings. A '
           + 'Quansheng radio on the ALERT receiver firmware becomes a dashboard with its own controls, '
           + 'an ELPRO ERT-A2 decodes as it arrives, and an RTL-SDR stick (Blog V2, V3 or V4, over WebUSB — '
           + 'or on a Raspberry Pi, read through PuTTY\'s log) decodes ALERT off the air itself. Where the '
           + 'browser will not open a port, a card follows the log file PuTTY writes instead.',
    watch: [
      '<strong>No Web Serial? Use PuTTY\'s log.</strong> Open the port in PuTTY with logging on '
      + '(Session → Logging → <em>All session output</em>) and <strong>drag the log file onto the tab</strong> '
      + '— or the folder it logs into, to follow its newest file. It is read every second as it grows, and '
      + 'that works where IT has switched off both Web Serial and the browser\'s file picker. Picking the file '
      + 'with an ordinary file dialog cannot do it: the browser refuses to read a picked file again once it has '
      + 'changed. A followed card only listens — PuTTY holds the port — so a radio\'s console buttons copy '
      + 'their command for pasting into PuTTY.',
      '<strong>A card can be a base station.</strong> <em>Send to Flood-Net</em> on a Quansheng, ERT-A2 or '
      + 'RTL-SDR card posts every reading it decodes into the database, with an ingest token for this '
      + 'computer, tagged with the receiver so its readings can be told from every other ingest point\'s. '
      + 'With no GPS, its location is approximate — the browser\'s, a station\'s, typed in, or the middle '
      + 'of the stations it hears — and is recorded as approximate. A reading from a log\'s history goes '
      + 'only with a time of its own, and a demo never sends.',
      'An <strong>RTL-SDR needs the computer to let go of it</strong> before the browser can '
      + 'have it: the WinUSB driver on Windows (the card\'s one-click installer, or Zadig — '
      + 'without it the stick is not even in the list), the DVB-T driver unloaded on Linux, '
      + 'nothing on a Mac — the same step rtl_sdr and SDR# need. Where that cannot happen — WebUSB '
      + 'off by policy, no administrator — <strong>put the stick on a Raspberry Pi</strong>: it decodes with '
      + 'the same code and prints what it hears on a serial port, for PuTTY to log and the card to follow. '
      + 'Gain is ADC headroom, not SNR: keep the histogram\'s end bins empty.',
      'ALERT Binary has <strong>no checksum</strong>. Off the air, a reading is only as good as '
      + 'its votes, and a strong burst can throw a one-bit ghost — the card reports those as '
      + 'shadows, not stations. Check the agency\'s own feed before acting on a value.',
      'Web Serial is a Chromium-only API, and it is refused outright on a page that is not '
      + 'HTTPS or localhost. A managed browser can also have it switched off by policy, in which '
      + 'case nothing on this tab will work until IT changes that — the linked page is written to '
      + 'be forwarded to them.',
      'A <strong>policy block looks nothing like a refusal</strong>: the port chooser is rejected '
      + 'instantly, without ever appearing. The tab reads that instant rejection as policy rather '
      + 'than as somebody cancelling the dialog, and says so — if you never saw a dialog, the '
      + 'machine said no, not you.',
      '<strong>Capture keeps running while you are on another tab.</strong> The connections live '
      + 'outside the page\'s render cycle, and the log is repainted from a capped scrollback when '
      + 'you come back — so a long unattended capture loses its oldest lines rather than its '
      + 'newest. <em>Save log</em> before <em>Clear</em>, and before the buffer laps.',
    ],
    links: [
      { label: 'Serial Monitor — what to ask IT for, and following PuTTY\'s log meanwhile', href: 'docs/serial-help.html' },
      { label: 'The Quansheng ALERT radio card', href: 'docs/serial-radio.md' },
      { label: 'A receiver card as a base station — tokens, tagging, location', href: 'docs/ingest-serial-monitor.md' },
      { label: 'The RTL-SDR card — sticks, drivers, and a hardware checklist', href: 'docs/serial-sdr.md' },
      { label: 'An RTL-SDR on a Raspberry Pi — for a PC that cannot reach USB', href: 'docs/sdr-pi.md' },
    ],
    related: ['alert2', 'packets'],
  },

  arro: {
    summary: 'Opens a station\'s page in ARRO (Contrail), where its telemetry actually lives. '
           + 'Search by name or number, or paste a raw id if you already have one.',
    watch: [
      'The two ids are not the same number. ARRO only accepts <code>site.db_id</code>, an arbitrary '
      + 'database index; <code>site.number</code> is the BoM station number. Handing ARRO the '
      + 'station number is the most common mistake here, and it fails by opening somebody else\'s '
      + 'station rather than by erroring.',
      '<strong>390 of 3,174 stations have no ARRO site id on file</strong>, and those degrade '
      + 'explicitly rather than silently: the search lists them with <em>none recorded</em> in the '
      + 'site-id column, map popups omit the link instead of rendering a dead one, and the editor '
      + 'says where the id would have come from. Nothing here invents one.',
      'The box also takes a <strong>pasted ARRO URL of any shape</strong> — an admin page, a '
      + '<code>devices[]=site|device</code> graph link, or a bare <code>3318|2</code> pair — and '
      + 'shows which ids it read out of it before you commit to opening anything.',
    ],
    related: ['arrodata', 'stations', 'bitflipper'],
  },

  arrodata: {
    summary: 'Reads ARRO\'s per-sensor CSV exports in the browser, links each one back to its '
           + 'station, runs the Bureau\'s 3-5-7 continuity filter over it and plots the result with '
           + 'a chart built for finding noise rather than presenting a trend. Nothing is uploaded — '
           + 'files are read in the tab and stay there.',
    watch: [
      'This tab is <strong>ARRO\'s</strong> numbers. Readings the base stations\' receivers heard off the air live '
      + 'next door on <strong>Field Data</strong>, and the two are never combined — different '
      + 'source of truth, different retention, different trust.',
      'The <strong>3/5/7 thresholds are in counts, not millimetres</strong>. A rain accumulator '
      + 'transmits tips; what a tip is worth is the gauge\'s bucket size, which is a separate fact '
      + 'the filter never sees. Setting a threshold as though it were millimetres is the quiet way '
      + 'to throw away a real record.',
      '<strong>Only two of the six filters are the specification\'s.</strong> The 3-5-7 test and '
      + 'rollover correction come from it; rate of rise, rate of fall, minimum/maximum and the '
      + 'repeat-collapsing minimum gap are this app\'s, run before the continuity walk, and each '
      + 'has its own switch so you can read the difference straight off the counts. '
      + '<strong>Rise and fall are two filters with two figures</strong>, because the fastest '
      + 'credible fall at a site is rarely the fastest credible rise — and an accumulator does not '
      + 'normally want the fall one at all, since it cannot fall except by wrapping or by '
      + 'corruption, which the rollover and 357 tests already own.',
      'Raw is <strong>never overwritten</strong> — filtering only produces a parallel verdict '
      + 'against each reading, every rejection can be clicked for the row and the reason, and the '
      + '<em>verdict</em> export is the artifact to keep when the question is what was thrown away.',
      'A file that will not link to a station still <strong>parses and plots</strong>. The link is '
      + 'read out of ARRO\'s own filename, so a renamed export falls back to the station number '
      + 'and then to saying plainly that it is not linked.',
      '<strong>Readings as a table</strong>, under the chart, is the same numbers without a mouse: '
      + 'one row per series for the window on screen, then the individual readings with the '
      + 'filter\'s verdict against each, marked with the same symbol the chart draws for it. It is '
      + 'capped at 300 rows and says when it has capped; <strong>⛶ Full screen</strong> raises the '
      + 'cap to 3,000 and gives the table the window, and the two export buttons are the uncapped '
      + 'answer.',
      '<strong>Readings can be edited, and the edits live only in this browser tab.</strong> Set '
      + '<em>Drag does</em> to <b>Select</b> and lasso a stretch (or tick rows in the table, or '
      + 'press <b>all in view</b>), then set a value, move the selection by an amount, scale it, '
      + 're-code its quality, drag it up or down on the chart, or delete it. The 357 walk re-runs '
      + 'on every change, so a spike deleted here stops dragging its neighbours down immediately, '
      + 'and both <b>Export</b> buttons write what is on screen. <strong>Nothing is written back '
      + 'to ARRO</strong> and closing the tab loses the lot — an edited series says so in the rail '
      + 'and carries a <em>revert</em> that puts its values back as loaded. Deleted rows do not '
      + 'come back.',
      '<strong>Demo data</strong> in the drop zone loads a real ARRO export shipped with the app; '
      + 'the list beside it picks which. <b>Durikai</b> is Durikai\'s rain accumulator, seven '
      + 'months, 14,942 readings, uncleaned — the file the filters were written against: 8,831 '
      + 'repeat timestamps, 395 values ARRO wrote with a thousands separator in an unquoted field, '
      + 'and the single-reading spikes to 1234 that read as rollovers unless the 357 walk removes '
      + 'them first. <b>Tyalgum Bridge</b> loads with the filter settings it was reviewed with '
      + '(3-5-7 at 3/5/8, rise and fall limits of 4 mm/h, quality codes DD, PD, ND and AN left '
      + 'out, a 0–1024 range) already set; <em>defaults</em> in the Filters panel undoes them.',
      '<strong>Mark</strong> on the chart toolbar has one tick per kind of mark — the 357 ✕, the '
      + 'range square, the rise and fall triangles, the quality diamond, repeats and rollover '
      + 'seams — so a flood of one kind can be switched off to see the others. Each kind is drawn '
      + 'up to 25,000 marks in the window; past that the chart names which kinds were capped, and '
      + 'zooming in shows the rest.',
      '<strong>Flood classes</strong> and <strong>AEP levels</strong>, ticked on a level series\' '
      + 'card, draw its station\'s minor, moderate and major lines and its modelled AEP levels '
      + 'across the chart, labelled, in the legend and in the PNG — each <strong>in the series\' '
      + 'own datum</strong>. The classes are metres on the gauge and the AEP levels metres AHD, so '
      + 'one or the other is carried across the gauge zero, and only a zero surveyed in AHD: where '
      + 'there is none, those lines are left off and the card says why. Whether the readings are '
      + 'on the gauge or in AHD comes from their unit, then the sensor; the card says which it '
      + 'took, a box overrules it, and it warns when the readings look like the other one. The '
      + 'vertical axis fits the readings and names any level beyond them along that edge; '
      + '<em>stretch the axis</em> takes it over them all.',
      '<strong>Your own lines, over the readings.</strong> <b>ƒ(t) function</b> on the toolbar draws a '
      + 'function you type — <code>t</code> is hours from the start of the record, <code>d</code> days, '
      + 'and a plain number is a horizontal line. It is read by a calculator\'s grammar, never run as '
      + 'code. To <strong>fit a curve</strong>, Select some readings and pick a fit in the strip under '
      + 'the chart: straight line, quadratic, cubic, exponential, recession to a baseline, or the best '
      + 'of them by AIC — one per series, drawn solid over the readings it was fitted to and dashed '
      + 'where it is extrapolating, with its equation, r² and RMS. <b>Draw</b> and <b>Ruler</b> on '
      + '<em>Drag does</em> draw on the chart itself; a ruled line is labelled with its slope per hour. '
      + 'Lines are never readings: no filter sees them, they do not move the vertical axis, they are '
      + 'in the PNG and SVG and in no CSV, and they last as long as the tab.',
    ],
    links: [
      { label: 'How the 357 filter works — the test, drawn', call: 'ArroData.explain()' },
      { label: 'Hydrology Raw Data Filtering — the specification (v2.1, 2009)',
        href: 'docs/Hydrology Raw Data Filtering Program Specification.pdf' },
      { label: 'Investigations — strange data we have looked into, and what was behind it',
        call: "switchTab('investigations')" },
    ],
    related: ['arro', 'field', 'stations'],
  },

  field: {
    summary: 'Plots readings that field stations sent us, out of the Flood-Net datastore, using the '
           + 'same chart and the same 3-5-7 filter as Charts › Plots. Pick a station, its '
           + 'sensors and a window; the readings are fetched and drawn.',
    watch: [
      '<strong>This is not ARRO data and is never mixed with it.</strong> The chart says which '
      + 'datastore it came from and at what resolution, and every export carries both in its '
      + 'filename and in a column on every row.',
      'Wide windows are drawn from hourly or daily rollups rather than raw readings, and the '
      + 'header says which. Each rollup point is the counter <em>at the end of</em> its bucket, so '
      + 'an accumulator still accumulates — but the spread inside the bucket is hidden, and it is '
      + 'in the inspector and the export when you need it. Force <strong>Raw</strong> to see every '
      + 'reading.',
      'A silence longer than the station\'s own reporting interval is drawn as a gap, not ruled '
      + 'across. Missing data is the normal condition of a radio network.',
      'Readings arrive as <strong>counts</strong>, so the 3/5/7 thresholds are counts too. Any '
      + 'conversion the datastore recorded is shown beside the count, never instead of it — which '
      + 'is also why a level drawn in counts gets no <strong>flood class</strong> lines: those are '
      + 'metres, and are drawn only against readings that are.',
      'A window with nothing in it says so rather than drawing an empty axis — silence and a run '
      + 'of zeroes are different claims.',
      '<strong>Raw readings age out; the rollups do not.</strong> Ninety days back is as far as '
      + 'individual readings go before the hourly and daily rollups are all that is left of them — '
      + 'which is why a wide window is drawn from rollups and why the header says so. Nothing is '
      + 'lost silently, but "Raw" over last winter will come back empty.',
      'The same reading arrives more than once — one transmission heard direct and via two '
      + 'repeaters is three copies — and the store <strong>counts the duplicates rather than '
      + 'discarding them</strong>. That count is the only place this network\'s real path '
      + 'redundancy is visible.',
      '<strong>Readings as a table</strong>, under the chart, is the same numbers without a mouse — '
      + 'Charts › Plots\'s, unchanged, and capped at 300 rows with the cap stated.',
      'A <strong>group</strong> — a river\'s height gauges, or the rain gauges around a station, '
      + 'sent here by a <em>Flood-Net plot</em> from a river\'s callout or a station\'s card — is '
      + 'listed under its own name, a row a gauge under the station it came from. Picking a '
      + 'station puts it away; ✕ beside its name does too.',
    ],
    links: [
      { label: 'How the 357 filter works — the test, drawn', call: 'ArroData.explain()' },
      { label: 'Posting readings over HTTP — for whoever configures the logger',
        href: 'docs/ingest-http.md' },
      { label: 'Posting readings over MQTT, and knowing which stations went quiet',
        href: 'docs/ingest-mqtt.md' },
    ],
    related: ['arrodata', 'msglog', 'health', 'stations', 'alert2'],
  },

  msglog: {
    summary: 'The arrival log: every message the datastore accepted, newest first, one row per '
           + 'reading — who sent it, on what address, the raw value that arrived, and the pathway '
           + 'in (protocol, transport, ingress point, duplicate copies). Filter by window, by a '
           + 'pasted list of stations or addresses, by protocol or path; tick rows to map their '
           + 'stations in the tray above the table; open a row for the whole '
           + 'record and its decode. <strong>Follow</strong> re-asks every 30 seconds, which is '
           + 'the mode for standing in a paddock waiting for a test transmission to land.',
    watch: [
      '<strong>Raw is the headline column because raw is the truth.</strong> The value the device '
      + 'transmitted is always shown. <strong>Value</strong> beside it is the datastore\'s own '
      + 'conversion when it recorded one, and otherwise worked out here from what the register '
      + 'says the address is: a battery count ÷ 10 is volts (133 is 13.3 V), a rain gauge\'s '
      + 'count × its bucket is millimetres — a running total, not a fall. A worked-out value has '
      + 'a dotted underline and says so; one that cannot be what the sensor is (a 187 V battery) '
      + 'carries ⚠. A <strong>water level stays a raw count</strong>: its scale is set per site '
      + 'and nothing in Flood-Net records it, and a number invented here would read like a '
      + 'measurement.',
      'The <strong>narrow view is a reading aid, not the record</strong>. It opens with the '
      + 'field set — time, station, address, raw value — and the Columns button decides what '
      + 'each view keeps, remembered on this device per view. Export CSV always writes every '
      + 'column of every fetched row, whatever the views are hiding.',
      '<strong>One row is one reading, not one transmission.</strong> The datastore deduplicates '
      + 'on address, instant and value, and counts the further copies — so a reading heard '
      + 'direct and via two repeaters is one row saying ×3, and the copies\' paths are in the '
      + 'detail drawer. That count is the network\'s real path redundancy, visible nowhere else.',
      '<strong>Freq, Signal and SNR are how the kept copy was heard</strong> — when the base '
      + 'station said: a Raspberry Pi and the Serial Monitor do; an MQTT gateway or a backfill '
      + 'does not. Signal is dBm from a radio or an ERT-A2, and dBFS from an RTL-SDR, which is '
      + 'not calibrated in dBm — so compare SNR between receivers, and dBFS only within one. '
      + '<strong>Channel is not the radio channel</strong>: it names the sensor behind a station '
      + 'number, and Quality is what the source said about the value, not how loud it was.',
      'A station name here is a <strong>resolution, not a claim the message made</strong>. The '
      + 'datastore backfills <code>station_id</code> where the address is unambiguous; where it '
      + 'is not, the row shows the candidate nearest to where the receiver that heard it '
      + 'listens, and says how many more share the address — 604 of 5,122 ALERT addresses belong '
      + 'to more than one station, usually in different states. A station marked '
      + '<strong>far</strong> is the only one on file with the address and is hundreds of '
      + 'kilometres from everything else that receiver hears: an unregistered station nearby is '
      + 'using it.',
      '<strong>An unresolved row can name its own station.</strong> Open it and the drawer offers '
      + 'to attribute the message: pick a station and the address is attached to it, every '
      + 'reading already stored under that address is backfilled, and the tab says how many. '
      + 'That is the reverse of going to the Stations tab to type an address in, and it is the '
      + 'faster way round when the traffic is what you are looking at. It claims the '
      + '<em>address</em>, not the row — and for a relayed ALERT2 message that means the whole '
      + 'station, whose individual sensor slots are then named on the station card.',
      '<strong>Raw readings are kept about two years</strong>, so a window further back than that '
      + 'comes back empty here — the hourly and daily rollups, kept for good, live on the Field '
      + 'Data tab. The submission a reading arrived on ages out faster (~30 days) and needs a '
      + 'signed-in session to fetch; the reading itself is public and stays the full two years.',
      'The <strong>tray map follows the Stations tab\'s rules</strong>: every pin stays on the '
      + 'map, ghosted; the stations behind your selected rows come up at full opacity with '
      + 'their names; and the repeaters whose pass ranges carry them are pulled in dashed cyan '
      + '— cyan meaning a pass range named it, never you.',
    ],
    links: [
      { label: 'The Message Log — what each column means, and the intended uses',
        href: 'docs/message-log.md' },
      { label: 'Posting readings over HTTP — for whoever configures the logger',
        href: 'docs/ingest-http.md' },
      { label: 'Posting readings over MQTT, and knowing which stations went quiet',
        href: 'docs/ingest-mqtt.md' },
    ],
    related: ['health', 'field', 'alert2', 'packets', 'stations'],
  },

  telemetry: {
    summary: 'What the named base stations hear, charted: every burst they picked up, hour by hour for a '
           + 'week or day by day for a year — how much came in, how much of it decoded, ALERT against '
           + 'ALERT2, channel against channel and base station against base station. Ready-made panels '
           + 'answer the usual questions; the <strong>Chart builder</strong> lays any measure along time, '
           + 'hour of day, channel or base station, coloured by a second thing and side by side by a third. '
           + '<strong>Who hears what</strong> and <strong>Links near the edge</strong> go down to each '
           + 'address a base station decodes.',
    watch: [
      '<strong>A burst is not a reading.</strong> Most readings arrive as several bursts — the '
      + 'station\'s own and each repeater\'s copy, and ALERT2 sends each message more than once — so '
      + 'bursts run well ahead of readings, and a high share of copies is the network working, not '
      + 'failing.',
      '<strong>Didn\'t decode is not all interference.</strong> An ALERT decoder listening on a channel '
      + 'that carries ALERT2 counts every ALERT2 burst as one it could not decode; split by protocol and '
      + 'channel before reading a high failure share as a fault.',
      '<strong>The latest hour is still filling.</strong> The database tallies the receptions at nine '
      + 'minutes past each hour, so the last bar is short. Windows longer than a week are read by the '
      + 'UTC day: 10 am to 10 am in Queensland.',
      '<strong>Caught compares base stations, not stations.</strong> It is how many of an address\'s '
      + 'readings one base station decoded against the base station that decoded the most of them, so '
      + 'an address only one base station hears is always 100% — and is listed under Who hears what as '
      + 'heard by one base station only.',
      'Only base stations with a name on file are counted, and never a drive or a site survey. Nothing '
      + 'here says where a receiver is or which of its sticks heard what; Base Stations has that, for '
      + 'editors.',
    ],
    related: ['msglog', 'basestations', 'reception', 'flipsources', 'health'],
  },

  health: {
    summary: 'What the readings landing in the datastore say about each field station and the '
           + 'network carrying them, ranked by what needs doing. <strong>Needs attention</strong> '
           + 'is the morning\'s list: stations gone silent, missed check signals rising, batteries '
           + 'sliding or not charging, rain gauges dry through their neighbours\' rain, levels that '
           + 'did not move, receivers that stopped, repeaters that a run of silences has in common — '
           + 'each with its evidence and what to do about it. Pick a station for its '
           + '<strong>checks slot by slot</strong>, its <strong>battery across its solar day</strong>, '
           + 'its sensors, and the <strong>context lens</strong>: pick a missed check or a reading and '
           + 'see what every receiver and neighbour was doing at that moment. <strong>Airtime</strong> '
           + 'shows whose transmissions land on top of each other at each receiver and whether it costs them, '
           + 'when each station\'s check signal goes out and how its logger keeps that time, and the check '
           + 'time or repeater delay to change. <strong>Repeaters</strong> reads each repeater through the stations behind it, '
           + 'its own site\'s station and battery, and what the base stations measure of its transmitter — off air, dropping out, '
           + 'corrupting, fading, power — and says what the evidence points to. <strong>AI briefing</strong> '
           + 'hands the findings to Claude, which investigates and writes the briefing — or packs them into a file '
           + 'for the AI of your choice (Copilot, ChatGPT…) where Claude cannot be reached.',
    watch: [
      '<strong>Check schedules are learned, not assumed.</strong> Most stations send every sensor '
      + 'every three hours, some every two or every half hour; the period is read off the gaps '
      + 'between a station\'s battery reports (a battery reports at checks and nothing else), and a '
      + 'gap must be a whole number of periods — mostly exactly one.',
      '<strong>A missed check only counts when somebody was listening.</strong> A slot is a miss '
      + 'only if a receiver that hears the station delivered other traffic just before and just '
      + 'after it; otherwise it is unknown, not missed. A quarter-hour most of the network missed at '
      + 'once is the network\'s, and is counted apart from each station\'s.',
      '<strong>The battery is trended on its night lows.</strong> A solar station swings half a volt '
      + 'or more every day, so its trend is the lowest reading before dawn, in the station\'s own '
      + 'solar time, night after night — and the daily swing says whether charge is arriving at all.',
      '<strong>Corrupted copies are stored as readings.</strong> A repeater that relays with bit '
      + 'errors produces a second, different copy seconds after the first, and the datastore keeps '
      + 'both — 2% of the Raspberry Pi feed\'s first days. A flip in the address bits files it under '
      + 'another address: a ghost — told, on a station\'s own address, by being out of line with what '
      + 'that address reports while its near-twin is in line with its own. Both are set aside before '
      + 'anything is worked out, and both count against the repeaters within reach that could have '
      + 'carried them; a rain gauge tipping every few seconds through a storm is reporting, not being '
      + 'corrupted. <em>Weigh the copies on the Reception Map</em> takes them further.',
      '<strong>Airtime works at the resolution the times have.</strong> A frame is 133 ms on the air, '
      + 'but a base station stamps a reading when it finishes decoding it — half a second to three '
      + 'seconds later — so <em>together</em> means within 3 s at one receiver channel, and repeater '
      + 'delays (under a second) cannot be measured; the delays offered are the Backbone\'s, for the '
      + 'repeater pairs the corrupted copies point at. How each station\'s logger keeps time — steady, '
      + 'drifting, jumped after a restart, randomised — is read off its checks, because the register '
      + 'records no logger model or firmware, and it decides how a check is moved.',
      '<strong>Silences that happen together are one finding.</strong> Stations behind one repeater '
      + 'that went quiet inside one check period of each other, or that went silent together and came '
      + 'back together, are reported as the repeater or the area, not as a dozen station faults. One '
      + 'that went at night and came back in daylight is the shape of a solar site that cannot carry '
      + 'itself through the night.',
      '<strong>A station\'s card on the Stations tab carries the same rules</strong>: when it was last heard, '
      + 'its battery\'s night lows and its findings, each line opening this tab on that station — its '
      + 'checks, its battery or its findings — with the address naming it, so that view is a link too. '
      + 'A station the window holds nothing from is said to be so, with a longer window one press away.',
      '<strong>Readings are public, so this tab needs no sign-in</strong> — and it reads only what the '
      + 'datastore holds: raw readings are kept about two years, and a station only one receiver can '
      + 'hear cannot be judged while that receiver is down.',
    ],
    links: [
      { label: 'Station Health — every finding, what triggers it, and what to do',
        href: 'docs/station-health.md' },
    ],
    related: ['msglog', 'reception', 'basestations', 'field', 'stations', 'investigations'],
  },

  signalroutes: {
    summary: 'What comes in from where. Every burst the base stations\' receivers heard over the last day, '
           + 'three or seven, followed back to the transmitter that put it on the air: the field station itself, '
           + 'or the repeater whose <strong>carrier</strong> it came on — a repeater sends everything it relays on its '
           + 'own carrier, a few hundred hertz from the next transmitter\'s, so the carrier says who relayed it. Drawn '
           + 'four ways: a <strong>flow</strong> from each station through what the receiver heard to the channel that '
           + 'decoded it (ALERT2 by the path it names); the same <strong>on the map</strong>; each repeater\'s '
           + '<strong>pass ranges on record against the air</strong> — confirmed, in a range but heard another way, and '
           + 'relayed though no range on record says so; and the <strong>protocols</strong> — ALERT2 or legacy, ALERT '
           + 'Binary or Enhanced iFLOWS, channel by channel, and which stations arrive both ways.',
    watch: [
      '<strong>Editors only.</strong> It reads the receptions — every frame each receiver heard, carrier and all — '
      + 'which name the base stations, so sign in as an editor; <em>Show a demo</em> works for anybody, on made-up '
      + 'receptions over the real station file.',
      'A repeater\'s carrier is found each day from the addresses its pass ranges hold — 4 or more of them heard on '
      + 'one carrier, and half of those heard from its range — the server\'s own rule (Station Health, Transmitter '
      + 'frequency). One with too few heard that day, or one the register does not have, is not found: its relays '
      + 'count as direct, or as copies no repeater explains, which <em>Relays no repeater on record explains</em> '
      + 'gathers by carrier and puts down to a repeater found at that carrier on another day.',
      '<strong>"Off its record" with copies is strong; "possible" is not.</strong> A copy a second after its '
      + 'original, on a repeater\'s carrier, is that repeater relaying it. Every burst of a station sitting on a '
      + 'repeater\'s carrier with no copy is also what a station whose own carrier happens to sit within 30 Hz does — '
      + 'about one in ten.',
      'Each SDR channel is decoded in one format: an Enhanced iFLOWS station on a channel set to ALERT Binary shows '
      + 'as bursts heard and not decoded, not as iFLOWS. A Quansheng radio decodes both and says which. Only RPi '
      + 'ALERT 0.14 or later measures carriers; a Quansheng or ERT-A2 measures none.',
    ],
    links: [
      { label: 'Signal Routes — how each burst is followed back, and what each view shows',
        href: 'docs/signal-routes.md' },
    ],
    related: ['health', 'passranges', 'flipsources', 'reception', 'basestations'],
  },

  mapgen: {
    summary: 'Composes a to-scale map sheet — stations, rivers, elevation contours, a lat/lon '
           + 'graticule, a title block — as a millimetre-true SVG. Pick a page (A4, the '
           + '200 × 200 mm laser billet, or custom), a centre and a 1:n scale, tick the features, '
           + 'and print it, save it as PDF from the print window, or download the SVG. The two '
           + 'laser modes speak K40 Whisperer\'s colour language — black raster-engraves, blue '
           + 'vector-engraves, red vector-cuts — and the layered mode writes <strong>one file per '
           + 'elevation level</strong> for stacked, vector-cut terrain.',
    watch: [
      'Every dimension is physical: the SVG\'s units are millimetres, so print at <strong>100% '
      + 'scale</strong> (never "fit to page") or the scale bar and the 1:n figure both lie. The '
      + 'stated scale is read at the centre latitude, as on any printed sheet.',
      'In layered mode each file <strong>cuts its own contour in red and engraves the next level '
      + 'up in blue</strong> — the engraved line is the assembly jig: the plate above sits exactly '
      + 'on it. The border cut repeats in every file so pieces that touch the plate edge come '
      + 'free of the blank.',
      'Contours are traced from the same ~30 m terrain tiles the elevation profile uses, so they '
      + 'are <strong>network-planning contours, not survey</strong> — the Stations tab\'s 1 m '
      + 'LiDAR layer is the close-look tool. Elevation step versus material thickness is yours '
      + 'to judge; the export panel shows the vertical scale and exaggeration that fall out.',
      'Station names manage their own overlap: each tries eight positions around its pin and a '
      + 'name that fits nowhere is dropped and counted in the notes rather than printed over a '
      + 'neighbour. Zoom the scale in and the dropped names come back.',
      '<strong>Backbone paths</strong> — repeater to repeater, and repeater to base station — is '
      + 'its own toggle under Features, with its own '
      + 'distance rather than a live read of the Stations tab\'s slider — a generated sheet '
      + 'depends only on what this panel shows. The default black raster-engraves in the laser '
      + 'modes, like the pins; recolour it blue for a faster vector engrave, and never red '
      + 'unless you mean to cut every path through the plate.',
      'The base map, the rivers and the terrain all arrive over the network. Whatever fails, '
      + 'the sheet still generates with what did arrive, and the notes under the preview say '
      + 'what is missing — a blank-based laser plate needs none of it to be complete.',
    ],
    related: ['stations', 'maps', 'export'],
  },

  inspections: {
    summary: 'The six paper station-inspection sheets, digitised — pick a station, pick which of the '
           + 'six forms its configuration prints, and fill it in. There is <strong>one</strong> form '
           + 'rather than six: which sections a configuration prints comes from '
           + '<code>meganet.inspection_form</code> in the database, so "this site has no gas bubbler" '
           + 'is a fact the schema holds rather than a section somebody left blank. Drafts save to '
           + 'this device, which is the point — the form is meant to be filled in on a tablet at a '
           + 'site with no signal.',
    watch: [
      'A section a form does not print is listed under <strong>Not on this form</strong> at the '
      + 'bottom rather than hidden. That is deliberate: a missing row in a section table means '
      + '<em>nobody recorded it</em>, a section missing from the form means <em>this site has no '
      + 'such thing</em>, and the database refuses the first dressed up as the second.',
      'Past visits are <strong>editors-only</strong> — an inspection\'s remarks carry site access '
      + 'notes, and the key this app ships with is published. The form itself, and every pick-list '
      + 'on it, renders signed out; the recent-visits list and Save do not.',
      'A <strong>draft is only on this device</strong>. It is never uploaded on its own, and it is '
      + 'cleared once the visit it holds saves — so a draft that is still in the list is a visit '
      + 'that has not reached the database.',
      'The <strong>6% rule</strong> printed on four of the sheets is computed here rather than left '
      + 'to whoever reads the numbers later, and the threshold is stored per visit — changing it '
      + 'never rewrites what a past visit was judged against.',
      '<strong>Photos</strong> attach to a visit once it has been saved. The tick beside "Photos" in '
      + 'the admin block records the <em>claim</em> that photos were taken; the panel under it holds '
      + 'the photos themselves. They go into a private bucket and are shown through a link that '
      + 'expires, so a site photograph never becomes a public URL.',
    ],
    links: [{ label: 'The inspection schema, and why the form matrix earns its keep',
              href: 'db/README.md#station-inspections-and-maintenance-activities' }],
    related: ['stations', 'maintenance', 'history', 'export', 'swr'],
  },

  maintenance: {
    summary: 'The <code>Council Maintenance Tasks</code> sheet, digitised. A different form from the '
           + 'six on the Inspections tab and a different question: not "is the calibration still '
           + 'good" but <strong>who owns this, what condition is it in, and who do we ring about '
           + 'it</strong>. Every pick-list on it is the same row in the same table the inspection '
           + 'form reads — one source of truth, not a parallel list — and the 22 councils come from '
           + '<code>meganet.council</code>.',
    watch: [
      'Every inspection sheet prints "sites on departure that are poor or have issues please '
      + 'complete Flood Warning Council Maintenance Project form". <strong>Visits waiting for one '
      + 'of these</strong> is that sentence as a list — the visits it was printed for and nobody '
      + 'followed. Starting a form from one carries the link back to the inspection with it.',
      'This family is <strong>editors-only, and more so than the inspections one</strong>: it '
      + 'carries named contacts\' phone numbers and the "Assess and WHS" site-access notes. The '
      + 'blank form and its pick-lists render signed out; the two lists and Save do not.',
      'The <strong>Comms and Power panel prints a Condition and an Owner under each of its three '
      + 'sub-columns</strong>, and since <code>0011</code> each of the six has a column of its own. '
      + 'A form saved before that has the Comms pair filled and the other four empty, and empty '
      + 'here means <em>not recorded</em> — there is nothing to backfill it from.',
      'The <strong>canister-configuration screenshot and the benchmark photo can be attached</strong> '
      + 'once the form has been saved — the file hangs off the record by foreign key, so there has '
      + 'to be a saved row for it to belong to. Files go into a <strong>private</strong> bucket and '
      + 'are only ever shown through a link that expires; nothing attached here is on the open web.',
    ],
    links: [{ label: 'Who may read and write these records', href: 'docs/access.md' }],
    related: ['inspections', 'history', 'stations'],
  },

  history: {
    summary: 'What has already happened at a site. Every past station inspection and Council '
           + 'maintenance form, newest first, scoped to one station or across all of them — each '
           + 'one opening <strong>read-only</strong>, laid out the way the paper sheet is, and '
           + 'printable to A4 or exportable as CSV. The forms themselves are filled in on the '
           + 'Inspections and Site Maintenance tabs; this is where they are read back.',
    watch: [
      'The record on screen is <strong>one walk over the same sheet the form renders</strong>, not '
      + 'a second layout — so is the CSV. A box added to either sheet appears here and in the '
      + 'export without either being told, which is what stops the three drifting apart.',
      'A section the sheet prints with <strong>nothing recorded in it says so</strong>, rather than '
      + 'showing a grid of empty boxes that reads as unfilled. A section the sheet does not print '
      + 'at all is listed under <strong>Not on this form</strong>. Those are two different facts '
      + 'and the schema keeps them apart, so this view does too.',
      '<strong>On departure</strong> is the printed instruction at the foot of every inspection '
      + 'sheet, as a column: a rating the database marks as needing a maintenance visit, with a '
      + 'tick if a Council form was raised against it and an exclamation mark if none was.',
      'All of it is <strong>editors-only</strong> — inspection remarks carry site-access notes and '
      + 'the Council form carries named contacts\' phone numbers. Photos are drawn through links '
      + 'that expire, and the CSV names a photo by its object path rather than carrying a link '
      + 'that would still open it out of somebody\'s Downloads folder.',
      'It is <strong>empty for a station nobody has inspected in Flood-Net yet</strong>. The ~35 '
      + 'years of paper history in the archive workbook is issue #122\'s to load, and this is the '
      + 'view that will show it.',
    ],
    related: ['inspections', 'maintenance', 'stations'],
  },

  camera: {
    summary: 'Take site photos <strong>in Flood-Net</strong>, each stamped as Solocator stamps them: a '
           + 'compass ribbon across the top with the way the camera faced (true north), the position and '
           + 'its ±, the height and its datum, and in the corners the town, the <strong>station</strong>, '
           + 'the project and the time. The station is <strong>suggested</strong> from where you stand and '
           + 'which way the camera faces — the one you are at, the last photo\'s, the ones in view, the '
           + 'nearest — and what the stamp says is what the photo is filed under. Every photo is kept on '
           + 'this device first, then <strong>uploads by itself</strong> into Field Photos as soon as there '
           + 'is a signal, with the same facts in its EXIF.',
    watch: [
      '<strong>Wait for the ±.</strong> The fix is under the picture; past ±7 m it turns red — the Field '
      + 'Photos viewer flags those as rough. A few seconds in the open usually brings it under 5 m.',
      '<strong>Hold the phone up.</strong> The heading is the back camera\'s, corrected from magnetic to '
      + 'true by the World Magnetic Model. Pointed straight up or down, or on a device with no compass '
      + '(most computers), no heading is printed rather than a wrong one. An iPhone asks for the compass '
      + 'the first time you press <em>Start the camera</em>.',
      '<strong>Height has a datum.</strong> Android\'s GPS gives height above the ellipsoid (HAE), an '
      + 'iPhone\'s above sea level (MSL) — about 40 m apart in Queensland — and the stamp says which. With no '
      + 'GPS height the ground\'s height in AHD is printed instead, from Elvis\'s LiDAR or the terrain.',
      '<strong>No signal is fine.</strong> Photos wait on this device (and survive the phone locking or the '
      + 'page closing) and go up when the network is back and you are signed in — the list at the foot says '
      + 'where each one is. Signed out, they wait.',
      'Pick a station by tapping a suggestion or finding it by name; it stays picked until you are 2 km '
      + 'from it. With nothing picked the stamp carries the nearest within a kilometre — the database\'s own '
      + 'rule. <em>No station</em> files the photos under nobody.',
      '<strong>📷 Use the camera app</strong> for the phone\'s full camera (zoom, HDR, the flash): the photo '
      + 'comes back and is stamped the same way, its own GPS and heading used where the file has them.',
      'The town in the corner is asked of OpenStreetMap where you stand; switch it off in Settings to send '
      + 'nothing. Each name is kept on the device for the next visit with no signal.',
    ],
    related: ['photos', 'inspections', 'stations'],
    links: [
      { label: 'Taking photos in Flood-Net — the stamp, the station, and how they upload',
        href: 'docs/field-photos.md#taking-photos-in-flood-net' },
    ],
  },

  photos: {
    summary: 'Photos from the field, <strong>filed by where they were taken</strong> — drop in a '
           + 'handful, a whole folder or a zip of them, and each one is placed on the ground it shows: from the '
           + 'camera\'s own GPS where the file has it, and otherwise from the position a field camera '
           + 'app printed on the picture (Solocator, GPS Map Camera and the like), read off it by OCR. '
           + 'Each is filed under the nearest station within a kilometre. Then they are wherever that '
           + 'ground is drawn: a 📷 marker in the <strong>Digital Twin</strong> where the photo was '
           + 'taken, pointing the way the camera faced — click it, or walk up to it in the POV and '
           + 'press Enter — and a pin on the Stations map, standing on the terrain when the map is '
           + 'tilted into 3-D. Every door opens the same viewer: ← → '
           + 'through the photos taken at that spot, with when, where, which way and how each was known.',
    watch: [
      '<strong>Nothing is uploaded until you press Upload.</strong> A position read off a picture is '
      + 'a reading: the list says where each one came from, and flags one the OCR only read once. '
      + 'Check it, change it (paste coordinates, or pick a station), then upload.',
      '<strong>The same photo twice is one photo.</strong> Each file\'s SHA-256 is checked before a '
      + 'byte is sent, so dropping last week\'s folder in again costs a query a photo, not the upload.',
      'A photo that <strong>nothing can place</strong> still uploads, into <em>Unplaced</em> — open '
      + 'it there and give it coordinates or a station. It is drawn nowhere until it has a place.',
      'The OCR engine (~7 MB, Tesseract) is fetched only for a photo with no GPS in it, once a '
      + 'session. A photo sent through Messages, a chat app or an email has usually lost its GPS and '
      + 'kept the overlay, which is exactly the case it is for.',
      '<strong>HEIC</strong>, an iPhone\'s own format, is stored as a JPEG, so every browser can show '
      + 'it. Safari converts it itself; Chrome and Firefox cannot draw one, so for the first HEIC of a '
      + 'session a decoder (~0.5 MB, libheif) is fetched to do it instead. Nothing else changes — the '
      + 'position, time and heading still come from the file.',
      '<strong>Editors only</strong>: the pictures, and where they were taken, are in a private '
      + 'bucket and shown through links that expire. A site photo shows its access, its padlock and '
      + 'often a colleague, and its coordinates are as much a disclosure as its pixels.',
      '<strong>A zip of photos</strong> is opened here, not uploaded: every photo in it joins the '
      + 'list as if dropped on its own, saying which zip it came from, and the zip gets a line of its '
      + 'own — how many photos, and what was left out and why (not a photo, encrypted, too big, a '
      + 'zip inside the zip). Photos are unzipped one at a time, so a big pack does not fill memory.',
      '<strong>From Dropbox and Google Drive</strong>: photos saved into a linked folder are imported '
      + 'by a scheduled job, read the same way, and reported in the panel at the foot of the tab. A '
      + 'photo removed here stays removed — the sync will not bring it back.',
      '<strong>Review</strong> lists what happened to every file — from this browser, and the last '
      + 'two hundred from every way in: imported, unplaced, already in Flood-Net, refused or failed, '
      + 'and why. Filter it by outcome or by way in.',
      '<strong>Equipment labels.</strong> 🔎 in the viewer, or a station\'s worth from Review, reads '
      + 'the makes, models and serial numbers on the equipment in a photo (seconds a photo) and '
      + '<em>suggests</em> them for the station\'s register. Nothing is written until an '
      + '<strong>administrator</strong> approves it, correcting it first if the reading was wrong; '
      + 'approved equipment shows on the station card.',
      'The altitude a photo carries is shown, never used: phones and apps disagree about its datum '
      + '(Solocator prints height above the ellipsoid, some 40 m off AHD here). The marker in the twin '
      + 'stands on the twin\'s own ground.',
    ],
    related: ['camera', 'stations', 'inspections', 'history'],
    links: [
      { label: 'Field photos — how a position is read, the Dropbox sync, and setting it up',
        href: 'docs/field-photos.md' },
      { label: 'Reviewing uploads, and approving equipment suggestions — who is an administrator',
        href: 'docs/field-photos.md#reviewing-what-came-in' },
    ],
  },

  levels: {
    summary: 'Survey a station\'s levels <strong>on a phone</strong>: the site and crew, the level and staff from your own list, '
           + 'the datum and its benchmark, then the run — booked rise and fall a sight at a time and <strong>reduced as you '
           + 'go</strong>, so the three checks and the misclose are on screen before you pack up — the gauge boards against '
           + 'their face values, the water check, and a final field check that says what is left. Everything is kept on the '
           + 'phone with no signal and <strong>sent to Flood-Net</strong> when there is one, filed under its station. 📷 beside '
           + 'a reading <strong>reads it off the level\'s display</strong> and keeps the picture as evidence. Export a survey as '
           + 'an Excel workbook, a CSV, or a package with every photo. An administrator reviews a filed survey here and '
           + '<strong>applies</strong> what it found — gauge zero, benchmarks, the sensor reference, an offset correction — to '
           + 'the station.',
    watch: [
      '<strong>Check what the camera read.</strong> The number goes in only when you accept it, and the picture it came from '
      + 'is kept beside it — a reading changed afterwards says so on its thumbnail.',
      '<strong>Get it ready before you lose the signal.</strong> The reading camera\'s engine (about 7 MB) is fetched once — '
      + 'press <em>Get it ready</em> on this tab with a signal and it works with none.',
      '<strong>Signed out is fine in the field.</strong> Surveys wait on the phone until somebody signs in to send them; '
      + 'nothing is lost if a sign-in runs out while you are out of range.',
      'Only an <strong>administrator</strong> changes a station from a survey, and once applied a survey is a record — a '
      + 'correction is a new survey. Gauge zero is an administrator\'s to change in the station editor too.',
      'A practice survey (🎓) is fictional and never sent — use it to learn the sheet, or to show somebody how booking works.',
    ],
    related: ['twopeg', 'surveyguide', 'camera', 'stations'],
    links: [
      { label: 'Level surveys — the sheet, the reading camera, sending and applying', href: 'docs/level-surveys.md' },
    ],
  },

  twopeg: {
    summary: 'Check a level\'s <strong>line of sight</strong> the way it is done in the field: two pegs about 50 m apart, the '
           + 'level midway, then close to one of them. The four readings give the <strong>error</strong> as they go in, held '
           + 'to its tolerance — pass or fail — with how far the line of sight tilts over 30 m and, for a level that is out, '
           + 'what it should have read. Tests are kept on the phone, sent to Flood-Net with a signal, and linked from each '
           + 'survey done with that level.',
    watch: [
      'Test before every trip and again after any knock — a survey links the latest test for its level, and its final check '
      + 'flags one that failed or is more than a month older than the survey.',
      'Read both set-ups in the same order, A then B. The sheet takes set-up 2 to be between the pegs, close to A, at the '
      + 'distance you give it.',
      '📷 reads each staff reading off the display, as the survey sheet does, and keeps the picture with the test.',
    ],
    related: ['levels', 'surveyguide'],
    links: [
      { label: 'Level surveys — the two-peg test', href: 'docs/level-surveys.md#the-two-peg-test' },
    ],
  },

  kbstaff: {
    summary: 'Practise reading a levelling staff through a level in seven short modules: the central hair, the stadia hairs and the distance they give, readings at several distances, then <strong>heat haze</strong>, <strong>wind</strong> and <strong>rocking the staff</strong>, and one complete <strong>two-peg test</strong>. Each module explains the idea, then shows an E-pattern staff behind the crosshairs: focus it, type the reading in metres to the millimetre, and it is marked. Adapted from Mallee HydroTech\'s <em>Survey Staff Simulator</em>.',
    watch: [
      'Focus the crosshairs first, then the staff. The crosshairs stay focused between examples; the staff needs refocusing each time.',
      'In the wind and rocking drills any lean makes the reading higher, so book the lowest reading, seen as the staff passes upright.',
      'In the two-peg drill you must look at Staff B before the answers can be checked. Differences are entered as absolute (positive) values.',
      'Each tab in Learn: field practice is adapted from Mallee HydroTech and ends with a <strong>Source and credit</strong> panel: the original, its licences and what Flood-Net changed.',
    ],
    related: ['levels', 'twopeg', 'surveyguide'],
  },

  kblogbook: {
    summary: 'The <strong>Survey Logbook</strong> teaches the field book of a level run on one practice gauging station. You book the readings as you take them, reduce them by rise and fall and by height of instrument, recover missing readings, and close the run (ΣBS − ΣFS = ΣRise − ΣFall = last − first, with the misclose against a 1 + √n mm limit). It finishes with a weir cross-section booked from the three hairs. Every cell is marked, and the sums come from the same levelling code as the Level Survey sheet.',
    watch: [
      'At a change point, the foresight goes on the old set-up\'s HI and the backsight on the new one; the staff\'s foot stays put until the backsight is booked.',
      'Rise and fall compares each reading with the previous reading from the same set-up, so after a move it starts again from the new backsight.',
      'The exercise\'s misclose limit (1 + √n mm) is not the Level Survey sheet\'s default of ±3 mm. Use your site\'s figure.',
      'Each tab in Learn: field practice is adapted from Mallee HydroTech and ends with a <strong>Source and credit</strong> panel: the original, its licences and what Flood-Net changed.',
    ],
    related: ['levels', 'surveyguide', 'kbstaff'],
  },

  kblifecycle: {
    summary: 'Running a hydrometric monitoring site from start to finish, re-told from Mallee HydroTech\'s <em>Site Operations Lifecycle</em>. Tap a phase on the <strong>lifecycle</strong> drawing (from site selection to decommissioning) for what is done in it and why. Walk a <strong>routine visit</strong> one decision at a time. Then <strong>practise</strong> sorting eight call-outs into urgent, high, planned or lower priority, and review the reasons.',
    watch: [
      'It is learning material, not a procedure: anything tagged <em>Your workplace\'s call</em> depends on your organisation, client, equipment or jurisdiction, and the site\'s own procedure comes first.',
      'The priority answers rest on each scenario\'s stated backup and service assumptions — change an assumption and the priority can change, which is why every card has its full situation.',
      'The drawings are shortcuts: every phase and step can also be reached from the buttons and the <em>Go to a step</em> list under them. On a phone the drawings scroll sideways inside their own box.',
      'Each tab in Learn: field practice is adapted from Mallee HydroTech and ends with a <strong>Source and credit</strong> panel: the original, its licences and what Flood-Net changed.',
    ],
    related: ['inspections', 'maintenance', 'health'],
  },

  kblevel: {
    summary: 'A day\'s levelling practice from Mallee HydroTech\'s <em>Hydrographer: A Day on the Level</em>, told one step at a time: set your limits, level the instrument, read an E-face staff, run a two-peg test, then plan, book and close a cross-section of a practice weir. Each step has a drawing and a short task marked as you go, using the game\'s own site, route and tolerances.',
    watch: [
      'Nothing here is a real survey — the site is fictional, and the figures are for practice only.',
      'The two-peg and misclose verdicts follow the policy you save in step 2; with none saved, the honest answer is <em>No tolerance recorded</em>.',
      'Your step, policy and ticks are kept only in this browser; <strong>New practice</strong> clears them.',
      'Each tab in Learn: field practice is adapted from Mallee HydroTech and ends with a <strong>Source and credit</strong> panel: the original, its licences and what Flood-Net changed.',
    ],
    related: ['twopeg', 'levels', 'kbstaff'],
  },

  kbriver: {
    summary: 'One routine visit to a river gauging station, step by step: <strong>book the staff gauge and logger before touching anything</strong>, survey the plate from the benchmark, correct it, exchange the sensor that is due for calibration, check the raw head, gauge before clearing the control, then book the departure pair. Each step has a drawing and a practice reading or decision, marked as the original game marks it. Adapted from Mallee HydroTech\'s <em>Hydrographer: A Day on the River</em>.',
    watch: [
      '<strong>It is a training fixture, not a station.</strong> Station 425010 Red Gum Reach and every figure are the game\'s own, and its 1 mm, 5 minute and 2 mm limits are the game\'s design assumptions, not an operating standard.',
      '<strong>Progress stays on this device.</strong> The step, answers and plate position are kept in this browser only; <em>Start the visit again</em> clears them.',
      '<strong>The level book is Flood-Net\'s arithmetic.</strong> Step 3\'s sums come from the same code as the Level Survey sheet, so the two always agree.',
      'Each tab in Learn: field practice is adapted from Mallee HydroTech and ends with a <strong>Source and credit</strong> panel: the original, its licences and what Flood-Net changed.',
    ],
    related: ['inspections', 'camera', 'health'],
  },

  rivers: {
    summary: 'The rivers the stations stand on, one <strong>basin</strong> at a time: where they are, which flows into which, '
           + 'and how long a flood takes from one gauge to the next. The basin is drawn twice — the <strong>real map</strong> and '
           + 'a <strong>transit map</strong> that straightens every bend the way a train map does — and one morphs into the other. '
           + 'Send a flood down from any gauge, drop a raindrop anywhere and follow it to the mouth, compare the basin\'s size with '
           + 'the others and with places you know, look back at its biggest floods, and try the quiz.',
    watch: [
      '<strong>The travel times are estimates.</strong> Each is the middle gap between peaks at the two gauges over at least three '
      + 'past floods, worked out from the Bureau\'s peak records Flood-Net holds — not the Bureau\'s own published travel times. '
      + 'A leg with too few floods, or with floods too scattered to trust, shows none.',
      'The transit map keeps only rivers with a gauge on them, and the national river layer leaves out small creeks (Oxley Creek, '
      + 'the Mooloolah), so a gauge on one of those is not drawn.',
      'Every gauge opens on the <strong>Stations</strong> tab from its details, and <em>Show its stations</em> filters the Stations '
      + 'tab to the basin.',
      'Flow (how much water, in cubic metres a second) is not shown: Flood-Net holds no flow records yet.',
    ],
    related: ['stations', 'maps', 'health'],
  },

  surveyguide: {
    summary: 'A <strong>refresher</strong> on doing a station\'s level survey and the two-peg test, in the order the work '
           + 'goes: what to have before you go, the crew and the kit, the test, choosing the datum, benchmarks, running and '
           + 'booking the levels (with a worked example reduced by the sheet\'s own arithmetic), what to level and how to '
           + 'describe it, the gauge boards, photos, the water check, checking before you leave, the reading camera, and what '
           + 'happens once a survey is sent.',
    watch: [
      'Each step of the Level Survey sheet has a <em>How this part is done</em> note, and its link opens the matching '
      + 'section here.',
      'It is a reminder for somebody who knows how, not a course — the site\'s own instructions and figures come first '
      + 'wherever they differ.',
    ],
    related: ['levels', 'twopeg'],
  },

  export: {
    summary: 'Builds the full set of CSV files Radio Mobile needs, scoped to the networks ticked in '
           + 'the sidebar. The station file itself — the escape hatch from the database — and the '
           + '<strong>Data source</strong> panel that says which of the three sources the list on '
           + 'screen came from are on the <strong>Admin</strong> tab.',
    watch: [
      '<strong>The Stations tab\'s filters have no say here.</strong> What gets exported is the '
      + 'repeaters on the ticked networks plus every station their pass ranges cover — so a '
      + 'station you filtered to a minute ago may not be in the file, and a station you have never '
      + 'looked at may be. The unit count above the button is the set that will be written; check '
      + 'it rather than the map.',
      'That also means a station on <strong>no recorded network</strong> cannot be exported by '
      + 'ticking every box, because nothing pulls it in. Ticking all of them is a little under '
      + 'half the file, not the file.',
      '<strong>The download needs a signed-in session.</strong> Everything that says what this '
      + 'tab would produce — the ticks, the counts and the repeater table — reads without one; '
      + 'what is behind the sign-in is taking the network away as a file, which is the whole list '
      + 'rather than a view of it. Your ticks survive signing in.',
      '<strong>An AI agent or a script does not need this tab.</strong> The read-only station API '
      + '(<code>/api/v1</code>) and MCP server (<code>/api/mcp</code>) answer a station — or a '
      + 'whole-station dossier for a report — at a time, with no sign-in and rate limited. How to '
      + 'connect Claude, Copilot, Gemini, Cursor or ChatGPT is in the agent API link below.',
    ],
    links: [{ label: 'Why the station list lives in Postgres, and what that bought',
              href: 'docs/datastore-decision.md' },
            { label: 'Station data for AI agents and scripts — the read-only API and MCP server',
              href: 'api.html' }],
    related: ['stations', 'passranges', 'admin'],
  },
  admin: {
    summary: 'Where the station data comes from and the housekeeping around it: load '
           + '<code>stations.json</code> from a file, GitHub or the datastore, see which one is on '
           + 'screen and whether the database answers, and snapshot it. Administrators also manage '
           + '<strong>users</strong> and the <strong>allowlist</strong> of who may sign in here, and '
           + 'everybody can read what each user group may do. At the top, administrators get a '
           + '<strong>dashboard</strong>: database health and size, where the data is by part of the '
           + 'app, every table\'s size and rows, who is online and when each user was last seen, '
           + 'and visitors a day — signed in and anonymous.',
    watch: [
      '<strong>Adding a user is adding an allowlist entry.</strong> A person appears under Users '
      + 'the first time they sign in, with the entry\'s initial role. An address lets one person '
      + 'in; <code>@domain</code> lets in everybody at it.',
      '<strong>Viewer is recorded, not enforced.</strong> Editing is decided by the allowlist, so '
      + 'to stop somebody writing, remove their entry — setting them to viewer does not.',
      'The database refuses what would lock everybody out: demoting or deleting yourself, removing '
      + 'the last administrator, or removing the only entry that lets you in. The owner at a '
      + '<code>psql</code> prompt can still do all three.',
      'The <strong>Data source</strong> panel is the first place a schema mismatch shows up: if it '
      + 'says the list came from <code>stations.json</code> rather than the datastore, the app '
      + 'fell back, edits are refused, and <strong>Load from the datastore</strong> retries.',
      '<strong>Snapshot</strong> writes today\'s document out as a file to take somewhere without '
      + 'a network. It is a copy, not a branch — nothing reads it back in automatically.',
      '<strong>Anonymous visitors are counted by a random id this browser keeps</strong> — no name, '
      + 'address or IP. One browser is one visitor a day; clearing its storage makes a new one. Days are '
      + 'UTC. Database calls by role come from <code>pg_stat_statements</code> and count since its last reset.',
      '<strong>Clear settings</strong> forgets what this browser keeps for the app — filters, '
      + 'widths, drafts — and keeps your sign-in.',
      '<strong>A base station can ask for its own ingest token.</strong> Press <em>Request a token</em> '
      + 'on a Raspberry Pi running RPi ALERT (or <em>Ask an administrator</em> in a Serial Monitor card) and '
      + 'it appears under <em>Ingest tokens → Waiting for approval</em> with the code it shows. Check the '
      + 'code matches, then Approve: the device starts sending by itself — nothing to copy. Scanning the '
      + 'QR code on the Pi\'s screen opens that request here.',
    ],
    links: [{ label: 'Access, sign-in and the allowlist', href: 'docs/access.md' },
            { label: 'Ingest tokens, and base stations that ask for one', href: 'docs/ingest-http.md' },
            { label: 'The database schema, migrations and who may write', href: 'db/README.md' },
            { label: 'Why the station list lives in Postgres', href: 'docs/datastore-decision.md' }],
    related: ['export', 'photos', 'basestations', 'tasks'],
  },
  basestations: {
    summary: 'Every base station and ingest point on one list: whether it is checking in, its '
           + 'receivers, its uplink, its power and temperature, and what needs a look. Open one to see '
           + 'its health, software and settings, and ask it to <strong>change a setting</strong>, '
           + '<strong>restart</strong> a receiver or itself, <strong>install an update</strong> or '
           + '<strong>show its log</strong> — without going to site. Below the list are the team\'s '
           + '<strong>SSH public keys</strong>, which a base station installs for its maintenance '
           + 'login if its owner allows it. Administrators only.',
    watch: [
      '<strong>Flood-Net never connects to a base station.</strong> Each one checks in about once a '
      + 'minute, over the same HTTPS door and with the same ingest token as its readings, so nothing '
      + 'listens on it and no port is opened for it. What is asked here waits for that check-in; '
      + 'opening a station makes it check in every five seconds for the next three minutes.',
      '<strong>It can be asked for a short list of things, and nothing else.</strong> The database '
      + 'checks the list and the station checks it again. Never its token, where its readings go, its '
      + 'web page\'s password, its SSH keys, or how much it lets Flood-Net do.',
      '<strong>The station decides how much.</strong> Its owner can set it, on the station and never '
      + 'from here, to <em>report only</em> — its health shows, every request is refused — or stop '
      + 'it checking in at all.',
      '<strong>A request not collected within ten minutes expires</strong> rather than running hours '
      + 'later, and at most 20 wait for any one station. A queued one can be cancelled.',
      '<strong>Team keys are public keys, one per person.</strong> Nothing on the list can log in to '
      + 'anything by itself: a station installs it only if its owner turned that on, and the keys work '
      + 'only from a private network unless the station says otherwise. Take a key off when its owner '
      + 'moves on — stations that take the list drop it within the hour, or a minute if checking in.',
      'A station that posts readings but does not check in is listed as <em>not managed</em>, with when '
      + 'it last posted. Its token is under Admin → Ingest tokens.',
    ],
    links: [{ label: 'Base stations: checking in, what may be asked, and the team keys', href: 'docs/base-stations.md' },
            { label: 'Ingest tokens, and base stations that ask for one', href: 'docs/ingest-http.md' }],
    related: ['admin', 'msglog', 'health'],
  },

  backbone: {
    summary: '<strong>State of the backbone</strong>: every repeater on record with something wrong with it over the period you pick '
           + '(7 to 90 days, 30 by default), <strong>ranked by the sum of its issues</strong>, worst first, and inside each repeater '
           + 'its issues ranked by how much each matters. The summary names each repeater and its one or two key issues, with a bar '
           + 'of its score and a map; then a section a repeater — a timeline of the period, every issue with its evidence, and what '
           + 'they point to. Drawn from what the other tabs already find: Station Health\'s findings (off air, the stations behind '
           + 'it gone quiet together, dropouts, its battery), the <strong>carrier fingerprint</strong> every burst it relays carries '
           + 'and its <strong>signal</strong> at the base stations against its own past, the <strong>corrupted copies</strong> that came '
           + 'on that carrier, and — for editors — its <strong>pass ranges against the air</strong>. It reads itself again every '
           + 'fifteen minutes while it is open.',
    watch: [
      '<strong>"As strong as the clean copy"</strong> means the repeater sent the wrong bits — its receiver heard the station badly, '
      + 'or its radio is failing — rather than our receiver mishearing it; <strong>"reached us clean another way"</strong> means the '
      + 'error entered at that repeater. Interference keeps hours; a failing radio does not.',
      'A carrier measured on one or two days, or one day far from the rest, can be a receiver\'s own tuning that day rather than the '
      + 'repeater — the section says how many days stand behind it.',
      '<strong>Its signal</strong> (how far over the noise its own carrier arrives) needs migration 0083 on the database. Once it is '
      + 'there: the server\'s fading finding at 3 dB, its line day by day, and as notes a fall half way to the finding and a level close '
      + 'to where decodes stop. A low level is its path to the base stations Flood-Net hears it with — not necessarily the one it was '
      + 'built to reach.',
      'The score is a ranking, not a measurement: severity × how much of the network leans on the repeater × still going on or '
      + 'not × the kind of trouble. <em>How it is worked out</em>, at the foot of the tab, gives the weights.',
      'The findings it reads began on 21 October 2026, so a long period holds what there is. The pass ranges against the air need '
      + 'an editor: they read the last seven days of receptions, as Signal Routes does.',
    ],
    links: [
      { label: 'State of the backbone — what is gathered, how it is ranked, and how to read it', href: 'docs/backbone.md' },
    ],
    related: ['health', 'repeaters', 'flipsources', 'signalroutes', 'passranges', 'basestations', 'review', 'investigations'],
  },

  repeaters: {
    summary: '<strong>Every repeater in one place.</strong> A map of the <strong>links</strong> between them — two repeaters whose '
           + 'pass ranges share an address and that are close enough to hear each other — and from each to the base stations in '
           + 'reach; then a table of each repeater\'s station number, network, channel, the addresses and field stations its pass '
           + 'ranges carry, its pass ranges <strong>set</strong> beside what the base stations hear it relaying (<strong>as '
           + 'heard</strong>, found by its carrier), its <strong>carrier offset</strong>, its delay as it really is (<strong>actual</strong>: '
           + 'recorded, or measured on the air) and as planned. Press a heading to sort by it; open a row to list the stations it passes '
           + 'on, each a link to the Stations tab; save the list as a CSV. The map zooms with the wheel, and ⛶ opens it full screen.',
    watch: [
      'A link is a distance, set over the map (100 km to start, the Stations map\'s own <em>Max TX distance</em>), not a coverage '
      + 'model: a hill can break one drawn here, and a long clear path can make one it leaves out. <em>Linked to nothing</em> is a '
      + 'repeater with no neighbour and no base within that distance.',
      '<strong>As heard</strong> is the base stations\' last seven days, worked out by the server every hour from every burst they '
      + 'decode, so it fills as the tab opens, signed in or not. A run of addresses ends where one was heard coming in another way; '
      + '<em>off record</em> is heard on its carrier but in no pass range on record — the record or the radio wants correcting.',
      '<strong>Delay (actual)</strong> is the delay recorded on the station, or else <em>measured</em>: the gap between a station\'s own '
      + 'burst and the repeater\'s copy of it at one base station (its <em>turnaround</em>), less the 133 ms frame and the 300 ms the app '
      + 'takes a transmitter to need to come up — a figure nobody has timed on these radios, so read the measured delay as close, not '
      + 'exact. A repeater none of whose stations is heard direct where its copies are has no measurement.',
      'The carrier offset is against the rest of the transmitters the same base stations hear, over the last week — 0 is "like the '
      + 'rest", not "exactly on frequency". Past ±2.5 ppm decodes suffer; Station Health\'s <em>Transmitter frequency</em> panel has '
      + 'each one\'s days.',
      '<strong>Delay (planned)</strong> is ⏳ Repeater Delays\' plan; <em>change</em> marks one 50 ms or more from the actual. Nothing '
      + 'on this tab writes to a station.',
      'A word with a dotted underline says what it means when the pointer rests on it; <em>What the words on this page mean</em>, '
      + 'at the foot, lists them all.',
    ],
    related: ['passranges', 'repdelays', 'backbone', 'signalroutes', 'stations', 'flipsources'],
  },

  repdelays: {
    summary: '<strong>What each repeater\'s delay should be</strong>, so that repeaters relaying the same reading never send their '
           + 'copies on top of each other — two repeaters on one delay that both pass an address and both hear its station '
           + 'answer in the same instant, and every receiver hearing both gets the copies bit on bit: flipped bits and ghosts. '
           + 'Worked out from the station register for every repeater on file (Queensland and northern New South Wales): each '
           + 'reading followed from its station through the repeaters that would relay it, where two copies meet at a base or a '
           + 'repeater that wants it, and the delays that keep them furthest apart — <strong>group by group</strong>, with how '
           + 'many pairs are still <strong>on top</strong>, <strong>close</strong> or <strong>clear</strong>, and what a longer '
           + 'delay than a second would buy.',
    watch: [
      'Hearing is a distance (80 km from a field station, 100 km between repeaters and to a base), not a coverage model: a '
      + 'hill can make a pair that is not there, and a long path over water can leave one out. Check a group on the air '
      + 'after it is set — Bit-Flip Sources and Station Health show whether its corrupted copies fall.',
      'Clear means a lead-in and a frame apart: 433 ms on the app\'s 300 ms lead-in, a figure nobody has timed on these '
      + 'repeaters. Under a second there is not room to clear the busiest groups; <em>What a longer delay buys</em> shows '
      + 'how many pairs each limit leaves, if the repeaters take more.',
      'A repeater with no channel on record is taken to share one with its neighbours. Recording the channels can free it.',
      'A word with a dotted underline — a heading such as <em>Apart</em>, or a chip such as <em>Clear</em> — says what it means '
      + 'when the pointer rests on it; <em>What the words on this page mean</em>, near the foot, lists them all.',
      'Record each delay on its station as it is set (the repeater\'s card, <em>Repeater delay (ms)</em>) and the plan keeps '
      + 'it from then on and plans the rest around it. Nothing on this tab writes to a station.',
    ],
    links: [
      { label: 'Repeater delays — the assessment, the method and the plan as of October 2026', href: 'docs/repeater-delays.md' },
    ],
    related: ['passranges', 'repeaters', 'stations', 'flipsources', 'propagation', 'biterrors'],
  },

  investigations: {
    summary: 'Strange data we have looked into, and what was behind it: a <strong>write-up</strong> each, newest first, '
           + 'that leads with the answer, then the evidence, and says what is <strong>established</strong>, what is '
           + '<strong>likely</strong> and what is still <strong>open</strong>. Each is two printed pages with its figures, '
           + 'and opens in a tab of its own to read or print, or comes as a PDF with <strong>Download PDF</strong>.',
    watch: [
      'A write-up is dated, and says how sure it is. "Open" means the cause is narrowed, not proven — read its next '
      + 'steps before acting on it.',
      'Every figure is drawn by a script from the exports kept beside it in the repository, so it can be checked, or '
      + 'run again on new data.',
      'The list is read from the investigations page itself, so it needs a connection; the reports are not saved '
      + 'for use with no signal.',
    ],
    links: [
      { label: 'The investigations as a page of their own', href: 'investigations/' },
    ],
    related: ['health', 'backbone', 'flipsources', 'arrodata', 'bitbench'],
  },

  bulletins: {
    summary: 'The <strong>Network Bulletin</strong>: the network\'s last day, or week, as a short animated bulletin presented by one of the '
           + 'Droggies. <strong>The bulletin service is currently paused due to cost constraints</strong>, so this tab shows only that '
           + 'notice for now; the findings a bulletin would have told are all on Station Health.',
    watch: [
      'Nothing is fetched, written or voiced while the service is paused, and no earlier bulletins are shown.',
    ],
    related: ['health', 'backbone', 'investigations', 'methodology'],
  },

  methodology: {
    summary: 'How the network\'s health is judged: what the regular assessments look for, the <strong>data</strong> they read and '
           + 'how each one <strong>decides</strong>, with its numbers. Bit flips most of all — how a <strong>corrupted copy</strong> '
           + 'is caught, how we know it is a flip and not a reading, and how it is put down to the transmitter that made it, by '
           + '<strong>pass range</strong> and by <strong>carrier fingerprint</strong>. Then checks and silences, batteries, sensors '
           + 'against their neighbours, the radio itself, airtime, the Backbone\'s ranking, and what none of it can see.',
    watch: [
      'Each section opens on its own; the list at the top jumps to one. Words with a dotted underline explain themselves on '
      + 'hover, and the fold at the end lists them all for a phone.',
      'The numbers are the ones the checks use: Station Health\'s are read from its own code, so they cannot drift; the '
      + 'database\'s are written as its jobs set them.',
      'A method narrows where to look; it does not convict. A site visit or a field test settles it.',
    ],
    related: ['health', 'backbone', 'flipsources', 'investigations', 'biterrors'],
  },

  tasks: {
    summary: 'The jobs handed to a <strong>team</strong>, each at a station: what needs doing, which team has it, how far it has '
           + 'got — <strong>open</strong>, <strong>in progress</strong>, <strong>waiting</strong>, <strong>done</strong> or '
           + '<strong>cancelled</strong> — when it is due, and a <strong>thread</strong> of every change and note. Filter by whose, '
           + 'status, team and station; open one to move it on, or — if you hand out tasks — make one. <strong>My teams</strong>, '
           + 'under the list, shows who is on your teams, and lets a team\'s owners add and take off its members. A station\'s '
           + 'card lists the tasks still going there. And the <strong>SoRT</strong> scope builder hands the jobs a forum agreed '
           + 'straight over: they arrive here to be checked before anything is made.',
    watch: [
      '<strong>Seen by the people they are for.</strong> A task is seen by the team it is handed to, whoever made it and the '
      + 'people who hand out tasks — not by every approved account, since some are councils, contractors and other outside '
      + 'users. A team\'s roster is seen by its own people and administrators only.',
      '<strong>Who hands out tasks:</strong> administrators and the members of a team marked as handing them out (the SoRT '
      + 'Forum) — to any team — and a team\'s owners, to their own team. Administrators make the teams and name their owners '
      + 'on the Admin tab, under Teams; owners add members by the address of their Flood-Net account.',
      '<strong>The team moves it on</strong> — open, in progress, waiting, done — and writes notes. Whoever handed it out, an '
      + 'owner of its team and the people who hand out tasks also hand it to another team, change its words or date, and '
      + 'cancel it or bring it back. Every change is kept in its thread, with who and when.',
      '<strong>From SoRT, nothing is made until you press Create.</strong> Each task is shown with its team picked for it — '
      + 'the team looking after the hub SoRT named, or the team by name — to change before it is made. A task already '
      + 'made from the same hand-off says so, with a link to it, rather than being made twice.',
      '<strong>Nobody is told yet.</strong> A task waits on this tab and on its station\'s card: an email when one is handed '
      + 'to your team comes later.',
      'A word with a dotted underline says what it means when the pointer rests on it; <em>What the words on this page '
      + 'mean</em>, at the foot, lists them all.',
    ],
    links: [{ label: 'Accounts, the groups, and who may do what', href: 'docs/accounts.md' },
            { label: 'The database: teams, tasks and who reads them', href: 'db/README.md' }],
    related: ['health', 'maintenance', 'inspections', 'admin'],
  },

  review: {
    summary: 'A radio network reviewed the way a planner reviews one. Pick the <strong>repeaters and bases</strong> '
           + 'it runs through — and any <strong>proposed site</strong>, which is only a pin — and every field station '
           + 'they carry gets a row: its <strong>fade margin to each</strong>, its best path, how many paths are good, '
           + 'and what the <strong>attenuator found on site</strong> when it was last tested, with how far the model and '
           + 'the field agree for this network. Under it, <strong>the model against every attenuator test</strong> on '
           + 'file — network-wide, by distance, by hub and by basin; then how Flood-Net\'s figures relate to '
           + '<strong>Radio Mobile\'s</strong>, the <strong>design principles</strong> a network is checked against, and the '
           + 'register\'s own faults that skew a review — with each repeater and base checked against the LiDAR. '
           + 'Administrators only.',
    watch: [
      '<strong>The margins are the link budget card\'s.</strong> Each cell is one way, the station to the hub, over the '
      + 'same ground the card and the fade-margin map use, so the three can never give two figures for one link. The '
      + 'card\'s propagation settings — the model, the ground, the field allowance, the repeater mast — change all three.',
      '<strong>Field-calibrated, not physical.</strong> The default model is Longley–Rice over the bare terrain less a '
      + 'field allowance fitted to every attenuator test on file (paths up to 35 km); the land-cover model it replaced '
      + 'read tens of decibels pessimistic against the same tests. Right on average across the network — any one path '
      + 'can be ±10 dB, and a long link built with a better antenna than the register records reads better than modelled.',
      '<strong>A hub far from the network is a register entry.</strong> The history check fits the allowance hub by hub; '
      + 'one whose stations all read 10 dB better or worse than modelled is short of something in the register — a mast, '
      + 'an antenna, a position — and fixing that is what makes the next run agree.',
      '<strong>Radio Mobile and Flood-Net agree on average.</strong> At the network\'s allowance they read within a dB of '
      + 'each other for the same path, and both about 2 dB above the attenuator where both were checked. Path for path '
      + 'Radio Mobile is a little nearer, because it was given each site\'s own antenna and mast; given the same, '
      + 'Flood-Net matches it. A figure read off a display that tops out — every strong path the same ceiling, say '
      + '49 dB — is clipped, and means “at least that”.',
      '<strong>Measured margins are end to end, and in steps.</strong> An attenuator test to base takes whatever path '
      + 'the station actually uses, so it is set against the best cell in the row. Most attenuators step in 3 dB, so a '
      + 'test that carried 24 dB and not 27 puts the margin at 24–27 (a reading off that grid came from a 1 dB '
      + 'attenuator: a 1 dB step); a model figure anywhere in the step is no error, and a reading at the 30 dB limit '
      + 'says only “at least 30”.',
      '<strong>LiDAR is a setting, not the default.</strong> The card can price a path over 5 m LiDAR at its ends and '
      + 'obstacles; held against the tests it was no better, because 5 m ground prices the register\'s rounded '
      + 'positions exactly. It is for studying one site whose position is known, and for checking the register.',
      'Every repeater and base on a radio system with a field station\'s 4 m antenna is computed on an assumed mast '
      + '(10 m unless the card says otherwise). Its real height, on a radio system of its own, takes the assumption away.',
    ],
    links: [{ label: 'Network review, and how the fade margin was calibrated', href: 'docs/network-review.md' }],
    related: ['stations', 'passranges', 'basestations'],
  },
  a2plan: {
    summary: 'A draft plan for management of moving the ALERT networks to ALERT2: the <strong>equipment</strong> '
           + 'and how much of it (ELPRO ERT-A2 at every field station, repeater and base, a 115E-2 gateway behind each '
           + 'base receiver), <strong>where the work is</strong> by region and catchment, the <strong>network reviews</strong>, '
           + 'the <strong>backbone repeaters</strong> to acquire, audit, retrofit or rebuild first, the <strong>cut-over</strong> '
           + 'of each catchment onto an ALERT2 backbone in concentration mode (its ALERT1 stations untouched), the <strong>timeline</strong>, the '
           + '<strong>effort in FTE</strong> and the <strong>cost</strong> by financial year. Every figure is worked from the '
           + 'station register as loaded, under <strong>🎛️ Try it another way</strong> — sliders and switches that work the '
           + 'whole plan again as they move, and <strong>Catchments in the plan</strong>, a box for every catchment and region '
           + 'to choose which are remediated. Listed only to the people nominated to see it — administrators too are '
           + 'left out unless they are on the list, which is folded under the heading.',
    watch: [
      '<strong>It is an estimate, and says so.</strong> The quantities are counted from the register; the rates, '
      + 'durations and unit prices are the draft\'s proposals, and a supplier\'s quote replaces them under '
      + '<em>Unit costs and rates</em>.',
      '<strong>The card is kept on this device; a scenario in the database.</strong> Under <em>📁 Scenarios</em>, '
      + '<em>Save as a new scenario…</em> keeps the card under a name — private, seen by nobody but you, until you press '
      + '<em>Share</em>, when everybody who sees the plan can load it. Only its author saves changes to it, shares it again or '
      + 'removes it; anybody else loading it saves their own copy. “The proposal” puts the sliders back and leaves the '
      + 'catchments ticked and their order as they are; the figures at the top say how far any scenario is from the '
      + 'proposal over every catchment.',
      '<strong>A catchment is cut over on the backbone in one step.</strong> It needs the repeaters that hear its stations '
      + '(fitted as concentrators: ALERT1 in, ALERT2 on) and every repeater from them to a base, by the fewest backbone hops on '
      + 'record; a repeater shared with an earlier catchment is done once. Where the register has no way to a base, the relays are '
      + 'not counted and the plan says so.',
      '<strong>A site condition</strong> — fit-out only, a retrofit, or the structure rebuilt — is set in section 5\'s '
      + '<em>Site conditions</em> table and kept in the database: one answer per site, the same for everybody who sees the plan, '
      + 'whatever scenario is loaded, with who set it and when. A site with its condition set is costed at that and not '
      + 'audited; one left <em>Not assessed</em> is audited first and costed at the card\'s mix. It is what is known, not a '
      + 'lever: the proposal is worked with it too.',
      '<strong>A repeater outside the catchments ticked stays in the plan</strong> when it carries a station inside them — '
      + 'that station\'s readings reach a base through it — or relays one of those to a base, and the plan marks it as outside.',
      '<strong>The backbone is map-backbone.js\'s rule</strong> — repeaters sharing an open pass-range window with another, '
      + 'or with a base, within the hop distance on the card. Owners come from the station record or the SLS, and a site '
      + 'with neither is counted as “no owner on record”, not guessed.',
      '<strong>Who sees it is a list.</strong> <em>Seen by …</em>, under the heading, says who is on it. Somebody who may '
      + 'nominate adds a person by the address they sign in with (an approved account), lets them nominate too, or takes '
      + 'them off; the plan always keeps one person who may nominate.',
      '<strong>Hidden is not secret.</strong> The tab is left out of the nav for anybody not on the list, but its '
      + 'words are in a public repository. Nothing that must stay private belongs in it.',
    ],
    links: [{ label: 'Network review and the design principles', href: 'docs/network-review.md' },
            { label: 'The ELPRO 115E-2 as a base-station gateway', href: 'docs/elpro115e_mqtt.md' }],
    related: ['review', 'alert2', 'basestations'],
  },
  pathtest: {
    summary: 'The <strong>Path test planner</strong> picks ALERT addresses to send from the field to test the radio path to one '
      + 'repeater: addresses only that repeater passes on, so no real station\'s readings are touched. <strong>One ID</strong> asks '
      + 'whether the repeater heard you and the reading reached a base; <strong>Stepped IDs</strong> sends several through more and more '
      + 'attenuation, so which arrive says how much fade margin the path has. <strong>Check Flood-Net</strong> looks for them in what the '
      + 'base stations received. Under it, <strong>Send from the radio</strong> has a Quansheng UV-K5 V3 or UV-K1 on the Serial Monitor '
      + 'send the addresses itself and check each one arrived. The <strong>ALERT / ALERT2</strong> switch at the top is the same one as '
      + 'on ALERT IDs.',
    watch: [
      '<strong>A miss does not say which hop failed.</strong> With an address only the repeater passes on, a base has to hear the repeater '
      + 'itself; nothing arriving cannot tell "the repeater did not hear you" from "no base hears the repeater". The card names the bases on file as hearing it.',
      '<strong>Safe means nobody else answers.</strong> An address is safe when only this repeater\'s pass ranges cover it and no station or '
      + 'set-aside allocation holds it. Where there is none, the card lists the addresses fewest others carry and says so.',
      '<strong>Only messages after you start count.</strong> <em>I\'ve started sending</em> keeps the addresses and starts the clock, so an '
      + 'older reading on the same address cannot pass for yours.',
    ],
    related: ['passranges', 'serial', 'qsim', 'repeaters'],
  },
  tdma: {
    summary: 'The <strong>TDMA Planner</strong> works out an ALERT2 time-slot plan for one radio channel: a valid frame length, '
      + 'the slot each field station and repeater transmits in, how many bytes each slot carries at the storm peak against how '
      + 'many it must, and how long the slowest report takes to reach the base. Sketch a network from a few counts, or pick '
      + 'repeaters from the register and their stations come with them; the sheet at the foot says what to set on each unit.',
    watch: [
      '<strong>Deepest first.</strong> A repeater\'s slots come after every slot it forwards, so a report crosses every hop within one frame; order by name and the plan shows the extra frame of delay.',
      '<strong>Peak, not average.</strong> Slots are sized to the storm peak you set — reports per frame, sensors per report, path bytes per hop. A run that cannot carry its peak needs more repeater slots per frame, and the plan says how many; only a single AirLink payload past 1023 bytes has its oldest PDUs dropped (AirLink §3.2).',
      '<strong>The ERT-A2 manuals show no slot menu.</strong> The sheet prints the IND API names for frame, slot and offset; confirm with ELPRO where your units take them.',
      '<strong>Keep slots spare.</strong> Network Review\'s principle: slots for stations not yet built, and a slot left empty where another network\'s receivers are within about 50 km.',
    ],
    links: [{ label: 'How the planner works it out', href: 'docs/tdma-planner.md' },
            { label: 'Network Review', href: 'docs/network-review.md' }],
    related: ['review', 'alert2', 'network'],
  },
};

// ── The breakpoint scale (#109) ──────────────────────────────────────────────
// Six named steps, and this object is the only place they are written down.
//
// Before #109 styles.css held 23 `@media (max-width:)` blocks across *nine*
// distinct widths — 1400, 1200, 1100, 1000, 900, 720, 700, 560, 380 — which is
// not a responsive system, it is nine independent decisions that happened to
// be in the same file. Three of them were folded away (1200→1400, 1000→1100,
// 720→700; each fold carries its reasoning at the block it changed) and the
// six that remain are these.
//
// It lives in core.js rather than in styles.css for two reasons. CSS custom
// properties cannot be used inside a media query, so tokens there would look
// usable and not be. And two of these steps are already load-bearing in
// JavaScript — the nav auto-collapses at `md` and becomes a drawer at `xs` —
// so the app was going to hold the numbers regardless. `npm run shell` reads
// this object out of the running page and fails on any max-width in styles.css
// that is not one of its values, which is what makes "U1–U6 must not introduce
// a new breakpoint" a checked claim rather than an instruction.
//
//   xl  1400  the widest layouts give up a column (help panel narrows,
//             .crud-layout and the Workbench rail stack)
//   lg  1100  side-by-side becomes stacked (.layout, .map-layout, Radio Path
//             Maps, the Workbench)
//   md   900  a tablet. The nav auto-collapses to the icon rail, header
//             buttons drop their labels, tables switch to automatic layout and
//             scroll inside their wrapper
//   sm   700  two-column content folds to one (forms, pickers, optional table
//             columns)
//   xs   560  a phone. The nav and the help panel stop being columns and
//             become drawers over the page
//   xxs  380  the smallest phone. The banner shrinks its title rather than
//             pushing a button off the edge
//
// Adding a seventh step is allowed — it is a change to the system, made here
// and documented in docs/design-system.md, not a number typed into one tab's
// media query.
const BREAKPOINTS = { xl: 1400, lg: 1100, md: 900, sm: 700, xs: 560, xxs: 380 };

// Matches the width transition in styles.css (--motion-rail). Measuring a map
// mid-slide is worse than not measuring it at all, so the invalidate that
// follows a collapse waits the transition out rather than racing it.
const NAV_TRANSITION_MS = 160;

// Below this the nav starts collapsed, on first visit only. The Stations tab
// is one long column on a laptop already, and a second permanent column beside
// it is one too many. Named off the scale rather than repeated as a literal —
// this is what `md` *means*.
const NAV_AUTO_COLLAPSE_PX = BREAKPOINTS.md;

// How the digital twin works: what was the Digital Twin tab's help, when it
// had a tab. It is not keyed by a tab any more — the twin is inside the
// Stations map and its controls are the 🧊 pane of that tab's side panel — so
// it is not in HELP (whose keys are TABS' ids, `npm run help`); the pane
// shows it at its foot (digital-twin.js, paneHtml).
const TWIN_HELP = {
  summary: 'One station\'s patch of ground in three dimensions — the real relief under it from the '
         + 'best public elevation model there is (Queensland\'s 0.5–1 m LiDAR where it exists, the '
         + '~30 m SRTM elsewhere), the aerial imagery draped over it, <strong>the station as built</strong> '
         + 'where it stands — the Type 3 rainfall pole, the river-gauge tower with its platform and '
         + 'extension ladder, its staff gauge and its flood levels marked on it, a manual collector or staff gauge, or a red post where the record cannot say — with '
         + 'the other stations, the bridges and the trees and buildings in the patch, and a 1.75 m figure beside it for scale. Orbit it, '
         + 'look straight down on it, or take the POV and walk about in it at eye height (and up the '
         + 'ladder); widen the ground past the square round the station — to a bridge down the river, '
         + 'or to a rectangle you draw on the map; point at the ground for its height in m AHD and as a '
         + 'local gauge height, and click two points to measure between them; move the station\'s pin to where it stands on '
         + '10 cm imagery; and '
         + 'download the whole scene as a <code>.glb</code> that Blender opens in one step.',
  watch: [
    '<strong>Everything in the view is indicative modelling</strong>, and the red line along the '
    + 'foot of every twin says so for as long as it is '
    + 'up: the ground is an elevation model, the imagery is draped on it, the station is built from '
    + 'its record, and the water is a level surface at the recorded levels. None of it is a survey, '
    + 'a flood map or a forecast; check anything that matters on site.',
    '<strong>The ground can be wider than the square.</strong> In <em>Scene</em>, <em>Ground area</em> '
    + 'has squares to 6.4 km, and under it four boxes say how many metres of ground to keep west, east, north '
    + 'and south of the station — so the area can run a kilometre down the river and no further up it. '
    + '<em>Widen the area to hold a bridge</em> lists the bridges up to 3 km past the edge, and one press '
    + 'rebuilds the twin wide enough to hold the one picked; <em>▭ Draw it on the map</em> puts the twin aside '
    + 'so you can drag a rectangle on the map. An area that is not the plain square is kept for that station; '
    + '<em>Back to the square</em> undoes it. A wide area is sampled more coarsely than a small one — the panel '
    + 'says how far apart the samples are — and <em>Ground detail</em> asks for finer, which takes longer.',
    '<strong>Heights, two ways.</strong> Point at the ground and its height shows beside the pointer in '
    + 'metres AHD (above sea level, near enough) and as a <em>local gauge height</em> (LGH): what a gauge board '
    + 'would read there, which is the height above that gauge\'s zero. <em>Heights and measuring</em> in this '
    + 'pane says whose gauge that is and lets you pick another — a gauge near by, the channel bed, or a level '
    + 'you type in. On a phone, tap the ground instead: a tap pins the point and the pane reads it out. Two '
    + 'pinned points give the distance and fall between them and a cross-section of the ground, with the '
    + 'water at the level now shown. The ground between samples is drawn flat, so anything narrower than the '
    + 'spacing may not show.',
    '<strong>Flood peaks near here.</strong> The pane lists the floods recorded at this station and at the '
    + 'gauges within 25 km, flood by flood. Each peak is given as it read on its own gauge, in metres AHD, and '
    + 'as it would read on the gauge you have chosen (LGH); the last column is how much higher or lower the water '
    + 'peaked there than at the reference gauge in the same flood. <em>Compare from here</em> beside any gauge makes '
    + 'it the reference, and every figure is worked again. Each row is coloured by the flood level it passed at '
    + 'its own gauge — minor, moderate, major or an AEP flood — and the headings sort the table. Tick <em>On the 3-D '
    + 'scale</em> beside a gauge to draw its floods as water here; gauges within 2 km on the same river are ticked '
    + 'to begin with. These are recorded heights set side by side, not a model of the river between the gauges.',
    '<strong>The twin is inside the Stations map.</strong> With <em>Offer the digital twin at close '
    + 'zoom</em> ticked in Layers (it starts off), from zoom 17 with a station under the view a card '
    + 'on the map offers it, saying what aerial imagery covers the station and when '
    + 'it was flown; press Open the digital twin and the map hands its rectangle over, and ← Map or '
    + 'Escape gives it back at the same zoom. 🧊 Digital twin on a station\'s card, or a station '
    + 'picked in this pane, goes straight there. This pane is the rest of it: the settings, the '
    + 'Ground truth panel and the .glb — ⚙ Settings on the twin\'s bar opens it.',
    '<strong>It moves the way the 3-D map does.</strong> Drag to move the ground, right-drag or '
    + 'Ctrl-drag to turn and tilt, wheel or double-click to zoom; on a touch screen drag, pinch, '
    + 'twist to turn and slide two fingers up or down to tilt; the arrows move it, and Shift with '
    + 'them turns and tilts. The compass and tilt buttons under ⛰️ in the side panel face it north '
    + 'and look straight down, as they do on the map. The hint along the foot of the stage says so.',
    '<strong>📍 Move pin</strong> puts the station where it stands: drag the amber post across the '
    + 'ground, or click where the station is, and a panel on the stage reads the new position to the '
    + 'centimetre. Round the station and the pin the State\'s finest imagery is draped again — 10 cm '
    + 'over most towns, where the rest of the patch is 0.39 m. Save writes the position (and nothing '
    + 'else) through the station editor\'s own save, then rebuilds the twin on the new spot. The '
    + 'same mode works on the 2-D map and in ⛰️ 3-D.',
    '<strong>🔄 Orientation</strong> turns the station to the way it faces on the ground — the side '
    + 'its enclosure door or a tower\'s ladder is on. Turn it with the bearing box, the 15° buttons '
    + 'or the slider, or orbit round to where the front should be and press Face the view. Save '
    + 'writes the bearing on the station for everybody; a station with none recorded is drawn facing '
    + 'south. The walk, the ladder and the deck turn with it.',
    '<strong>The lines over the view fold away</strong> ten seconds after the twin opens — the '
    + 'status, the paths, the photos, the water and the notes — so the stage gets the height back. '
    + '▾ Details brings them back (it counts the notes while they are folded); once pressed, they '
    + 'stay as you left them.',
    '<strong>The radio paths are drawn from the antenna</strong> as rays to the edge of the patch, '
    + 'along the line of sight to the far station, each named at its end. Inside the Stations map '
    + 'they are the map\'s own lines — the same filters, the same colouring (channel, fade margin or '
    + 'line of sight), the same culled set.',
    '<strong>The country runs to a horizon 60 km off</strong> — far ground round the patch from the '
    + 'State\'s raster at 40 m and the ~30 m tiles beyond, under a sky, with haze — but it is scenery: '
    + 'coarse on purpose, dropped for the Earth\'s curve, not in the .glb and not clickable. The '
    + 'patch is the survey. It is a few more requests, so the Scene panel can switch it off.',
    '<strong>The ground is a model, not a survey.</strong> Queensland\'s service is bare-earth LiDAR '
    + 'in AHD at 0.5–1 m where the State has flown it and SRTM where it has not, and it does not say '
    + 'which per pixel — a patch that looks smooth may be the 30 m data. Outside Queensland the '
    + 'ground is the same ~30 m terrain tiles every profile in this app reads, and the notes say so: '
    + 'at that resolution the channel a gauge sits in is not there.',
    'A recorded height well above the ground at the pin usually means the <strong>coordinate is the '
    + 'gauge down in the channel and the mark is the hut on the bank</strong> — a flag on the '
    + 'position, not a correction to the height. The Ground truth panel puts the two side by side, '
    + 'with what Elvis says at the point and which dataset it read.',
    '<strong>The station is read from its record, and nothing is assumed.</strong> A telemetered '
    + 'station that reads a river is the tower; one that reads rainfall the Type 3 pole. A station the '
    + 'SLS lists as Manual (or one the Bureau reads daily with nothing saying a radio does) is the '
    + 'observer\'s kit: a silver collector Ø200 × 300 mm for rain, a white 1 m staff gauge for a river, '
    + 'both side by side for both. Where the record cannot say what a station is, it is a red post '
    + '1 m tall, and the notes say what is not known. AL or ALERT in the name (or ALERT addresses) '
    + 'puts an ELPRO ERT-A2 in an enclosure; TM (or satcom) a Campbell CR300 and a Beam SBD modem; '
    + 'every tower cabinet carries a Kisters HS40 bubbler. The doors open when you come up to them.',
    '<strong>Bridges stand over the creek.</strong> The ground is bare-earth LiDAR, which has the '
    + 'bridges taken out, so each bridge in the patch (from the State\'s road network, or '
    + 'OpenStreetMap) is built as a deck — at the crossing height the Bureau lists for the gauge where '
    + 'there is one, else at its banks — with the photograph of the road on it. The other stations in '
    + 'the patch are built too, each named, and each name goes to its own twin.',
    '<strong>The cadastre lies on the ground.</strong> Every lot\'s boundary, in white, with its lot '
    + 'number and plan written in it, and the road reserve outlined and washed in the road colour with '
    + 'the road\'s name in it — Queensland\'s cadastre, the land parcels Queensland Globe draws, on the '
    + 'ground in every view. The line under the stage says which lot the station stands in and how far '
    + 'the road reserve is (or whose road reserve it stands in), and how well the cadastre is plotted '
    + 'there; a click on the ground names the parcel under it. Two switches in the Scene panel; '
    + 'Queensland only.',
    '<strong>You are not necessarily alone.</strong> With <em>Explore together</em> on (the Scene '
    + 'panel), the twin joins a room for its station and whoever else has that station open is '
    + 'drawn where they stand, in the hat, shirt and trouser colours they chose, with their name over '
    + 'their head — and you are drawn for them. Hold Space in the POV, or press Point, and your arm '
    + 'goes out with a laser to whatever you are looking at. The room sees a chosen name (a signed-in '
    + 'address\'s local part, or a visitor number), three colours and metres from the station; never '
    + 'the address, never a coordinate on the Earth. Past four others the twin listens without '
    + 'publishing, to keep the project\'s message budget for the readings it also serves.',
    'Vertical exaggeration stretches the relief and nothing else: the station is its true size and '
    + 'the figure 1.75 m at every setting. They are the ruler.',
    'Everything arrives over the network — the renderer on the first visit (~750 KB), then one '
    + 'raster and one image per patch. Whatever fails, the twin says which and draws what it did get; '
    + 'a ground that could not be read is never drawn flat.',
    '<strong>The water is the station\'s flood levels, stood on the ground.</strong> It rises from '
    + '0 m on the gauge to the highest level the record holds, is held there, let out, and rises '
    + 'again: clear blue below minor, then green, yellow and red past minor, moderate and major, and '
    + 'magenta through to dark blue past the AEP floods — the colour of the rarest level passed, so '
    + 'it never goes back down. It goes where the river would take it, not everywhere low: a hollow '
    + 'behind a bank stays dry until the bank is overtopped. It is one level surface through the '
    + 'patch, and a real flood slopes downstream, so the far edges are a guide. The floods the river '
    + 'has seen — its five largest from the Bureau\'s records, at the level each reached — rise with '
    + 'it as rings on the staff, the highest named; a flood colours nothing. Classes on a gauge whose '
    + 'zero is not surveyed to AHD, and floods whose gauge zero that day is not known in AHD, are named '
    + 'in the notes and not drawn. Not in the .glb.',
    '<strong>The scale up the left of the stage is the water\'s control.</strong> Every level is '
    + 'marked on it at its height, to scale, its name beside it — moved only far enough not to sit on '
    + 'another. ⏸ or ▶ at its head stops and starts the rise; press a name and the water is held at '
    + 'that level; press or drag on the track and the water follows the pointer, taking a level '
    + 'exactly when let go near its mark. On the track, Page Up and Page Down go level to level, Home '
    + 'and End to 0 m and the top. On a phone the names give way to their marks after five seconds — '
    + 'tap the track for five more (a tap only brings them back; drag to move the water) — and the '
    + 'hint along the foot folds to a <strong>?</strong> that brings it back. The line under the stage '
    + 'has the same levels, and <em>Hide the water</em> — each choice remembered.',
    '<strong>Log, beside the scale\'s head.</strong> The scale opens linear — a metre the '
    + 'same height all the way up. Where a station\'s levels crowd together near the top (the AEP '
    + 'floods and the largest floods within a metre or two of each other over major, as at Gatton), '
    + 'it turns <em>logarithmic</em> by itself a few seconds later: measured down from the highest '
    + 'level, so the top metres get the room and every name sits by its mark, and the rise slows as '
    + 'it climbs into them rather than passing them all in its last second — and <strong>Log</strong> '
    + 'lights up. Press it to turn the logarithmic scale on or off; the choice is kept for that station '
    + 'for the session, and the water never moves when the scale does.',
    '<strong>No levels here? Borrow a neighbour\'s.</strong> For a station with no flood heights '
    + 'the twin can put on its ground, the flood line (and a pill on the stage) offers the four nearest stations '
    + 'that have some — their distance, their heights and their catchment. Pick one and its levels '
    + 'are drawn over this channel as heights on its gauge (or, if you say so, as the same metres '
    + 'AHD). Only in the twin, only for the session, and every place that draws them says whose '
    + 'they are.',
    '<strong>Flood velocity, on the ground.</strong> The station card\'s indicative velocity — '
    + 'Manning\'s equation — is worked out again in this pane\'s Flood velocity panel on the twin\'s '
    + 'own ground: in the channel by the gauge and at the station\'s feet, for whatever level the '
    + 'water is at. The slope (the card\'s, the flow line\'s, or one you enter) and the roughness of '
    + 'the channel and the floodplain (any row of Chow\'s table) are yours to change for the session. '
    + '<em>Colour the water by its speed</em> gives every sample of the water its own depth in the '
    + 'same equation, in six blues from pale (under 0.5 m/s) to deep (3 and over), with a key at the '
    + 'stage\'s foot. <strong>The flow line</strong> is traced along the lowest ground from the '
    + 'channel by the gauge to the patch\'s edge both ways, and the slope is read along it — over a '
    + 'short reach a pool reads flat, so the 1,600 m patch reads it better; it says so when it finds '
    + 'no channel or too little fall, and it can be traced again from a point you click. Nothing is '
    + 'saved to the station.',
    '<strong>A 📷 on the ground is where somebody stood with a camera</strong> — a post at chest '
    + 'height, the camera turned the way it faced and a pale wedge for each way a photo from there '
    + 'looked. Click it, pick it from the line under the stage, or walk up to it in the POV and '
    + 'press Enter, and the photos taken there open one after another. Editors only, like the '
    + 'photos themselves; the markers are not in the .glb.',
    'The <code>.glb</code> is in metres, y up, with its origin on the ground at the pole and the '
    + 'station\'s coordinates and datum in its header. Blender: <em>File → Import → glTF 2.0</em>, '
    + 'and it lands z-up. Point cloud data, when it is ingested, will sit in this same scene.',
  ],
  links: [
    { label: 'Digital twin — where the ground and the imagery come from, and the Blender workflow',
      href: 'docs/digital-twin.md' },
  ],
};

// The help panel's own width transition, and it plays exactly the role
// NAV_TRANSITION_MS does: the maps are re-measured once the slide has finished
// rather than part-way through it. Kept in step with styles.css.
const HELP_TRANSITION_MS = 160;

// The side panel's pane, in px (the strip beside it is --mn-help-rail). 470 is
// wide enough for the station table's six columns and the link budget's
// two-column rows without either wrapping, and leaves a 1440 px laptop with the
// nav open a map of about 650 px — wider than the side-by-side split it
// replaced ever gave it. It was 420 until the table took Last heard as its
// sixth column: at 420 the sixth could only be had by clipping the station's
// name or its catchment (see stationsTable). A width the operator has dragged
// is kept (mn-dock-w); this is only where an undragged panel starts.
const DOCK_DEFAULT_W = 470;
// The narrowest a pane may be dragged to while there is room for more. Below
// this the Stations card's head and filter rows — the toggles, + Propose and
// + New, the search box and two Clear buttons — wrap onto four lines, and a
// card is not readable at that.
const DOCK_MIN_W = 300;
// What the side panel always leaves the page, in px: a map that is a strip is
// not a map, and the Stations map beside the pane is the reason the pane is
// resizable at all. Taken off the width #main-content would have, so the map
// itself is this less the layout's padding — about 360 px of map at worst.
const DOCK_MAIN_MIN = 400;

const ROLE_COLOR = {
  field:    '#107c10',
  repeater: '#0b5cab',
  base:     '#c7401a',
  satcom:   '#7c35a3',
};

const ROLE_LABEL = {
  field:    'Field Station',
  repeater: 'Repeater',
  base:     'Base Station',
  satcom:   'Satcom',
};

// What kind of station a station is, or is proposed to be (0039):
// meganet.station_type's four rows, in its order. Written out here rather than
// read from the database, as ROLE_LABEL is: the editor offers them in a session
// that loaded a file, and save_station() refuses a code it does not know
// whichever list the tab offered. A new kind is a row there and a line here.
const STATION_TYPE_LABEL = {
  auto_water_level:   'Automatic water level station',
  auto_rain_gauge:    'Automatic rain gauge',
  manual_water_level: 'Manual water level station',
  manual_rain_gauge:  'Manual rain gauge',
};

function stationTypeLabel(code) {
  return code ? (STATION_TYPE_LABEL[code] || code) : '';
}

// A proposed station, named the same way wherever it is named (0039): a tag
// beside it on the station card, in the station list, on the trail and over
// the twin, with what it is proposed as and for when on its tooltip. `short`
// leaves the year off the tag itself. Empty for a station that is not
// proposed.
function proposedTagHtml(s, { short = false } = {}) {
  if (!s || !s.proposed) return '';
  const what = [stationTypeLabel(s.station_type), s.proposed_year ? `proposed for ${s.proposed_year}` : '']
    .filter(Boolean).join(', ');
  return `<span class="proposed-tag" title="${escAttr(`Proposed — not yet established${what ? `: ${what}` : ''}.`)}"`
    + `>Proposed${!short && s.proposed_year ? ` ${esc(String(s.proposed_year))}` : ''}</span>`;
}

// A decommissioned station (0125): taken out of service, with its readings,
// photos, inspections and history kept. Named the same way wherever it is
// named — a grey tag beside it on the station card, in the station list and in
// the editor — with the year on the tag (unless `short`) and the meaning on
// its tooltip. Empty for a station still in service.
const DECOMMISSIONED_MEANS = 'Taken out of service. Its readings, photos, inspections and history are kept, and it'
  + ' stays on the map and in the list, greyed. Flood-Net does not expect to hear from it, leaves it out of the'
  + ' not-heard checks, and routes no radio path through it.';
function decommissionedTagHtml(s, { short = false } = {}) {
  if (!s || !s.decommissioned) return '';
  const yr = s.decommissioned_year ? String(s.decommissioned_year) : '';
  return `<span class="decom-tag" title="${escAttr(`Decommissioned${yr ? ` in ${yr}` : ''}. ${DECOMMISSIONED_MEANS}`)}"`
    + `>Decommissioned${!short && yr ? ` ${esc(yr)}` : ''}</span>`;
}

// A station's own antenna height (0125), in words for a hover and the editor's
// ⓘ: what the number is and what it changes.
const ANTENNA_HEIGHT_MEANS = 'How high the antenna is above the ground at the station, in metres — the tower or mast'
  + ' included. Where it is recorded, the radio paths, fade margins, hops and coverage are worked out at this height;'
  + ' where it is not, at the height its radio system says (4 m for a field station).';

// ── ARRO ──────────────────────────────────────────────────────────────────────
// ARRO (Contrail) is where a station's telemetry actually lives, and the only
// key it accepts is `site.db_id` — an arbitrary database index, *not* the BoM
// station number in `site.number`. Every link the app builds is assembled from
// the constants below, in one place, because three hard-coded copies of a host
// drift the moment one of them is edited.
const ARRO_HOST         = 'https://contrail-bom.onerain.au';
const ARRO_PATH_GRAPH   = '/graph/';
const ARRO_PATH_SITE    = '/administration/site/details/';
const ARRO_PATH_SENSOR  = '/administration/sensor/details/';
const ARRO_DEFAULT_BASE = ARRO_HOST + ARRO_PATH_GRAPH;

// The host every ARRO link is hung off. The Bit Flipper's "ARRO base URL" box
// writes a full graph URL into state.bfArroBase; that override is taken to mean
// "this whole app talks to that ARRO", so the admin links follow it too — one
// box, not one per placement. A base that won't parse falls back to the default
// rather than producing a broken link.
function arroHost() {
  const raw = (state.bfArroBase || '').trim();
  if (!raw) return ARRO_HOST;
  try { return new URL(raw).origin; } catch (_) { return ARRO_HOST; }
}

// Admin page for a site. `dbId` is site.db_id; null/undefined means the station
// has no ARRO record and callers must render nothing rather than a dead link.
function arroSiteUrl(dbId) {
  return dbId == null ? null : `${arroHost()}${ARRO_PATH_SITE}?site_id=${encodeURIComponent(dbId)}`;
}

// Admin page for one sensor. ARRO needs both keys — the site and the device
// within it — so a sensor with no device_id has no admin page.
function arroSensorUrl(dbId, deviceId) {
  if (dbId == null || deviceId == null || deviceId === '') return null;
  return `${arroHost()}${ARRO_PATH_SENSOR}?site_id=${encodeURIComponent(dbId)}`
       + `&device_id=${encodeURIComponent(deviceId)}`;
}

// A station's ARRO site id, or null. 2,784 of 3,174 stations carry one.
function arroSiteId(s) {
  const id = s && s.site && s.site.db_id;
  return id == null ? null : id;
}

// mm per tip for a station, and whether it is a recorded fact or our default.
// No station carries TBRGbucketSize today and there is no authoritative source
// to backfill from, so 0.2 mm/tip is a fallback, not a measurement — every
// consumer of the result must say which one it got via `recorded`.
function bucketSizeMm(s) {
  const v = s && s.TBRGbucketSize;
  return (typeof v === 'number' && v > 0)
    ? { mm: v,   recorded: true }
    : { mm: 0.2, recorded: false };
}

// "2,784 of 3,174 stations carry one" — same honesty as arroSiteId's gap, for
// an empty field with no authoritative source to backfill it from.
function bucketSizeGapNote() {
  const all = state.data?.stations || [];
  if (!all.length) return '';
  const missing = all.filter(s => !bucketSizeMm(s).recorded).length;
  return `${missing.toLocaleString()} of ${all.length.toLocaleString()} stations carry no recorded bucket size.`;
}

// ── Where else to look at a station ──────────────────────────────────────────
// Five links out of one station: three ways to look at where it is, and the two
// SharePoint libraries the network's paperwork actually lives in. They are
// written once, here, because the map popup and the station editor card render
// the same row and two copies of a URL shape drift the moment one is edited.

// The two document libraries, up to and including the `q=`. Everything before
// it — the site, the library, the `viewid` of the view that lists everything,
// and `view=7` — is what a browser puts in the address bar when somebody opens
// that library and types in its search box, kept verbatim rather than rebuilt
// from parts we would be guessing at.
const FWIN_DOC_SEARCH_URL =
  'https://bom365.sharepoint.com/sites/int-FloodWarningInfrastructureNetworkProgram2'
  + '/Shared%20Documents/Forms/Default.aspx'
  + '?viewid=d017a792%2Db4d7%2D44f1%2Daa85%2D5417f09fbd0c&view=7&q=';
const OOHB_DOC_SEARCH_URL =
  'https://bom365.sharepoint.com/sites/OOHB/FWN%20Library/Forms/AllItems.aspx'
  + '?viewid=3c588f77%2D6255%2D435e%2D9e1c%2Dc04e596dfb5e&view=7&q=';

// What a station's name says about its telemetry rather than about where it is.
// 1,332 of the 3,174 names end in AL (with -B, -P and -P2 variants), 237 in TM,
// and nothing in either library is filed under either — they are the kind of
// site it is, and the search box does not care.
const DOC_SEARCH_SUFFIX_RE = /[\s(]*\b(?:AL(?:[-\s]?[A-Z]\d?)?|TM|ALERT|TBRG)\b[\s)]*$/i;

// The words a document is as likely to abbreviate as to spell out. "Upper Sandy
// Creek" is filed as "Upper Sandy Ck" as often as not — 243 station names say Ck
// where 218 say Creek — so a query naming one spelling cannot reach a document
// written with the other, and a search box ANDs its terms: the wrong half of the
// pair does not merely fail to help, it excludes every hit.
//
// So the pair is not dropped, it is *asked for as either*. `(creek OR ck)` is
// KQL, which is what SharePoint's search box parses, and it keeps the recall of
// dropping the word and the precision of keeping it.
//
// **If the libraries turn out not to honour the operators from a URL, this is
// the one place to change**: `docSearchQuery()` below renders each group, and
// rendering a group as nothing instead — dropping the generic word, which is
// what a person does by hand — is a one-line edit there. Every pill's tooltip
// carries the query it will send, so which of the two is happening is visible
// on screen rather than something to reason about.
//
// Keyed by the spelling to search for first; the values are what the same word
// is written as elsewhere. Nothing that tells two sites apart is in here — only
// the generic half of a name, so "Upper", "North", "Seven Mile" and every proper
// noun are searched as themselves.
const DOC_SEARCH_VARIANTS = [
  ['creek', 'ck', 'crk'],
  ['river', 'rv', 'rvr', 'riv'],
  ['road', 'rd'],
  ['street', 'st'],
  ['mount', 'mt'],
  ['bridge', 'br'],
  ['crossing', 'xing'],
  ['reservoir', 'res'],
  ['station', 'stn'],
  ['avenue', 'ave'],
  ['lane', 'ln'],
  ['drive', 'dr'],
  ['highway', 'hwy', 'hway'],
];

// word → the group it belongs to, built once from the table above.
const DOC_SEARCH_GROUP = new Map(
  DOC_SEARCH_VARIANTS.flatMap(g => g.map(w => [w, g])));

// Words that are not a place at all, and are dropped rather than expanded: the
// kind of telemetry a site is, and the words that join two halves of a name
// together. `tbrg` and `alert` are the mid-name versions of the suffix above —
// "Greenough Rvr TBRG @ Yuin" is a rain gauge at Yuin. The joiners are stop
// words the index drops anyway; taking them out here keeps the query readable.
const DOC_SEARCH_NOISE = new Set([
  'al', 'tm', 'alert', 'tbrg', 'rep', 'repeater',
  'at', 'the', 'and', 'of', 'no',
]);

// Turn a station name into a query for a document library.
//
//   1. The parenthetical goes. It is the river a site is on, or the road it is
//      off, or the word "Repeater" — supplementary, and 122 names carry one.
//      Every extra term is another thing every hit has to match.
//   2. The telemetry suffix goes (above), and so do the noise words.
//   3. Punctuation becomes space, so "O'Shannassy" and "D/S" break into words
//      rather than into things no index holds.
//   4. Single letters go — what is left of D/S, U/S, W/L and the bare "@".
//      Digits stay: the 8 in "Swansea No. 8" is the whole point of that name.
//   5. A word with other spellings becomes `(this OR that)`. "St" is the one
//      whose position decides what it is: leading it is Saint and names the
//      place, so it is searched as itself; anywhere else it is Street.
//   6. A term said twice is said once — "Cudgewa Creek @ Cudgewa North" is
//      three terms, not four.
//   7. Five terms at most, and never nothing — a search that ANDs eight terms
//      finds an empty library, and a search with no terms is not a link.
function docSearchQuery(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';

  const head = raw.split('(')[0].trim() || raw.replace(/[()]/g, ' ');
  const bare = head.replace(DOC_SEARCH_SUFFIX_RE, '').trim() || head;

  const words = bare.toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => w && !(w.length === 1 && /[a-z]/.test(w)));

  const kept = words.filter(w => !DOC_SEARCH_NOISE.has(w));
  const terms = [];
  const seen = new Set();
  for (const [i, w] of (kept.length ? kept : words).entries()) {
    const group = (w === 'st' && i === 0) ? null : DOC_SEARCH_GROUP.get(w);
    const term  = group ? `(${group.join(' OR ')})` : w;
    if (seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
    if (terms.length === 5) break;
  }
  return terms.join(' ') || bare.toLowerCase();
}

// The document-library searches for a station, or null when it has no name to
// search for. Both libraries take the same words: the question is "what has
// anyone filed about this site", and it is asked of each of them in turn.
function stationDocSearchUrls(s) {
  const q = docSearchQuery(s && s.name);
  if (!q) return null;
  const enc = encodeURIComponent(q);
  return { fwin: FWIN_DOC_SEARCH_URL + enc, oohb: OOHB_DOC_SEARCH_URL + enc, q };
}

// Street View / Google Earth / Apple Maps links for a station's coordinates, or
// null when it has none. Google's Maps URLs API drops the viewer on the nearest
// available panorama — on farm tracks and hilltops with no coverage it lands on
// the map instead, which is why the link's title spells that out. Earth is the
// same place from above: the camera form (`@lat,lon,0a,2000d,…`) rather than a
// search, so it flies to the coordinate itself and not to whatever a geocoder
// makes of the name. Apple publishes no URL scheme for opening Look Around at a
// coordinate, so the Apple link is a map pin, not a panorama, and is labelled
// "Apple Maps" rather than "Apple Street View" because it isn't one.
function stationMapLinkUrls(s) {
  if (s == null || s.lat == null || s.lon == null) return null;
  const coord = `${s.lat},${s.lon}`;
  return {
    google: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(coord)}`,
    earth:  `https://earth.google.com/web/@${encodeURIComponent(s.lat)},${encodeURIComponent(s.lon)},0a,2000d,35y,0h,0t,0r`,
    apple:  `https://maps.apple.com/?ll=${encodeURIComponent(coord)}&q=${encodeURIComponent(s.name || '')}`,
  };
}

// Turn-by-turn driving directions to a station (#225), from wherever the person
// pressing it is. On an iPhone, iPad or Mac the link is Apple Maps', which those
// open in the Maps app itself; everywhere else it is Google's, which a phone with
// Google Maps installed opens in the app and anything else opens on the web. The
// destination is the coordinate, never the name, so the route ends at the pin
// and not wherever a geocoder puts the name. Null for a station with no
// position: there is nowhere to drive to.
function stationDirectionsUrl(s, apple = appleDevice()) {
  if (s == null || s.lat == null || s.lon == null) return null;
  const coord = encodeURIComponent(`${s.lat},${s.lon}`);
  return apple
    ? `https://maps.apple.com/?daddr=${coord}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${coord}&travelmode=driving`;
}

// An iPhone, iPad or Mac, read off the user-agent string. iPadOS presents itself
// as a Mac, so "Macintosh" is what catches an iPad as well as a Mac — and both
// open a maps.apple.com link in Maps (offline-tab.js reads the same string).
function appleDevice(ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '') {
  return /iPhone|iPad|iPod|Macintosh/.test(ua);
}

// What a pill says, in three parts: its icon, its name, and the mark after it
// (↗ leaves the site, → or ↓ goes somewhere in it, ⬇ downloads). On a pill
// row the three still read as the one line they always were — a flex box does
// not draw the spaces between the spans, the pill's own gap stands in for them
// — and textContent is still "🚗 Directions ↗". Both station cards lay the
// same spans out as two-column lists (styles.css, .pill-list): the icons in
// one column down the left, the marks in another down the right.
//
// `name` is HTML, so a caller can wrap the words a list's narrow columns drop
// in pillLong(): "Search FWIN docs" on a row, "FWIN docs" under a list's
// Records heading, which already says what kind of thing it is.
function pillText(icon, name, mark = '') {
  return `<span class="pill-ic">${icon}</span> <span class="pill-lbl">${name}</span>${
    mark ? ` <span class="pill-end">${mark}</span>` : ''}`;
}

function pillLong(words) {
  return `<span class="pill-long">${words}</span>`;
}

// ── A paragraph of explanation, folded behind an ⓘ ──────────────────────────
// The station editor's fields and sections each carry a paragraph on what they
// are and how to fill them in: needed the first time, in the way every time
// after, and together they made the card a wall of grey text. Each is folded
// behind an ⓘ beside the caption or heading it explains — one press shows it
// under the field, another puts it away. Only explanation is folded: a count,
// a suggestion or an error is news, and stays on screen.
//
// The paragraph carries the id, `hidden` and class `hint-fold`; this is the
// button that opens it. Not inside a <label> — its name would become part of
// the field's (station-editor.js's efField() keeps it beside the caption).
function hintToggleHtml(id, about) {
  return `<button type="button" class="hint-toggle" aria-expanded="false" aria-controls="${escAttr(id)}"
     onclick="toggleHint(this)" title="About ${escAttr(about)}" aria-label="About ${escAttr(about)}"
     ><span aria-hidden="true">ⓘ</span></button>`;
}

function toggleHint(btn) {
  const el = btn && document.getElementById(btn.getAttribute('aria-controls'));
  if (!el) return;
  el.hidden = !el.hidden;
  btn.setAttribute('aria-expanded', String(!el.hidden));
}

// The pill for it, or '' for a station with no position. It sits in the station
// card's Position group, beside Copy lat, lon and Move pin, rather than among
// the imagery: those pills show somebody else's picture of the ground, and this
// one — like the two beside it — is something done with the position itself.
//
// `live` is the editor card's, for Copy lat, lon's reason: that card's
// coordinate is the boxes, and a link drawn from the saved record beside them
// would send a crew to the pin as it was before somebody dragged it. So the
// href is the record's only until it is pressed — editorDirections() puts the
// boxes' figure in it first, on the press (pointerdown, which is before any
// button's way of opening it, a middle click's and a menu's included) and on
// the click, which is also Enter's.
function directionsPillHtml(s, { live = false } = {}) {
  const apple = appleDevice();
  const url = stationDirectionsUrl(s, apple);
  if (!url) return '';
  return `<a class="pill mn-directions" href="${esc(url)}" target="_blank" rel="noopener"${live
       ? ' onpointerdown="editorDirections(this, false)" onclick="return editorDirections(this)"' : ''}
       title="Driving directions to ${live ? 'the latitude and longitude in the boxes above' : 'this location'} from wherever you are, in ${apple ? 'Apple' : 'Google'} Maps">${pillText('🚗', 'Directions', '↗')}</a>`;
}

// The links above, as pills — one place a URL shape is written, not two, and
// one place they are dressed.
//
// Pills rather than a stack of underlined text (#170): every one of these
// leaves the app for somewhere else, they are the same *kind* of thing as each
// other, and a bare column of links read as a menu nobody asked for. `.pill`
// is `.btn-link`'s shape at a link's weight — see styles.css, where `.pill-list`
// sets them in two columns under a heading on both station cards.
//
// A station with no coordinates still gets the document searches: the two
// libraries are searched by name, and a site nobody has surveyed yet is exactly
// the one whose paperwork is worth finding.
//
// Two kinds of leaving, kept apart since the station card grew groups (#175):
// pills that put the *site* on somebody else’s imagery (stationImageryPills),
// and two that go looking for its *paperwork* (docSearchPills). Both station
// cards — the one on the map and the editor — draw the two as their own
// groups; the other callouts on the map, which have no paperwork to find, draw
// mapViewPills.

// Somebody else’s picture of this ground, by name. Null for a station with no
// coordinates — there is nowhere to point a camera.
//
// Named rather than positional because one caller has to reach *into* the
// order: stationImageryPills puts the KML download beside the Google Earth
// link (#176), and `pills[1]` would be a silent breakage the day a fourth
// imagery service is added. The flat array below is what the callouts draw.
function mapViewPillParts(s) {
  const urls = stationMapLinkUrls(s);
  if (!urls) return null;
  return {
    street: `<a class="pill" href="${esc(urls.google)}" target="_blank" rel="noopener"
       title="Opens the nearest Google Street View panorama; sites with no coverage open the map at this location instead">${pillText('🚶', `${pillLong('Google ')}Street View`, '↗')}</a>`,
    earth: `<a class="pill" href="${esc(urls.earth)}" target="_blank" rel="noopener"
       title="Opens Google Earth looking straight down on this location from about 2 km up">${pillText('🛰️', 'Google Earth', '↗')}</a>`,
    apple: `<a class="pill" href="${esc(urls.apple)}" target="_blank" rel="noopener"
       title="Opens Apple Maps at this location; Look Around is one tap away where Apple has coverage">${pillText('🗺️', 'Apple Maps', '↗')}</a>`,
  };
}

function mapViewPills(s) {
  const p = mapViewPillParts(s);
  return p ? [p.street, p.earth, p.apple] : [];
}

// The imagery group on both station cards: two pairs, which is what the list
// sets side by side in its two columns. The two ways to stand on the ground
// (Street View, Apple Maps — Look Around is one tap further), then the two
// Google Earth errands, the KML download against the Earth link it belongs
// with (#176, export.js): that one takes you to the ground, this one takes the
// network with you. Empty for a station with no position — neither the views
// nor the KML exist without one.
function stationImageryPills(s) {
  const v = mapViewPillParts(s);
  return v ? [v.street, v.apple, stationKmlPillHtml(s), v.earth] : [];
}

// The two document libraries, searched by name — so a station with no position
// still gets both, which is the whole point of searching by name.
function docSearchPills(s) {
  const docs = stationDocSearchUrls(s);
  if (!docs) return [];
  return [
    `<a class="pill" href="${esc(docs.fwin)}" target="_blank" rel="noopener"
       title="Searches the Flood Warning Infrastructure Network Program library for &quot;${escAttr(docs.q)}&quot;">${pillText('📚', `${pillLong('Search ')}FWIN docs`, '↗')}</a>`,
    `<a class="pill" href="${esc(docs.oohb)}" target="_blank" rel="noopener"
       title="Searches the OOHB FWN Library for &quot;${escAttr(docs.q)}&quot;">${pillText('📚', `${pillLong('Search ')}OOHB docs`, '↗')}</a>`,
  ];
}

// ── Copy the coordinate ──────────────────────────────────────────────────────
// Every one of the five pills above *takes* the coordinate somewhere. This is
// the sixth thing an operator wants from a position and the one none of them
// does: hand it over, so it can be pasted into a work order, a radio planning
// tool, a text message to whoever is standing in the paddock. The alternative
// is reading twelve digits off the screen and typing them somewhere else, which
// is the exact operation nobody can check.
//
// Not one of them: every pill above leaves the site, and this one does not go
// anywhere at all. Same shape, different kind of thing — so it is built here
// and placed by each caller, in the Position group on both station cards.

// Six decimal places, the same as MapMovePin writes when it saves a dragged
// pin — about 0.1 m, past what a handheld GPS claims. Number() strips the
// trailing zeros toFixed leaves behind, so a coordinate stored as -33.12 is
// copied as "-33.12" rather than as "-33.120000", and one carrying a double's
// seventeen digits is copied as the six that mean anything.
function stationLatLonText(s) {
  if (s == null || s.lat == null || s.lon == null) return '';
  return `${Number(Number(s.lat).toFixed(6))}, ${Number(Number(s.lon).toFixed(6))}`;
}

// Put text on the clipboard, and say whether it landed. Resolves rather than
// rejects, because every caller wants the same thing from a refusal — to say so
// on the button — and a rejected promise makes that a second code path.
//
// The fallback is not decoration. navigator.clipboard is unavailable over plain
// `file://` and over http on a non-localhost host, which is how this app is
// opened often enough to matter, and it is refused outright when the call is
// not close enough to a user gesture. execCommand('copy') is deprecated and
// still the only thing that works in those cases.
function copyToClipboard(text) {
  const value = String(text ?? '');
  if (!value) return Promise.resolve(false);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(value).then(() => true, () => _copyFallback(value));
  }
  return Promise.resolve(_copyFallback(value));
}

function _copyFallback(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    // Off-screen rather than hidden: a display:none textarea cannot be selected,
    // and scrolling the page to a focused element is the visible glitch this
    // avoids.
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) { return false; }
}

// The pill itself, for the map callout and the station editor card — one place
// it is written, two places it is drawn, the same argument as the links above.
// Nothing at all when the station has no position: a button that copies an
// empty string is worse than no button.
//
// `live` is the editor card's version. There the two coordinate boxes are the
// thing being edited — map-move-pin.js writes a dragged position straight into
// them without re-rendering the card, and a person can type over them — so the
// pill reads the boxes at the click instead of the record it was drawn from,
// and its tooltip names where it is reading rather than a figure that may since
// have changed. Everywhere else the coordinate is fixed and rides on the
// button, which is what makes the callout's pill work with no lookup at all.
function copyLatLonPillHtml(s, { live = false } = {}) {
  const text = stationLatLonText(s);
  if (!text) return '';
  return `<button type="button" class="pill mn-copy-latlon"${live ? '' : ` data-mn-latlon="${escAttr(text)}"`}
       onclick="${live ? 'editorCopyLatLon(this)' : 'copyStationLatLon(this)'}"
       title="${live
         ? 'Copy the latitude and longitude in the boxes above to the clipboard, as decimal degrees'
         : `Copy ${escAttr(text)} to the clipboard — decimal degrees, ready to paste into a map, a work order or a message`}"
       >${pillText('📋', 'Copy lat, lon')}</button>`;
}

// The click. The coordinate rides on the button, so the callout's pill needs no
// lookup at all — but a caller may hand one in instead, which is what the editor
// card does: the two boxes above its pill are live, and a pin dragged into them
// or a figure typed over them has to be what gets copied. Reading them at the
// click is the only version of that which cannot go stale.
//
// The label says what happened and puts itself back. Guarded on isConnected
// because the likeliest place to press this is a Leaflet popup, and a popup
// closed inside the 1.6 s is a button that no longer exists. The markup is
// what is put back, not the text: the pill's label is spans (pillText), and
// both station cards line them up in columns.
function copyStationLatLon(btn, text) {
  if (!btn) return;
  const value = (text != null ? text : btn.getAttribute('data-mn-latlon')) || '';
  // Only reachable from the editor card, whose boxes can be emptied after the
  // pill was drawn. Saying so beats a button that silently does nothing.
  if (!value) { flashPill(btn, '✗', 'No position', 'There is no latitude and longitude to copy'); return; }
  copyToClipboard(value).then(ok => ok
    ? flashPill(btn, '✓', 'Copied', `Copied ${value}`)
    : flashPill(btn, '✗', 'Copy failed', 'Could not copy the coordinate to the clipboard'));
}

// A pill saying what its press did, for 1.6 s, and then its own label again —
// Copy lat, lon's, and the editor card's Directions when its boxes are empty.
// The label it goes back to is the one from before the first flash, so a
// second press inside the 1.6 s cannot leave it reading "✓ Copied" for good.
function flashPill(btn, icon, label, said) {
  const f = btn._mnFlash || (btn._mnFlash = { prev: btn.innerHTML });
  clearTimeout(f.timer);
  btn.innerHTML = pillText(icon, label);
  announce(said);
  f.timer = setTimeout(() => {
    btn._mnFlash = null;
    if (btn.isConnected) btn.innerHTML = f.prev;
  }, 1600);
}

// ── Datastore ─────────────────────────────────────────────────────────────────
// Postgres on Supabase, reached over PostgREST — which is plain HTTP, so this
// costs no library and index.html gains no <script> tag. One constants block for
// the same reason as the ARRO one above: three copies of a host drift the moment
// one of them is edited.
//
// DB_ANON_KEY is public and committed on purpose. It names the project, it does
// not authorise anything — row level security is what decides what an anonymous
// caller may read, and every table is created with RLS on and an explicit policy
// in the same migration that creates it (see db/README.md). The rule that keeps
// that true is worth stating plainly: nothing goes in a table that its policy
// would not hand to a stranger.
const DB_ORIGIN    = 'https://jjprlritvhdqpvphfrnu.supabase.co';
const DB_ANON_KEY  = 'sb_publishable_PV9VjCM8NQeGAJMuwa5TKA_yX9GWacY';

// ── Which way round to the database ──────────────────────────────────────────
//
// A Supabase project ref is a per-tenant hostname that is linked to from nowhere
// and serves nothing a crawler would read, so no categorisation feed will ever
// classify it — and a filter that denies what it cannot classify denies that.
// The Bureau's does. It is what took floodwarning.net off their network, by way
// of the Access team domain, which fails the identical test for the identical
// reason (docs/floodwarning-net.md).
//
// So where this origin can carry the traffic itself, it does: worker/index.js
// forwards `/api/db/*` to the project, and the browser names one host — the one
// it already loaded the page from — for the app, the sign-in and the data alike.
//
// The list is of origins known to have that Worker in front of them, and the
// default when a host is not on it is the direct URL, which is what every origin
// used before the proxy existed. That way round on purpose: an origin nobody
// anticipated — a colleague's static server, a checkout served from a spare
// port — keeps behaving exactly as it always has instead of 404ing against a
// route that is not there. `file://` has no origin to speak of and is listed
// nowhere, so it takes the direct URL too.
const DB_PROXY_PATH     = '/api/db';
const DB_PROXY_HOSTS    = ['floodwarning.net', 'www.floodwarning.net'];
const DB_PROXY_SUFFIXES = ['.workers.dev', '.pages.dev'];

function dbProxyAvailable() {
  if (typeof location === 'undefined' || location.protocol === 'file:') return false;
  const host = (location.hostname || '').toLowerCase();
  return DB_PROXY_HOSTS.includes(host)
      || DB_PROXY_SUFFIXES.some(suffix => host.endsWith(suffix));
}

const DB_URL = dbProxyAvailable() ? `${DB_PROXY_PATH}/rest/v1` : `${DB_ORIGIN}/rest/v1`;

// Supabase Auth (GoTrue) lives beside the Data API on the same project host.
// Derived rather than written out again so the two cannot end up pointed at
// different projects — the failure that produces is a token that verifies as
// valid and authorises nothing, which is a long afternoon.
const AUTH_URL = DB_URL.replace(/\/rest\/v1\/?$/, '/auth/v1');

// MegaNet's tables live in their own schema rather than in `public`, so every
// request has to name it. Reads carry Accept-Profile; writes, when there are
// any, carry Content-Profile.
const DB_SCHEMA = 'meganet';

// The schema this build of the app is written against, checked on connect
// against meganet.app_meta.schema_version. Bump it in the same commit as the
// migration that raises the database's. A mismatch is reported rather than
// papered over — an app newer than its database is the failure that otherwise
// shows up as columns quietly reading as undefined.
// 48: 0047 (receptions) and 0048 (a base station asking for its token) were
// applied live together — 0047 had waited since its own commit, when the
// connection timed out on every write.
// 51: site surveys (survey_list, survey_receptions, survey_summary).
// 52: a station last seen when it was heard (ingest_http's station_status).
// 62: open accounts, approval and views (0062) — bumped in its own commit,
// because a database still on 61 then says so on the Admin tab.
// 63: no landholder contact details (0063) — the Council form's Landowner
// columns and the archive's Property Owner line dropped. Bumped with the file,
// the same way.
// 64: approved accounts read the inspection and maintenance records (0064), so
// contractors see the site codes in them; editors still write.
// 65: the ALERT2 Transition Plan's site conditions and saved scenarios (0065),
// administrators only; a scenario private to its author until shared.
// 66: an administrator's notifications (0066) — the devices turned on, and
// what the Worker's sender asks and reports. Bumped with the file.
// 67: the access track, a kind of site feature (0067) — the GPS tracks driven
// to the sites, loaded as the last of the way into each. Bumped with the file.
// 68: a base station's spectrum rows (0068), the Base Stations tab's waterfall;
// administrators only. Bumped with the file.
// 69: the station document kept (0069) — built as a change commits, not on
// every load, which was running into anon's 3 s timeout. Bumped with the file.
// 70: the rollups built hourly by pg_cron and raw readings kept two years
// (0070). No new shape; bumped with the file, as every migration is.
// 71: receptions rolled up by the hour and the day, kept forever (0071, #241).
// Applied by hand before this bump, which is why it is its own commit.
// 72: a reception's detail as typed columns (0072, #242) — readers see the
// same object through reception_detail(); applied by hand, bumped after.
// 73: the data archive's manifest and retain() that deletes only what it
// holds (0073, #243). 74: receptions and submissions found by time with a
// btree, and the archive counting from the rollups (0074). Both applied by
// hand, bumped after; neither changes a shape the app reads.
// 80: a base station's connection over time (0080). 81: its channels, from the
// reception rollups (0081). 82: the findings' titles in ppm (0082). 83:
// transmitter signal (0083). 84: ALERT addresses set aside (0084). 85: each
// station as Station Health shows it, for the agent API (0085). All six
// applied together on 27 October 2026, bumped after. 86: each address's
// newest reading kept by a trigger (0086), applied by hand, bumped after. 87:
// readings in time order indexed, the roll-ups by range (0087), applied by
// db-migrate.yml on 28 October 2026, bumped after. 88: submission days found
// a probe a day for the archive (0088). 89: the hourly roll-ups and the station
// cards writing less (0089), applied by db-migrate.yml on 30 October 2026,
// bumped after. Neither changes a shape the app reads. 90: a station's logger
// and the photo reader's readings (0090), applied by db-migrate.yml on 30
// October 2026, bumped after. 91: a Field Camera photo the phone saved again
// refused (0091). 92: what each repeater is heard relaying and its turnaround
// (0092, relay_summary, read by the Repeaters tab), applied by db-migrate.yml
// on 30 October 2026, bumped after. 93: equipment suggestions approved in one
// go, and a sighting with less in it never a replacement (0093), applied by
// db-migrate.yml on 31 October 2026, bumped after. 94: health findings
// rewritten only when something is new, last_seen to within the hour (0094),
// applied by db-migrate.yml on 31 October 2026, bumped after. 95: teams and
// the tasks handed to them, whoami()'s tasks, hands_out, team_owner and teams
// (0095, tasks.js and admin-teams.js), applied by db-migrate.yml on 1 November
// 2026, bumped after. 96: one ALERT burst heard several ways is one reading —
// copies on an ALERT address within app_meta's alert_copy_window_s (8 s)
// counted on it (0096, #232), applied by db-migrate.yml on 1 November 2026,
// bumped after; no shape the app reads changes, and health-analysis.js counts
// the copies in dup_count and dup_paths. 97: an ALERT2 report the ELPRO gateway
// republished is one reading — 8,960 timer repeats removed and 2,146 copies
// counted on their first sighting, rollups rebuilt (0097), applied by
// db-migrate.yml on 2 November 2026, bumped after; no shape the app reads
// changes. 98: 0097 was wrong — the bench stations transmit on their own
// rhythm and their stamps do not move — so 6,439 ELPRO ALERT2 readings were put
// back with their 2,544 copies counted, 6 copy rows from retained hand-overs
// removed, the legacy reports two bridge restarts cut short restored, rollups
// rebuilt (0098), applied by db-migrate.yml on 3 November 2026, bumped after;
// no shape the app reads changes. 99: the Users table's "days in 30" counts
// days, not browsers (0099). 100: one person, one account — an account's
// second addresses, Same person… and where the emails go (0100), applied by
// db-migrate.yml on 3 November 2026, bumped after; whoami() and admin_users()
// gain addresses, and the app reads them only where they are there. 101: the
// Bureau's benchmarks (0101), applied by db-migrate.yml on 4 November 2026,
// bumped after; the station card and the Level Survey read station_benchmark,
// and a database without it answers none. 102: the same benchmarks in numbers
// for anybody (0102, station_benchmark_public), applied by db-migrate.yml on 4
// November 2026, bumped after; only the agent API reads it. 103: the field
// station receiver threshold to -110 dBm (0103). 104: Loudoun Br AL's second
// copy retired and a note on it and the Loudoun Bridge gauge (0104), applied
// by db-migrate.yml on 5 November 2026, bumped after; no shape the app reads
// changes. 105: Field Station 25W, a third radio system in slot 3 (0105),
// applied by db-migrate.yml on 6 November 2026, bumped after; no shape the app
// reads changes. 111: a base station's spectrum by the hour and its ingest
// (0111), applied by db-migrate.yml on 10 November 2026, bumped after; the
// Base Stations tab reads both, and a database without them says which file.
// 118: tags on tasks (0118), applied by db-migrate.yml on 12 November 2026,
// bumped after; tasks.js and admin-tags.js read them, and a database without
// them shows no tags. 120: the ALERT2 slot table on file (0120), applied by
// db-migrate.yml on 12 November 2026, bumped after; tdma-slots.js reads it, and
// a database without it says the slot table is not there yet. 121: one ALERT2
// address for several stations, told apart by sensor (0121), applied by
// db-migrate.yml on 12 November 2026, bumped after; no shape the app reads changes.
// 122: Mt Glorious Primary and Secondary to AL-P and AL-B (0122), the same day; data only.
// 123: what the base stations hear, for anybody (0123), applied by db-migrate.yml
// on 12 November 2026, bumped after; telemetry.js reads it, and a database
// without it says the Telemetry summary is not there yet and offers the demo.
// 126: a noisy ALERT2 concentrator's relays held back (0126), applied by
// db-migrate.yml on 27 November 2026, bumped after.
// 137: the workshop base station's plain name and rough pin (0137), and the council
// sensors' row stamp (0136), applied by db-migrate.yml on 30 December 2026, bumped
// after; data and a trigger, no shape the app reads.
// 138: seventeen unlisted pump and pit loggers, with the sensor types Pumped
// Volume and Unknown (0138), applied by db-migrate.yml on 1 January 2027, bumped
// after; data only, no shape the app reads.
const DB_SCHEMA_VERSION = 138;

// Host without the /rest/v1, for showing the operator where they are pointed.
//
// The project rather than whatever DB_URL currently holds: behind the proxy that
// is a path on this origin, and "reading /api/db/rest/v1…" answers a question
// nobody asked. Every sentence in the app that names this means the database.
function dbHostLabel() {
  try { return new URL(DB_ORIGIN).host; } catch (_) { return DB_ORIGIN; }
}

// …and which way it is being reached, appended to that label where it is not the
// obvious one. Worth a few words on screen because a failed read looks identical
// whether the project is asleep or this origin's Worker is the thing that is
// broken, and those have entirely different fixes.
function dbRouteLabel() {
  return dbProxyAvailable() ? ` (via ${location.host})` : '';
}

// Round-trip timing, for the Data source panel and the load path. Defined up
// here with the rest of the datastore's furniture rather than next to dbPing()
// nine thousand lines below, because init() runs autoLoad() while this file is
// still being evaluated — a `const` further down is in its temporal dead zone at
// that point, and the first load of the app would throw before drawing anything.
const _dbClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ── Station filter vocabulary ─────────────────────────────────────────────────
// The grouped filters on the Stations tab (role, sensor type, radio network,
// region…) are built from whatever the loaded stations.json actually contains.
// That database is only partly populated — at the time of writing 3086 of 3174
// stations carry no radio_network_ids and 2171 carry no catchment — so a group
// needs two reserved option values to stay honest about the gaps:
//
//   FILTER_NONE   the "not recorded yet" bucket. Every station whose field is
//                 empty lands here, and it is ticked like any other option, so
//                 the default (nothing ticked = no constraint) shows the whole
//                 network rather than only the fraction that has been mapped.
//   FILTER_EMPTY  the marker for "the operator un-ticked everything". An empty
//                 Set already means "no constraint", so a group that has been
//                 emptied by hand holds this instead — it matches no station,
//                 which is what un-ticking everything should do.
const FILTER_NONE  = '__none__';
const FILTER_EMPTY = '__empty__';
const FILTER_NONE_LABEL = 'Not recorded yet';

const RM_NET_DEFAULTS = {
  Visible: 1, 'Minimum fx': 151, 'Max Fx': 152,
  Refractivity: 301, Conductivity: 0.005, Permittivity: 15,
  Polarization: 1, Climate: 2, 'Stat. mode': 0,
  '%Time': 50, '%Location': 50, '%Situation': 70,
  Topology: 1, 'Max Rebro': 0, '%Urban or Tree': 0,
};

// Flood-Net's own model settings, beside Radio Mobile's. Every fade margin in
// the app — the link budget card, the fade-margin map, the profile's readout,
// the site finder and the Network Review tab — is priced on these, through
// pathPropOf() (path-profile.js), and the card's propagation settings can
// change any of them for a session.
//
//   model      'field' — Longley–Rice over the bare terrain, less a field
//              allowance calibrated against margins measured on site.
//              'cover' — the land cover stood on the profile and ITU-R P.2108
//              terminal clutter at each end: the physical model the app ran
//              until the calibration below, kept one click away.
//   ground     '30m' — the ~30 m terrain tiles; 'lidar' — Geoscience
//              Australia's 5 m LiDAR at the ends and the obstacles, spliced
//              in by pathGround (path-profile.js). The tiles are the default,
//              for the reason below.
//   allowance  dB the field model takes off the bare-terrain loss.
//   mastAgl    m, the least antenna height a repeater or base is modelled at.
//
// Where the numbers come from (the Network Review tab has the working, and
// re-runs it on demand). Every station whose path margin to base has been
// tested with an attenuator since 2010 — 681 of them the register can price —
// against its best modelled path. The land-cover model the app ran before came
// out tens of dB pessimistic and no better at ranking the paths after that
// bias was taken away. Longley–Rice over the bare terrain ranks them far
// better but reads high — the masts' own surroundings, feeders and
// connectors, receivers in a crowded site — so that is the allowance: 12.2 dB
// fitted over the 473 stations whose best path is 35 km or less (11.0–13.5 dB
// at 90 %), typical error ±8 dB. Longer paths are shown, not fitted: the
// network was built so each station works, a long link was given a better
// antenna or a taller mast than the register records, and the field reads the
// same 22–27 dB at every distance while the model falls away. Each test is
// read as the step it is — 3 dB on most attenuators, 1 dB where a reading is
// off that grid; ≥30 means "at least 30". One region fitted alone (the 54
// stations round Mt Stuart, which first set this) asked for 16 dB; hubs range
// a good deal either side, and the Network Review's history check names them.
//
// All of that was fitted at the −117 dBm receiver threshold the radio systems
// carried until 0103 took them to −110 (LB_DEFAULT_RX_DBM, link-budget.js).
// The tests measured the real margin whatever the model assumes, so at −110
// the field asks for about 7 dB less; 12 stays until the owner says to take the
// re-fit up (docs/network-review.md, "The receiver threshold").
//
// LiDAR is the setting, not the default, because held against the same tests
// it was no better: ground at 5 m is only as good as the antenna position laid
// on it, and finer ground also has Longley–Rice — a model built on coarse
// terrain profiles — read every bank beside a 4 m antenna as a horizon.
//
// mastAgl, the least antenna height a repeater or base is modelled at, was
// 10 m from the calibration until 5 November 2026: every station in the
// register is on the 4 m field station radio system, repeaters and bases
// included, and a 4 m whip on a hilltop sits in the terrain model's own summit
// pixels. The owner set it back to 4 m — the radio system's own height, about
// right for most sites — so it raises nothing on that system now, and is kept
// on the card as a what-if. The 12 dB allowance above was fitted at 10 m (and
// at −117 dBm); both changes ask for a smaller one (docs/network-review.md,
// "Repeater and base masts: 4 m"). The register is the fix for a real mast: a
// repeater whose radio system says higher keeps its own figure.
const FN_MODEL_DEFAULTS = { model: 'field', ground: '30m', allowance: 12, mastAgl: 4 };

// ── Diagnostics & error capture ─────────────────────────────────────────────────
// Registered as early as possible so a bug report can carry what actually went
// wrong (recent runtime errors), not just what the user managed to describe.
// MegaNet has no backend, so this is the only record of a failure that exists.

// App build, read from this script's own ?v= cache-buster in index.html so it
// always matches the deployed file without a second constant to keep in sync.
const APP_VERSION = (function () {
  try {
    const m = ((document.currentScript && document.currentScript.src) || '').match(/[?&]v=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : 'dev';
  } catch (_) { return 'dev'; }
})();

const GITHUB_REPO = 'cdomotor-g/MegaNet';   // owner/repo that bug reports open against

// Ring buffer of the most recent uncaught errors, capped so a long session
// can't grow it without bound.
const _errorLog = [];
const ERROR_LOG_MAX = 20;

function recordError(entry) {
  _errorLog.push({ at: new Date().toISOString(), ...entry });
  while (_errorLog.length > ERROR_LOG_MAX) _errorLog.shift();
}

function _errWhere(url, line, col) {
  const file = String(url || '').split('/').pop() || '';
  return file ? `${file}:${line}:${col}` : '';
}

function _errStack(stack, n) {
  return stack ? String(stack).split('\n').slice(0, n).map(l => l.trim()).join('\n') : '';
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', e => {
    recordError({
      kind:    'error',
      message: (e && e.message) || String((e && e.error) || 'unknown error'),
      where:   e && e.filename ? _errWhere(e.filename, e.lineno, e.colno) : '',
      stack:   _errStack(e && e.error && e.error.stack, 4),
    });
  });
  window.addEventListener('unhandledrejection', e => {
    const r = e && e.reason;
    recordError({
      kind:    'unhandledrejection',
      message: (r && r.message) ? r.message : String(r),
      where:   '',
      stack:   _errStack(r && r.stack, 4),
    });
  });
}

// ── Theme: the choice, and what it resolves to (#224) ──────────────────────────
// Four choices. 'system' follows the device's light or dark setting, and is
// what a device that has never chosen gets; 'light', 'dark' and 'sunlight' are
// fixed. Sunlight is the light theme with the contrast turned up, for a phone
// read in full sun — styles.css restates only what changes. The choice is kept
// under 'mn-theme', where the light/dark choice always was, so a choice made
// before there were four still stands. Here rather than beside toggleTheme()
// in app.js because `state` below is built from them, before app.js has loaded.
const THEME_CHOICES = ['system', 'light', 'dark', 'sunlight'];

function themeStored() {
  let v = null;
  try { v = localStorage.getItem('mn-theme'); } catch (_) {}
  return THEME_CHOICES.includes(v) ? v : 'system';
}

// ── Look: how the app is laid out around the tabs ────────────────────────────
// Calm (the default since October 2026) or one of the three drawn in pictures —
// Tiles, Instrument and Signs: the registry, the switch and the reasons are
// looks.js's. Classic, the way it looked before, was retired in November 2026
// and is archived (archive/classic/README.md); a stored or addressed 'classic'
// is handed Calm, as any unknown id is. The choice lives here,
// beside the theme's, for the theme's reason: `state` below is built from it,
// before looks.js has loaded, and so are the map defaults a look changes.
//
// The address can name one — `?look=signs` — which is a way to a look that
// needs no menu at all: a person who cannot find the switch can be sent a
// link. Read here as well as stored by Looks.start(), because a state built
// from the stored value alone would draw the first page in the old look and
// change under the reader.
const LOOK_CHOICES = ['calm', 'tiles', 'instrument', 'signs'];

// The side panel's rail, names or icons, as the address or this device asked
// for it — `?rail=names` or `?rail=icons`, which app.js stores and takes out of
// the address as Looks does `?look=` (dockNamesFromAddress) — else null, for
// state.dockNames to decide.
function dockNamesStored() {
  let v = null;
  try { v = new URLSearchParams(location.search).get('rail'); } catch (_) {}
  if (v === 'names' || v === 'icons') return v === 'names';
  try { v = localStorage.getItem('mn-dock-names'); } catch (_) {}
  return v === 'shown' ? true : v === 'hidden' ? false : null;
}

function lookStored() {
  let v = null;
  try { v = new URLSearchParams(location.search).get('look'); } catch (_) {}
  if (LOOK_CHOICES.includes(v)) return v;
  try { v = localStorage.getItem('mn-look'); } catch (_) {}
  return LOOK_CHOICES.includes(v) ? v : 'calm';
}

// Every look is drawn by CalmShell (calm-shell.js) — the groups
// down the side, the open group's tabs across the top, ⋯ in the banner and a
// phone's bar along its foot — and starts the Stations map quiet. The three
// in pictures are Calm with its line drawings swapped for pictograms
// (glyphs.js) and a stylesheet of their own, so a rule written for Calm's
// shell is written once, here, for all four.
function lookUsesCalmShell(look = state.look) { return LOOK_CHOICES.includes(look); }

// Tiles, Instrument and Signs: the looks that draw a tab, a group and a
// station's state as a pictogram (Glyphs), with 🏠 Home as their front page.
function lookHasSymbols(look = state.look) { return look === 'tiles' || look === 'instrument' || look === 'signs'; }

// The Stations map's context layers the Calm look starts without: each one
// still a tick away in 🗺️ Map display, and each still remembered once ticked
// — a stored 'on' or 'off' means what it always meant, in either look. Only a
// browser that has never said starts from the look's answer: every one of
// them off, so the map opens as the
// network on a plain ground — the pins and the radio paths between them. The
// three looks in pictures start from Calm's answer. A state key and the
// storage key its switch writes.
const CALM_MAP_OFF = [
  ['mapPinSls',   'mn-pin-sls',             'the forecast and information outlines'],
  ['mapRivers',   'mn-rivers',              'waterways'],
  ['mapWind',     'mn-wind',                'wind regions'],
  ['mapSurvey',   'mn-survey',              'survey marks'],
  ['mapRoads',    'mn-roads',               'road parcels'],
  ['mapLots',     'mn-property-boundaries', 'property boundaries'],
  ['mapArrows',   'mn-map-arrows',          'arrowheads on the links'],
  ['mapShowBackbone', 'mn-map-backbone',    'the backbone paths'],
];

// One of those switches: what it says if it has been set, else the look's.
function mapLayerStored(key) {
  let v = null;
  try { v = localStorage.getItem(key); } catch (_) {}
  return v == null ? false : v !== 'off';
}

// The digital twin's card at close zoom (map-twin.js): only once ticked.
const TWIN_OFFER_KEY = 'mn-map-twin-offer';
function twinOfferStored() {
  try { return localStorage.getItem(TWIN_OFFER_KEY) === 'on'; } catch (_) { return false; }
}

// Pins coloured by health (#218): what the switch says if it has been set,
// else on under 🎛️ Instrument, whose map is the network's state at a glance,
// and off under every other look, for the reasons given at mapHealth below.
function mapHealthStored() {
  let v = null;
  try { v = localStorage.getItem('mn-map-health'); } catch (_) {}
  return v == null ? lookStored() === 'instrument' : v === 'on';
}

// Where the Stations map was last looking, as noteStationsView() (app.js) kept
// it when the tab was left: { lat, lng, zoom }, or null. 🔭 Look Around's
// "From the map's centre" stands there from its own tab (station-ar.js),
// where the map itself has been taken down.
function storedMapView() {
  try {
    const v = JSON.parse(localStorage.getItem('mn-map-view') || 'null');
    return v && isFinite(v.lat) && isFinite(v.lng) ? { lat: +v.lat, lng: +v.lng, zoom: +v.zoom || 0 } : null;
  } catch (_) { return null; }
}

function themeResolve(choice) {
  if (choice !== 'system') return choice;
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
  catch (_) { return 'light'; }
}

// ── State ──────────────────────────────────────────────────────────────────────

const state = {
  data:       null,   // parsed stations.json
  // Byte sizes recorded at load/fetch time — see MemMeter. Free to keep:
  // JSON.stringify(x).length on the parsed object is not cheap at these
  // sizes, but the raw text is already in hand at the point each file lands,
  // so its length costs nothing extra.
  memBytes: {
    stationsJson: 0,
    files: {},   // 'acma-threats.json' etc. → text.length, set by acmaFetchJson
  },
  activeTab:  'stations',
  filters: {
    // The search box is a *stack* of entries, not one box. Each entry carries
    // its own text and its own set of fields to look in, so "these are station
    // numbers" and "these are ALERT addresses" can be two entries that cannot
    // contaminate one another. One entry with every field ticked is the default
    // and is exactly the single box this used to be. The shape, the field keys
    // and how two entries combine are documented over SEARCH_FIELDS in app.js;
    // newSearchRow() there builds this same object, and is what everything
    // except this initial value uses.
    searches:     [{ text: '', name: true, number: true, alert: true }],
    searchMode:   'any',   // 'any' | 'all' — how two or more entries combine
    // Grouped filters. An empty Set is the default and means "no constraint":
    // every station passes, including the ones whose field has never been
    // filled in. See FILTER_NONE / FILTER_EMPTY above.
    roles:        new Set(),
    sensors:      new Set(),
    networks:     new Set(),
    regions:      new Set(),
    catchments:   new Set(),
    sensorsAll:   false,   // sensor group: station must carry ALL ticked types, not any
    // Whose station it is (stationOwner, app.js): a party of its owner, or
    // FILTER_NONE for none on record. A grouped filter like the four above.
    owners:       new Set(),
    // Single-value filters. '' = any; FILTER_NONE = only stations missing the field.
    basin:        '',
    lga:          '',
    hasCoords:    '',      // '' | 'yes' | 'no'
    hasAlertId:   '',      // '' | 'yes' | 'no'
    enabledOnly:  false,
    // The Gauge block (MapSymbols.kind, map-symbols.js), the same answers the
    // pins are drawn from, so a filter can pick out exactly the triangles, the
    // grey pins or the forecast locations' solid outlines:
    //   measures  '' | 'river' (a water level — a triangle) | 'rain' (any
    //             rainfall) | 'rainOnly' (rainfall and no water level — a
    //             circle) | FILTER_NONE (neither recorded)
    //   readBy    '' | 'auto' (a radio) | 'manual' (a person) | FILTER_NONE
    //   slsRole   '' | 'forecast' | 'information' | 'either' | 'river_data'
    //             | 'listed' (in either SLS at all) | FILTER_NONE (in neither)
    measures:     '',
    readBy:       '',
    slsRole:      '',
    acma: {
      // Off by default for everybody, visitors included, and remembered once
      // somebody ticks it in Layers (toggleAcmaShow, app.js). Several hundred
      // squares over the network was a lot to meet on a first visit. The
      // ~1.4 MB core data is fetched only when the layer is on and the map
      // tab opens, never at page load.
      show:        (() => { try { return localStorage.getItem('mn-acma') === 'on'; }
                            catch (_) { return false; } })(),
      mechanisms:  new Set(['co_channel', 'adjacent', 'imd3', 'harmonic', 'cosite_desense']),
      minScore:    20,   // scores carry a ×0.7 unknown-LOS discount, so they cluster low
      losOnly:     false,
      activeOnly:  true,
      hideMeganet: false,
      radiusKm:    60,
      showBeams:   false,
      showLinks:   true,
    },
  },
  // Which filter groups are expanded, and the option lists (with per-option
  // station counts) built from the loaded file — rebuilt on load, not per render.
  filterOpen:     { sensors: false, networks: false, owners: false, regions: false, gauge: false,
                    area: false, data: false },
  filterOpts:     null,
  searchIdx:      null,    // flat name / number / address corpus, for pasted-list reporting
  repeaterIdx:    null,    // cached repeater-only subset, for pass-range matching
  stationsShowAll: false,  // operator opted past the station-table row cap
  selectedId:     null,
  map:            null,
  mapMarkers:     [],
  mapLines:       [],
  // Stations picked off the map (by shape or by modifier-click). A third thing
  // alongside `filters` and `selectedId`: see the Map selection section below.
  mapSelection:   new Set(),
  // The repeater a plain click last landed on, or null. While set, every
  // marker/link not on that repeater's own paths is dimmed — see
  // applyMapFocusStyles. A display overlay like mapSelection, not a filter.
  mapFocusRepeaterId: null,
  // Blast radius (#161): while true, the focused repeater's links draw red and
  // the stations it alone carries get a red dashed ring — see map-blast.js.
  // A mode on the focus, so clearing the focus clears it too.
  mapBlast: false,
  mapShowLinks:   true,
  // Backbone paths: black lines between repeater pairs within mapMaxLinkKm
  // whose pass-range windows share an ALERT address, and between a repeater and
  // a base station within that same distance. Session-only like the rest of the
  // map display block — see map-backbone.js.
  // Remembered since the Calm look started without them (CALM_MAP_OFF): a
  // switch a look leaves off has to stay on once somebody turns it back on.
  mapShowBackbone: mapLayerStored('mn-map-backbone'),
  mapHideOthers:  false,   // filter box: highlight matches (default) vs hide the rest
  mapKillSpaghetti: true,  // drop pass-range links longer than mapMaxLinkKm
  // km. 120 until #164, then 70, and 100 since — by request each time, and the
  // figures behind the two moves are worth keeping together because they are
  // the same measurement read twice.
  //
  // At 120 km the map draws 1,938 of 3,141 pass-range paths and matches 183
  // backbone pairs; at 70 km, 1,537 and 96; at 100 km, 1,809 and 148. 120 was
  // the *ceiling* — about as far as a VHF hop plausibly reaches — and a map
  // that opens at its ceiling opens as spaghetti, which is what took it to 70.
  // 70 turned out to be the other end of that argument: it is inside the real
  // network, and a hop an operator knows exists and cannot see is a worse
  // failure than a busy map, because one of them looks like missing data.
  // 100 km draws the network that is actually there and still leaves 1,332
  // paths culled. Nothing is lost either way — the slider runs to
  // MAX_LINK_KM_CAP, and Limit link/path length off draws every path however
  // long.
  mapMaxLinkKm:   100,
  // Pass-range and backbone lines: 0.1–1.0, applied over their casing. 0.25
  // since 2026-10-23, by request (it was 0.8, session-only): at full strength
  // the links bury the pins they are meant to explain. Remembered once
  // somebody moves the slider, so an operator who wants them stronger keeps it.
  mapLinkOpacity: Math.max(0.1, Math.min(1,
                    Number(localStorage.getItem('mn-map-link-opacity')) || 0.25)),
  mapLabelMode:   'auto',  // station name labels: 'auto' (fit the viewport) | 'on' | 'off'
  // Presenting (#279): a screen shared on a call, where everything that moves
  // costs the call — Flow's dashes held still, the 3-D water still and the 3-D
  // view drawn at one pixel per screen pixel. A switch pressed by hand (the
  // owner's choice: a page cannot see that it is being shared), remembered on
  // the device; MapViews.setPresenting() sets it.
  presenting: (() => { try { return localStorage.getItem('mn-presenting') === 'on'; } catch (_) { return false; } })(),
  mapRelated:     true,    // pull pass-range-related repeaters in with the matches
  // Light up watercourses whose name matches the filter box (see MapRivers).
  // The one map display switch that is remembered between visits: it is the only
  // one that costs a network request, so an operator who turns it off means it.
  mapRivers:      mapLayerStored('mn-rivers'),
  // The rivers themselves (see MapRiverLines). On by default in every look —
  // the one context layer the Calm look does not start without, because the
  // rivers are what this network is about — and remembered once somebody
  // turns it off. Its 1.5 MB is read when the map first opens, not at load.
  mapRiverLines:  (() => { try { return localStorage.getItem('mn-river-lines') !== 'off'; }
                           catch (_) { return true; } })(),
  // …and a selected river's catchment drawn with it, shaded by its own ground
  // (see RiverCatchments). On, and remembered once turned off, on the same
  // terms: it is read only when a river is selected.
  mapRiverCatchment: (() => { try { return localStorage.getItem('mn-river-catchment') !== 'off'; }
                              catch (_) { return true; } })(),
  // Survey marks & CORS sites (see MapSurvey, #120). On by default now, and
  // remembered like mapRivers: a crew standing at a site wants the benchmarks
  // beside the station without going looking for a checkbox first, and an
  // operator who turns them off means it.
  //
  // Default-on costs nothing at page load, which is what kept it off before.
  // MapSurvey has a MIN_ZOOM of 12 and the Stations map opens fitted to every
  // station in the network — an extent far wider than that — so the layer's
  // opening state is "zoom in to look them up" and no request is made until
  // somebody actually zooms to a site.
  mapSurvey:      mapLayerStored('mn-survey'),
  // Ground height as colour, over whichever base map is picked (see
  // MapElevation, #186). It was a base map until then and is an overlay now,
  // because the ground and the place names are not alternatives — the opacity
  // below is what makes them one picture. Off by default and remembered, on
  // MapContours' terms: it fetches a terrain tile per screenful the moment it
  // is on, so a cold page load has to cost nothing.
  mapElev:            localStorage.getItem('mn-map-elev') === 'on',
  // How much of the ground against how much of the map under it. 0.65 rather
  // than 1: the reason it stopped being a base map is that a full-strength
  // ramp takes the localities and the roads with it, so the figure it opens at
  // has to be one you can still read a name through.
  mapElevOpacity:     Math.max(0.1, Math.min(1,
                        Number(localStorage.getItem('mn-map-elev-opacity')) || 0.65)),
  // LiDAR contour lines (see MapContours, #121). Off by default and not
  // persisted, for MapSurvey's reasons; the interval is the 5 m default
  // SoRT's experience picked as the sane fast one.
  mapContours:        false,
  mapContourInterval: '5',
  // Which DEM the nation holds under a place (see ElvisCoverage). Off by
  // default and not persisted, on MapContours' own terms: it costs tile
  // requests for a view nobody asked a question about, so "no extra requests
  // fire with the layer off" has to stay true of a cold page load. The
  // opacity is a preference rather than a cost, so that one is remembered.
  // The Digital Twin's card at close zoom (map-twin.js). Off for everybody,
  // in every look, until they tick it in Layers, and remembered once they do.
  // It has its own key, not the 'mn-map-twin' it once shared with the Calm
  // look's quiet layers: an 'on' stored there may be Turn them all on's rather
  // than a choice to have this card, so everybody starts again from off.
  mapTwinAuto:        twinOfferStored(),
  mapElvisCov:        false,
  mapElvisCovOpacity: Math.max(0.1, Math.min(1,
                        Number(localStorage.getItem('mn-elvis-cov-op')) || 0.6)),
  // The carriers' own 4G coverage maps (see MapMobileCoverage), on the same
  // terms: off by default and not persisted, since it costs tile requests;
  // which carrier and how strongly it is painted are preferences, remembered.
  mapMobileCov:        false,
  mapMobileCovCarrier: localStorage.getItem('mn-mobile-cov-carrier') || 'telstra',
  mapMobileCovOpacity: Math.max(0.1, Math.min(1,
                         Number(localStorage.getItem('mn-mobile-cov-op')) || 0.5)),
  // The highest ground in view (see MapPeaks). Off by default and not
  // persisted, on MapContours' terms rather than MapSurvey's: a pass costs up
  // to a hundred terrain tiles for a view nobody asked a question about, so
  // "no extra requests fire with the layer off" has to stay true of a cold
  // page load. How many peaks is a preference rather than a cost, so that one
  // is remembered.
  mapPeaks:       false,
  mapPeakCount:   Math.max(3, Math.min(5, +localStorage.getItem('mn-peak-count') || 5)),
  // AS/NZS 1170.2 wind loading regions (see MapWind). On by default and
  // remembered since #176, on MapSurvey's terms rather than MapContours'.
  // "A layer that costs a request stays off until asked for" was the rule that
  // kept it off, and it does not hold here: the station card asks the same
  // file for its Wind region line the moment anybody opens a station, so
  // having the layer off never avoided the 650 KB fetch — it only meant the
  // map stayed silent about which regions the network crosses until somebody
  // went looking for a checkbox. An operator who turns it off means it.
  mapWind:        mapLayerStored('mn-wind'),
  // Lightning strikes (see MapLightning): off until ticked, and remembered.
  mapLightning:   mapLayerStored('mn-lightning'),
  // Road parcels from the Queensland cadastre (see MapRoads, #176). On by
  // default and remembered, on MapSurvey's terms — and for MapSurvey's exact
  // reason, which is that MIN_ZOOM does the work the default-off was doing.
  // The layer only draws from about zoom 13, the Stations map opens fitted to
  // the whole network, and no request is made until somebody zooms to a site —
  // which is the moment "whose road reserve is this?" is worth answering, and
  // the moment a checkbox stands between the operator and the answer.
  mapRoads:       mapLayerStored('mn-roads'),
  // Property / lot boundaries from the same Queensland cadastre (see MapLots).
  // On by default and remembered, on MapRoads' terms and for MapRoads' reason:
  // the scale gate does the work the default-off was doing. The lines draw
  // below about 1:40,000 and the Stations map opens fitted to the whole
  // network, so a cold load still makes no request — the first goes out when
  // somebody zooms to a site, which is when "whose land is this mast on?" gets
  // asked. An operator who switches them off means it.
  //
  // Its own key rather than the 'mn-lots' the layer shipped with. That one was
  // written while the layer was off by default, when unticking it only meant
  // "back to the default"; read under this default, it would keep the lines
  // hidden from exactly the people who had tried them once.
  mapLots:        mapLayerStored('mn-property-boundaries'),
  // Easements as a dashed line, and land tenure as a tint, on the same
  // cadastre export (see MapLots). Off by default and remembered, on the road
  // owners' terms: each is a way of reading the lots somebody chooses — the
  // Property services views turn them on — not one every session opens in.
  mapEasements:   localStorage.getItem('mn-easements') === 'on',
  mapTenure:      localStorage.getItem('mn-land-tenure') === 'on',
  // Who manages each road and bridge (see MapRoadOwners). Off by default and
  // remembered, on the catchments' terms rather than the road parcels': it
  // recolours every road on the map, which is a way of reading the map
  // somebody chooses rather than one every session should open in, and at a
  // regional scale it draws — the State-controlled network from about 1:3M —
  // so its scale gate does not keep a cold load free the way MapRoads' does.
  mapRoadOwners:  localStorage.getItem('mn-road-owners') === 'on',
  // The 77 Queensland drainage basins (see MapCatchments). Off by default and
  // remembered, on MapContours' terms rather than MapWind's: nothing else in
  // the app asks data/qld-basins.geojson for anything, so unlike the wind
  // regions the 760 KB really is avoided by leaving the layer off, and a
  // basin outline is context somebody goes looking for rather than context
  // every session wants.
  mapCatchments:  localStorage.getItem('mn-catchments') === 'on',
  // The Bureau's eight maintenance hub boundaries (see MapHubs). Off by
  // default and remembered, for the same reasons.
  mapHubs:        localStorage.getItem('mn-hubs') === 'on',
  // Council areas — local government areas, the ABS's set (see MapCouncils).
  // Off by default and remembered, for the same reasons; shading (each council
  // its own tint) is off until asked for, and its strength remembered with it.
  mapCouncils:       localStorage.getItem('mn-councils') === 'on',
  mapCouncilShade:   localStorage.getItem('mn-council-shade') === 'on',
  mapCouncilOpacity: (() => {
    const v = Number(localStorage.getItem('mn-council-opacity'));
    return Number.isFinite(v) && v >= 0.05 && v <= 0.8 ? v : 0.22;
  })(),
  // Line-of-sight check on drawn links (see MapLos). Off by default and not
  // persisted, for MapSurvey's reasons — it fetches terrain tiles on enable.
  mapLos:         false,
  // The Stations map in three dimensions (see Map3D, map-3d.js). Session-only
  // for mapFullscreen's reason: it is a mode an operator is in right now, not a
  // standing preference — and a tab that *opens* by fetching a megabyte of
  // WebGL renderer and a screenful of terrain has decided something on their
  // behalf that costs real bandwidth.
  map3d:          false,
  // The line-of-sight sheets in that view: a surface between each hop's ray and
  // the ground under it. Off by default and not persisted, for MapLos' reason
  // and the same cost — one terrain profile per hop on enable.
  map3dSheets:    false,
  // Vertical exaggeration of the relief, 1–3×. Remembered, unlike the two
  // above, because it is not something an operator is doing right now, it is
  // how they read a landscape. 1× is the default because it is
  // the truthful one — the slider says what it is doing, and anything above 1
  // is a taller picture of the same ground, not more of it.
  map3dExag:      Math.max(1, Math.min(3,
                    Number(localStorage.getItem('mn-3d-exag')) || 1)),
  // The rising water in that view (Map3D, "the rising water"): an animation
  // of the ground's heights, not flood modelling. On unless it has been turned
  // off, and remembered when it is, for the exaggeration's reason — whether
  // somebody wants it is how they like to read the map, not a thing of now.
  map3dWater:     localStorage.getItem('mn-3d-water') !== 'off',
  // Trees and buildings in the 3-D view (#278): on until turned off, and
  // remembered off — drawn only when zoomed in close, so a wide view costs
  // nothing.
  map3dGround:    localStorage.getItem('mn-3d-ground') !== 'off',
  // What the link colours mean (#186): 'freq' — the channel the hop runs on
  // (MapFreq, and the default); 'fade' — the fade margin in three bands
  // (MapFade); 'plain' — the one link colour the map drew for its whole life
  // before either existed. One radio group rather than two checkboxes, because
  // both want the same channel: the colour of the core line.
  //
  // Remembered, and the default is the frequency for the reason map-freq.js
  // gives at length — it is recorded rather than computed, so it is complete
  // and free the moment the file loads, which is what a default has to be.
  mapLinkColour:  mapLinkColourFromStorage(),
  // Fade-margin colouring on drawn links (see MapFade). Derived from the radio
  // group above so the two can never disagree, and kept as its own flag because
  // MapFade, MapLos, the legend and the map-display block have all asked
  // `state.mapFade` since long before there was a third option.
  mapFade:        mapLinkColourFromStorage() === 'fade',
  // Direction arrowheads along every drawn link (see MapArrows). On by default
  // and remembered: it costs nothing — no request, no computation, one canvas
  // painted off lines that are on the map already — so the rule that keeps
  // MapContours and MapPeaks off until asked for does not apply. An operator
  // who turns them off means it.
  mapArrows:      mapLayerStored('mn-map-arrows'),
  // Colour pins by health (#218, health-glance.js): every station pin OK,
  // watch, fault or no data in place of its role's colour. Off by default,
  // because the role colours are how the map has always been read and the
  // switch costs a request — one, for the whole network, per load — and
  // remembered, on MapCatchments' terms: an operator who turns it on wants
  // the map that way next time. On by default under the Instrument look
  // (mapHealthStored, above), which was drawn round it.
  mapHealth:      mapHealthStored(),
  // What a pin's shape, fill and outline say about the station (map-symbols.js):
  // a triangle for a river height (water level) gauge, grey for a gauge read
  // by hand, black for a TM station, the Bureau's solid and dashed pink outlines for
  // its forecast and information locations. On by default and remembered, on mapArrows' terms —
  // they were asked for, their one cost is the SLS file the station card reads
  // (fetched once, after the pins are drawn), and an operator who turns one
  // off means it.
  //
  // Except the outlines under the Calm look, which start off there with the
  // rest of CALM_MAP_OFF (above): a pink ring on a third of the
  // south-east's pins is most of what made the map read as busy, and it
  // answers a question — which of these does the Bureau forecast? — that most
  // visits to the map are not asking.
  mapPinShapes:   (localStorage.getItem('mn-pin-shapes') || 'on') === 'on',
  mapPinManual:   (localStorage.getItem('mn-pin-manual') || 'on') === 'on',
  mapPinTm:       (localStorage.getItem('mn-pin-tm') || 'on') === 'on',
  mapPinSls:      mapLayerStored('mn-pin-sls'),
  // Whose stations the map draws (map-symbols.js): '' for everyone's, else one
  // owner party (or FILTER_NONE, none on record), drawn alone ('only') or left
  // off ('except'). Session-only, for mapHideOthers' reason: it takes stations
  // off the map, and a map that opens next week missing most of the network
  // over a choice made today reads as data that has gone.
  mapOwner:       '',
  mapOwnerMode:   'only',
  // Which kinds of station the map draws (map-symbols.js): the roles —
  // 'field', 'repeater', 'base' — whose box is unticked. Empty draws every
  // pin. Session-only, for mapOwner's reason.
  mapRolesOff:    new Set(),
  // Where green stops being green and yellow stops being yellow, in dB of fade
  // margin. Higher than the link budget card's own bands (10 / 3) on purpose:
  // the card asks "would this link work", the map asks "which of these would I
  // rebuild first", and the second question wants more headroom before it says
  // green. Saved with every row, so a figure read back later carries the rule
  // it was judged under — and adopted *from* the rows when this browser has no
  // opinion of its own, which is what mapFadeBandsSet records.
  mapFadeGoodDb:  Number(localStorage.getItem('mn-map-fade-good') || 15),
  mapFadeOkDb:    Number(localStorage.getItem('mn-map-fade-ok') || 6),
  mapFadeBandsSet: localStorage.getItem('mn-map-fade-good') != null,
  // The map fills the viewport (see toggleMapFullscreen, app.js). Session-only
  // for mapSurvey's reasons: full screen is something an operator is doing
  // right now, not a standing preference — and a page that *opens* with a
  // full-screen map has hidden its own navigation.
  mapFullscreen:  false,
  // Which on-map control panels (see MapChrome, map-controls.js) the operator
  // has pinned open. Persisted, and the one thing about those panels that is:
  // a pin is a standing preference about how this operator reads a map, not
  // something they are doing right now. Everything else about a panel — which
  // one is hovered, which one was clicked open — dies with the map it was on.
  // It means something only where a panel is in a map's corner: the six maps
  // that have no side panel beside them. The Stations map's panels are panes
  // of the side panel at every width — drawers from its rail on a phone — and
  // a pane has no pin.
  mapPanelsPinned: new Set((localStorage.getItem('mn-map-panels') || '')
                             .split(',').map(s => s.trim()).filter(Boolean)),
  mapMatchLabels: new Set(),  // ids the current filter earned a label (see mapLabelIds)
  // Last refresh, for the map-display note: drawn, culled by the distance
  // slider, hidden with the stations they run to (#176), left out by Views'
  // Which paths (thinned, map-paths.js), and the backbone pair counts beside them.
  mapLinkCount:   { drawn: 0, culled: 0, hidden: 0, thinned: 0, backbone: 0, backboneHidden: 0 },
  // While a view is applied (map-views.js) the map's rebuild, the Layers panel
  // and the legend wait, and the rebuild one of its switches asked for is
  // owed: made once at the end rather than once a switch.
  mapRefreshHold: false,
  mapRefreshOwed: false,
  mapFitKey:      null,    // extent the map was last auto-fitted to (re-fit only on change)
  mapSearchTimer: null,    // debounce for the search box → marker rebuild
  passRelIdx:     null,    // both directions of the pass-range relation, per loaded file
  backboneIdx:    null,    // repeater backbone pairs + suggested delays, per loaded file
  delayPlans:     null,    // Repeater Delays' plans, per loaded file and settings (repeater-delays.js)
  // The Stations tab's filters, open or shut (#165) — in the Stations card
  // since the filters and the list became one card. Remembered, and it is
  // the one collapsible on that tab that is: Path profile and Link budget are
  // opened to answer a question and closed again, while the filters are how the
  // tab is operated — so an operator who shuts them to give the map the screen
  // means it.
  //
  // Shut on a first visit since #181. It used to open, and the reason given was
  // that "the search box is the most-used control on the page and a tab that
  // opens hiding it reads as broken" — which was true of a card whose head row
  // held a heading and a note. That head row now carries the search box and
  // both clear buttons, so the most-used control is on the screen either way,
  // and what the default decides is only whether the eight blocks of grouped
  // filters underneath it are, which on arrival they need not be.
  //
  // **Beside the map it lands shut, whatever was stored (#191).** Above `lg`
  // the cards are in the side panel beside the map (stationsSplitActive,
  // app.js), and the filters are the first thing in that pane — so a stored
  // "open" would land on a pane whose whole height is eight blocks of tick
  // boxes, with the list they filter below the fold. That is not what the pane
  // is for. So the landing state there is shut; pressing Filters still opens
  // it, and still writes the preference, which is honoured on every visit
  // between `xs` and `lg`, where the cards are under the map in one long page.
  // A phone lands shut for the same reason as a wide screen: its cards are a
  // pane of the side panel too, a drawer over the map, and eight blocks of
  // tick boxes are the whole of a drawer's height there.
  // Deliberately not a write: this reads the stored value and overrides it for
  // one page load, so nobody's setting is destroyed by having opened the tab
  // on a wide screen once. The media queries are stationsSplitActive()'s,
  // written out here because app.js has not loaded yet.
  filtersOpen:    (localStorage.getItem('mn-filters') || 'closed') === 'open'
                  && !(typeof window !== 'undefined' && window.matchMedia
                       && (!window.matchMedia(`(max-width: ${BREAKPOINTS.lg}px)`).matches
                           || window.matchMedia(`(max-width: ${BREAKPOINTS.xs}px)`).matches)),
  // The station list on the same tab — the scroller in the Stations card,
  // under its filters — and remembered for the same reason.
  // It is the tallest card on the page — a scroller capped at most of the
  // viewport — so shutting it is how the map, the path tools and the editor
  // card get onto one screen together. Open on a first visit: the list is half
  // of what this tab is, and a tab that opens showing an empty box where 3,174
  // stations should be reads as a file that failed to load.
  stationsListOpen: (localStorage.getItem('mn-stations-list') || 'open') === 'open',
  // The station the on-map card (bottom-left of the Stations map) is showing
  // (#175). Session-only, and deliberately NOT selectedId — a fourth thing
  // alongside the filters, selectedId and the map selection (see the
  // map-selection note in app.js): a plain pin click paints this without
  // selecting, so glancing at stations doesn't drag the editor and the table
  // along. `opener` follows state.acma.cardOpener's pattern (showAcmaCard).
  stnCard: { id: null, opener: null },
  // Left nav: an icon rail, or icons plus labels. Kept under 'mn-nav' the same
  // way the theme and the filter card are. With nothing stored the window's
  // width decides, so a first visit on a laptop isn't handed two sidebars.
  // The Instrument look's bar is a rail of pictures unless asked otherwise.
  navCollapsed:   (localStorage.getItem('mn-nav')
                   || (window.innerWidth < NAV_AUTO_COLLAPSE_PX || lookStored() === 'instrument'
                       ? 'collapsed' : 'expanded')) === 'collapsed',
  // What is typed in the nav's "find a tab" box (#108). Deliberately *not*
  // persisted: a filter is a thing you are doing now, and a nav that opens
  // already showing four of its twenty tabs — with no memory of why — reads as
  // broken rather than as remembered. It is cleared by Escape, by picking a tab,
  // and by every reload.
  navQuery:       '',
  // The side panel (#help-panel, the "dock"): a strip of tab buttons on the
  // right-hand edge, and — while it is open — one pane beside it, which is the
  // help for this tab, the Stations cards, or one of the Stations map's panels
  // (on a phone, beside the Stations tab's rail or the help's edge tab, as a
  // drawer over the page). Two
  // questions kept apart on purpose, because they are answered at different
  // times: *whether* it is open, and *which* pane it would like to show.
  //
  // Open or shut is kept under 'mn-help', the key the help rail it grew out of
  // used, and with the same two words in it. What changed is the default: open.
  // It used to start shut at every width, because a reference surface that
  // opens itself on every load is one people learn to close rather than read.
  // That argument is about help, and the pane this opens on by default is not
  // help — it is the Stations cards, which are half of what that tab is.
  //
  // A browser that has a 'mn-help' but no 'mn-dock-tab' is one whose answer was
  // given about the help rail, before there was a side panel to give it about:
  // "collapsed" there meant "I have read the help", not "hide the Stations cards
  // from me". So until the side panel has been used once — every change to it
  // writes both keys (dockPersist, app.js) — the first visit is treated as a
  // fresh one, and the Stations tab opens with its cards beside the map.
  dockOpen:       localStorage.getItem('mn-dock-tab') == null
                  || (localStorage.getItem('mn-help') || 'expanded') === 'expanded',
  // Which pane, remembered: 'help', 'stations', or 'map-<panel id>' for one of
  // the Stations map's panels. A pane that does not exist where you are — the
  // Stations cards on any other tab or between `xs` and `lg`, where they are
  // under the map, a map panel on a tab with no Stations map — leaves the side
  // panel shut *there* without this being touched, so
  // coming back to the tab that has it opens it again. That is also what keeps
  // help from opening itself: on a fresh visit this says 'stations', and only
  // one tab has those.
  dockTab:        localStorage.getItem('mn-dock-tab') || 'stations',
  // How wide the open pane is, in px, not counting the strip. Stored as the
  // operator left it and clamped at the moment of use (dockWidthRange, app.js)
  // — never clamped in storage, so a window that was narrow for a while gives
  // the wider figure back when it is wide again.
  dockW:          Number(localStorage.getItem('mn-dock-w')) || DOCK_DEFAULT_W,
  // Two more things about the side panel, both a phone's alone (below `xs`),
  // and both there because the Stations map is the whole of a phone's screen:
  //
  //   dockRail    whether the rail of the side panel's buttons stands down the
  //               right-hand edge of the Stations map, taking its width, or is
  //               put away behind ⋮ at the right-hand end of the banner
  //               (toggleDockRail, app.js). The operator's, under
  //               'mn-dock-rail'; put away on a first visit, because the map is
  //               what a phone was opened to look at.
  //   dockDrawer  whether one of its panes is open over the page as a drawer.
  //               Never restored. dockOpen above is the side panel being open
  //               on a pane, written at every width and read at every width,
  //               and read on a phone it laid the Stations cards over the map
  //               on arrival — and again on every turn of a phone from
  //               landscape, where the cards are under the map, to portrait,
  //               where they are one of the side panel's panes. So a drawer is
  //               only ever one somebody opened on this screen (setDockTab),
  //               or one they were working in as the window narrowed to a
  //               phone's (dockPhoneCheck).
  dockRail:       localStorage.getItem('mn-dock-rail') === 'shown',
  dockDrawer:     false,
  // The side panel's rail on the Stations tab, the way the left bar is: its
  // buttons with their names beside them, or icons alone (toggleDockNames,
  // app.js). Kept under 'mn-dock-names' (or named by the address, `?rail=`:
  // dockNamesStored) and decided, with neither, by the same rule as the
  // bar's — a narrow window and the Instrument look start with icons — so the
  // two edges of the page start alike. A desktop's alone:
  // a phone's rail is always icons, a finger's width beside its map.
  dockNames:      dockNamesStored() ?? !(window.innerWidth < NAV_AUTO_COLLAPSE_PX || lookStored() === 'instrument'),
  // …and which of 🗺️ Map look's panes it opens on, the one it showed last
  // (app.js, openMapLook). This visit's only: Layers on the next.
  dockLook:       null,
  // Draw & measure overlay (Stations map). Plain geometry only — the Leaflet
  // layers are rebuilt from it whenever the map is, so a tab switch doesn't
  // throw the sketch away. Deliberately not persisted: see MapDraw.
  draw: {
    tool:       '',        // '' | 'pin' | 'line' | 'circle' | 'rect' | 'text'
    shapes:     [],
    seq:        0,
    selectedId: null,
    showLabels: true,
    snap:       true,      // land clicks on the station pin under the cursor
    // The picked colour for new shapes. Empty means "whatever the theme's
    // --draw is". The choice is worth keeping across a reload even though the
    // shapes themselves deliberately are not.
    colour:     localStorage.getItem('mn-draw-colour') || '',
    // Line cards on the map shrunk to a dot (MapDraw.shrinkAll), kept like the colour.
    smallAll:   localStorage.getItem('mn-draw-small') === '1',
    // The selected stations' card under the panel (MapDraw.selectionHtml):
    // the shape they were last picked with — what "from the centre" is
    // measured from — how its list is sorted, which role it is narrowed to,
    // and whether it shows every row past the first SEL_ROWS.
    pickedWith: null,
    selSort:    'near',    // 'near' | 'name' | 'high'
    selRole:    '',        // '' | a role | 'proposed'
    selAll:     false,
  },
  // The radio at each end of a path, one set for every card that prices one —
  // the link budget, the elevation profile and the radio-path card — so a TX
  // power typed into any of them is the figure every fade margin on the page
  // is taken from (path-profile.js, "The radio at each end"). Only what has
  // been typed over a site's own figures lives here, and only for the session,
  // like the rest of the what-ifs.
  radio: {
    freqMhz: null,   // null = the repeater on either end, else PATH_DEFAULT_MHZ
    ends:    {},     // radioKey → { tx_w, gain_dbi, loss_db, agl_m, rx_dbm }, overrides only
    // A point on the ground a finder proposed a mast at, and the radio it
    // priced it with (radioPlace, path-profile.js): radioKey → { name, by,
    // sysId, sysName, tx_w, gain_dbi, loss_db, agl_m, rx_dbm, f }. The point's
    // own figures from then on — what anybody types still goes in `ends`.
    placed:  {},
  },
  // Elevation profile under the map. The terrain itself is cached in Terrain,
  // the radio at each end is state.radio's, and the profile is recomputed from
  // whichever line is current rather than stored.
  path: {
    // Open: the radio link is the top of the path tools, and what they are
    // opened for.
    open:    true,
    // Ground cover on the profile (see LandCover): trees, buildings and crops
    // sampled along the path and stood on the terrain, in the Fresnel check and
    // in the propagation model both. On by default — it is one request per
    // profile, and a profile without it is the one that reads clear through a
    // forest. Remembered, because turning it off is a standing choice.
    cover:   (localStorage.getItem('mn-path-cover') || 'on') === 'on',
    // The signal run along the profile's line (PathProfile, "the signal"):
    // 'play', 'still', or '' for not chosen — plays unless the system asks for
    // reduced motion. Remembered, like the cover switch.
    signal:  localStorage.getItem('mn-path-signal') || '',
  },
  // Link budget card. The endpoints have to outlive a tab switch — half an hour
  // of what-ifs should not be thrown away by looking at the Pass Ranges tab.
  link: {
    // Open, like the radio link over it — and not picking: a card that is
    // open by default must not quietly take the map's clicks. Opening it by
    // hand arms the pick, as it always has (LinkBudget.setOpen).
    open:    true,
    picking: false,  // map clicks are setting endpoints
    // { kind:'station'|'point', key, …, def:{}, over:{} } — see LinkBudget. An
    // end's `over` is its site's object in state.radio, not a copy of it.
    a:       null,
    b:       null,
    // The propagation model's own inputs — Radio Mobile's network properties,
    // one for one, and starting from the same figures the Radio Mobile export
    // writes (RM_NET_DEFAULTS) so the two tools argue from the same premises.
    // Session-only, like the antenna overrides: a what-if, not a setting.
    prop: {
      climate:    RM_NET_DEFAULTS.Climate,        // 1..7, ITM's radio climates
      N0:         RM_NET_DEFAULTS.Refractivity,   // surface refractivity, N-units
      epsilon:    RM_NET_DEFAULTS.Permittivity,   // ground relative permittivity
      sigma:      RM_NET_DEFAULTS.Conductivity,   // ground conductivity, S/m
      pol:        RM_NET_DEFAULTS.Polarization,   // 0 horizontal, 1 vertical
      mdvar:      RM_NET_DEFAULTS['Stat. mode'],  // 0 spot, 1 accidental, 2 mobile, 3 broadcast
      time:       RM_NET_DEFAULTS['%Time'],
      location:   RM_NET_DEFAULTS['%Location'],
      situation:  RM_NET_DEFAULTS['%Situation'],
      // Flood-Net's own (FN_MODEL_DEFAULTS): which model prices the path,
      // the ground it prices it over, the field model's allowance, and the
      // least mast at a repeater.
      model:      FN_MODEL_DEFAULTS.model,        // 'field' | 'cover'
      ground:     FN_MODEL_DEFAULTS.ground,       // '30m' | 'lidar' — pathGround, path-profile.js
      allowance:  FN_MODEL_DEFAULTS.allowance,    // dB, the field model only
      mastAgl:    FN_MODEL_DEFAULTS.mastAgl,      // m, repeaters and bases
    },
    // Which of the card's disclosures are open: the propagation settings, the
    // cover-height table, why the Fresnel zone is an ellipse and what this
    // models next to Radio Mobile. Open by default (the owner's call, November
    // 2026): with the radio link at the top saying the answer, the working
    // under it is there to be read, not hunted for.
    propOpen:    true,
    coverOpen:   true,
    zoneOpen:    true,
    compareOpen: true,
    // …and every other "more" disclosure on the path tools (pathMoreHtml,
    // path-profile.js), by id: the explanations, sources and working behind
    // the figures — open until somebody shuts one (false here), and kept
    // shut across the repaints every change makes until they open it again.
    more:      {},
    // The line the budget last took its two ends from, or drew (LinkBudget's
    // adoptProfile) — so the radio link's boxes take a new line's ends once.
    lineSig:   '',
    // Which end the next station pick fills: a click on the map, or a row in
    // the Stations list under it. null is the original behaviour — A, then B,
    // then A again. Putting the caret in an end's search box arms that end,
    // which is what lets "this end, from over there" be said at all.
    target:  null,   // null | 'a' | 'b'
    // What is typed in each end's search box. One string per end, because the
    // two ends are two questions and answering one must not disturb the other.
    q:       { a: '', b: '' },
  },
  exportNets:     null,
  // Last datastore round trip, as returned by dbPing(): null before the first
  // one, { checking:true } while one is in flight. Kept here rather than in the
  // panel so that re-rendering the Radio Mobile Files tab — which every checkbox on it does
  // — redraws the last result instead of firing another request.
  dbStatus:       null,
  // Where the station list on screen actually came from — see loadJson(). Null
  // until something loads. The one failure this exists to prevent is the quiet
  // one: a fallback to yesterday's committed file, looking exactly like the
  // database, with nobody told.
  dataSource:     null,
  // Why the datastore was not used, when it was not. Kept after a fallback so
  // the Radio Mobile Files tab can say what went wrong rather than only that something did.
  loadError:      null,
  // The datastore's answer that arrived after the opening load had drawn the
  // copy this device kept, when it is not the same list: { text, source },
  // put on screen by Use the newer list in the header (app.js, loadFromApi).
  newerList:      null,
  // The automatic load while it is under way, and what it tried (app.js,
  // autoLoad; #212): { busy, kind, got, total, about, retry,
  // tried: [{ kind, error }] } — `total` the exact size when it can be known,
  // `about` the size this source had last time on this device.
  // Null until it starts. What a data tab shows before the list arrives is
  // read from here — loading, from where and how far, or what failed — so
  // "No data loaded" is never said while data is on its way.
  load:           null,
  bfInput:        '',
  bfBits:         '1',
  bfOnlyMatches:  false,
  bfArroBase:     ARRO_DEFAULT_BASE,   // graph base; its host drives every ARRO link (see arroHost)
  bfSensorFilter: '',
  bfMap:          null,
  bfMapLayer:     null,
  bfMapTimer:     null,
  // Network View's geo panel — a Leaflet instance of its own, in the same
  // lazily-created, torn-down-on-tab-away shape as bfMap/a2.map/wb.map.
  nvMap:          null,
  nvMapMarkers:   [],
  nvMapLines:     [],
  nvMapArrows:    [],   // direction markers on confirmed links — see refreshNvMap
  nvMapRepeaters: [],   // pass-range repeater pins + their lines — see refreshNvMap
  nvMapBackbone:  [],   // repeater backbone paths on the mini-map — see refreshNvMap
  prFilter:       '',      // Pass Ranges tab: station number / AlertID / name filter
  prProto:        null,    // ALERT IDs tab: 'alert' or 'alert2' (pass-ranges.js), null until read
  // ARRO launcher. `search` drives the station lookup, `siteId`/`deviceId` are
  // the ids actually opened — a search result writes into them rather than
  // opening straight away, so a mis-click is visible before it costs a tab.
  arro: { search: '', siteId: '', deviceId: '', note: '' },
  pkt: {
    decInput:  '',
    lastDecode: null,   // last decoded input string (for replay after re-render)
    lastEncode: false,  // whether an encode result should be replayed
    enc: { format: 'eif', id: 2784, data: 1599, polarity: 'negative', b: 0, hd: 0, bs: 0, vco: 0, de: 0 },
  },
  // HFEM tab (#154). The pasted capture is the only thing worth keeping across a
  // tab switch — the decode is recomputed from it and cached against the text
  // it was made from, the same trade a2 makes below and for the same reason.
  // The builder's fields are kept too: a message half-built is worth as much as
  // a capture half-read, and losing it on a tab switch would be the same bug.
  hfem: {
    text:      '',      // pasted capture, verbatim
    parsed:    null,    // last HfemTab.parse() result
    parsedKey: '',      // the text that parse was made from
    builder: {
      site: '123456',
      tscheme: 'T1',
      stamp: '20260818030000',
      offset: 10,
      maintenance: false,
      sensors: [
        { cls: 'R', instance: 1, scheme: 6,  value: '12.4' },
        { cls: 'H', instance: 1, scheme: 16, value: '1.482' },
      ],
    },
  },
  // ALERT2 / ERT-A2 tab. The capture text is the only thing worth keeping across
  // a tab switch — everything derived from it is recomputed by parse(), which is
  // cheap enough (a 100k-line log parses in well under a second) that caching the
  // decode would cost more in staleness than it saves.
  a2: {
    text:      '',          // pasted / loaded capture, verbatim
    source:    '',          // where it came from, for the summary line
    parsed:    null,        // last Alert2.parse() result
    parsedKey: '',          // text + mode the cached parse was made from
    // Which of the two wire formats the capture is read as. 'auto' sniffs, and
    // is right for everything an operator actually pastes; the explicit modes
    // exist for the case where a file holds both and only one is wanted.
    mode:      'auto',      // auto | ascii | bin | table
    // A logger table's columns, read as something other than Flood-Net
    // guessed: heading -> LoggerTable field key ('' keeps it as it is). By
    // heading, so tomorrow's table from the same logger program reads the same.
    tableMap:  {},
    colsOpen:  false,       // the Columns read fold, open
    // Where the receiver was, said by the person reading ({ lat, lon, label,
    // stationId? }) — distances are measured from it. undefined until read
    // from this browser (Alert2.receiverPos, key mn-a2-receiver); null for none.
    rxPos:     undefined,
    rxPosNote: '',          // why the last location typed could not be placed
    view:      'readings',  // readings | frames | stations | origin
    frameIdx:  0,           // frame open in the anatomy panel
    onlyErrors: false,
    hideUnknown: false,     // drop records whose ALERT id matches no station
    hideHeavy: false,       // drop records whose 1s say the legacy word was misheard
    traceId:   null,        // ALERT address traced on the Where the IDs come from view
    traceSrc:  null,        // concentrator (ALERT2 source address) opened there
    // Receptions read from the datastore (meganet.reception_window, editors) in
    // place of a pasted capture: { rows, from, to, loadedAt, capped }, the
    // receiver (point_id) shown, and the window asked for.
    rx:        null,
    rxPoint:   '',
    rxWindow:  '1h',        // 1h | 6h | 24h
    rxNote:    '',
    eng:       true,        // show engineering values beside the raw counts
    mmPerTip:  bucketSizeMm(null).mm, // fallback only — a resolved station's TBRGbucketSize wins (see engValue)
    battDiv:   10,
    picks:     {},          // alert id -> chosen station id, when the capture can't tell
    limit:     400,         // rows drawn before "show more"; a day's log is ~15k readings
    watch:     null,        // { src, follower, name } — a log followed as it grows (log-follow.js)
    watchMs:   2000,        // the whole tab re-renders on each change, so not every second
    watchErr:  '',          // why the last Watch attempt failed, if it did
    // The table and the map are two views of one selection: a station id when
    // the address resolved to one, otherwise the bare ALERT address.
    sel:       null,
    map:       null,        // Leaflet map on this tab
    mapLayer:  null,
    mapMarks:  null,        // selection key -> marker, for the two-way highlight
    mapView:   null,        // { center, zoom } — survives the re-render a filter causes
  },
  editorId:       null,
  editorDraft:    {},
  // The `updated_at` the open station was loaded with, fetched from the database
  // when it is selected and sent back with the save. The database refuses the
  // write if the row has moved since — see meganet.save_station() in
  // db/migrations/0004_station_writes.sql. Null means "not known", which is
  // itself a refusal for an existing station: an editor that cannot say which
  // version it started from has no business overwriting one.
  editorStamp:    null,
  editorStampFor: null,      // which id the stamp above belongs to
  editorBusy:     false,     // a save or delete is in flight; the buttons are disabled
  // What the editor is currently saying about itself: { kind:'ok'|'error'|'busy', text }.
  // Held in state rather than written straight to the DOM so it survives the
  // re-render a successful save causes.
  editorMsg:      null,
  // ACMA RRL interference layer (all lazy — untouched until the toggle is on
  // or Nearby Transmitters is opened)
  acma: {
    loaded: false, loading: false, loadPromise: null, error: null,
    threats: null, dicts: null,
    flat: [], siteById: {}, anchorById: {}, pairsByDevice: {}, mechCounts: {},
    devLoaded: false, devPromise: null,
    deviceById: {}, devicesBySite: {}, licById: {}, clientById: {}, antById: {}, texts: [],
    layer: null, beamLayer: null, linkLayer: null, hiLayer: null,
    selectedAnchorId: null, cardDeviceId: null, cardAnchorId: null,
    // Whatever opened the transmitter card, so closing it can put focus back
    // where it came from (#138). Not persisted anywhere — it is an element.
    cardOpener: null,
    uiOpen: false,
  },
  rf: { anchorId: '', sortKey: 'score', sortDir: -1, corrText: '' },
  // RF Changes tab (lazy — nothing fetched until the tab is opened)
  rfc: {
    loaded: false, loading: false, loadPromise: null, error: null,
    timeline: null, changes: null, snapshots: null,
    anchorSel: new Set(),      // empty = all repeaters
    onset: '', windowDays: 90, minScore: 10, radiusKm: 60,
    pairIdx: -1,               // index into changes.pairs; -1 = newest
    sortKey: 'coin', sortDir: -1,
    corrText: '', corrSeries: null, corrSteps: null,
    pickerOpen: false,
  },
  // Interference Workbench (lazy — nothing computed or fetched until the tab is
  // opened; ACMA/RFC data loads only once an investigation names a candidate)
  wb: {
    affected: [],        // ALERT addresses flagged affected
    good: [],            // ALERT addresses explicitly marked known-good
    onset: '', onsetEnd: '',
    symptom: '',         // key into WB_SYMPTOMS ('' = unknown)
    caseName: '',
    pickQuery: '',
    map: null,
    lastAnalysis: null,
    concepts: null, conceptsPromise: null, drawerId: null,
  },
  // Inspections (#116 — lazy; the form matrix and the pick-lists are fetched
  // the first time the tab is opened, and kept for the session)
  insp: {
    refs: null,          // the matrix, the fourteen sections, the vocabularies
    refsLoading: false,
    refsError: null,
    query: '',           // the station picker's search box
    doc: null,           // the visit on screen, shaped as inspection_doc() returns it
    stamp: null,         // updated_at the form loaded it with; the 409 contract
    draftKey: null,      // which localStorage draft this form writes to
    suggestion: null,    // why a configuration was pre-selected, or null
    dirty: false,
    busy: false,
    msg: null,
    recent: null,        // last 25 visits, editors only
    recentBusy: false,
    recentError: null,
  },
  // Site Maintenance (#117 — lazy, same as the Inspections tab: the pick-lists
  // are fetched the first time the tab is opened and kept for the session)
  maint: {
    refs: null,          // the ten vocabularies, nine of them shared with insp
    refsLoading: false,
    refsError: null,
    query: '',           // the station picker's search box
    doc: null,           // the form on screen, shaped as maintenance_activity_doc() returns it
    stamp: null,         // updated_at the form loaded it with; the 409 contract
    draftKey: null,      // which localStorage draft this form writes to
    from: null,          // the inspection row this form was raised against, if any
    dirty: false,
    busy: false,
    msg: null,
    recent: null,        // last 25 maintenance forms, editors only
    recentBusy: false,
    recentError: null,
    outstanding: null,   // meganet.inspection_needs_maintenance, editors only
    outstandingBusy: false,
    outstandingError: null,
  },
  // Inspection History (#118 — lazy, like the two form tabs it reads for. It
  // holds no form and no draft: everything here is either a list off the
  // datastore or one saved record, and both are re-read rather than kept.)
  hist: {
    query: '',           // the station picker's search box
    station: null,       // { id, name, number } the history is scoped to, or null for all
    unmatched: false,    // the third scope (#128): imported visits parked with no station
    list: null,          // the merged inspection + maintenance timeline, newest first
    listBusy: false,
    listError: null,
    flags: null,         // inspection id → meganet.inspection_needs_maintenance rows
    open: null,          // { kind, id, doc } the record on screen
    openBusy: false,
    openError: null,
    msg: null,           // one line in the toolbar — a file that would not sign, mostly
    // storage_path → signed URL, for as long as this record is open and no
    // longer. A signed URL is only as private as the path it signs (#149), so
    // it is never written anywhere that outlives the view.
    urls: {},
  },
  // The Inspections section at the foot of the station editor card
  // (station-inspections.js). Per station and re-read when the selection moves:
  // a station's inspection record is somebody else's to change, and holding a
  // second station's numbers would only ever be a chance to draw the wrong one.
  //
  // `params` is session state and deliberately *not* per station — an operator
  // comparing battery voltage across three sites should not have to re-tick it
  // at each one. It survives a tab switch and not a reload.
  stationInsp: {
    stationId:  null,   // the station the rows below belong to
    visits:     null,   // meganet.inspection rows for it, oldest first, or null while loading
    busy:       false,
    capped:     false,  // more visits than the chart will hold — said out loud, not hidden
    error:      null,
    // home table → { busy, rows, error }. Fetched per table as a parameter from
    // it is first ticked, and dropped whole when the station changes.
    byHome:     {},
    // meganet.measurement_field, filtered to the fields that are one number per
    // visit. The vocabulary is public, so this loads signed out even though the
    // readings do not.
    fields:     null,
    fieldsBusy: false,
    fieldsError: null,
    // The ticked parameters, in the order they were ticked. The two defaults
    // are named in station-inspections.js, which is also where the reason they
    // are these two is written down.
    params:     ['fade_margin_db', 'battery_under_load_v'],
    pickerOpen: false,
    tableOpen:  false,
  },
  // Attachments (#149 — shared by the two form tabs above; see attachments.js
  // for why one file rather than a panel copied into each). One record's worth
  // at a time: both tabs can hold a document at once, and the slot re-fetches
  // when the other one asks, which is also the honest behaviour because someone
  // else may have added a photo since.
  attach: {
    types: null,         // meganet.attachment_type — what may be uploaded, and how large
    typesLoading: false,
    typesError: null,
    ownerKey: null,      // 'inspection:<id>' or 'maintenance:<id>' the list belongs to
    list: null,          // that record's meganet.attachment rows, or null while loading
    listLoading: false,
    error: null,
    busy: false,         // an upload is in flight; the file pickers disable
    msg: null,           // { role, kind, text } — rendered on the panel that asked
    urls: {},            // storage_path → signed URL, for this session only
  },
  // Field photos (field-photos.js, 0035). The queue is state, not DOM, so it
  // carries on reading and uploading behind another tab and is all still there
  // when this one comes back; byId is every photo this session has seen,
  // whichever door it came in by, so the viewer never asks twice.
  photos: {
    types: null,         // the image rows of meganet.attachment_type
    typesLoading: false,
    typesP: null,
    typesError: null,
    queue: [],           // files being read and uploaded — see FieldPhotos._queue for the shape
    packs: [],           // zips opened into the queue, a line each (photo-zip.js)
    reading: false,
    uploading: false,
    readLabels: false,   // "Read equipment labels after upload" — off unless ticked
    logError: null,      // why the last upload's outcomes could not be logged (0036), if they could not
    review: null,        // the Review panel's state, made by photo-review.js when first drawn
    msg: null,           // { text, kind } — the line under the drop zone
    lib: null,           // the library's rows, for the filter below
    libKey: '',
    libLimit: 60,
    libLoading: false,
    libError: null,
    unplacedCount: null,
    filter: { show: 'all', station: '' },   // all | unplaced | dropbox | station
    sync: null,          // meganet.field_photo_sync rows
    syncError: null,
    byId: {},            // id → row
    near: {},            // box key → { at, p } — the twin's and the map's queries, a minute each
    urls: {},            // object path → { url, at } signed for this session
  },
  // The Stations map's 📷 layer (map-photos.js). On unless switched off: it
  // draws nothing for a session that is not signed in, and a photo somebody
  // took is the first thing they will look for.
  mapPhotos:     localStorage.getItem('mn-field-photos') !== 'off',
  // The Stations map's flood and road cameras (map-cameras.js): the cameras
  // councils publish on their disaster dashboards, and TMR's on QLDTraffic. On
  // unless switched off, for everybody: one small file the first time the map
  // is zoomed in.
  mapCameras:    localStorage.getItem('mn-council-cameras') !== 'off',
  // The Stations map's Tasks layer (map-tasks.js): each station with an
  // unfinished task the person may see. Off unless switched on (the Tasks
  // view does), and remembered once it is.
  mapTasks:      localStorage.getItem('mn-map-tasks') === 'on',
  // The Stations map's rainfall heat map (map-rain.js): the rain the
  // network's own gauges measured, painted between them. Off unless switched
  // on, and remembered once it is: it reads the datastore and paints over
  // everything, which is the operator's to ask for.
  mapRain:       localStorage.getItem('mn-rain') === 'on',
  mapFloodOps:   localStorage.getItem('mn-floodops') || 'off',
  // The Stations map's 📌 site features (site-features.js, 0061): a
  // station's orifice outlet, pits, benchmarks, boards and orifice run. On
  // unless switched off, for the photos' reason: signed out it asks nothing.
  mapSiteFeatures: localStorage.getItem('mn-site-features') !== 'off',
  // The theme picked, and what it comes to: every module reads `theme`, which
  // is 'light', 'dark' or 'sunlight' — never 'system' — so `=== 'dark'` stays
  // the right question everywhere it is asked (#224).
  themeChoice: themeStored(),
  theme: themeResolve(themeStored()),
  // One of LOOK_CHOICES (looks.js). Read by everything that draws the shell,
  // mostly through lookUsesCalmShell() and lookHasSymbols().
  look: lookStored(),
  // The Stations map's last centre and zoom, kept as the tab is left
  // (noteStationsView, app.js) — see storedMapView() above.
  mapLastView: storedMapView(),
};

// ── Module registries ─────────────────────────────────────────────────────────
// Two things the app shell does on behalf of whichever modules are live: stop
// them when the tab they own is left, and re-measure their Leaflet maps when
// the layout takes a column from them or gives one back.
//
// Both used to be lists of module names hardcoded in app.js — switchTab()'s
// three stop() calls and invalidateMapSizes()'s five maps — and by the end of
// #129 every one of those names lived in a different file. That is the failure
// this replaces (#142): the list was in a file the module's author had no
// reason to open, so a new tab that forgot to add itself **under-reported in
// silence**. A map missing from the list renders at the wrong size after a nav
// collapse; a loop missing from the stop-list keeps ticking behind whatever tab
// replaced it, costing a frame's work every frame. Neither throws, neither
// shows up in `npm run all`, and neither is visible in the module's own file.
// Same shape as MemMeter's three lists, fixed the same way — a module now says
// so in its own file, and adding a tab with a map or a teardown means editing
// only that tab's file.
//
// Registration is a call made from the module's init(), or from the line that
// creates the map — never a statement at a module's top level. `init.js` is the
// only file that executes at load (#132), and that property is what makes a
// module's position in the load order not matter; a bare push here would take
// it back. Registering from init() has a second effect worth having: the
// registry only ever holds modules that have actually run, which is precisely
// what the old `if (m)` guard was doing by hand for maps, and what made three
// unconditional stop() calls on every tab switch a no-op most of the time.
//
// Keyed by module name so re-entering a tab replaces its entry rather than
// stacking another copy — registration has to be safe to repeat, because init()
// runs on every render of its tab. Iteration order is registration order (first
// time each tab was opened) and **nothing may depend on it**: a teardown that
// only works after some other teardown has run is a bug in that teardown, not a
// reason to fix the order.
const _tabTeardowns = new Map();   // name → () => void
const _liveMaps     = new Map();   // name → () => (L.Map | null)

function registerTabTeardown(name, fn) { _tabTeardowns.set(name, fn); }
function registerLiveMap(name, getMap) { _liveMaps.set(name, getMap); }

// Run every registered teardown on the way out of a tab. One that throws must
// not take the rest of the switch with it — the tab is changing either way, and
// a half-torn-down app is worse than a module that failed to stop. The failure
// still lands in the error log, so a bug report carries it.
function runTabTeardowns() {
  _tabTeardowns.forEach((fn, name) => {
    try { fn(); }
    catch (e) {
      recordError({
        kind:    'teardown',
        message: `${name} teardown threw: ${(e && e.message) || e}`,
        where:   '',
        stack:   _errStack(e && e.stack, 4),
      });
    }
  });
}

// Take a Leaflet map down. Always this, never `map.remove()` on its own.
//
// A zoom is a 250 ms CSS transition that Leaflet finishes from a timer, and
// that callback reads `this._mapPane` — which `remove()` has already deleted.
// It throws, uncaught, because a timer is nobody's call stack: no try/catch
// around remove() can see it, and runTabTeardowns() below cannot either. Only
// the console shows it, which is why it went unnoticed for as long as it did.
//
// It needs a zoom in flight at the moment the map goes, which used to mean a
// re-render inside the tab and now also means leaving it (#143 moved the
// removal onto that path — zoom, change your mind, click another tab). There
// is no public API for cancelling a zoom mid-transition; `map.stop()` covers
// pan and fly and stops short of it. What does work is the callback's own first
// line, which returns early unless `_animatingZoom` is set — so clearing the
// flag turns the pending call into the no-op it should have been.
//
// Returns null, so the caller reads `state.map = removeMap(state.map)` and the
// slot cannot be left pointing at a dead map.
function removeMap(map) {
  if (!map) return null;
  try {
    map.stop();                  // pan and fly, the half with an API
    map._animatingZoom = false;  // and the zoom transition, the half without one
    map.remove();
  } catch (_) {
    // remove() can also throw when the container went first — a lazy data load
    // that re-rendered the tab out from under it. Nothing left to clean up.
  }
  return null;
}

// Every Leaflet map currently on the page. They are created lazily per tab, so
// most of these getters return null most of the time — a module registers once
// and the getter answers for the map's whole lifetime, including the stretches
// where its own teardown has set it back to null.
function liveMaps() {
  const out = [];
  _liveMaps.forEach(get => {
    let m = null;
    try { m = get(); } catch (_) {}
    if (m) out.push(m);
  });
  return out;
}

// ── The app's live region (#109) ──────────────────────────────────────────────
// One polite region, in index.html, and this is the only thing that writes to
// it. U5 (#140) has three streaming surfaces — ALERT packets, ALERT2 frames,
// the serial monitor — and needed a policy to apply rather than one to invent,
// so here is the policy, in four rules:
//
//   1. Announce the *result of something the user did*, and nothing else. A
//      tab opened, a filter narrowed to three, a record saved, an import
//      rejected. Never a clock, never a progress percentage, never data that
//      arrived on its own.
//   2. Never per-frame. A stream is not an announcement — a packet decoder
//      that announces each packet is a screen reader that cannot be silenced
//      short of leaving the page. A streaming surface announces when it starts
//      and when it stops, and offers a summary on demand; the frames
//      themselves live in a log the user reads at their own pace.
//   3. Polite, always, from here. `assertive` interrupts whatever the user is
//      currently being read, which is right for exactly one thing — an error
//      that has just destroyed what they were doing — and that case belongs to
//      Modal or to a visible banner, both of which move focus and so announce
//      by themselves.
//   4. Say what changed, not that something changed. "Networks — 12 radio
//      networks" is an announcement; "updated" is a noise.
//
// The region is cleared before it is written, because a region assigned the
// same string twice announces once — the second "3 of 19 tabs" after a
// backspace and a retype would otherwise be silent.
function announce(message) {
  const el = document.getElementById('app-status');
  if (!el) return;
  const text = String(message ?? '').trim();
  el.textContent = '';
  if (!text) return;
  // A microtask is not enough — the region has to be observed empty between
  // the two writes, and that means a frame.
  requestAnimationFrame(() => { el.textContent = text; });
}

// ── Moving a 3-D view ──────────────────────────────────────────────────────────
// The Stations map's ⛰️ 3-D view (map-3d.js) and the digital twin
// (digital-twin.js) are moved the same way, and it is the map's way — the twin
// is opened from the map, and the flat map already pans on a drag — so a hand
// that has learnt one has learnt the other. These are the one statement of it:
// both hints say these words, so the two cannot drift apart. `touch` is a
// finger rather than a mouse; there is no wheel, right button or Ctrl on a
// phone, and naming them there is the most text on its screen.
function viewMoveWords(touch) {
  return touch
    ? 'Drag to move, pinch to zoom, twist to turn, slide two fingers up or down to tilt.'
    : 'Drag to move, right-drag or Ctrl-drag to turn and tilt, wheel to zoom.';
}

// …and the keys, for whoever drives the view from the keyboard (the canvas
// has to be focused first, in both views).
function viewKeyWords() {
  return 'Arrow keys move, Shift with the arrows turns and tilts, plus and minus zoom.';
}

// ── Utilities ──────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Escape a value for use inside a single-quoted JS string embedded in a
// double-quoted HTML attribute (e.g. onclick="fn('${escAttr(x)}')"). JS-escapes
// backslash/quote first, then HTML-escapes so map filenames containing spaces,
// commas or "&" survive both parsing layers intact.
function escAttr(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// A word that means something particular on this page — "Clear", "Apart",
// "Readings shared" — that somebody new would not guess: drawn with a dotted
// underline and its meaning in its title, which tooltips.js shows above the
// pointer. `text` is shown as written (escaped); `meaning` is the plain-words
// explanation, a sentence or two. Hover is a convenience for a mouse — a
// finger and a keyboard never see it — so the page says the same somewhere a
// reader can reach (a key, or its "how it is worked out"): see
// docs/design-system.md, "Words that mean something here".
function termHtml(text, meaning) {
  return meaning ? `<span class="term" title="${esc(meaning)}">${esc(text)}</span>` : esc(text);
}

// A cell that a spreadsheet would read as a formula (=, @, a tab or carriage
// return first, or + or - before anything but a number) gets a leading
// apostrophe, so text that came from a base station or the register is shown,
// never worked out, when somebody opens the file in Excel.
function csvEscape(s) {
  s = String(s ?? '');
  if (/^[=@\t\r]/.test(s) || (/^[+-]./s.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s))) s = "'" + s;
  return (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r'))
    ? `"${s.replace(/"/g,'""')}"` : s;
}

function netName(id) {
  return (state.data?.radio_networks || []).find(n => n.id === id)?.name ?? id;
}

function pFloat(v) { const n = parseFloat(v); return isNaN(n) ? null : n; }
function pInt(v)   { const n = parseInt(v, 10); return isNaN(n) ? null : n; }

function parseRangeLines(text) {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    return m ? { low: parseInt(m[1]), high: parseInt(m[2]) } : null;
  }).filter(Boolean);
}

function slug(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0, 64);
}

// Every file the app writes is named floodnet-… (CLAUDE.md; #227): a downloads
// folder is where these are found again a fortnight later, and "stations.json"
// or "receptions-2026-10-07.csv" says nothing about where it came from. A name
// that already says so — floodnet-… or floodnet_… — is left as it is. The
// writers keep choosing their own names; this is where they are made good, at
// dlText and at the few that write a blob of their own.
//
// It also counts what it names (floodnetName.count): the banner's Export
// (export-menu.js) asks whether a writer wrote anything, since most say
// nothing when they have nothing to write.
function floodnetName(name) {
  floodnetName.count = (floodnetName.count || 0) + 1;
  const n = String(name || 'export');
  return /^floodnet[-_]/i.test(n) ? n : `floodnet-${n}`;
}

function dlText(name, content, type = 'text/csv') {
  const a = Object.assign(document.createElement('a'), {
    href:     URL.createObjectURL(new Blob([content], { type })),
    download: floodnetName(name),
  });
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Geometry on the ground ────────────────────────────────────────────────────
// Lived in Draw & measure until #132; read by Terrain, Link budget, the path
// profile and the ACMA beam polygons as well, which is why they are here.

const KM_PER_DEG_LAT = 110.574;                                  // as in acmaBeamPolygon
function kmPerDegLon(lat) { return 111.320 * Math.cos(lat * Math.PI / 180); }

function bearingDeg(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) -
            Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

// Where you end up starting at a point and travelling a distance on a bearing —
// the "from this repeater, 12 km on 045°" form of drawing a line.
function destPoint(lat, lon, brg, km) {
  const R = 6371.0088, rad = Math.PI / 180;
  const d = km / R, b = brg * rad, p1 = lat * rad, l1 = lon * rad;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1),
                             Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / rad, ((l2 / rad + 540) % 360) - 180];
}

function fmtKm(km) {
  if (!isFinite(km)) return '—';
  if (km < 1)   return `${Math.round(km * 1000)} m`;
  if (km < 10)  return `${km.toFixed(2)} km`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

// ── Interference mechanisms ───────────────────────────────────────────────────
// How one licensed service can sit on top of another, with the colour each is
// drawn in. Lived in the ACMA section until #132; seven other sections read it
// — the RF Environment and RF Changes tabs, the Interference Workbench, the map
// layer, its legend, the transmitter card and the ACMA draft-letter export.
// acmaHaversineKm below it is the same story: six consumers, one of them the
// ACMA section itself.

// The seven colours are the document's now, not this file's (#138), for the
// reason #141 gave about the twelve ARRO series colours: a palette written into
// a JavaScript object cannot follow the theme, and #6d4c41 — co-site desense,
// the mechanism with the most candidates in the current extract — is a dark
// brown that on a #18222d panel could not be seen at all.
//
// `color` stays, and stays the light literal, because five of the twelve
// consumers are Leaflet options (`L.polyline({color})`, `L.polygon({color})`)
// which become SVG *presentation attributes*, and a presentation attribute does
// not accept `var()`. Those five are the Stations map layer and belong to #136;
// this file gives it the two things it needs to convert them whenever it likes
// and changes none of them. See docs/design-system.md §3, "the ACMA boundary".
//
// Which of the two to reach for:
//   acmaMechVar()   — a CSS context (a `--dot` on a swatch, a `fill:` in a
//                     stylesheet). The token reaches the element; the theme
//                     reaches it for free, with no repaint.
//   acmaMechColor() — an SVG presentation attribute or a canvas, where a
//                     `var()` resolves to nothing. Resolved off the document at
//                     draw time, so a theme change reaches it on the next draw.
const ACMA_MECH = {
  co_channel:     { label: 'Co-channel',          color: '#d32f2f', token: '--acma-mech-co-channel' },
  adjacent:       { label: 'Adjacent channel',    color: '#f57c00', token: '--acma-mech-adjacent' },
  imd3:           { label: 'Intermod IMD3',       color: '#7b1fa2', token: '--acma-mech-imd3' },
  imd5:           { label: 'Intermod IMD5',       color: '#ce93d8', token: '--acma-mech-imd5' },
  imd3_triple:    { label: 'Intermod 3-signal',   color: '#9575cd', token: '--acma-mech-imd3-triple' },
  harmonic:       { label: 'Harmonic',            color: '#0288d1', token: '--acma-mech-harmonic' },
  cosite_desense: { label: 'Co-site desense',     color: '#6d4c41', token: '--acma-mech-cosite-desense' },
};

function acmaMechVar(mech) {
  const t = (ACMA_MECH[mech] || {}).token;
  return t ? `var(${t})` : 'var(--muted)';
}

function acmaMechColor(mech) {
  return cssVar((ACMA_MECH[mech] || {}).token, (ACMA_MECH[mech] || {}).color || '#666');
}

// The same pair for station roles (#136), and the last palette in the app that
// could not follow the theme. ROLE_COLOR's four literals stay, and stay light,
// for the same reason ACMA_MECH[k].color did: the map's pins are Leaflet
// options, which become presentation attributes, and a pin is drawn on tiles
// behind a white ring rather than on the page's own ground.
//
// Everything drawn *on the page* — the legend dots, the filter rows' role
// swatches, the popup's role pills — takes roleVar() instead, and follows the
// theme. --role-* has a dark set; ROLE_COLOR does not and cannot.
// The ink a filled mechanism pill takes (#136). A categorical palette has no
// single legible ink over all of it — white fails four of these seven and
// near-black fails three — so each hue is paired with its own, in the token
// block beside the hue itself.
function acmaMechInkVar(mech) {
  const t = (ACMA_MECH[mech] || {}).token;
  return t ? `var(${t}-ink, var(--acma-mech-ink))` : 'var(--text)';
}

function roleVar(role) {
  return ROLE_LABEL[role] ? `var(--role-${role})` : 'var(--muted)';
}

function roleColor(role) {
  return cssVar(ROLE_LABEL[role] ? `--role-${role}` : null, ROLE_COLOR[role] || '#666');
}

// What a token resolves to *right now*, for the places a `var()` cannot go: an
// SVG presentation attribute, a canvas fill, a Leaflet option. Six files had
// written this line out by hand before #138 (app.js, arro-data.js twice,
// map-draw.js, map-rivers.js, network-view.js), which is five more chances to
// forget the `.trim()` — getPropertyValue returns the declaration's whitespace
// and ` #0b5cab` is not a colour any of those three contexts accepts.
//
// Which link colouring the map opens with (#186). A function rather than a
// literal because `state` needs the same answer twice — once for
// mapLinkColour and once for the derived mapFade — and hoisting makes it
// readable from the object literal above.
//
// The second clause is the migration: this setting replaced a plain on/off
// switch for the fade-margin colouring, and an operator who had that switch on
// finds their map coloured the same way it was rather than silently swapped to
// the new default.
function mapLinkColourFromStorage() {
  let saved = null, fade = null;
  try {
    saved = localStorage.getItem('mn-map-link-colour');
    fade  = localStorage.getItem('mn-map-fade');
  } catch (_) { /* private mode, or storage disabled — take the default */ }
  if (saved === 'freq' || saved === 'fade' || saved === 'plain') return saved;
  // Under the Calm look (and the three in pictures, which start from it) a
  // map with no choice of its own draws every link in one colour (styles.css gives Calm a quiet one): seven channel hues across
  // the south-east read as noise to anybody not asking which channel a hop is
  // on. The radio group in 🗺️ Map display puts any other back, remembered.
  return fade === 'on' ? 'fade' : 'plain';
}

// The fallback is not decoration. A token misspelt here resolves to the empty
// string and the attribute silently draws in black, which on a dark panel is a
// line nobody can see and nothing throws.
function cssVar(name, fallback = '') {
  if (!name) return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function acmaHaversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, rad = Math.PI / 180;
  const dp = (lat2 - lat1) * rad, dl = (lon2 - lon1) * rad;
  const a = Math.sin(dp / 2) ** 2 +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ── ALERT addresses ↔ sensors ─────────────────────────────────────────────────
// Turning a station into its sensor list, the whole network into an address
// index, and a set of {station, sensor} pairs into an ARRO graph URL. Lived in
// the Bit Flipper until #132; five other sections read them. BF_TYPE_LABEL and
// formatArroLocal came with them because each has exactly one caller and it is
// one of these — leaving them behind would have made core.js reach forward into
// a tab module.

const BF_TYPE_LABEL     = { battery: 'Battery', rainfall: 'Rainfall', water_level: 'Water Level', primary: 'Primary' };

// Normalized sensor list for a station. Prefers the enriched `sensors` array
// (from the national sensor database) and falls back to synthesizing minimal
// records from legacy `alert_ids` when a station has not been enriched.
function stationSensors(s) {
  if (Array.isArray(s.sensors) && s.sensors.length) return s.sensors;
  const out = [];
  const a = s.alert_ids || {};
  ['battery', 'rainfall', 'water_level', 'primary'].forEach(k => {
    const v = a[k];
    if (v == null) return;
    (Array.isArray(v) ? v : [v]).forEach(id =>
      out.push({ alert_id: id, type: BF_TYPE_LABEL[k] || k, sensor_id: '', device_id: null }));
  });
  return out;
}

// Build an ALERT-address → [{ station, sensor }] index across all stations.
function buildSensorIndex() {
  const idx = new Map();
  state.data.stations.forEach(s => {
    stationSensors(s).forEach(sensor => {
      const id = sensor.alert_id;
      if (id == null) return;
      if (!idx.has(id)) idx.set(id, []);
      idx.get(id).push({ station: s, sensor });
    });
  });
  return idx;
}

// A moment as ARRO's graph takes it: on Brisbane's clock, because that is the
// time_zone the link names — the browser's own clock was a window an hour or
// more out for anybody outside Queensland's time zone in daylight saving.
function formatArroLocal(d) {
  const p = x => String(x).padStart(2, '0');
  try {
    const f = new Intl.DateTimeFormat('en-AU', {
      timeZone: 'Australia/Brisbane', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
    return `${f.year}-${f.month}-${f.day} ${p(f.hour)}:${f.minute}:${f.second}`;
  } catch (_) {
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
         + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
}

// Build an ARRO graph URL for the given {station,sensor} pairs. Returns
// { url, count } or null when no pair carries the site/device ids ARRO needs.
//
// The shape is a graph ARRO itself opened (27 Oct 2026), parameter for
// parameter: the page is one sensor's — `site_id` and `device_id`, then
// `tab=sensor_tab` — with every other device added as `devices[]=site|device`,
// that sensor's own among them. A link with no sensor of its own to anchor it
// opened a blank graph, which is what this built until then, along with four
// parameters (markers, invalid, has_*_sensors, for_forecast) ARRO's own links
// do not carry. The anchor is `anchor` when it is one of the pairs, else the
// first. What ARRO's link has and this does not are three UUIDs — `view`,
// `site` and `device` — that nothing in the register holds; ARRO's numeric
// ids are taken to be enough without them.
function buildArroUrl(pairs, { anchor = null } = {}) {
  const base = (state.bfArroBase || ARRO_DEFAULT_BASE).trim();
  const now = new Date(), start = new Date(now.getTime() - 7 * 86400e3);
  const seen = new Set(), keys = [];
  let first = null;
  pairs.forEach(({ station, sensor }) => {
    const dbId = station && station.site && station.site.db_id;
    const dev  = sensor && sensor.device_id;
    if (dbId == null || dev == null || dev === '') return;
    const key = `${dbId}|${dev}`;
    if (seen.has(key)) return;
    seen.add(key);
    keys.push(key);
    if (!first) first = { dbId, dev };
  });
  if (!keys.length) return null;
  const aDb  = anchor && anchor.station && anchor.station.site && anchor.station.site.db_id;
  const aDev = anchor && anchor.sensor && anchor.sensor.device_id;
  const at = aDb != null && aDev != null && seen.has(`${aDb}|${aDev}`) ? { dbId: aDb, dev: aDev } : first;
  const p = new URLSearchParams({
    site_id: String(at.dbId), device_id: String(at.dev),
    refresh: 'off', range: '', legend: 'true', thresholds: 'true', bin: '86400',
    time_zone: 'Australia/Brisbane',
    data_start: formatArroLocal(start), data_end: formatArroLocal(now),
    hidden_devices: 'none',
  });
  keys.forEach(k => p.append('devices[]', k));
  p.append('tab', 'sensor_tab');
  return { url: base.replace(/\?+$/, '') + '?' + p.toString(), count: keys.length };
}

// ── Leaflet: drop canvas redraws that outlive their canvas ─────────────────────
//
// Leaflet 1.9.4 can leave an animation frame scheduled against a canvas
// renderer it has already torn down. Removing a map removes its layers in stamp
// order, and the shared canvas renderer is a layer like any other — so it can be
// destroyed while paths that draw on it are still coming off. The frame those
// late removals leave behind fires after the map is gone, finds `this._ctx`
// deleted, and throws an uncaught TypeError out of `Canvas._clear`.
//
// On the Stations map that is ~7,000 paths coming off at once, and the crash
// lands roughly half the times you leave and re-enter the tab. It is harmless in
// itself — the canvas it wanted to paint was thrown away on purpose — but it is
// an uncaught exception in the console of anyone who opens dev tools, and it
// makes "the console is clean" untestable, which is the whole premise of the
// smoke test in test/ (#130).
//
// Cancelling the pending frame during teardown does *not* fix it: the frame that
// survives is not reliably the one the renderer still holds an id for, so there
// is nothing dependable to cancel. Neutralising the callback is, because the
// condition is unambiguous — a redraw with no context has nothing to draw on.
//
// This must stay above the first L.map() call. Since #132 that is what putting
// it at the bottom of core.js buys — core.js loads before every module and
// before init.js, and init.js is the only thing that renders a tab at load. Do
// not move it into a module file in M2–M4: any file that can be reordered
// relative to the map modules can reintroduce the crash.
if (typeof L !== 'undefined' && L.Canvas) {
  const _leafletCanvasRedraw = L.Canvas.prototype._redraw;
  L.Canvas.prototype._redraw = function () {
    if (!this._ctx) { this._redrawRequest = null; return; }
    return _leafletCanvasRedraw.call(this);
  };
}

