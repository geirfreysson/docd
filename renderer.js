// App chrome: toolbar, sidebar (outline, prompts), agent terminal. Real work happens in main via window.viewer.
const $ = (id) => document.getElementById(id);
const v = window.viewer;
const body = document.body;

const store = {
  get(k, d) { try { const x = localStorage.getItem(k); return x == null ? d : JSON.parse(x); } catch { return d; } },
  set(k, x) { try { localStorage.setItem(k, JSON.stringify(x)); } catch {} },
};

let cur = { file: null, docd: false, index: -1, heading: null, headings: 0, zoom: 1 };

// ---------------------------------------------------------------- stage → main

// The document is a native view laid over #stage; tell main where #stage is.
const stage = $('stage');
function reportStage() {
  const r = stage.getBoundingClientRect();
  v.stageRect({ x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(reportStage).observe(stage);
window.addEventListener('resize', reportStage);

// ---------------------------------------------------------------- toolbar

$('open').addEventListener('click', () => v.open());
$('splashOpen').addEventListener('click', () => v.open());
$('splashNew').addEventListener('click', () => toggleAgent(true));
$('prev').addEventListener('click', () => v.nav('prev'));
$('next').addEventListener('click', () => v.nav('next'));
$('pdf').addEventListener('click', () => v.exportPdf());
$('pdfMenu').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  v.exportMenu(r.left, r.bottom + 4);
});
$('drawerBtn').addEventListener('click', () => setDrawer(!body.classList.contains('drawer-open')));
$('agentBtn').addEventListener('click', () => toggleAgent());

// ---------------------------------------------------------------- new version

// Main sends { version, current } when a newer release is out, null to hide the banner.
// Showing or hiding it resizes #stage, and the ResizeObserver moves the document view.
v.onUpdate((u) => {
  const bar = $('update');
  if (!u) { bar.hidden = true; bar.classList.remove('in'); return; }
  const fresh = bar.hidden || bar.dataset.version !== u.version;
  $('updateTitle').textContent = `DOCD ${u.version} is available`;
  $('updateHave').textContent = `You have ${u.current}.`;
  bar.dataset.version = u.version;
  bar.hidden = false;
  if (fresh) { bar.classList.remove('in'); void bar.offsetWidth; bar.classList.add('in'); }
});
for (const [id, action] of [['updateDownload', 'download'], ['updateNotes', 'notes'], ['updateLater', 'later'], ['updateSkip', 'skip']]) {
  $(id).addEventListener('click', () => v.updateAction(action));
}

v.onToggle((what) => {
  if (what === 'drawer') setDrawer(!body.classList.contains('drawer-open'));
  else if (what === 'prompts') { setTab('prompts'); setDrawer(true); }
  else if (what === 'outline') { setTab('outline'); setDrawer(true); }
  else if (what === 'agent-open') toggleAgent(true);   // open (or just focus) the agent
  else toggleAgent();
});

// ---------------------------------------------------------------- state

v.onState((s) => {
  const fileChanged = s.path !== cur.path;
  cur = s;
  const has = !!s.file;
  body.classList.toggle('has-doc', has);
  $('file').textContent = s.file || '';
  $('file').title = s.path || '';
  for (const id of ['prev', 'next', 'pdf', 'pdfMenu']) $(id).disabled = !has;
  const sec = $('section');
  if (has) {
    const h = s.heading;
    sec.innerHTML = h ? `<strong>${escapeHtml(h.text)}</strong>` : (s.headings ? 'Top' : '');
    sec.title = h ? `${h.text} (heading ${h.n} of ${s.headings})` : '';
  } else { sec.textContent = ''; sec.title = ''; }
  $('zoom').textContent = has && s.zoom !== 1 ? `${Math.round(s.zoom * 100)}%` : '';
  if (fileChanged) { outline = []; renderOutline(); }
  markActive();
  updateTermTitle();
});

// The agent is running a prompt; with no document open, building.js animates the stage.
v.onAgentBusy((on) => body.classList.toggle('agent-busy', !!on));

// ---------------------------------------------------------------- sidebar

function setDrawer(open) {
  body.classList.toggle('drawer-open', open);
  $('drawerBtn').classList.toggle('on', open);
  store.set('drawer', open);
  v.drawer(open);
  if (open) requestAnimationFrame(() => markActive(true));
}

function setTab(tab) {
  const p = tab === 'prompts';
  body.classList.toggle('drawer-prompts', p);
  $('prompts').hidden = !p;
  $('tabOutline').classList.toggle('on', !p);
  $('tabPrompts').classList.toggle('on', p);
  $('tabOutline').setAttribute('aria-selected', String(!p));
  $('tabPrompts').setAttribute('aria-selected', String(p));
  store.set('drawerTab', tab);
  if (p) requestAnimationFrame(scrollPromptsToCurrent);
  else requestAnimationFrame(() => markActive(true));
}
$('tabOutline').addEventListener('click', () => setTab('outline'));
$('tabPrompts').addEventListener('click', () => setTab('prompts'));

// ---------------------------------------------------------------- outline

// Main forwards the outline doc-preload.js builds from the live page: headings (h1–h3, with
// n, their 1-based number) and the tables, diagrams, charts and images under them.
let outline = [];
const KINDS = [['table', 'Tables'], ['diagram', 'Diagrams'], ['chart', 'Charts'], ['image', 'Images']];
const filters = { table: true, diagram: true, chart: true, image: true, ...store.get('outlineFilters', {}) };
const ICONS = {
  table: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2"/><path d="M1.5 5.5h11M1.5 8.5h11M5.5 5.5v6"/></svg>',
  diagram: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="1" y="1.5" width="5" height="4" rx=".8"/><rect x="8" y="8.5" width="5" height="4" rx=".8"/><path d="M3.5 5.5v4.5H8M6 3.5h4.5V8.5"/></svg>',
  chart: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M1.5 12.5h11"/><path d="M3.5 12V8M6.5 12V4.5M9.5 12V6.5M12 12V2.5" stroke-width="1.9"/></svg>',
  image: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2"/><circle cx="5" cy="5.6" r="1.1"/><path d="M1.8 10.5l3.4-3 2.4 2 1.8-1.4 2.8 2.4"/></svg>',
};

function renderFilters() {
  const box = $('filters');
  box.textContent = '';
  for (const [kind, label] of KINDS) {
    const count = outline.filter((x) => x.kind === kind).length;
    const b = document.createElement('button');
    b.className = `chip${filters[kind] ? ' on' : ''}`;
    b.dataset.kind = kind;
    b.title = `${filters[kind] ? 'Hide' : 'Show'} ${label.toLowerCase()} in the outline`;
    b.setAttribute('aria-pressed', String(!!filters[kind]));
    b.innerHTML = `${ICONS[kind]}<span>${label}${count ? ` ${count}` : ''}</span>`;
    box.append(b);
  }
}
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  filters[b.dataset.kind] = !filters[b.dataset.kind];
  store.set('outlineFilters', filters);
  renderOutline();
});

