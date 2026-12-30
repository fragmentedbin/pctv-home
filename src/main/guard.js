// Starts PCTV Home again if it crashes. A tiny helper process waits for the app to disappear; on a
// normal quit the app stops the helper first. It gives up after a few crashes in a row.
const { spawn } = require('child_process');
const fs = require('fs');

const MAX = 3, WINDOW = 10 * 60 * 1000;

/** True when another automatic start is allowed; remembers it in `file`. */
function mayRestart(file, now = Date.now()) {
  let times = [];
  try { times = JSON.parse(fs.readFileSync(file, 'utf8')).filter(t => now - t < WINDOW && t <= now); } catch {}
  if (times.length >= MAX) return false;
  try { fs.writeFileSync(file, JSON.stringify([...times, now])); } catch { return false; } // can't count: don't risk a loop
  return true;
}

/** Called by the app. Returns stop(), to call on every deliberate exit. */
function startGuard({ file, exe = process.execPath, args = [], delay = 1500 }) {
  const p = spawn(process.execPath, [__filename, JSON.stringify({ file, exe, args, delay })], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'ignore', 'ignore'], detached: true, windowsHide: true,
  });
  p.on('error', e => console.warn('[guard]', e.message));
  p.stdin.on('error', () => {});
  p.unref(); p.stdin.unref?.();
  return () => { try { p.kill(); } catch {} };
}

if (require.main === module && process.argv[2]) {
  const { file, exe, args, delay } = JSON.parse(process.argv[2]);
  process.stdin.on('error', () => {});
  process.stdin.on('close', () => setTimeout(() => { // the app is gone
    if (!mayRestart(file)) process.exit(1);
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    spawn(exe, args, { env, detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
  }, delay));
  process.stdin.resume();
}

module.exports = { startGuard, mayRestart };
