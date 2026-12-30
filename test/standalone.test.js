const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { questions, answer } = require('../src/server/lib/mdns');
const { mayRestart } = require('../src/main/guard');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pctv-'));
const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

const ask = (name, type, cls = 1) => Buffer.concat([Buffer.from([0, 7, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...name.split('.').map(l => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0, 0, type, cls >> 8, cls & 255])]);

test('network name: reads questions, answers with the address', () => {
  assert.deepEqual(questions(ask('PCTV-482.local', 1, 0x8001)), [{ name: 'pctv-482.local', type: 1, unicast: true }]);
  assert.deepEqual(questions(answer('pctv-482.local', '10.0.0.7', 1)), [], 'answers are not questions');
  assert.throws(() => questions(Buffer.concat([ask('a.local', 1).subarray(0, 12), Buffer.from([0xc0, 12])])), 'a name that points at itself');
  const a = answer('pctv-482.local', '10.0.0.7', 1);
  assert.equal(a.readUInt16BE(2), 0x8400); assert.deepEqual([...a.subarray(-4)], [10, 0, 0, 7]);
  const legacy = answer('pctv-482.local', '10.0.0.7', 1, { id: 7 });
  assert.equal(legacy.readUInt16BE(0), 7); assert.equal(legacy.readUInt16BE(4), 1);
  assert.equal(answer('pctv-482.local', '10.0.0.7', 28).readUInt16BE(12 + 16), 47, 'no IPv6 address: says so');
});

test('crash restarts are limited', () => {
  const f = path.join(tmp(), 'r.json'), now = 1e12;
  assert.deepEqual([0, 1, 2, 3].map(i => mayRestart(f, now + i)), [true, true, true, false]);
  assert.equal(mayRestart(f, now + 11 * 60000), true, 'counts again later');
});

test('the helper restarts a killed app, and not one that quit', async () => {
  const d = tmp(), run = async (name, quit) => {
    const mark = path.join(d, name);
    const cfg = { file: path.join(d, name + '.json'), args: ['-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, 'x')`], delay: 100 };
    const src = `const stop = require(${JSON.stringify(require.resolve('../src/main/guard'))}).startGuard(${JSON.stringify(cfg)}); setTimeout(() => { ${quit ? 'stop(); process.exit(0)' : "process.kill(process.pid, 'SIGKILL')"} }, 700); setInterval(() => {}, 1000)`;
    spawn(process.execPath, ['-e', src], { stdio: 'ignore' });
    return until(() => fs.existsSync(mark), quit ? 3000 : 10000);
  };
  const [killed, quit] = await Promise.all([run('killed', false), run('quit', true)]);
  assert.equal(killed, true); assert.equal(quit, false);
});