function renderOutline() {
  const list = $('outline');
  list.textContent = '';
  const heads = outline.filter((x) => x.kind === 'heading');
  $('outlineCount').textContent = heads.length || '';
  renderFilters();
  $('outlineFoot').hidden = !(cur.file && cur.docd && heads.length > 1);
  if (!cur.file) return;
  if (!outline.length) {
    list.innerHTML = '<div class="drawer-empty">No headings yet. The outline lists the document\'s headings (h1–h3), and the tables, diagrams, charts and images under them.</div>';
    return;
  }
  const top = Math.min(...heads.map((h) => h.level), 3);
  let depth = top - 1;
  outline.forEach((it, i) => {
    const heading = it.kind === 'heading';
    if (heading) depth = it.level; else if (!filters[it.kind]) return;
    const el = document.createElement('div');
    el.className = `oitem ${heading ? `h${it.level}` : 'obj'}`;
    el.dataset.i = i;
    el.tabIndex = -1;
    el.setAttribute('role', 'treeitem');
    el.style.setProperty('--indent', heading ? it.level - top : Math.max(0, depth - top + 1));
    el.title = heading ? it.text : `${it.kind[0].toUpperCase()}${it.kind.slice(1)}: ${it.text}`;
    if (heading && cur.docd) el.draggable = true;
    const ico = heading ? '' : `<span class="ico" aria-hidden="true">${ICONS[it.kind] || ''}</span>`;
    el.innerHTML = `${ico}<span class="otext"></span>`;
    el.querySelector('.otext').textContent = it.text;
    list.append(el);
  });
  markActive(false);
}

