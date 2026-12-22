// Talking to a Quansheng UV-K5 / UV-K1 over Web Serial.
//
// One persistent read loop feeds a small queue of decoded packets; everything
// else waits on that queue. With the two-pin cable the radio may be
// power-cycled at any time without the port going away, because the
// USB-serial chip lives in the cable, not in the radio - which is what lets
// this tool back up, wait for bootloader mode and flash without the user ever
// unplugging anything. The V3 / UV-K1's own USB-C socket is different: the
// USB device is inside the radio, so it vanishes when the radio is switched
// off and comes back under another USB product id in bootloader mode. The
// page has to ask for the port again then (see `usbC`).

'use strict';

// Web Serial teardown can wedge: port.close() waits forever if anything still
// holds a lock on the streams, and a reader that is mid-read() only lets go
// once it has been cancelled. Every close step is therefore capped - a port we
// cannot shut down tidily is still better abandoned than left hanging, because
// a hung close leaves the UI frozen AND the port held.
function withTimeout(promise, ms, label) {
	if (!promise || typeof promise.then !== 'function') return Promise.resolve();
	let timer;
	return Promise.race([
		Promise.resolve(promise).finally(() => clearTimeout(timer)),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
		}),
	]);
}

class K5Radio {
	constructor(log = () => {}) {
		this.port    = null;
		this.log     = log;
		this.queue   = [];          // decoded packets waiting to be claimed
		this.waiters = [];          // pending expect() calls
		this.buffer  = new Uint8Array(0);
		this.reading = false;
		this.onLost  = null;        // called if the cable is pulled
		this.stats   = { bytes: 0, packets: 0, badCrc: 0, beacons: 0 };   // since connect
		this._capture = null;       // raw bytes being collected for listen()
		this.lastBeacon = null;     // most recent bootloader broadcast, for identifying the radio
		this._text   = '';          // a text line still arriving (the V3's "K ..." replies)
		this.lines   = [];          // text lines waiting to be claimed
		this.lineWaiters = [];      // pending expectLine() calls
	}

	static get supported() {
		return typeof navigator !== 'undefined' && 'serial' in navigator;
	}

	get connected() {
		return !this.lost && !!(this.port && this.port.readable);
	}

	// ---- connection --------------------------------------------------------

	// `port` is one the browser already lets this page use (grantedPort());
	// without it the browser's port picker opens, which needs a click.
	async connect(port = null) {
		if (!K5Radio.supported)
			throw new Error('This browser has no Web Serial support.');

		this.port = port || await navigator.serial.requestPort();

		// The device vanishing (cable pulled, radio's adapter re-enumerating)
		// fires here even when no read is outstanding, so state cannot get
		// stuck "connected" with nothing behind it.
		this.lost = false;
		this._onPortGone = () => {
			this.log('The serial device disappeared.');
			this.lost = true;
			this.reading = false;
			this._rejectAll(new Error('The cable was unplugged.'));
			if (this.onLost) this.onLost(new Error('The cable was unplugged.'));
		};
		try { this.port.addEventListener('disconnect', this._onPortGone); } catch { /* older impls */ }

		await this._open(K5Radio.BAUD);
	}

	// The radio's own USB-C port (V3 / UV-K1) rather than a cable's adapter.
	get usbC() {
		return this.info().vid === K5Radio.RADIO_VID;
	}

	static get RADIO_VID() { return 0x36b7; }

	// Always safe to call, in any state, and never throws: the caller's UI must
	// be able to get back to "not connected" no matter how wedged the port is.
	async disconnect() {
		try {
			await this._close();
		} catch (err) {
			this.log(`Forced the port shut: ${err.message}`);
		}
		try {
			if (this.port && this._onPortGone)
				this.port.removeEventListener('disconnect', this._onPortGone);
		} catch { /* ignore */ }
		this._onPortGone = null;
		this.port = null;
		this.log('Serial port closed.');
	}

	static get BAUD() { return 38400; }

	// Close and reopen the same port at another rate, without the user having
	// to pick it again. Only the cable check uses this: the radio itself is
	// 38400 and nothing else, so the last thing the check does is come back.
	async reopen(baudRate) {
		if (!this.port) throw new Error('The radio is not connected.');
		await this._close();
		await this._open(baudRate);
	}

	// What the browser knows about the adapter: its USB vendor and product
	// ids, or nothing for a built-in COM port.
	info() {
		const i = (this.port && this.port.getInfo) ? this.port.getInfo() : {};
		return { vid: i.usbVendorId || 0, pid: i.usbProductId || 0 };
	}

