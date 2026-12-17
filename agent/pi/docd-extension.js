// DOCD's extension for the bundled pi agent: the pi side of the Claude Code hooks in
// lib/agent.js, plus DOCD's own look. The app passes these in the environment:
//
// - DOCD_STATE_FILE: the current-section note, rewritten by the app. Its text is added to
//   every prompt as a hidden message (Claude: the UserPromptSubmit hook).
//   DOCD_STATE_FILE.json has the same as data; the footer shows the section on screen from it.
// - DOCD_CHANGES_FILE: notes about changes the user made to the document in the app (moved a
//   section, added an image). Each note is sent once: steered into a running turn, or held
//   for the next prompt when idle (Claude: the UserPromptSubmit hook, next prompt only).
// - DOCD_EVENTS_FILE: after each write or edit, the file's absolute path is appended as
//   `"file_path": "…"`, so the app opens a document the agent creates (Claude: PostToolUse).
//   The prompt history's JSON lines go there too: {"type":"prompt","text"} when a run
//   starts, {"type":"steer","text"} for messages sent while it runs, {"type":"end"} when it
//   ends (Claude: UserPromptSubmit and Stop hooks; Claude has no steering). After each bash
//   command, {"type":"tool"}: the run may have written files (Claude: PostToolUse on Bash).
// - DOCD_SOCKET and DOCD_SESSION: before a run settles, the extension asks the app
//   ({"cmd":"end-check"}) whether a run that wrote files left no document on screen; if so, the
//   app's reminder goes to the model once and the run continues (Claude: the Stop hook).
//
// The startup header is DOCD's (pi's logo, a documents prompt); pi's list of loaded skills and
// extensions is off via quietStartup in DOCD's pi settings (lib/agent.js).

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Text, backgroundAnsi, foregroundAnsi, rgbColor, isAppleTerminalSession } from '@earendil-works/pi-tui';

// pi's logo (see pi's components/pi-logo.js): 4 cells by 2 lines of half blocks.
function logoLines(mode) {
  const fg = (c) => foregroundAnsi(c, mode);
  const coral = rgbColor(228, 138, 122), blue = rgbColor(79, 142, 179), yellow = rgbColor(234, 182, 93);
  const reset = '\x1b[0m';
  return [
    `${fg(coral)}${backgroundAnsi(blue, mode)}▀${reset}${fg(coral)}▀█${reset} `,
    `${fg(blue)}█▀${reset} ${fg(yellow)}█${reset}`,
  ];
}

function header(theme) {
  const mode = theme.getColorMode?.() ?? 'truecolor';
  const ask = theme.bold ? theme.bold(theme.fg('accent', 'So, what should this document say?')) : theme.fg('accent', 'So, what should this document say?');
  const tip = theme.fg('dim', 'Ask for a new document, or for a change to the section on screen.');
  const keys = theme.fg('dim', 'Enter sends · Esc interrupts · / commands · Ctrl+D exits');
  if (isAppleTerminalSession()) return `${ask}\n${tip}\n${keys}`;
  const [top, bottom] = logoLines(mode);
  return `${top} ${ask}\n${bottom} ${tip}\n${keys}`;
}

// The footer line: what DOCD is showing, so the user sees what "this section" means.
function sectionStatus(file) {
  let s;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
  if (!s.doc) return 'DOCD · no document open: ask for a new one';
  if (!s.heading) return `DOCD · ${s.doc} · top`;
  return `DOCD · ${s.doc} · § ${s.heading.length > 60 ? `${s.heading.slice(0, 59)}…` : s.heading}`;
}

// One request to the app's socket (lib/app-socket.js); null on any failure or after 3 s.
function askApp(req) {
  const sock = process.env.DOCD_SOCKET;
  if (!sock) return Promise.resolve(null);
  return new Promise((resolve) => {
    let buf = '';
    const conn = net.createConnection(sock);
    const done = (v) => { clearTimeout(timer); conn.destroy(); resolve(v); };
    const timer = setTimeout(() => done(null), 3000);
    conn.setEncoding('utf8');
    conn.on('connect', () => conn.write(`${JSON.stringify({ ...req, session: process.env.DOCD_SESSION || null })}\n`));
    conn.on('data', (d) => { buf += d; });
    conn.on('error', () => done(null));
    conn.on('end', () => { try { done(JSON.parse(buf)); } catch { done(null); } });
  });
}