v.onOutline(({ items } = {}) => {
  outline = Array.isArray(items) ? items : [];
  renderOutline();
});

// The item the reader is at, or the nearest one shown before it.
function markActive(scroll = true) {
  const list = $('outline');
  list.querySelectorAll('.oitem.active').forEach((t) => t.classList.remove('active'));
  let el = null;
  for (let i = cur.index; i >= 0 && !el; i--) el = list.querySelector(`.oitem[data-i="${i}"]`);
  if (!el) return;
  el.classList.add('active');
  if (scroll && body.classList.contains('drawer-open') && !body.classList.contains('drawer-prompts')) el.scrollIntoView({ block: 'nearest' });
}

const itemOf = (el) => outline[Number(el?.dataset.i)];
// The heading a section that holds outline item i ends before: the next heading's n, or null.
function nextHeadingAfter(i) {
  for (let k = i + 1; k < outline.length; k++) if (outline[k].kind === 'heading') return outline[k].n;
  return null;
}

$('outline').addEventListener('click', (e) => {
  const t = e.target.closest('.oitem');
  if (!t) return;
  t.focus({ preventScroll: true });
  v.nav(Number(t.dataset.i));
});

// Keys in the outline: ↑ ↓ move, Return goes there, ⌫ deletes a heading's section (⌘Z undoes).
$('outline').addEventListener('keydown', (e) => {
  const t = e.target.closest?.('.oitem');
  if (!t || e.metaKey || e.ctrlKey || e.altKey) return;
  const items = [...$('outline').querySelectorAll('.oitem')];
  const k = items.indexOf(t);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = items[Math.max(0, Math.min(items.length - 1, k + (e.key === 'ArrowDown' ? 1 : -1)))];
    n?.focus();
    if (n) v.nav(Number(n.dataset.i));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    v.nav(Number(t.dataset.i));
  } else if ((e.key === 'Backspace' || e.key === 'Delete') && cur.docd) {
    const it = itemOf(t);
    if (it?.kind !== 'heading') return;
    e.preventDefault();
    v.deleteSection(it.n, it.text);
  }
});

// Reorder by dragging a heading: its whole section moves. Heading drags carry their own type,
// so the file-drop handlers below ignore them (they only act on 'Files').
const SECTION_TYPE = 'application/x-docd-section';
let moving = null;   // { i, n, level, text, from, to }: outline index; heading-list range of its section
let insertAt = null; // { target, where }

const headingEls = () => [...$('outline').querySelectorAll('.oitem:not(.obj)')];
function clearInsert() {
  $('outline').querySelectorAll('.insert-before, .insert-after').forEach((t) => t.classList.remove('insert-before', 'insert-after'));
}
// Which gap between headings the pointer is nearest.
function gapAt(e, els) {
  for (let g = 0; g < els.length; g++) {
    const r = els[g].getBoundingClientRect();
    if (e.clientY < r.top + r.height / 2) return g;
  }
  return els.length;
}
function showInsert(e) {
  clearInsert();
  insertAt = null;
  const els = headingEls();
  const g = gapAt(e, els);
  // No line inside the section being moved, or right next to it (dropping there changes nothing).
  if (g >= moving.from && g <= moving.to) return;
  if (g < els.length) {
    els[g].classList.add('insert-before');
    insertAt = { target: itemOf(els[g]).n, where: 'before' };
  } else {
    // After the last section at the dragged heading's level (or a higher one).
    const last = [...els].reverse().find((el) => itemOf(el).level <= moving.level) || els.at(-1);
    els.at(-1).classList.add('insert-after');
    insertAt = { target: itemOf(last).n, where: 'after' };
  }
}