	async _open(baudRate) {
		try {
			await this.port.open({
				baudRate, dataBits: 8, stopBits: 1, parity: 'none',
				bufferSize: 4096, flowControl: 'none',
			});
		} catch (err) {
			// A serial port is single-access. Chrome reports another holder as a
			// bare "Failed to open serial port.", which tells the user nothing,
			// so name the cause they can actually act on.
			if (err.name === 'InvalidStateError')
				throw new Error('This page already has that port open.');
			throw new Error(`${err.message} A serial port can only be open in one place at ` +
				'a time - close CHIRP, any terminal window, and any other tab running this ' +
				'installer, then try again.');
		}
		this.baud = baudRate;
		this.log(`Serial port open at ${baudRate} baud.`);
		this._loopDone = this._readLoop();

		// The V3 firmware only sends text while the host holds DTR, and clears
		// its flag after one send nobody collected, so present a fresh rising
		// edge (docs/ALERT_SERIAL.md in quansheng_alert_v3, section 2). Binary
		// replies do not depend on it, and a cable's adapter ignores it.
		if (this.usbC && this.port.setSignals) {
			try {
				await this.port.setSignals({ dataTerminalReady: false });
				await new Promise(resolve => setTimeout(resolve, 50));
				await this.port.setSignals({ dataTerminalReady: true });
			} catch (err) {
				this.log(`Could not set DTR: ${err.message}`);
			}
		}
	}

	async _close() {
		this.reading = false;

		// Cancel first: a reader parked in read() only releases its lock once
		// the read resolves, and cancel() is what resolves it.
		try { await withTimeout(this._reader?.cancel(), 500, 'reader.cancel()'); } catch { /* ignore */ }

		// Then let the loop reach its own finally and release the lock.
		if (this._loopDone) {
			try { await withTimeout(this._loopDone, 1000, 'read loop'); } catch { /* ignore */ }
			this._loopDone = null;
		}

		// Belt and braces: if the loop never got there, drop the lock by hand.
		// Without this, close() below has something to wait on forever.
		try { this._reader?.releaseLock(); } catch { /* already released */ }
		this._reader = null;

		try {
			await withTimeout(this.port?.close(), 3000, 'port.close()');
		} catch (err) {
			// Report it rather than hanging. The port may linger until the tab
			// closes, but the app stays usable and says so.
			this.log(`The browser would not close the port cleanly (${err.message}).`);
		}

		this._resetState();
	}

	// Everything a fresh connection must not inherit.
	_resetState() {
		this.queue   = [];
		this.buffer  = new Uint8Array(0);
		this.stats   = { bytes: 0, packets: 0, badCrc: 0, beacons: 0 };
		this._capture = null;
		this.lastBeacon = null;
		this._text = '';
		this.lines = [];
		this.reading = false;
		this._rejectAll(new Error('Disconnected.'));
	}

	async _readLoop() {
		this.reading = true;
		while (this.reading && this.port && this.port.readable) {
			this._reader = this.port.readable.getReader();
			try {
				for (;;) {
					const { value, done } = await this._reader.read();
					if (done) break;
					if (value && value.length) this._feed(value);
				}
			} catch (err) {
				if (this.reading) {
					this.lost = true;
					this.log(`Serial read error: ${err.message}`);
					this._rejectAll(err);
					if (this.onLost) this.onLost(err);
				}
				break;
			} finally {
				try { this._reader.releaseLock(); } catch { /* ignore */ }
				this._reader = null;
			}
		}
		this.reading = false;
	}

	_feed(chunk) {
		this.stats.bytes += chunk.length;
		if (this._capture && this._capture.length < 64)
			this._capture.push(...chunk.subarray(0, 64 - this._capture.length));

		this._tapText(chunk);

		const merged = new Uint8Array(this.buffer.length + chunk.length);
		merged.set(this.buffer, 0);
		merged.set(chunk, this.buffer.length);

		const { packets, rest } = K5.deframe(merged);
		this.buffer = rest.length > 4096 ? rest.subarray(rest.length - 4096) : rest;

		for (const pkt of packets) {
			// The radio never supplies a checksum we can verify. The firmware
			// sends 0xFFFF; the bootloader sends a fixed value matching no
			// CRC-16 variant over any span (0x6ed1 on a 7.00.07 bootloader).
			// Both were captured from real hardware. So the checksum is counted
			// for diagnostics but never used to discard a packet - dropping on
			// it meant a radio in bootloader mode was invisible, because every
			// beacon it sent was binned. Only what we transmit is checksummed
			// for real; that is the same trade-off k5prog makes.
			if (!pkt.crcOk) this.stats.badCrc++;
			this.stats.packets++;
			if (K5Radio.isBootloaderBroadcast(pkt.payload)) {
				this.stats.beacons++;
				this.lastBeacon = pkt.payload;
			}
			// hand it straight to a waiter if one matches, else queue it
			const idx = this.waiters.findIndex(w => w.want === null || w.want === pkt.payload[0]);
			if (idx >= 0) {
				const w = this.waiters.splice(idx, 1)[0];
				clearTimeout(w.timer);
				w.resolve(pkt.payload);
			} else {
				this.queue.push(pkt.payload);
				if (this.queue.length > 32) this.queue.shift();
			}
		}
	}

