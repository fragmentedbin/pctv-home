// Gives the PC a name on the home network (pctv-482.local), so the phone still finds it after the
// router hands out a new address. Answers multicast DNS questions for that one name, nothing else.
const dgram = require('dgram');

const GROUP = '224.0.0.251', PORT = 5353, TTL = 120;
const A = 1, AAAA = 28, NSEC = 47, ANY = 255;

const encodeName = name => Buffer.concat([...name.split('.').map(l => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);

/** The questions in a DNS packet: [{ name, type, unicast }]. Throws on a broken one. */
function questions(buf) {
  if (buf.length < 12 || buf[2] & 0x80) return []; // too short, or an answer
  const out = [];
  let p = 12;
  const readName = () => {
    const labels = [];
    let at = p, end = -1;
    for (let hops = 0; hops < 40; hops++) {
      const n = buf.readUInt8(at);
      if ((n & 0xc0) === 0xc0) { if (end < 0) end = at + 2; at = buf.readUInt16BE(at) & 0x3fff; continue; }
      if (!n) { p = end < 0 ? at + 1 : end; return labels.join('.').toLowerCase(); }
      labels.push(buf.toString('utf8', at + 1, at + 1 + n)); at += 1 + n;
    }
    throw new Error('bad name');
  };
  for (let i = Math.min(buf.readUInt16BE(4), 20); i > 0; i--) {
    const name = readName(), type = buf.readUInt16BE(p), cls = buf.readUInt16BE(p + 2);
    p += 4; out.push({ name, type, unicast: !!(cls & 0x8000) });
  }
  return out;
}

const record = (name, type, data, flush) => {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0); head.writeUInt16BE(flush ? 0x8001 : 1, 2); head.writeUInt32BE(TTL, 4); head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
};
/** An answer packet. `legacy` = asked by a plain DNS client: repeat its id and question. */
function answer(name, ip, type, legacy) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(0x8400, 2); head.writeUInt16BE(1, 6);
  // there is no IPv6 address: say so, or iPhones wait seconds for one
  const none = Buffer.concat([encodeName(name), Buffer.from([0, 1, 0x40])]); // NSEC: only A exists
  const rec = type === AAAA ? record(name, NSEC, none, !legacy) : record(name, A, Buffer.from(ip.split('.').map(Number)), !legacy);
  if (!legacy) return Buffer.concat([head, rec]);
  head.writeUInt16BE(legacy.id, 0); head.writeUInt16BE(1, 4);
  const q = Buffer.alloc(4); q.writeUInt16BE(type, 0); q.writeUInt16BE(1, 2);
  return Buffer.concat([head, encodeName(name), q, rec]);
}

function createMdns({ name, log = console }) {
  let sock = null, ip = '', retry = null;
  const send = (buf, port = PORT, to = GROUP) => sock?.send(buf, port, to, () => {}); // a lost packet is asked for again
  function onMessage(buf, from) {
    let qs; try { qs = questions(buf); } catch { return; }
    for (const q of qs) {
      if (q.name !== name || ![A, AAAA, ANY].includes(q.type)) continue;
      if (from.port !== PORT) send(answer(name, ip, q.type, { id: buf.readUInt16BE(0) }), from.port, from.address);
      else {
        if (q.unicast) send(answer(name, ip, q.type), from.port, from.address);
        send(answer(name, ip, q.type));
      }
    }
  }
  function close() { clearTimeout(retry); const s = sock; sock = null; try { s?.close(); } catch {} }
  function open() {
    const s = sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', e => {
      if (sock !== s) return;
      log.warn('[name]', e.message); close();
      retry = setTimeout(open, 60000); retry.unref?.();
    });
    s.on('message', onMessage);
    s.bind(PORT, () => {
      if (sock !== s) return;
      try { s.addMembership(GROUP, ip); s.setMulticastInterface(ip); s.setMulticastTTL(255); } catch (e) { s.emit('error', e); return; }
      s.unref();
      send(answer(name, ip, A)); // tell everyone who remembers the old address
      log.log(`[name] this PC is ${name} (${ip})`);
    });
  }
  return {
    name,
    /** Start answering, or move to a new address. */
    setIp(v) { if (v === ip && (sock || retry)) return; close(); ip = v; if (ip && !ip.startsWith('127.')) open(); },
    stop: close,
  };
}

module.exports = { createMdns, questions, answer };
