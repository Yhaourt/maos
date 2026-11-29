// adb.js: the small part of the adb protocol the maOS installer needs, over
// WebUSB, with no library (a third-party one lost its packets with this phone):
// connect, authenticate, run shell commands, push files.
//
// Protocol (platform/packages/modules/adb, protocol.txt): every message is a
// 24-byte header (command, arg0, arg1, payload length, checksum, magic), then
// its payload in a separate USB transfer. Streams (a shell command, the file
// sync service) are opened with OPEN, fed with WRTE, each WRTE acknowledged by
// an OKAY, and ended with CLSE.
//
// Authentication: the phone sends a random token; we sign it with our RSA key.
// The first time the phone does not know the key: we send the public key and
// the phone asks "Allow USB debugging?". The key stays in this browser.

const A_CNXN = 0x4e584e43, A_AUTH = 0x48545541, A_OPEN = 0x4e45504f,
  A_OKAY = 0x59414b4f, A_CLSE = 0x45534c43, A_WRTE = 0x45545257;
const AUTH_TOKEN = 1, AUTH_SIGNATURE = 2, AUTH_RSAPUBLICKEY = 3;
const VERSION = 0x01000001;
const MAX_DATA = 256 * 1024;
const KEY_STORE = 'maos-adb-key';

export const ADB_FILTER = { classCode: 0xff, subclassCode: 0x42, protocolCode: 1 };

const name = (c) => String.fromCharCode(c & 255, (c >> 8) & 255, (c >> 16) & 255, (c >>> 24) & 255);
const utf8 = (s) => new TextEncoder().encode(s);

// ------------------------------------------------------------------ RSA ----
// adb signs the 20-byte token as a SHA-1 digest (PKCS#1 v1.5), which Web
// Crypto cannot do on a ready-made digest: the signature is computed by hand.

const b64uToBig = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  let hex = '';
  for (let i = 0; i < bin.length; i++) hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
  return BigInt('0x' + hex);
};
function modPow(base, exp, mod) {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = result * base % mod;
    base = base * base % mod;
    exp >>= 1n;
  }
  return result;
}
function bigToBytes(n, length) {           // big-endian, fixed length
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
}

async function loadKey() {
  let jwk = null;
  try { jwk = JSON.parse(localStorage.getItem(KEY_STORE)); } catch (e) { jwk = null; }
  if (!jwk) {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-1' },
      true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    try { localStorage.setItem(KEY_STORE, JSON.stringify(jwk)); } catch (e) { /* kept for this visit only */ }
  }
  return { n: b64uToBig(jwk.n), d: b64uToBig(jwk.d), e: b64uToBig(jwk.e) };
}

const SHA1_PREFIX = [0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14];
function sign(key, token) {
  const em = new Uint8Array(256);           // 00 01 FF..FF 00 DigestInfo(SHA-1) token
  em[1] = 1;
  const t = SHA1_PREFIX.length + token.length;
  em.fill(0xff, 2, 256 - t - 1);
  em.set(SHA1_PREFIX, 256 - t);
  em.set(token, 256 - token.length);
  let m = 0n;
  for (const b of em) m = (m << 8n) | BigInt(b);
  return bigToBytes(modPow(m, key.d, key.n), 256);
}

// Android's own public key format (RSAPublicKey in libcrypto_utils), base64,
// then " name\0".
function androidPublicKey(key, label) {
  const words = 64;
  const view = new DataView(new ArrayBuffer(4 + 4 + words * 4 + words * 4 + 4));
  const two32 = 1n << 32n;
  const n0 = key.n % two32;
  const n0inv = (two32 - modPow(n0, (1n << 31n) - 1n, two32)) % two32;   // -1/n0 mod 2^32 (n0 odd)
  view.setUint32(0, words, true);
  view.setUint32(4, Number(n0inv), true);
  let n = key.n;
  for (let i = 0; i < words; i++) { view.setUint32(8 + i * 4, Number(n % two32), true); n /= two32; }
  let rr = modPow(2n, 4096n, key.n);
  for (let i = 0; i < words; i++) { view.setUint32(8 + words * 4 + i * 4, Number(rr % two32), true); rr /= two32; }
  view.setUint32(8 + words * 8, Number(key.e), true);
  let bin = '';
  new Uint8Array(view.buffer).forEach((b) => { bin += String.fromCharCode(b); });
  return utf8(btoa(bin) + ' ' + label + '\0');
}