	_rejectAll(err) {
		for (const w of this.waiters) { clearTimeout(w.timer); w.reject(err); }
		this.waiters = [];
		for (const w of this.lineWaiters || []) { clearTimeout(w.timer); w.reject(err); }
		this.lineWaiters = [];
	}

	// The V3 firmware answers some commands with a plain text line between its
	// packets. Packets are scrambled binary, so a line is only kept when every
	// byte of it is printable and it starts "K " or "B " (the firmware's own
	// reply and boot lines); any other byte starts the collection again.
	_tapText(chunk) {
		for (const b of chunk) {
			if (b === 0x0a) {
				const line = this._text.replace(/\r$/, '');
				this._text = '';
				if (/^[KB] /.test(line)) this._gotLine(line);
			} else if ((b >= 0x20 && b < 0x7f) || b === 0x0d) {
				this._text = this._text.length < 200 ? this._text + String.fromCharCode(b) : '';
			} else {
				this._text = '';
			}
		}
	}

	_gotLine(line) {
		const idx = this.lineWaiters.findIndex(w => w.pattern.test(line));
		if (idx >= 0) {
			const w = this.lineWaiters.splice(idx, 1)[0];
			clearTimeout(w.timer);
			w.resolve(line);
		} else {
			this.lines.push(line);
			if (this.lines.length > 16) this.lines.shift();
		}
	}

	// Wait for a text line matching `pattern`. Rejects with err.timeout on time.
	expectLine(pattern, timeoutMs = 2000) {
		const idx = this.lines.findIndex(l => pattern.test(l));
		if (idx >= 0) return Promise.resolve(this.lines.splice(idx, 1)[0]);
		return new Promise((resolve, reject) => {
			const w = { pattern, resolve, reject, timer: null };
			w.timer = setTimeout(() => {
				this.lineWaiters = this.lineWaiters.filter(x => x !== w);
				const err = new Error('The radio did not answer.');
				err.timeout = true;
				reject(err);
			}, timeoutMs);
			this.lineWaiters.push(w);
		});
	}

	// ---- primitives --------------------------------------------------------

	async send(payload) {
		if (!this.connected) throw new Error('The radio is not connected.');
		const writer = this.port.writable.getWriter();
		try { await writer.write(K5.frame(payload)); }
		finally { writer.releaseLock(); }
	}

	// Wait for a packet whose first byte is `want` (or any packet if null).
	expect(want, timeoutMs = 1500) {
		const idx = this.queue.findIndex(p => want === null || p[0] === want);
		if (idx >= 0) return Promise.resolve(this.queue.splice(idx, 1)[0]);

		return new Promise((resolve, reject) => {
			const w = { want, resolve, reject, timer: null };
			w.timer = setTimeout(() => {
				this.waiters = this.waiters.filter(x => x !== w);
				const err = new Error(want === null
					? 'The radio did not answer.'
					: `The radio did not send the expected 0x${want.toString(16)} reply in time.`);
				err.timeout = true;      // as opposed to the cable being pulled
				reject(err);
			}, timeoutMs);
			this.waiters.push(w);
		});
	}

	drain() { this.queue = []; }

	// Just watch the line for `ms` and report what arrived: raw byte count,
	// packets that framed and passed their checksum, packets that did not,
	// bootloader beacons among them, and the first bytes seen. Nothing is
	// sent. This is the fault-finding check: a terminal shows the bootloader's
	// beacons as gibberish even when everything is right, because they are
	// scrambled binary, so counting them properly is the only honest test.
	// Send a few plain bytes and see whether they come straight back: the
	// test for an adapter whose TX has been shorted to its RX, with no radio
	// attached. Proves the adapter and its driver before the radio is blamed.
	async loopback(ms = 800) {
		if (!this.connected) throw new Error('The radio is not connected.');
		const probe = new TextEncoder().encode('K5-LOOP-' + Date.now());
		this._capture = [];
		const writer = this.port.writable.getWriter();
		try { await writer.write(probe); } finally { writer.releaseLock(); }
		await new Promise(resolve => setTimeout(resolve, ms));
		const got = Uint8Array.from(this._capture);
		this._capture = null;
		this.drain();
		const ok = got.length === probe.length && got.every((b, i) => b === probe[i]);
		return { ok, sent: probe, got };
	}

	async listen(ms) {
		if (!this.connected) throw new Error('The radio is not connected.');
		const before = { ...this.stats };
		this._capture = [];
		this.drain();
		await new Promise(resolve => setTimeout(resolve, ms));
		const sample = Uint8Array.from(this._capture);
		this._capture = null;
		this.drain();
		const after = this.stats;
		return {
			bytes:   after.bytes   - before.bytes,
			packets: after.packets - before.packets,
			badCrc:  after.badCrc  - before.badCrc,
			beacons: after.beacons - before.beacons,
			sample,
		};
	}