export default function docd(pi) {
  // pi runs on DOCD's own Electron binary in Node mode. Don't hand that mode down to the
  // commands it runs (it would turn any Electron app they start into plain Node).
  delete process.env.ELECTRON_RUN_AS_NODE;

  const stateFile = process.env.DOCD_STATE_FILE;
  const eventsFile = process.env.DOCD_EVENTS_FILE;

  const changesFile = process.env.DOCD_CHANGES_FILE;

  // Take pending change notes (moved aside first, so a note written meanwhile isn't lost).
  const takeChanges = () => {
    if (!changesFile) return '';
    const taking = `${changesFile}.taking`;
    try {
      if (!fs.statSync(changesFile).size) return '';
      fs.renameSync(changesFile, taking);
      const text = fs.readFileSync(taking, 'utf8').trim();
      fs.rmSync(taking, { force: true });
      return text;
    } catch { return ''; }
  };
  const sendChanges = (ctx) => {
    const text = takeChanges();
    if (!text) return;
    pi.sendMessage({ customType: 'docd-user-edit', content: text, display: false },
      { deliverAs: ctx.isIdle() ? 'nextTurn' : 'steer' });
  };

  let watcher = null;
  pi.on('session_start', (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setHeader((_tui, theme) => new Text(header(theme), 1, 0));
    if (!stateFile) return;
    const json = `${stateFile}.json`;
    const update = () => { if (ctx.hasUI) ctx.ui.setStatus('docd', sectionStatus(json)); };
    update();
    // The app rewrites the state file whenever the section or document changes, and appends to
    // the changes file when the user edits the document.
    try {
      watcher?.close();
      watcher = fs.watch(path.dirname(json), (_e, name) => {
        if (!name || name === path.basename(json)) update();
        if (changesFile && (!name || name === path.basename(changesFile))) sendChanges(ctx);
      });
    } catch {}
  });
  pi.on('session_shutdown', () => { watcher?.close(); watcher = null; });

  const logEvent = (ev) => { if (eventsFile) try { fs.appendFileSync(eventsFile, `${JSON.stringify(ev)}\n`); } catch {} };
  let running = false;

  pi.on('before_agent_start', (event) => {
    if (event.messageType === 'user') { running = true; logEvent({ type: 'prompt', text: event.prompt }); }
    if (!stateFile || event.messageType !== 'user') return;
    let text = '';
    try { text = fs.readFileSync(stateFile, 'utf8').trim(); } catch {}
    // Any change notes the watcher hasn't sent yet go with this prompt.
    text = [text, takeChanges()].filter(Boolean).join('\n');
    if (!text) return;
    return { message: { customType: 'docd', content: text, display: false } };
  });

  // Messages typed while a reply runs join that run (steered in, or queued as a follow-up).
  pi.on('input', (event) => {
    if (running && event.streamingBehavior && typeof event.text === 'string') logEvent({ type: 'steer', text: event.text });
  });
  // A run that wrote files and left no document on screen: the app may ask the model, once, to
  // show the document it made (main.js, endCheck). The run goes on, so its end isn't logged yet.
  pi.on('agent_before_settle', async (event) => {
    if (!running || event.outcome !== 'completed') return;
    const res = await askApp({ cmd: 'end-check' });
    if (!res?.remind) return;
    return { entries: [...(event.entries || []), { type: 'custom_message', customType: 'docd', content: res.remind, display: false }], continue: true };
  });

  // Settled: after any automatic retry and queued follow-ups (agent_end can come earlier).
  pi.on('agent_settled', (event) => {
    if (!running) return;
    running = false;
    logEvent({ type: 'end', outcome: event.aborted ? 'aborted' : '' });
  });

  pi.on('tool_result', (event, ctx) => {
    if (eventsFile && event.toolName === 'bash') logEvent({ type: 'tool' });
    if (!eventsFile || event.isError || (event.toolName !== 'write' && event.toolName !== 'edit')) return;
    let p = event.input?.path;
    if (typeof p !== 'string' || !p) return;
    if (p.startsWith('@')) p = p.slice(1);
    if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
    const file = path.resolve(ctx.cwd || process.cwd(), p);
    try { fs.appendFileSync(eventsFile, `"file_path": ${JSON.stringify(file)}\n`); } catch {}
  });
}