// -------------------------------------------------------------- Device ----

export class AdbDevice {
  constructor(usb, log) {
    this.usb = usb;
    this.log = log || (() => {});
    this.streams = new Map();               // our id -> stream
    this.nextId = 1;
    this.maxData = 4096;
  }

  /** Ask the user to pick a phone (Chrome's list), then connect and authenticate. */
  static async request(log, onPrompt) {
    const usb = await navigator.usb.requestDevice({ filters: [ADB_FILTER] });
    const device = new AdbDevice(usb, log);
    await device.connect(onPrompt);
    return device;
  }

  // The same phone again after the cable dropped: Chrome already allowed it,
  // so no list to pick from (the list only if it is not plugged in yet).
  static async reconnect(log, onPrompt) {
    const known = (await navigator.usb.getDevices()).filter((d) =>
      d.configuration && d.configuration.interfaces.some((i) => i.alternates.some((a) =>
        a.interfaceClass === ADB_FILTER.classCode && a.interfaceSubclass === ADB_FILTER.subclassCode)));
    if (!known.length) return AdbDevice.request(log, onPrompt);
    const device = new AdbDevice(known[0], log);
    await device.connect(onPrompt);
    return device;
  }

  async open() {
    await this.usb.open();
    if (!this.usb.configuration) await this.usb.selectConfiguration(1);
    for (const iface of this.usb.configuration.interfaces) {
      for (const alt of iface.alternates) {
        if (alt.interfaceClass === 0xff && alt.interfaceSubclass === 0x42 && alt.interfaceProtocol === 1) {
          await this.usb.claimInterface(iface.interfaceNumber);
          if (iface.alternates.length > 1) await this.usb.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
          this.outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk').endpointNumber;
          this.inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk').endpointNumber;
          return;
        }
      }
    }
    throw new Error('ce téléphone n\'a pas le débogage USB activé');
  }

  async send(command, arg0, arg1, payload) {
    payload = payload || new Uint8Array(0);
    const h = new DataView(new ArrayBuffer(24));
    let sum = 0;
    for (const b of payload) sum = (sum + b) >>> 0;
    [command, arg0, arg1, payload.length, sum, (command ^ 0xffffffff) >>> 0]
      .forEach((v, i) => h.setUint32(i * 4, v >>> 0, true));
    this.log('→ ' + name(command));
    await this.usb.transferOut(this.outEp, h.buffer);
    if (payload.length) await this.usb.transferOut(this.outEp, payload);
  }

  async receive() {
    const head = await this.usb.transferIn(this.inEp, 24);
    if (!head.data || head.data.byteLength < 24) throw new Error('réponse USB incomplète');
    const command = head.data.getUint32(0, true), arg0 = head.data.getUint32(4, true),
      arg1 = head.data.getUint32(8, true), length = head.data.getUint32(12, true);
    const payload = new Uint8Array(length);
    let got = 0;
    while (got < length) {
      const part = await this.usb.transferIn(this.inEp, length - got);
      payload.set(new Uint8Array(part.data.buffer, part.data.byteOffset, part.data.byteLength), got);
      got += part.data.byteLength;
    }
    this.log('← ' + name(command));
    return { command, arg0, arg1, payload };
  }

  async connect(onPrompt) {
    await this.open();
    const key = await loadKey();
    await this.send(A_CNXN, VERSION, MAX_DATA, utf8('host::\0'));
    let signed = false, offered = false;
    for (;;) {
      const p = await this.receive();
      if (p.command === A_CNXN) { this.maxData = Math.min(p.arg1, MAX_DATA); break; }
      if (p.command !== A_AUTH || p.arg0 !== AUTH_TOKEN) continue;
      if (!signed) {
        signed = true;
        await this.send(A_AUTH, AUTH_SIGNATURE, 0, sign(key, p.payload));
      } else if (!offered) {
        offered = true;
        if (onPrompt) onPrompt();             // the phone now asks "Allow USB debugging?"
        await this.send(A_AUTH, AUTH_RSAPUBLICKEY, 0, androidPublicKey(key, 'maOS@installer'));
      }
    }
    this.reading = this.readLoop();
  }