	async request(payload, want, timeoutMs = 1500, attempts = 3) {
		let last;
		for (let i = 0; i < attempts; i++) {
			try {
				// Every command here has exactly one reply, so anything already
				// queued is stale - typically bootloader broadcasts left over
				// from a flash. Dropping them stops an old packet being mistaken
				// for the answer to this command.
				this.drain();
				await this.send(payload);
				return await this.expect(want, timeoutMs);
			} catch (err) {
				last = err;
			}
		}
		throw last;
	}

	// ---- normal mode -------------------------------------------------------

	// Returns the running firmware version, e.g. "2.01.26" or "*ALERTRX 02f24b1".
	//
	// The reply to a hello is 0x15. A radio in the bootloader never sends one -
	// it only broadcasts 0x18 - so rather than let that end in a bare timeout,
	// check for a beacon before giving up and say what is actually wrong.
	async hello(timeoutMs = 1200) {
		let reply;
		try {
			reply = await this.request(K5.cmd.hello(), 0x15, timeoutMs, 2);
		} catch (err) {
			if (this.queue.some(p => K5Radio.isBootloaderBroadcast(p)))
				throw new Error('The radio is in bootloader mode, which cannot report a firmware version.');
			throw err;
		}
		const version = K5.versionString(reply.subarray(4, 20));
		if (!/^[\x20-\x7e]+$/.test(version))
			throw new Error('The radio answered with something that is not a version string.');
		return version;
	}

	// A radio in the bootloader broadcasts 0x18 packets about twice a second and
	// answers nothing else; a radio running normal firmware says nothing unless
	// asked. So: clear the queue, then listen. Anything arriving unprompted is
	// the bootloader. That test does not depend on the exact broadcast contents,
	// which differ between bootloader versions.
	// Identify it by its shape - command 0x18 carrying a 32-byte body - and not
	// by its contents. It used to demand 01 02 02 at [4..6], which is what a
	// stock 2.00.06 bootloader happens to put there; a 7.00.07 bootloader sends
	// 52 34 50 and was therefore never recognised. Those bytes are a device
	// identifier, not a protocol marker.
	static isBootloaderBroadcast(p) {
		return p[0] === 0x18 && p.length >= 7 && p[2] === 0x20 && p[3] === 0x00;
	}

	// ---- identifying the radio before writing to it ------------------------
	//
	// The beacon carries the bootloader's own version as ASCII at a fixed
	// offset. Confirmed on two lineages: a stock 2.00.06 beacon and a 7.00.07
	// one captured from hardware. This is the ONLY model evidence available at
	// flashing time, because a bootloader answers no hello - so the running
	// firmware version cannot be asked for once the radio is in this mode.
	//
	// Note this is read passively, out of a broadcast the radio sends unasked.
	// The 0x30 command is not an enquiry - it presents OUR version TO the
	// bootloader as the first step of flashing, so using it to identify a radio
	// would mean starting the flash before deciding whether flashing is safe.
	static bootloaderVersion(payload) {
		if (!payload || !K5Radio.isBootloaderBroadcast(payload)) return '';
		return K5.versionString(payload.subarray(20, 28));
	}

	// Whether the radio this bootloader belongs to can run firmware built for
	// `family`. Getting this wrong in the permissive direction writes code for
	// one chip into the other, which leaves a radio that will not start.
	static classifyBootloader(version, family = 'v1') {
		const want   = K5.FAMILIES[family];
		const actual = K5.bootloaderFamily(version);
		if (actual === family)
			return {
				ok: true, level: 'supported', family: actual,
				summary: `Bootloader ${version} — ${want.chip} hardware (${want.name}), which this firmware is built for.`,
			};

		if (actual) {
			const is = K5.FAMILIES[actual];
			return {
				ok: false, level: 'incompatible', family: actual,
				summary: `Bootloader ${version} — this radio is a ${is.name}, and the firmware you picked is for a ${want.name}.`,
				detail:
					`The radio reports bootloader ${version}, which means a ${is.chip} microcontroller (${is.name}). ` +
					`The firmware you picked is built for the ${want.chip} (${want.name}) and cannot run on it — ` +
					'installing it would leave the radio unable to start. Go back to step 1, choose ' +
					`“${is.name}” and pick a firmware from that list instead. Not sure? Take the battery off: ` +
					'a V3 says “V3” beside the barcode, often with a model like UV-K5(99).',
			};
		}

		return {
			ok: false, level: 'unknown', family: null,
			summary: `Bootloader ${version || '(unreadable)'} — not one this installer recognises.`,
			detail:
				`The radio reports bootloader ${version || 'nothing readable'}. Every UV-K5 / UV-K5(8) / UV-K6 known ` +
				'reports 2.x and every UV-K5 V3 / UV-K1 reports 7.x. This may be a variant nobody has catalogued yet, ' +
				'or different hardware. Check the label under the battery before going further.',
		};
	}

