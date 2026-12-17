#!/usr/bin/env node
// Ask the running DOCD app to make, open, screenshot or print a document. DOCD renders the
// document itself, exactly as it shows it; no browser is needed (never run Chrome from DOCD).
// Works from an agent started by DOCD (it sets DOCD_SOCKET, and DOCD_SESSION so the app knows
// which window's agent is asking).
//
//   node docd-app.mjs new doc.docd.html --title TEXT [--subtitle TEXT] [--cover]
//       Makes a new document from doc-skeleton.html (the house style) and opens it in this
//       agent's DOCD window: the <h1> title and a subtitle line, or with --cover the cover page,
//       "About this document" and the contents list (for documents longer than ~4 pages).
//       Refuses to overwrite a file.
//   node docd-app.mjs open doc.docd.html
//       Shows that document in this agent's DOCD window.
//   node docd-app.mjs shot doc.docd.html [SCREENS] [--size WxH] [--out DIR]
//       Screenshots of the document as it reads on screen, one PNG per screenful from the top.
//       SCREENS: 2 | 1,3 | 1-4 | all (default all, at most 30). Size default 900x1200.
//       Prints one PNG path per screen. Default folder: <tmp>/docd-shots/<doc name>/.
//   node docd-app.mjs pdf doc.docd.html [OUT.pdf]
//       Prints the document to PDF (A4 and margins from its @page rule, backgrounds on, the
//       headings as PDF bookmarks). Default: <doc name>.pdf next to the document.
//       Prints the PDF's path and page count.
//   node docd-app.mjs end-check
//       Used by DOCD's Claude Code Stop hook, not by agents: prints a hook decision when a
//       run that wrote files ends with no document on screen.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const USAGE = `usage: node docd-app.mjs new <doc.docd.html> --title <text> [--subtitle <text>] [--cover]
       node docd-app.mjs open <doc>
       node docd-app.mjs shot <doc> [2|1,3|1-4|all] [--size 900x1200] [--out DIR]
       node docd-app.mjs pdf <doc> [out.pdf]`;
const usage = () => { console.error(USAGE); process.exit(2); };
const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };

const session = process.env.DOCD_SESSION || null;

function ask(req) {
  const sock = process.env.DOCD_SOCKET;
  if (!sock) return Promise.reject(Object.assign(new Error('DOCD_SOCKET is not set: run this from an agent started by the DOCD app (View › Agent Terminal).'), { code: 3 }));
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(sock);
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('connect', () => conn.write(JSON.stringify({ ...req, session }) + '\n'));
    conn.on('data', (d) => { buf += d; });
    conn.on('error', (e) => reject(Object.assign(new Error(`Can't reach DOCD (${e.code || e.message}). Is the app still running?`), { code: 3 })));
    conn.on('end', () => {
      try { resolve(JSON.parse(buf)); } catch { reject(Object.assign(new Error('DOCD sent no reply.'), { code: 3 })); }
    });
  });
}

const [cmd, target, ...rest] = process.argv.slice(2);

// ---------------------------------------------------------------- end-check (Stop hook)

if (cmd === 'end-check') {
  // Never fails the hook: no reply, no decision.
  try {
    const res = await ask({ cmd: 'end-check' });
    if (res.ok && res.remind) console.log(JSON.stringify({ decision: 'block', reason: res.remind }));
  } catch {}
  process.exit(0);
}

if (!['new', 'open', 'shot', 'pdf'].includes(cmd) || !target) usage();
const file = path.resolve(target);

// ---------------------------------------------------------------- new

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 48) || 'title';

function newDoc() {
  const opt = { cover: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (a === '--title' && v) { opt.title = v; i++; }
    else if (a === '--subtitle' && v) { opt.subtitle = v; i++; }
    else if (a === '--cover') opt.cover = true;
    else usage();
  }
  if (!opt.title) fail('new: give the document a title with --title.', 2);
  if (!/\.html?$/i.test(file)) fail(`new: ${file} must end in .docd.html.`, 2);
  if (fs.existsSync(file)) fail(`new: ${file} already exists; choose another name, or edit that document.`);

  const skel = fs.readFileSync(path.join(here, 'doc-skeleton.html'), 'utf8');
  const bodyAt = skel.search(/<body\b[^>]*>/i);
  const headPart = skel.slice(0, skel.indexOf('>', bodyAt) + 1)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(opt.title)}${opt.subtitle ? ` — ${esc(opt.subtitle)}` : ''}</title>`);
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let body;
  if (opt.cover) {
    const m = skel.match(/<section class="cover">[\s\S]*?<!-- \/docd:cover -->/);
    if (!m) fail('new: the skeleton has no cover block.');
    body = m[0].replace('<!-- /docd:cover -->', '').trimEnd()
      .replace(/<h1 id="title">[\s\S]*?<\/h1>/, `<h1 id="${slug(opt.title)}">${esc(opt.title)}</h1>`)
      .replace(/(<div class="sub">)[\s\S]*?(<\/div>)/, `$1${esc(opt.subtitle || 'Subtitle')}$2`)
      .replace(/Draft 1\.0 — DD Month YYYY/, `Draft 1.0 — ${date}`);
    body += '\n';
  } else {
    body = `<h1 id="${slug(opt.title)}">${esc(opt.title)}</h1>\n<p class="small">${opt.subtitle ? `${esc(opt.subtitle)} · ` : ''}${date}</p>\n`;
  }
  const html = `${headPart}\n\n${body}\n</body>\n</html>\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html, { flag: 'wx' });
  console.log(`Created ${file}${opt.cover ? ' with a cover page, "About this document" and a contents list (fill in their placeholders)' : ''}.`);
  console.log('Write the sections next: <h2 id="…"> for each, following SKILL.md. doc-skeleton.html shows every component.');
}

// ---------------------------------------------------------------- the rest

try {
  if (cmd === 'new') {
    newDoc();
    const res = await ask({ cmd: 'open', doc: file }).catch((e) => ({ ok: false, error: e.message }));
    console.log(res.ok ? (res.message || 'DOCD is showing it.') : `DOCD didn't open it: ${res.error.replace(/\.$/, '')}. Run: node docd-app.mjs open ${JSON.stringify(file)}`);
    process.exit(0);
  }

  const req = { cmd, doc: file };
  if (cmd === 'shot') {
    let screens = 'all';
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--size') {
        const m = /^(\d+)x(\d+)$/.exec(rest[++i] || '');
        if (!m) usage();
        req.width = +m[1]; req.height = +m[2];
      } else if (a === '--out') {
        if (!rest[i + 1]) usage();
        req.out = path.resolve(rest[++i]);
      } else screens = a;
    }
    if (screens !== 'all') {
      const list = [];
      for (const part of screens.split(',')) {
        const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
        if (!m) usage();
        const a = +m[1], b = m[2] ? +m[2] : a;
        for (let n = Math.min(a, b); n <= Math.max(a, b); n++) list.push(n);
      }
      req.screens = [...new Set(list)];
    }
  } else if (cmd === 'pdf') {
    if (rest.length > 1) usage();
    if (rest[0]) req.out = path.resolve(rest[0]);
  } else if (rest.length) usage();

  const res = await ask(req);
  if (res.error) fail(res.error);
  if (cmd === 'open') console.log(res.message || 'DOCD is showing it.');
  else if (cmd === 'pdf') console.log(`${res.file} (${res.pages} page${res.pages === 1 ? '' : 's'})`);
  else {
    for (const f of res.files) console.log(f);
    if (res.total > res.files.length) console.log(`(${res.total} screens in all)`);
  }
} catch (e) {
  fail(e.message, e.code || 1);
}