  // One reader for every stream: each packet goes to the stream it belongs to.
  async readLoop() {
    try {
      for (;;) {
        const p = await this.receive();
        const stream = this.streams.get(p.arg1);
        if (!stream) continue;
        if (p.command === A_OKAY) { stream.remote = p.arg0; stream.onOkay(); }
        else if (p.command === A_WRTE) { stream.onData(p.payload); await this.send(A_OKAY, stream.local, p.arg0); }
        else if (p.command === A_CLSE) { this.streams.delete(stream.local); stream.onClose(); }
      }
    } catch (e) {
      for (const s of this.streams.values()) s.onClose(e);
      this.streams.clear();
    }
  }

  async openStream(service) {
    const local = this.nextId++;
    const stream = {
      local, remote: 0, chunks: [], closed: false,
      okayWaiters: [], closeWaiters: [],
      onOkay() { const w = this.okayWaiters.shift(); if (w) w(); },
      onData(d) { this.chunks.push(d); },
      onClose(e) { this.closed = true; this.error = e; this.closeWaiters.forEach((w) => w()); this.okayWaiters.forEach((w) => w()); },
    };
    this.streams.set(local, stream);
    const opened = new Promise((ok) => stream.okayWaiters.push(ok));
    await this.send(A_OPEN, local, 0, utf8(service + '\0'));
    await opened;
    if (stream.closed) throw new Error('le téléphone a refusé ' + service.split(':')[0]);
    return stream;
  }

  async write(stream, data) {
    for (let at = 0; at < data.length; at += this.maxData) {
      if (stream.closed) throw stream.error || new Error('flux fermé');
      const okay = new Promise((ok) => stream.okayWaiters.push(ok));
      await this.send(A_WRTE, stream.local, stream.remote, data.subarray(at, at + this.maxData));
      await okay;                             // one write at a time, as adb v1 wants
    }
  }

  closed(stream) {
    return stream.closed ? Promise.resolve() : new Promise((ok) => stream.closeWaiters.push(ok));
  }

  /** A shell command (run by the phone's shell), its output as text. */
  async shell(command) {
    const stream = await this.openStream('exec:' + command);
    await this.closed(stream);
    const all = new Uint8Array(stream.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of stream.chunks) { all.set(c, at); at += c.length; }
    return new TextDecoder().decode(all).trim();
  }

  /** Copy a Blob/File to a path on the phone (the adb "sync" service). */
  async push(blob, path, mode) {
    const stream = await this.openStream('sync:');
    const msg = (id, length) => {
      const b = new Uint8Array(8);
      b.set(utf8(id));
      new DataView(b.buffer).setUint32(4, length, true);
      return b;
    };
    const target = utf8(path + ',' + (0x8000 | (mode || 0o644)));   // regular file
    await this.write(stream, concat(msg('SEND', target.length), target));
    const data = new Uint8Array(await blob.arrayBuffer());
    const CHUNK = 64 * 1024;
    for (let at = 0; at < data.length; at += CHUNK) {
      const part = data.subarray(at, at + CHUNK);
      await this.write(stream, concat(msg('DATA', part.length), part));
    }
    stream.chunks = [];
    await this.write(stream, msg('DONE', Math.floor(Date.now() / 1000)));
    // The answer: OKAY, or FAIL and a message.
    for (let i = 0; i < 200 && !stream.chunks.length && !stream.closed; i++) await new Promise((r) => setTimeout(r, 25));
    const answer = stream.chunks.length ? new TextDecoder().decode(concat(...stream.chunks)) : '';
    await this.write(stream, msg('QUIT', 0)).catch(() => {});
    if (answer.slice(0, 4) !== 'OKAY') throw new Error('envoi refusé : ' + (answer.slice(8) || 'pas de réponse'));
  }

  async close() {
    try { await this.usb.close(); } catch (e) { /* already gone */ }
  }
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