	// What we know about the attached radio, or null if it has not beaconed.
	bootloaderInfo(family = 'v1') {
		if (!this.lastBeacon) return null;
		const version = K5Radio.bootloaderVersion(this.lastBeacon);
		return { version, ...K5Radio.classifyBootloader(version, family) };
	}

	async inBootloader(timeoutMs = 1500) {
		this.drain();
		try {
			await this.expect(0x18, timeoutMs);
			return true;
		} catch { return false; }
	}

	// Poll until the radio appears in bootloader mode. `onTick` is called each
	// second so the page can count down while the user power-cycles the radio.
	async waitForBootloader(timeoutMs = 120000, onTick = () => {}) {
		const deadline = Date.now() + timeoutMs;
		this.drain();
		while (Date.now() < deadline) {
			if (!this.connected) return false;   // USB-C: the port left with the radio
			try {
				await this.expect(0x18, 1000);
				return true;
			} catch { /* keep waiting */ }
			onTick(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
		}
		return false;
	}

	static get EEPROM_SIZE()  { return 0x2000; }   // a v1 backup; see K5.FAMILIES for the V3's

	// Read every backup region of `family` into one image of its EEPROM
	// address space. A V3 is asked for 128 bytes at a time, which the ALERT /
	// F4HWN firmware answers; if the first such read gets no reply (other
	// firmware may hold a smaller buffer) it drops to serialtool's 16 for good.
	async readEeprom(onProgress = () => {}, family = 'v1') {
		const fam = K5.FAMILIES[family];
		const out = new Uint8Array(fam.backupSize).fill(0xff);
		const total = fam.backupRegions.reduce((n, [a, b]) => n + (b - a), 0);
		let step = fam.eepromBlock, done = 0, first = true;

		for (const [from, to] of fam.backupRegions) {
			for (let addr = from; addr < to; addr += step) {
				const len = Math.min(step, to - addr);
				let reply;
				try {
					reply = await this.request(K5.cmd.readEeprom(addr, len), 0x1c, 2000, first && family === 'v3' ? 1 : 3);
				} catch (err) {
					if (!(first && family === 'v3' && step > 0x10)) throw err;
					this.log(`No answer to a ${step}-byte read; reading 16 bytes at a time instead.`);
					step = 0x10;
					addr -= step;          // the loop adds it back: retry this address
					first = false;
					continue;
				}
				first = false;
				const data = reply.subarray(8, 8 + len);
				if (data.length !== len)
					throw new Error(`The radio returned ${data.length} bytes for address 0x${addr.toString(16)}, expected ${len}.`);
				// The V3 firmware echoes the address (uart.c REPLY_051B_t); check it
				// there, where the reply layout is known from source.
				const echoed = reply[4] | (reply[5] << 8);
				if (family === 'v3' && echoed !== addr)
					throw new Error(`The radio answered for address 0x${echoed.toString(16)} when asked for 0x${addr.toString(16)}.`);
				out.set(data, addr);
				done += len;
				onProgress(done / total);
			}
		}
		return out;
	}

	// Write the restore regions of `family` back from a backup image.
	async writeEeprom(bytes, onProgress = () => {}, family = 'v1') {
		const fam = K5.FAMILIES[family];
		const regions = fam.restoreRegions;
		const end = Math.max(...regions.map(([, b]) => b));
		if (bytes.length < end) throw new Error('That backup file is too short for this radio.');
		// 16 bytes per write on a V3 (two of its 8-byte flash writes), exactly as
		// serialtool restores; v1 tools have always used 0x80.
		const step = family === 'v3' ? 0x10 : 0x80;
		const total = regions.reduce((n, [a, b]) => n + (b - a), 0);
		let done = 0;
		for (const [from, to] of regions) {
			for (let addr = from; addr < to; addr += step) {
				await this.request(K5.cmd.writeEeprom(addr, bytes.subarray(addr, addr + step)), 0x1e, 2000, 3);
				done += step;
				onProgress(done / total);
			}
		}
	}

	async reset() {
		try { await this.send(K5.cmd.reset()); } catch { /* the radio may already be gone */ }
	}

	// ---- hands-off update (V3 ALERT firmware) ------------------------------
	//
	// Firmware from quansheng_alert_v3 can restart itself into the bootloader's
	// update mode when asked over USB, so updating it needs no PTT held at
	// power-on. Older firmware, and other firmware, simply does not answer.

	// The text replies only flow while the host holds DTR, and the radio drops
	// its flag after a line nobody collected, so offer it a fresh rising edge.
	async _raiseDtr() {
		if (!this.usbC || !this.port || !this.port.setSignals) return;
		try {
			await this.port.setSignals({ dataTerminalReady: false });
			await new Promise(resolve => setTimeout(resolve, 50));
			await this.port.setSignals({ dataTerminalReady: true });
		} catch { /* a reply may still come */ }
	}

	// Ask whether the radio could restart into update mode. Returns
	// { ok, fw, ver, crc } from its "K bl" line, or null when nothing answered
	// (firmware without the feature). The ALERT app stops serving USB for 3-4 s
	// while it surveys its audio pins, so a short silence proves nothing: wait
	// `timeoutMs` and ask `tries` times, as tools/hotflash.py does.
	async dfuCheck({ timeoutMs = 6000, tries = 2 } = {}) {
		this.lines = this.lines.filter(l => !/^K bl\b/.test(l));
		await this._raiseDtr();
		for (let i = 0; i < tries; i++) {
			await this.send(K5.cmd.dfuCheck());
			try {
				return K5.parseDfuLine(await this.expectLine(/^K bl\b/, timeoutMs));
			} catch (err) {
				if (!err.timeout) throw err;
			}
		}
		return null;
	}

	// Restart the radio into update mode. Resolves to
	//   { ok: true,  check }            asked, and the radio restarted (or said it would)
	//   { ok: false, reason, check }    'noreply': this firmware cannot do it;
	//                                   'guard': its bootloader is not one it trusts;
	//                                   'tx': it is transmitting; or the radio's own reason.
	// On USB-C the port goes away as the radio restarts, and the bootloader comes
	// back as a different USB device, so the page has to open it again.
	async enterUpdateMode() {
		const check = await this.dfuCheck();
		if (!check) return { ok: false, reason: 'noreply', check };
		if (!check.ok) return { ok: false, reason: 'guard', check };
		this.lines = this.lines.filter(l => !/^K dfu\b/.test(l));
		try {
			await this.send(K5.cmd.enterDfu());
		} catch (err) {
			if (!this.connected) return { ok: true, check };    // gone already: it restarted
			throw err;
		}
		try {
			const reply = K5.parseDfuLine(await this.expectLine(/^K dfu\b/, 2500));
			return reply.ok ? { ok: true, check } : { ok: false, reason: reply.err || 'refused', check };
		} catch (err) {
			// The restart often beats the reply out, taking the port with it.
			if (!this.connected || !err.timeout) return { ok: true, check };
			return { ok: false, reason: 'noreply', check };
		}
	}

	// A port this page may already open without the picker - the browser keeps
	// that permission for a device chosen before - with USB vendor id `vid`,
	// that is not open. Waits up to `timeoutMs` for one to appear (a radio
	// restarting into update mode takes a second or two). Null if none does.
	static async grantedPort(vid, timeoutMs = 6000) {
		if (!K5Radio.supported || !navigator.serial.getPorts) return null;
		const deadline = Date.now() + timeoutMs;
		do {
			try {
				for (const p of await navigator.serial.getPorts()) {
					const i = p.getInfo ? p.getInfo() : {};
					if (i.usbVendorId === vid && !p.readable) return p;
				}
			} catch { return null; }
			await new Promise(resolve => setTimeout(resolve, 500));
		} while (Date.now() < deadline);
		return null;
	}

	// ---- bootloader mode ---------------------------------------------------

	// Write a firmware image. `image` comes from K5.readImage(). The protocol
	// follows the bootloader the radio announced; an image for the other chip
	// is refused here too, not only by the page, unless `force` is given.
	async flash(image, onProgress = () => {}, { force = false } = {}) {
		const blFamily = K5.bootloaderFamily(K5Radio.bootloaderVersion(this.lastBeacon));
		if (blFamily && image.family && blFamily !== image.family && !force)
			throw new Error(`This image is for the ${K5.FAMILIES[image.family].chip} and the radio's bootloader ` +
			                `is a ${K5.FAMILIES[blFamily].chip} one. Nothing was written.`);
		const family = blFamily || image.family || 'v1';
		if (family === 'v3') return this._flashV3(image, onProgress);
		return this._flashV1(image, onProgress);
	}

	async _flashV1(image, onProgress) {
		const raw   = image.raw;
		const total = raw.length;
		if (total > K5.FAMILIES.v1.flashSize) throw new Error('Image too large for the radio.');

		this.drain();
		await this.send(K5.cmd.version(image.version));
		await this.expect(0x18, 3000);          // the bootloader acknowledges by carrying on

		for (let addr = 0; addr < total; addr += 0x100) {
			const block = raw.subarray(addr, Math.min(addr + 0x100, total));
			let done = false, lastErr = null;

			for (let attempt = 0; attempt < 3 && !done; attempt++) {
				try {
					await this.send(K5.cmd.flashBlock(addr, block, total));
					// the bootloader keeps broadcasting 0x18 early on; ignore those
					const deadline = Date.now() + 3000;
					for (;;) {
						const reply = await this.expect(null, Math.max(200, deadline - Date.now()));
						if (reply[0] === 0x1a) {
							const echoed = (reply[8] << 8) | reply[9];
							if (echoed !== addr)
								throw new Error(`The radio acknowledged block 0x${echoed.toString(16)} while we sent 0x${addr.toString(16)}.`);
							done = true;
							break;
						}
						if (Date.now() > deadline) throw new Error('No acknowledgement for this block.');
					}
				} catch (err) {
					lastErr = err;
					if (attempt < 2) this.log(`Block 0x${addr.toString(16)} failed (${err.message}) - retrying.`);
				}
			}
			if (!done)
				throw new Error(`Flashing stopped at address 0x${addr.toString(16)}: ${lastErr ? lastErr.message : 'no acknowledgement'}. ` +
				                'The radio is still in bootloader mode - switch it off and on holding PTT, then try again.');

			onProgress(Math.min(1, (addr + 0x100) / total));
		}
	}

	// The V3 / UV-K1 bootloader (7.x), after serialtool/_prog.py: answer three
	// beacons with the handshake, then send numbered 256-byte pages, each
	// acknowledged with its index and an error code.
	//
	// Hardware logs (a UV-K5 V3 over USB-C, the same page every try) showed the
	// bootloader falling silent and then going back to broadcasting its beacon
	// part-way through, with the port still open. In that state it ignores every
	// page until it hears the handshake again, so resending the page cannot help:
	// the installer has to notice the beacon, shake hands again and carry on.
	async _flashV3(image, onProgress) {
		const raw   = image.raw;
		const pages = Math.ceil(raw.length / 0x100);
		if (raw.length > K5.FAMILIES.v3.flashSize) throw new Error('Image too large for the radio.');

		const blVersion = K5Radio.bootloaderVersion(this.lastBeacon) || '7.00';
		const hello = K5.cmd.handshakeV3(blVersion);
		this.drain();
		const shaken = await this._handshakeV3(hello);
		this.log(`Handshake sent (${JSON.stringify(blVersion.slice(0, 4))}, ${shaken}×). Writing ${pages} pages.`);

		// serialtool never resends a page that has merely gone unanswered; it waits
		// up to 10 s. Resending after 3 s, as this did, only piled a second copy of
		// the page on top of a bootloader that was busy.
		const WAIT_MS = 8000, TRIES = 4, MAX_DROPS = 3;
		const token = Math.floor(Date.now() / 10) >>> 0;   // any value, constant for the session
		let drops = 0, restarts = 0, afterDrop = false;

		for (let page = 0; page < pages;) {
			const data  = raw.subarray(page * 0x100, Math.min((page + 1) * 0x100, raw.length));
			const frame = K5.cmd.flashPageV3(page, pages, data, token);
			let outcome = null;

			for (let attempt = 1; attempt <= TRIES; attempt++) {
				// anything queued is stale: a beacon sent before the radio had heard
				// the handshake, or the answer to a page we have already moved past
				this.drain();
				await this._sendPacedV3(frame);
				// the radio goes on beaconing for a moment after the handshake, and
				// sending slowly takes long enough for several to pile up: they were
				// sent before it had the page, so they are not a sign it dropped it.
				// Only the beacons go: the page's own answer can already be queued.
				this.queue = this.queue.filter(p => !K5Radio.isBootloaderBroadcast(p));
				outcome = await this._pageReplyV3(page, WAIT_MS);
				if (outcome.ok || outcome.dropped) break;
				if (outcome.refused && afterDrop) break;      // see below
				if (attempt < TRIES)
					this.log(`Page ${page + 1}/${pages} failed (${K5Radio._describeV3(outcome, WAIT_MS)}) - retrying.`);
			}

			if (outcome.ok) {
				afterDrop = false;
				page++;
				onProgress(page / pages);
				continue;
			}

			if (outcome.dropped) {
				if (++drops > MAX_DROPS)
					throw new Error(`Flashing stopped at page ${page + 1} of ${pages}: the radio keeps going back to ` +
					                'waiting for a handshake. The radio is still in bootloader mode - switch it off and on ' +
					                'holding PTT, then try again.');
				this.log(`Page ${page + 1}/${pages}: the radio went back to broadcasting its beacon, so it has forgotten ` +
				         `the handshake (${K5Radio._describeV3(outcome, WAIT_MS)}). Shaking hands again (${drops}/${MAX_DROPS}).`);
				this.drain();
				await this._handshakeV3(hello);
				afterDrop = true;
				continue;                                      // the same page again
			}

			// A radio that has just been re-introduced and still refuses this page may
			// only take them in order. Start over once from the first page.
			if (outcome.refused && afterDrop && restarts < 1) {
				restarts++;
				this.log(`Page ${page + 1}/${pages}: refused after a new handshake (${K5Radio._describeV3(outcome, WAIT_MS)}) - starting again from page 1.`);
				page = 0;
				afterDrop = false;
				onProgress(0);
				continue;
			}

			throw new Error(`Flashing stopped at page ${page + 1} of ${pages}: ${K5Radio._describeV3(outcome, WAIT_MS)}. ` +
			                'The radio is still in bootloader mode - switch it off and on holding PTT, then try again.');
		}
	}

	// Send one flash page slowly: 16 bytes at a time with a short pause between
	// them. The V3 / UV-K1 bootloader loses bytes when a whole 280-byte page
	// arrives as one fast burst, which is how a browser sends it; it then never
	// answers that page and falls back to waiting for a handshake. The page it
	// stops at is repeatable (page 30 on a fresh radio) and depends on how the
	// bytes arrive, not on what they are. Tested on a real radio: the same bytes
	// written from PowerShell went through all 455 pages, and from Chrome only
	// when sent in 16-byte pieces with a 2 ms gap (about 0.28 s a page, two
	// minutes in all). serialtool is not affected.
	async _sendPacedV3(payload, chunk = 16, gapMs = 2) {
		if (!this.connected) throw new Error('The radio is not connected.');
		const bytes = K5.frame(payload);
		const writer = this.port.writable.getWriter();
		try {
			for (let at = 0; at < bytes.length; at += chunk) {
				await writer.write(bytes.subarray(at, at + chunk));
				if (at + chunk < bytes.length)
					await new Promise(resolve => setTimeout(resolve, gapMs));   // none after the last piece
			}
		} finally { writer.releaseLock(); }
	}

	// Answer the three beacons that start a V3 flash with the handshake. A radio
	// that has heard enough stops beaconing, which ends it early; a radio that
	// never beacons at all is an error. Returns how many handshakes were sent.
	async _handshakeV3(hello) {
		let shaken = 0;
		for (let i = 0; i < 3; i++) {
			try {
				await this.expect(0x18, 2500);
			} catch (err) {
				if (!err.timeout) throw err;               // the cable went, not a quiet radio
				if (shaken) break;                         // it has heard us and stopped beaconing: carry on
				throw new Error('The radio stopped broadcasting before the handshake. Switch it off, hold PTT, ' +
				                'switch it on, and try again.');
			}
			await this.send(hello);
			shaken++;
		}
		return shaken;
	}

	// Wait for the acknowledgement of one page. Resolves to
	//   { ok: true }
	//   { refused: code }          the radio answered with an error code
	//   { dropped: true }          it is broadcasting its beacon again, so it has
	//                              forgotten the handshake and will ignore pages
	//   { silent: true }           nothing settled it within `waitMs`
	// each with `seen`: what else arrived meanwhile, for the log.
	async _pageReplyV3(page, waitMs) {
		const seen = { beacons: 0, acks: [], other: 0 };
		const deadline = Date.now() + waitMs;
		for (;;) {
			const left = deadline - Date.now();
			if (left <= 0) return { silent: true, seen };
			let reply;
			try {
				reply = await this.expect(null, left);
			} catch (err) {
				if (err.timeout) return { silent: true, seen };
				throw err;
			}
			if (reply[0] === 0x1a && reply[1] === 0x05 && reply.length >= 12) {
				const r = K5.parseFlashReplyV3(reply);
				if (r.page !== page) {                     // a late answer to an earlier page
					if (!seen.acks.includes(r.page + 1)) seen.acks.push(r.page + 1);
					continue;
				}
				if (r.err) return { refused: r.err, seen };
				return { ok: true, seen };
			}
			if (K5Radio.isBootloaderBroadcast(reply)) {
				// One beacon can be a straggler sent just before the radio heard the
				// handshake. Three in a row (the bootloader sends about five a second)
				// and no answer is a radio that is waiting to be introduced again.
				if (++seen.beacons >= 3) return { dropped: true, seen };
				continue;
			}
			seen.other++;
		}
	}

	// Plain words for a failed page, including whatever else the radio sent.
	static _describeV3(outcome, waitMs) {
		const s = outcome.seen || { beacons: 0, acks: [], other: 0 };
		const heard = [];
		if (s.beacons) heard.push(`its waiting beacon x${s.beacons}`);
		if (s.acks.length) heard.push(`answers for page ${s.acks.join(', ')}`);
		if (s.other) heard.push(`${s.other} other packet${s.other === 1 ? '' : 's'}`);
		const tail = heard.length ? `; it sent ${heard.join(', ')}` : '';
		if (outcome.refused) return `the radio refused the page (error ${outcome.refused})${tail}`;
		if (outcome.dropped) return `no answer, and the radio is waiting for a handshake again${tail}`;
		return `no answer for ${Math.round(waitMs / 1000)} s${tail}`;
	}
}

if (typeof window !== 'undefined') window.K5Radio = K5Radio;
if (typeof module !== 'undefined' && module.exports) module.exports = K5Radio;