$('outline').addEventListener('dragstart', (e) => {
  const t = e.target.closest?.('.oitem');
  const it = itemOf(t);
  if (!it || it.kind !== 'heading' || !cur.docd) { e.preventDefault(); return; }
  const heads = outline.filter((x) => x.kind === 'heading');
  const from = heads.findIndex((h) => h.n === it.n);
  let to = from + 1;
  while (to < heads.length && heads[to].level > it.level) to++;
  moving = { n: it.n, level: it.level, text: it.text, from, to };
  e.dataTransfer.setData(SECTION_TYPE, String(it.n));
  e.dataTransfer.effectAllowed = 'move';
  t.classList.add('moving');
});
$('outline').addEventListener('dragover', (e) => {
  if (!moving || ![...e.dataTransfer.types].includes(SECTION_TYPE)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  showInsert(e);
});
$('outline').addEventListener('drop', (e) => {
  if (!moving || ![...e.dataTransfer.types].includes(SECTION_TYPE)) return;
  e.preventDefault();
  if (insertAt) v.moveSection(moving.n, insertAt.target, insertAt.where, moving.text);
});
$('outline').addEventListener('dragend', () => {
  $('outline').querySelector('.oitem.moving')?.classList.remove('moving');
  clearInsert();
  moving = insertAt = null;
});
$('outline').addEventListener('dragleave', (e) => { if (!$('outline').contains(e.relatedTarget)) clearInsert(); });

// ---------------------------------------------------------------- prompt history (sidebar tab)

// Main sends the document's prompt rows (lib/history.js) whenever it loads or changes.
let prompts = { doc: false, docd: false, saving: false, start: null, rows: [] };
const openPrompts = new Set();   // ids whose full text is shown

function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

function promptRow(r) {
  const el = document.createElement('div');
  el.className = `prompt${r.kind === 'revert' ? ' reverted' : ''}${r.kind === 'start' ? ' start' : ''}${r.current ? ' current' : ''}${r.live ? '' : ' dim'}${openPrompts.has(r.id) ? ' open' : ''}`;
  el.dataset.id = r.id;
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = r.n ?? (r.kind === 'revert' ? '↺' : '');
  const text = document.createElement('div');
  text.className = 'ptext';
  text.textContent = r.text;
  text.title = r.kind === 'prompt' ? 'Click to show it all' : '';
  const meta = document.createElement('div');
  meta.className = 'pmeta';
  meta.textContent = [r.at && when(r.at), r.outcome && 'stopped early', r.kind === 'prompt' && !r.live && 'reverted'].filter(Boolean).join(' · ');
  el.append(num, text);
  if (r.canRevert && !r.current) {
    const b = document.createElement('button');
    b.className = 'revert';
    b.textContent = '↺';
    b.title = r.kind === 'start' ? 'Revert the document to before the first prompt' : `Revert the document to how it was after prompt ${r.n}`;
    b.setAttribute('aria-label', b.title);
    el.append(b);
  }
  el.append(meta);
  return el;
}

function renderPrompts() {
  const list = $('prompts');
  list.textContent = '';
  const count = prompts.rows.filter((r) => r.kind === 'prompt').length;
  $('promptCount').textContent = count || '';
  const note = (text) => { const n = document.createElement('div'); n.className = 'prompts-note'; n.textContent = text; list.append(n); };
  if (!cur.file) return;
  if (!prompts.docd) return note('This file isn\'t a DOCD document, so it has no prompt history.');
  if (!prompts.saving) note('Prompts aren\'t being saved. Turn on View › Save Prompts in Documents to keep each prompt that changes this document, with a way back to it. The prompts are stored in the file, so anyone you send it to can read them.');
  if (prompts.start) list.append(promptRow(prompts.start));
  for (const r of prompts.rows) list.append(promptRow(r));
  if (!count && prompts.saving) note('No prompts yet. When the agent finishes a change to this document, your prompt appears here.');
}

function scrollPromptsToCurrent() {
  const list = $('prompts');
  const el = list.querySelector('.prompt.current') || list.lastElementChild;
  el?.scrollIntoView({ block: 'nearest' });
}

v.onPrompts((p) => {
  const was = prompts.rows.length;
  prompts = { ...prompts, ...p, rows: p.rows || [] };
  renderPrompts();
  if (prompts.rows.length !== was && !$('prompts').hidden) scrollPromptsToCurrent();
});

$('prompts').addEventListener('click', (e) => {
  const row = e.target.closest('.prompt');
  if (!row) return;
  if (e.target.closest('.revert')) return v.revertPrompt(row.dataset.id);
  if (!e.target.closest('.ptext') || window.getSelection()?.toString()) return;
  row.classList.toggle('open');
  if (row.classList.contains('open')) openPrompts.add(row.dataset.id); else openPrompts.delete(row.dataset.id);
});

// ---------------------------------------------------------------- terminal

let term = null, fit = null, live = false, started = false;
// Keys typed while an agent session is starting are kept and sent once it is live.
let starting = false, earlyInput = '';

// Terminal colours for the app's appearance (View › Appearance). Background matches --term-bg.
const TERM_THEMES = {
  dark: {
    background: '#131416', foreground: '#e6e7ea', cursor: '#14a19e', cursorAccent: '#131416',
    selectionBackground: 'rgba(20,161,158,.35)',
    black: '#1d1f22', red: '#ff6b6b', green: '#3fb950', yellow: '#e3b341', blue: '#58a6ff', magenta: '#d2a8ff', cyan: '#39c5cf', white: '#c9d1d9',
    brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364', brightYellow: '#f2cc60', brightBlue: '#79c0ff', brightMagenta: '#e2c5ff', brightCyan: '#56d4dd', brightWhite: '#f0f6fc',
  },
  light: {
    background: '#fbfbfc', foreground: '#1f2328', cursor: '#0e8c89', cursorAccent: '#fbfbfc',
    selectionBackground: 'rgba(20,161,158,.25)',
    black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f',
  },
};
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const termTheme = () => TERM_THEMES[darkQuery.matches ? 'dark' : 'light'];
// pi asks for light/dark change reports (mode 2031) and re-reads the terminal's colours when
// one comes; xterm.js doesn't send them itself, so watch for the mode and send the report.
let schemeReports = false;
darkQuery.addEventListener('change', () => {
  if (!term) return;
  term.options.theme = termTheme();
  if (live && schemeReports) v.ptyInput(darkQuery.matches ? '\x1b[?997;1n' : '\x1b[?997;2n');
});

function ensureTerm() {
  if (term) return;
  term = new Terminal({
    fontFamily: '"SF Mono", Menlo, Monaco, monospace',
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    macOptionIsMeta: true,
    scrollback: 10000,
    allowProposedApi: false,
    theme: termTheme(),
  });
  fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open($('xterm'));
  // xterm.js sends a bare \r for Shift+Enter and speaks neither the Kitty keyboard protocol
  // nor modifyOtherKeys, so pi can't tell it from Enter. Send a sequence each agent reads as
  // "insert newline": CSI-u Shift+Enter for pi, ESC CR (Option+Enter) for Claude Code.
  term.attachCustomKeyEventHandler((e) => {
    if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return true;
    if (e.type === 'keydown' && live) v.ptyInput(agentName === 'Pi' ? '\x1b[13;2u' : '\x1b\r');
    return false;
  });
  term.onData((d) => {
    if (live) v.ptyInput(d);
    else if (starting) earlyInput += d;
  });
  term.onResize(({ cols, rows }) => v.ptyResize(cols, rows));
  new ResizeObserver(() => { if (body.classList.contains('term-open')) safeFit(); }).observe($('xterm'));
}

function safeFit() { try { fit.fit(); } catch {} }
const size = () => ({ cols: term.cols, rows: term.rows });

function toggleAgent(force) {
  const open = force ?? !body.classList.contains('term-open');
  body.classList.toggle('term-open', open);
  $('agentBtn').classList.toggle('on', open);
  requestAnimationFrame(() => {
    reportStage();
    if (!open) { v.focusDoc(); return; }
    ensureTerm();
    safeFit();
    if (!started) { started = true; starting = true; earlyInput = ''; v.agentStart(size()); }
    // The document is a separate view that usually holds keyboard focus; take it back so you can
    // type to the agent straight after ⌘J.
    v.focusUi();
    term.focus();
  });
}

v.onPtyStart((e) => {
  starting = false;
  live = true; agentName = e?.agent || 'Agent'; updateTermTitle();
  // Keys typed while the agent was starting (straight after ⌘J) go to it now.
  if (earlyInput) { v.ptyInput(earlyInput); earlyInput = ''; }
});
v.onPtyData((d) => {
  const i = Math.max(d.lastIndexOf('\x1b[?2031h'), d.lastIndexOf('\x1b[?2031l'));
  if (i >= 0) schemeReports = d[i + 7] === 'h';
  term?.write(d);
});
v.onPtyExit((e) => {
  live = false; schemeReports = false;
  starting = false; earlyInput = '';
  if (!e?.notFound) term?.write(`\r\n\x1b[2m[session ended${e?.exitCode ? `, exit code ${e.exitCode}` : ''}; press Restart for a new one]\x1b[0m\r\n`);
  updateTermTitle();
});

$('hide').addEventListener('click', () => toggleAgent(false));
$('stop').addEventListener('click', () => v.agentStop());
$('restart').addEventListener('click', () => {
  ensureTerm();
  term.reset();
  started = true;
  starting = true; earlyInput = '';
  v.agentRestart(size());
  term.focus();
});

let agentName = 'Agent';
function updateTermTitle() {
  $('dot').classList.toggle('live', live);
  $('stop').disabled = !live;
  const doing = cur.file ? `editing ${escapeHtml(cur.file)}` : 'ask for a new document';
  const h = cur.heading?.text;
  const pill = cur.file && cur.docd ? `<span class="section-pill">§ ${escapeHtml(h ? (h.length > 48 ? `${h.slice(0, 47)}…` : h) : 'top')}</span>` : '';
  $('termTitle').innerHTML = live
    ? `<strong>${escapeHtml(agentName)}</strong> · ${doing}${pill}`
    : !$('login').hidden ? 'Agent · sign in to start' : `Agent · ${started ? 'stopped' : 'not started'}`;
  $('termTitle').title = live ? 'Requests that don\'t name a section apply to the section on screen.' : '';
}
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- model sign-in (pi)

// Shown in the agent pane (the document view covers the stage, never this pane) when pi has
// no model to use, or from View › Agent. Main runs the sign-in; this only asks and shows.
const login = { providers: {}, starting: false, url: null, provider: null };
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const loginBox = () => $('loginBox');

function setLoginOpen(open) {
  $('login').hidden = !open;
  if (open) {
    starting = false; earlyInput = ''; // the sign-in panel takes the keys now
    v.focusUi();
    body.classList.add('term-open');
    $('agentBtn').classList.add('on');
    requestAnimationFrame(reportStage);
  }
  updateTermTitle();
}

function loginChoices() {
  const p = login.providers;
  const choice = (title, sub, signedIn, onClick, primary) => {
    const b = el('button', { className: `login-choice${primary ? ' primary' : ''}`, type: 'button' },
      el('strong', { textContent: title }),
      el('span', { textContent: sub }),
      signedIn ? el('span', { className: 'ok', textContent: '✓ Signed in' }) : null);
    b.addEventListener('click', onClick);
    return b;
  };
  const box = loginBox();
  box.replaceChildren(
    el('h2', { textContent: 'Choose the AI model for Pi' }),
    el('p', { className: 'hint', textContent: 'Pi is the agent that writes and edits your documents. Sign in once; it remembers.' }),
    el('div', { className: 'login-choices' },
      choice('Sign in with ChatGPT', 'ChatGPT Plus or Pro', p['openai-codex'], () => beginOAuth('openai-codex', 'ChatGPT'), true),
      choice('Sign in with Claude', 'Claude Pro or Max', p.anthropic, () => beginOAuth('anthropic', 'Claude')),
      choice('Use an Anthropic API key', 'Pay as you go, from the Anthropic console', false, loginKeyForm)),
    loginFooter(),
  );
  box.querySelector('button')?.focus();
}

function loginFooter() {
  const row = el('div', { className: 'login-row end' });
  if (login.starting) {
    const claude = el('button', { type: 'button', textContent: 'Use Claude Code instead', title: 'Run your installed Claude Code as the agent' });
    claude.addEventListener('click', () => v.loginUseClaude());
    row.append(claude);
  }
  const close = el('button', { type: 'button', textContent: login.starting ? 'Not now' : 'Close' });
  close.addEventListener('click', closeLogin);
  row.append(close);
  return row;
}

function closeLogin() {
  v.loginCancel();
  setLoginOpen(false);
  if (login.starting) {
    ensureTerm();
    safeFit();
    term.write('\x1b[2mPi needs an AI model to work with. Press Restart to sign in, or choose Claude Code in View › Agent.\x1b[0m\r\n');
  }
}

function loginKeyForm() {
  const input = el('input', { type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: false, 'aria-label': 'Anthropic API key' });
  const save = el('button', { className: 'go', type: 'button', textContent: 'Save key' });
  const back = el('button', { type: 'button', textContent: 'Back' });
  const get = el('button', { className: 'link', type: 'button', textContent: 'Get a key' });
  const submit = () => {
    const key = input.value.trim();
    if (!key) { input.focus(); return; }
    login.provider = 'Claude';
    loginWaiting('Saving your key…', false);
    v.loginStart({ provider: 'anthropic', method: 'api_key', key });
  };
  save.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  back.addEventListener('click', loginChoices);
  get.addEventListener('click', () => v.openLink('https://console.anthropic.com/settings/keys'));
  loginBox().replaceChildren(
    el('h2', { textContent: 'Anthropic API key' }),
    el('p', { className: 'hint' }, 'Paste a key from the Anthropic console (', get, '). Pi keeps it in ~/.pi/agent on this computer.'),
    el('div', { className: 'login-row' }, input, save, back),
  );
  input.focus();
}

function beginOAuth(provider, name) {
  login.provider = name;
  login.url = null;
  loginWaiting(`Finish signing in to ${name} in your browser…`, true);
  v.loginStart({ provider, method: 'oauth' });
}

function loginWaiting(text, browser) {
  const cancel = el('button', { type: 'button', textContent: 'Cancel' });
  cancel.addEventListener('click', () => { v.loginCancel(); loginChoices(); });
  const row = el('div', { className: 'login-row' });
  if (browser) {
    const again = el('button', { type: 'button', textContent: 'Open the sign-in page again', id: 'loginAgain', disabled: true });
    again.addEventListener('click', () => { if (login.url) v.loginOpenUrl(); });
    row.append(again);
  }
  row.append(cancel);
  loginBox().replaceChildren(
    el('h2', {}, el('span', { className: 'spinner' }), text),
    el('p', { className: 'hint', id: 'loginMsg', textContent: browser ? 'A browser window opens for you to sign in. Come back here when it says you are done.' : '' }),
    el('div', { id: 'loginPrompt' }),
    row,
  );
}

function loginPrompt({ id, kind, message, placeholder }) {
  const slot = $('loginPrompt');
  if (!slot) return;
  const input = el('input', { type: kind === 'secret' ? 'password' : 'text', placeholder: placeholder || '', spellcheck: false, autocomplete: 'off' });
  const go = el('button', { type: 'button', textContent: 'Continue' });
  const submit = () => { const val = input.value.trim(); if (val) { v.loginAnswer(id, val); slot.replaceChildren(el('p', { className: 'note', textContent: 'Checking…' })); } };
  go.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  slot.dataset.id = id;
  slot.replaceChildren(
    el('p', { className: 'note', textContent: /browser/i.test(message) ? 'Browser didn’t come back here? Paste the code, or the address the browser ended on:' : message }),
    el('div', { className: 'login-row' }, input, go),
  );
}

function loginError(text) {
  const again = el('button', { className: 'go', type: 'button', textContent: 'Try again' });
  again.addEventListener('click', loginChoices);
  loginBox().replaceChildren(
    el('h2', { textContent: `Couldn’t sign in${login.provider ? ` to ${login.provider}` : ''}` }),
    el('p', { className: 'hint err', textContent: text || 'Sign-in failed.' }),
    el('div', { className: 'login-row' }, again, loginFooter()),
  );
}

v.onLoginShow(({ providers, starting }) => {
  login.providers = providers || {};
  login.starting = !!starting;
  if (starting) started = true;
  setLoginOpen(true);
  loginChoices();
});
v.onLoginEvent((e) => {
  if (!e || $('login').hidden) return;
  if (e.type === 'auth_url') { login.url = e.url; const b = $('loginAgain'); if (b) b.disabled = false; }
  else if (e.type === 'device_code') { const m = $('loginMsg'); if (m) m.textContent = `Enter the code ${e.userCode} on the page that opened.`; }
  else if (e.type === 'info' || e.type === 'progress') { const m = $('loginMsg'); if (m && e.message) m.textContent = e.message; }
  else if (e.type === 'prompt') loginPrompt(e);
  else if (e.type === 'prompt_closed') { const slot = $('loginPrompt'); if (slot?.dataset.id === e.id) slot.replaceChildren(); }
  else if (e.type === 'error') loginError(e.error);
});
v.onLoginHide(() => {
  setLoginOpen(false);
  if (body.classList.contains('term-open')) { ensureTerm(); safeFit(); v.focusUi(); term.focus(); }
});

// Resize the terminal by dragging the divider.
(() => {
  const div = $('divider');
  let startY = 0, startH = 0;
  const setH = (h) => {
    const max = Math.max(160, window.innerHeight - 46 - 160);
    h = Math.min(max, Math.max(120, h));
    document.documentElement.style.setProperty('--term-h', `${h}px`);
    return h;
  };
  setH(store.get('termH', 300));
  div.addEventListener('pointerdown', (e) => {
    startY = e.clientY; startH = $('term').getBoundingClientRect().height;
    div.setPointerCapture(e.pointerId); div.classList.add('dragging');
  });
  div.addEventListener('pointermove', (e) => {
    if (!div.hasPointerCapture(e.pointerId)) return;
    setH(startH + (startY - e.clientY));
  });
  div.addEventListener('pointerup', (e) => {
    div.releasePointerCapture(e.pointerId); div.classList.remove('dragging');
    store.set('termH', $('term').getBoundingClientRect().height);
  });
})();

// ---------------------------------------------------------------- drag and drop

// Over an outline item: add images at the end of that section. Over the terminal: paste the
// paths. Anywhere else in the chrome: .html opens, images go to the section on screen.
// (Drops on the document itself are handled inside it.)
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
let dropItem = null;
function setDropItem(t) {
  if (dropItem === t) return;
  dropItem?.classList.remove('dropping');
  dropItem = t;
  dropItem?.classList.add('dropping');
}
document.addEventListener('dragenter', (e) => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  body.classList.add('dragging');
  setDropItem(e.target.closest?.('.oitem') || null);
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) { body.classList.remove('dragging'); setDropItem(null); }
});
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  body.classList.remove('dragging');
  const item = e.target.closest?.('.oitem');
  setDropItem(null);
  const paths = [...e.dataTransfer.files].map((f) => v.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  if (e.target.closest?.('#term') && live) {
    const quoted = paths.map((p) => `'${p.replace(/'/g, `'\\''`)}'`).join(' ');
    v.ptyInput(quoted + ' ');
    term?.focus();
    return;
  }
  v.dropPaths(paths, item ? nextHeadingAfter(Number(item.dataset.i)) : undefined);
});

// ---------------------------------------------------------------- restore layout

setTab(store.get('drawerTab', 'outline') === 'prompts' ? 'prompts' : 'outline');
if (store.get('drawer', true)) setDrawer(true); else v.drawer(false);
renderOutline();
updateTermTitle();
reportStage();
