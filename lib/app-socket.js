// A local socket the agent's tools use to ask the running app for work it does better than
// a script: screenshots and PDFs rendered by DOCD itself (lib/shot.js) rather than by an
// outside browser. The skill's docd-app.mjs is the client.
//
// Protocol: one JSON request line in, one JSON reply line out, then the connection closes.
// Every request may carry "session": the DOCD_SESSION of the agent asking, which tells the
// app which window's agent it is (main.js, sessionWindow).
//   {"cmd":"open","doc":"/abs/doc.docd.html"} -> {"ok":true,"message":"…"}
//     show that document in the asking agent's window (docd-app.mjs new calls it too)
//   {"cmd":"shot","doc":"/abs/doc.docd.html","screens":[1,3]|null,"width":900,"height":1200,"out":"/abs/dir"|null}
//     -> {"ok":true,"files":["/abs/dir/doc-01-900x1200.png", …],"total":N}
//   {"cmd":"pdf","doc":"/abs/doc.docd.html","out":"/abs/Doc-Name.pdf"|null}
//     -> {"ok":true,"file":"/abs/Doc-Name.pdf","pages":N}
//   {"cmd":"end-check"} -> {"ok":true,"remind":"…"|null}  (Claude Code's Stop hook)
//   errors -> {"ok":false,"error":"…"}
// shot and pdf also tell the app which document the agent is working on (hooks.used), so its
// window can show a document the agent wrote with a shell command.
// The socket file is only accessible to the user (0600 in a 0700 folder on macOS/Linux).
// Agents find it through the DOCD_SOCKET environment variable.

const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { captureScreens, printPdf } = require('./shot');

const MAX_SIDE = 4096;

function socketPath(userData) {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\docd-${crypto.createHash('sha1').update(userData).digest('hex').slice(0, 12)}`;
  }
  const p = path.join(userData, 'docd.sock');
  // Unix socket paths are limited to ~104 bytes on macOS.
  return Buffer.byteLength(p) < 100 ? p : path.join(os.tmpdir(), `docd-${process.getuid()}.sock`);
}

const baseName = (doc) => path.basename(doc).replace(/\.docd\.html?$|\.html?$/i, '');
const defaultOutDir = (doc) => path.join(os.tmpdir(), 'docd-shots', baseName(doc));

async function run(req, hooks) {
  const session = typeof req.session === 'string' ? req.session : null;
  if (req.cmd === 'end-check') return { ok: true, remind: hooks.endCheck?.(session) || null };
  const doc = typeof req.doc === 'string' ? path.resolve(req.doc) : '';
  if (!doc || !/\.html?$/i.test(doc) || !fs.existsSync(doc)) throw new Error(`No such document: ${req.doc}`);

  if (req.cmd === 'open') {
    if (!hooks.open) throw new Error('This DOCD can\'t open documents for agents.');
    return hooks.open(session, doc);
  }
  hooks.used?.(session, doc);

  if (req.cmd === 'shot') {
    const width = Number.isInteger(req.width) ? req.width : 900;
    const height = Number.isInteger(req.height) ? req.height : 1200;
    if (width < 200 || height < 200 || width > MAX_SIDE || height > MAX_SIDE) throw new Error(`Size ${width}x${height} is out of range (200–${MAX_SIDE}).`);
    const screens = Array.isArray(req.screens) ? req.screens.filter(Number.isInteger) : null;
    const out = typeof req.out === 'string' && req.out ? path.resolve(req.out) : defaultOutDir(doc);
    fs.mkdirSync(out, { recursive: true });
    const shots = await captureScreens(doc, { width, height, screens });
    const files = shots.map(({ index, image }) => {
      const f = path.join(out, `${baseName(doc)}-${String(index + 1).padStart(2, '0')}-${width}x${height}.png`);
      fs.writeFileSync(f, image.toPNG());
      return f;
    });
    return { ok: true, files, total: shots[0]?.total ?? 0 };
  }

  if (req.cmd === 'pdf') {
    const out = typeof req.out === 'string' && req.out ? path.resolve(req.out) : path.join(path.dirname(doc), `${baseName(doc)}.pdf`);
    if (!/\.pdf$/i.test(out)) throw new Error(`${out} must end in .pdf`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const { data, pages } = await printPdf(doc);
    fs.writeFileSync(out, data);
    return { ok: true, file: out, pages };
  }
  throw new Error(`Unknown command: ${req.cmd}`);
}

// Requests run one at a time: each opens its own offscreen window.
// hooks (from main.js): open(session, doc) -> reply, used(session, doc),
// endCheck(session) -> reminder text or null.
function startAppSocket(userData, hooks = {}) {
  const file = socketPath(userData);
  if (process.platform !== 'win32') { try { fs.rmSync(file, { force: true }); } catch {} }
  let queue = Promise.resolve();
  const server = net.createServer((conn) => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('error', () => {});
    conn.on('data', (d) => {
      buf += d;
      if (buf.length > 1 << 20) return conn.destroy();
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let req;
      try { req = JSON.parse(buf.slice(0, nl)); } catch { return conn.end(JSON.stringify({ ok: false, error: 'Bad request' }) + '\n'); }
      // open and end-check answer at once; they don't wait behind a render.
      const quick = req.cmd === 'open' || req.cmd === 'end-check';
      const job = () => run(req, hooks);
      const p = quick ? Promise.resolve().then(job) : (queue = queue.then(job, job));
      p.then(
        (res) => conn.end(JSON.stringify(res) + '\n'),
        (e) => conn.end(JSON.stringify({ ok: false, error: e.message || String(e) }) + '\n'));
    });
  });
  server.on('error', (e) => console.error('DOCD socket:', e.message));
  server.listen(file, () => { if (process.platform !== 'win32') { try { fs.chmodSync(file, 0o600); } catch {} } });
  return { file, close: () => { server.close(); if (process.platform !== 'win32') { try { fs.rmSync(file, { force: true }); } catch {} } } };
}

module.exports = { startAppSocket, socketPath };
