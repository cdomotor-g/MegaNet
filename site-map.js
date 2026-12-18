// MegaNet — site-map.js
//
//   SiteMap   the Site Map tab: a guide to every other tab, for somebody who has
//             not met them yet — how the screen is laid out, the groups the
//             tabs are filed under and the order the work moves through them,
//             everyday jobs with the tab each is done on, and a card per tab
//             saying what it is for and when to reach for it. And the gold
//             leader that runs from any of those to the tab's own button in the
//             bar on the left, so the guide teaches where things are as well as
//             what they do.
//
// After core.js (TABS, TAB_LIST, HELP, esc, slug, registerTabTeardown) and
// app.js (switchTab, focusNavFind, setHelpCollapsed); before init.js. Nothing
// here runs at load: renderMain() calls render() and init().
//
// ── What it says, and where that comes from ──────────────────────────────────
//
// The tabs, their groups, their icons and their order are TABS — read, never
// restated, so a tab added to the nav is on this page the moment it is added.
// What each one is *for* is GUIDE below: a sentence and two or three jobs,
// written for this page. HELP is the manual, and its summaries run to a
// paragraph or, for Stations, a page; a newcomer scanning twenty-six cards needs
// the first line of the manual, not all of it. A tab with no GUIDE entry still
// gets a card — the first sentence of its HELP summary, marked data-fallback —
// and `npm run nav` fails on that mark, so the gap is noticed rather than
// shipped.
//
// "Goes with" on each card is HELP[id].related: the app's own statement, written
// a tab at a time, of which tabs belong beside which (core.js says how the nav's
// groups were cut from the same graph).
//
// ── The leader ───────────────────────────────────────────────────────────────
//
// The same idea as the station card's line to its pin (map-leader.js), and the
// same gilt — cased in near-black, a pale line down the middle — so it reads as
// the app's one way of saying "this, there". Anything on the page carrying
// data-sm-point is a source: pointed at, or holding focus, a line runs from it
// to a ring round its target in the shell. The target is named, not stored:
//
//   tab:<id>       that tab's button in the nav (found by its data-tab)
//   group:<slug>   a whole group in the nav, heading and all
//   nav / find     the nav itself, or its find box (🔎 on the icon rail)
//   dock / banner  ❔ in the side panel's strip, the banner's buttons
//
// …and re-found every frame while a line is up, because the shell under it is
// not still: renderTabs() rewrites the nav's markup on a collapse, the nav and
// the page scroll independently, and the nav's width slides. One svg, fixed over
// the window, in client pixels; a requestAnimationFrame loop that only touches
// the DOM when a number has moved, and only runs while something is pointed at.
//
// Where the target is not on screen the line says where it went instead: a nav
// put away behind ☰ on a phone gets the line at ☰, and a button scrolled out
// of the nav's own scroller is scrolled into it. A tab hidden by the nav's find
// box gets no line rather than a wrong one.

