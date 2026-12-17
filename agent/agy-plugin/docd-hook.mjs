// DOCD's hooks for the Antigravity CLI (agy): the agy side of the Claude Code hooks in
// lib/agent.js and of agent/pi/docd-extension.js. agy runs it from the installed plugin
// folder (hooks.json: `node ./docd-hook.mjs <Event>`), with the hook's JSON on stdin; it
// prints the hook's JSON answer. It runs only when DOCD started agy (DOCD_NODE is set), and
// takes everything per session from the environment:
//
// - DOCD_SYSTEM_FILE: DOCD's system prompt, injected as a system message at SessionStart.
// - DOCD_STATE_FILE: the current-section note, rewritten by the app. Injected as a
//   system message before the first model call of each prompt (PreInvocation with
//   invocationNum 0), when the prompt also goes to the events file for the prompt history.
// - DOCD_CHANGES_FILE: notes about the user's edits in the app (moved, deleted sections…).
//   Taken before any model call, so they also reach a running prompt between steps.
// - DOCD_EVENTS_FILE: `"file_path": "…"` after write_file/edit_file, {"type":"tool"} after
//   run_command, {"type":"prompt"} and {"type":"end"} for the prompt history.
// - DOCD_SOCKET, DOCD_SESSION: at Stop, the app's end-check ({"cmd":"end-check"}) may keep
//   the run going once ({"decision":"continue"}); then the end isn't logged yet.
//
// agy fires no Stop on an interrupt (Esc); the app closes an open run at the next prompt.
// Never fails a hook: any error prints {}.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const event = process.argv[2];
const env = process.env;

const readText = (f) => { try { return f ? fs.readFileSync(f, 'utf8').trim() : ''; } catch { return ''; } };
const logEvent = (line) => { if (env.DOCD_EVENTS_FILE) try { fs.appendFileSync(env.DOCD_EVENTS_FILE, `${line}\n`); } catch {} };
// No metadata: agy's documented {source:…} metadata makes its hook handler panic (1.5.23).
const system = (text) => ({ systemMessage: { systemMessage: text } });

// Pending change notes, moved aside first so a note written meanwhile isn't lost.
function takeChanges() {
  const f = env.DOCD_CHANGES_FILE;
  if (!f) return '';
  const taking = `${f}.taking`;
  try {
    if (!fs.statSync(f).size) return '';
    fs.renameSync(f, taking);
    const text = fs.readFileSync(taking, 'utf8').trim();
    fs.rmSync(taking, { force: true });
    return text;
  } catch { return ''; }
}

// One request to the app's socket (lib/app-socket.js); null on any failure or after 3 s.
function askApp(req) {
  if (!env.DOCD_SOCKET) return Promise.resolve(null);
  return new Promise((resolve) => {
    let buf = '';
    const conn = net.createConnection(env.DOCD_SOCKET);
    const done = (v) => { clearTimeout(timer); conn.destroy(); resolve(v); };
    const timer = setTimeout(() => done(null), 3000);
    conn.setEncoding('utf8');
    conn.on('connect', () => conn.write(`${JSON.stringify({ ...req, session: env.DOCD_SESSION || null })}\n`));
    conn.on('data', (d) => { buf += d; });
    conn.on('error', () => done(null));
    conn.on('end', () => { try { done(JSON.parse(buf)); } catch { done(null); } });
  });
}

async function answer(h) {
  if (event === 'SessionStart') {
    const text = readText(env.DOCD_SYSTEM_FILE);
    return text ? { injectSteps: [system(text)] } : {};
  }
  if (event === 'PreInvocation') {
    const parts = [];
    if (h.invocationNum === 0) {
      // A new prompt (agy counts model calls per prompt). Its text, before anything injected.
      if (typeof h.lastUserInput === 'string') logEvent(JSON.stringify({ type: 'prompt', text: h.lastUserInput }));
      parts.push(readText(env.DOCD_STATE_FILE));
    }
    parts.push(takeChanges());
    const text = parts.filter(Boolean).join('\n');
    return text ? { injectSteps: [system(text)] } : {};
  }
  if (event === 'PostToolUse') {
    const call = h.toolCall || {};
    if (call.name === 'run_command') logEvent('{"type":"tool"}');
    else if ((call.name === 'write_file' || call.name === 'edit_file') && !h.error) {
      const p = call.args?.Path;
      if (typeof p === 'string' && p) logEvent(`"file_path": ${JSON.stringify(path.resolve(h.cwd || process.cwd(), p))}`);
    }
    return {};
  }
  if (event === 'Stop') {
    // A run that wrote files and left no document on screen: the app reminds the model, once.
    const res = await askApp({ cmd: 'end-check' });
    if (res?.ok && res.remind) return { decision: 'continue', reason: res.remind };
    logEvent(JSON.stringify({ type: 'end', outcome: h.error ? 'error' : '' }));
    return {};
  }
  return {};
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', async () => {
  let out = {};
  try { out = await answer(JSON.parse(input || '{}')); } catch {}
  process.stdout.write(`${JSON.stringify(out)}\n`);
});
