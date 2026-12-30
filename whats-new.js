// MegaNet — whats-new.js
//
// WhatsNew — ✨ What's new in the banner, after a release with changes
// somebody using the app would notice (#222).
//
// The list is written here, for the people using the app, a line each: what
// changed on screen and where to find it. Not the roadmap's revision notes,
// which are written for whoever works on the code and say why; not the commit
// log either. An entry is added in the same push as the change it describes,
// with the next number — the number, not the date, is what "seen" remembers,
// because two releases can share a day.
//
// The pill shows only while an entry is unseen on this device, and pressing it
// is seeing them all. A device that has never opened the app (Route's
// newDevice) has seen everything already: a list of what changed is news only
// to somebody who knew what it was before.
//
// Nothing runs at load. init.js calls start().
//
// Exposes: start, open, entries.
// Requires: core.js (esc), modal.js, route.js.

const WhatsNew = (() => {
  const SEEN_KEY = 'mn-whats-new';

  // Newest first. `html` is trusted markup — it is written here, not typed in.
  const ENTRIES = [
    { n: 325, date: '2026-12-31', items: [
      '🧪 <strong>The no-card-reader experiment now takes a Pi 4 B too.</strong> In <em>➕ Add a base station</em>, choose Pi 4, and the end of step 2 shows how a Pi 4 that is already running can have its card flashed over its USB-C cable. Nothing in the Pi is changed for good: until you press Erase, unplugging it and plugging it in again brings it back as it was. It has not been tried on a real Pi yet, so use a spare one.',
    ] },
    { n: 324, date: '2026-12-29', items: [
      '🧪 <strong>An experiment: flash a Pi 5 with no card reader.</strong> In <em>➕ Add a base station</em>, choose Pi 5, and the end of step 2 offers to flash the card while it is still in the Pi, over its USB-C cable. It has not been tried on a real Pi yet, so use a spare one. It needs Chrome or Edge on a computer.',
    ] },
    { n: 323, date: '2026-12-29', items: [
      '📡 <strong>Add a base station, from a blank SD card to online.</strong> <em>➕ Add a base station</em>, at the top of the Base Stations tab, walks you through it in five steps: which Raspberry Pi, flashing the card, its name, station, channels and Wi-Fi, starting it, and approving it. '
        + 'Flood-Net opens Raspberry Pi Imager with the right image listed, writes the settings onto the card for you, and shows the station come online. The card steps need Chrome or Edge on a computer; approving works on a phone.',
    ] },
    { n: 322, date: '2026-12-22', items: [
      '💬 <strong>Tooltips on or off, in one press.</strong> A new <em>💬 Tooltips</em> button in the banner, beside Share, turns every tooltip in Flood-Net off, or back on: the notes that pop up when you rest the pointer on a button, a word or the map. '
        + 'Your choice is kept on this device for next time. On a phone it is in the <em>⋯</em> menu, and Search (Ctrl+K) finds it too. The 💬 on the Stations map still turns just the map’s notes off.',
    ] },
    { n: 321, date: '2026-12-21', items: [
      '📈 <strong>As many vertical axes as you need on the ARRO chart, with sliders.</strong> Each trace card’s <em>axis</em> choice now offers Left 2, Right 2 and so on, and every axis gets its own column of figures in its trace’s colour. '
        + 'Press the <em>▸</em> under an axis (or <em>⇅ Sliders</em> in the toolbar) to open its strip: drag the box to slide the whole range up or down, or drag its top and bottom edges to set the maximum and minimum. '
        + 'The <em>◆</em> on the axis slides just that trace, to line two traces up by hand — the chart says “shifted” beside it so it cannot pass for a true reading. Double-click to put one back, or press <em>Reset axes</em>. A new trace starts on a left axis of its own, with the sliders open; the <em>axis</em> choice on its card moves it. The chart now opens as Line plus Points, so each reading is marked, and each trace card has an eye button to hide or show it without losing its axis, shift or settings. The old range bar down the right edge of the chart is gone: each axis’s strip now shows the whole record’s range on its track, and ↑ ↓ on the chart still move the first left axis.',
    ] },
    { n: 320, date: '2026-12-18', items: [
      '🎥 <strong>Site features and camera views in the digital twin.</strong> A station’s orifice outlets, pits, benchmarks, boards, orifice and cable runs and access tracks now stand on the twin’s ground (signed in). '
        + 'A new site feature, <em>Camera view</em>, is a line from a camera’s pole to what it should see: the twin stands the pole, lights what the camera can see in its colour — banks and hills shade the rest — and <em>👁 Look through</em> shows its picture. Write “8 m pole” or “90° lens” in its note; otherwise 6 m and 70°.',
      '🖼 <strong>Line up a photo in the twin.</strong> A placed field photo’s viewer has <em>Line up in the twin</em>: the photo is laid over the twin, see-through, from where it was taken, and the panel turns, tilts and steps the camera until the two agree — a quick photomontage of proposed works.',
    ] },
    { n: 319, date: '2026-12-18', items: [
      '🧪 <strong>Path Test has its own tab.</strong> The <em>Path test planner</em> and <em>Send from the radio</em> under it have moved off ALERT IDs onto a tab of their own, '
        + '<em>Path Test</em>, under Stations & networks beside ALERT IDs. Everything works as before, and a test you had under way is still there. '
        + 'ALERT IDs has a button to it, and the Serial Monitor and the Quansheng path test simulator now open it.',
    ] },
    { n: 318, date: '2026-12-14', items: [
      '🎚️ <strong>ERT-A2 sensor setup.</strong> A new page beside the ERT-A2 simulator (Radio Simulators) walks through three set-ups from the A2’s configuration guide: a river level sent in steps rather than millimetres, and rain at 0.2 mm a tip, sent every tip or every 5 tips. '
        + 'Each step shows the A2’s console, drawn by the simulator, with ▶ Show me to play it there. The simulator now does Analog 1, Display Units, Display Scaling and Report Sensitivity, has the three as demos, and a 🌧️ <em>Tip the rain gauge</em> button in Interactive.',
    ] },
    { n: 317, date: '2026-12-09', items: [
      '🕵️ <strong>Which repeater could it be?</strong> A new 🕵️ <em>Suspect repeater</em> tool in the Stations map’s Tools. Mark stations bad, good, worse from a date or better from a date, and it scores every repeater and every two-hop route by how well it explains the pattern: the bad stations go through it, the good ones don’t. '
        + 'A switch ignores the pass ranges on record, to ask which repeater <em>could</em> hear them by radio. The suspects show on the map, and the top three’s hops are run through the Echoes simulation for echoes, delay spread and damaged frames; any hop opens in Radio or Echoes. '
        + '<em>Load the worked example</em> brings up the northern NSW stations from investigation 07.',
    ] },
    { n: 316, date: '2026-12-07', items: [
      '🔑 <strong>A key on the map.</strong> A new 🔑 button in the Stations map\u2019s top-right corner, under AHD, opens a small key over the map: what each pin, line and colour means. '
        + 'It lists only what is on screen and switched on \u2014 the kinds of station in view, with how many of each, and a row for every map layer you have turned on \u2014 and changes as you pan, zoom, filter or switch layers. '
        + '<em>Full legend</em> opens the whole legend in the side panel. Press \u2715 or 🔑 again to put it away; it stays open next time if you leave it open.',
    ] },
    { n: 315, date: '2026-12-04', items: [
      '📼 <strong>Every serial session is now saved by itself.</strong> On the Serial Monitor, whenever a card opens a COM port, everything the radio or device sends, and everything sent to it, is saved on this computer as it happens, about once a second. If the laptop loses power or the browser crashes, the session is still there next time, marked <em>Cut short</em>. '
        + 'The new <em>Saved sessions</em> panel under the cards lists them. <em>View</em> reads one as text, <em>.txt</em> and <em>.jsonl</em> download it, and <em>Choose a folder\u2026</em> also writes every session there as ordinary files. '
        + '<em>Replay</em> plays a session back into a card of its own, so a radio\u2019s dashboard fills up just as it did in the field. You can play it at up to 600\u00d7 or drag to any moment. A replay sends nothing to the radio or to Flood-Net.',
    ] },
    { n: 314, date: '2026-12-02', items: [
      '📑 <strong>Nothing cut short in the ERT-A2 report.</strong> A table cell too long for its column now wraps on to more lines instead of ending in \u201c\u2026\u201d, so every station name shows in full. '
        + '<em>Stations at the same level</em> now opens each group on a shaded row \u2014 its fade margin, signal, how sure, and Flood-Net\u2019s guess at the repeater \u2014 with a row under it for every station in the group, its own signal and its measured and predicted fade margin.',
    ] },
    { n: 313, date: '2026-12-02', items: [
      '🔁 <strong>Stations at the same level, called out.</strong> The ERT-A2 report has a new table, <em>Stations at the same level \u2014 likely one repeater</em>: stations whose first-heard signal comes in within a decibel or two of each other are grouped, '
        + 'because two stations in different places almost never arrive at the same level \u2014 the receiver was most likely hearing one repeater passing them all on. Each group says how sure that is, '
        + 'and Flood-Net guesses the repeater from its own pass ranges: the one carrying most of the group, nearest the receiver first.',
    ] },
    { n: 312, date: '2026-12-02', items: [
      '📄 <strong>A PDF report of the fade margin test.</strong> On the Serial Monitor\u2019s Quansheng card (and in the Path test planner), <em>\u26a1\ud83d\udcc4 Run the test and save a PDF report</em> steps the radio\u2019s power down as before and, when the last answer is in, saves a PDF to pass on: '
        + 'a Pass, Marginal or Fail result for a 1 W station, what was tested and with which radio, a chart of what got through at each power level, the margin at 1, 5 and 25 W, every send, and what the words mean. '
        + 'Every fade margin test that finishes is also kept on this device under <em>Past fade margin tests</em>, so a PDF of any of them can be made later.',
    ] },
    { n: 311, date: '2026-12-02', items: [
      '⭕ <strong>30 km is a hard limit: ACMA has confirmed it.</strong> Asked directly, ACMA said the 30 km service area round a licensed repeater '
        + 'must be kept, and a station operating beyond it needs a separate licence for its site. Knowledge base › 🪪 Radio Licensing › The 30 km '
        + 'question now says so: a gauge beyond 30 km of the licensed repeater it reports to <em>needs a licence of its own</em> (it used to say '
        + '“legal, but unprotected”). The station slider, the six-question helper and the worked cases agree, and the draft email to ACMA now asks '
        + 'the follow-up: which kind of licence ACMA prefers for those stations.',
      '📜 <strong>ACMA licences on the Stations map, to match.</strong> A gauge <em>Beyond a licence’s area</em> is now counted as '
        + '<em>Not covered</em> — red on the Licence coverage view, not amber — and its verdict, hover and CSV say it needs its own licence. '
        + 'The red band, once <em>None found</em>, is now <em>Not covered</em>: none found, or beyond the circle.',
    ] },
    { n: 310, date: '2026-12-02', items: [
      '📶 <strong>Fade margin in the ERT-A2 report.</strong> <em>Stations heard</em> now gives each station\u2019s <em>measured</em> fade margin (its RSSI less the ERT-A2\u2019s \u2212117 dBm sensitivity, from ELPRO\u2019s datasheet) '
        + 'beside the fade margin Flood-Net <em>predicts</em> for the path from the station to your receiver location, against the same \u2212117 dBm, so the two compare like with like. Set the receiver\u2019s antenna (height, gain, cable loss) under its location; a 3 dBd collinear is the starting figure. '
        + 'The first page explains it, and a new <em>Heard again</em> table gathers the copies that arrived at one level \u2014 several stations at the same RSSI is almost certainly one repeater passing them on.',
    ] },
    { n: 309, date: '2026-12-02', items: [
      '🛰 <strong>A satellite map in the ERT-A2 report.</strong> The PDF report\u2019s map is now satellite imagery with place names, like the Satellite map on the tab. '
        + 'Station names sit on a dark label beside each pin, on whichever side is clear of the other names and pins, and the pins are drawn over the names, so where stations crowd together every pin still shows. The receiver is a ring drawn over everything.',
    ] },
    { n: 308, date: '2026-12-02', items: [
      '🗺 <strong>All Queensland hubs opens Map-shaped.</strong> In Station Health\u2019s <em>Station cards</em>, picking <em>All Queensland hubs</em> now lays the cards out roughly where the stations are; a single hub still opens as a <em>List</em>. '
        + 'Change either one and it is kept for that view.',
    ] },
    { n: 307, date: '2026-12-02', items: [
      '🗒 <strong>Where and when, on the report\u2019s first page.</strong> With a <em>Receiver location</em> set, the ERT-A2 decoder now offers a <em>Description</em> box for your own words about the place \u2014 a station Flood-Net knows or anywhere else, \u201ctest rig on the comms tower\u201d. '
        + 'The PDF report opens with that location and description, and with the <em>testing period</em>: the first message, the last, and how long between, in plain terms (\u201c42 minutes\u201d, \u201c1 day 8 hours\u201d). The tab\u2019s summary shows the testing period too.',
    ] },
    { n: 306, date: '2026-12-02', items: [
      '📍 <strong>Say where the receiver is.</strong> A pasted ERT-A2 capture or logger table does not say where the radio that heard it was, so the ERT-A2 decoder measured its distances from the middle of the stations heard. '
        + 'Its capture summary now has a <em>Receiver location</em> box: type a station\u2019s name or number, or a latitude and longitude, and the Km column, the far-away warnings and the choice between stations sharing an address are measured from there. '
        + 'The receiver is ringed on the map and labelled in the PDF report, and the place is kept on this browser for the next capture.',
    ] },
    { n: 305, date: '2026-12-02', items: [
      '📄 <strong>The ERT-A2 PDF report, filled out.</strong> Its map now has the real map under the pins \u2014 the same light grey map with place names as the tab\u2019s Light map \u2014 and a new <em>Stations heard</em> table comes first: one row a station, '
        + 'with the sensors it sent, its readings, when it was first and last heard, its signal, its latest battery and how far away it is, busiest first, and a count of stations at the top. '
        + 'The table of one row an ALERT address is now called <em>Sensors heard</em>, and each table opens on a dark band across the page \u2014 and again, marked \u201ccontinued\u201d, on every page it runs on to \u2014 so a fast scroll does not miss where one ends.',
    ] },
    { n: 304, date: '2026-12-02', items: [
      '📇 <strong>Station cards, by river catchment.</strong> In Station Health\u2019s <em>Station cards</em>, the cards now come in one group for each river catchment, '
        + 'the groups north to south, each with a heading that says how many of its stations need a look. <em>Catchment groups off</em> puts them back in one run.',
      '🗺 <strong>Map-shaped cards, and all of Queensland at once.</strong> <em>Map-shaped</em>, beside <em>List</em>, puts each card roughly where its station is, north at the top and west on the left, with no two overlapping, on a phone too. '
        + 'The <em>Maintenance hub</em> list now starts with <em>All Queensland hubs</em>: every station Brisbane Hub and Cairns Hub look after, northern NSW included. Your choices are kept on this browser.',
    ] },
    { n: 303, date: '2026-12-02', items: [
      '🕘 <strong>Recent tabs, a press away.</strong> The new <em>Recent</em> button beside Search lists the tabs you have opened in the last week, newest first, up to eight, '
        + 'each tab once: opening one again moves it to the top. Pick one to go straight back to it as you left it, with the station that was open, where the map was and how far down the page you were. '
        + 'The list is kept on this browser, one for each person who signs in on it.',
      '🩺 <strong>Station Health opens from a shared snapshot.</strong> The tab no longer reads a week of readings from the database every time somebody opens it. '
        + 'The server\u2019s station health check, which reads them every fifteen minutes anyway, now saves them for everybody, and the tab reads that copy, so flicking between tabs costs nothing. '
        + 'The line under the heading says how old the snapshot is. <em>Refresh</em> renews it now for everyone, in a minute or two.',
    ] },
    { n: 302, date: '2026-12-01', items: [
      '📋 <strong>Paste a data logger\u2019s table into the ERT-A2 decoder.</strong> A Campbell logger\u2019s TOA5 file of ERT-A2 output \u2014 or any CSV with a heading row, one row per reading \u2014 now decodes like a PuTTY log: '
        + 'the capture summary, the map of where the packets came from, the readings with station, value and RSSI, and each frame put back together. '
        + 'Flood-Net works out which column is which from the headings, whatever the logger program called them and in whatever order, and lists what it decided under <em>Columns read</em>, so a wrong guess can be put right. '
        + 'Columns it does not read are kept and exported beside each reading.',
      '📄 <strong>Export PDF.</strong> The ERT-A2 decoder\u2019s new <em>Export PDF</em> button (and ⤓ Export in the banner) downloads one file with the summary, a map of the stations heard, the stations and every reading \u2014 ready to attach to an email or keep on a server.',
    ] },
    { n: 301, date: '2026-11-30', items: [
      '📡 <strong>Send on the input, listen on the output.</strong> <em>📡 Automatic test sends</em> now has the radio send each test burst on the first repeater\u2019s input frequency, '
        + 'the way the station does, while it keeps listening on the repeater\u2019s output. So the radio can now hear a repeater that answers on another frequency pass the burst back. '
        + 'Flood-Net sets the radio to listen on the output before the first send; the send frequency is used for each burst alone and never saved on the radio. '
        + 'This needs radio firmware from 30 Nov 2026 on: an older radio says to update it with the installer.',
    ] },
    { n: 300, date: '2026-11-30', items: [
      '🏞️ <strong>Test a station\u2019s route, not just a repeater.</strong> In <em>📡 Automatic test sends</em> on the Serial Monitor, choose <em>By station</em> and type the station\u2019s name, number or one of its ALERT addresses. '
        + 'Flood-Net lists the repeaters that pass its address (nearest first, with the bases that hear each), the base stations its own readings came through over the last day, '
        + 'and a <em>stand-in</em> address the same repeaters pass that no station uses, so the test travels the station\u2019s route without writing into its record. '
        + 'No stand-in free? It offers the station\u2019s battery address, the usual one for a fade-margin test. Or type any address of your own: Flood-Net says who holds it and whether it takes the same route.',
      '📻 One press sets the radio to the frequency the station sends on, and <em>🪜 Test hop by hop</em> sends the station-route address and then an address for each repeater on the route in turn, to show where a path breaks.',
    ] },
    { n: 299, date: '2026-11-30', items: [
      '■ <strong>A clear Stop.</strong> While the radio is sending — one test or the automatic sends — a red bar at the top of <em>Send from the radio</em> says what is under way '
        + '(which burst, how long the check has left, when the next go starts) and holds the Stop button, with what Stop will end. On the Serial Monitor the fold stays open while it runs.',
    ] },
    { n: 298, date: '2026-11-30', items: [
      '🔁 <strong>Test sends that run by themselves.</strong> Each Quansheng card on the <em>Serial Monitor</em> now has a <em>📡 Automatic test sends</em> fold. '
        + 'Pick the repeater to test, tick that you hold a licence, choose the test (send and check, or the ⚡ fade-margin test), how many minutes apart and how many times, '
        + 'and press <em>Start sending automatically</em>: the radio sends on its own and Flood-Net checks each go arrived, a line a go, which you can save as a CSV file. '
        + 'It sends only addresses the chosen repeater alone passes on, the same ones the 🧪 Path test planner picks, so no real station’s readings are touched.',
      'The same <em>Send automatically</em> is in the Path test planner and on the Quansheng path test simulator. Keep the page open and the computer awake while it runs.',
    ] },
    { n: 297, date: '2026-11-29', items: [
      '📻 <strong>Watch a test reading travel.</strong> <em>Send from the radio</em> now has a strip across its top: the radio, the repeater, a base station and Flood-Net. '
        + 'Each part moves while Flood-Net waits on it and turns green with a tick once it is proved — the repeater when the radio hears it pass the burst back, the base and '
        + 'Flood-Net when the reading arrives. It turns amber when something is slower than usual and red when the wait is over, and the line under it says where to look.',
      '⚡ <strong>Fade margin without an attenuator.</strong> <em>Step the power down and check</em> has the radio send at each of its seven power levels, from about 5 W down to under 20 mW, '
        + 'and reads off the weakest that still got through the fade margin a 1 W, 5 W or 25 W station would have at that spot, rated Good, Fair or Poor as the map rates links. '
        + 'It needs radio firmware from 30 November 2026 on.',
      '🎮 <strong>Try it first on the simulator.</strong> <em>Radio Simulators → Quansheng path test</em>, beside the ERT-A2 Simulator, is the same panel against a pretend radio, repeater and base: '
        + 'pick a scenario to break one part of the path, or set how much margin the pretend spot has and watch the fade-margin test find it. Each links to the other.',
    ] },
    { n: 296, date: '2026-11-29', items: [
      '📡 <strong>Send a test reading from the radio.</strong> The 🧪 <em>Path test planner</em> on the ALERT IDs tab can now have a '
        + 'Quansheng UV-K5 V3 or UV-K1, plugged into the computer and connected on the Serial Monitor, send its test addresses itself. '
        + 'Each send carries a value Flood-Net picks at random, and the planner then watches for that address <em>with that value</em> to reach a base station, '
        + 'so an old or someone else’s message cannot pass for yours. It also shows when the radio hears the repeater pass a send back.',
      'The radio needs ALERT receiver firmware built from 29 November 2026 on (the installer picks it up at its weekly refresh on 30 November), and you need a licence that covers sending on the network’s frequency: '
        + 'nothing is sent until you tick that you hold one.',
    ] },
    { n: 295, date: '2026-11-27', items: [
      '📍 <strong>One station, one place.</strong> Pick a station on the Stations map and the side panel becomes that station: '
        + 'its name, what kind it is and when it was last heard at the top, with <em>← All stations</em> to go back to the list and '
        + '<em>Edit</em> for its details form. Under that, the tools you run on a station most — <em>Best repeater</em>, <em>Radio coverage</em>, '
        + '<em>Before you dig</em>, <em>Digital twin</em> and <em>More</em> — each opened with the station already picked.',
      '🗂️ Its tabs are <em>Overview</em>, <em>Radio</em> (with the repeaters that hear it), <em>Flood</em>, <em>Site</em> and <em>Visits</em> '
        + '(its inspection history, its logger and equipment, and who changed what). The map keeps a small label by the pin; press it to bring the station back up.',
      'With the side panel shut, or on a phone, the station’s card is on the map as before.',
    ] },
    { n: 294, date: '2026-11-27', items: [
      '🧭 <strong>A tidier side panel on the Stations map.</strong> Its rail has four buttons now instead of twenty-five: '
        + '<em>Stations</em>, <em>Places</em>, <em>Radio</em> and <em>Site</em>. <em>Radio</em> and <em>Site</em> each open a list of their tools, '
        + 'every one saying what it does and what you need to pick first (a station, a spot, two points). Press the lit button again to go back to the list.',
      '🗺️ <strong>Map look</strong> — Layers, Imagery over time, the Legend and Latency &amp; signal are one button on the map itself, top right, '
        + 'with tabs between them. The Magnifier and the 3-D view are on the map under it.',
      '🗼 <strong>Find a better site</strong> — Move/New Repeater, Relocate station and Riverside sites are one tool under <em>Radio</em> now, '
        + 'with a tab for each: <em>Move or build a repeater</em>, <em>Move a station</em>, <em>Along a river</em>.',
      '🔎 <strong>Search finds tools</strong> — type <em>dig</em>, <em>1980</em> or <em>best repeater</em> in the search box at the top, from any tab, '
        + 'and the tool opens where it lives.',
    ] },
    { n: 293, date: '2026-11-26', items: [
      '📡 <strong>Last hop in the Message Log</strong> — two new columns, <em>Last hop</em> and <em>Offset</em> (under <em>Columns</em>), say which repeater '
        + 'sent each copy of a reading on to the base station, told by its carrier offset, with that copy\'s SNR. A new <em>Last hop</em> filter keeps only the '
        + 'readings a chosen repeater sent (or the station itself, <em>direct</em>). Pick a <em>Base station</em>, a repeater and <em>follow</em> '
        + 'to watch a path test arrive as it happens. Legacy ALERT only, and the base stations keep their copies three days.',
    ] },
    { n: 292, date: '2026-11-25', items: [
      '🪷 <strong>The Classic look has been retired.</strong> Calm is the look for everybody now, and <em>Classic</em> is gone from '
        + '<em>Theme &amp; layout</em>. Anybody who had picked it is on Calm, with every tab filed under its group: the same tabs, the same '
        + 'addresses, and <em>Layers</em> in the side panel for the map layers Calm starts without. Tiles, Instrument and Signs are as they were.',
    ] },
    { n: 291, date: '2026-11-25', items: [
      '🌊 <strong>Riverside sites</strong> — a new tool on the Stations map (the 🌊 in the side panel\'s Tools, after ACMA licences). Click a place '
        + 'near a river and it scores how good a home a station would have there: how well the repeaters and base stations near it would hear it, '
        + 'how cleanly the stations already standing round it are heard (for signed-in editors), and how close it is to the river. '
        + '<em>Score this river</em> then does the same for every place a few kilometres either way, and draws the river as a strip, coloured '
        + 'green, yellow or red, with the best five pinned on the map. Hover any word for what it means.',
    ] },
    { n: 290, date: '2026-11-25', items: [
      '🕰️ <strong>Imagery over time: a slider through old pictures of the ground.</strong> On the Stations map, open '
        + '<em>🕰️ Imagery over time</em> in the side panel and pick a source; a slider appears at the foot of the map. '
        + '<em>Esri Wayback</em> goes back to 2014 anywhere in Australia, with the day each photo was taken; '
        + '<em>Satellite years</em> is Geoscience Australia\'s picture of every year since 1986, coarse but everywhere; '
        + '<em>Queensland photos</em> and <em>NSW photos</em> are the States\' own aerial photos, back to the 1990s in Queensland '
        + 'towns and to 1943 in parts of NSW. The dates are found for the middle of the map each time you move it.',
    ] },
    { n: 289, date: '2026-11-21', items: [
      '🔗 <strong>ALERT2 IDs have a wheel and a grid now</strong>, as the legacy ALERT addresses do: on <em>ALERT IDs</em>, switch to '
        + '<em>ALERT2</em>. The wheel goes round every ID from 1 to 65,534, a wedge a thousand, with who holds each, what the base stations '
        + 'heard and what the slot table has; the grid shows each thousand in use a hundred to a row. Press an ID on either and it goes into '
        + 'the filter box; press a gap and the free-ID finder starts from it. Show one hub or all of them, and an ID\'s sensor numbers are '
        + 'drawn 0–255, so you can see which station of a shared ID takes which.',
    ] },
    { n: 288, date: '2026-11-20', items: [
      '🗂️ <strong>The bar on the left, tidied: 62 tabs are 42 now, in 10 groups.</strong> Tools that did one job between them '
        + 'are one tab, with their old pages as views in a row across its top: 📶 <em>Nearby Transmitters</em> (RF Environment, RF Changes), '
        + '📡 <em>Signal Sources</em> (Reception Map, Signal Routes, Bit-Flip Sources), 🔀 <em>Bit Flipper</em> (with the Ghosting Graph), '
        + '📦 <em>Decoder</em> (ALERT Packets, ALERT2 / ERT-A2, HFEM Messages), 📊 <em>Charts</em> (Plots, Field Data and the ARRO Launcher), '
        + '🩺 <em>Inspections</em> (with Site Maintenance and Inspection History), 📷 <em>Photos</em> (Field Photos and the Field Camera), '
        + '📌 <em>Near Me</em> (Nearby and Look Around), 🧪 <em>Bit Faults</em> (Bit Bench and Bit Errors), 🏞️ <em>Field Days</em>, '
        + '🔁 <em>Repeaters</em> (with Repeater Delays), and 🗂️ <em>Guide</em> (Site Map, Capabilities, Videos). Nothing was taken away, '
        + 'and old links and bookmarks still open the same page.',
      '🧭 <strong>New groups:</strong> Radio &amp; signals, Field work (site visits and surveying together), Maps &amp; files, '
        + 'Learn: radio &amp; equipment, Learn: field practice, and Admin &amp; planning. Base Stations is under Network health now.',
      '📦 <strong>Not sure which decoder?</strong> The Decoder has a box that works out whether a pasted message is an ALERT packet, '
        + 'ERT-A2 serial output or HFEM lines, and opens the right one with it decoded.',
      '🚀 <strong>Knocked out of ARRO\'s administrator mode?</strong> Copy the ARRO page\'s address, press 🔎 Search (Ctrl+K) and paste it: '
        + 'Flood-Net offers to open that same page in ARRO admin. The ARRO Launcher does the same, under Charts.',
      '📲 <strong>Offline &amp; Install</strong> is a button in the banner now, and <strong>what the bar lists</strong> (Views) is in '
        + '<em>Theme &amp; layout</em>. 📤 Export (the Radio Mobile files) is <em>Radio Mobile Files</em>, so it is not mixed up with ⤓ Export in the banner. '
        + '🛠️ Admin opens with a list of what is on the page.',
      '🔎 The find box and Ctrl+K still know every old name: type “RF Changes” or “Field Data” and you land on that view.',
    ] },
    { n: 287, date: '2026-11-20', items: [
      '📇 <strong>Station cards, at the top of Station Health.</strong> Every station in a maintenance hub as a small card, '
        + 'north to south and west to east: the last few days of battery voltage, signal strength and every missed check signal '
        + 'on one timeline, its border nominal, watch, act on or silent — and the trace that made it act on drawn red. '
        + 'Point at a card to magnify it and read why it is marked; click it for its chart, with the values under the pointer. '
        + 'Pick the hub and the number of days above the cards; − and + (or Ctrl + scroll) change their size, and the magnifier turns off.',
    ] },
    { n: 286, date: '2026-11-20', items: [
      '🚧 <strong>Before you dig, a new view in the Property group.</strong> Power lines overhead and cables underground, '
        + 'pipelines, water, sewer and stormwater pipes, property lines, road reserves, easements, cultural heritage areas, '
        + 'acid sulfate soils and wind regions on the satellite photo. Tap the map, pick a station or draw a trench\'s line, '
        + 'and <em>🚧 Before you dig</em> lists what is near: red to stop and look at, amber to check, with each overhead '
        + 'line\'s crane exclusion zone. Print or save it as a check sheet. A guide, not a locate: still lodge a Before You Dig request.',
      '🟫 <strong>Soil type and acid sulfate soils</strong> are new layers in <em>More map layers</em> (Queensland).',
      '💬 <strong>Hover over any of the More map layers</strong> to see what is there: the power line or cable, its voltage, '
        + 'overhead or underground and its crane exclusion zone; a pipe\'s size, material and depth; the pipeline and who runs it; '
        + 'the flood outline, park, heritage group, zone, soil or acid sulfate soil; how often water has been seen there. '
        + 'A finger taps. 💬 turns it off with the other hover notes.',
      '🎨 Each group of Views now has a band across its heading in its own colour.',
      '🔧 A station card\'s <em>Open data here → Power network</em> row said “none within 30 m” even under the wires: '
        + 'Energex and Ergon\'s service ignored the distance. It now finds them.',
    ] },
    { n: 285, date: '2026-11-20', items: [
      '📜 <strong>Licence coverage, a new view for technicians.</strong> In the Stations map\'s <em>Views</em>, next to Radio paths '
        + 'and Backbone: every ACMA point-to-multipoint licence\'s service area as a circle, every point-to-point link as an oval '
        + 'round its two ends, and each transmitting station ringed green (covered), amber (uncertain) or red (none found). '
        + 'Base stations, which only receive, are grey. Zoomed out, the bubbles take the same colours. A low-power licence '
        + 'shows a solid 2 km circle inside its dashed 30 km one.',
      '✚ <strong>Check a spot, and see where licences overlap.</strong> In <em>📜 ACMA licences</em>: press the map, or drag '
        + 'the marker, to see what a station there would transmit under; and shade where two holders\' licences on one '
        + 'frequency reach the same ground. A guide, not legal advice.',
      '🖱️ <strong>Hover for the licence.</strong> With Licence coverage on, pointing at a station says whether it is covered, '
        + 'uncertain or has none found, and which licence; pointing at a bubble lists its stations by colour, none found first. '
        + 'A licence held by a council or a water authority says it is not the Bureau\'s, and the Views section has boxes for '
        + 'whose licences are shown. Signed in with a Bureau address, the view starts with the Bureau\'s licences only.',
    ] },
    { n: 284, date: '2026-11-17', items: [
      '🚰 <strong>Water, sewer and drainage pipes.</strong> A new group in <em>More map layers</em>: Brisbane City Council\'s '
        + 'stormwater pipes and open drains; Unitywater\'s water, sewer and recycled water mains (Moreton Bay, Sunshine '
        + 'Coast, Noosa); Melbourne Water\'s trunk mains; and the drainage pipes of Ballarat, Surf Coast and Mitchell '
        + 'councils. A station card lists the pipes within 30 m where they are published. A guide only — ring 1100 '
        + 'before digging.',
    ] },
    { n: 283, date: '2026-11-17', items: [
      '⛰️ <strong>More map layers in 3-D and in Views.</strong> Tilt the map and the layers you have on stay: past floods, '
        + 'zones and parks lie on the ground, power lines and pipelines over them, the Energex and Ergon network as lines '
        + '(underground dashed), weed records and tide gauges as dots. A view you keep remembers which of these layers '
        + 'are on.',
    ] },
    { n: 282, date: '2026-11-17', items: [
      '🌊 <strong>Storm tide gauges on the map.</strong> In <em>More map layers</em>: a pin on each of the State\'s coastal '
        + 'storm tide gauges with its latest reading — the sea level, the tide predicted, and the surge between them, '
        + 'ringed red at 0.3 m or more. Hover a pin for its figures.',
      '🌿 <strong>Weed sightings, exact.</strong> Each recorded weed from the Atlas of Living Australia — Queensland\'s own '
        + 'records and anyone\'s record of a Weed of National Significance — as a dot on the map from zoom 12, and on '
        + 'every station card the weeds recorded within 2 km, nearest first, with the latest year.',
    ] },
    { n: 281, date: '2026-11-17', items: [
      '📡 <strong>A station\'s own antenna height.</strong> The station editor has a new box beside <em>Radio system</em>: '
        + '<em>Antenna height (m above ground)</em>, from the ground to the antenna, tower or mast included. Where it is filled in, '
        + 'the radio paths, fade margins, hops, coverage and the digital twin use it in place of the radio system\'s 4 m — for '
        + 'ALERT and ERTS stations with their antenna up a tower. The station card shows it.',
      '🪦 <strong>Decommissioned stations.</strong> A new <em>Decommissioned</em> tick box beside <em>Proposed</em> and '
        + '<em>Enabled</em>, with the year. Nothing is deleted: the station stays on the map and in the list, greyed, with its '
        + 'readings, photos, inspections and history. It is left out of the "not heard" checks and no radio path runs through it. '
        + 'Untick it to bring the station back.',
    ] },
    { n: 280, date: '2026-11-17', items: [
      '🗺️ <strong>More map layers, from open government data.</strong> In the Stations map\'s <em>Map display</em>, a new '
        + '<em>More map layers</em> fold: high-voltage power lines and gas pipelines across Australia; Energex and Ergon\'s '
        + 'power network in Queensland, overhead and underground; past flood outlines and dam-failure flood areas; water '
        + 'seen by satellites since 1986; the State\'s river gauges; cultural heritage groups; national parks and protected '
        + 'areas; fire ant and other biosecurity zones; barrier fences; and the weed survey, one weed at a time. A guide '
        + 'only — never for finding a cable before digging (ring 1100).',
      '🐜 <strong>Open data here, on every station card.</strong> A new section says at once if a site is in a fire ant '
        + 'zone, and when opened lists its other biosecurity zones, past floods, dam-failure areas, nearby power lines, '
        + 'pipelines and cables, the cultural heritage group to talk to, any protected area and the weeds surveyed '
        + 'round it. The <em>What is here</em> card asks the same about any point.',
    ] },
    { n: 279, date: '2026-11-16', items: [
      '📏 <strong>Ground height under the pointer, on the Stations map.</strong> A small <em>AHD</em> button under 💬 in the '
        + 'map\'s top-right corner turns it on: rest the mouse anywhere — flat map or ⛰️ 3-D — and a box beside the pointer '
        + 'gives the ground\'s height in <em>m AHD</em> (metres on the Australian Height Datum, about metres above sea level), '
        + 'as the digital twin does. Zoomed in close it reads Geoscience Australia\'s 5 m LiDAR laser survey, to the '
        + 'centimetre; further out, or where the survey does not reach, it gives ≈ the height from the ~30 m satellite '
        + 'terrain, to the metre. Remembered on this device.',
    ] },
    { n: 278, date: '2026-11-12', items: [
      '📻 <strong>Telemetry: what the base stations hear, charted.</strong> A new tab in the Data group, beside 📨 Message Log. '
        + 'Every burst the named base stations picked up, hour by hour for a week or day by day for a year: how much came in, how '
        + 'much of it decoded, ALERT against ALERT2, channel against channel and base station against base station — with a heat '
        + 'map of the channels over time, the day\'s rhythm, and each base station\'s chart side by side on one scale.',
      '🧩 <strong>A chart builder for the layered questions.</strong> Pick what to show (bursts, readings, decoded %, signal, noise '
        + 'floor), what runs along the bottom, what the colours are and what goes side by side — as a chart, a table or a CSV. '
        + '<em>Who hears what</em> lists the addresses only one base station hears, and <em>Links near the edge</em> the ones close '
        + 'to dropping out, weakest first.',
    ] },
    { n: 277, date: '2026-11-12', items: [
      '🌊 <strong>More floods on the digital twin\'s scale.</strong> In the 🧊 pane\'s <em>Flood peaks near here</em>, a gauge near by '
        + 'has a tick box, <em>On the 3-D scale</em>: ticked, its recorded floods are drawn as water here beside the station\'s own, '
        + 'on the slider and the staff. Gauges within 2 km on the same river start ticked — at Gayndah Flume AL that brings in '
        + '1942, 2011 and 2013 from the old flume gauge and the town gauge.',
      '🎨 <strong>The peaks table, coloured and sortable.</strong> Each peak is coloured by the flood level it passed at its own '
        + 'gauge — minor, moderate, major or an AEP flood, in the scale\'s colours — and every heading sorts the table: by flood, '
        + 'by site, or by any column of heights, highest first. Press it again for the other way.',
    ] },
    { n: 276, date: '2026-11-12', items: [
      '🛰️ <strong>ALERT2 on the ALERT IDs tab.</strong> A new <em>ALERT / ALERT2</em> switch at the top of 🔗 ALERT IDs shows '
        + 'every ALERT2 ID Flood-Net knows — the stations holding it, its slots on the slot table, and what the base stations '
        + 'heard — with warnings for an ID heard that no station holds, and a finder for the next free ID. One ALERT2 ID can now '
        + 'belong to two stations at one site, such as a weir\'s headwater and tailwater gauges, told apart by sensor number.',
    ] },
    { n: 275, date: '2026-11-12', items: [
      '🌊 <strong>Flood water in the digital twin, where a station stands up the bank.</strong> Where a station\'s pin is on high '
        + 'ground away from its river — Gayndah Flume AL\'s is 130 m from the Burnett — the 🧊 twin looked for the river only within '
        + '60 m of the pin, found the bank instead, and drew no water below major. It now looks further out (up to 500 m) when the '
        + 'ground near the pin is too high for the station\'s own levels, so the water rises in the river from minor up, and a note '
        + 'under the view says how far it looked.',
    ] },
    { n: 274, date: '2026-11-12', items: [
      '📋 <strong>The ALERT2 slot table.</strong> The ⏱️ TDMA Planner tab now opens with the slots the Mt Glorious ALERT2 network '
        + 'actually runs, channel by channel: which site sends in which half-second, under which ALERT2 ID, which station it is, and '
        + 'whether the base stations have heard it — with warnings for a missing ID, an ID under two names, or one not heard in a month. '
        + 'A station\'s card shows its ALERT2 ID and time slots, in its radio section. Editors can rename a site, link its station, '
        + 'put a site into slots or make slots spare, right on the tab.',
    ] },
    { n: 273, date: '2026-11-12', items: [
      '🏷️ <strong>Tags on tasks.</strong> Put short words of your own on a task to say what kind of job it is — it starts with '
        + '<em>RTS</em> (Return to service), <em>QA</em> (Quality assurance) and <em>Assessment</em> (FWIN site assessment). On the ✅ '
        + 'Tasks tab, press a tag on a task\'s form to put it on, or type a new one and say what it means: it is offered to everybody '
        + 'from then on. Tags show on each row and pin, hover one for its meaning, and the new <em>Tag</em> filter picks the tasks with one. '
        + 'Administrators rename, recolour, retire and merge tags on the Admin tab, under <em>Tags</em>.',
    ] },
    { n: 272, date: '2026-11-12', items: [
      '✏️ <strong>Change a task where you see it.</strong> On the ✅ Tasks tab, the list\'s Team, Status and Due columns are now '
        + 'pickers: choose a team for an unassigned task, hand one to another team, move it on or set its date right in its row, and '
        + 'press ✎ beside a title to rename it. Open a task and <em>Change this task</em> is there in view — team, status, due date, '
        + 'title, details and station in one form, with one Save.',
    ] },
    { n: 271, date: '2026-11-12', items: [
      '🗺️ <strong>Tasks on a map.</strong> The ✅ Tasks tab has a map above the list: a pin on each station with tasks that fit '
        + 'your filters, coloured by the most pressing one there — red overdue, amber waiting, blue in progress or open — and a '
        + 'badge with how many. Press a pin for its tasks.',
      '✅ <strong>A Tasks view on the Stations map.</strong> In Layers › Views › Everyone, <em>Tasks</em> rings every station with an '
        + 'unfinished task you may see, in the same colours, on a light map. Press a badge for the station\'s card and its tasks.',
    ] },
    { n: 270, date: '2026-11-11', items: [
      '🌊 <strong>Flood peaks near here, side by side.</strong> The 🧊 digital twin pane has a new panel listing the floods recorded '
        + 'at the station and at the gauges within 25 km, flood by flood. Each peak is shown three ways — as it read on its own gauge, '
        + 'in metres AHD, and as it would read on the gauge you have chosen (LGH) — and a last column says how much higher or lower the '
        + 'water peaked there than at the reference gauge in the same flood. Press <em>Compare from here</em> beside any gauge to make '
        + 'it the reference; every figure is worked again.',
    ] },
    { n: 269, date: '2026-11-11', items: [
      '🧊 <strong>The digital twin\'s ground can be wider than the square.</strong> In the 🧊 pane\'s <em>Scene</em> panel, '
        + '<em>Ground area</em> now has squares up to 6.4 km, and four boxes under it say how many metres of ground to keep west, '
        + 'east, north and south of the station — so the twin can run a kilometre down the river without taking in a kilometre every '
        + 'other way. <em>Widen the area to hold a bridge</em> lists the bridges past the edge; one press rebuilds the twin wide enough '
        + 'to hold it. <em>▭ Draw it on the map</em> puts the twin aside so you can drag a rectangle on the map. The area is kept for '
        + 'that station, and <em>Back to the square</em> undoes it.',
      '📏 <strong>Point at the ground for its height.</strong> In a twin, the height under the pointer shows beside it in metres AHD '
        + 'and as a local gauge height (LGH) — what a gauge board would read there. <em>Heights and measuring</em> in the 🧊 pane says '
        + 'whose gauge that is and lets you pick another: a gauge near by, the channel bed, or a level you type in. Click (or tap) to pin '
        + 'a point; pin two and the pane gives the distance and fall between them and a cross-section of the ground, with the water in it.',
    ] },
    { n: 268, date: '2026-11-11', items: [
      '✏️ <strong>A fade margin between any two points.</strong> A line drawn between two places that are not stations used to say '
        + '<em>no fade margin — both ends need a radio</em>. It now works one out as if a field station stood at each such end '
        + '(1 W, a 5.15 dBi antenna 4 m up) and marks it <em>theoretical</em>, in the Draw &amp; measure list, on the map and on '
        + 'the Elevation profile card — where you can type your own power, antenna and height.',
    ] },
    { n: 267, date: '2026-11-11', items: [
      '📡 <strong>Base stations go by name.</strong> <em>Test Bench</em>, not <em>rpi-83071968</em>: the <em>Heard by</em> box '
        + 'on Field Data offers and takes base stations by name, a chart point\'s Paths say the name (the code is on hover), '
        + 'and the Message Log\'s Base station filter and Path column show names to everybody, signed in or not. One name '
        + 'covers every receiver a base station has had. The API does the same.',
    ] },
    { n: 266, date: '2026-11-11', items: [
      '✏️ <strong>A drawn line shows its ground where you drew it.</strong> Finishing a line in <em>Draw &amp; measure</em> no '
        + 'longer jumps to 〽️ Path tools. Each line in the list has a small picture of the ground under it, with its fade margin, '
        + 'line of sight and clearance beside it. Press the picture to open the whole path model in a window; '
        + '<em>Open in 〽️ Path tools</em> there goes on to the Elevation profile card. The same small picture sits under the '
        + 'line\'s measurement on the map — a tick box in the panel turns it off.',
    ] },
    { n: 265, date: '2026-11-11', items: [
      '🔎 <strong>Zoom into a field photo.</strong> Open a photo on 📷 Field Photos and the top-right corner of the picture has '
        + '<em>−</em> and <em>+</em> beside the rotate buttons. The mouse wheel zooms too — with or without Ctrl, it is the photo that '
        + 'zooms now and not the whole page — and so do a pinch, a double click and the + and − keys. Drag a zoomed photo to move '
        + 'around it; the button between − and + shows how far in you are and fits the whole photo again.',
    ] },
    { n: 264, date: '2026-11-11', items: [
      '🔍 <strong>The magnifier shows the property lines now.</strong> Whatever the Stations map is drawing of the ground itself is '
        + 'inside the glass too, closer up: property boundaries with their lot numbers, easements, land tenure, road reserves and '
        + 'road owners, rivers, council areas, contours, survey marks, bridges and site features. The radio paths still stay out. '
        + 'Rest the glass for a moment and the lines sharpen.',
      '🛣️ <strong>The road and the bridge, in the property tooltip.</strong> In <em>Property &amp; easements</em> and '
        + '<em>Land &amp; tenure</em>, rest the pointer on the land and the tooltip adds the nearest road, how far away it is and '
        + 'who manages it, and the nearest bridge — the same answer a station card gives under <em>Road and bridge</em>.',
    ] },
    { n: 263, date: '2026-11-11', items: [
      '🎨 <strong>A message\'s bits, in colour.</strong> Open a row on the 📜 Message Log and <em>On the wire</em> now draws the whole '
        + 'message the way the 🧪 Bit Bench does: an ALERT message as its four words of ten bits, an ALERT2 reading as its four bytes — '
        + 'blue for the address, green for the value, purple for the check bits, grey for start and stop — each bit named underneath.',
    ] },
    { n: 262, date: '2026-11-11', items: [
      '🕵️ <strong>Stations nobody has registered: whose are they?</strong> Base Stations tab › What comes in through each › '
        + '<em>Not in the register</em> lists every unknown station a base station decodes with what narrows down its owner: the frequency '
        + 'and who the ACMA has licensed on it nearby, the repeater it was heard through and how strong, when it was first heard, and for a '
        + 'legacy ID the nearest IDs the register does hold. It saves as CSV to send to whoever holds the licence.',
      '👥 <strong>Joint owners counted under each.</strong> In the same breakdown, a station two bodies own now counts under each of them.',
    ] },
    { n: 261, date: '2026-11-11', items: [
      '🖥️ <strong>Told when a base station goes offline — and base stations that get themselves back.</strong> Flood-Net now emails its '
        + 'administrators when a base station has not checked in for 30 minutes, and again when it is back, with how long it was away. '
        + 'The switch, and the wait, are under the list on 🖥️ Base Stations. A station on RPi ALERT 0.23 also works to get its own '
        + 'link back — it joins its Wi-Fi again, restarts its networking, and reboots as a last resort — and tells Flood-Net '
        + 'afterwards what happened: open a station and look under <em>Uplink</em> for <em>If it loses touch</em> and '
        + '<em>Last lost touch</em>. <em>Settings › This station</em> can turn the reboot, or all of it, off.',
    ] },
    { n: 260, date: '2026-11-10', items: [
      '⭕ <strong>The 30 km question in one box.</strong> Knowledge base › 🪪 Radio Licensing › The 30 km question now starts with a TL;DR for a team '
        + 'deciding what to license: a gauge beyond 30 km needs no licence of its own, what “protection” means, and the four things to do about it.',
    ] },
    { n: 259, date: '2026-11-10', items: [
      '📥 <strong>What comes in through each, broken down.</strong> On the Base Stations tab, under the table: the decoded messages '
        + 'by station owner, radio network, Bureau region, catchment, council area, kind of sensor, the repeaters an ALERT2 message '
        + 'came through, station by station, or day by day — for all base stations or one, each row with its legacy ALERT and ALERT2 '
        + 'messages. Rest the pointer on a day\'s bar for that day\'s numbers. The breakdown saves as CSV.',
    ] },
    { n: 258, date: '2026-11-10', items: [
      '⭕ <strong>The 30 km question, answered in plain words first.</strong> Knowledge base › 🪪 Radio Licensing › The 30 km question now opens with '
        + 'the answer — a gauge beyond 30 km of its licensed repeater is legal, but unprotected — and a small table setting the law beside ACMA\'s '
        + 'policy: what each is, what each says about 30 km, and what being outside it costs. The page also says that its “hub” is the middle of '
        + 'a local radio network, not a Bureau office.',
    ] },
    { n: 257, date: '2026-11-10', items: [
      '🪪 <strong>Radio Licensing, a new lesson in the Knowledge base.</strong> What the network\'s transmitters and receivers need by '
        + 'way of an ACMA licence, in plain words: who needs one, how one licence covers a repeater and the gauges round it, the limits on a '
        + 'gauge\'s power and timing with a checker, EIRP and decibels taken apart word by word, the antennas with their patterns, and a '
        + 'six-question helper for any one station. Every rule has a 📖 link that opens its document at the sentence. Base '
        + 'stations only receive, so none of it applies to them: in a licence, “base station” means the repeater it names.',
      '⭕ <strong>The 30 km question, answered from the documents.</strong> 30 km is not in the law and not on the Bureau\'s licences. '
        + 'It is the service area ACMA plans a licence on. A gauge beyond it is unprotected and must not interfere, but is not unlicensed for '
        + 'that reason alone; a repeater that carries the signal further needs its own licence. The lesson has a station to slide in and '
        + 'out of the circle, and a question to send ACMA to have it confirmed.',
      '📜 <strong>ACMA licences, on the Stations map, has a fourth state.</strong> A gauge outside every circle that reports through a '
        + 'repeater with a licence at its site is now <em>Beyond a licence\'s area</em>, not <em>None found</em> — about 200 stations. '
        + 'A repeater inside another licence\'s circle with no licence at its own site is told a circle covers it only as a fill-in. '
        + '<em>Assumed reach</em> is now <em>Service area</em>, and the guide quotes the rules it rests on.',
      '🏷️ <strong>The label a transmitter must carry.</strong> A licensed transmitter of more than 2 W EIRP at a shared site must carry a '
        + 'label with its frequency assignment number and “Do Not Remove”. A station\'s card and a picked licence now show that number, '
        + 'and the lesson says when the rule applies.',
      '📚 <strong>The documents are kept with Flood-Net.</strong> RALI FX16, RALI FX19 and the Fixed Licence determination — as first '
        + 'made and as in force now — can be read inside the lesson, opened as saved PDFs, or followed to their current versions.',
    ] },
    { n: 256, date: '2026-11-10', items: [
      '📻 <strong>Heard by, on Field Data.</strong> Type a receiver (a base station\'s radio computer, such as '
        + '<em>rpi-83071968</em>) in the new <em>Heard by</em> box under Resolution and Load readings draws only what that '
        + 'receiver heard — including readings another receiver posted first — beside the line for every receiver, so '
        + 'what one base station missed shows as gaps. After a load the box offers the receivers that heard those readings. '
        + 'Windows of 14 days or less.',
      '🤖 <strong>The same for apps and AI agents.</strong> The API has a new address, <em>/api/v1/readings/heard</em>, '
        + 'that lists everything one receiver took in since a time, in the order it arrived, for an app that follows a '
        + 'base station live. Details on the <a href="/api">API page</a>.',
    ] },
    { n: 255, date: '2026-11-10', items: [
      '📡 <strong>Steady signals</strong>, on the Base Stations tab under an open station\'s waterfall: the bright bands that '
        + 'never go away, found for you, each with what it probably is (the stick\'s own spike, the computer beside it, solar '
        + 'gear, a licensed neighbour, or not identified yet), the reasons, whether it sits on or beside a channel the station '
        + 'decodes, and what to do — from leaving it, through a setting or a filter, to when it is worth reporting to the ACMA.',
      '📥 <strong>What comes in through each</strong>, on the same tab: a row a base station with how many stations it '
        + 'decodes, its messages as legacy ALERT and as ALERT2, what only that base station hears, a bar a day and its '
        + 'receivers, over a day, a week or a month. Both tables save as CSV.',
    ] },
    { n: 254, date: '2026-11-10', items: [
      '🔎 <strong>ACMA licences in the search box.</strong> Press Ctrl K (or click the search box) and type a licence '
        + 'number, a holder such as Seqwater or a council, a site, or a frequency such as 151.5: matching licences are '
        + 'listed under <em>Licences</em>, and picking one opens 📜 ACMA licences on the Stations map at that licence.',
    ] },
    { n: 253, date: '2026-11-10', items: [
      '📜 <strong>ACMA licences says it plainer.</strong> The circle round a point-to-multipoint base is now called its '
        + '<em>assumed reach</em>: the distance ACMA assumes the base\'s stations are within when it hands out the channel '
        + '(30 km), not a limit written on the licence. A new table, <em>None found, by owner</em>, splits each owner\'s '
        + 'stations into those just past a circle and those well outside one — the likelier real gaps — and a click lists them.',
    ] },
    { n: 252, date: '2026-11-10', items: [
      '📜 <strong>ACMA licences.</strong> A new tool on the Stations map shows the radio licences the network\'s transmitters run '
        + 'under — the Bureau\'s, councils\' and Seqwater\'s — each drawn with the area it covers: a shaded circle round a '
        + 'point-to-multipoint base, a shaded line for a point-to-point link. Search a station or a licence number, ring '
        + 'every transmitting station by whether a licence was found for it, and save the list. It has a plain-words guide '
        + 'to licence types and power limits, with links to ACMA.',
      '📻 <strong>ACMA licences near here</strong>, under Radio on every station card: whether a licence was found for the '
        + 'station, the nearest licences with their distance and direction, and a link to each one\'s licence document.',
      '📐 <strong>Benchmarks on the Flood tab.</strong> A station\'s benchmarks are now under Flood history on its card and '
        + 'in the station editor, with hover meanings for the survey words. Signed-in editors can add a benchmark of their '
        + 'own (level, datum, description, date surveyed), and change or remove it; the Bureau\'s entries are kept apart.',
      '🧹 <strong>Clear the selection leaves nothing on.</strong> It now also leaves 3-D and the digital twin and switches '
        + 'off Latency &amp; signal\'s colouring.',
    ] },
    { n: 251, date: '2026-11-10', items: [
      '⚖️ <strong>Repeater comparison</strong>, a new tool on the Stations map: pick two or more repeaters and it lists the '
        + 'sites they both carry in a grid — the fade margin, line of sight and ground profile of each site\'s path up to '
        + 'each of them, and which hears it best. Click a row to see it on the map.',
      '🗼 <strong>Repeater sites is now Move/New Repeater</strong> — the same tool, with a name that says both jobs. You '
        + 'can type the repeater to move (name, station number or ALERT address) instead of selecting it on the map first, '
        + 'and clicking a row in a result\'s table takes the map to that station with its path lit in gold.',
      '🎯 <strong>One box in Best repeater.</strong> Type a station\'s name, number or ALERT address, or a new site\'s '
        + 'latitude and longitude however you write it; it says what it has understood under the box. Pick a result and '
        + 'each hop to a base has its ground profile drawn small beside its figures — click one for the full chart.',
      '📍 <strong>Pins on a drawn line\'s ground profile.</strong> Draw a line with corners and its profile marks the start '
        + '(A), the end (B) and every change of direction (1, 2, 3…), each with its distance along and ground height; the '
        + 'same letters and numbers sit on the line\'s corners on the map.',
      '🌊 <strong>Flood history on the station card.</strong> The Flood tab now lists the largest floods on the Bureau\'s '
        + 'record for the gauge — date, height, class and AHD level where known — with the station\'s ground height beside '
        + 'them. In the digital twin, the flood-level scale now marks the station\'s ground and the foot of its instruments.',
      '💬 <strong>Hover notes on or off.</strong> A small button under ↺ on the Stations map turns off everything that pops '
        + 'up under the pointer — the property and tenure note, road, river and bridge names, station and path labels — '
        + 'and remembers your choice.',
      '🧊 <strong>The digital twin offer stays off when you untick it.</strong> Picking a map view no longer ticks '
        + '<em>Offer the digital twin at close zoom</em> again; only the box in Layers changes it.',
      '🧹 <strong>Clear the selection clears everything.</strong> It now also disarms any pick waiting for a click, puts '
        + 'the Magnifier away, and takes every tool\'s ring off the side panel\'s strip.',
      '⛰️ <strong>3-D stays on until you leave it.</strong> Pressing 3-D view again only hides or shows its settings; '
        + '<strong>Leave 3-D</strong>, now edged in red, is the way out. A button in the strip is gold while its pane is '
        + 'open, and a tool with something still on behind another pane wears a gold ring.',
      '📡 <strong>Base stations by name in the Message Log.</strong> For signed-in editors, <em>More filters</em> has a '
        + '<strong>Base station</strong> filter listing each base by its name, and the Path column says the name too '
        + '(hover for the path as it is kept). In the radio link card, an end with a station picked now reads green.',
    ] },
    { n: 250, date: '2026-11-09', items: [
      '📻 <strong>Routes to a base check the channel too.</strong> 🎯 Best repeater and 🪜 Hops to base now go on from a '
        + 'repeater only to a repeater or base station that listens on a channel it sends on, as the map\'s backbone links do. '
        + 'Where a channel is not on record, the hop is still taken. The same rule now holds for scripts and AI agents using '
        + 'Flood-Net\'s data service.',
    ] },
    { n: 249, date: '2026-11-09', items: [
      '📈 <strong>Fade margins for proposed sites.</strong> Open a path to a place 🗼 Repeater sites, 🚚 Relocate station or '
        + '🎯 Best repeater has proposed (a picture under its table, a ↗, or <em>Profile the worst path</em>) and the elevation '
        + 'profile and the link budget now work out its fade margin with the radio that finder assumed there, the same figure '
        + 'the finder showed. It used to say <em>not computed</em>, because the place is not a station yet. The radio is named on '
        + 'the card, and you can type your own figures over it.',
    ] },
    { n: 248, date: '2026-11-09', items: [
      '📻 <strong>Repeater links check the channel too.</strong> A repeater now only passes to another that listens on a '
        + 'channel it sends on, as well as when the pass ranges say so. About forty links between repeaters that cannot hear '
        + 'each other have gone from the map, and about sixty that work only one way now show one-way arrows. Links to a base '
        + 'station on a channel it is not on record as listening on have gone too. Where a channel is not on record, the link '
        + 'stays. Point at a backbone link, or open it, to see which way it runs and why. 🚚 Relocate station uses the same rule.',
    ] },
    { n: 247, date: '2026-11-09', items: [
      '🗼 <strong>Every path, drawn small.</strong> Pick a result in 🗼 Repeater sites or 🚚 Relocate station and, under '
        + 'its table, <em>Ground profiles</em> shows the ground under each of its paths — the line of sight, the Fresnel zone '
        + 'and, in red, anything in the way, the must-reach paths too. Click one to open that path\'s full elevation profile over the map; close it and '
        + 'you are back on the list.',
      '🗂️ <strong>Results told apart.</strong> In those two lists and 🎯 Best repeater, each result is now a card with an '
        + 'edge round it and its number on a shaded band, so it is plain where #1 ends and #2 begins.',
    ] },
    { n: 246, date: '2026-11-09', items: [
      '🗼 <strong>A new hilltop that can pass the readings on.</strong> 🗼 Repeater sites has a <em>Must reach</em> list: the '
        + 'repeaters and base stations the new mast has to get its readings on to. For a repeater that is moving it fills '
        + 'itself from the network\'s pass ranges and channels — only those within the map\'s Max TX distance, so a far-off '
        + 'repeater with its pass ranges left wide open is not on it — and 🚚 Relocate station\'s <em>Find a new hilltop</em> '
        + 'brings the ways on you had ticked there. A hill that reaches more of the list always ranks above one that reaches '
        + 'fewer, and each result lists the paths on under their own heading, in the CSV and the Google Earth file too.',
      '📏 <strong>Distances in the lists.</strong> Every station in 🗼 Repeater sites\' two lists shows how far away it is — '
        + 'from the repeater being moved, or the middle of the sites — so one a long way off stands out.',
    ] },
    { n: 245, date: '2026-11-09', items: [
      '➤ <strong>Repeater-to-repeater arrows go by the pass ranges.</strong> Two repeaters whose pass ranges share any '
        + 'address still show arrows both ways. Where only one repeater\'s own addresses are in the other\'s pass ranges, the '
        + 'link now runs one way, up to the other — in the arrows, in Flow and in Tails — and the few such links that were '
        + 'missing from the map (Bellthorpe Gap Rd\'s, for one) are drawn. 🚚 Relocate station lists a repeater\'s paths by '
        + 'the same rule.',
    ] },
    { n: 244, date: '2026-11-09', items: [
      '🛣️ <strong>Roads in 3-D.</strong> With the Satellite base map, the ⛰️ 3-D view now has the roads and place names on '
        + 'it that the flat map lays over the photo — and the Dark and Light base maps keep their names in 3-D too.',
      '🚚 <strong>Move a repeater.</strong> 🚚 Relocate station now takes a repeater as well. <em>Use the selected station</em> '
        + 'takes whichever station you have picked — its card, its row in the list, or its pin — and a repeater brings its '
        + 'pass ranges, the frequency it listens on, and its paths both ways — up to it from every station and repeater whose '
        + 'readings it takes, and on from it to the repeaters and base stations its own readings go to — each ticked as a path '
        + 'the new spot has to keep. Two repeaters that carry each other\'s readings are listed both ways. For a move further than 2 km, <em>Find a new hilltop for '
        + 'what it carries</em> hands the same stations to 🗼 Repeater sites, which also has <em>Add what the selected '
        + 'repeater carries</em> of its own. 🎯 Best repeater takes the selected station the same way.',
      '🫧 <strong>Point at a bubble of stations</strong> and their radio paths light up, the way pointing at a single pin does '
        + '— in <em>Radio paths</em>, <em>Overview</em> and the other views that draw paths faint or one at a time. The note on '
        + 'a bubble is readable again, too: it had squeezed to a word a line.',
    ] },
    { n: 243, date: '2026-11-09', items: [
      '📶 <strong>Links on every station\'s card</strong>, not just field stations\'. A repeater\'s <strong>Radio</strong> tab now '
        + 'lists its links up the network too, each with its fade margin: the repeaters that carry its own readings, the ones '
        + 'that relay it on toward a base station, and the base stations in range that listen on its channel. Only the way up, '
        + 'never back down to what it hears. A base station\'s card says it has none, since it is where the readings come in.',
    ] },
    { n: 242, date: '2026-11-08', items: [
      '🗂️ <strong>Views and the map controls, told apart.</strong> In 🗺️ Layers, Views is now a card of its own in '
        + 'indigo, and the layers and switches under it are another, <em>Map layers &amp; controls</em>, in slate. A view\'s '
        + 'quick settings now sit under the whole list of views rather than inside it, so the list keeps its shape when '
        + 'you pick one.',
    ] },
    { n: 241, date: '2026-11-08', items: [
      '🌳 <strong>Trees and buildings in the digital twin.</strong> The twin\'s ground now has the trees and buildings round '
        + 'the station standing on it, as the ⛰️ 3-D view has: tree heights from Meta and WRI\'s satellite canopy map, the '
        + 'State\'s laser-measured buildings where Queensland has surveyed, and Overture Maps\' everywhere else. A switch in '
        + 'the twin\'s Scene settings hides them, and the 3-D model you can download carries them too.',
      '⛰️ <strong>Links open the 3-D view too.</strong> A link from 🔗 Share made while the 3-D view is up opens it the '
        + 'same way for whoever you send it to, tilted and turned as you had it.',
      '👆 <strong>Tap the land.</strong> On a phone or tablet, tap the land in the property views for the same label a '
        + 'resting mouse gets.',
      '🏡 <strong>What land is under the mouse.</strong> In <em>Property &amp; easements</em> and <em>Land &amp; tenure</em>, '
        + 'rest the mouse on the land: a label gives the lot on plan, its area and tenure, the easement under it and the '
        + 'street address — or, with the tenure colours on, who holds that kind of land and what it is used for.',
    ] },
    { n: 240, date: '2026-11-08', items: [
      '✨ <strong>Flow in 3-D.</strong> With <em>Flow</em> chosen in 🗺️ Layers › Views, the ⛰️ 3-D view now moves too: '
        + 'white dashes run along the radio paths from each station to its repeater, and warm-white pulses run along the '
        + 'amber backbone towards the base, as on the flat map. They stand still while Presenting or paused. Under '
        + '<em>Tails</em>, the 3-D view shows the paths faint.',
      '🏘️ <strong>Buildings everywhere in 3-D.</strong> Outside the towns the State has surveyed, the 3-D view now stands '
        + 'up the buildings from Overture Maps (OpenStreetMap\'s and Microsoft\'s outlines). Their heights are mostly '
        + 'estimates from photos, so none is drawn lower than 3 m.',
      '🔗 <strong>Share sends the view too.</strong> A link from 🔗 Share — or copied from the address bar — now opens '
        + 'the Stations map drawn the way you see it: the view or your own mix of switches, the open station\'s card and the '
        + 'repeater you have picked out. Whoever opens it gets a note, and ↶ Put the map back to undo it.',
      '🕸️ <strong>Views switch the backbone off.</strong> Only <em>Overview</em> and <em>Backbone</em> show the backbone '
        + 'paths now. Site visit, Radio paths, Weak links and Live traffic switch them off, so their own drawing is what '
        + 'you see.',
      '🔎 <strong>Find a view or a control.</strong> The search box in 🗺️ Layers is now at the very top, above '
        + 'Views, and finds views too: type <em>flood</em> for the Flood views, or <em>balance</em> to go straight to '
        + 'that setting.',
      '🎨 <strong>Flow for everybody.</strong> The Classic look now starts the Stations map\'s paths as Flow too, unless '
        + 'you have chosen otherwise in 🗺️ Layers › Views.',
      '🕸️ <strong>Fewer backbone lines with Best path.</strong> With <em>Best path</em> chosen, each repeater now keeps '
        + 'only its one backbone path on the best way to a base, so the map is no longer a web of amber. Point at a '
        + 'repeater to see its other backbone paths, dashed.',
    ] },
    { n: 239, date: '2026-11-08', items: [
      '🌳 <strong>Trees and buildings in 3-D.</strong> Zoom in close in the ⛰️ 3-D view and the trees round you stand '
        + 'up from the ground, each as tall as Meta and WRI\'s canopy heights say — and in the Queensland towns the '
        + 'State has surveyed, every building stands to its measured roof height. A switch in the 3-D settings hides '
        + 'them. The tree heights come from satellite photos of 2010–2020, so newer clearing or growth is not in them.',
    ] },
    { n: 238, date: '2026-11-08', items: [
      '📽️ <strong>Presenting, for a screen shared on a call.</strong> Sharing the Stations map on Teams? Tick '
        + '<em>Presenting</em> at the top of 🗺️ Layers › Views. The moving dashes stand still, the 3-D view\'s rising '
        + 'water stops and the 3-D view does less work, so the call has less to send. A chip on the map says it is on '
        + 'and turns it off.',
    ] },
    { n: 237, date: '2026-11-08', items: [
      '⛰️ <strong>Repeater areas in 3-D.</strong> With <em>Areas</em> chosen under Which paths, the ⛰️ 3-D view now '
        + 'shows each repeater\'s area in its colour, lying on the hills and valleys, as the flat map does. The digital '
        + 'twin still shows all of a station\'s radio paths whichever way the map is drawing them.',
      '🔧 <strong>Smaller fixes to Views.</strong> Flow stops working the screen when there is nothing on it to move; '
        + '<em>Show what a failure strands</em> paints the hidden paths red too; zooming out with land tenure on no longer '
        + 'leaves the old property lines behind; and a few words now explain themselves when you point at them.',
    ] },
    { n: 236, date: '2026-11-07', items: [
      '🗺️ <strong>Views, laid out as a card for each group.</strong> In 🗺️ Layers, the views now sit under '
        + '<em>Everyone</em>, <em>Technicians</em>, <em>Flood</em> and <em>Property</em>, each with a small picture of '
        + 'what it shows. The view you pick opens to show what it turns on and three quick choices: which paths, how '
        + 'they are drawn, and the Balance. The rest is under <em>More drawing settings</em>.',
      '〰️ <strong>Flow is how the radio paths are drawn now.</strong> Dashes run along each path into its repeater, and '
        + 'the <strong>backbone</strong> glows amber with pulses running on to the base, so the paths every reading '
        + 'crosses stand out. Pick <em>Lines</em> in the quick choices for the plain lines; the Classic look keeps them. '
        + 'If your device asks for less motion, the dashes stand still until you press Play.',
    ] },
    { n: 235, date: '2026-11-07', items: [
      '⭕ <strong>The busy wheel in the top-right corner stays round on small phones.</strong> On a narrow touch screen '
        + 'such as an iPhone mini it was being stretched into an oval; it is a circle there now, as everywhere else.',
    ] },
    { n: 234, date: '2026-11-07', items: [
      '🗺️ <strong>Views: the Stations map set up for what you came to do, in one press.</strong> Open 🗺️ Layers and '
        + 'pick a view at the top: <em>Overview</em> or <em>Site visit</em> for everyone; <em>Radio paths</em>, '
        + '<em>Weak links</em>, <em>Backbone</em> or <em>Live traffic</em> for instrument technicians; <em>Rivers &amp; '
        + 'catchments</em> or <em>Rainfall</em> for flood forecasters; <em>Property &amp; easements</em> or <em>Land &amp; '
        + 'tenure</em> for property services. Each sets the stations, the radio paths and the layers for that job, and the '
        + 'base map where it matters. <em>Put the map back</em> undoes it, and <em>Keep this mix</em> saves your own map as a view of '
        + 'your own on this device.',
      '〰️ <strong>Fewer lines, and easier to read.</strong> Under <em>How the radio paths are drawn</em>: show only each '
        + 'field station\'s <em>best path</em> (point at a station for its others, dashed), bundle the long ones into '
        + 'trunks, or show each repeater\'s area as a colour instead of lines. Draw them as <em>Flow</em> — dashes '
        + 'running into each repeater, the repeaters taking turns, or the real readings as they arrive — or as '
        + '<em>Tails &amp; spotlight</em>, a short tail out of each end and the whole path round your pointer.',
      '🔆 <strong>Lines that stay readable on any map.</strong> <em>Auto-contrast</em> sets how strong the lines are '
        + 'from how many are on screen, and <em>Balance</em> greys the base map toward the network, or fades the lines '
        + 'toward the photo.',
      '🏡 <strong>Easements and land tenure.</strong> Under Property boundaries in Layers, two new switches: '
        + '<em>Easements, dashed</em> and <em>Land tenure (Qld)</em> — national parks, State forests, reserves, '
        + 'leases and State land, each a pale colour of its own.',
    ] },
    { n: 233, date: '2026-11-06', items: [
      '✎ <strong>Type your own figures straight into the radio link.</strong> In 〽️ Radio link, press any figure '
        + 'under TX or RX — TX power, line loss, antenna gain, antenna height, Rx sensitivity — or the frequency: a box '
        + 'comes up with that end\'s figures, the station\'s own under each, and the radiated power or required E field '
        + 'worked out as you type. <em>Use these figures</em> and the fade margin, the signal meters and the link budget '
        + 'all follow; a figure you typed is marked ✎, and <em>Back to its own figures</em> puts the station\'s back. '
        + 'They last until the page is reloaded and never change the station\'s record. On a phone the two figures '
        + 'on a row now sit one under the other instead of being squeezed.',
    ] },
    { n: 232, date: '2026-11-06', items: [
      '〽️ <strong>Path tools is now Radio link, and it looks like Radio Mobile\'s Radio Link window.</strong> Its top '
        + 'is the path and its fade margin in a dark band, Radio Mobile\'s three rows of figures, the elevation profile, '
        + 'the transmitter and the receiver with their signal meters, and the net, frequency and settings — the same '
        + 'layout 🗒️ Copy like RM copies. Drag the pane wider and the figures line up five to a row and the receiver '
        + 'moves beside the transmitter. Find another station at either end in the box under its name. Everything '
        + 'else — the working, the settings, what each word means — is further down, open to read.',
      '📄 <strong>Copy for a report</strong> (it was 📄 Copy a summary) now carries everything: the Radio Link window, '
        + 'then the two ends, the path, the model and its settings, the budget term by term, and what Flood-Net '
        + 'models next to Radio Mobile. 🗒️ <strong>Copy like RM</strong> is the old Copy compact. The old 📋 Copy for '
        + 'a report has gone. Both buttons stay at the top of the pane however far down you scroll.',
      '📍 <strong>Find a place waits for Enter when you type a coordinate.</strong> Typing one a key at a time used to '
        + 'drop a new pin at every pause; now the row says <em>press Enter to drop a pin here</em>. A pasted '
        + 'coordinate still goes straight there.',
    ] },
    { n: 231, date: '2026-11-06', items: [
      '📡 <strong>25 W transmitters.</strong> Field Station 25W is a radio system now, beside 1 W and 5 W: pick it '
        + 'under <em>Radio system</em> in the Repeater site finder and Polar radio coverage, and for a station in its '
        + 'editor — where <em>Radio system</em> is a list of the systems by name instead of a number to type.',
    ] },
    { n: 230, date: '2026-11-06', items: [
      '📋 <strong>Copy the Best repeater answer for a report.</strong> In 🎯 Best repeater, once it has found the '
        + 'best repeater, press <em>📋 Copy for a report</em> beside Save CSV: it copies the repeaters and bases the '
        + 'panel lists — the best eight, or all of them after Show all — as a table with every figure, the picked '
        + 'one\'s hops on to a base, how it was worked out and what the words mean. Paste it into Word or an email; '
        + 'pasted into a spreadsheet, the table lands in cells.',
    ] },
    { n: 229, date: '2026-11-06', items: [
      '📍 <strong>Drop a pin by tapping the map.</strong> In 📍 Find a place, press <em>Tap the map to drop pins</em>: '
        + 'every click on the map (a tap on a phone) leaves a numbered pin there, until you press it again, ✕ in the '
        + 'banner over the map, or Esc. It works in the 3-D view too. ↺ takes all the pins off, along with everything '
        + 'else it clears.',
    ] },
    { n: 228, date: '2026-11-06', items: [
      '📍 <strong>Find a place keeps every pin you drop, numbered.</strong> Each place you go to leaves a blue pin '
        + 'with a number on it, and the next place adds another instead of moving the last — so you can mark a few '
        + 'spots and talk about "pin 2" in a meeting. They are listed under the box, each with its ✕, stay over a '
        + 'reload on this device, and 📋 Copy the list puts them on the clipboard one to a line. They show in the '
        + '3-D view too, which they did not before.',
      '⛰️ <strong>The 3-D view\'s credits are in the line under the map</strong>, as the flat map\'s are, instead of '
        + 'a box over the middle of the map above the minimap. And the pink rings that floated in the sky past the '
        + 'horizon when you tilted the view — far-off stations\' outlines drawn without their pins — are gone.',
    ] },
    { n: 227, date: '2026-11-06', items: [
      'ℹ️ <strong>What is here now reads like a station card.</strong> Its answers sit in one column with a line '
        + 'between each, every section has a shaded heading (Where it is, Land, Road and bridge, Mobile coverage, '
        + 'Nearby), the wind region shows its A–D scale, and a long explanation folds behind a tap on its row (›).',
    ] },
    { n: 226, date: '2026-11-05', items: [
      '🛰️ <strong>The digital twin card no longer comes up by itself when you zoom in close.</strong> The '
        + '"High-resolution imagery here" / "Digital twin available" card across the top of the Stations map is now '
        + 'off for everybody until you turn it on: tick <em>Offer the digital twin at close zoom</em> in '
        + '🗺️ Map display. With it off, 🧊 Digital twin on a station\'s card still opens the twin.',
    ] },
    { n: 225, date: '2026-11-05', items: [
      '⟳ <strong>A little wheel in the top-right corner spins while something is happening.</strong> It comes up '
        + 'whenever Flood-Net is loading from the database or the web (blue), saving to it (green) or working something '
        + 'out on this device (amber), with a number on it when several things are going at once, and closes into a ✓ '
        + 'when it is done. Press it while it spins to see what it is doing.',
    ] },
    { n: 224, date: '2026-11-05', items: [
      '🔍 <strong>The magnifier keeps the pins now, small.</strong> Inside the glass each station is a small dot in its '
        + 'pin\'s colour, and its name, where the map shows one, is barely there — so you can see the ground under it '
        + 'and still tell which station it is. Lines and overlays are still left out. The glass is bigger too: 2 cm '
        + 'wider across.',
    ] },
    { n: 223, date: '2026-11-05', items: [
      '🗒️ <strong>Copy compact now copies a picture.</strong> On the elevation profile, it puts the Radio Link summary '
        + 'on the clipboard as one image, so it pastes into Teams, Word or an email looking exactly as it does here — '
        + 'nothing slides out of line. 📄 Copy a summary is still there when you want text and tables you can edit.',
    ] },
    { n: 222, date: '2026-11-05', items: [
      '🔍 <strong>A magnifier on the Stations map, to see what the pins are sitting on.</strong> Switch on '
        + '<strong>Magnifier</strong> under Tools in the right-hand rail, and a round glass follows the mouse, showing '
        + 'the map underneath closer up — the satellite or whichever base maps are ticked — with every pin, name, line '
        + 'and overlay left out. Shift + scroll makes it closer or further (2× to 16×); Esc puts it away. On a phone, '
        + 'drag the glass, or tap it to change how close.',
    ] },
    { n: 221, date: '2026-11-05', items: [
      '⭕ <strong>The 🎯 Best repeater ring is easier to see.</strong> The dashed ring round the site, showing how far '
        + 'the tool looked, is red now and twice as thick — the thin blue one was easy to lose over the satellite photos.',
      '🎯 <strong>Each repeater in the Best repeater list starts on a shaded band</strong> — its number and name — so '
        + 'you can see where one ends and the next begins. The one you picked is on a blue band.',
    ] },
    { n: 220, date: '2026-11-05', items: [
      '🌾 <strong>Pasture is treated like crops, and 🚚 Relocate station no longer sees trees in empty paddocks.</strong> '
        + 'Rangeland (grass and grazing country) on the elevation profile now stands at its own 1 m unless the tree-height '
        + 'map finds 10 m or more there — under that, the map was reading open grass as a few metres of trees. '
        + 'Relocate station now checks the land cover under every tree it counts the same way: round Jimbour '
        + 'Ck AL it had three quarters of the ground as trees, and now has a fifth, which is what the photo shows.',
    ] },
    { n: 219, date: '2026-11-05', items: [
      '🌾 <strong>Crops on the elevation profile stand at crop height again.</strong> The tree-height map reads a few '
        + 'metres over bare and planted paddocks — 4 to 8 m across a ploughed field — and the profile was standing every '
        + 'crop on that. Now a crop stands at its own height (2 m, in the cover table) unless the map finds something 10 m '
        + 'or taller there, which is a real tree — a creek line, a road\'s tree line — and is drawn and named as '
        + '<strong>Trees</strong>, not "16 m crops". ℹ️ What’s here gives the same height.',
    ] },
    { n: 218, date: '2026-11-05', items: [
      '⏎ <strong>Drawing a line, the red banner now says how to end it:</strong> click each corner, then press Enter to '
        + 'finish the line. The same goes for a site feature\'s line.',
    ] },
    { n: 217, date: '2026-11-05', items: [
      '🏷️ <strong>Station names on one spot hang one under the other.</strong> Where two or three stations share a '
        + 'point on the Stations map — Jimbour Ck AL and Macalister Bell Rd Jimbour Ck AL, say — their names used to sit '
        + 'on top of each other, the longest hiding the rest. Now they hang in a column under the pin, and a name that '
        + 'would cover a neighbour’s steps down under it instead.',
    ] },
    { n: 216, date: '2026-11-05', items: [
      '🟥 <strong>The map\'s mode banner is red now, and the map is framed in red while a mode is on.</strong> The first '
        + 'one was grey and easy to miss over the satellite photos. It pulses twice as a mode starts (not if your device '
        + 'is set to reduce motion); ✕ or Escape still leaves.',
    ] },
    { n: 215, date: '2026-11-05', items: [
      '🏷️ <strong>The Stations map says when it is in a mode.</strong> While a click on the map does something other '
        + 'than open a station — a ✏️ draw tool, moving a pin, site features, the link budget picking its ends, '
        + 'ℹ️ What’s here, the 🎯 Best repeater pick or choosing where a drive starts — a banner under the zoom buttons '
        + 'names it and says what a click does now. ✕ on it, or Escape, leaves the mode. What’s here and the Best '
        + 'repeater pick now leave on Escape too.',
    ] },
    { n: 214, date: '2026-11-05', items: [
      '🗂️ <strong>The station card\'s rows are one line each.</strong> On every tab the label sits in a column of its own and '
        + 'the answer beside it, starting at the same place on every row, with a line between rows. A long explanation is '
        + 'folded away: tap the row, or its ›, to read it. Each section\'s heading is on a shaded band across the card, the '
        + 'corrosivity and the wind region have a small scale with the station\'s place lit, and the carrier fingerprint\'s '
        + '“like the rest” and “steady” are green tags. The Radio tab\'s Links bars are as they were.',
    ] },
    { n: 213, date: '2026-11-05', items: [
      '🔍 <strong>Picking a station now takes the map right in to it</strong> — from the station list, a search, a link, '
        + 'the 📍 list of stations you have looked at, or another tab. It lands at street level, about two kilometres across, instead of '
        + 'fifty: the closest every base map still draws sharp. The minimap in the bottom-right corner shows where it '
        + 'is in the region, and <strong>Zoom to it</strong> on the card still goes all the way in.',
    ] },
    { n: 212, date: '2026-11-05', items: [
      '<strong>🗒️ Copy compact</strong> is smaller again: the heading is one line, each of the figures at the top is one '
        + 'line with its label on the left and its value on the right, and the chart has nothing written over it — each '
        + 'end\'s ground height now sits beside its antenna height instead.',
    ] },
    { n: 211, date: '2026-11-05', items: [
      '📍 <strong>A station pin takes the click over anything drawn on top of it.</strong> The elevation profile\'s line '
        + 'along a link you pressed, or a line or circle drawn with ✏️, used to take every click meant for a pin under it '
        + '— both pins at the ends of a profile line could not be opened. Now a pin under the pointer always answers; the '
        + 'drawn shapes still take clicks everywhere else.',
    ] },
    { n: 210, date: '2026-11-05', items: [
      '🖱️ <strong>Station pins and links can be clicked again after a field station\'s card has been open.</strong> '
        + 'Since today\'s lines to the base stations that hear a station directly, opening such a card left a see-through '
        + 'layer over the whole Stations map: pins and links stopped answering and the map could only be panned until the '
        + 'page was reloaded. Fixed — no reload needed any more.',
    ] },
    { n: 209, date: '2026-11-05', items: [
      '🔁 <strong>The Repeaters tab\'s link profile runs on past both ends too.</strong> Press a link on the Repeaters map '
        + 'and its ground profile now shows a short, faded stretch of ground beyond each repeater or base station, the same '
        + 'as the elevation profile on the Stations map — so you can see what each end stands on.',
    ] },
    { n: 208, date: '2026-11-05', items: [
      '📡 <strong>Repeaters and base stations are modelled with a 4 m antenna</strong>, the height their radio system '
        + 'gives, instead of on an assumed 10 m mast — as Radio Mobile has them. Fade margins to and from them are lower, '
        + 'most by a few dB and some hilltop sites by much more. The <strong>Repeater &amp; base mast</strong> setting in '
        + 'the link budget\'s propagation settings still takes another height for a what-if.',
    ] },
    { n: 207, date: '2026-11-05', items: [
      '<strong>🗒️ Copy compact</strong>, a third copy button over the elevation profile\'s chart: the same Radio Link layout '
        + 'as 📄 Copy a summary at about half the height — every figure Radio Mobile\'s window shows, a shorter chart, the '
        + 'transmitter and receiver side by side, the model settings on two lines and what Radio Mobile\'s Rx relative should '
        + 'read for the path. The notes and the key to the words are left out.',
    ] },
    { n: 206, date: '2026-11-05', items: [
      '📊 <strong>A tidier Radio tab.</strong> On a station\'s card, <strong>Radio</strong> now opens with a two-line summary: '
        + 'its best link, and any channel it was heard on that nothing explains. Under it, <em>Assumed TX</em>, <em>Links</em>, '
        + '<em>Heard on</em> and <em>Protocol</em> each have a heading, and everything lines up on the left. Every link gets a '
        + 'bar of its fade margin on one scale, shaded Poor, Marginal and Good, so the strong one stands out at a glance; the '
        + 'base stations too weak to hear it fold away behind a count, and <em>What the words mean</em> at the foot explains the rest.',
    ] },
    { n: 205, date: '2026-11-05', items: [
      '<strong>📄 Copy a summary</strong>, over the elevation profile\'s chart, now pastes the path laid out like '
        + '<strong>Radio Mobile\'s Radio Link window</strong>: the same three rows of figures over the chart — azimuth, '
        + 'Fresnel clearance, free-space and obstruction loss, path loss, E field, Rx level and Rx relative — then the '
        + 'transmitter and the receiver side by side with their signal meters, power, EIRP and ERP, sensitivity and '
        + 'antenna heights, and the net and the frequency at the foot. Open the two side by side and read across, cell by cell.',
    ] },
    { n: 204, date: '2026-11-05', items: [
      '〽️ <strong>The elevation profile runs on past both ends.</strong> The chart now shows the ground for a short way '
        + 'beyond the transmitter and the receiver — 5% of the path each side, at least 250 m and at most 5 km — so you can '
        + 'see what each end stands on. It is drawn faded because it is only for looking at: no figure on the card uses it. '
        + 'Point at it for the height there.',
    ] },
    { n: 203, date: '2026-11-05', items: [
      '📶 <strong>Fade margins now measured from −110 dBm.</strong> The field stations\' receiver threshold — the weakest '
        + 'signal a burst is decoded at — is now −110 dBm across the board, the figure Radio Mobile runs use (it was −117). '
        + 'Every fade margin in the app reads <strong>7 dB less</strong> for the same path: the link budget card, the fade-margin '
        + 'map, the site finder and the <strong>Network Review</strong>. The margins saved on the map have been worked out again '
        + 'at the new figure.',
    ] },
    { n: 202, date: '2026-11-05', items: [
      '🌙 <strong>Moved a pin? Its fade margins catch up overnight.</strong> When a station\'s pin is moved, or its ground '
        + 'height, antenna or radio changes, the fade margins on its links go stale and the <strong>Stations</strong> map shows '
        + 'them in the plain link colour. Now they are worked out again and saved every night, so by the morning the map is '
        + 'coloured again, with nobody pressing Save.',
    ] },
    { n: 201, date: '2026-11-05', items: [
      '📶 <strong>Links</strong> on a field station\'s card (<strong>Radio</strong> tab, under <em>Assumed</em>): every '
        + 'repeater that carries it and every base station that hears it direct, each with its fade margin, the best first. '
        + 'Tap a name for the elevation profile and link budget of that path.',
      '🗺️ <strong>Direct to base on the map.</strong> While a field station\'s card is open, a dashed line runs to each base '
        + 'station in range that listens on its channel and can hear it with no repeater between — coloured by fade margin. '
        + 'Only for the station on the card, so the map stays readable.',
    ] },
    { n: 200, date: '2026-11-05', items: [
      '🇦🇺 <strong>Costs in Australian dollars.</strong> <em>Costs to date</em> on the <strong>Admin</strong> dashboard and '
        + '<strong>Running costs</strong> below it now show A$, the way the card statement does: each US$ bill at the '
        + 'Reserve Bank\'s exchange rate for the month it was paid, with the 3% card fee for a payment in another currency '
        + 'on top. The bill\'s own US$ figure sits under each one, and <em>The exchange rates behind the A$ figures</em> '
        + 'lists every month\'s rate.',
    ] },
    { n: 199, date: '2026-11-05', items: [
      '🧂 <strong>Corrosivity</strong> on a Queensland station\'s card (<strong>Site</strong> tab, <strong>Site exposure — '
        + 'tides and soils</strong>): how corrosive the air is to steel, as AS 4312\'s grade — C2 to CX, from how far the '
        + 'site is from a surf beach and from any other shore — and <strong>OTE\'s category</strong> for the station\'s tower, '
        + 'enclosure and orifice run, saying where OTE is stricter than the standard. The same categories the SoRT Scope '
        + 'Builder uses.',
    ] },
    { n: 198, date: '2026-11-05', items: [
      '💵 <strong>Costs to date</strong>, for administrators, at the top of the <strong>Admin</strong> tab\'s dashboard: '
        + 'everything paid for Flood-Net so far, with what it costs a month under it. <strong>Running costs</strong> below '
        + 'now has a <em>To date</em> column, and the date each service started.',
      '👆 <strong>Every tile on the dashboard opens its detail.</strong> Tap <em>Costs to date</em>, <em>Visitors today</em>, '
        + '<em>Database size</em> or any other tile and the page goes straight to the panel below with the full picture. '
        + 'No more scrolling to find it.',
    ] },
    { n: 197, date: '2026-11-04', items: [
      '🎬 <strong>A how-to on finding a station</strong>: <em>Find a station and read its card</em> is on the '
        + '<strong>Videos</strong> tab, about a minute long. Press <strong>▶ Show me on the app</strong> under it to be '
        + 'walked through the search and a station\'s card on the real thing.',
    ] },
    { n: 196, date: '2026-11-04', items: [
      '💵 <strong>Running costs</strong>, for administrators, on the <strong>Admin</strong> tab: every paid service '
        + 'Flood-Net runs on — Supabase, ElevenLabs, Fly.io, the domain, the Anthropic key, Cloudflare, Resend and the rest — '
        + 'with its plan, what it likely costs a month, how sure that figure is, and what would make it cost more. '
        + 'A service\'s name opens its billing page.',
    ] },
    { n: 195, date: '2026-11-04', items: [
      '🗂️ <strong>The station card, tidied into groups.</strong> A station\'s card on the <strong>Stations</strong> map now '
        + 'opens on an <em>Overview</em> — who owns it, its health and its data — with a tab for each of the rest: '
        + '<em>Flood</em>, <em>Radio</em>, <em>Site</em> (the land, road, mobile coverage and ground) and, for editors, '
        + '<em>Kit</em> (the logger, equipment and history). Field data, Zoom, Directions and <em>All actions</em> stay along '
        + 'the bottom. Prefer one thing at a time? <em>List</em>, beside the search box, shows a summary and opens each group '
        + 'as a page of its own; the card remembers which you chose.',
      '🔎 <strong>Search a station\'s card.</strong> Type in the box at the top of the card — <em>battery</em>, '
        + '<em>gauge zero</em>, <em>Telstra</em>, an address — and it shows every group the word is in, only the rows that '
        + 'hold it, marked, with how many and where. Escape clears it.',
    ] },
    { n: 194, date: '2026-11-04', items: [
      '📡 The <strong>elevation profile</strong> and <strong>radio path</strong> cards now lead with the fade margin — '
        + '<em>Good</em>, <em>Marginal</em> or <em>Poor</em>, which says whether the link works — and say the line of sight '
        + 'under it. The middle line-of-sight word is now <em>Partly clear</em> instead of <em>Marginal</em>: ground or trees '
        + 'inside the Fresnel zone but under the line of sight, as on most long VHF paths, and already counted in the path loss. '
        + 'It no longer shows as a warning over a healthy margin. The site finder, relocation and best-repeater tables use the same words.',
    ] },
    { n: 193, date: '2026-11-04', items: [
      '🪜 <strong>Hops to base</strong>, on the station card: press <em>Show hops to base</em> and the Stations map lights '
        + 'the way that station\'s readings travel — each repeater they pass through and the base stations they end at — and '
        + 'fades everything else. A hop is green where something received says the readings took it (a repeater heard relaying '
        + 'the station in the last week, or, for editors, a base station\'s receiver hearing it in the last 12 hours), blue and '
        + 'dashed where only the pass ranges and backbone paths say so, and red and dotted where a repeater that carries its '
        + 'address was heard bringing it in another way. Each route is listed hop by hop with the cards; press one to pick it '
        + 'out on the map.',
    ] },
    { n: 192, date: '2026-11-04', items: [
      '🔎 <strong>Did you mean …?</strong> now also speaks up when a name finds only one or two stations, and a '
        + 'better-known spelling sounds almost the same: <em>mckay</em> finds McKays Track, and offers Mackay beside it. '
        + 'A name spelt right, such as <em>Yeppoon</em>, is left alone.',
    ] },
    { n: 191, date: '2026-11-04', items: [
      '🎯 <strong>A station you go to lands where you can see it.</strong> Picking a station on the <strong>Stations</strong> '
        + 'tab — from the list, the trail of stations you have looked at, <em>What is here</em>, a link — now puts it in the '
        + 'middle of the map to the right of its card, rather than just clear of the card\'s edge (on a phone, in the middle '
        + 'of the map above the card). Widening or narrowing the card by its edge leaves the map where it is.',
    ] },
    { n: 190, date: '2026-11-04', items: [
      '🔎 <strong>Did you mean …?</strong> for station names. Type a name the way it sounds and, when nothing is spelt that '
        + 'way, Flood-Net offers the names that sound like it or are one slip of the fingers away: <em>jimpy</em> offers '
        + 'Gympie, <em>kabooltcher</em> Caboolture, <em>orgathella</em> Augathella. In Ctrl+K they are listed under '
        + '<em>Did you mean?</em>; under the Stations card\'s search box, picking one puts the spelling in the box; and the '
        + 'station boxes in Map Generator, Link Budget, Field Photos, the field camera and ARRO Launcher list them too.',
    ] },
    { n: 189, date: '2026-11-04', items: [
      '📏 <strong>Benchmarks for SoRT</strong>, for editors: when SoRT\'s scope builder asks Flood-Net for a station\'s '
        + 'benchmarks, Flood-Net opens with a card that shows exactly which marks would go — each one\'s level and datum, its '
        + 'height on the gauge, what it is and where, and the comments — and <em>Send to SoRT</em> puts them in the SoRT tab '
        + 'that asked, for its scope and Word tables, and nowhere else. If that tab can\'t be reached (signing in can cut the '
        + 'link), <em>Copy for SoRT</em> copies them for its <em>Paste from Flood-Net</em> box.',
    ] },
    { n: 188, date: '2026-11-04', items: [
      '📍 <strong>The Bureau\'s benchmarks</strong>, for editors: a station\'s card on the <strong>Stations</strong> map '
        + 'now lists the marks its gauge is levelled from, as the Bureau\'s database holds them — 777 at 519 stations, each '
        + 'with its level and datum, what it is and exactly where, the office\'s comments, and what it reads on the gauge. '
        + 'On 📏 <strong>Level Survey</strong>, the <em>Datum</em> step lists the same marks, and <em>Use</em> makes one '
        + 'your primary benchmark, its level and where it came from filled in.',
    ] },
    { n: 187, date: '2026-11-04', items: [
      '▶ <strong>Show me on the app</strong>, under a video on 🎬 <strong>Videos</strong>: the video played over Flood-Net '
        + 'itself. Each screenshot becomes the real tab, and each part lights up on the page as it is named, while a small '
        + 'guide card says it. It only opens tabs and stations — it never saves or changes anything — and ✋ <em>Try it '
        + 'yourself</em> puts the guide away so you can have a go.',
    ] },
    { n: 186, date: '2026-11-04', items: [
      '🎯 <strong>Best repeater</strong>, a new tool on the <strong>Stations</strong> map (in the side panel\'s strip, '
        + 'after 🚚 Relocate station): which repeater should a station talk to? Pick a station, or give a new site that is '
        + 'not set up yet — a lat, lon or <em>Pick on the map</em> — and it works out the fade margin to every repeater and '
        + 'base within 60 km, follows each repeater on to a base, and ranks them by the weaker hop, saying whether the best '
        + 'beats what carries the station now. A station\'s card has <em>Find the best repeater for it</em> under '
        + '<em>Repeaters listening</em>.',
    ] },
    { n: 185, date: '2026-11-04', items: [
      '🎬 <strong>Videos</strong>, under <em>Start here</em>: <strong>Welcome to Flood-Net</strong>, a two-minute tour with '
        + 'Graham and Turbo — the network, a station\'s card, how the network is each morning, the radio side, the field on a '
        + 'phone, and a quick run through everything else and where its data comes from. For a meeting room, ⛶ '
        + '<em>Full screen</em> fills the screen (a clicker moves a scene; Esc leaves), and 🔗 <em>Copy link</em> gives an '
        + 'address that opens it ready to play. ⤓ <em>Download MP4</em> saves it as an ordinary video for a laptop or a slide deck.',
    ] },
    { n: 184, date: '2026-11-03', items: [
      '📡 <strong>ACMA licence pins are hidden until you turn them on.</strong> The squares for the ACMA\'s licensed '
        + 'transmitters no longer cover the <strong>Stations</strong> map on every visit. To see them, open 🗺️ '
        + '<em>Layers</em> and tick <em>Show ACMA licensed transmitters</em> at the bottom; this device remembers your '
        + 'choice next time.',
    ] },
    { n: 183, date: '2026-11-03', items: [
      '🫧 <strong>Nearby pins are grouped into bubbles</strong> on the <strong>Stations</strong> map until you zoom in — each '
        + 'says how many stations are in it; press one to zoom in on them, and from zoom 12 every station has its own pin again. '
        + 'With <em>Colour pins by health</em> or ⏱️ <em>Latency</em> on, a bubble takes the colour of its <strong>worst</strong> '
        + 'station, their <strong>average</strong>, or a <strong>mix</strong> — a ring split by how many are in each colour; '
        + 'choose under 🗺️ Map display, where <em>Group nearby pins into bubbles</em> also turns them off. A message from a '
        + 'station in a bubble flashes the bubble. The station whose card is open, the map selection and a filter\'s matches '
        + 'always keep their own pins.',
      '⚡ The <strong>Stations</strong> tab is quicker again: opening it, zooming, and panning with a station\'s card open '
        + 'do less work on a busy laptop.',
    ] },
    { n: 182, date: '2026-11-03', items: [
      '🌧 <strong>A missed check is not a station unheard.</strong> When a station\'s rain tip or level change came in within '
        + 'half an hour of a check 🚦 <em>Station Health</em> missed, the station was on the air and only the check was lost. '
        + 'Pointing at that square on its check strip now says so, the context lens says <em>the check itself was lost</em>, '
        + 'a gauge tipping all night is no longer called <em>not heard</em> for those hours, and the 📺 bulletin counts it as heard.',
    ] },
    { n: 181, date: '2026-11-03', items: [
      '📡 <strong>Not heard, not silent.</strong> 🚦 <em>Station Health</em> now says a station is <em>not heard</em> '
        + '(<em>Not heard — missed its last 4 checks</em>, <em>… went unheard together</em>) instead of silent or gone quiet, '
        + 'because all it knows is what Flood-Net\'s receivers picked up: the station may still be reporting to the Bureau. '
        + 'What to do starts with <strong>Open in ARRO</strong> — if its reports are there, nobody needs to drive out. '
        + 'The station cards, the ⚖️ <em>Methodology</em> tab and the agent API say the same.',
    ] },
    { n: 180, date: '2026-11-03', items: [
      '📶 <strong>The station list is downloaded only when it has changed.</strong> A device that already has it now asks '
        + 'whether it is still current, and is told so in a moment instead of fetching the whole list again — about 900 KB '
        + 'saved on most visits, which is most of the wait on one bar of signal or a busy call.',
    ] },
    { n: 179, date: '2026-11-03', items: [
      '⚡ <strong>Quicker on a busy laptop.</strong> With a Teams call running, the <strong>Stations</strong> tab took ten '
        + 'seconds or more to open on some laptops; it now takes a few. The <strong>Repeaters</strong> and <strong>Repeater '
        + 'Delays</strong> tabs and a repeater\'s card no longer stop the page while the delay plan is worked out, and '
        + '<strong>ALERT IDs</strong> opens faster.',
      '📶 <strong>On a weak signal</strong>, a device that has opened Flood-Net before shows its saved station list after '
        + 'eight seconds instead of waiting for the whole download — the header says it is a <em>saved copy</em>, how old, '
        + 'and that the current list is on its way. If the current list turns out different, <strong>Use the newer '
        + 'list</strong> appears beside the station count. A datastore read that gets no answer for 30 seconds now says '
        + 'so, and can be tried again, instead of loading for ever.',
    ] },
    { n: 178, date: '2026-11-03', items: [
      '📊 <strong>Open in ARRO</strong> on 🚦 <em>Station Health</em>: a station opened there has a link to its page in ARRO, '
        + 'the Bureau\'s own record of what it sent. Station Health shows what Flood-Net\'s receivers heard, so a station '
        + 'quiet here may still be reporting — ARRO says whether it did. The 📺 <strong>Network Bulletin</strong> now says '
        + '<em>Flood-Net stopped hearing</em> rather than <em>went quiet</em>, and this morning\'s has been corrected: the '
        + 'Gold Coast stations behind Tallai were reporting all night.',
    ] },
    { n: 177, date: '2026-11-03', items: [
      '🏠 <strong>Street addresses</strong> in 📍 <em>Find a place</em>: type <em>12 Mary Street, Gympie</em> and the map goes '
        + 'to the house, with a blue pin on the property — or just a street, <em>Old Gympie Rd</em>. Queensland addresses '
        + 'come from the State\'s own address register; typed without the town (<em>12 Mary St</em>), it lists the towns that '
        + 'have one, nearest the map first. <strong>Route on map</strong> takes an address as its start too.',
    ] },
    { n: 176, date: '2026-11-03', items: [
      '👤 <strong>One person, one account.</strong> Somebody with two accounts — a personal address and a Bureau one, say — '
        + 'can be made one: an administrator presses <strong>Same person…</strong> on the Admin tab\'s users table, and '
        + 'everything the second account had (its teams, tasks, notes and devices) moves to the first. Its address stays on '
        + 'the account as a <em>second address</em>: it does not sign in, but adding the person to a team by it finds them, '
        + 'and under <strong>Your account</strong> they choose which address Flood-Net\'s emails go to.',
    ] },
    { n: 175, date: '2026-11-03', items: [
      '🏛️ <strong>Council areas</strong> on the <strong>Stations</strong> map: tick <em>Council areas (LGA boundaries)</em> in '
        + '🗺️ Layers, under <em>Overlay layers</em>, for every council\'s boundary across Australia, each named as you zoom in. '
        + '<em>Shade each council area</em> fills them with soft tints — no two neighbours alike — at the strength the slider sets.',
      '🔁 The <strong>Repeaters</strong> map\'s 🗺️ Layers now has overlays too: council areas (shaded or not), maintenance hubs, '
        + 'river catchments and ground height as colour, on the map and full screen. They are kept apart from the Stations map\'s.',
    ] },
    { n: 174, date: '2026-11-01', items: [
      '📡 One ALERT burst heard several ways — direct, through a repeater, through the ALERT2 network or at two base stations — '
        + 'is now <strong>one reading</strong>. Each copy used to arrive a second or so after the last and be kept as a reading of '
        + 'its own, so about one ALERT reading in seventeen was a copy. The <strong>Message Log</strong> shows such a reading as '
        + '<em>heard 2 times</em> or more, with every path it came by, and <strong>Station Health</strong> counts every receiver '
        + 'that heard it. Readings from before today keep their copies.',
    ] },
    { n: 173, date: '2026-11-01', items: [
      '📺 The <strong>Network Bulletin</strong> on Mondays is the week\'s: there is no daily that day, so the panel opens on the '
        + 'weekly. The daily runs Tuesday to Friday. The panel now opens on whichever bulletin is newest; pick <em>Daily</em> or '
        + '<em>Weekly</em> (the switches were <em>Today</em> and <em>This week</em>) and this device keeps your pick until a newer '
        + 'bulletin comes out.',
    ] },
    { n: 172, date: '2026-11-01', items: [
      '✅ <strong>Tasks</strong>, under <em>Network health</em>, for administrators and the people on a team: the jobs handed to a '
        + 'team, each at a station — who has it, how far it has got (open, in progress, waiting, done or cancelled), when it is due, '
        + 'and a thread of every change and note. The team moves its tasks on; administrators and the SoRT Forum hand tasks to any '
        + 'team, and a team\'s owners to their own. <strong>My teams</strong>, under the list, shows who is on your teams, and lets '
        + 'an owner add or take off members by the address of their Flood-Net account. A station\'s card lists its tasks still going. '
        + 'Administrators make the teams and name their owners on the Admin tab, under <em>Teams</em>. And the SoRT scope builder '
        + 'can hand a forum\'s jobs straight over: they open here to be checked, and nothing is made until somebody who hands out '
        + 'tasks presses Create. Nobody is emailed about a task yet.',
    ] },
    { n: 171, date: '2026-11-01', items: [
      '🔁 <strong>Repeaters</strong>: press a link on the map — or <strong>profile &amp; budget</strong> beside a linked repeater or '
        + 'base in an opened row — for the ground between its two ends and its <strong>link budget</strong>, under the map: the '
        + 'elevation profile with the line of sight and the Fresnel zone over it, whether the path is clear, and the fade margin '
        + 'each way it carries traffic — both ways between two repeaters, one way from a repeater to its base. The figures are the '
        + 'Stations map\'s own, so the margin here and there is one number; <strong>Open on the Stations map</strong> takes the same '
        + 'path to the full card, to change a figure or read the ground from LiDAR.',
    ] },
    { n: 170, date: '2026-11-01', items: [
      '🚘 <strong>Driving mode</strong>, on the panel of a 🛣️ <em>Route on map</em> once the route is worked out: <strong>🚘 Drive</strong> '
        + 'on a phone or a tablet follows the route as you drive it. The map fills the screen in 3-D, tilted and turning with the car, '
        + 'with the next turn and how far to it across the top — said out loud as it comes up — and the time to go and when you would '
        + 'arrive across the foot. The stations ahead are named over their pins with how far each is, and the one you are driving to is '
        + 'flagged 🏁. Leave the route while still on the road and it is worked out again from where you are; past the road, it says '
        + 'which way the station is. Drag the map to look round and ◎ goes back to the car; 🗺️ shows the rest of the route from overhead. '
        + '<strong>▶ Preview the drive</strong>, on any device, plays the same drive along the route sped up, without using where you are. '
        + 'With a route up, ⛰️ 3-D now drapes it on the ground too. Keep Flood-Net on screen while driving — a phone stops giving a page '
        + 'its position in the background — and remember the route knows nothing of floods: if it\'s flooded, forget it.',
    ] },
    { n: 169, date: '2026-10-31', items: [
      '🌧 <strong>Rain ahead</strong> in <em>Station Health</em>, under the map: where a weather model has rain coming in the next '
        + 'three days, and which stations there have a fault open — a battery sliding, checks going missing, a gauge not '
        + 'reporting — so they can be fixed before the rain arrives. <em>Get to these first</em> lists them, wettest and soonest '
        + 'first, with the model\'s week for each; a 🌧 chip marks those faults in <em>Needs attention</em>, and a blue disc marks '
        + 'the stations on the map. Stations with rain only later in the week are listed too, to plan a trip for. The rain is '
        + 'ECMWF\'s model through Open-Meteo, used only to rank the faults: it is not a forecast or a warning, and not the '
        + 'Bureau\'s — the card links to the Bureau\'s forecasts and warnings.',
    ] },
    { n: 168, date: '2026-10-31', items: [
      '📺 The <strong>Network Bulletin</strong> now looks for stations that go quiet at night and come back by day, night after '
        + 'night, and the repeater they share. It weighs that repeater by its own record: its own scheduled checks keeping the same '
        + 'hours, its own battery, the stations only it passes. When the evidence points there, it names the repeater as worth a look, '
        + 'and draws the group on a map with the repeater marked.',
    ] },
    { n: 167, date: '2026-10-31', items: [
      '📺 <strong>Network Weather</strong> is now the <strong>📺 Network Bulletin</strong>, and it speaks plainly: no more '
        + '"stormy", "fair" or "a low over Logan" for the state of the network. Flood-Net measures the real weather, so rain and '
        + 'rising rivers come into the bulletin only as themselves, when they bear on the stations or their sensors. The title card '
        + 'shows how the network is on a dial and in a word, from <em>All well</em> to <em>Widespread trouble</em>: point at the word '
        + 'for what it means, or see every level under <em>Read it instead</em>. The map shades the areas in trouble instead of '
        + 'drawing lows and highs. Bulletins issued before today keep the words they were said in.',
      'Nitto sits the bulletins out for now, until he has a voice of his own; the Know-It-All presents on Fridays.',
    ] },
    { n: 166, date: '2026-10-31', items: [
      '📺 <strong>Network Weather</strong> is a weekday bulletin now: a new one each morning, Monday to Friday, and none on Saturday '
        + 'or Sunday. Friday\'s stays up over the weekend without being called overdue, and signs off till Monday; the weekend is in '
        + 'Monday\'s <em>This week</em>.',
    ] },
    { n: 165, date: '2026-10-31', items: [
      '✅ <strong>Approve all</strong> in <em>Field Photos → Review</em>: an administrator approves the equipment suggestions '
        + 'waiting in one go — all of them, one station\'s, or only those the reader was at least 50, 70 or 90% sure of. Each goes on '
        + 'its station\'s register as the same unit where the register already has it, and alongside where it does not: nothing is '
        + 'retired. One that could be either of two units stays in the list for you, saying why.',
      '🔧 <strong>A photo showing less no longer retires a unit.</strong> Approving a suggestion that shows only a unit\'s make — '
        + '<em>Kisters</em>, where the register knows the Kisters WL3100 by its serial — now keeps the unit and adds the photo to it, '
        + 'instead of taking it for a replacement. An <em>Other</em> never replaces another <em>Other</em>. The five units retired '
        + 'that way on 31 October are put right: four were one unit recorded twice, now one unit with all it was known by, and the '
        + 'fifth, a battery filed as <em>Other</em>, is back on its register.',
    ] },
    { n: 164, date: '2026-10-30', items: [
      '⏱️ <strong>Activity only</strong>, in Latency\'s <em>Messages landing</em> on the Stations map. Tick it and the map goes '
        + 'down to its base map: every pin, line and layer is hidden, and a station shows only when a message from it has just '
        + 'landed — with the repeater and the base station that carried it — fading away to nothing with its glow, a minute '
        + 'later. Ticking it turns <em>Animate messages on the map</em> on if it was off.',
      '⏱️ <strong>Replay</strong>, in the same card: play the last <em>1 h</em>, <em>24 h</em> or <em>7 days</em> of messages '
        + 'again on the map, faster. ▶ and ⏸ play and pause it (paused, the map holds still), ■ goes back to the messages '
        + 'landing now, <em>−</em> and <em>+</em> change the speed — from as it happened up to 4 hours of the log a second — and '
        + 'the bar under them takes it to any moment. With <em>Activity only</em> ticked it is the network\'s traffic alone, '
        + 'over the base map.',
    ] },
    { n: 163, date: '2026-10-30', items: [
      '🔁 <strong>Repeaters</strong>: <strong>Pass ranges (heard)</strong> now fills by itself as the tab opens, for everybody. The server '
        + 'works out every hour which addresses each repeater was heard relaying over the last week, so the tab reads one small list '
        + 'instead of a week of receptions — no button, no minute\'s wait.',
      'The delay is two columns now. <strong>Delay (actual)</strong> is the delay recorded on the station or, where none is, '
        + '<strong>measured</strong> on the air: how long after a station\'s own burst the same base station hears the repeater\'s copy '
        + '(its <em>turnaround</em>), less the frame and the time its transmitter takes to come up. <strong>Delay (planned)</strong> is '
        + 'Repeater Delays\' plan, marked <em>change</em> where it differs. Open a row for all three figures.',
      'The map is half as tall again, <strong>zooms with the mouse wheel</strong>, and <strong>⛶ Full screen</strong> opens it over the '
        + 'whole window (Esc closes it).',
    ] },
    { n: 162, date: '2026-10-30', items: [
      '⚖️ <strong>Methodology, in Network health.</strong> A new tab that explains how the network is judged: what Station Health, '
        + 'Bit-Flip Sources and the Backbone look for, the data each reads, and the rule each decides by, with its numbers. Bit flips '
        + 'in depth — how a corrupted copy or a ghost is caught, why we know a pair a bit or two apart is a flip and not chance, and '
        + 'how it is put down to a repeater by pass range and by its carrier. Every special word explains itself on hover, and in a '
        + 'list at the end.',
    ] },
    { n: 161, date: '2026-10-30', items: [
      '📡 <strong>Legacy ALERT or ALERT2, on the Stations map.</strong> ⏱️ Latency &amp; signal\'s <em>Colour by</em> row has a fifth '
        + 'choice, <strong>Protocol</strong>: each pin coloured by how its readings reached Flood-Net over the last 24 h (or 3 or 7 days). '
        + 'Orange is <em>legacy ALERT</em>; purple is <em>ALERT2</em>, which today means a legacy station that a concentrator repacks '
        + 'into ALERT2 on the way in; a pin split orange and purple came <em>both ways</em>; and a purple pin with a white dot is a '
        + 'station whose own radio sends ALERT2 (none yet). The pane counts each kind and lists the stations most on legacy first. '
        + 'While the pins are coloured by protocol, the station list under the map gets a <strong>Protocol</strong> column. Every '
        + 'station\'s card now has a <strong>Protocol</strong> line under <em>Heard on</em>, with how many readings came each way. '
        + 'Hover a word for what it means.',
    ] },
    { n: 160, date: '2026-10-30', items: [
      '🗺️ <strong>The minimap can be any size.</strong> Drag its top-left corner to make it bigger or smaller — or, with the '
        + 'corner focused, use the arrow keys. This device keeps the size; <em>Small</em>, <em>Medium</em> and <em>Large</em> in its '
        + '<strong>⚙</strong> still put it back to one of those.',
      '🗺️ <strong>Dragging the minimap shows where the map will go.</strong> The red outline now stays in the middle of the '
        + 'minimap while you drag — that is where the map\'s view will be when you let go — and a grey outline moves with the '
        + 'ground to show where the view is now.',
    ] },
    { n: 159, date: '2026-10-30', items: [
      '📸 <strong>A Field Camera photo is only filed once.</strong> If your phone also saved a Field Camera photo into its photo '
        + 'library, and that library is later added in <strong>Field Photos</strong> (from an iCloud zip, say, or a Dropbox or Google '
        + 'Drive folder), the copy is no longer filed a second time. It is listed as <em>Already in Flood-Net — the phone saved this '
        + 'Field Camera photo again</em>. Flood-Net knows it by the camera\'s name in the file, the second it was taken and where '
        + '(within 5 m). Two photos the camera took itself in the same second are still both kept.',
    ] },
    { n: 158, date: '2026-10-30', items: [
      '📟 <strong>Each station\'s logger, recorded.</strong> <em>Station details → Telemetry</em> has a <strong>Logger (LPU)</strong> '
        + 'section: the logger\'s type — ELPRO ERT-A2, Campbell CR300, CR310, CR350, CR1000 and the rest — its serial number, and the '
        + 'versions that matter for it: an ERT-A2\'s firmware, bootloader and radio firmware, a Campbell logger\'s OS version and program. '
        + 'A type not on the list is checked first: a slip such as <em>CR3OO</em> asks <em>did you mean the CR300?</em>, while a digit '
        + 'different, such as <em>CR320</em>, is never corrected for you — a CR300, a CR310 and a CR350 are three different loggers — and '
        + 'only then can an editor add it as a new type. The station card shows the logger too, and whether an ERT-A2 is at ELPRO\'s '
        + 'Release G.',
      '📷 <strong>A photo reader goes through the field photos every night</strong> and fills in what it can read — a version screen '
        + 'on a laptop, a logger\'s label — wherever nobody has. A value it filled is marked <em>📷 From a photo</em> until somebody ticks '
        + '<strong>Right</strong> or types the right one, and it never writes over what a person entered. The serial numbers it reads '
        + 'off radios, modems and regulators wait in <em>Field Photos → Review</em> for an administrator.',
    ] },
    { n: 157, date: '2026-10-30', items: [
      '📸 <strong>The Field Camera comes back after the phone takes it away.</strong> A call, the lock screen, another app or '
        + 'Safari\'s download prompt can take the camera from Flood-Net, and the picture used to stay black until the tab was left '
        + 'and opened again. Now the camera starts again by itself as soon as Flood-Net is back on the screen. If it will not come back, '
        + 'the picture says the camera stopped and gives you a <strong>Start the camera again</strong> button. Pressing the shutter while '
        + 'the camera has stopped restarts it instead of saving a black photo. On an iPhone or iPad, <em>Also save a copy of each photo</em> '
        + 'no longer opens Safari\'s download prompt after every photo. Each photo keeps a <strong>Save a copy</strong> button in '
        + '<em>On this device</em> until you press it.',
    ] },
    { n: 156, date: '2026-10-30', items: [
      'New under <strong>Stations &amp; networks</strong>: 🔁 <strong>Repeaters</strong> — the <em>By Repeater</em> card from ALERT IDs, '
        + 'grown into a tab. A <strong>map of the links</strong> between repeaters (and from each to the base stations in reach), with '
        + 'the link distance on a slider; then every repeater in a table you can <strong>sort by any heading</strong>: station number, '
        + 'network, channel, addresses, stations, links, its <strong>pass ranges set</strong> beside its <strong>pass ranges as '
        + 'heard</strong> — what the base stations hear it relaying on its own carrier — its <strong>carrier offset</strong> and its '
        + 'delay. <strong>Open a row</strong> to list every station it passes on, each a link to the Stations tab. '
        + '<strong>Open the full list</strong> at the foot of the card shows every row at once, and <strong>⤓ Export CSV</strong> '
        + 'saves what the filter leaves.',
    ] },
    { n: 155, date: '2026-10-30', items: [
      '🗺️ <strong>Show only some kinds of station.</strong> In 🗺️ Layers on the Stations map, <em>Stations &amp; links</em> now starts '
        + 'with <strong>Show these stations</strong>: a tick box each for <em>Field stations</em>, <em>Repeaters</em> and '
        + '<em>Base stations</em>, all ticked to begin with. Untick <em>Field stations</em> to see the repeaters and base stations '
        + 'on their own with the backbone between them, or untick the other two to see only field stations. A station that is two '
        + 'kinds counts as the one its pin\'s colour shows. The list and the filters are unchanged, and every station is back the '
        + 'next time the page opens.',
      'In the same panel, <strong>Arrows along the links</strong> is now in the links\' card with <em>Show radio paths</em> and '
        + '<em>Backbone links/paths</em>, and <strong>Signal bars beside the pins →</strong> under <em>Station pins</em> takes you '
        + 'to that switch in ⏱️ Latency &amp; signal.',
    ] },
    { n: 154, date: '2026-10-30', items: [
      '✏️ <strong>A card for the stations you select.</strong> Draw a circle or a rectangle in <strong>Draw &amp; measure</strong> on the '
        + 'Stations map and press <em>Select inside</em>: a <strong>Selected stations</strong> card now opens under Draw &amp; measure and '
        + 'stays there, instead of a count that disappeared after a few seconds. It says how many stations there are and of which kind, '
        + 'the lowest and highest of them, how many are reporting on time and which radio networks they are on. Below that it lists '
        + 'each one with its number, height, distance and bearing from the centre of your shape, and when it was last heard. Sort the '
        + 'list nearest first, A–Z or highest first, or press a role to list only those. Press a name to open the station; ✕ takes it '
        + 'out of the selection. <em>Zoom to these</em>, <em>Export CSV</em>, <em>Copy names</em> and <em>Clear</em> are on the card. '
        + 'Shift- or Ctrl-clicking a pin adds it to the same card.',
    ] },
    { n: 153, date: '2026-10-30', items: [
      '⏳ <strong>Repeater Delays says where each figure comes from.</strong> A short key under the settings marks each kind: '
        + '<em>on record</em> (in the station register), <em>assumed</em> (taken as given, such as the 300 ms lead-in), '
        + '<em>suggested</em> (what the plan asks for) and <em>predicted</em> (what those delays should give). Nothing on the page '
        + 'is measured. The table\'s <strong>Suggested delay</strong> column is the plan\'s suggestion, not what a repeater is set to. '
        + 'No repeater has its delay recorded yet. Once one does, its delay shows an <em>on record</em> pill and the plan keeps it.',
    ] },
    { n: 152, date: '2026-10-30', items: [
      '📶 <strong>SNR on the Stations map.</strong> ⏱️ Latency in the side panel is now <strong>⏱️ Latency &amp; signal</strong>. '
        + 'Its <em>Colour by</em> row has a fourth choice, <strong>SNR</strong>: each pin coloured by how strongly the base stations '
        + 'hear it — its signal over the receiver\'s noise, the same figure as the Message Log\'s SNR column, the median over the '
        + 'last 24 h (or 3 or 7 days). Green is <em>strong</em> (18 dB and over), then <em>fair</em> (12–18), <em>thin</em> (10–12) '
        + 'and red <em>marginal</em> (under 10 dB, close to the 8.5 dB where readings stop decoding). To see latency and signal '
        + '<strong>at once</strong>, tick <strong>Signal bars beside the pins</strong>: every pin gets a small phone-style signal '
        + 'icon at its right — four bars strong down to one marginal — while the pin itself stays coloured by Age, Delay or Checks '
        + '(or by health, or by role). Pick a station for its SNR tile, its SNR reading by reading and each receiver\'s SNR. '
        + 'Hover a word for what it means.',
    ] },
    { n: 151, date: '2026-10-30', items: [
      'In ⏱️ Latency\'s <strong>Messages landing</strong> on the Stations map, a new box under <em>Animate messages on the map</em>: '
        + '<strong>Animate along hidden links</strong>. Tick it and each message\'s pulse runs along its radio links even with '
        + '<em>Show radio paths</em> or <em>Backbone links/paths</em> turned off in 🗺️ Layers, so a dense network can keep its lines '
        + 'off the map and still watch each message travel. They are the links the map would draw, cut by the same length limit and filters.',
      'In 🗺️ Layers on the Stations map, <em>Show radio paths</em>, <em>Limit link/path length</em> and <em>Backbone links/paths</em> '
        + 'now share one card, and <strong>Link colour</strong> is a card under <em>Stations &amp; links</em> rather than a heading of its own.',
    ] },
    { n: 150, date: '2026-10-28', items: [
      '🛣️ <strong>Route on map</strong>, on a station card beside 🚗 Directions, for editors: the drive to the station drawn on '
        + 'the Stations map. It goes by road to where the station\'s mapped <em>access track</em> starts, then along the track to the '
        + 'gauge, with the distance, the time and the turns. A stretch no road or track reaches is dotted, and the panel says how '
        + 'long it is. The drive starts where your phone is. Without a position it starts from Pritchard Road, Virginia for a '
        + 'Brisbane-hub station, and for any other station it asks: where you are, the depot, a click on the map, or a town, a '
        + 'station or a coordinate typed in. <em>Change</em> picks another start. The roads are OpenStreetMap\'s, with a link on the '
        + 'panel to report a map error. 🚗 Directions is still the one for driving with voice guidance.',
    ] },
    { n: 149, date: '2026-10-28', items: [
      'In ⏱️ Latency\'s <strong>Messages landing</strong> on the Stations map, the pulse now says what is known of each hop. '
        + '<strong>Green</strong> is a hop the base stations\' receivers heard: an ALERT2 message names every hop it took, and a '
        + 'legacy ALERT burst\'s carrier names the transmitter the base station heard — the station itself, or the repeater that '
        + 'passed it on. <strong>Dashed blue</strong> is a hop assumed from the pass ranges, as every hop was before. A station '
        + 'heard direct lights only its own hop, and any link to a repeater that the same receiver can hear but did not hear pass '
        + 'the message on is lit <strong>dotted red</strong> for as long. The receivers\' copies are for editors: signed out, '
        + 'every hop is blue. The card keys the three colours.',
    ] },
    { n: 148, date: '2026-10-28', items: [
      '🚦 <strong>Station Health</strong> has a <strong>Repeaters</strong> card, under Receivers: each repeater the week\'s readings '
        + 'reach, with the stations heard behind it and how many of their checks got through, its own site\'s station and battery, and '
        + 'its radio as the base stations measure it — its signal, its carrier and the corrupted copies caught on it. Each gets a state '
        + '(off air, dropping out, corrupting, fading, power, site silent…) and a line on what the evidence points to; hover a word for '
        + 'what it means. <em>Export repeaters</em> saves it as a spreadsheet.',
      'Every card on Station Health with a table now has a <strong>find box</strong> — Needs attention, Check signals, Airtime, Bit flips, '
        + 'Receivers and Repeaters — and <strong>A station</strong> has a finder: type a name, number or owner and press a match, or Enter '
        + 'for the first.',
    ] },
    { n: 147, date: '2026-10-28', items: [
      'On the 📊 <strong>Plots</strong> and 🌡️ <strong>Field Data</strong> charts, every date along the bottom now has its day '
        + 'under it — MON, TUE and so on — and a heavier line marks where each week starts, at Monday midnight. Zoom out until the '
        + 'weeks crowd together and the lines switch to the start of each month, named along the top, then to the start of each '
        + 'year; the key under the chart says which is which. Day and hour labels now sit on local midnight and whole hours, and '
        + 'the reading you hover over says its day.',
    ] },
    { n: 146, date: '2026-10-28', items: [
      'The <strong>minimap</strong> now stays in the corner of the Stations map in ⛰️ <strong>3-D</strong>. It stays flat, '
        + 'follows the camera as you move, and outlines in red the ground the camera can see — a wedge that widens away from '
        + 'you when the view is tilted and turns as you turn. Click it or drag it to send the camera there. The zoom and compass '
        + 'buttons now sit just above it.',
    ] },
    { n: 145, date: '2026-10-28', items: [
      '<strong>📇 Capabilities</strong> is a line a capability now, and at its foot <strong>Where the data comes from</strong> '
        + 'lists every organisation Flood-Net draws on — the Bureau, ACMA, the Queensland Government, ELVIS, councils\' cameras, '
        + 'OpenStreetMap and more — how each arrives, live or copied, and Flood-Net\'s own records beside them. Press a source\'s '
        + 'count to see the capabilities that use it.',
    ] },
    { n: 144, date: '2026-10-28', items: [
      'In the <strong>💾 ERT-A2 Simulator</strong>\'s demos, every key press now shows. A key the unit answers — a menu letter, '
        + 'Enter, y — appears on its prompt, lit, with the option it picks lit too, and waits a moment before the screen moves on; '
        + 'a digit typed into a value lights as it goes in; and each key pops up as a keycap under PuTTY\'s window, pressed down, '
        + 'for a second and a half. The unit is redrawn from photographs of a real one: the ELPRO front panel as it sits in its case, '
        + 'with the stick and the laptop\'s lead coming straight out of their sockets towards you, as they do.',
    ] },
    { n: 143, date: '2026-10-28', items: [
      'A new tab under <strong>Start here</strong>: <strong>📇 Capabilities</strong> lists everything Flood-Net can do, a line each — '
        + 'the tools on every tab, every map layer and whose data it is, and what runs behind the scenes. Each name takes you to '
        + 'where it is done (a map layer opens the Layers panel at its own switch), a tag says when it is for admins only or '
        + 'editors, and a search box narrows the list as you type.',
    ] },
    { n: 142, date: '2026-10-28', items: [
      'On the Stations map in ⛰️ <strong>3-D</strong>, the radio paths and backbone paths can be seen again: they are drawn '
        + 'stronger and wider than on the flat map, over a white edge, so they read over the rising water and on tilted ground. '
        + '<strong>Link opacity</strong> still works there above 85 %.',
      '<strong>Line-of-sight sheets</strong> have some thickness now: from far off or straight overhead each one is a solid '
        + 'coloured band along its path instead of a flickering thread, a blocked stretch stays a red band, the station pins '
        + 'stand in front of them, and the pale wedges that sometimes joined one sheet to the next are gone.',
    ] },
    { n: 141, date: '2026-10-28', items: [
      'The Knowledge base\'s <strong>💾 A2 Firmware</strong> is now the <strong>💾 ERT-A2 Simulator</strong>, rebuilt from PuTTY logs '
        + 'of real units: its terminal is the A2\'s own console — the login, every menu with the unit\'s letters, the prompts holding '
        + 'their value, the firmware loads taking the USB link off-line. Two modes. <strong>Demo</strong> shows a job done: the firmware '
        + 'upgrade, or a setting changed from the menus — the station address, the update and paralysis times, the channel and power, '
        + 'a repeater and its delay, ALERT2, the log to a USB stick. <strong>Interactive</strong> hands you the console to explore: '
        + 'type, or tap a menu line; plug the stick in, press RESET, reconnect. The laptop is drawn as Windows, the terminal as PuTTY.',
    ] },
    { n: 140, date: '2026-10-28', items: [
      'On the maps, when the pointer is on more than one thing at once — a road, a river, a bridge — their names stand '
        + 'one above another instead of one on top of the other.',
    ] },
    { n: 139, date: '2026-10-28', items: [
      'Pins on the <strong>Stations</strong> map no longer pile on one another. Where a council\'s flood camera, a bridge, a survey '
        + 'mark and a gauge share a spot, they <strong>stand in a column</strong> — the gauge at the foot, the camera on top — '
        + 'joined by a short tick; a pin that only clipped its neighbour steps just clear of it, on a leg down to a dot on its own '
        + 'point. Hover or click a pin where you see it.',
    ] },
    { n: 138, date: '2026-10-28', items: [
      'The <strong>🔗 Pass Ranges</strong> tab is now called <strong>🔗 ALERT IDs</strong> — the same tab, in the same place under '
        + '<strong>Stations &amp; networks</strong>. Searching the nav for “pass ranges” still finds it.',
    ] },
    { n: 137, date: '2026-10-28', items: [
      'In <strong>ALERT IDs</strong>, the <strong>Address grid</strong> is as wide as its card, its squares as big as that allows.',
      'The grid and the <strong>All addresses</strong> wheel work together: press an address on either and it goes into the filter box '
        + 'at the top — marked on both, kept on the wheel, and the page filtered to it — and an address typed in the filter box is kept '
        + 'on both. They show the same hub or network, so changing <strong>Show</strong> on one changes the other, and a block or a gap '
        + 'kept on the wheel is outlined on the grid.',
      '<strong>Allocate an ALERT address</strong> starts folded away: press its heading to open it. An <em>Allocate</em> button on '
        + 'the wheel, the grid or the map opens it for you.',
    ] },
    { n: 136, date: '2026-10-28', items: [
      'On ⏳ <strong>Repeater Delays</strong>, rest the pointer on a heading, a chip or a figure with a dotted underline — '
        + '<em>Apart</em>, <em>Clear</em>, <em>Readings shared</em> — and it says what that word means there. '
        + '<em>What the words on this page mean</em>, near the foot of the page, lists them all for a phone.',
    ] },
    { n: 135, date: '2026-10-28', items: [
      'In <strong>Pass Ranges</strong>, the <strong>All addresses</strong> wheel is twice the size — as wide as its card — with a key '
        + 'over it saying what each of its three rings is: the <strong>outer ring</strong> each address and who holds it, the '
        + '<strong>middle ring</strong> how many repeaters pass each address on, and the <strong>inner bars</strong> how full each '
        + 'block of a hundred is — and what the outer two mean read together.',
      'Point at the wheel\'s outer two rings and it goes <strong>address by address</strong>: the callout names the station on it and '
        + 'draws its block of a hundred a cell an address. Press to keep one; under the wheel, press any address in that block, or '
        + 'use Shift and the arrow keys, to step one at a time.',
      'An address typed in the filter box is marked in amber on the wheel and the <strong>Address grid</strong>, with a ring round it '
        + 'that glows and fades and its number beside it on the wheel — and the address you look up on the grid is marked the same way.',
    ] },
    { n: 134, date: '2026-10-28', items: [
      'New under <strong>Stations &amp; networks</strong>: ⏳ <strong>Repeater Delays</strong> — what each repeater\'s delay '
        + 'should be, so repeaters relaying the same reading stop sending their copies on top of each other (the collisions '
        + 'that come out as flipped bits). Group by group for every repeater in Queensland and northern New South Wales, '
        + 'with how many collisions are left, what a delay longer than a second would clear, and a CSV to take to site.',
      '🗺️ <strong>Radio Path Maps</strong> and 🖨️ the <strong>Map Generator</strong> have a group of their own, '
        + '<strong>Printed maps</strong>, just below.',
    ] },
    { n: 133, date: '2026-10-28', items: [
      'Hover any radio path on the Stations map — a field link, a backbone path between repeaters, or one to a base '
        + 'station — and its label says whether it is <strong>backbone</strong>, which station transmits (TX) and which '
        + 'receives (RX), and the frequency. A repeater-to-repeater path lists both ways, and says so when the receiving '
        + 'repeater listens on a different channel. Backbone paths showed nothing on hover before.',
    ] },
    { n: 132, date: '2026-10-28', items: [
      'New in the Knowledge base: <strong>💾 A2 Firmware</strong> — ELPRO\'s ERT-A2 firmware upgrade, walked through. Pick the '
        + 'whole upgrade or just the host, the bootloader, the radio or its function image, and watch it done: the stick going in, '
        + 'RESET and TEST pressed and D1 to D4 lighting on the unit, the menus picked in the laptop\'s terminal, with a ring round '
        + 'whichever one your hands are on. Pause, step back and forward, or jump to any step. Paste a unit\'s '
        + '<strong>Show Firmware Version</strong> and it says which parts that unit needs — and makes a walkthrough of just those. '
        + 'Every step is written out below it, with a checklist to save.',
    ] },
    { n: 131, date: '2026-10-28', items: [
      'The cards over the map — a station\'s card, <strong>What is here</strong> and the ACMA licence card — can be made '
        + 'wider: drag the edge that faces the map (the small handle halfway down it). The card keeps its width on this '
        + 'device; double-click the edge to put it back.',
      'Scrollbars everywhere are slimmer, and drawn in the theme\'s own colours — no more grey bar with arrows on a '
        + 'dark card.',
    ] },
    { n: 130, date: '2026-10-28', items: [
      'The station card\'s <strong>Field data →</strong> is under <strong>Data</strong> too, beside '
        + '<strong>ARRO admin</strong>, as well as where it was under <strong>In Flood-Net</strong>.',
    ] },
    { n: 129, date: '2026-10-28', items: [
      'On a station\'s card, <strong>Plot with its neighbours</strong> is now <strong>Data</strong>, and the station\'s '
        + '<strong>ARRO admin</strong> pill has moved up into it from <strong>Records</strong>.',
      'Once <strong>Show the catchment on the map</strong> is on, the pill fills in and an <strong>×</strong> sits beside it — '
        + 'press it to take the catchment off the map again.',
    ] },
    { n: 128, date: '2026-10-27', items: [
      'The map\'s <strong>Legend</strong> is laid out like <strong>Layers</strong> now: a heading for the station pins, '
        + 'the links, the overlay layers and the ACMA licences, and each key in a box of its own. In both panels the '
        + 'boxes carry a soft shadow, so where one ends and the next begins is plainer still.',
    ] },
    { n: 127, date: '2026-10-27', items: [
      '<strong>🪛 Pinouts</strong> has the <strong>ERT-A2\'s internal DB9</strong>, with a crew\'s field finding: a logger such as a '
        + 'CR300 capturing from it gets nothing on a plain three-wire cable — <strong>DTR, RTS and RX must be held high</strong> (2.5 V '
        + 'is enough) for the ERT-A2 to send. Its hook-up to a CR300\'s terminals — data into C1, ground to G, the three held at 2.5 V '
        + 'from VX1 — is drawn wire by wire, and pins found in the field are marked as such.',
    ] },
    { n: 126, date: '2026-10-27', items: [
      '🕵️ <strong>Investigations</strong> is a tab now, in a new <strong>Network health</strong> group with '
        + '<strong>Station Health</strong> and <strong>Backbone</strong>, just under <strong>Data</strong>. Each write-up '
        + 'is a card that opens its two-page report.',
    ] },
    { n: 125, date: '2026-10-27', items: [
      'The map\'s <strong>Layers</strong> panel is easier to read: each section heading is a coloured band, and each '
        + 'control sits in a box of its own together with its sliders, choices and notes, so you can see where one '
        + 'ends and the next begins. The ACMA licences switch has its own heading at the bottom.',
    ] },
    { n: 124, date: '2026-10-27', items: [
      'New: <strong>Investigations</strong> — write-ups of strange data and what was behind it, two printed pages '
        + 'each, at <strong>floodwarning.net/investigations</strong> and linked from the help on <strong>Plots</strong> and '
        + '<strong>Bit-Flip Sources</strong>. The first explains the crosses climbing above Billaboo AL\'s rainfall line '
        + 'and Blackdown Tableland AL\'s odd-looking reset: copies of real readings damaged as they are relayed.',
    ] },
    { n: 123, date: '2026-10-27', items: [
      'The <strong>Stations</strong> map can paint the <strong>rain</strong> the network\'s own gauges have measured as a '
        + '<strong>heat map</strong> between them — switch on <strong>Rainfall heat map</strong> under <strong>Map display</strong>. '
        + 'Pick the window (the last hour to the last week, since 9 am, or the 24 hours to 9 am) and whether to show the rain '
        + 'fallen or its heaviest hour; slide its <strong>opacity</strong> and how far each gauge\'s figure spreads. Zoom in for '
        + 'each gauge\'s figure beside its station, see the five heaviest falls named, and press <strong>▶ Play the last 24 '
        + 'hours</strong> to watch the rain move hour by hour. Signed in or not.',
    ] },
    { n: 122, date: '2026-10-27', items: [
      'New in the Knowledge base: <strong>🪛 Pinouts</strong> — the connectors a site visit meets, drawn pin by pin with a table '
        + 'beside each: RS-232 on a DB9 (male and female) and a DB-25, the <strong>ELPRO ERT-A2</strong>\'s MIL connectors (pin for '
        + 'pin the old ERRTS canister\'s), the <strong>Campbell AL200X</strong>, the <strong>Maxon SD-125</strong> and Ritron radios, '
        + 'the <strong>Beam 9602N</strong> modem, the CR300\'s ports and terminals, the <strong>HS40</strong>\'s 4–20 mA and SDI-12 '
        + 'block, VE.Direct and blank MIL inserts. Press a pin to see what it does, turn the face over or show the plug that '
        + 'mates with it, buzz out a cable wire by wire, and check a 4–20 mA loop has the voltage. Each pinout says where it '
        + 'came from. It is in the <strong>Field</strong> view too.',
    ] },
    { n: 121, date: '2026-10-27', items: [
      'The <strong>🧪 Bit Bench</strong> opens on one section, <strong>A reading, bit by bit</strong>, in place of two. The frame '
        + 'is drawn the way <strong>ALERT Packets</strong> draws a message — four words side by side, each ten cells coloured by '
        + 'what they carry and named underneath — with a table of what each field comes to. Press an address or value bit to flip '
        + 'it and the bench says what a receiver would make of it: a reading filed under another station, or a value out by so '
        + 'much, in a frame that still passes. The number bench under it works on the frame\'s own address or value, so a bit '
        + 'flipped or shifted there moves in the frame too, ringed; point at any bit and it lights wherever else it is drawn.',
    ] },
    { n: 120, date: '2026-10-27', items: [
      'The <strong>Stations</strong> map draws the <strong>flood and road cameras councils publish</strong> on their disaster '
        + 'dashboards — 49 councils, Lockyer Valley\'s among them — and <strong>TMR\'s QLDTraffic flood cameras</strong>, about 600 '
        + 'in all, as dark tiles with a camera on them: a blue stripe for a flood camera, amber for a road camera. Press one for '
        + 'its latest picture and how old it is, with the council\'s dashboard a link away. A station\'s card names the cameras '
        + 'at or near it. For everybody, signed in or not, from zoom 8 — switch them off under <strong>Map display</strong>.',
    ] },
    { n: 119, date: '2026-10-27', items: [
      'The <strong>ARRO graph</strong> links — <strong>📈 ARRO this river</strong> and <strong>ARRO rain</strong>, the graph link in '
        + 'a station\'s details, and the Bit Flipper\'s — open as a graph of one sensor with the others added to it, the way ARRO\'s '
        + 'own links do, instead of a blank graph. The station you are on is the one the graph is opened from, and its week is '
        + 'on Brisbane\'s clock wherever you are.',
    ] },
    { n: 118, date: '2026-10-27', items: [
      'In <strong>🔗 Pass Ranges</strong>, the <strong>All addresses</strong> wheel, the <strong>Address grid</strong> and the '
        + '<strong>Address map</strong> are cards of their own now, under the Allocate card, instead of hiding behind buttons. '
        + '<strong>Address space</strong>, under them, keeps <em>Each repeater</em> and <em>Each radio network</em>. The wheel '
        + 'and the grid each have their own <em>Show</em>, so you can keep one on every hub together and the other on a hub.',
    ] },
    { n: 117, date: '2026-10-27', items: [
      'The <strong>All addresses</strong> wheel and the <strong>Address grid</strong> in Pass Ranges can show <strong>Every hub '
        + 'together</strong>: an address is in use when a station in any hub holds it, shaded by how many hubs reuse it, and '
        + 'free only when no hub\'s station does — so the gaps are the addresses nobody anywhere is on. Two stations count as '
        + 'held by two only inside one hub, and each repeater the callout names says its hub.',
    ] },
    { n: 116, date: '2026-10-27', items: [
      'On the <strong>Stations</strong> map, point at a pin and it says the station\'s name — at every zoom, not just once you are '
        + 'close enough for the names to be written on the map. In a stack of pins, the name follows the one you point at as they fan out.',
    ] },
    { n: 115, date: '2026-10-27', items: [
      '<strong>🔗 Pass Ranges → Address space</strong> has an <strong>All addresses</strong> wheel: every ALERT address of a hub, '
        + '1 at the top and clockwise to 8,191, a wedge a block of a hundred — each address in use, set aside or free, how many '
        + 'repeaters carry it, and how full each block is, so the gaps show as gaps. Point at a wedge and it names the repeaters '
        + 'that carry any of it; press it, or one of the <strong>biggest gaps</strong> listed under the wheel, to keep it, with '
        + 'a button to allocate there.',
    ] },
    { n: 114, date: '2026-10-27', items: [
      '<strong>🔗 Pass Ranges</strong> draws how full the ALERT addresses are, under <strong>Address space</strong>: '
        + '<strong>each repeater</strong>\'s pass ranges as Signal Routes draws them, every address in use, set aside or free; '
        + '<strong>each radio network</strong> with a lane a repeater, so you can see which repeater carries which block; an '
        + '<strong>address grid</strong> of a whole hub, a hundred to a row with how full each block is; and a <strong>map</strong> '
        + 'whose numbered circles are the free addresses a region has left, merging as you zoom out and breaking apart as you zoom in.',
      'A new <strong>Allocate an ALERT address</strong> card at the top of Pass Ranges suggests the free run that fits a new station '
        + 'and, for editors, sets it aside for everybody — so two people planning two sites cannot pick the same address. '
        + 'It works once the database has its migration (0084).',
    ] },
    { n: 113, date: '2026-10-27', items: [
      '<strong>Station Health</strong> no longer calls a battery <strong>critical</strong> on another station\'s reading: a frame '
        + 'from a station not yet in Flood-Net, heard with its address garbled into a station\'s battery address, is now set aside '
        + 'as a ghost. Thornton (School Rd) AL\'s 9.4 V was one — its battery reads 12.7–12.9 V at night.',
    ] },
    { n: 112, date: '2026-10-26', items: [
      'Plot a station\'s <strong>neighbours</strong> with it. Click a <strong>river</strong> on the Stations map and its callout '
        + 'has <strong>📈 ARRO this river</strong> — every river height gauge along it on one ARRO graph — and '
        + '<strong>📉 Flood-Net plot</strong>, the same gauges out of the Flood-Net datastore, a strip each, highest ground first, '
        + 'with the names of the stations each captures. A station\'s card has the same under <em>Plot with its neighbours</em>: '
        + 'its <strong>river</strong>, for a river height gauge, and the <strong>rain</strong> gauges around it, within a distance '
        + 'you set with the slider (25 km to start). The plot\'s <em>Open in Field Data</em> takes every gauge there.',
    ] },
    { n: 111, date: '2026-10-26', items: [
      '<strong>🗼 Backbone</strong> has moved into the <strong>Data</strong> group, beside Station Health, whose findings it ranks; '
        + '<strong>🛤️ Signal Routes</strong> has moved to <strong>Admin</strong>, beside Base Stations, to make room — a group holds six.',
      'The Backbone now reads each repeater\'s <strong>signal</strong> too: how far over the noise its own carrier reaches the base '
        + 'stations, drawn as a line against its usual on its timeline, and — short of the fading finding — a note when it is '
        + '<strong>weakening</strong> or heard with <strong>little margin</strong>. And when most of a repeater\'s corrupted copies '
        + 'arrive much weaker than the clean ones, it says that is more likely our receivers mishearing it than the repeater. '
        + 'The signal shows once the database has its migration (0083).',
    ] },
    { n: 110, date: '2026-10-26', items: [
      'Station Health\'s <strong>📺 Network Weather</strong> bulletin is a <strong>video player</strong> now: a big ▶ in the middle '
        + 'of the picture, and under it a <strong>seek bar</strong> split into the bulletin\'s scenes — point at one for its title, '
        + 'press or drag anywhere to go there — with ⏮ ⏯ ⏭, the sound and its volume, the time, and the <strong>playback speed</strong> '
        + '(½× to 2×, the voices keeping their pitch). Keys: space plays and pauses, ← → move a scene, M the sound, &lt; &gt; the speed. '
        + 'The speed and volume you pick are remembered on this device.',
    ] },
    { n: 109, date: '2026-10-26', items: [
      'Each transmitter\'s <strong>signal</strong> beside its carrier fingerprint, on its card on the Stations map and in its '
        + 'Station details: how far above the noise its <strong>own</strong> bursts arrive — never its repeater\'s relays of it — '
        + 'and how far that has moved against the 30 days before and over three months, with every base station\'s own steps '
        + 'taken out. A station <strong>fading</strong> (usually its antenna, cable or connectors) is a finding on its card, under '
        + 'Station Health\'s <em>Needs attention</em>, and in <strong>Transmitter frequency and signal</strong>\'s new '
        + '<em>Signal</em> view. Administrators see each receiver\'s own steps on the <strong>Base Stations</strong> tab, under '
        + '<em>Signal across what it hears</em>.',
    ] },
    { n: 108, date: '2026-10-26', items: [
      'New: <strong>🗼 Backbone</strong>, in the Admin group — the <strong>state of the backbone</strong>. Every repeater with something '
        + 'wrong over the period you pick (30 days to start), <strong>ranked by the sum of its issues</strong>: off air, dropping out, '
        + 'relaying <strong>corrupted copies</strong> on its own carrier, a <strong>carrier</strong> off the fleet or moving, its power, '
        + 'and — for editors — its pass ranges against what it really relays. A summary of each repeater\'s key issues with a map, '
        + 'then a section each: a timeline, the evidence, and what it points to. It reads itself again every fifteen minutes.',
    ] },
    { n: 107, date: '2026-10-26', items: [
      'New: <strong>🛤️ Signal Routes</strong>, in the Data group — what comes in from where. Every burst the base stations '
        + 'heard, followed back to the field station or the repeater that sent it by its <strong>carrier</strong>, drawn as a '
        + 'flow from station to repeater to receiver and on the map; each repeater\'s <strong>pass ranges on record set against '
        + 'the air</strong> — confirmed, in a range but heard another way, and relayed though no range says so; and '
        + '<strong>ALERT2 or legacy, ALERT Binary or Enhanced iFLOWS</strong>, channel by channel. For editors; '
        + '<em>Show a demo</em> works for anybody.',
    ] },
    { n: 106, date: '2026-10-26', items: [
      'A <strong>handle on the bottom edge</strong> of every table and list a card cuts short — the Stations list, Pass Ranges, '
        + 'RF Environment, Export\'s networks, a filter\'s options and the rest. Drag it down to see more rows at once, or up '
        + 'to see fewer; double-click it to fill the window, and again to put it back. It shows only while there are rows out '
        + 'of sight, and each card keeps the height you leave it at on this device.',
    ] },
    { n: 105, date: '2026-10-26', items: [
      'The <strong>Base Stations</strong> waterfall hatches the <strong>edge of a stick\'s window</strong> — its outer tenth '
        + 'either side, where a signal just past one edge folds back in at the other — so a fold is not read as a station. '
        + 'Where another stick hears the same frequency in the middle of its window, that stick\'s picture is the one drawn.',
    ] },
    { n: 104, date: '2026-10-26', items: [
      '<strong>📄 Copy a summary</strong>, beside 📋 Copy for a report over the elevation profile\'s chart: copies just the '
        + 'top of the report — the path\'s heading, the fade margin, the line of sight and the chart — without the tables of '
        + 'figures under it, for a page in Word or an email that wants the answer rather than the working.',
    ] },
    { n: 103, date: '2026-10-26', items: [
      'A radio path clicked on the <strong>Stations</strong> map no longer opens a card of its own over the elevation profile: '
        + 'the <strong>profile card becomes the path\'s card</strong>, with the two ends, the ALERT IDs and the frequency at its '
        + 'head and the distance and fade margin said once, under them.',
      '<strong>📋 Copy for a report</strong>, over the elevation profile\'s chart: copies the chart with the line of sight drawn '
        + 'on it and everything behind the fade margin — both ends\' positions, heights and radios, every Longley–Rice setting, '
        + 'and the link budget term by term down to the margin — ready to paste into Word or an email, or to set the same '
        + 'path up in Radio Mobile. <em>copy</em> and <em>save as PNG</em> beside it take the chart alone.',
    ] },
    { n: 102, date: '2026-10-26', items: [
      '<strong>Find a survey mark by its number</strong>: type <em>43906</em> into 📍 <em>Find a place</em>, or <em>PSM 43906</em> '
        + '(or <em>BM 43906</em>) into <strong>Ctrl+K</strong> (🔎 Search) — there a bare number is taken for a station\'s — and the '
        + 'Queensland register\'s mark is listed with its AHD height and street. '
        + 'Press it and the map goes there and opens the mark\'s callout, with its condition and the link to its report — '
        + 'even with the survey-mark layer off. A mark\'s other names work too, such as a council\'s or a railway\'s '
        + '(<em>BM 127K</em>).',
    ] },
    { n: 101, date: '2026-10-26', items: [
      'A station\'s card on the <strong>Stations</strong> map now says what it transmits on, under its AlertIDs, even where '
        + 'no frequency is on record: <strong>Assumed</strong> — the channel the repeaters likely to hear it directly listen '
        + 'on, worked out from their pass ranges and the <em>Max TX distance</em> — and <strong>Heard on</strong> — the '
        + 'channels the base stations actually heard its readings on, how often, and whether each was it direct or a '
        + 'repeater relaying it.',
    ] },
    { n: 100, date: '2026-10-26', items: [
      'The tag under the pointer on <strong>〽️ the elevation profile</strong> now gives the height of what stands on the '
        + 'ground there — trees, crops, buildings — between the ground height and the signal: <em>531 m · 18 m trees · '
        + '+32.5 dB</em>. Tree heights come from a canopy map, so a figure that looks too tall to be true is worth a bug report.',
    ] },
    { n: 99, date: '2026-10-26', items: [
      'The <strong>Stations</strong> list now shows what your search matched, without the repeaters that listen to it '
        + 'tacked on underneath. Those repeaters are still ringed on the map, and <strong>Repeaters listening</strong>, under '
        + 'the list, names them, nearest first, for the station you pick. A repeater search still lists the stations it carries.',
    ] },
    { n: 98, date: '2026-10-26', items: [
      '<strong>A minimap</strong> in the bottom-right corner of the <strong>Stations</strong> map: the same map further '
        + 'out, with where you are outlined in red. Scroll over it to zoom it without touching the map; drag it or click it '
        + 'to take the map somewhere. Its <strong>⚙</strong> sets its own base map, which stations it shows, the backbone '
        + 'paths, how far out it sits, whether it follows the map, and its size; the arrow beside ⚙ puts it away to a '
        + 'button. On a phone it starts put away.',
    ] },
    { n: 97, date: '2026-10-25', items: [
      '<strong>🔗 Share</strong>, in the banner: sends a link to whatever you are looking at — the tab, the station whose card '
        + 'is open and the map where you have it — through your phone\'s share sheet (Messages, mail, Teams and the rest). Where '
        + 'there is no share sheet, as in most desktop browsers, it copies the link instead, ready to paste. Whoever opens it '
        + 'lands on the same view.',
    ] },
    { n: 96, date: '2026-10-25', items: [
      '<strong>📺 Network Weather</strong> now speaks: each Droggie presents in a voice of their own — Graham\'s slow and gravelly, '
        + 'Alex\'s flat and precise, Turbo\'s flat out — with the words appearing as they are said. Press ▶ on '
        + '<strong>Station Health</strong> with the sound up; 🔊 beside the clock turns the voices off (this device remembers). '
        + 'The voices are AI speech, made a minute or two after each bulletin; until then it plays silent as before.',
    ] },
    { n: 95, date: '2026-10-25', items: [
      '<strong>📺 Network Weather</strong>, at the top of <strong>Station Health</strong>: the network\'s last 24 hours as a short '
        + 'animated bulletin — a weather report about the network, not the sky — presented by one of the Droggies, a different one '
        + 'each day. Claude writes it every morning from the same findings, the carrier fingerprints and the bit flips: which '
        + 'problems share a cause, whether a change was a transmitter or our own receiver, what came back. <em>This week</em> has the '
        + 'weekly, every Monday. Press ▶; a station named in it opens below; <em>Read it instead</em> has the whole script.',
    ] },
    { n: 94, date: '2026-10-24', items: [
      '<strong>Channel by channel</strong>, under an open base station on the <strong>Base Stations</strong> tab: every frequency '
        + 'it heard over the last day, week or month, who it heard there, what the register expects there and who the ACMA has '
        + 'licensed there — and a word on each: expected, licensed to someone the register does not have, heard with no licence '
        + 'found, expected but not listened to, or listened to and silent. IDs that belong to stations hundreds of kilometres '
        + 'away, and ALERT2 sources the register does not know, are named.',
    ] },
    { n: 93, date: '2026-10-23', items: [
      'On the <strong>Base Stations</strong> tab\'s settings, each RTL-SDR stick has a <em>Window</em> — the slice of the band '
        + 'it hears: automatic (the narrowest that holds its channels, and the lightest for the Pi) or one you choose, now with '
        + '1.44 MHz, which holds all four ALERT channels for a fifth less work than 1.92.',
    ] },
    { n: 92, date: '2026-10-23', items: [
      '<strong>Base station connections</strong>, on the Admin tab: how each base station\'s connection has been over the '
        + 'last week, month or quarter — its uptime, dropouts and restarts, the longest gap, how long it has been connected and '
        + 'the network it calls from — with a row a day showing when it dropped out and a chart of the hours the gaps start, '
        + 'which says so when they keep coming at the same time. Under it, the <em>Connection log</em>: every dropout with when '
        + 'it was lost and when it came back, every restart and every change of address, colour-coded and explained.',
      'The <strong>Admin tab</strong> is tidier: the users, allowlist, tokens and roles each take the page\'s full width '
        + 'instead of a narrow column, and on a phone the tables scroll sideways rather than breaking words.',
      'Signing in stays signed in: an app or tab woken from sleep — an iPhone\'s home-screen app, a laptop opening its lid — '
        + 'no longer signs you out because the network was not back yet, and a sign-in with no connection says so instead of '
        + '"Load failed".',
    ] },
    { n: 91, date: '2026-10-23', items: [
      '<strong>Catchments for small creeks.</strong> A creek that runs into a bigger river often had no catchment, '
        + 'because the Bureau\'s sub-catchments were too big to cut one out. Flood-Net now also reads the Bureau\'s finest '
        + 'catchments — one for every stream segment, about a square kilometre each — round those creeks, so 3,022 rivers have '
        + 'a catchment (up from 2,492). A station\'s catchment is now traced from the reach it stands on rather than to the '
        + 'nearest sub-catchment boundary wherever it can be, and its card says which. The outlines are smoother too.',
    ] },
    { n: 90, date: '2026-10-23', items: [
      '<strong>Catchments</strong>, on the Stations map: selecting a river now also outlines the land that drains into it '
        + 'and shades that land by its own height — low ground green, the ranges brown, the tops pale — with the heights '
        + 'it runs between in the legend and the catchment\'s area in the river\'s card. The boundaries are the Bureau of '
        + 'Meteorology\'s, cut from a 30 m elevation model at every gauge and junction of the stream network. A station on a '
        + 'stream has a new <em>Catchment</em> section on its card: the area above its gauge and a button to show it on the '
        + 'map. Click open map, or 🧹, to put it down; untick <em>…with its catchment, shaded by height</em> in 🗺️ Map display '
        + 'to select rivers without it.',
    ] },
    { n: 89, date: '2026-10-23', items: [
      '<strong>⛰️ 3-D view, in the Map section.</strong> The 3-D view button has moved up the Stations side panel\'s '
        + 'rail into <em>Map</em>, under the layers and the legend, with its compass and tilt buttons. Its settings no '
        + 'longer have a button of their own: pressing ⛰️ opens them in the side panel as it tilts the map, and pressing '
        + 'it again flattens the map and puts the side panel back as it was.',
      '<strong>🌊 Rising water starts at sea level.</strong> Zoomed out to the coast, the rise no longer starts on the sea '
        + 'floor thousands of metres down: it starts at 0 m, or a metre under the lowest ground in view where that is '
        + 'higher, and the sea is drawn as water throughout.',
    ] },
    { n: 88, date: '2026-10-23', items: [
      '<strong>🧪 Bit Bench: the site and the faults move together.</strong> As <em>Where faults happen</em> tours the '
        + 'faults, the <em>Faults</em> section below changes with it, so the frame there goes through the same fault the site '
        + 'is showing. The site and its close-up now follow your settings in the Faults section — move a slider and the '
        + 'picture changes with it. Picking a fault or moving a setting holds the tour on it; <em>Tour the faults</em> starts '
        + 'it again. The tour is a little slower too: ten seconds a fault.',
    ] },
    { n: 87, date: '2026-10-23', items: [
      '<strong>🛣️ Access tracks in the 3-D view.</strong> Signed in, tilt the Stations map with ⛰️ and the stations\' '
        + 'site features stay on it: each <em>Access track</em> is draped on the ground, so you can see the valley and '
        + 'the ridge the way in follows, with the orifice and cable runs beside it — from further out than the flat map '
        + 'shows them, so a whole track fits in the view. Bring the camera in close and the pits, benchmarks and gauge '
        + 'boards appear too. Point at one to see what it is; click it for the same card as on the flat map, with '
        + '<em>✏️ Edit on the map</em>.',
    ] },
    { n: 86, date: '2026-10-23', items: [
      '<strong>🌊 Rising water in the 3-D view.</strong> Tilt the Stations map with ⛰️ and water now rises through the '
        + 'heights of the ground in view, from the lowest to the highest, and round again — to show how the land lies '
        + 'and which stations, roads and lots stand above which. A scale up the right of the view gives the height '
        + '(≈ m AHD): ⏸ holds the water, ▶ sets it rising again, and pressing a height or dragging the scale stands it '
        + 'there. <strong>It is not flood modelling</strong> — one level surface over the whole view, on ~30 m terrain — '
        + 'and it says so along the foot of the view. Turn it off with <em>Rising water</em> in the 3-D settings; that '
        + 'is remembered.',
    ] },
    { n: 85, date: '2026-10-23', items: [
      '<strong>Rivers on the Stations map</strong>, on from the start: every principal named river and creek in Australia, '
        + 'from the Bureau of Meteorology\'s Geofabric, drawn under the pins with its name along it. The big rivers show '
        + 'across the country and their tributaries appear as you zoom in; from zoom 12 the small named creeks join them. '
        + 'Hover a river for its name; <strong>click it to select it</strong> — it lights up from source to mouth, and a '
        + 'card says how much country drains through it and which stations are on it, each a button to go there. Click '
        + 'open map, or 🧹, to put it down. A river picked in 📍 <em>Find a place</em> is selected the same way. Turn it '
        + 'off in 🗺️ Map display → <em>Rivers and creeks</em>.',
      '<strong>Thinner roads</strong> in <em>Road &amp; bridge owners</em>: the roads are drawn about half as heavy as '
        + 'before, so the rivers read first. The colours, and which roads are heaviest, are unchanged.',
    ] },
    { n: 84, date: '2026-10-23', items: [
      '<strong>Where faults happen</strong>, a new section on the <em>🧪 Bit Bench</em>: a model ALERT site in 3-D — a '
        + 'river gauge sending, a repeater on the far hill hearing it, and between them a hill, a shed and a passing truck, '
        + 'another gauge, a pager mast and a phone tower, a storm and an electric fence. It tours the fourteen faults one '
        + 'at a time, lighting the place each one happens and drawing a close-up of what goes wrong there beside it; '
        + '◀ ▶ step through them, <em>Hold this one</em> stops the tour, drag the site sideways to turn it, and '
        + '<em>Try it on the bench</em> opens that fault in the Faults section. Each section of the Bit Bench now also '
        + 'wears a picture and a colour of its own at the top, so they are easier to tell apart down the page.',
    ] },
    { n: 83, date: '2026-10-23', items: [
      '<strong>📶 Fade margin, one way.</strong> Every fade margin is now priced the way the network runs — a field '
        + 'station to its repeater, a repeater to its base — and nothing else, since nothing transmits back down. The '
        + '<em>Radio path</em> card and the elevation profile quote one figure and name the two ends it runs between; the '
        + '<em>back</em> figure and the worse-of-the-two are gone, so a TX power you change now moves the figure. The '
        + 'profile has a TX power box only at A, the transmitter; ⇄ <em>Flip direction</em> prices the other way round. '
        + 'The fade-margin map, the network review, the site and relocation finders and their downloads follow the same '
        + 'rule, and <em>Radio coverage</em> starts on <em>Centre Rx</em>, with no worst case.',
    ] },
    { n: 82, date: '2026-10-23', items: [
      '<strong>📶 Carrier fingerprint</strong>, on a station\'s card on the Stations map (under its ALERT IDs and '
        + 'frequencies) and in its Station details (under its ALERT addresses). Every burst a base station\'s SDR decodes '
        + 'comes on its transmitter\'s own carrier, and this is the station\'s — or, for a repeater, its relays\': '
        + '<em>Offset</em>, how far it sits from the other transmitters the same base stations hear; <em>Channel</em>, '
        + 'the channel it was heard on, checked against the TX frequency on record, with a ⚠ where they differ; and '
        + '<em>Drift</em>, how far it has moved against the thirty days before, or what is still needed to judge that. '
        + 'A link opens the Transmitter frequency panel in Station Health on the station.',
    ] },
    { n: 81, date: '2026-10-23', items: [
      '<strong>The Stations side panel names its buttons.</strong> The rail on the right of the Stations map now '
        + 'shows each button\'s name beside its icon, in three sections — <em>Stations &amp; places</em>, <em>Map</em> '
        + 'and <em>Tools</em> — whose headings fold them away. <strong>Collapse »</strong> at its top puts the names '
        + 'away for icons alone, and « brings them back, the way the left bar folds; it remembers. <em>Clear the '
        + 'selection</em>, the <em>3-D view</em>, <em>Full screen</em> and <em>Help</em> stay at the foot of the rail '
        + 'whatever is scrolled above them, and a mode such as <em>What\'s here?</em> wears a switch that says whether it '
        + 'is on.',
      'The icons are drawn to match the left bar in every look: thin lines under Calm, coloured tiles under Tiles, '
        + 'the dark frame under Instrument (the rail is part of it now), yellow signs under Signs, and emoji under '
        + 'Classic. Under Tiles the open panel\'s tile is <strong>gilded</strong>, so you can see which one is on. Some '
        + 'names are shorter: <em>Map display</em> is <strong>Layers</strong>, <em>Polar radio coverage</em> is '
        + '<strong>Radio coverage</strong>, <em>Repeater site finder</em> is <strong>Repeater sites</strong> and '
        + '<em>Station relocation finder</em> is <strong>Relocate station</strong>.',
    ] },
    { n: 80, date: '2026-10-23', items: [
      '<strong>↩ Undo in Station details.</strong> Once you have changed something and not saved it, an <em>Undo</em> '
        + 'button appears to the left of <em>Save</em> — at the top of the card and in the unsaved-changes bar at its '
        + 'foot. It throws away every unsaved change at once and puts the station back as the database has it (a new '
        + 'station\'s form goes back to blank). Nothing is sent to the database. <em>Last heard</em> now sits on its own '
        + 'line under the station\'s name, above the saved line and <em>In Flood-Net</em>.',
    ] },
    { n: 79, date: '2026-10-23', items: [
      '<strong>📡 Last heard reads the same on the map card and in the station editor.</strong> The card on the map '
        + 'now says it the way the editor\'s header does — <em>06:43 yesterday · ⛔ 31 h ago</em>, coloured and marked '
        + 'alike — and the two never disagree with the card\'s Health line. Where the server has looked at the station '
        + 'lately, it decides whether a quiet spell is overdue: a station it has not called silent (one that often goes '
        + 'a day or more between reports) is no longer red in the editor and the station list while its card and pin '
        + 'say OK.',
    ] },
    { n: 78, date: '2026-10-23', items: [
      '<strong>🧹 Clear the selection</strong>, on the Stations map: a new button in the side panel\'s strip, straight '
        + 'under ❔. It deselects the station and any link you clicked, puts the cards on the map away, and takes off '
        + 'everything drawn on the map — your drawings, the link budget\'s ends, the polar plot, the site finders\' '
        + 'answers and the found place\'s pin — without moving the map or touching the filters. (↺ on the map still '
        + 'resets everything, the filters and the view included.) Station details with changes you have not saved '
        + 'keeps its station.',
    ] },
    { n: 77, date: '2026-10-23', items: [
      '<strong>Click a pin, get its station details</strong>, on the Stations map: clicking a station\'s pin now loads it '
        + 'into the <em>Station details</em> card as well as the card on the map, and the side panel scrolls down to it — '
        + 'no need to press <em>Station details</em> on the map card first. If the station details have changes you have '
        + 'not saved, they stay where they are and the card on the map says so; save first, or press <em>Station '
        + 'details</em> to load the new station anyway.',
    ] },
    { n: 76, date: '2026-10-23', items: [
      '<strong>Where the IDs come from</strong>, a new view on the <em>ALERT2 / ERT-A2</em> tab, for when an ALERT2 receiver '
        + 'says it heard a legacy station that ought to be out of range. A legacy reading in an ALERT2 frame was heard by some '
        + 'ALERT2 repeater — its <em>concentrator</em> — and legacy ALERT carries no checksum, so a word that repeater misheard '
        + 'arrives as another station\'s address, usually one far away, with most of its bits 1. Each concentrator gets a row: '
        + 'how much of what it sends looks misheard, how much matches no station or one over 250 km away, and a verdict. '
        + '<em>Trace</em> any address for every copy of it by concentrator, its values, the legacy word it was rebuilt from '
        + '(drawn on ALERT Packets), and the clean reading another concentrator heard that same second. Signed in as an editor, '
        + '<em>From Flood-Net — reception log</em> reads what a Raspberry Pi heard straight into the tab, and checks the Pi\'s '
        + 'decode of every record against its bytes. Readings that look misheard, and stations matched far away, are marked '
        + 'on the other views too.',
    ] },
    { n: 75, date: '2026-10-23', items: [
      '<strong>Fainter links on the Stations map</strong>: the pass-range and backbone lines now open at 25 % opacity, '
        + 'so the stations show through them. Move <em>Link opacity</em> in Map display to have them stronger — the '
        + 'setting you pick is now remembered on this device.',
    ] },
    { n: 74, date: '2026-10-23', items: [
      '<strong>📟 SWR Meter</strong>, a new tab in the <em>Knowledge base</em> (and in the Field view, beside the forms): the '
        + 'power and SWR meters in the field kit — the Surecom SW-102, the Moonraker SWR-400 and the Comm-connect 3030 — drawn '
        + 'and worked. Pick your meter, then a made-up station with one fault (water in the coax, a loose N-type, a long run of '
        + 'thin cable, a bad jumper, the meter in backwards…) or type your own readings, and watch the power go up the line and '
        + 'come back, with the meter\'s own screen or needle showing what it would read and what to do about it. Flick the '
        + 'SWR-400\'s switches and turn its CAL knob as you would on site, and press TEST on the A2 to see what each meter makes '
        + 'of a short burst (the 3030 with PEAK and HOLD is the one built for it). Then: the steps for hooking up the meter you picked, '
        + 'what a meter is really measuring, what a decibel lost costs a station at its fade margin, a symptom-to-cause table '
        + 'for the field, and a worked case. The inspection form\'s <em>Antenna Tests</em> opens it with the readings typed there.',
    ] },
    { n: 73, date: '2026-10-23', items: [
      '<strong>Messages landing keep a glow</strong>, in ⏱️ Latency on the Stations map. After its green flash and pulse, '
        + 'a station that just reported keeps a green ring round its pin, and its links stay lit, for a minute — '
        + 'bright for the first 20 seconds, then fading — so you can still see which stations just reported if you looked '
        + 'away. And while the messages are animated, ⏱️ in the side panel\'s strip beats with the same green glow as the '
        + 'card\'s dot.',
    ] },
    { n: 72, date: '2026-10-22', items: [
      '<strong>Messages landing, in ⏱️ Latency on the Stations map</strong> — a new card in the Latency pane. '
        + 'While it is on, every message that lands in the log is played on the map a few seconds later: its station '
        + 'flashes green and a green pulse runs along its links to its repeater and on to a base, the way the logo '
        + 'on the loading screen pulses. It comes on with the Latency view; untick <em>Animate messages on the map</em> '
        + 'to keep the colours without it. <strong>⏻ Latency view</strong>, at the top of the pane, now turns the '
        + 'pins\' colours and the animation off together — and back on.',
    ] },
    { n: 71, date: '2026-10-22', items: [
      '<strong>Its checks, slot by slot, on the station card and in the station editor</strong> — the strip from '
        + '<em>Station Health</em>, a row a day and a square a check: received, received with frames lost, or not heard. '
        + 'On the card it sits under the Health lines; in the editor, at the top of <em>Telemetry</em>. Press a square to '
        + 'open Station Health on that check and see what the rest of the network was doing then — whether a check not '
        + 'heard was the station or its receivers is worked out there.',
    ] },
    { n: 70, date: '2026-10-22', items: [
      '<strong>◀ ▶ ▲ ▼ Step buttons on the chart\'s navigators</strong>, in <em>Plots</em> and <em>Field Data</em>. '
        + '◀ and ▶ at the two ends of the whole-record strip under the chart move the window earlier or later; ▲ and ▼ '
        + 'at the top and bottom of the bar down the right move the vertical range up or down — and with the chart '
        + 'selected, the ↑ and ↓ keys do the same, as ← and → already did across. Each press shifts it a fifth of its '
        + 'width or height, and a button goes faint when the window is already at that end of the record. Undo takes a '
        + 'quick run of presses back in one go, and ↺ resets both. ↺ and ⛶ now sit above the plot, not on it.',
    ] },
    { n: 69, date: '2026-10-22', items: [
      '<strong>🧪 Bit Bench</strong>, a new tab under <em>Interference</em>: a bench for the bits a station sends and the faults '
        + 'that change them. Type a number and see it in decimal, binary and hex, every bit a button to flip, with shift, rotate, '
        + 'invert, reverse and Gray code a press away; build an ALERT frame and watch its 40 bits go out as tones. Then pick one of '
        + 'fourteen faults — weak signal, impulse noise, reflections, a collision, intermodulation, crystal drift, a PLL slow to lock, '
        + 'a fast or slow clock, tones out of balance, a stuck bit and four other wiring faults — and watch it happen to the frame, '
        + 'bit by bit. <em>Send a batch</em> and it reads the fingerprint the fault leaves: where the flips land, which way they go, '
        + 'what was thrown out and what got through. <em>Whodunnit?</em> hides the fault for you to name, and <em>Your readings</em> '
        + 'reads pairs you paste in — what should have arrived, and what did.',
      '<strong>⚡ Bit Errors</strong>, a new lesson in the <em>Knowledge base</em>: each of those faults in depth — what it is, what it '
        + 'does to the bits and why, the fingerprint it leaves, how to confirm it in the field and what fixes it — with a field guide '
        + 'from symptom to cause and a calculator for the intermodulation products of any two transmitters. The five Mallee HydroTech '
        + 'lessons have a group of their own now, <em>Field training</em>, straight after Surveying.',
    ] },
    { n: 68, date: '2026-10-21', items: [
      '<strong>⏱️ Latency, on the Stations map.</strong> A new tool in the side panel, after 🔑 Legend: open it and '
        + 'every station pin is coloured by how fresh its data is — green heard in the last quarter hour, through gold, to '
        + 'maroon for a week or more; hollow if it has never been heard. A river gauge is still a triangle and the Bureau\'s '
        + 'pink outlines stay. <em>Colour by</em> switches between <em>Age</em> (how long since it was heard), '
        + '<em>Delay</em> (how long its readings take to reach the database) and <em>Checks</em> (how many of its timed '
        + 'checks went missing), over the last 24 h, 3 days or 7 days. The pane sums up the stations in view as you move '
        + 'the map, lists the worst of them and how each receiver is delivering; pick a station and it shows its checks '
        + 'slot by slot — the missed ones marked — and its readings\' delay one by one.',
    ] },
    { n: 67, date: '2026-10-21', items: [
      '<strong>🔙 The back button\'s list names where each step was.</strong> Hold the browser\'s back button down '
        + '(or right-click it) and every entry used to read the same — <em>Flood-Net — radio and satcom telemetry '
        + 'network tool</em>. Each one now names its tab, and the station when one was open: <em>Field Data — '
        + 'Flood-Net</em>, <em>Gatton AL · Stations — Flood-Net</em>. The browser\'s tab and its history say the same.',
    ] },
    { n: 66, date: '2026-10-21', items: [
      '<strong>💬 Tooltips above the pointer.</strong> Rest the mouse on a button, a pin or a chart and its tooltip now '
        + 'comes up <em>above</em> the pointer, rather than in the browser\'s box just under it, where the pointer '
        + 'covered the first words. It follows the pointer as it moves, and goes under it only at the very top of the '
        + 'window. The reading on the Field Data chart and the map labels that come up on hover — a fade margin, a '
        + 'frequency, a site\'s feature, a pin on Station Health, an ACMA licence — are above the pointer now too.',
    ] },
    { n: 65, date: '2026-10-21', items: [
      '<strong>📡 Last heard, in the station editor\'s header.</strong> Beside the station\'s name at the top of its '
        + 'details card: when Flood-Net\'s receivers last heard it, and how long ago — <em>Last heard 14:32 today · '
        + '9 min ago</em> — coloured as its row in the list is. Its card on the map already says the same, at the top '
        + 'of its health lines.',
    ] },
    { n: 64, date: '2026-10-21', items: [
      '<strong>📈 A sparkline on every sensor row.</strong> In the station editor\'s <em>ALERT IDs / Sensors</em>, '
        + 'each row now shows the last seven days of what that sensor has sent to Flood-Net, with its latest reading '
        + 'beside it — volts for a battery, the rain that fell for a rain gauge (bars, for a Rainfall Increment row), '
        + 'the raw count for a water level. Press the line for a bigger chart over 24 hours, 7, 30 or 90 days or 12 '
        + 'months, with the reading under your pointer and the readings as a table; <em>Open in Field Data</em> takes '
        + 'the same sensor and window to the Field Data tab for filtering and export.',
    ] },
    { n: 63, date: '2026-10-21', items: [
      '<strong>✏️ The station editor shows what you have changed and not saved.</strong> The details card is now '
        + '<em>teal</em> while it shows the station as the database has it. Change anything and the card turns '
        + '<em>gold-orange</em>, the field you changed is gilded, and a bar at the foot of the card — kept in view as '
        + 'you scroll — says how many changes are waiting, names them (press one to go to it) and has its own '
        + '<em>Save</em>. Put a field back the way it was and its gilt goes; once a save lands the card is teal again. '
        + 'A save that is refused leaves everything gold and says so in the bar.',
    ] },
    { n: 62, date: '2026-10-21', items: [
      '<strong>📡 Last heard, in the station list.</strong> The list of stations on the Stations tab has a new last '
        + 'column, <em>Last heard</em>: how long since Flood-Net\'s receivers last heard each station — <em>45 min</em>, '
        + '<em>3 h</em>, <em>2 d</em> — or <em>never</em>. Green is within two of its checks, ⚠ amber two or more, ⛔ red '
        + 'four or a day; grey is a station heard too seldom to judge. Point at a time for when it was heard. The side '
        + 'panel now opens 50 px wider to make room for the column — drag its edge if you would rather the map had it.',
    ] },
    { n: 61, date: '2026-10-21', items: [
      '<strong>🏛️ The station editor shows the station\'s owner, logo and all.</strong> Its <em>Owner</em> field '
        + 'now says what the station card on the map says: where the Bureau\'s Service Level Specification names the '
        + 'owner it shows that owner, with their logo, marked <em>per SLS</em> — the SLS is the word on it, so it is not '
        + 'typed. A box to type an owner in is there only for a station the SLS does not list. Owner now sits beside '
        + '<em>Station type</em>, and the tower\'s height beside the way the station faces.',
    ] },
    { n: 60, date: '2026-10-21', items: [
      '<strong>🎨 The Stations cards say what they are about.</strong> Each card beside (or under) the map now has a '
        + 'faint colour of its own and a band along its top: <em>blue</em> for the list — every station; '
        + '<em>violet</em> for the links between stations — Repeaters listening, the blast radius, the radio path, '
        + 'its profile and link budget; and <em>gold</em> for the details card — the one station you picked, in the '
        + 'same gold as its card on the map.',
    ] },
    { n: 59, date: '2026-10-21', items: [
      '<strong>🚚 Station relocation finder.</strong> On the Stations map, beside 🗼 Repeater site finder in the side '
        + 'panel\'s strip: pick a station that has to move, say how far it may go, and the ground round it is coloured by '
        + 'how good a new home each spot would be — fade margin to the repeaters that hear it now first, then open sky for '
        + 'the rain gauge (its WMO siting class from the trees and roofs round it), clear ground and how close it is. The '
        + 'three to five best are pinned, kept off every shed, house and building the State and OpenStreetMap have mapped, '
        + 'and out of the water. Point at the coloured ground to read any square.',
    ] },
    { n: 58, date: '2026-10-21', items: [
      '<strong>🗺️ Station Health\'s map, bigger and first.</strong> The <em>Where</em> map now has a row of its own '
        + 'across the page, under the headline and its numbers, so landing on the tab shows where the trouble is before '
        + 'the list of it. <em>Needs attention</em> follows below, the page\'s full width.',
    ] },
    { n: 57, date: '2026-10-20', items: [
      '<strong>✏️ The station editor has every action the map\'s card has.</strong> A station\'s details card now '
        + 'opens with <em>In Flood-Net</em> — Show in list, Zoom to station, Copy link, Field data, Digital twin, Field '
        + 'photos and a repeater\'s blast radius — and under its coordinates <em>Position</em> gains Directions and '
        + '<em>Records</em> gains ARRO admin, in the same order as on the map. Directions, like Copy lat, lon, goes to '
        + 'the figures in the boxes, so a pin you have just dragged is where it sends you.',
    ] },
    { n: 56, date: '2026-10-20', items: [
      '<strong>〽️ The elevation profile, full screen.</strong> Click the chart on the elevation profile — or ⛶ '
        + '<em>Full screen</em> in its key — and it opens the size of the window, the signal still running along it, with '
        + 'the path\'s figures over it and the notes under it. Point at it for the height and the signal anywhere along the '
        + 'line; Escape puts it back.',
      '<strong>🎨 One fade margin, one colour.</strong> The <em>Radio path</em> card now quotes the elevation profile\'s '
        + 'own fade margin, in the same colour. It turned the figure red whenever something stood above the line of sight, '
        + 'even where the profile had priced that in and called the path good; now it says <em>line of sight obstructed, '
        + 'priced in</em> beside the figure instead.',
    ] },
    { n: 55, date: '2026-10-20', items: [
      '<strong>🗺️ The carriers\' coverage maps on the map.</strong> In 🗺️ Map display, <em>Mobile coverage — the '
        + 'carriers\' 4G maps</em> draws Telstra\'s, Optus\'s or TPG\'s own 4G coverage map — or the best of the three — '
        + 'green where a phone works outdoors and amber where only with an external antenna, as each carrier gave it to '
        + 'the ACCC.',
      '<strong>📶 Each carrier\'s own word, on the cards.</strong> Under each carrier in a station card\'s or the '
        + '<strong>ℹ️ What is here</strong> card\'s <em>Mobile coverage</em> section is now what that carrier\'s own map '
        + 'says there — covered outdoors, external antenna only, or not covered — and the section says so when it and '
        + 'the estimate disagree.',
    ] },
    { n: 54, date: '2026-10-20', items: [
      '<strong>📶 Mobile coverage, estimated.</strong> Every station card, and the <strong>ℹ️ What is here</strong> card '
        + 'for any point on the map, now has a <em>Mobile coverage — estimated</em> section: for Telstra, Optus and TPG '
        + '(Vodafone), whether a phone should work there — <em>Good</em>, <em>Moderate</em>, <em>Basic</em> or <em>No '
        + 'coverage</em>, the same grades the carriers\' own maps use — with the signal in dBm, the band and which way the '
        + 'mast is, and the same again for a modem with an external antenna on a mast. It is worked out from the masts the '
        + 'ACMA register lists, over the map\'s terrain; <em>How each figure is reached</em> shows the sum, and each carrier\'s '
        + 'own map is linked beside it.',
    ] },
    { n: 53, date: '2026-10-20', items: [
      '<strong>⚡ The station list loads faster.</strong> The database now keeps the list ready, built again whenever '
        + 'somebody saves a station, instead of putting all of it together on every visit. It had grown slow enough that the '
        + 'app sometimes said <em>Could not load from the datastore: canceling statement due to statement timeout</em> and '
        + 'fell back to an older copy; that should not happen now.',
    ] },
    { n: 52, date: '2026-10-19', items: [
      '<strong>📡 What a base station hears, from here.</strong> Open a base station on the <em>Base Stations</em> tab '
        + '(administrators) and, under its panel, a waterfall of what its SDR sticks hear — every stick on one picture in its '
        + 'own colour, the last hour, six or a day, with the bursts it heard marked on their channels and listed by how busy '
        + 'each channel was. Point at it for the frequency, the level and what was heard. It needs RPi ALERT 0.13.5 on the station.',
    ] },
    { n: 51, date: '2026-10-19', items: [
      '<strong>🧹 Station cards, tidied.</strong> The actions on a station\'s card on the map are short lists under '
        + 'four headings — <em>In Flood-Net</em>, <em>Position</em>, <em>Imagery and terrain</em> and <em>Records</em> — '
        + 'their icons in one column and their ↗ → ⬇ in another. The station editor\'s links are the same lists, and so '
        + 'are the callouts a pin opens on a phone and the map\'s other callouts.',
      '<strong>✏️ The station editor, in sections.</strong> <em>Station</em>, <em>Location</em> and <em>Telemetry</em> '
        + 'each have a heading; Latitude and Longitude share a line, every checkbox sits beside its word, and each sensor\'s '
        + 'address, slot and type are on one line. The longer explanations are folded behind an <strong>ⓘ</strong> '
        + 'beside the field or heading they explain.',
    ] },
    { n: 50, date: '2026-10-19', items: [
      '<strong>🩷 Forecast and information locations: solid and dashed.</strong> On the Stations map a forecast '
        + 'location is now outlined in <strong>solid pink</strong> and an information location in <strong>dashed '
        + 'pink</strong>, in place of purple and pink — the dash tells them apart. The legend, the Filters\' '
        + '<em>Gauge</em> block, the 3-D view and 🔭 Look Around\'s rings and tags all match.',
    ] },
    { n: 49, date: '2026-10-19', items: [
      '<strong>⚫ TM stations are black on the map.</strong> A station read by a data logger and modem — its name ends '
        + '<em>TM</em> — is now a black pin, so it stands apart from the green of an ALERT station and the grey of a '
        + 'gauge read by hand. The legend keys it, and <em>Black for TM stations</em> under <em>Station pins</em> in '
        + '🗺️ Map display turns it off.',
    ] },
    { n: 48, date: '2026-10-19', items: [
      '<strong>🛣️ Access tracks.</strong> 813 GPS tracks driven to the sites over twenty years are now the '
        + '<em>Access track</em> of 743 stations: the last of the way in, up to 10 km out, ending at the station, with '
        + 'the GPS\'s jumps across country, wrong turns, walks round the gauge and repeat trips taken out. Signed-in '
        + 'editors see them with a station\'s other site features — listed on its card (a row shows the whole track on '
        + 'the map), and drawn in green on the map from zoom 16. Each one\'s note says which recorded track it came from.',
    ] },
    { n: 47, date: '2026-10-19', items: [
      '<strong>📡 Antenna gain in dBd.</strong> The link budget, the Repeater site finder, Polar radio coverage and the ACMA licence card now give '
        + 'antenna gain in dBd — the field stations\' CLV3 collinear reads as the 3 dB antenna it is sold as. Type gains in '
        + 'dBd too. The budget adds a <em>Dipole over isotropic</em> row (+2.15 dB) under each gain, so its sum still adds '
        + 'up; the figures themselves have not changed.',
    ] },
    { n: 46, date: '2026-10-19', items: [
      '<strong>📍 Two pins in the side panel, told apart again.</strong> In Calm and the looks in pictures the strip '
        + 'had greyed them both: now the <strong>red</strong> one is the Stations cards and the <strong>blue</strong> one '
        + '<em>Find a place</em>, as in Classic.',
    ] },
    { n: 45, date: '2026-10-19', items: [
      '<strong>📡 The signal on the profile runs one way now</strong>, A to B, over and over — <em>⇄ Flip direction</em> '
        + 'shows the other way round. And <strong>pointing at the chart</strong>, or along the line on the map, now shows the '
        + 'signal at that spot in dB beside the ground height, in its colour.',
    ] },
    { n: 44, date: '2026-10-19', items: [
      '<strong>📡 The signal, along the elevation profile.</strong> Between two stations, the chart now runs the '
        + 'transmission: a wave leaves one end, travels down the line of sight to the other, '
        + 'and the beam is painted by how much signal is left at each point — green when strong, then yellow, amber and '
        + 'orange as it fades, and red under the receiver\'s threshold, in the same colours as the fade margin. Ridges '
        + 'and (with the land-cover model) trees take their share where they stand, and the shadow behind a hill shows. '
        + '<em>⏸ Pause</em> in the chart\'s key holds it still.',
    ] },
    { n: 43, date: '2026-10-18', items: [
      '<strong>🔲 🎚️ 🪧 Three new looks, in pictures.</strong> Pick one from <em>⋯ → Theme &amp; look</em>. '
        + '<strong>Tiles</strong>: a coloured tile with a drawing on it for every tool. <strong>Instrument</strong>: a dark '
        + 'frame round the network, with how many stations are OK, on watch or at fault across the top and the map '
        + 'coloured by health. <strong>Signs</strong>: black on yellow and larger, for full sun and gloves — on a phone '
        + 'the inspection sheet becomes a row of signs, one a section. Calm and Classic are still there, one pick away.',
      '<strong>🏠 Home</strong>, a new tab under Start here: how the network is right now, the six things used most as '
        + 'big tiles, and every other tool under them. Tiles and Signs open on it, with 🏠 in the banner to come back.',
      '<strong>📌 Nearby</strong> now says whether the station you picked is reporting, under its buttons.',
    ] },
    { n: 42, date: '2026-10-18', items: [
      '<strong>🗺️ A quieter Stations map in the Calm look.</strong> It opens on a pale grey base map (dark grey in the '
        + 'dark theme), with every radio link in one colour, and without the waterways, survey marks, wind regions, road '
        + 'parcels, property boundaries, backbone paths and arrowheads. Want them? The top of <em>🗺️ Map display</em> '
        + 'lists what is off, with <em>Turn them all on</em> — or tick just the ones you use. Either way it is remembered.',
    ] },
    { n: 41, date: '2026-10-18', items: [
      '<strong>🔭 Look Around on a phone\'s bottom bar.</strong> In the Calm look the bar along the bottom of a phone now has '
        + '<em>Look</em>, beside Nearby — one tap to hold the phone up and see which station is which way.',
    ] },
    { n: 40, date: '2026-10-18', items: [
      '<strong>📖 Less to read before you start.</strong> In the Calm look a tab\'s long introduction now shows two lines, '
        + 'with <em>More about this tab</em> to read the rest — open it once and it stays open on that tab.',
      '<strong>🚦 Station Health says what it found first:</strong> how many findings need attention and at how many '
        + 'stations, how many are silent and how many checks came in — then the numbers, bigger, and <em>See them</em> '
        + 'takes you to the list, which now has more of the page.',
    ] },
    { n: 39, date: '2026-10-18', items: [
      '<strong>🪷 A calmer look.</strong> The same tabs, with less in front of you: the bar on the left lists the groups, '
        + 'and the tabs of the group you are in run across the top of the page. Search is a box in the banner, and Export, '
        + 'Theme, Help and Report a Bug are behind <strong>⋯</strong>. Prefer the old look? <strong>⋯ → Theme &amp; look → '
        + 'Classic</strong> puts it back, and it is remembered.',
      '<strong>📱 A bar along the bottom on a phone</strong>, for a site visit: Nearby, Map, Visits, Camera and More. On a '
        + 'phone the inspection sheet now shows one section at a time, with <em>Next</em> and <em>Back</em>.',
      '<strong>📌 Nearby</strong> — a new tab under <em>Site visits</em>: the stations closest to where you stand, nearest '
        + 'first, with how far and which way. Pick one for <em>Start inspection</em>, <em>Photos</em> and <em>Directions</em>.',
    ] },
    { n: 38, date: '2026-10-18', items: [
      '<strong>🔔 Notifications on your phone, for administrators.</strong> When an account is waiting for approval or a '
        + 'base station asks for a token, your phone can tell you — and the app\'s icon shows how many are waiting. Turn it '
        + 'on for each device on the <em>Admin</em> tab, under <em>🔔 Notifications</em>. On an iPhone or iPad, add '
        + 'Flood-Net to your Home Screen first, open it from the icon and sign in there; that is where notifications come.',
    ] },
    { n: 37, date: '2026-10-18', items: [
      '<strong>🔭 Forecast and information locations in Look Around.</strong> A pin for one of the Bureau\'s forecast '
        + 'locations is now ringed in purple and tagged <em>Forecast</em>, and one for an information location ringed in '
        + 'pink and tagged <em>Info</em> — the same stations the Stations map outlines. Tap the pin and its sheet says '
        + 'which in words; the other stations that way are tagged in its list too.',
    ] },
    { n: 36, date: '2026-10-17', items: [
      '<strong>🏛️ Owners\' logos on the station card.</strong> The <em>Owner</em> row now shows each owner\'s logo '
        + 'beside its name — the Bureau, WaterNSW, Seqwater, Sunwater, the councils and the rest, ninety-odd in all. '
        + 'A station with two owners shows both. A state department carries its government\'s logo; hover it to see '
        + 'whose it is.',
    ] },
    { n: 35, date: '2026-10-17', items: [
      '<strong>⏱️ TDMA Planner.</strong> A new tab under <em>Admin</em> that works out an ALERT2 time-slot plan for one radio '
        + 'channel: a valid frame length, a slot for every field station and repeater — the repeaters\' slots after the ones '
        + 'they forward and sized to the storm peak — the bytes each slot carries against what it must, and the worst-case '
        + 'time a report takes to reach the base. Sketch a network from a few counts or pick repeaters from the register, '
        + 'watch the frame and one report\'s journey, and take away the configuration sheet in the IND API\'s and the ERT-A2\'s names.',
    ] },
    { n: 34, date: '2026-10-16', items: [
      '<strong>🎚️ The fade-margin test, as a bench you can run.</strong> 🎓 Radio Propagation has a new section 6: a '
        + 'field station sending its test through a step attenuator (0–30 dB in 1 dB clicks) to a repeater on a hill. '
        + '<em>Auto</em> runs the test as it is done on site, one 3 dB step at a time; touch the attenuator and it is '
        + 'yours. Try 1, 5 or 25 W, a unity whip, a 3 dB collinear or a Yagi, and three kinds of country, and see '
        + 'where the decibels go (in watts too), the received power at every step for all three transmitters, how far '
        + 'each reaches, and — for the 3 dB-or-5 dB question — what each step size reads for the same link.',
    ] },
    { n: 33, date: '2026-10-14', items: [
      '<strong>🛣️ Who manages each road and bridge.</strong> Turn on <em>Road &amp; bridge owners (Qld)</em> in '
        + '🗺️ Map display and every Queensland road is coloured by who manages it: <strong>maroon</strong> for a '
        + 'State-controlled road (Transport and Main Roads), slate for the council\'s — or, where the State has not '
        + 'recorded an owner, the council\'s or private — green for national parks and State forests, brown dashed '
        + 'for private roads. Zoom in and every bridge gets a pin: hover it for whose it is, click it for who to call. '
        + 'The station card and <em>What is here</em> have a new <em>Road and bridge</em> section under the land: '
        + 'the nearest road and bridge, who manages each, and the TMR district or council\'s phone number and email.',
    ] },
    { n: 32, date: '2026-10-13', items: [
      '<strong>🌊 Flood velocity in the digital twin.</strong> The 🧊 pane has a <em>Flood velocity</em> panel: '
        + 'the station card\'s indicative velocity worked out on the twin\'s own ground, in the channel by the gauge '
        + 'and at the station, for whatever level the water is at. Change the slope (the card\'s, one read along the '
        + 'channel, or your own) and the roughness (Chow\'s table, by what the site looks like) and the figures follow. '
        + '<em>Colour the water by its speed</em> shades the flood from pale (slow) to deep blue (fast), with a key on '
        + 'the stage, and <em>The flow line</em> — the channel the slope is read along — can be drawn on the ground, arrows downstream. '
        + 'From a station card: <em>How the velocity is worked out → 🧊 Work it out in the digital twin</em>. '
        + 'Indicative, and nothing is saved to the station.',
    ] },
    { n: 31, date: '2026-10-13', items: [
      '<strong>🎛️ Views for the left bar.</strong> A <em>View</em> box at the top of the bar picks what it lists: '
        + '<strong>All</strong>, <strong>Simple</strong> (no Export, Map Generator or Interference group), or '
        + '<strong>Field</strong> — what a site visit needs on a phone. Signed in, the new <em>Views</em> tab makes your '
        + 'own: rename groups, move tabs (or drag them), take out what you never use. They are saved to your account, so '
        + 'they follow you to every device. A tab a view leaves out is never lost — the find box still finds it.',
      '<strong>🔭 Look Around has a tab of its own.</strong> The AR station finder — hold a phone up and the stations '
        + 'the way it faces are pinned over the camera — is in the left bar now, under Stations & networks, instead of '
        + 'in the Stations map\'s side panel.',
      '<strong>🔑 Accounts for everyone.</strong> Anybody can now create a free account with an email address and a '
        + 'password. A Bureau address is approved as soon as it is confirmed; any other is approved by an administrator. '
        + 'An approved account sees the <strong>field photos</strong> and keeps its own views; forgot your password? '
        + 'Reset it from <em>Sign in</em>.',
    ] },
    { n: 30, date: '2026-10-13', items: [
      '<strong>◉ Survey marks are circles now.</strong> With a river gauge\'s pin now a triangle, the survey marks '
        + 'layer draws the circles a survey plan uses: a <strong>ring round a dot</strong> for a benchmark (a mark with '
        + 'an AHD height), a <strong>bold empty ring</strong> for a permanent survey mark with no height, and a larger, '
        + 'glowing ringed dot for a CORS site. A benchmark mapped as a station\'s site feature is a red bullseye. The '
        + 'legend keys the ones in view.',
    ] },
    { n: 29, date: '2026-10-12', items: [
      '<strong>📍 Pins say what a station is.</strong> On the Stations map a river height gauge is now a '
        + '<strong>triangle</strong> and a rain gauge stays a circle (a station that measures both is a triangle); a gauge '
        + 'read by hand is <strong>grey</strong>; and the Bureau\'s forecast and information locations are outlined in '
        + '<strong>purple</strong> and <strong>pink</strong>, as on its own flood maps. Each is a switch under '
        + '<em>Station pins</em> in 🗺️ Map display, and the legend keys them.',
      '<strong>👤 Owner.</strong> The Stations filters have an <em>Owner</em> block — the Bureau, Seqwater, any council, '
        + 'with a box to find one — and a <em>Gauge</em> block: what a station measures, who reads it, and whether the '
        + 'Bureau forecasts for it. In 🗺️ Map display, <em>Owner</em> draws one owner\'s stations alone, or everyone\'s '
        + 'but theirs.',
    ] },
    { n: 28, date: '2026-10-12', items: [
      '<strong>📌 Site features.</strong> Signed in, a station\'s card has a <em>Site features</em> pill beside '
        + '<em>Move pin</em>: put its orifice outlet, inspection pits, benchmarks and gauge boards on the map, and draw '
        + 'its orifice run from the shelter through the pits — click by click, by your phone\'s position, or as typed '
        + 'coordinates. The card lists what is mapped, and from zoom 16 the map draws every station\'s (🗺️ Map display, '
        + '<em>Site features</em>). <em>⬇ GeoJSON</em> takes a station\'s to QGIS or Google Earth.',
    ] },
    { n: 27, date: '2026-10-12', items: [
      '<strong>⛰️ 3-D view: Draw &amp; measure works there too.</strong> Lines, circles, boxes, pins and notes drawn on '
        + 'the Stations map now show in the 3-D view, laid over the ground with their measurements. The ✏️ tools work in '
        + '3-D as well: click the terrain to draw, double-click (or press Enter) to finish a line, and clicks snap to the '
        + 'station pins you can see. The repeater site finder\'s <em>Draw a circle</em> works in 3-D now too.',
    ] },
    { n: 26, date: '2026-10-11', items: [
      '<strong>📊 Plots: line and points together.</strong> In <em>Style</em>, <em>Points</em> now switches on beside '
        + '<em>Line</em> or <em>Step</em>, so the line carries a mark on every reading. Switch the line off to get points alone.',
    ] },
    { n: 25, date: '2026-10-11', items: [
      '<strong>📊 Plots: Undo and Redo.</strong> The first buttons on the chart toolbar step back through what you did on the '
        + 'tab — a filter, a toolbar choice, a pan or zoom, a drawn line, moved, edited or deleted readings, a removed series '
        + 'or an import — and forward again. Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) do the same; hover the button to see what '
        + 'it will undo.',
    ] },
    { n: 24, date: '2026-10-11', items: [
      '<strong>📊 Plots: filters per series.</strong> Each series you load has its own filters — the 3-5-7 test, rollovers, '
        + 'rate limits, quality codes and min/max. With more than one loaded, <em>Filters for</em> at the top of the Filters '
        + 'panel picks which series you are setting, and <em>Apply to all series</em> copies its settings to the rest.',
      '<strong>📊 Plots: Horizontal drag.</strong> A new <em>Drag does</em> choice: drag left or right to zoom the time axis to '
        + 'that span, leaving the vertical axis as it is.',
      '<strong>📊 Plots: a slimmer toolbar.</strong> The Fixed axis min/max boxes now sit on one line beside the axis buttons, '
        + 'and the toolbar buttons are shorter, so the chart gets more of the screen.',
    ] },
    { n: 23, date: '2026-10-11', items: [
      '<strong>📚 Knowledge base</strong>, a new group in the bar on the left, for lessons rather than tools. '
        + '<strong>🎓 Radio Propagation</strong> has moved into it from <em>Start here</em>.',
      'Five new lessons in it, adapted with permission from Mallee HydroTech\'s open training tools and credited on each '
        + 'tab: <strong>🪧 Staff Simulator</strong> (reading a levelling staff, marked as you go), <strong>📓 Survey '
        + 'Logbook</strong> (keeping and reducing a level book), <strong>♻️ Site Lifecycle</strong> (the life of a '
        + 'monitoring site, with scenarios to decide), and <strong>🏞️ Levelling Day</strong> and <strong>🛶 River Visit '
        + 'Day</strong> (a survey day and a routine site visit, step by step).',
    ] },
    { n: 22, date: '2026-10-09', items: [
      '<strong>📈 Station Health: All stations — sparklines.</strong> A new card lists every sensor heard in the window, a row '
        + 'each — the station\'s number and name, the sensor, and a sparkline of its readings across the same days — with '
        + 'the latest reading beside it. A sensor or station with a warning is highlighted the way the rest of the tab '
        + 'highlights it, its worst finding named, and those come first: a battery whose night lows are sliding shows its '
        + 'trend line and how fast it is falling. Pick a kind of sensor, show only those needing attention, or find a '
        + 'station by name or number; point at a line for a reading, and press a station\'s name to open it at that sensor.',
    ] },
    { n: 21, date: '2026-10-09', items: [
      '<strong>📊 ARRO Data is now <em>Plots</em></strong> — same place in <em>Data</em>, same chart, and it can now be '
        + 'drawn on. <strong>ƒ(t) function</strong> on the toolbar draws a function you type over the readings '
        + '(<code>t</code> is hours, <code>d</code> days — <code>2.4 + 0.05t</code>, <code>3·exp(−t/36)</code>, or a '
        + 'plain number for a horizontal line).',
      '<strong>Fit a curve to readings you pick.</strong> Set <em>Drag does</em> to <b>Select</b>, drag a box over a '
        + 'stretch, and <b>fit a curve</b>: a straight line, quadratic, cubic, exponential, a recession to a baseline, or '
        + 'whichever of them fits best — drawn solid over the readings and dashed past them, with its equation and r². '
        + '<b>Draw</b> sketches freehand on the chart and <b>Ruler</b> rules a straight line labelled with its slope per '
        + 'hour. All of them are listed under <em>Your lines</em> and go into the PNG and SVG downloads; Field Data has '
        + 'them too.',
    ] },
    { n: 20, date: '2026-10-09', items: [
      '<strong>📏 Level Survey</strong>, in a new group, <em>Surveying</em>: a station\'s levels surveyed on a phone. Book the '
        + 'run rise and fall a sight at a time and it is reduced as you go — the three checks, the misclose, the gauge boards '
        + 'against their face values, the water check — with a final field check saying what is left. It works with no '
        + 'signal, keeps everything on the phone, and sends it to Flood-Net, filed under its station, when there is one.',
      '<strong>📷 Read it off the display.</strong> Beside every reading, the camera reads the number off a digital level\'s '
        + 'screen for you to accept or correct, and keeps the picture — cut to the screen and compressed to tens of '
        + 'kilobytes — as the evidence behind the number. It reads a level\'s serial plate the same way, and your levels '
        + 'and staffs are kept in a list to pick from.',
      '<strong>🎯 Two-Peg Test</strong> and <strong>📖 How to Survey</strong>: the collimation check with its error worked out '
        + 'as you go, linked to the surveys done with that level; and a step-by-step refresher, with a worked example to '
        + 'practise on.',
      'Surveys export as an <strong>Excel workbook</strong>, a CSV, or a package with every photo. An administrator reviews a '
        + 'filed survey and applies what it found — gauge zero, benchmarks, the sensor reference, an offset correction — to '
        + 'the station; gauge zero is now an administrator\'s to change.',
    ] },
    { n: 19, date: '2026-10-09', items: [
      '<strong>Fade margins, calibrated against the whole network.</strong> The field allowance is now fitted to every '
        + 'station\'s attenuator tests on file — several hundred stations, not one region\'s — and is '
        + '<strong>12 dB</strong>. Most figures go up a few decibels. A test is read as the step its attenuator took: '
        + '3 dB on most, 1 dB where a reading is off that grid.',
      '<strong>📐 Network Review: the model against every attenuator test.</strong> One button prices every tested '
        + 'station\'s paths and shows how far the model is out — by distance, by hub and by basin — and names the hubs '
        + 'whose stations all read 10 dB better or worse than modelled: a mast, an antenna or a position the register '
        + 'is missing. The register panel also checks each repeater and base against the 5 m LiDAR.',
      '<strong>LiDAR, where it matters.</strong> The link budget card can price a path over Geoscience Australia\'s '
        + '5 m LiDAR round its ends and wherever the ground comes near the line of sight, with ~30 m terrain between. '
        + 'It is a setting, not the default: held against the field\'s tests it was no better, until the register\'s '
        + 'positions and heights are as sharp as the ground.',
    ] },
    { n: 18, date: '2026-10-08', items: [
      '<strong>🎓 Radio Propagation</strong>, a new tab under <em>Start here</em>: how radio carries a reading from a '
        + 'gauge to a base, in pictures that move. A 3-D catchment shows the wave spreading in every direction, the '
        + 'shadow behind a mountain, trees that are nearly transparent at 150 MHz, echoes off silos and a scarp, and '
        + 'repeaters relaying what they heard — a flipped bit becoming a ghost address. Below it: echoes adding up or '
        + 'cancelling, a path over a ridge at four frequencies, two keyings colliding bit by bit, and why repeaters wait.',
    ] },
    { n: 17, date: '2026-10-08', items: [
      '<strong>Fade margins, calibrated against the field.</strong> The link budget card, the fade-margin map, the '
        + 'profile\'s readout and polar coverage now price a path with Longley–Rice over the terrain, less a '
        + '<strong>16 dB field allowance</strong> fitted to attenuator tests on site — instead of standing the land cover '
        + 'on the profile, which read tens of decibels too low. Repeaters and bases are modelled on a 10 m mast, and an '
        + 'end surveyed below the terrain tiles is stood on them. Most figures go up, and now sit within a few decibels '
        + 'of what the attenuator finds — read as the 3 dB steps it finds them in; the old land-cover model is still in '
        + 'the card\'s propagation settings.',
      '<strong>📐 Network Review</strong>, a new tab for administrators under <em>Admin</em>: every field station\'s '
        + 'fade margin to every repeater, base or proposed site at once, beside what the attenuator last measured — and '
        + 'how Flood-Net\'s figures compare with Radio Mobile\'s.',
    ] },
    { n: 16, date: '2026-10-08', items: [
      '<strong>📸 Field Camera</strong>, a new tab under <em>Site visits</em>: take site photos in Flood-Net, each '
        + 'stamped the way Solocator stamps them — the compass ribbon and the heading (true north), the position and its '
        + '±, the height and its datum, the town and the time — with the <strong>station</strong> on it too. The station '
        + 'is suggested from where you stand and which way the camera faces; tap another to change it.',
      'Every photo is kept on the phone first, so a site with no signal loses nothing, then <strong>uploads by '
        + 'itself</strong> into Field Photos under that station as soon as there is a signal and you are signed in — the '
        + 'list on the tab says where each one is. <strong>📷</strong> uses the phone\'s own camera app instead, and is '
        + 'stamped the same way.',
    ] },
    { n: 15, date: '2026-10-08', items: [
      '<strong>📡 Polar radio coverage in 3-D.</strong> A coverage plot now lies on the ground when you tilt the map '
        + 'with ⛰️ — running up the valleys and stopping at the ridges — in the same colours, and a new threshold '
        + 're-colours it in place. It is still the best case: no antenna patterns, no trees.',
    ] },
    { n: 14, date: '2026-10-08', items: [
      '<strong>ALERT2 / ERT-A2</strong> now reads the receiver\'s lines by the ALERT2 specification. An ALERT2 '
        + 'gauge\'s own report — battery, stage, rain and the rest — is decoded and sent instead of being thrown away '
        + 'as corrupt, frames received after noon keep their own time instead of landing twelve hours early, and '
        + 'test frames are shown as test. The Serial Monitor\'s ERT-A2 card does the same, and says whether the '
        + 'network\'s time stamps are UTC or local time.',
    ] },
    { n: 13, date: '2026-10-08', items: [
      '<strong>🚗 Directions</strong> on the station card, beside <em>Copy lat, lon</em>: one press opens driving '
        + 'directions to the station from wherever you are — in Apple Maps on an iPhone, iPad or Mac, and in Google '
        + 'Maps anywhere else.',
    ] },
    { n: 12, date: '2026-10-08', items: [
      '<strong>Reset north in the digital twin.</strong> The compass in the top right of the 3-D view is now a '
        + 'button: press it to turn the view back to face north, keeping its tilt.',
    ] },
    { n: 11, date: '2026-10-08', items: [
      '<strong>Ask Claude</strong>, in <em>Station Health</em>, is now the <strong>AI briefing</strong>, and works with '
        + 'the AI of your choice. Where Claude cannot be reached — a network that blocks Anthropic — or you use '
        + 'another AI, such as Copilot, <strong>⤓ Download the briefing pack</strong>: one text file with the '
        + 'instructions, the findings and the stations that need attention in full. Attach it to a chat and ask the '
        + 'AI to follow it, then paste its answer back into the card to see the stations as links. It is under '
        + '⤓ Export too.',
    ] },
    { n: 10, date: '2026-10-07', items: [
      '<strong>Airtime</strong>, in <em>Station Health</em>: which stations\' transmissions land on top of each other at '
        + 'each base station, and whether the ones that do come with more corrupted copies. Every hour of the week laid '
        + 'over one shows the busy minutes — often the top of the hour — and who checks in them.',
      'Each station\'s <strong>check time</strong>, learned from what was heard, and how its logger seems to keep it: '
        + 'steady, drifting, jumped after a restart, or randomised. Where two stations\' checks keep landing together, '
        + 'it suggests the <strong>nearest clear time to move one to</strong>, and how to set it for that kind of '
        + 'logger — and which pairs of repeaters to give <strong>different delays</strong>. <strong>Export check '
        + 'times</strong> saves the list as a spreadsheet.',
    ] },
    { n: 9, date: '2026-10-07', items: [
      '<strong>🗺️ Radio Path Maps lists the maps on the right</strong> instead of leaving it blank: every map, '
        + 'each with its region, catchments, radio networks, the places it covers, its sheet size and date, and a '
        + 'small picture of the sheet so you can spot one by its look. The basin drawing, the region chips and the '
        + 'search box on the left filter the list; a station search puts the maps that station is likely to be on '
        + 'first and says why. <strong>Tiles</strong> shows the pictures big, <strong>Sort</strong> orders by '
        + 'region, name or newest, and <strong>‹ Back to list</strong> leaves a map.',
      'Maps now open inside Flood-Net on floodwarning.net — the site had been refusing to show its own PDFs '
        + 'in the viewer.',
    ] },
    { n: 8, date: '2026-10-07', items: [
      '<strong>The 3-D map says how to move it.</strong> Opening ⛰️ 3-D puts a hint at the foot of the view — '
        + 'drag to move, right-drag or Ctrl-drag to turn and tilt, wheel to zoom (on a phone: pinch, twist, and two '
        + 'fingers up or down to tilt) — which folds to a <strong>?</strong> after a few seconds; the '
        + '<strong>?</strong> brings it back. The 🎚️ 3-D panel lists the mouse, touch and keyboard controls too.',
      '<strong>The digital twin now moves the same way as the 3-D map.</strong> A drag moves the ground and a '
        + 'right-drag (or Ctrl-drag) turns and tilts — it used to be the other way round. The arrow keys move it, '
        + 'Shift with them turns and tilts, a double-click zooms in, and on a phone one finger moves it, a twist '
        + 'turns it and two fingers slid up or down tilt it.',
      'The <strong>compass</strong> and <strong>tilt</strong> buttons under ⛰️ now work on the digital twin '
        + 'too: face north, look straight down, and back. The twin\'s Orientation button is now '
        + '<strong>🔄</strong>, so 🧭 means "face north" everywhere.',
    ] },
    { n: 7, date: '2026-10-07', items: [
      '<strong>📲 Offline &amp; Install</strong>, a new tab under <em>Start here</em>: what Flood-Net does with no '
        + 'signal, what this device has saved and when, <strong>Get this device ready for no signal</strong> to save '
        + 'the rest in one go, and how to put Flood-Net on your home screen in the browser you are using — with an '
        + '<strong>Install</strong> button where the browser offers one. It also says plainly what does not work with '
        + 'no signal.',
      'One visit with a signal is now enough: the station list and the inspection sheets\' pick-lists are saved '
        + 'along with the app.',
    ] },
    { n: 6, date: '2026-10-07', items: [
      '<strong>Opens with no signal.</strong> A device that has opened Flood-Net before opens it again out of range, '
        + 'with the station list it last had — the header says it is a <strong>saved copy</strong>, and how old — and '
        + 'the inspection and maintenance sheets ready to start. On a phone it can be added to the home screen, and '
        + 'opens like an app.',
      'A page opened from the saved copy looks, once there is a signal, for a newer version, and says when there is '
        + 'one — <strong>Reload now</strong> or <strong>Later</strong>. It never reloads by itself, so a sheet half '
        + 'filled in is never lost.',
    ] },
    { n: 5, date: '2026-10-07', items: [
      '<strong>⤓ Export</strong> in the banner: what the tab you are on can save as a file, in one place — the station '
        + 'list as CSV, GeoJSON or KML (with the filters you have set), a chart, a table, a drawing. A tab with nothing '
        + 'to save says so, and why.',
      'Every file Flood-Net saves is named <strong>floodnet-…</strong>, so a download folder sorts them together.',
    ] },
    { n: 4, date: '2026-10-07', items: [
      '<strong>A station\'s health on its card.</strong> Under its owner, a station\'s card on the Stations map says '
        + 'when it was last heard, how its battery is doing night to night, and what is wrong with it — each line opens '
        + '<em>Station Health</em> on that station.',
      '<strong>Colour pins by health</strong>, in 🗺️ Map display: every pin OK, watch, fault or no data — with its size '
        + 'and a ring as well as its colour, and a key in the legend.',
    ] },
    { n: 3, date: '2026-10-07', items: [
      '<strong>No more browser pop-ups.</strong> Where the browser used to stop the page to ask <em>OK or Cancel?</em>, '
        + 'Flood-Net asks in a dialog of its own, and the button that acts says what it does — <em>Delete the station</em>, '
        + '<em>Revoke the token</em>, <em>Remove the drawings</em>. How something went is said in a note at the foot of the '
        + 'window; a failure stays there until you dismiss it.',
      'On a phone, or in a browser without Web Serial, the nav marks the <strong>Serial Monitor</strong> 🖥️: it needs '
        + 'Chrome, Edge or Opera on a computer to reach a device on a cable.',
    ] },
    { n: 2, date: '2026-10-07', items: [
      '<strong>Flood classes on the charts.</strong> On <em>ARRO Data</em> and <em>Field Data</em>, a level series\' card '
        + 'has <strong>Flood classes</strong> and <strong>AEP levels</strong>: tick either to draw the station\'s minor, '
        + 'moderate and major levels, or its AEP levels, as labelled lines across the chart — and into the PNG and SVG '
        + 'exports. Each is drawn in the series\' own datum, on the gauge or in metres AHD; one that cannot be placed '
        + 'is left out, and the card says why.',
    ] },
    { n: 1, date: '2026-10-07', items: [
      '<strong>The address bar says where you are</strong> — the tab, the station whose card is up and the map\'s '
        + 'view — so a bookmark, a reload or a link sent to somebody opens exactly that. <strong>🔗 Copy link</strong> on a '
        + 'station\'s card makes one. Back and forward move between tabs and stations.',
      '<strong>🔎 Search</strong> in the banner, or <kbd>Ctrl</kbd>+<kbd>K</kbd> anywhere: a station by name, number or '
        + 'ALERT address, a place, a tab or an action, in one box.',
      '<strong>Loading says what it is doing</strong> — which source it is asking and how much has arrived — and if '
        + 'nothing answers, what was tried, with <em>Try again</em>.',
      'A first visit opens the <strong>Site Map</strong>, the app\'s guide to every tab. After that the app opens on '
        + 'the tab you used last.',
      '<strong>🌗 Theme</strong> follows this device\'s light or dark setting unless you pick one — and there is a '
        + 'fourth, <strong>Sunlight</strong>: black on white with heavier lines on the map, for a screen read outdoors.',
    ] },
  ];

  const latest = () => ENTRIES.length ? ENTRIES[0].n : 0;

  function seen() {
    try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch (_) { return latest(); }
  }

  function markSeen() {
    try { localStorage.setItem(SEEN_KEY, String(latest())); } catch (_) {}
    sync();
  }

  const unseen = () => ENTRIES.filter(e => e.n > seen());

  function sync() {
    const btn = document.getElementById('btn-whatsnew');
    if (btn) btn.hidden = !unseen().length;
  }

  function dateText(iso) {
    const d = new Date(`${iso}T00:00:00`);
    return Number.isNaN(d.getTime()) ? iso
      : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  // Every entry, newest first, the unseen ones marked — then they are seen.
  function open() {
    const fresh = new Set(unseen().map(e => e.n));
    Modal.open({
      title: 'What\'s new in Flood-Net',
      html: `<div class="wn">${ENTRIES.map(e => `
        <section class="wn-entry${fresh.has(e.n) ? ' is-new' : ''}">
          <h3 class="wn-date">${esc(dateText(e.date))}${fresh.has(e.n) ? ' <span class="wn-tag">new</span>' : ''}</h3>
          <ul>${e.items.map(i => `<li>${i}</li>`).join('')}</ul>
        </section>`).join('')}</div>`,
    });
    markSeen();
  }

  // init.js, once.
  function start() {
    if (typeof Route !== 'undefined' && Route.newDevice()) markSeen();
    else sync();
  }

  return { start, open, entries: ENTRIES };
})();