const SiteMap = (function () {
  // ── What each tab is for ───────────────────────────────────────────────────
  // what: one sentence. use: the jobs somebody would come to it for. note: the
  // one thing about access worth knowing before you go. Plain text; escaped.
  const GUIDE = {
    home: {
      what: 'The front page: how the network is right now, the six things used most as big tiles, and every other tab as a small one.',
      use: [
        'See at a glance how many stations are OK, on watch or at fault',
        'Get to the map, Nearby, Station Health, an inspection, the camera or Look Around in one press',
      ],
    },
    capabilities: {
      what: 'Everything Flood-Net can do, a line each — every tool, map layer and outside source, and who each one is for — with a box to search them and a link to where each is done.',
      use: [
        'Find out whether Flood-Net can do something, and where',
        'See which map layers come from outside sources, and whose',
        'See which tools are for admins or editors only',
      ],
    },
    videos: {
      what: 'Short drawn videos about Flood-Net, said by the Droggies — a welcome to the whole of it, and how-tos that each show one job.',
      use: [
        'Watch the welcome before you start, or show it at the start of a meeting',
        'Play a video full screen in a meeting room, a clicker moving it on',
        'Send somebody the link that opens a video ready to play',
      ],
    },
    offline: {
      what: 'Flood-Net with no signal: what this device has saved, a button that saves the rest, and how to put it on your home screen.',
      use: [
        'Get a phone or laptop ready before heading out of signal',
        'Install Flood-Net as an app, with the steps for your browser',
        'See what works with no signal, and what does not',
      ],
    },
    views: {
      what: 'What the bar on the left lists: All, Simple without the desk-bound radio work, Field for a site visit, or a view of your own.',
      use: [
        'Pick Field on a phone so the bar lists only what a site visit needs',
        'Make a view of your own — rename groups, move tabs, take out what you never use',
        'Have the same views on every device you sign in on',
      ],
      note: 'Picking a view needs no account; making one is saved to yours.',
    },
    biterrors: {
      what: 'A lesson in why readings arrive wrong — every fault the Bit Bench shows, in depth: what it is, what it does to the bits, its fingerprint, how to confirm it and what fixes it.',
      use: [
        'Learn to tell a radio fault from a wiring fault by the readings alone',
        'Read up on intermodulation, crystal drift or a PLL slow to lock before a site visit',
        'Work out the intermodulation products of two transmitters near a site',
      ],
    },
    swr: {
      what: 'The power and SWR meters in the field kit, drawn and worked: how to put one in a station\'s antenna line, what it measures, and what its readings mean — with the power shown going up the line and coming back.',
      use: [
        'Type what your meter reads and see what it means, and what to do about it',
        'Learn the SW-102, the SWR-400 or the 3030 before a site visit',
        'See what water in the coax, a loose N-type or a bad jumper does to the readings',
        'Work out whether a decibel lost matters, from a station\'s fade margin',
      ],
    },
    pinouts: {
      what: 'The connectors a site visit meets, drawn pin by pin — RS-232, the ALERT stations and their radios, the loggers and modems, the HS40 bubbler — with the cables made of them and where each pinout came from.',
      use: [
        'Find which pin is which on a DB9, a radio plug or a logger\'s terminals',
        'Buzz out a null modem or a radio cable, wire by wire',
        'Check a 4–20 mA loop has the voltage to drive the sensor',
      ],
    },
    licensing: {
      what: 'What the network\'s transmitters and receivers need by way of an ACMA radio licence, in plain words — who needs one, how one licence covers a repeater and its gauges, the 30 km question, the limits on power and timing, and antennas and EIRP taken apart — with every rule opened in its own document.',
      use: [
        'Find out whether a station needs a licence of its own, six questions at most',
        'Settle what 30 km means: the law, the licence and ACMA\'s plan side by side',
        'Check a gauge\'s radio, cable and antenna against the limits for a remote station',
        'Learn what EIRP, dBi and isotropic mean, and what each antenna\'s pattern looks like',
        'See whether a transmitter must carry a label, and what goes on it',
      ],
    },
    a2firmware: {
      what: 'An ERT-A2 on the bench, simulated from real units\' logs: demos of its firmware upgrade and of settings changed from its menus, and its console to explore yourself.',
      use: [
        'Explore the A2\'s menus before you are at one, and change things without breaking a station',
        'Watch the whole upgrade, or just the host, the bootloader or the radio, before doing it on site',
        'Paste a unit\'s versions and see which parts it needs',
        'Get a USB stick ready: the four files and a FAT32 format',
        'Work out where it stopped from D1 to D4',
      ],
    },
    a2config: {
      what: 'Three ERT-A2 sensor set-ups from a configuration guide, a step at a time with pictures of its console: a river level in steps, and rain at 0.2 mm sent every tip or every 5 tips.',
      use: [
        'Change a river sensor from millimetres to steps',
        'Set a rain gauge to 0.2 mm a tip, sent every tip or every 5 tips',
        'Learn what Display Scaling and Report Sensitivity do before you are at a unit',
      ],
    },
    qsim: {
      what: 'The Path test\'s send-from-the-radio panel against a pretend Quansheng, repeater, base and database: the burst followed leg by leg, and the fade-margin test by stepping the radio\'s power down.',
      use: [
        'Try sending a test address from the radio before you are on site',
        'See what it looks like when the repeater, the way back or the base is the broken part',
        'Watch the fade-margin test read a path\'s margin back at 1 W, 5 W and 25 W',
      ],
    },
    propagation: {
      what: 'A lesson in how radio carries a reading from a gauge to a base — waves, shadows, trees, echoes, collisions and repeater delays — in pictures that move.',
      use: [
        'See a wave spread over a 3-D catchment, round a mountain and off a building',
        'Understand why a bit flips, and how a reading ends up on a ghost address',
        'Learn why repeaters wait, and why trees barely matter at 150 MHz',
      ],
    },
    stations: {
      what: 'The whole network on one map, with the station list, its filters and every station\'s details in the side panel beside it.',
      use: [
        'Find a station by name, number or ALERT address and see where it stands',
        'Draw a line between two sites for its elevation profile and link budget',
        'Tilt the map into 3-D, or open a station\'s digital twin from close in',
        'Edit a station\'s record, or propose a new site (sign in first)',
        'Map a station\'s orifice outlet, pits, benchmarks, boards and orifice run (sign in first)',
      ],
    },
    lookaround: {
      what: 'Hold a phone up and turn round: the stations the way it faces are pinned over the camera\'s picture, nearest first.',
      use: [
        'Work out which way a station is from where you stand, and how far',
        'Tell which mast on the skyline is which repeater',
        'Tap a pin for the station\'s number and ALERT IDs, then open it on the map',
      ],
    },
    maps: {
      what: 'The printed radio-path PDF map sheets, browsed by region.',
      use: [
        'Click a basin on the Queensland drawing to list its sheets',
        'Type a station name or address to find the sheet it is on',
      ],
    },
    passranges: {
      what: 'Which repeaters pass each station\'s ALERT addresses on, which stations no repeater covers, and how full the addresses are.',
      use: [
        'Type a station or an address to see which repeaters carry it',
        'Find orphans — stations no repeater covers',
      ],
    },
    pathtest: {
      what: 'Addresses to send from the field to test the radio path to one repeater, and whether they reached a base station.',
      use: [
        'Pick a repeater and get addresses only it passes on',
        'Measure a path\'s fade margin with stepped addresses through an attenuator',
        'Check Flood-Net for what arrived, or have a Quansheng radio send and check for you',
      ],
    },
    repeaters: {
      what: 'Every repeater: a map of the links between them, and a table of each one\'s pass ranges beside what it is heard relaying, its carrier and the stations it passes on.',
      use: [
        'See which stations a repeater passes on, and open any of them on the Stations tab',
        'Check a repeater\'s pass ranges on record against what the base stations hear it relay',
        'Sort the repeaters by carrier offset, addresses or links, and save the list as a CSV',
      ],
    },
    repdelays: {
      what: 'What each repeater\'s delay should be, so repeaters relaying the same reading never send their copies on top of each other.',
      use: [
        'Look up the delay to program into a repeater on your next visit',
        'See which repeaters share readings and need their delays set together',
        'See how many collisions a longer delay than a second would clear',
      ],
    },
    export: {
      what: 'Builds the set of CSV files Radio Mobile needs, for the networks you tick.',
      use: [
        'Model a network\'s coverage in Radio Mobile',
        'Export just the networks you are planning, not the whole file',
      ],
    },
    mapgen: {
      what: 'Composes a true-to-scale map sheet — stations, rivers, contours, a title block — to print or laser-cut.',
      use: [
        'Print an A4 map for a field trip, or save it as PDF or SVG',
        'Cut stacked terrain layers on a K40 laser',
      ],
    },
    rf: {
      what: 'Licensed transmitters near each repeater, out of the ACMA register, ranked by how likely they are to step on it.',
      use: [
        'See every licensed carrier around a repeater\'s receive channel',
        'Test whether corrupted readings cluster in business hours',
      ],
    },
    rfchanges: {
      what: 'What changed on the air, and when, according to the ACMA register.',
      use: [
        'Line a station going bad up against a new licence appearing near it',
        'Paste corruption counts to chart them against the changes',
      ],
    },
    workbench: {
      what: 'Works one interference case end to end: the candidates, the competing explanations and the next thing to check.',
      use: [
        'Score five explanations side by side for the stations affected',
        'Decide what to look at on the next site visit',
      ],
    },
    reception: {
      what: 'What the receivers heard, where, and how strongly — and which transmitter is sending bad copies.',
      use: [
        'Map a drive survey\'s signal strength',
        'Compare a candidate repeater or base site against what the network hears',
        'Find the repeater that flips bits in what it relays',
      ],
    },
    bitflipper: {
      what: 'What else could this ALERT address have been? Every variant one or more bit-flips away, checked against the station file.',
      use: [
        'Explain a reading that arrived on an address nobody owns',
        'Open it straight from a sensor row\'s Flip link in the station editor',
      ],
    },
    signalroutes: {
      what: 'What comes in from where: every burst the base stations heard followed back to the field station or repeater that sent it, by its carrier, against the pass ranges on record and by protocol.',
      use: [
        'See which field stations come in through which repeaters',
        'Check a repeater\'s pass ranges on record against what it actually relays',
        'See what arrives on ALERT2 and what on legacy ALERT — and whether anything is Enhanced iFLOWS',
      ],
    },
    flipsources: {
      what: 'Who is corrupting the network\'s ALERT readings: every corrupted copy put down to the repeater that sent it, by its carrier or its pass range.',
      use: [
        'Find the repeater or two behind the bit flips',
        'See which stations are being corrupted, into what, and at what hours',
      ],
    },
    bitbench: {
      what: 'A bench for the bits a station sends: numbers as binary, a real ALERT frame, and fourteen faults — from noise and echoes to a drifting crystal or a wire on the wrong pin — each shown happening to the frame.',
      use: [
        'Work out what kind of fault could have corrupted a station\'s readings',
        'See where each fault happens, toured on a model site in 3-D',
        'See a fault\'s fingerprint — where in the frame, which way, what got through',
        'Paste in readings that look wrong and let it name the pattern',
        'Play whodunnit: name a fault from its fingerprint alone',
      ],
    },
    network: {
      what: 'The Bit Flipper\'s question for the whole network at once: addresses as nodes, ghosting between them as lines.',
      use: [
        'Spot clusters of addresses that can ghost onto each other',
        'Check an address is clear before giving it to a new sensor',
      ],
    },
    packets: {
      what: 'Decodes and encodes ALERT and ERTS messages against the Bureau\'s specification, bit by bit.',
      use: [
        'Paste a frame or hex and see every field coloured in',
        'Check the CRC and check bits of a suspect message',
      ],
    },
    alert2: {
      what: 'Decodes what an ELPRO ERT-A2 puts out on its serial ports.',
      use: [
        'Paste or drop a capture and read each frame',
        'Watch a PuTTY log as it grows',
      ],
    },
    hfem: {
      what: 'Decodes the Bureau\'s Hydro Field Event Message lines a logger sends when a sensor trips.',
      use: [
        'Paste one message or a whole capture to decode it',
        'Build a message to test a logger with',
      ],
    },
    serial: {
      what: 'Live receivers in the browser: radios, ERT-A2s and RTL-SDR sticks over USB or a serial port.',
      use: [
        'Decode ALERT off the air with an RTL-SDR stick',
        'Turn a Quansheng radio into a live ALERT dashboard',
        'Follow PuTTY\'s log where the browser cannot open the port',
      ],
    },
    arro: {
      what: 'Opens a station\'s page in ARRO (Contrail), where its telemetry lives.',
      use: [
        'Jump to a station\'s telemetry by name, number or raw id',
      ],
    },
    arrodata: {
      what: 'Charts ARRO\'s sensor CSV exports in the browser, with the Bureau\'s 3-5-7 continuity filter.',
      use: [
        'Drop in a sensor CSV to chart it — nothing is uploaded',
        'Find noise and drop-outs the filter would remove',
      ],
    },
    field: {
      what: 'Charts the readings stations sent to the Flood-Net datastore, with the same chart and filter as Plots.',
      use: [
        'Plot a station\'s rainfall or river level over any window',
        'Put a station\'s sensors side by side',
      ],
    },
    msglog: {
      what: 'Every message the datastore accepted, newest first: who sent it, the raw value and the way it came in.',
      use: [
        'Wait for a test transmission to land (Follow re-checks every 30 s)',
        'Trace the pathway a reading took to get here',
        'See a raw count worked out in volts or millimetres',
      ],
    },
    telemetry: {
      what: 'Charts what the base stations hear: how much comes in, how much of it decodes, ALERT against ALERT2, channel against channel and base station against base station.',
      use: [
        'See whether a channel or a base station is decoding worse than it was',
        'Build your own chart: any measure, split and side by side as you like',
        'Find the links near the edge, and the addresses only one base station hears',
      ],
    },
    health: {
      what: 'What the readings say about each station and the network carrying them, ranked by what needs doing.',
      use: [
        'Start the day with the "needs attention" list',
        'Look into silent stations, sliding batteries or blocked gauges',
        'See whose check signals land on top of each other, and which check time or repeater delay to change',
        'Ask Claude to investigate and write the briefing',
      ],
    },
    bulletins: {
      what: 'The network\'s last day or week as a short animated news bulletin. The bulletin service is paused for now due to cost constraints, so this tab says so.',
      use: [
        'Check whether the bulletin service has been switched back on',
      ],
    },
    nearby: {
      what: 'The stations closest to where you stand, nearest first, with how far and which way.',
      use: [
        'Work out which station you are at, and which is next',
        'Start a station\'s inspection, its photos or the drive there from one screen',
      ],
    },
    inspections: {
      what: 'The six paper inspection sheets as one form, shaped by each station\'s configuration.',
      use: [
        'Fill in an inspection on a tablet at site — drafts keep on the device with no signal',
        'Record calibrations, readings and photos as you go',
      ],
    },
    maintenance: {
      what: 'The council maintenance tasks sheet: who owns a site, what condition it is in and who to ring.',
      use: [
        'Record a site\'s condition, access and vegetation',
        'Find the owner and the council contact',
      ],
    },
    history: {
      what: 'Every past inspection and maintenance form, read back the way the paper sheet is laid out.',
      use: [
        'Check what was done on the last visit before you go',
        'Print a record to A4 or export them as CSV',
      ],
      note: 'Sign in to read the records.',
    },
    camera: {
      what: 'Take site photos stamped like Solocator\'s — heading, position and ±, height, station and time — that upload by themselves.',
      use: [
        'Photograph a site with the station suggested from where you stand and which way you face',
        'Keep shooting with no signal — the photos wait on the phone and go up later',
      ],
      note: 'Sign in to upload; photos taken signed out wait on the device.',
    },
    photos: {
      what: 'Photos from the field, filed by where they were taken — from the camera\'s GPS, or read off the picture.',
      use: [
        'Drop in a handful, a folder or a zip after a trip',
        'See each one as a pin on the map and in a station\'s digital twin',
      ],
    },
    admin: {
      what: 'Where the station data comes from, and the housekeeping around it.',
      use: [
        'Load the station list from a file, GitHub or the datastore',
        'See which source is on screen, and take a snapshot',
        'Administrators: users, the sign-in allowlist and the dashboard',
      ],
    },
    basestations: {
      what: 'Every base station and ingest point: whether it is checking in, its receivers and uplink, and what needs a look.',
      use: [
        'Check a base station\'s health without going to site',
        'Change a setting, restart it or install an update remotely',
      ],
      note: 'Administrators only.',
    },
    backbone: {
      what: 'State of the backbone: the repeaters ranked by what has gone wrong with each over a period you pick — off air, corrupted relays, a carrier off the fleet, power, pass ranges against the air — each with its evidence and what it points to.',
      use: [
        'Run through the repeaters most at fault, worst first, in a meeting',
        'See the evidence that a repeater\'s hardware or site is corrupting what it relays',
        'Take the ranking away as a CSV, or the summary as text',
      ],
    },
    investigations: {
      what: 'Write-ups of strange data and what was behind it, newest first: each leads with the answer, shows the evidence in figures, and says what is proven and what is still open.',
      use: [
        'Find out why a station\'s chart looks wrong before chasing it yourself',
        'Read, print or pass on a two-page report on a problem',
        'See what has been established about a repeater, and what to check next',
      ],
    },
    methodology: {
      what: 'How the network\'s health is judged, in words: the data each assessment reads and the rule it decides by, with its numbers — down to how a bit flip is caught, how we know it is one, and how it is put down to the transmitter that made it.',
      use: [
        'Find out how a finding on Station Health or Backbone was decided before acting on it',
        'See how corrupted copies and ghosts are told apart from real readings',
        'Check the thresholds and the limits of what the methods can see',
      ],
    },
    tasks: {
      what: 'The jobs handed to a team, each at a station: who has it, how far it has got and when it is due, with a thread of every change and note — and the teams themselves.',
      use: [
        'See what your team has to do, and move a job on as it goes',
        'Hand a job to a team, or check what SoRT\'s forum handed over before it is made',
        'See who is on your teams; owners add and take off members',
      ],
      note: 'Administrators and the people on a team.',
    },
    review: {
      what: 'A network reviewed the way a planner does it: every station\'s fade margin to every repeater, base or proposed site, beside what the attenuator found on site.',
      use: [
        'See which stations have two good paths, one, or none',
        'Try a repeater on a different hill before anybody climbs it',
        'Read a Radio Mobile figure against Flood-Net\'s, and both against the field',
      ],
      note: 'Administrators only.',
    },
    a2plan: {
      what: 'A draft plan for management of moving the network to ALERT2 — equipment, where, when, how many people and how much — worked from the register.',
      use: [
        'Put the equipment, timeline, FTE and cost in front of management',
        'Ask "what if we did it another way" with sliders, and see the plan move',
        'Print it, or take it away as a workbook',
      ],
      note: 'Administrators only.',
    },
    tdma: {
      what: 'An ALERT2 time-slot plan for one radio channel: frame length, a slot for every field station and repeater, bytes against capacity at the storm peak, and how long the slowest report takes to get home.',
      use: [
        'Sketch a network from a few counts and see a valid frame laid out slot by slot',
        'Pick repeaters from the register and plan the channel they share',
        'Take away the configuration sheet, device by device, as CSV or print',
      ],
    },
    levels: {
      what: 'A station\'s levels surveyed on a phone: the run booked rise and fall and reduced as you go, kept with no signal, filed under the station.',
      use: [
        'Survey the benchmark, the gauge boards, the sensor reference and cease to flow, and see the misclose before you leave',
        'Read each staff reading off the level\'s display with the camera, the picture kept as evidence',
        'Export the survey as an Excel workbook, a CSV or a package with every photo',
      ],
      note: 'Sending files it under its station; only an administrator applies what it found to the station.',
    },
    twopeg: {
      what: 'A level\'s line of sight checked with two pegs: the error worked out as the readings go in, against its tolerance.',
      use: [
        'Test a level before a trip, or after a knock',
        'Link the test to the surveys done with that level',
      ],
    },
    surveyguide: {
      what: 'How a level survey and the two-peg test are done, step by step, as a refresher.',
      use: [
        'Remind yourself how to book rise and fall, choose the datum or describe a point',
        'Open the worked example as a practice survey',
      ],
    },
    kbstaff: {
      what: 'Practice at reading a levelling staff through the level — the crosshair, the stadia hairs, heat haze, a rocked staff and wind — marked as you go.',
      use: [
        'Get your eye in on an E-pattern staff before a survey',
        'Teach somebody new why a staff is rocked and when haze means stop',
      ],
    },
    kblogbook: {
      what: 'How a level book is kept, and practice books to fill in and reduce, with the arithmetic checks marked.',
      use: [
        'Practise booking and reducing a run before doing it on Level Survey',
        'Learn the three checks and what a misclose says',
      ],
    },
    kblifecycle: {
      what: 'The life of a monitoring site, from deciding it is needed to closing it, with real-world scenarios to decide your way through.',
      use: [
        'See where a site visit fits in the whole life of a station',
        'Work through a scenario and compare your call with the explanation',
      ],
    },
    kblevel: {
      what: 'A day of levelling at a gauging station, step by step — the jobs in order, each with a short practice task.',
      use: [
        'Walk through a level survey day before your first one',
        'Refresh the order of the jobs and the checks between them',
      ],
    },
    rivers: {
      what: 'The rivers the stations stand on: where they go, which flows into which, how big their basins are, and how long a flood takes from gauge to gauge.',
      use: [
        'See how long a flood takes to get from one gauge to the next',
        'Follow a raindrop, or a flood, down to the mouth',
        'Compare a basin\'s size with the others and with places you know',
      ],
    },
    kbriver: {
      what: 'A routine visit to a river station, step by step — the jobs in order, each with a practice reading or decision.',
      use: [
        'Walk through a routine site visit before your first one',
        'Practise the gauge-against-logger check and when to correct it',
      ],
    },
  };

  // ── The groups, in the order the work moves through them ──────────────────
  // Keyed by TABS' own headings. core.js orders the groups "outward from the
  // file you loaded — what is out there, what is interfering with it, what it
  // actually transmitted, what the sensors said, and what we did about it on
  // site"; `step` is that sentence, cut at the commas.
  const GROUPS = {
    'Start here': { step: 'Getting set up',
      blurb: 'Before the work: the front page, and this guide — what every tab is for, everything Flood-Net can do on one list, and short videos. Getting a device ready for a site with no signal is the 📲 button in the banner; choosing what the bar lists is in 🎨 Theme & layout.' },
    'Stations & networks': { step: 'What is out there',
      blurb: 'The stations themselves, the ALERT addresses each repeater passes on, and the repeaters — with how long each waits before it passes a reading on — and the rivers the stations stand on: which flows into which, and how long a flood takes from gauge to gauge. Most days start here.' },
    'Maps & files': { step: 'On paper and in files',
      blurb: 'The network on map sheets — the bundled radio-path PDFs, and new sheets made to order for print or a laser cutter — and the files Radio Mobile reads.' },
    'Radio & signals': { step: 'What is on the air',
      blurb: 'The licensed transmitters nearby and what changed among them, a case worked through to the next check, every burst traced back to whoever sent it, what an address could have been before a bit flipped, and one decoder for every kind of message — read live off the air too.' },
    'Data': { step: 'What the sensors said',
      blurb: 'The readings themselves: charted from an ARRO export or from Flood-Net\'s own data, opened in ARRO, logged as they arrive, and the base stations\' traffic charted.' },
    'Network health': { step: 'How it is holding up',
      blurb: 'What the readings say about the network: each station\'s health, the repeaters ranked by what is wrong with each, the base stations checking in, and write-ups of strange data — with how all of it is judged.' },
    'Field work': { step: 'What we did on site',
      blurb: 'A visit, digitised: the stations around you, the jobs handed to a team, the inspection forms and their record, the photos taken and filed, and the levels surveyed and checked.' },
    'Learn: radio & equipment': { step: 'Learning how',
      blurb: 'Flood-Net\'s own lessons: how radio carries a reading home, why readings arrive wrong — a bench to try each fault and the lesson on it — the meters and connectors a visit meets, an ERT-A2 on the bench, and the licence rules.' },
    'Learn: field practice': { step: 'Practising the fieldwork',
      blurb: 'Practice rather than tools: a refresher on surveying, and re-tellings of Mallee HydroTech\'s open training tools — reading a staff, keeping a level book, the life of a site, and a day on the level and on the river.' },
    'Admin & planning': { step: 'Keeping it running',
      blurb: 'Where the station data comes from and who may sign in, and the network\'s design: its review, the plan to move it to ALERT2, and ALERT2\'s time slots.' },
  };

  // ── Everyday jobs ──────────────────────────────────────────────────────────
  // The question somebody new actually arrives with is not "what does Pass
  // Ranges do" but "where do I go to…". `icon` overrides the tab's own where
  // the job is one corner of a big tab (〽️ is the Stations path tools' button).
  const TASKS = [
    { text: 'Find a station and see it on the map',        tab: 'stations' },
    { text: 'Find out whether Flood-Net can do something', tab: 'capabilities' },
    { text: 'Check a radio path will work',                tab: 'stations', icon: '〽️' },
    { text: 'See which stations a repeater passes on',     tab: 'repeaters' },
    { text: 'Look up the delay to set on a repeater',      tab: 'repdelays' },
    { text: 'See which stations need attention today',     tab: 'health' },
    { text: 'Watch for a test transmission to arrive',     tab: 'msglog' },
    { text: 'Chart a station\'s rainfall or river level',  tab: 'field' },
    { text: 'Decode an ALERT message',                     tab: 'packets' },
    { text: 'Explain a reading on an address nobody owns', tab: 'bitflipper' },
    { text: 'Find the repeater that is corrupting readings', tab: 'flipsources' },
    { text: 'See which repeater each station comes in through', tab: 'signalroutes' },
    { text: 'Rank the repeaters by what is wrong with them', tab: 'backbone' },
    { text: 'Read why a chart looked wrong, and what was behind it', tab: 'investigations' },
    { text: 'Learn how a bit flip is caught and who it is put down to', tab: 'methodology' },
    { text: 'See what your team has to do, or hand a job to a team', tab: 'tasks' },
    { text: 'Work out what could have corrupted a station\'s readings', tab: 'bitbench' },
    { text: 'Work out what is interfering with a repeater', tab: 'workbench' },
    { text: 'Listen to ALERT off the air',                 tab: 'serial' },
    { text: 'Fill in a site inspection',                   tab: 'inspections' },
    { text: 'Get a phone ready for a site with no signal', tab: 'offline' },
    { text: 'Show Flood-Net to a meeting room',             tab: 'videos' },
    { text: 'Take site photos stamped with where and which way', tab: 'camera' },
    { text: 'Find the station nearest you, and start its inspection', tab: 'nearby' },
    { text: 'See which way a station is from where you stand', tab: 'lookaround' },
    { text: 'Make the bar on the left list only what you use', tab: 'views' },
    { text: 'File the photos from a field trip',           tab: 'photos' },
    { text: 'Survey a station\'s gauge zero and benchmarks', tab: 'levels' },
    { text: 'Map where a station\'s pits and orifice run are', tab: 'stations' },
    { text: 'Check a level with a two-peg test',           tab: 'twopeg' },
    { text: 'Print a map for a field trip',                tab: 'mapgen' },
    { text: 'Review a radio network\'s design',            tab: 'review' },
    { text: 'Plan a channel\'s TDMA slots',                tab: 'tdma' },
    { text: 'Test the radio path to a repeater from the field', tab: 'pathtest' },
    { text: 'Learn how radio gets a reading home',         tab: 'propagation' },
    { text: 'Learn why bits go wrong, and how to tell the causes apart', tab: 'biterrors' },
    { text: 'Make sense of an SWR meter\'s readings',      tab: 'swr' },
    { text: 'Look up which pin is which on a connector',   tab: 'pinouts' },
    { text: 'Work out whether a station needs its own radio licence', tab: 'licensing' },
    { text: 'Learn what EIRP and antenna gain mean',       tab: 'licensing' },
    { text: 'Upgrade an ERT-A2\'s firmware',               tab: 'a2firmware' },
    { text: 'Try out an ERT-A2\'s menus',                   tab: 'a2firmware' },
    { text: 'Set an ERT-A2\'s rain gauge to 0.2 mm a tip',  tab: 'a2config' },
    { text: 'Practise a path test from a Quansheng radio',  tab: 'qsim' },
    { text: 'Practise reading a levelling staff',          tab: 'kbstaff' },
    { text: 'Walk through a routine river station visit',  tab: 'kbriver' },
    { text: 'See how long a flood takes from gauge to gauge', tab: 'rivers' },
  ];

  const SELF = 'sitemap';
  // Six hues (--sm-group-1…6 in styles.css), cycled if a seventh group arrives.
  const HUES = 6;

  // ── The page ───────────────────────────────────────────────────────────────

  const tabOf = id => TAB_LIST.find(t => t.id === id);

  // The groups as the cards show them: every tab but this one, under its own
  // heading, and a group left with nothing left out. Start here keeps Offline
  // & Install, and is the first stop: getting a device ready comes before the
  // work.
  function workGroups() {
    // A tab with views (core.js, tabFamily) has a card for each, straight
    // after its own, each saying which tab it is a view of.
    return TABS
      .map(g => ({ group: g.group, slug: slug(g.group),
                   tabs: g.tabs.flatMap(t => [t, ...(t.parts || [])]).filter(t => t.id !== SELF && tabShown(t)) }))
      .filter(g => g.tabs.length)
      .map((g, i) => ({ ...g, n: i + 1, hue: 'sm-g' + ((i % HUES) + 1) }));
  }

  // HELP's first sentence, tags off, for a tab GUIDE does not cover yet.
  function fallbackWhat(id) {
    const text = String((HELP[id] && HELP[id].summary) || '').replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const m = text.match(/^.*?[.?!](\s|$)/);
    return (m ? m[0] : text).trim();
  }

  function render() {
    const groups = workGroups();
    const tabCount = TAB_LIST.filter(t => !t.partOf && tabShown(t)).length;
    return `
    <div class="page sm-page" id="sm-page" style="--page-max:1180px">
      ${welcomeHtml()}
      <div class="sm-hero">
        <img class="sm-logo" src="assets/icon-512.png" alt="" width="512" height="512">
        <div class="sm-hero-text">
          <h2 class="sm-title" id="sm-h"><span aria-hidden="true">🗂️</span> Site map</h2>
          <p class="sm-lede">Every tab in the bar on the left, what it is for, and when you would
            reach for it. <strong>Point at any card</strong> — or move to it with the keyboard — and a
            gold line shows where its button is.</p>
          <ul class="sm-facts" aria-label="At a glance">
            <li><strong>${tabCount}</strong> tabs</li>
            <li><strong>${groups.length}</strong> groups</li>
            <li><kbd>Ctrl</kbd>+<kbd>K</kbd> finds any of them by what it does — and any station or place</li>
          </ul>
        </div>
      </div>
      ${anatomyHtml()}
      ${journeyHtml(groups)}
      ${tasksHtml()}
      ${groups.map(groupHtml).join('')}
      <section class="panel sm-more" aria-labelledby="sm-more-h">
        <h3 id="sm-more-h">Still not sure?</h3>
        <p>Every tab has its own <strong>❔ Help</strong> in the side panel on the right — open it on
          any tab and it explains that tab in full, with what to watch out for and where to read
          more. Something wrong, or missing? <strong>🐞 Report a Bug</strong> in the banner sends a
          note to whoever looks after this app.</p>
        <div class="button-group">
          <button type="button" data-sm-point="dock" onclick="SiteMap.help()">❔ Open Help</button>
          <button type="button" data-sm-point="banner" onclick="BugReport.open()">🐞 Report a Bug</button>
        </div>
      </section>
    </div>`;
  }

  // A first visit lands here (route.js, #222), and is told why, once: what
  // this page is, that it will not happen again, and the way to where most
  // work starts. Got it puts the greeting away for the rest of the visit;
  // leaving the tab does the same, since a first visit happens once a page.
  let welcomed = false;
  function welcomeHtml() {
    if (welcomed || typeof Route === 'undefined' || !Route.firstVisit()) return '';
    return `
      <section class="panel sm-welcome" id="sm-welcome" aria-labelledby="sm-welcome-h">
        <h3 id="sm-welcome-h">Welcome to Flood-Net</h3>
        <p>This page is the app's own guide: a card for every tab, what it is for, and a line to
          its button. It opened by itself because this is the first time this browser has been
          here — from now on the app opens on the tab you used last. Most work starts on
          <strong>Stations</strong>.</p>
        <div class="button-group">
          <button type="button" class="primary" onclick="SiteMap.dismissWelcome(); switchTab('stations')">📍 Go to Stations</button>
          <button type="button" onclick="SiteMap.dismissWelcome()">Got it</button>
        </div>
      </section>`;
  }

  function dismissWelcome() {
    welcomed = true;
    const el = document.getElementById('sm-welcome');
    if (!el) return;
    // Focus that was on its buttons goes to the page's own heading rather
    // than to <body> with the card it was in.
    const had = el.contains(document.activeElement);
    el.remove();
    if (had) { const h = document.getElementById('sm-h'); if (h) { h.tabIndex = -1; h.focus(); } }
  }

  // The screen, drawn: banner, nav, the open tab, the side panel, numbered to
  // the list beside it. The nav in the drawing is TABS — a row per tab in its
  // group's hue — so the picture stays true as tabs come and go.
  function anatomyHtml() {
    return `
      <section class="panel sm-anatomy" aria-labelledby="sm-anat-h">
        <h3 id="sm-anat-h">The screen at a glance</h3>
        <div class="sm-anat" id="sm-anat">
          ${anatomySvg()}
          <ol class="sm-anat-key">
            <li data-sm-point="nav" data-sm-part="nav">
              <span class="sm-num" aria-hidden="true">1</span>
              <div>${lookUsesCalmShell() ? `<strong>The bar on the left</strong> — the groups the tabs
                are filed in; the group you are in has its tabs across the top of the page. « at its
                top shrinks it to icons; on a phone it is <strong>More</strong> in the bar along the
                bottom. To find a tab by what it does — "decode", "battery", "print" — use
                <button type="button" class="link-btn" data-sm-point="find" onclick="focusNavFind()">🔎 Search</button>
                in the banner or press <kbd>Ctrl</kbd>+<kbd>K</kbd>.`
              : `<strong>The bar on the left</strong> — every tab, filed in groups. « at its top
                shrinks it to icons; on a phone it is tucked behind ☰. To find a tab by what it
                does — "decode", "battery", "print" — use
                <button type="button" class="link-btn" data-sm-point="find" onclick="focusNavFind()">🔎 Find a tab</button>
                or press <kbd>Ctrl</kbd>+<kbd>K</kbd>.`}</div>
            </li>
            <li data-sm-part="main">
              <span class="sm-num" aria-hidden="true">2</span>
              <div><strong>The tab you are on</strong> — fills the middle. This page is one; pick
                another in the bar and it takes this one's place.</div>
            </li>
            <li data-sm-point="dock" data-sm-part="dock">
              <span class="sm-num" aria-hidden="true">3</span>
              <div><strong>The side panel</strong> — <button type="button" class="link-btn"
                onclick="SiteMap.help()">❔ Help</button> explains whichever tab is open. On
                Stations it also holds the station list and the map's tools.</div>
            </li>
            <li data-sm-point="banner" data-sm-part="header">
              <span class="sm-num" aria-hidden="true">4</span>
              <div>${lookUsesCalmShell()
                ? `<strong>The banner</strong> — ${lookHasSymbols() && state.look !== 'instrument' ? '🏠 Home, ' : ''}🔎 Search,
                  🔗 Share (a link to what you are looking at), 🔑 Sign in (only needed to edit), and ⋯ for the rest: export, theme &amp; look — this is
                  ${esc(Looks.label())}, one of four — help and Report a Bug.`
                : `<strong>The banner</strong> — 🔗 Share (a link to what you are looking at),
                🔑 Sign in (only needed to edit), 🐞 Report a Bug,
                and 🌗 light or dark — and the look, Classic or Calm.`}</div>
            </li>
          </ol>
        </div>
      </section>`;
  }

  function anatomySvg() {
    // The nav column: a short bar per group heading, a row per tab.
    const top = 66, bottom = 292;
    const nTabs = TABS.reduce((n, g) => n + g.tabs.length, 0), nGroups = TABS.length;
    const head = 5, gap = 4;
    const row = Math.min(9, (bottom - top - nGroups * head - (nGroups - 1) * gap) / nTabs);
    let y = top;
    let rows = '';
    let dataRow = null;
    const work = workGroups();
    TABS.forEach((g, gi) => {
      if (gi) y += gap;
      rows += `<rect class="sm-a-head" x="10" y="${(y + 1.5).toFixed(1)}" width="28" height="1.6" rx=".8"/>`;
      y += head;
      const hue = (work.find(w => w.group === g.group) || { hue: 'sm-g0' }).hue;
      g.tabs.forEach((t, ti) => {
        const cy = y + row / 2;
        const sq = Math.max(2.5, row - 2);
        const w = Math.min(64, 10 + t.label.length * 2.4);
        rows += `<rect class="sm-a-dot ${hue}" x="11" y="${(cy - sq / 2).toFixed(1)}" width="${sq.toFixed(1)}" height="${sq.toFixed(1)}" rx="1"/>`
              + `<rect class="sm-a-label" x="${(14 + sq).toFixed(1)}" y="${(cy - 1).toFixed(1)}" width="${w.toFixed(1)}" height="2" rx="1"/>`;
        if (t.id === SELF) rows += `<rect class="sm-a-here" x="7" y="${(y - 1).toFixed(1)}" width="92" height="${(row + 2).toFixed(1)}" rx="3"/>`;
        if (g.group === 'Data' && ti === 0) dataRow = { y: cy };
        y += row;
      });
    });
    // The open tab: this page, in miniature — six cards in their groups' hues.
    let cards = '';
    for (let i = 0; i < 6; i++) {
      const x = 124 + (i % 3) * 86, cy = 92 + Math.floor(i / 3) * 52;
      cards += `<rect class="sm-a-card" x="${x}" y="${cy}" width="78" height="42" rx="4"/>`
             + `<rect class="sm-a-edge sm-g${i + 1}" x="${x}" y="${cy}" width="3" height="42" rx="1.5"/>`
             + `<rect class="sm-a-label" x="${x + 9}" y="${cy + 9}" width="34" height="2.4" rx="1.2"/>`
             + `<rect class="sm-a-text" x="${x + 9}" y="${cy + 18}" width="58" height="1.8" rx=".9"/>`
             + `<rect class="sm-a-text" x="${x + 9}" y="${cy + 24}" width="48" height="1.8" rx=".9"/>`;
    }
    // The leader, drawn as it behaves: from the fourth card (Data) to that
    // group's first row in the nav, ending on a ring.
    const ly = dataRow ? dataRow.y : 200;
    const leader = `M124 165 C 108 165 ${112} ${ly.toFixed(1)} 101 ${ly.toFixed(1)}`;
    return `
          <svg class="sm-anat-svg" viewBox="0 0 480 300" role="img" aria-labelledby="sm-anat-t sm-anat-d">
            <title id="sm-anat-t">How the screen is laid out</title>
            <desc id="sm-anat-d">The banner across the top, the bar of tabs down the left in
              coloured groups, the open tab in the middle, and the side panel down the right,
              numbered 1 to 4 to match the list beside it. A gold line runs from a card in the
              middle to its tab's button in the bar.</desc>
            <rect class="sm-a-frame" x=".5" y=".5" width="479" height="299" rx="10"/>
            <g data-part="main">
              <rect class="sm-a-region sm-a-main" x="112" y="42" width="272" height="250" rx="6"/>
              <rect class="sm-a-title" x="124" y="54" width="70" height="5" rx="2.5"/>
              <rect class="sm-a-text" x="124" y="66" width="200" height="2" rx="1"/>
              <rect class="sm-a-text" x="124" y="72" width="160" height="2" rx="1"/>
              ${cards}
              <text class="sm-a-caption" x="248" y="214" text-anchor="middle">the tab you are on</text>
              <rect class="sm-a-text" x="124" y="232" width="248" height="2" rx="1"/>
              <rect class="sm-a-text" x="124" y="240" width="200" height="2" rx="1"/>
            </g>
            <g data-part="nav">
              <path class="sm-a-region sm-a-nav" d="M.5 34 H104.5 V299.5 H10.5 A10 10 0 0 1 .5 289.5 Z"/>
              <text class="sm-a-tiny" x="10" y="45">«</text>
              <rect class="sm-a-find" x="8" y="49" width="90" height="12" rx="3"/>
              <text class="sm-a-tiny" x="13" y="57.6">🔎 Find a tab…</text>
              ${rows}
            </g>
            <g data-part="dock">
              <rect class="sm-a-pane" x="392" y="42" width="48" height="250" rx="6"/>
              <text class="sm-a-tiny" x="416" y="58" text-anchor="middle">Help</text>
              <rect class="sm-a-text" x="398" y="66" width="36" height="1.8" rx=".9"/>
              <rect class="sm-a-text" x="398" y="72" width="30" height="1.8" rx=".9"/>
              <rect class="sm-a-text" x="398" y="78" width="34" height="1.8" rx=".9"/>
              <path class="sm-a-region sm-a-strip" d="M447.5 34 H479.5 V289.5 A10 10 0 0 1 469.5 299.5 H447.5 Z"/>
              <circle class="sm-a-btn" cx="463.5" cy="48" r="8"/>
              <text class="sm-a-tiny sm-a-q" x="463.5" y="51" text-anchor="middle">?</text>
              <rect class="sm-a-ghost" x="457.5" y="62" width="12" height="12" rx="3"/>
              <rect class="sm-a-ghost" x="457.5" y="78" width="12" height="12" rx="3"/>
              <rect class="sm-a-ghost" x="457.5" y="94" width="12" height="12" rx="3"/>
            </g>
            <g data-part="header">
              <path class="sm-a-region sm-a-header" d="M.5 34 V10.5 A10 10 0 0 1 10.5 .5 H469.5 A10 10 0 0 1 479.5 10.5 V34 Z"/>
              <text class="sm-a-brand" x="14" y="22">Flood-Net</text>
              <rect class="sm-a-hbtn" x="382" y="9" width="26" height="16" rx="8"/>
              <rect class="sm-a-hbtn" x="412" y="9" width="26" height="16" rx="8"/>
              <rect class="sm-a-hbtn" x="442" y="9" width="26" height="16" rx="8"/>
              <text class="sm-a-emoji" x="395" y="20.5" text-anchor="middle">🔑</text>
              <text class="sm-a-emoji" x="425" y="20.5" text-anchor="middle">🐞</text>
              <text class="sm-a-emoji" x="455" y="20.5" text-anchor="middle">🌗</text>
            </g>
            <path class="sm-a-lead-case" d="${leader}"/>
            <path class="sm-a-lead" d="${leader}"/>
            <rect class="sm-a-ring" x="6" y="${(ly - row / 2 - 2.5).toFixed(1)}" width="95" height="${(row + 5).toFixed(1)}" rx="3.5"/>
            <circle class="sm-a-lead-dot" cx="124" cy="165" r="2.6"/>
            <g class="sm-a-nums" aria-hidden="true">
              <circle cx="104.5" cy="150" r="9"/><text x="104.5" y="153.6" text-anchor="middle">1</text>
              <circle cx="248" cy="42" r="9"/><text x="248" y="45.6" text-anchor="middle">2</text>
              <circle cx="447.5" cy="150" r="9"/><text x="447.5" y="153.6" text-anchor="middle">3</text>
              <circle cx="364" cy="17" r="9"/><text x="364" y="20.6" text-anchor="middle">4</text>
            </g>
          </svg>`;
  }

  // The groups as one line of stops, numbered, each with its tabs' icons — the
  // order the work runs in, which is the order the nav lists them.
  function journeyHtml(groups) {
    return `
      <section class="panel sm-journey-panel" aria-labelledby="sm-journey-h">
        <h3 id="sm-journey-h">${groups.length} groups, in the order the work goes</h3>
        <p class="sm-sub">The bar files every tab under one of these. Point at a group to see it in
          the bar; press it to jump to its tabs below.</p>
        <div class="sm-journey-wrap">
          <ol class="sm-journey" style="--sm-stops:${groups.length}">
            ${groups.map(g => {
              const info = GROUPS[g.group] || {};
              return `
            <li class="sm-stop ${g.hue}">
              <button type="button" class="sm-stop-btn" data-sm-point="group:${g.slug}"
                      onclick="SiteMap.jump('${g.slug}')">
                <span class="sm-stop-n" aria-hidden="true">${g.n}</span>
                <span class="sm-stop-body">
                  <span class="sm-stop-name">${esc(g.group)}</span>
                  ${info.step ? `<span class="sm-stop-step">${esc(info.step)}</span>` : ''}
                  <span class="sm-stop-icons" aria-hidden="true">${g.tabs.map(t => t.icon).join(' ')}</span>
                </span>
              </button>
            </li>`;
            }).join('')}
          </ol>
        </div>
      </section>`;
  }

  function tasksHtml() {
    const items = TASKS.map(task => {
      const t = tabOf(task.tab);
      // A job on a tab kept for some people is listed to them alone, as its
      // card and its button are (tabShown, core.js).
      if (!t || !tabShown(t)) return '';
      return `
          <li><button type="button" class="sm-task" data-sm-point="tab:${t.id}" onclick="switchTab('${t.id}')">
            <span class="sm-task-ico" aria-hidden="true">${task.icon || t.icon}</span>
            <span class="sm-task-text">
              <span class="sm-task-do">${esc(task.text)}</span>
              <span class="sm-task-where"><span class="sr-only">: </span><span aria-hidden="true">${t.icon}</span> ${esc(t.label)} <span aria-hidden="true">→</span></span>
            </span>
          </button></li>`;
    }).join('');
    return `
      <section class="panel sm-tasks-panel" aria-labelledby="sm-tasks-h">
        <h3 id="sm-tasks-h">I want to…</h3>
        <ul class="sm-tasks">${items}</ul>
      </section>`;
  }

  function cardHtml(t) {
    const g = GUIDE[t.id];
    const what = g ? g.what : fallbackWhat(t.id);
    const use = g ? g.use || [] : [];
    const pairs = ((HELP[t.id] && HELP[t.id].related) || [])
      .map(tabOf).filter(r => r && r.id !== SELF && r.id !== t.id);
    return `
          <li class="sm-card" id="sm-card-${t.id}" data-tab="${t.id}" data-sm-point="tab:${t.id}"${g ? '' : ' data-fallback="1"'}>
            <div class="sm-card-head">
              <span class="sm-card-ico" aria-hidden="true">${t.icon}</span>
              <h4 class="sm-card-h">${esc(t.label)}</h4>
            </div>
            ${t.partOf ? `<p class="sm-card-in small txt-muted">A view of <strong>${esc((tabHost(t.id) || {}).label || '')}</strong> — <em>${esc(t.view || t.label)}</em> along its top.</p>` : ''}
            <p class="sm-card-what">${esc(what)}</p>
            ${use.length ? `<ul class="sm-card-use" aria-label="Use it to">${use.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
            ${g && g.note ? `<p class="sm-card-note">${esc(g.note)}</p>` : ''}
            <div class="sm-card-foot">
              ${pairs.length ? `<p class="sm-pairs"><span class="sm-pairs-h">Goes with</span>
                ${pairs.map(r => `<span class="sm-pair" data-sm-point="tab:${r.id}" title="${esc(r.label)}"><span aria-hidden="true">${r.icon}</span> ${esc(r.label)}</span>`).join('')}</p>` : ''}
              <button type="button" class="sm-open" onclick="switchTab('${t.id}')">Open ${esc(t.label)} <span aria-hidden="true">→</span></button>
            </div>
          </li>`;
  }

  function groupHtml(g) {
    const info = GROUPS[g.group] || {};
    return `
      <section class="sm-group ${g.hue}" id="sm-sec-${g.slug}" aria-labelledby="sm-sec-h-${g.slug}">
        <div class="sm-group-head">
          <span class="sm-group-n" aria-hidden="true">${g.n}</span>
          <div>
            <h3 class="sm-group-h" id="sm-sec-h-${g.slug}" tabindex="-1">${esc(g.group)}${info.step ? ` <span class="sm-group-step">— ${esc(info.step)}</span>` : ''}</h3>
            ${info.blurb ? `<p class="sm-group-blurb">${esc(info.blurb)}</p>` : ''}
          </div>
        </div>
        <ul class="sm-cards">${g.tabs.map(cardHtml).join('')}</ul>
      </section>`;
  }

  // ── Doing things ───────────────────────────────────────────────────────────

  // A stop on the journey: its group's cards, brought up, with focus on the
  // heading so the next Tab is the first card's button.
  function jump(groupSlug) {
    const h = document.getElementById('sm-sec-h-' + groupSlug);
    if (!h) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    h.closest('section').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    h.focus({ preventScroll: true });
  }

  function help() {
    if (typeof setHelpCollapsed === 'function') setHelpCollapsed(false);
  }

  // ── The leader ─────────────────────────────────────────────────────────────

  const SVGNS   = 'http://www.w3.org/2000/svg';
  const GAP     = 4;     // px from a target's edge out to the ring round it
  const HIDE_MS = 140;   // grace while the pointer crosses the gap between cards
  const BEND    = 30;    // px; the least a curve leaves its ends square

  let root = null, anat = null, svg = null, raf = 0, hideTimer = 0;
  let hoverEl = null, focusEl = null, shown = null, lit = null, last = '';

  function overlay() {
    if (svg && svg.isConnected) return svg;
    svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('id', 'sm-leader');
    svg.setAttribute('class', 'sm-leader');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    // pathLength="1" so the draw-in can be a dash the length of any line.
    svg.innerHTML = `
      <path class="sm-l-case" pathLength="1"/>
      <path class="sm-l-gold" pathLength="1"/>
      <path class="sm-l-hi" pathLength="1"/>
      <rect class="sm-l-ring-case"/>
      <rect class="sm-l-ring"/>
      <circle class="sm-l-dot" r="4"/>`;
    document.body.appendChild(svg);
    return svg;
  }

  // Drawn and in the window. A target scrolled out of sight — ☰ once a phone's
  // page has scrolled the banner away — gets no line: one running off the top
  // of the screen points at nothing anybody can see.
  function onScreen(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < window.innerHeight
      && r.right > 0 && r.left < window.innerWidth ? el : null;
  }

  // The element a data-sm-point names, as the shell stands this frame.
  function targetFor(spec) {
    const i = String(spec || '').indexOf(':');
    const kind = i < 0 ? spec : spec.slice(0, i);
    const val  = i < 0 ? '' : spec.slice(i + 1);
    let el = null;
    if (kind === 'tab') {
      // A view's button is its host's: the bar lists the tab, not its views.
      const host = (typeof tabHost === 'function' && tabHost(val)) || null;
      const id = host ? host.id : val;
      el = document.querySelector(`#tab-nav .tab-btn[data-tab="${CSS.escape(id)}"]`);
      // The Calm look (calm-shell.js) keeps a tab's button in the bar only in
      // a phone's drawer; wider, its group's button stands for it, and the
      // row across the top has it when its group is the one open.
      if (el && !onScreen(el)) {
        const sec = el.closest('.calm-sec');
        el = onScreen(document.querySelector(`#section-bar .tab-btn[data-tab="${CSS.escape(id)}"]`))
          || (sec && sec.querySelector('.nav-sec')) || el;
      }
    } else if (kind === 'group') {
      const h = document.getElementById('nav-h-' + val);
      el = h && h.closest('.nav-group, .calm-sec');
    } else if (kind === 'nav') {
      el = document.querySelector('#tab-nav .nav-inner');
    } else if (kind === 'find') {
      el = onScreen(document.getElementById('nav-search'))
        || document.querySelector('#tab-nav .nav-find-btn')
        || onScreen(document.getElementById('btn-palette'));
    } else if (kind === 'dock') {
      el = document.querySelector('#help-panel .help-toggle');
    } else if (kind === 'banner') {
      el = document.querySelector('header .header-actions');
    }
    // Into the nav's scroller first, so a button below its fold counts as on
    // screen — but only on the way to a new target, never one already lit.
    if (el && el !== lit) bringIntoNav(el);
    if (onScreen(el)) return el;
    // The nav put away behind ☰ (a phone): the line goes to where it is.
    // Under Calm a phone's drawer opens from ⋯ More along the foot instead.
    if (kind === 'tab' || kind === 'group' || kind === 'nav' || kind === 'find') {
      return onScreen(document.getElementById('btn-nav'))
        || onScreen(document.querySelector('.field-bar [data-field="more"]'));
    }
    return null;
  }

  // A target inside the nav's own scroller, scrolled into it — once, when the
  // line first goes there, so it does not fight somebody scrolling the nav.
  function bringIntoNav(el) {
    const inner = el.closest && el.closest('#tab-nav .nav-inner');
    if (!inner || inner === el) return;
    const ir = inner.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (!r.height || !ir.height) return;             // put away: a phone's drawer, shut
    // The toggle and find box stick over the scroller's top (.nav-head), so a
    // button is only in view below them; the head itself never scrolls away.
    const head = inner.querySelector('.nav-head');
    if (head && head.contains(el)) return;
    const top = head ? head.getBoundingClientRect().bottom : ir.top;
    const pad = 10;
    if (r.top < top + pad) inner.scrollTop -= top + pad - r.top;
    else if (r.bottom > ir.bottom - pad) inner.scrollTop += Math.min(r.bottom - (ir.bottom - pad), r.top - (top + pad));
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // The line from a source to the ring round its target. Out of the side the
  // target is on, square to it, and into the ring's facing side; level with the
  // source where the target is tall enough (the whole nav, a group), its
  // middle where it is a button. A target above or below — the banner — is
  // reached out of the top or the bottom instead.
  function geometry(src, t) {
    const a = src.getBoundingClientRect();
    const ico = src.querySelector('.sm-card-ico, .sm-task-ico, .sm-num');
    const ir = ico ? ico.getBoundingClientRect() : null;
    // A stop on the journey leaves from its top edge: level with its number,
    // the line would run through every number to the left of it.
    const ay = src.classList.contains('sm-stop-btn') ? a.top + 1
      : ir && ir.height ? (ir.top + ir.bottom) / 2 : (a.top + a.bottom) / 2;
    const tr = t.getBoundingClientRect();
    const ring = { x: tr.left - GAP, y: tr.top - GAP, w: tr.width + 2 * GAP, h: tr.height + 2 * GAP };
    const ty = ring.h > 64 ? clamp(ay, ring.y + 16, ring.y + ring.h - 16) : ring.y + ring.h / 2;
    const tcx = ring.x + ring.w / 2;
    let x1, y1, x2, y2, d;
    if (ring.x + ring.w <= a.left || ring.x >= a.right) {
      const dir = ring.x >= a.right ? 1 : -1;
      x1 = dir > 0 ? a.right : a.left;
      y1 = ay;
      x2 = dir > 0 ? ring.x : ring.x + ring.w;
      y2 = ty;
      const k = Math.max(BEND, Math.abs(x2 - x1) * 0.45);
      d = `M${x1} ${y1} C${x1 + dir * k} ${y1} ${x2 - dir * k} ${y2} ${x2} ${y2}`;
    } else {
      // Above or below, and overlapping it across: out of whichever side of
      // the source is nearer the target's middle, and hooked round into the
      // ring's facing edge. Straight up out of the source's top would run
      // through whatever is stacked above it — the key's other entries.
      const side = tcx >= (a.left + a.right) / 2 ? 1 : -1;
      const dir = ring.y >= a.bottom ? 1 : -1;
      x1 = side > 0 ? a.right : a.left;
      y1 = ay;
      x2 = tcx;
      y2 = dir > 0 ? ring.y : ring.y + ring.h;
      const k = Math.max(BEND, Math.abs(y2 - y1) * 0.45);
      d = `M${x1} ${y1} C${x1 + side * BEND} ${y1} ${x2} ${y2 - dir * k} ${x2} ${y2}`;
    }
    const r = n => Math.round(n * 10) / 10;
    return { d: d.replace(/-?\d+\.\d+/g, m => String(r(+m))), x1: r(x1), y1: r(y1), ring };
  }

  function paint(g) {
    if (!svg) return;
    if (!g) { svg.classList.remove('is-on'); last = ''; return; }
    const key = `${g.d}|${g.ring.x}|${g.ring.y}|${g.ring.w}|${g.ring.h}`;
    if (key === last) return;
    last = key;
    svg.querySelectorAll('path').forEach(p => p.setAttribute('d', g.d));
    svg.querySelectorAll('rect').forEach(rc => {
      rc.setAttribute('x', g.ring.x.toFixed(1));
      rc.setAttribute('y', g.ring.y.toFixed(1));
      rc.setAttribute('width', g.ring.w.toFixed(1));
      rc.setAttribute('height', g.ring.h.toFixed(1));
      rc.setAttribute('rx', '10');
    });
    const dot = svg.querySelector('circle');
    dot.setAttribute('cx', g.x1);
    dot.setAttribute('cy', g.y1);
    svg.classList.add('is-on');
  }

  function light(t) {
    if (t === lit) return;
    if (lit) lit.classList.remove('sm-lit');
    lit = t;
    if (t) t.classList.add('sm-lit');
  }

  function frame() {
    raf = 0;
    if (!shown || !shown.isConnected || !svg) { hide(); return; }
    const t = targetFor(shown.getAttribute('data-sm-point'));
    light(t);
    paint(t ? geometry(shown, t) : null);
    raf = requestAnimationFrame(frame);
  }

  function show(el) {
    if (shown) shown.classList.remove('is-pointing');
    shown = el;
    el.classList.add('is-pointing');
    overlay();
    last = '';
    // The draw-in, restarted for each new source.
    svg.classList.remove('is-drawing');
    void svg.getBoundingClientRect();
    svg.classList.add('is-drawing');
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function hide() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (shown) shown.classList.remove('is-pointing');
    shown = null;
    light(null);
    paint(null);
  }

  function settle() {
    const next = hoverEl || focusEl;
    if (next === shown) { clearTimeout(hideTimer); return; }
    clearTimeout(hideTimer);
    if (next) show(next);
    else hideTimer = setTimeout(() => { if (!(hoverEl || focusEl)) hide(); }, HIDE_MS);
  }

  const sourceOf = node => {
    const el = node && node.closest ? node.closest('[data-sm-point]') : null;
    return el && root && root.contains(el) ? el : null;
  };

  // The drawing's own region lit with the line, for the key's four entries.
  function part(node) {
    if (!anat) return;
    const el = node && node.closest ? node.closest('[data-sm-part]') : null;
    const p = el && anat.contains(el) ? el.getAttribute('data-sm-part') : '';
    if (p) anat.setAttribute('data-lit', p); else anat.removeAttribute('data-lit');
  }

  function onOver(e) { hoverEl = sourceOf(e.target); part(e.target); settle(); }
  function onLeave() { hoverEl = null; part(null); settle(); }
  function onFocusIn(e) { focusEl = sourceOf(e.target); settle(); }
  function onFocusOut(e) {
    if (e.relatedTarget && root && root.contains(e.relatedTarget)) return;
    focusEl = null;
    settle();
  }

  function init() {
    // Before the early return: a render that finds no page still leaves the
    // teardown for the one that does (test/README.md).
    registerTabTeardown('Site map', stop);
    root = document.getElementById('sm-page');
    anat = document.getElementById('sm-anat');
    if (!root) return;
    overlay();
    root.addEventListener('pointerover', onOver);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', onFocusOut);
  }

  // Leaving the tab: the line, the ring, the lit button and the loop, all of
  // them — the svg is on <body>, where the next tab's render does not reach.
  function stop() {
    // Leaving the page the greeting was on ends it (welcomeHtml): `root` is
    // only set while this tab is the one drawn.
    if (root) welcomed = true;
    clearTimeout(hideTimer);
    hoverEl = focusEl = null;
    hide();
    if (svg) svg.remove();
    svg = null;
    root = anat = null;
  }

  return { render, init, jump, help, dismissWelcome, guide: GUIDE, tasks: TASKS };
})();
