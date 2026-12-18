// DOCD — main process.
//
// Window layout:
//   BrowserWindow    index.html: toolbar, sidebar (left: outline, prompts), agent terminal (bottom)
//   WebContentsView  the document, placed over the "#stage" rectangle reported by index.html
//
// Each window is independent: its own document, outline, undo stack and agent session. That
// state lives in a per-window object `w` (see newWindowState).
//
// DOCD documents (docs/docd-spec.md) are script-free single-file HTML with
// <meta name="docd">. The app shows them as an A4 sheet (CSS it injects for the screen only),
// builds the outline in the page's preload (doc-preload.js), prints them to PDF itself
// (lib/shot.js) and edits whole sections by text (tools/docd-doc.mjs). Other HTML files still
// load and get an outline, but no sheet and no in-place refresh.

const { app, BrowserWindow, WebContentsView, Menu, dialog, ipcMain, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const media = require('./lib/media');
const extract = require('./lib/extract');
// Structural document edits (also the agents' command-line tool); an ES module, loaded on use.
// Packaged, it is unpacked next to app.asar (asarUnpack), so it loads as a plain file.
const docOps = () => import(require('url').pathToFileURL(
  path.join(__dirname, 'tools', 'docd-doc.mjs').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)).href);
const { printPdf } = require('./lib/shot');
const { startAppSocket } = require('./lib/app-socket');
const { AgentSession, AGENTS, SKILL_DIR, agyPluginState, installAgyPlugin, uninstallAgyPlugin } = require('./lib/agent');
const piLogin = require('./lib/pi-login');
const history = require('./lib/history');
const updates = require('./lib/updates');

const TOOLBAR_HEIGHT = 46;

// The document as an A4 sheet on the app's stage, for the screen only (print and the PDF
// use the document's own CSS). Keep in step with section 5 of the spec.
const frameCss = (bg) => `
  @media screen {
    html { background: ${bg} !important; }
    body { box-sizing: border-box !important; width: 210mm; max-width: calc(100% - 48px); min-height: 297mm;
      margin: 28px auto 56px !important; padding: var(--docd-page-padding, 18mm 16mm) !important; background-color: #fff;
      box-shadow: ${nativeTheme.shouldUseDarkColors ? '0 6px 28px rgba(0,0,0,.5)' : '0 4px 22px rgba(0,0,0,.13)'}; }
    h1, h2, h3, table, figure { scroll-margin-top: 22px; }
  }
`;
const zoomCss = (z) => `@media screen { html { zoom: ${z}; } }`;
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
// Keep in step with --bg (stage) and --bar (window) in index.html.
const editBg = () => (nativeTheme.shouldUseDarkColors ? '#17181b' : '#e6e8ec');
const winBg = () => (nativeTheme.shouldUseDarkColors ? '#1e1f22' : '#f7f8fa');
const EMPTY_STATE = () => ({ index: -1, heading: null, headings: 0 });

const windows = new Set();       // every open window's state object
const byContents = new Map();    // webContents id (app UI, document view, toast) -> window state
let lastFocused = null;          // menu actions apply to this window
let pendingFile = null;          // file passed before the first window existed
let quitting = false;            // set by before-quit; no more dialogs after that

// The window menu actions and app-level events (Finder, CLI) act on.
const current = () => {
  const f = BrowserWindow.getFocusedWindow();
  const w = f && byContents.get(f.webContents.id);
  return w || (lastFocused && windows.has(lastFocused) ? lastFocused : [...windows].at(-1)) || null;
};
const fromSender = (e) => byContents.get(e.sender.id) || null;

// ---------------------------------------------------------------- window

function newWindowState() {
  return {
    win: null,
    docView: null,
    toastView: null,             // the notification over the top of the window (toast.html)
    toast: { ready: false, pending: null, size: null, shown: false },
    lastFocus: 'doc',            // 'ui' or 'doc': where the keyboard goes back to after a toast click
    currentFile: null,
    pendingFile: null,           // file to open once index.html has loaded
    isDocd: false,               // the page has <meta name="docd">
    frameCssKey: null,
    zoom: 1,
    zoomCssKey: null,
    state: EMPTY_STATE(),        // where the reader is (doc-preload.js)
    outline: [],
    scrollY: 0,
    restoreScroll: null,         // scroll position to return to after a reload
    stageRect: null,             // where index.html wants the document
    watcher: null,
    reloadTimer: null,
    refreshing: null,            // the in-place update under way (they run one at a time)
    drawerOpen: false,
    undoStack: [],
    agent: null,
    restartAgent: null,          // {cols, rows} when a restart is pending
    eventsWatcher: null,
    eventsOffset: 0,
    run: null,                   // the agent run under way: { started, wrote, linked, reminded }
    turn: null,                  // the agent run under way, for the prompt history
  };
}

function createWindow(file = null) {
  const w = newWindowState();
  w.pendingFile = file;

  // New windows cascade from the one in front instead of stacking exactly on top of it.
  const from = current()?.win;
  const offset = from && !from.isFullScreen() ? (() => { const [x, y] = from.getPosition(); return { x: x + 24, y: y + 24 }; })() : {};

  const win = w.win = new BrowserWindow({
    width: 1440,
    height: 940,
    ...offset,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: winBg(),
    title: 'DOCD',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'index.html'));

  const docView = w.docView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'doc-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  docView.setBackgroundColor(editBg());
  docView.setVisible(false);
  win.contentView.addChildView(docView);

  // Toasts get a transparent view of their own, added last so it sits above the document.
  const toastView = w.toastView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'toast-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  toastView.setBackgroundColor('#00000000');
  toastView.setVisible(false);
  win.contentView.addChildView(toastView);
  toastView.webContents.loadFile(path.join(__dirname, 'toast.html'));
  toastView.webContents.once('did-finish-load', () => {
    w.toast.ready = true;
    if (w.toast.pending) { const p = w.toast.pending; w.toast.pending = null; showToast(w, p); }
  });
  toastView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  toastView.webContents.on('will-navigate', (e) => e.preventDefault());

  const wc = docView.webContents;
  win.webContents.on('focus', () => { w.lastFocus = 'ui'; });
  wc.on('focus', () => { w.lastFocus = 'doc'; });
  const ids = [win.webContents.id, wc.id, toastView.webContents.id];
  for (const id of ids) byContents.set(id, w);
  windows.add(w);
  lastFocused = w;

  // Documents are local files: never open new windows, send web links to the browser, and
  // follow in-page links (#section) without leaving the document.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    const here = wc.getURL().split('#')[0];
    if (url.split('#')[0] === here && url.includes('#')) return;   // a link to a section
    event.preventDefault();
    if (/^https?:|^mailto:/i.test(url)) shell.openExternal(url);
  });

  wc.on('dom-ready', async () => {
    w.isDocd = await wc.executeJavaScript(`!!document.querySelector('meta[name=docd]')`).catch(() => false);
    w.frameCssKey = w.isDocd ? await wc.insertCSS(frameCss(editBg())).catch(() => null) : null;
    w.zoomCssKey = w.zoom !== 1 ? await wc.insertCSS(zoomCss(w.zoom)).catch(() => null) : null;
    if (w.restoreScroll != null) { const y = w.restoreScroll; w.restoreScroll = null; wc.send('scroll-y', y); }
    sendPrompts(w);
  });

  win.on('focus', () => { lastFocused = w; buildMenu(); });
  win.on('resize', () => layout(w));
  win.on('enter-full-screen', () => layout(w));
  win.on('leave-full-screen', () => layout(w));
  // Closing the window yourself asks first. A quit already under way (⌘Q after
  // confirming, logout, `kill`) never waits on a dialog.
  win.on('close', (e) => {
    if (quitting || !w.agent?.alive) return;
    if (!confirmEndSession(w, 'Close')) e.preventDefault();
  });
  win.on('closed', () => {
    disposeWindow(w);
    for (const id of ids) byContents.delete(id);
    windows.delete(w);
    if (lastFocused === w) lastFocused = null;
    buildMenu();
  });

  win.webContents.once('did-finish-load', () => {
    sendState(w);
    sendOutline(w);
    sendUpdate(w);
    if (w.pendingFile) { const f = w.pendingFile; w.pendingFile = null; openFile(w, f); }
  });

  layout(w);
  buildMenu();
  return w;
}

function disposeWindow(w) {
  w.win = null;
  w.docView = null;
  w.toastView = null;
  unwatch(w);
  w.eventsWatcher?.close();
  w.login?.cancel();
  if (w.agent) {
    w.agent.stop();
    removeAgentFiles(w.agent);
  }
}

function layout(w) {
  const { win, docView } = w;
  if (!win || !docView) return;
  const [width, height] = win.getContentSize();
  placeToast(w);
  const r = w.stageRect || { x: 0, y: TOOLBAR_HEIGHT, width, height: height - TOOLBAR_HEIGHT };
  docView.setBounds({
    x: Math.round(r.x), y: Math.round(r.y),
    width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)),
  });
}

const send = (w, channel, payload) => { if (w?.win && !w.win.isDestroyed()) w.win.webContents.send(channel, payload); };

// ---------------------------------------------------------------- toasts
// toast.html in its own transparent view, centred at the top of the window just under the
// toolbar (and the update banner). kind: 'info', 'error' or 'busy' (a spinner, stays until
// the next toast). opts.undo adds an Undo button that runs the undo stack; opts.hint is a
// second line pointing at the agent; opts.reveal adds a "Show in Finder" button for a file.
const toast = (w, text, kind = 'info', opts = {}) => {
  if (!w?.toastView) return;
  w.toastReveal = opts.reveal || null;
  showToast(w, { text: String(text), kind, undo: !!opts.undo, reveal: !!opts.reveal, hint: opts.hint ? String(opts.hint) : '', duration: opts.duration });
};
function showToast(w, payload) {
  if (!w.toast.ready) { w.toast.pending = payload; return; }
  w.toast.shown = true;
  w.toastView.webContents.send('toast', payload);
}
function placeToast(w) {
  const { win, toastView, toast: t } = w;
  if (!win || !toastView) return;
  if (!t.shown || !t.size) { toastView.setVisible(false); return; }
  const [width] = win.getContentSize();
  const tw = Math.min(t.size.width, width), th = t.size.height;
  const top = Math.round(w.stageRect?.y ?? TOOLBAR_HEIGHT) - 4;
  toastView.setBounds({ x: Math.round((width - tw) / 2), y: top, width: tw, height: th });
  toastView.setVisible(true);
}
// A click on the toast gives its view the keyboard; hand it back to the document or the terminal.
function giveBackFocus(w) {
  if (!w.toastView?.webContents.isFocused()) return;
  if (w.lastFocus === 'ui') w.win.webContents.focus();
  else w.docView?.webContents.focus();
}

// ---------------------------------------------------------------- files

// "Q3 review.docd.html" -> "Q3 review"
const displayName = (file) => path.basename(file).replace(/(\.docd)?\.html?$/i, '');

const windowShowing = (file) => [...windows].find((w) => w.currentFile === file) || null;

function focusWindow(w) {
  if (!w?.win) return;
  if (w.win.isMinimized()) w.win.restore();
  w.win.show();
  w.win.focus();
}

// A file from Finder, the command line or the agent: if it's already open somewhere,
// bring that window forward instead of showing the same document twice.
function openAnywhere(file, preferred = current()) {
  file = path.resolve(file);
  const showing = windowShowing(file);
  if (showing) return focusWindow(showing);
  if (preferred) return openFile(preferred, file);
  createWindow(file);
}

// focus: give the document keyboard focus once loaded. Documents the agent opens pass false,
// so typing to the agent isn't taken over by the page.
async function openFile(w, file, { focus = true } = {}) {
  if (!w.win) { w.pendingFile = file; return; }
  file = path.resolve(file);
  if (!fs.existsSync(file)) {
    dialog.showErrorBox('File not found', file);
    return;
  }
  const showing = windowShowing(file);
  if (showing && showing !== w) return focusWindow(showing);
  w.currentFile = file;
  w.state = EMPTY_STATE();
  w.outline = [];
  w.scrollY = 0;
  w.restoreScroll = null;
  w.undoStack = [];
  app.addRecentDocument(file);
  w.win.setTitle(displayName(file));
  w.win.setRepresentedFilename?.(file);
  w.docView.setVisible(true);
  sendOutline(w);
  sendState(w);
  watch(w, file);
  if (!focus) keepUiFocus(w);
  await w.docView.webContents.loadFile(file);
  if (focus) w.docView?.webContents.focus();
}

async function showOpenDialog(w) {
  if (!w?.win) return;
  const { canceled, filePaths } = await dialog.showOpenDialog(w.win, {
    title: 'Open document',
    properties: ['openFile'],
    filters: [{ name: 'DOCD document (.docd.html)', extensions: ['html', 'htm'] }],
  });
  if (!canceled && filePaths[0]) openFile(w, filePaths[0]);
}

function closeFile(w) {
  if (!w?.docView) return;
  unwatch(w);
  w.currentFile = null;
  w.state = EMPTY_STATE();
  w.outline = [];
  w.undoStack = [];
  w.docView.webContents.loadURL('about:blank');
  w.docView.setVisible(false);
  w.win.setTitle('DOCD');
  w.win.setRepresentedFilename?.('');
  sendState(w);
  sendOutline(w);
  sendPrompts(w);
}

// Update when the file changes on disk (agent edits, dropped images, your editor).
// Watch the folder, not the file: editors and agents often replace the file atomically.
function watch(w, file) {
  unwatch(w);
  const dir = path.dirname(file), base = path.basename(file);
  try {
    w.watcher = fs.watch(dir, (_event, name) => {
      if (name && name !== base) return;
      clearTimeout(w.reloadTimer);
      w.reloadTimer = setTimeout(() => {
        w.refreshing = (w.refreshing || Promise.resolve()).then(() => refreshFromDisk(w)).catch(() => {});
      }, 200);
    });
  } catch { w.watcher = null; }
}
function unwatch(w) { clearTimeout(w.reloadTimer); w.watcher?.close(); w.watcher = null; }

// A full reload (⌘R, or when an in-place update can't be done), back to the same place.
function reloadFromDisk(w) {
  if (!w?.currentFile || !w.docView || !fs.existsSync(w.currentFile)) return;
  if (w.restoreScroll == null) w.restoreScroll = w.scrollY;
  keepUiFocus(w);
  w.docView.webContents.reloadIgnoringCache();
}

// Loading a page into the document view can take keyboard focus from the app chrome (the
// agent terminal). If the chrome had it, give it back once the document has loaded.
function keepUiFocus(w) {
  const ui = w.win?.webContents;
  if (!ui?.isFocused()) return;
  w.docView.webContents.once('did-stop-loading', () => { if (!ui.isDestroyed()) ui.focus(); });
}

// The document changed on disk: patch the open page in place so only what changed is
// touched. No reload, so no flash, the reader stays where they are, and keyboard focus stays
// where it was. Falls back to a full reload for anything but a script-free DOCD document.
async function refreshFromDisk(w) {
  if (!w?.currentFile || !w.docView) return;
  let html;
  try { html = fs.readFileSync(w.currentFile, 'utf8'); } catch { return; }
  const ok = w.isDocd && !w.docView.webContents.isLoading()
    && await w.docView.webContents.executeJavaScript(PATCH_JS(html)).catch(() => false);
  if (!ok) return reloadFromDisk(w);
  if (w.restoreScroll != null) { w.docView.webContents.send('scroll-y', w.restoreScroll); w.restoreScroll = null; }
  sendPrompts(w);
}

// Runs in the document page. Morphs the live document into the new HTML: unchanged nodes are
// kept (images don't reload), changed ones get their attributes and children updated.
// Returns false if the new file isn't a script-free DOCD document, so the caller reloads.
const PATCH_JS = (html) => `(() => {
  const next = new DOMParser().parseFromString(${JSON.stringify(html)}, 'text/html');
  if (next.querySelector('script')) return false;
  if (!next.querySelector('meta[name=docd]')) return false;
  const syncAttrs = (a, b) => {
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
    for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  };
  const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName
    && (a.nodeType !== 1 || (a.id === b.id && a.nodeName !== 'TEMPLATE'));
  const morph = (a, b) => {
    const ak = [...a.childNodes], bk = [...b.childNodes];
    for (let i = 0; i < bk.length; i++) {
      const x = ak[i], y = bk[i];
      if (!x) { a.appendChild(document.importNode(y, true)); continue; }
      if (!same(x, y)) { a.replaceChild(document.importNode(y, true), x); continue; }
      if (x.nodeType === 1) {
        if (x.outerHTML === y.outerHTML) continue;
        syncAttrs(x, y);
        morph(x, y);
      } else if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue;
    }
    for (let i = bk.length; i < ak.length; i++) ak[i].remove();
  };
  syncAttrs(document.documentElement, next.documentElement);
  syncAttrs(document.head, next.head); morph(document.head, next.head);
  syncAttrs(document.body, next.body); morph(document.body, next.body);
  return true;
})()`;

function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  const mode = fs.statSync(file).mode;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- outline and position

// From doc-preload.js: the outline items, and where the reader is.
function setOutline(w, items) {
  w.outline = Array.isArray(items) ? items.slice(0, 2000) : [];
  sendOutline(w);
}
const sendOutline = (w) => send(w, 'outline', { items: w.outline });

function setPosition(w, pos) {
  const h = pos?.heading;
  w.state = {
    index: Number.isInteger(pos?.index) ? pos.index : -1,
    heading: h && typeof h.text === 'string' ? { n: h.n, level: h.level, text: h.text.slice(0, 300), id: String(h.id || '').slice(0, 120) } : null,
    headings: Number.isInteger(pos?.headings) ? pos.headings : 0,
  };
  sendState(w);
}

const headingTitle = (w) => (w.state.heading ? `“${w.state.heading.text}”` : 'the top');

// The heading whose section a drop goes to the end of: the one after the section on screen.
function nextHeadingFor(w) {
  const n = w.state.heading?.n ?? 1;
  return n + 1 <= w.state.headings ? n + 1 : null;
}

function navigate(w, where) {
  if (!w?.currentFile || !w.docView) return;
  if (Number.isInteger(where)) w.docView.webContents.send('scroll-to', where);
  else if (['next', 'prev', 'top'].includes(where)) w.docView.webContents.send('nav', where);
}

// ---------------------------------------------------------------- image drop

// next: the heading (1-based, h1–h3) the dropped section ends before; null = the end.
async function handleDrop(w, paths, next) {
  if (!paths?.length) return;
  const docs = paths.filter((p) => /\.html?$/i.test(p));
  const images = paths.filter((p) => media.kindOf(p) === 'image');
  const videos = paths.filter((p) => media.kindOf(p) === 'video');
  const material = paths.filter((p) => !docs.includes(p) && !media.kindOf(p) && extract.kindOf(p));
  const other = paths.filter((p) => !docs.includes(p) && !media.kindOf(p) && !material.includes(p));
  if (docs.length && !images.length && !material.length) return openFile(w, docs[0]);
  if (material.length) handleDocuments(w, material);
  if (videos.length) toast(w, `${videos.map((p) => path.basename(p)).join(', ')}: a video can't go in a document that prints. Drop a still image instead.`, 'error');
  if (other.length) toast(w, `Can't add ${other.map((p) => path.basename(p)).join(', ')}: use an image for the document, or a Word, Excel, PowerPoint or text file for the agent.`, 'error');
  if (!images.length) return;
  if (!w.currentFile) return toast(w, 'Open a document first, then drop images onto it.', 'error');
  if (!w.isDocd) return toast(w, 'Images can only be added to DOCD documents.', 'error');

  const file = w.currentFile;
  if (next === undefined) next = nextHeadingFor(w);
  let html;
  try { html = fs.readFileSync(file, 'utf8'); } catch (e) { return toast(w, `Can't read the document: ${e.message}`, 'error'); }
  const before = html;
  const notes = [];
  const added = [];
  let figures = '';
  for (const p of images) {
    const alt = path.basename(p).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
    try {
      const { mime, data, note } = media.encodeImage(p);
      if (note) notes.push(note);
      figures += media.figureHtml(mime, data, alt);
      added.push(path.basename(p));
    } catch (e) { toast(w, `${path.basename(p)}: ${e.message}`, 'error'); }
  }
  if (!added.length) return;
  let ops, headings;
  try {
    ops = await docOps();
    headings = ops.listHeadings(html);
    html = media.insertAt(html, ops.insertPoint(html, next), figures);
  } catch (e) { return toast(w, e.message, 'error'); }
  try { writeAtomic(file, html); } catch (e) { return toast(w, `Couldn't save the document: ${e.message}`, 'error'); }

  // The section it went into: the one before heading `next` (or the last one).
  const sec = headings[(Number.isInteger(next) ? next : headings.length + 1) - 2];
  const where = sec ? `“${sec.text}”` : 'the start';
  const what = added.length === 1 ? 'image' : `${added.length} images`;
  pushUndo(w, {
    file, before, after: html, what: 'Add Image', since: 'the image was added',
    undone: `Removed the ${what} from ${where}.`,
    note: `The user removed the ${what} they had just added to ${where} in ${displayName(file)}; the file changed on disk.`,
  });
  toast(w, `Added ${what} to the end of ${where}${notes.length ? ` (${notes.join(', ')})` : ''}.`, 'info', { undo: true, hint: 'Tell the agent what it shows, or where it belongs.' });
  send(w, 'toggle', 'agent-open');
  w.agent?.noteChange(`The user dropped ${added.length === 1 ? 'this image' : 'these images'} into DOCD: ${added.map((n) => `"${n}"`).join(', ')}. DOCD embedded ${added.length === 1 ? 'it' : 'them'} at the end of the section ${where}${sec ? ` (heading ${sec.n}, <h${sec.level}${sec.id ? ` id="${sec.id}"` : ''}>)` : ''} of ${displayName(file)}, as <figure class="image docd-media"> with the file name as caption. The document changed on disk. If the user's next instruction refers to the dropped image, this is what they mean; re-read that section before editing it, and give the figure a real caption and alt text.`, { always: true });
}

// ---------------------------------------------------------------- sections (drag and delete in the outline)

// from, target: 1-based heading numbers; where: 'before' or 'after' target's section. text:
// heading `from`'s text as the outline shows it, so a stale outline can't move the wrong one.
async function moveSectionInDoc(w, { from, target, where, text } = {}) {
  if (!w.currentFile || !w.isDocd || !Number.isInteger(from) || !Number.isInteger(target) || !['before', 'after'].includes(where)) return;
  const file = w.currentFile;
  let html, res;
  try { html = fs.readFileSync(file, 'utf8'); } catch (e) { return toast(w, `Can't read the document: ${e.message}`, 'error'); }
  try {
    const ops = await docOps();
    const hs = ops.listHeadings(html);
    if (typeof text === 'string' && hs[from - 1]?.text !== text) return toast(w, 'The document changed while you dragged. Try again.', 'error');
    res = ops.moveSection(html, from, target, where);
    if (res.unchanged) return;
    ops.verify(html, res.html, file);
  } catch (e) { return toast(w, e.message, 'error'); }
  try { writeAtomic(file, res.html); } catch (e) { return toast(w, `Couldn't save the document: ${e.message}`, 'error'); }
  const name = `“${res.title}”`;
  pushUndo(w, {
    file, before: html, after: res.html, what: 'Move Section', since: 'the section was moved',
    undone: `Moved ${name} back.`,
    note: `The user undid their move of the section ${name}: the document is back in its earlier order. The file changed on disk; re-read it before editing.`,
  });
  toast(w, res.message, 'info', { undo: true });
  w.agent?.noteChange(`The user moved the section ${name} in ${displayName(file)} using DOCD's outline (${res.message.replace(/^Moved /, '').replace(/\.$/, '')}). Heading numbers have changed. Section numbers in heading text ("2.1") and the contents list were not renumbered: offer to fix them if the document numbers its sections. The file changed on disk: re-read it before editing.`);
}

async function deleteSectionFromDoc(w, { n, text } = {}) {
  if (!w.currentFile || !w.isDocd || !Number.isInteger(n)) return;
  const file = w.currentFile;
  let html, res;
  try { html = fs.readFileSync(file, 'utf8'); } catch (e) { return toast(w, `Can't read the document: ${e.message}`, 'error'); }
  try {
    const ops = await docOps();
    const hs = ops.listHeadings(html);
    if (typeof text === 'string' && hs[n - 1]?.text !== text) return toast(w, 'The document changed. Try again.', 'error');
    if (hs.length <= 1) return toast(w, "Can't delete the only heading's section.", 'error');
    res = ops.deleteSection(html, n);
    ops.verify(html, res.html, file);
  } catch (e) { return toast(w, e.message, 'error'); }
  try { writeAtomic(file, res.html); } catch (e) { return toast(w, `Couldn't save the document: ${e.message}`, 'error'); }
  const name = `“${res.title}”`;
  pushUndo(w, {
    file, before: html, after: res.html, what: 'Delete Section', since: 'the section was deleted',
    undone: `Restored ${name}.`,
    note: `The user undid their deletion of the section ${name} in ${displayName(file)}. The file changed on disk; re-read it before editing.`,
  });
  toast(w, `Deleted ${name} and everything under it.`, 'info', { undo: true, duration: 11000 });
  w.agent?.noteChange(`The user deleted the section ${name} (with its subsections) from ${displayName(file)} using DOCD. The contents list, cross-references ("see §…") and section numbers were not updated. The file changed on disk; re-read it before editing.`);
}

// ---------------------------------------------------------------- dropped documents

// Word, Excel, PowerPoint and text files aren't put in the document: they're material for the
// agent. lib/extract.js turns each into Markdown (pictures copied out beside it) in the
// session's drops folder, the agent gets a note pointing at it, and its pane opens.
// The document doesn't change, so there is nothing to undo.
function handleDocuments(w, docs) {
  const a = ensureAgent(w);
  const done = [];
  for (const p of docs) {
    try { done.push({ p, ...extract.extract(p, a.dropsDir) }); }
    catch (e) { toast(w, `Can't read ${path.basename(p)}: ${e.message}.`, 'error'); }
  }
  if (!done.length) return;
  const where = !w.currentFile ? ' with no document open'
    : ` while ${headingTitle(w)} of ${displayName(w.currentFile)} was on screen`;
  const list = done.map((d) => `"${path.basename(d.p)}" (${d.summary}${d.cut ? ', cut short' : ''}; the original is \`${d.p}\`): read \`${d.md}\``
    + (d.mediaDir ? `. Its pictures are in \`${d.mediaDir}\`, linked from that Markdown where they appeared; you can embed them in the document` : ''));
  a.noteChange(`The user dropped ${done.length === 1 ? 'a file' : `${done.length} files`} into DOCD${where}, for you to work from. The document did not change. DOCD extracted ${done.length === 1 ? 'it' : 'them'} as Markdown: ${list.join('; ')}. Read ${done.length === 1 ? 'it' : 'them'} when the user says what to make from ${done.length === 1 ? 'it' : 'them'} (a section, a table, a chart, a summary, a new document…); don't change any document before they ask.`, { always: true });
  const name = done.length === 1 ? `"${path.basename(done[0].p)}"` : `${done.length} files`;
  toast(w, `Gave ${name} to the agent.`, 'info', { hint: `Tell it what to make from ${done.length === 1 ? 'it' : 'them'}.` });
  send(w, 'toggle', 'agent-open');
}

// ---------------------------------------------------------------- undo (image drops, section moves)

function pushUndo(w, entry) {
  w.undoStack.push(entry);
  if (w.undoStack.length > 20) w.undoStack.shift();
  buildMenu();
}

function undoLast(w) {
  const last = w?.undoStack.at(-1);
  if (!last) return;
  let now;
  try { now = fs.readFileSync(last.file, 'utf8'); } catch { now = null; }
  if (now !== last.after) {
    w.undoStack = [];
    buildMenu();
    return toast(w, `Can't undo: the document has changed since ${last.since || 'then'}.`, 'error');
  }
  w.undoStack.pop();
  writeAtomic(last.file, last.before);
  buildMenu();
  toast(w, last.undone);
  if (last.note) w.agent?.noteChange(last.note);
}

// ---------------------------------------------------------------- state

let lastMenuKey = '';
const menuKey = (w) => `${!!w.currentFile}|${w.isDocd}|${w.undoStack.at(-1)?.what || ''}`;
function sendState(w) {
  if (!w.win) return;
  if (w === current() && menuKey(w) !== lastMenuKey) buildMenu();
  w.agent?.writeState({ doc: w.currentFile, ...w.state });
  send(w, 'state', {
    file: w.currentFile ? displayName(w.currentFile) : null,
    path: w.currentFile,
    docd: w.isDocd,
    index: w.state.index,
    heading: w.state.heading,
    headings: w.state.headings,
    zoom: w.zoom,
  });
}

// ---------------------------------------------------------------- zoom

async function setZoom(w, how) {
  if (!w?.docView) return;
  const i = ZOOMS.indexOf(w.zoom);
  const z = how === 'in' ? ZOOMS[Math.min(ZOOMS.length - 1, (i < 0 ? 5 : i) + 1)]
    : how === 'out' ? ZOOMS[Math.max(0, (i < 0 ? 5 : i) - 1)] : 1;
  if (z === w.zoom) return;
  w.zoom = z;
  const wc = w.docView.webContents;
  const old = w.zoomCssKey;
  w.zoomCssKey = z !== 1 ? await wc.insertCSS(zoomCss(z)).catch(() => null) : null;
  if (old) await wc.removeInsertedCSS(old).catch(() => {});
  sendState(w);
}

// ---------------------------------------------------------------- PDF

const pdfName = (file) => `${displayName(file)}.pdf`;

async function exportPdf(w) {
  if (!w?.currentFile) return;
  const file = w.currentFile;
  const { canceled, filePath } = await dialog.showSaveDialog(w.win, {
    title: 'Export as PDF', buttonLabel: 'Export',
    defaultPath: w.lastPdf?.[file] || path.join(path.dirname(file), pdfName(file)),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return;
  (w.lastPdf ||= {})[file] = filePath;
  try {
    toast(w, 'Printing to PDF…', 'busy');
    const { data, pages } = await printPdf(file);
    fs.writeFileSync(filePath, data);
    toast(w, `Saved ${path.basename(filePath)} (${pages} page${pages === 1 ? '' : 's'}).`, 'info', { reveal: filePath });
  } catch (e) { toast(w, `Couldn't make the PDF: ${e.message}`, 'error'); }
}

function printDoc(w) {
  if (!w?.currentFile || !w.docView) return;
  w.docView.webContents.print({ printBackground: true }, (ok, reason) => {
    if (!ok && reason && reason !== 'cancelled') toast(w, `Couldn't print: ${reason}`, 'error');
  });
}

function popupExportMenu(w, x, y) {
  Menu.buildFromTemplate([
    { label: 'Export as PDF…', accelerator: 'CmdOrCtrl+E', click: () => exportPdf(w) },
    { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => printDoc(w) },
  ]).popup({ window: w.win, x: Math.round(x), y: Math.round(y) });
}

// ---------------------------------------------------------------- agent

// Where the agent starts when no document is open; new documents go here by default.
const workspaceDir = () => process.env.DOCD_WORKSPACE || path.join(app.getPath('documents'), 'DOCD');

// Which agent new sessions run: 'pi' (bundled, the default), 'claude' or 'agy'. Kept in
// userData/settings.json; chosen in View › Agent.
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; }
}
function writeSettings(patch) {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch }, null, 2));
  } catch (e) { console.error('settings:', e.message); }
}
function agentKind() {
  const k = readSettings().agent;
  return Object.hasOwn(AGENTS, k) ? k : 'pi';
}
async function setAgentKind(kind) {
  if (!Object.hasOwn(AGENTS, kind)) return;
  // Antigravity CLI needs DOCD's plugin installed (asked once); choosing it again reinstalls it.
  if (kind === 'agy' && agyPluginState() !== 'current' && !(await ensureAgyPlugin(current(), { ask: true }))) { buildMenu(); return; }
  if (kind === agentKind()) return;
  writeSettings({ agent: kind });
  buildMenu();
  const running = [...windows].filter((w) => w.agent?.alive && w.agent.kind !== kind).length;
  if (running) toast(current(), `New agent sessions use ${AGENTS[kind]}. Press Restart to switch a running one.`);
}

// Antigravity CLI reads hooks only from its own config, so DOCD's come as a plugin
// (agent/agy-plugin) that `agy plugin install` copies into ~/.gemini/config/plugins/docd.
// Installing it is asked once (settings: agyPlugin); after an app update that changed it,
// the new copy is installed without asking. Its hooks do nothing in sessions DOCD didn't start.
async function ensureAgyPlugin(w, { ask = false } = {}) {
  const state = agyPluginState();
  if (state === 'current') return true;
  if (!readSettings().agyPlugin || state === 'missing') {
    if (!ask) return false;
    const { response } = await dialog.showMessageBox(w?.win, {
      type: 'question',
      buttons: ['Install Plugin', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: 'Install DOCD\'s plugin into Antigravity CLI?',
      detail: 'Antigravity CLI takes its hooks only from plugins, so DOCD adds one, named "docd", to ~/.gemini/config/plugins. '
        + 'It tells the agent which document and section you are looking at and what you changed in DOCD, and lets DOCD open the documents it writes. '
        + 'It does nothing in Antigravity sessions that DOCD didn\'t start. You can remove it in View › Agent.',
    });
    if (response !== 0) return false;
  }
  const res = await installAgyPlugin();
  if (!res.ok) {
    dialog.showErrorBox('Couldn\'t install the plugin', res.out || 'agy plugin install failed.');
    return false;
  }
  writeSettings({ agyPlugin: true });
  return true;
}

async function removeAgyPlugin() {
  const res = await uninstallAgyPlugin();
  writeSettings({ agyPlugin: false });
  if (agentKind() === 'agy') writeSettings({ agent: 'pi' });
  buildMenu();
  toast(current(), res.ok ? 'Removed DOCD\'s plugin from Antigravity CLI. New agent sessions use Pi.' : `Couldn't remove the plugin: ${res.out}`, res.ok ? undefined : 'error');
}

// The agent's PostToolUse hook appends `"file_path": "…"` for every file it writes or edits.
// A .docd.html that isn't on screen is a document the agent just made (or switched to): open
// it in the agent's own window. Lines starting with `{` are JSON events for the prompt
// history: {"type":"prompt"} when a run starts, {"type":"steer"} for messages sent into it,
// {"type":"end"} when it finishes (see agentEvent).
function watchAgentEvents(w, file) {
  fs.writeFileSync(file, '');
  w.eventsOffset = 0;
  w.eventsWatcher?.close();
  w.eventsWatcher = fs.watch(file, () => readAgentEvents(w, file));
}

// What the agent appended since the last read. Also called before an end-check, so events
// written just before it count.
function readAgentEvents(w, file) {
  // Only whole lines: a hook may write one in several pieces (Claude's prompt line is three
  // printf/tr writes), and a watch event can fire between them.
  let text = '';
  try {
    const buf = fs.readFileSync(file);
    const end = buf.lastIndexOf(0x0a) + 1;
    if (end <= w.eventsOffset) return;
    text = buf.subarray(w.eventsOffset, end).toString('utf8');
    w.eventsOffset = end;
  } catch { return; }
  for (const line of text.split('\n')) {
    if (line.startsWith('{')) {
      try { agentEvent(w, JSON.parse(line)); } catch {}
      continue;
    }
    let p;
    try { p = JSON.parse(`{${line}}`).file_path; } catch { continue; }
    if (typeof p !== 'string' || !path.isAbsolute(p)) continue;
    if (w.run) w.run.wrote = true;
    if (isDocFile(p) && fs.existsSync(p)) agentShowsDoc(w, p);
  }
}

// Which document a window shows comes only from its own agent, by exact path: the files its
// Write/Edit tools write (events file), `docd-app.mjs open` and `new`, and the documents its
// `shot`/`pdf` name (socket requests carry the agent's DOCD_SESSION). Nothing is guessed
// from a folder, so a document can't open in another window, and any folder works.
const sessionWindow = (session) => (session && [...windows].find((w) => w.win && w.agent?.session === session)) || null;

// The agent named this document as the one it is working on: show it in its window, unless
// another window has it open. → a line for the agent.
function agentShowsDoc(w, file) {
  if (w.run) w.run.linked = true;
  if (w.turn) noteTurnDoc(w, file, false);
  if (file === w.currentFile) return 'DOCD is showing it.';
  if (windowShowing(file)) return 'It is open in another DOCD window, so it stays there; this window is unchanged.';
  openFile(w, file, { focus: false });
  return 'DOCD is showing it.';
}

// A screenshot or PDF of a document. Show it when the window has none, or when the agent
// wrote it during this run (made by a shell command, say); not one it only looks at.
function agentUsedDoc(w, file) {
  if (file === w.currentFile) { if (w.run) w.run.linked = true; return; }
  if (windowShowing(file) || !isDocFile(file)) return;
  let m = 0;
  try { m = fs.statSync(file).mtimeMs; } catch { return; }
  if (!w.currentFile || (w.run && m >= w.run.started - 1000)) agentShowsDoc(w, file);
}

// The end of a run that wrote files (Write/Edit/Bash) with no document on screen and none
// named: the agent may have made one we can't see. Ask it once, in the same run (pi:
// agent_before_settle; Claude: the Stop hook).
function endCheck(w) {
  if (w.agent?.eventsFile) readAgentEvents(w, w.agent.eventsFile);
  const r = w.run;
  if (!r || r.reminded || !r.wrote || r.linked || w.currentFile) return null;
  r.reminded = true;
  const tool = path.join(SKILL_DIR, 'docd-app.mjs');
  return `DOCD check: this run wrote files, but no document is on screen in the user's DOCD window. If you created or changed a document in this run, show it now: node ${JSON.stringify(tool)} open <document path>. If you didn't, say so in one short line.`;
}

const isDocdHtml = (html) => /<meta\s[^>]*name=["']docd["']/i.test(html);

// A document by name (`*.docd.html`), or an `.html` file that is one by content.
function isDocFile(file) {
  if (/\.docd\.html$/i.test(file)) return true;
  if (!/\.html?$/i.test(file)) return false;
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(16384);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return isDocdHtml(buf.subarray(0, n).toString('utf8'));
  } catch { return false; }
}

// The agent's tools reach the app through this socket (lib/app-socket.js).
let appSocket = null;

let agentSeq = 0;
function ensureAgent(w) {
  if (w.agent) return w.agent;
  const dir = path.join(app.getPath('userData'), 'agent');
  fs.mkdirSync(dir, { recursive: true });
  const tag = `${process.pid}-${++agentSeq}`;
  w.agent = new AgentSession({
    session: tag,
    stateFile: path.join(dir, `current-section-${tag}.txt`),
    eventsFile: path.join(dir, `events-${tag}.txt`),
    dropsDir: path.join(dir, `drops-${tag}`),
    socket: appSocket?.file,
    onData: (d) => send(w, 'pty-data', d),
    onExit: (e) => {
      setBusy(w, false);
      send(w, 'pty-exit', e);
      if (w.restartAgent && w.win) { const s = w.restartAgent; w.restartAgent = null; startAgent(w, s); }
    },
  });
  watchAgentEvents(w, w.agent.eventsFile);
  return w.agent;
}

function removeAgentFiles(a) {
  for (const f of [a.stateFile, a.stateFile && `${a.stateFile}.json`, a.stateFile && `${a.stateFile}.system`, a.stateFile && a.changesFile, a.eventsFile, a.dropsDir]) { if (f) try { fs.rmSync(f, { force: true, recursive: true }); } catch {} }
}

// With a document open, the agent starts in its folder; otherwise in ~/Documents/DOCD,
// ready to write one. It isn't tied to that document: each prompt says what's on screen.
async function startAgent(w, { cols, rows } = {}) {
  const a = ensureAgent(w);
  if (a.alive || w.checkingLogin) return;
  const kind = agentKind();
  // pi with no model to use: show the sign-in panel instead, and start once signed in.
  if (kind === 'pi') {
    w.checkingLogin = true;
    const st = await piLogin.piStatus();
    w.checkingLogin = false;
    if (!w.win || a.alive) return;
    if (st && !st.ready) { showLogin(w, st, { cols, rows }); return; }
  }
  if (kind === 'agy') await ensureAgyPlugin(w);
  w.pendingAgent = null;
  const cwd = w.currentFile ? path.dirname(w.currentFile) : workspaceDir();
  try { fs.mkdirSync(cwd, { recursive: true }); } catch {}
  a.lastState = { doc: w.currentFile, ...w.state };
  send(w, 'pty-start', { doc: w.currentFile ? displayName(w.currentFile) : null, agent: AGENTS[kind] });
  await a.start(cwd, cols, rows, kind);
}

// ---------------------------------------------------------------- prompt history

// The prompts that built a document are kept in it (lib/history.js, spec "Prompt history"),
// one row per agent run that changed it, when View › Save Prompts in Documents is on.
// Snapshots after each run stay on this computer, so the Prompts tab can revert to them.

let historyStore = null;
const snapshots = () => historyStore ||= history.createStore(path.join(app.getPath('userData'), 'history'),
  () => (Number(readSettings().historyMaxMB) || 1024) * 1048576);
const savePrompts = () => readSettings().savePrompts === true;

// Light or dark: 'system' (the default), 'light' or 'dark'. Chosen in View › Appearance.
// nativeTheme drives prefers-color-scheme in index.html.
const appearance = () => (['light', 'dark'].includes(readSettings().appearance) ? readSettings().appearance : 'system');
function setAppearance(mode) {
  writeSettings({ appearance: mode });
  nativeTheme.themeSource = mode;
  buildMenu();
}
// The document view's surroundings aren't CSS the app's page controls; repaint them by hand.
async function applyAppearance(w) {
  if (!w.win || w.win.isDestroyed()) return;
  w.win.setBackgroundColor(winBg());
  if (!w.docView) return;
  w.docView.setBackgroundColor(editBg());
  if (!w.isDocd || !w.frameCssKey) return;
  const wc = w.docView.webContents;
  const old = w.frameCssKey;
  w.frameCssKey = await wc.insertCSS(frameCss(editBg())).catch(() => null);
  await wc.removeInsertedCSS(old).catch(() => {});
}

function toggleSavePrompts() {
  const on = !savePrompts();
  writeSettings({ savePrompts: on });
  buildMenu();
  for (const w of windows) sendPrompts(w);
  toast(current(), on
    ? 'Prompts are now saved in the documents they change (sidebar › Prompts). They travel with the file.'
    : 'Prompts are no longer saved in documents. History already in a document stays until you remove it (File menu).');
}

// prompt: a run starts; steer: a message sent into it; end: it finished. A prompt while a
// run is still open (Claude Code sends no end when interrupted) closes that run first.
function agentEvent(w, ev) {
  if (ev?.type === 'prompt') {
    if (!w.run) w.run = { started: Date.now(), wrote: false, linked: false, reminded: false };
    setBusy(w, true);
    const text = typeof ev.text === 'string' ? ev.text : ev.hook?.prompt;
    if (w.turn) endTurn(w, 'interrupted');
    if (typeof text === 'string' && text.trim() && savePrompts()) {
      w.turn = { text: text.trim(), steers: [], docs: new Map(), started: Date.now() };
      if (w.currentFile) noteTurnDoc(w, w.currentFile, true);
    }
  } else if (ev?.type === 'steer') {
    if (w.turn && typeof ev.text === 'string' && ev.text.trim()) w.turn.steers.push(ev.text.trim());
  } else if (ev?.type === 'tool') {
    if (w.run) w.run.wrote = true;
  } else if (ev?.type === 'end') {
    setBusy(w, false);
    w.run = null;
    endTurn(w, ev.outcome === 'aborted' || ev.outcome === 'error' ? ev.outcome : '');
  }
}

// The agent is running a prompt: the empty stage shows the "writing" animation.
function setBusy(w, on) {
  if (w.busy === on) return;
  w.busy = on;
  send(w, 'agent-busy', on);
}

// A document this run may change. known: we see it before the run touched it, so its content
// now is the "before" state; otherwise (a file the agent already wrote) that is unknown.
function noteTurnDoc(w, file, known) {
  if (!w.turn || w.turn.docs.has(file)) return;
  let before = null;
  if (known) { try { before = fs.readFileSync(file, 'utf8'); } catch {} }
  w.turn.docs.set(file, { before: before && isDocdHtml(before) ? before : null });
}

function endTurn(w, outcome) {
  const t = w.turn;
  w.turn = null;
  if (!t || !savePrompts()) return;
  // A document the agent made with a shell command (no write event) is on screen by now.
  if (w.currentFile && !t.docs.has(w.currentFile)) t.docs.set(w.currentFile, { before: null });
  for (const [file, { before }] of t.docs) recordRun(w, file, before, t, outcome);
}

function recordRun(w, file, before, t, outcome) {
  let now, st;
  try { st = fs.statSync(file); now = fs.readFileSync(file, 'utf8'); } catch { return; }
  if (!isDocdHtml(now)) return;
  if (before != null ? history.hashOf(before) === history.hashOf(now) : st.mtimeMs < t.started - 1000) return;
  const store = snapshots();
  const entry = {
    id: history.newId(), at: new Date().toISOString(), kind: 'prompt',
    text: history.clip([t.text, ...t.steers].join('\n')),
    hash: store.save(now), before: before != null ? store.save(before) : '', outcome,
  };
  // The history as it was before the run: an agent that rewrote the whole file may have
  // dropped the block, and it comes back here.
  const prior = history.read(before ?? now);
  const next = history.write(now, [...prior, entry]);
  if (next === now) return;
  try { writeAtomic(file, next); } catch (e) { return toast(w, `Couldn't save the prompt in the document: ${e.message}`, 'error'); }
  w.agent?.noteChange(`DOCD saved the user's last prompt in the <template id="docd-prompts"> block in the <head> of ${displayName(file)}, so the file changed on disk in that block only; the content is as you left it. Keep that block as it is.`);
}

function sendPrompts(w) {
  if (!w?.win) return;
  const saving = savePrompts();
  if (!w.currentFile || !w.isDocd) return send(w, 'prompts', { doc: !!w.currentFile, docd: false, saving, rows: [], start: null });
  let html;
  try { html = fs.readFileSync(w.currentFile, 'utf8'); } catch { return; }
  const { start, rows } = history.rows(history.read(html), history.hashOf(html), snapshots());
  send(w, 'prompts', { doc: true, docd: true, saving, start, rows });
}

// Put the document back as it was after prompt `id` ('start': before the first one). The
// history stays whole: rows after it are dimmed, and a "Reverted to #N" row is added.
function revertToPrompt(w, id) {
  if (!w?.currentFile || typeof id !== 'string') return;
  const file = w.currentFile;
  let now;
  try { now = fs.readFileSync(file, 'utf8'); } catch (e) { return toast(w, `Can't read the document: ${e.message}`, 'error'); }
  const entries = history.read(now);
  const prompts = entries.filter((e) => e.kind === 'prompt');
  let target, label;
  if (id === 'start') { target = prompts[0]?.before; label = 'the start'; }
  else {
    const i = prompts.findIndex((e) => e.id === id);
    target = prompts[i]?.hash; label = `#${i + 1}`;
  }
  const store = snapshots();
  const snap = target && store.load(target);
  if (!snap) return toast(w, 'That version isn\'t stored on this computer, so the document can\'t go back to it.', 'error');
  if (history.hashOf(now) === target) return toast(w, `The document is already at ${label}.`);
  store.save(now); // the state left behind can be reverted to (or undone back to) too
  const list = savePrompts()
    ? [...entries, { id: history.newId(), at: new Date().toISOString(), kind: 'revert', to: id, hash: target, text: `Reverted to ${label}` }]
    : entries;
  const next = history.write(snap, list);
  try { writeAtomic(file, next); } catch (e) { return toast(w, `Couldn't save the document: ${e.message}`, 'error'); }
  pushUndo(w, {
    file, before: now, after: next, what: 'Revert', since: 'the revert',
    undone: 'Undid the revert.',
    note: `The user undid their revert of ${displayName(file)}: the document is back as it was before it. The file changed on disk; re-read it before editing.`,
  });
  toast(w, `Reverted the document to ${label === 'the start' ? 'before the first prompt' : `prompt ${label}`}.`, 'info', { undo: true });
  w.agent?.noteChange(`The user reverted ${displayName(file)} in DOCD to how it was ${label === 'the start' ? 'before the first prompt in its history' : `after prompt ${label} in its history`}. Sections and their content may all differ from what you saw: re-read the file before editing, and don't rely on file text from earlier in this conversation.`);
}

function removePromptHistory(w) {
  if (!w?.currentFile) return;
  const file = w.currentFile;
  let now;
  try { now = fs.readFileSync(file, 'utf8'); } catch (e) { return toast(w, `Can't read the document: ${e.message}`, 'error'); }
  if (!history.read(now).length && history.strip(now) === now) return toast(w, 'This document has no prompt history.');
  const next = history.write(now, []);
  try { writeAtomic(file, next); } catch (e) { return toast(w, `Couldn't save the document: ${e.message}`, 'error'); }
  pushUndo(w, {
    file, before: now, after: next, what: 'Remove Prompt History', since: 'the history was removed',
    undone: 'Put the prompt history back.',
  });
  toast(w, 'Removed the prompt history from this document.', 'info', { undo: true });
}

// ---------------------------------------------------------------- model sign-in (pi)

// The sign-in panel in the agent pane. pending: the terminal size to start pi with once
// signed in; null when opened from the menu (sign in only).
function showLogin(w, status, pending = null) {
  w.pendingAgent = pending;
  send(w, 'login-show', { providers: status?.providers || {}, starting: !!pending });
}

async function openLoginFromMenu(w) {
  if (!w) return;
  const st = await piLogin.piStatus();
  if (w.win) showLogin(w, st, w.agent?.alive ? null : w.pendingAgent);
}

function beginLogin(w, { provider, method, key } = {}) {
  const p = piLogin.PROVIDERS[provider];
  if (!p || !p.methods.includes(method) || (method === 'api_key' && (typeof key !== 'string' || !key.trim()))) return;
  w.login?.cancel();
  const session = piLogin.startLogin({ provider, method, key: key?.trim() }, (e) => {
    if (w.login !== session) return;
    if (e.type === 'auth_url' && /^https:\/\//i.test(e.url || '')) { w.loginUrl = e.url; shell.openExternal(e.url); }
    if (e.type === 'device_code' && /^https:\/\//i.test(e.verificationUri || '')) shell.openExternal(e.verificationUri);
    if (e.type === 'done' || e.type === 'error') { w.login = null; w.loginUrl = null; }
    send(w, 'login-event', e);
    if (e.type !== 'done') return;
    send(w, 'login-hide', { signedIn: p.name });
    if (w.pendingAgent) { const size = w.pendingAgent; w.pendingAgent = null; startAgent(w, size); }
    else if (w.agent?.alive) toast(w, `Signed in to ${p.name}. Restart the agent to use it.`);
    else toast(w, `Signed in to ${p.name}.`);
  });
  w.login = session;
}

// ---------------------------------------------------------------- menu

function confirmEndSession(w, verb, count = 1) {
  const choice = dialog.showMessageBoxSync(w.win, {
    type: 'question', buttons: [`End ${count > 1 ? 'Sessions' : 'Session'} and ${verb}`, 'Cancel'], defaultId: 1, cancelId: 1,
    message: count > 1 ? `${count} agent sessions are still running.` : 'An agent session is still running.',
    detail: `${verb === 'Quit' ? 'Quitting' : 'Closing the window'} ends ${count > 1 ? 'them' : 'it'}. Edits already saved stay in the file.`,
  });
  return choice === 0;
}

function confirmQuit() {
  const busy = [...windows].filter((w) => w.agent?.alive && w.win);
  if (busy.length) {
    const w = busy.includes(current()) ? current() : busy[0];
    focusWindow(w);
    if (!confirmEndSession(w, 'Quit', busy.length)) return;
  }
  app.quit();
}

// ---------------------------------------------------------------- updates

// A check shortly after launch and every six hours (packaged builds, or with
// DOCD_UPDATE_FEED set), and on demand from the menu. See lib/updates.js.
const UPDATE_FIRST_CHECK_MS = 8000;
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
let update = null;               // { version, page, download } of a newer release
let updateHidden = false;        // Later / Download / Skip pressed for this one
let updateChecking = false;
let updateTimer = null;
const autoUpdateChecks = () => readSettings().checkUpdates !== false;
const canCheckUpdates = () => app.isPackaged || !!process.env.DOCD_UPDATE_FEED;

function sendUpdate(w) {
  send(w, 'update', update && !updateHidden ? { version: update.version, current: app.getVersion() } : null);
}
function broadcastUpdate() { for (const w of windows) sendUpdate(w); }

async function checkForUpdates({ manual = false } = {}) {
  if (updateChecking) return;
  updateChecking = true;
  const here = app.getVersion();
  try {
    const latest = await updates.fetchLatest(here);
    if (!updates.isNewer(latest.version, here)) {
      update = null;
      if (manual) toast(current(), `DOCD ${here} is the latest version.`);
    } else if (manual || readSettings().skippedVersion !== latest.version) {
      if (manual || latest.version !== update?.version) updateHidden = false;
      update = latest;
    }
    broadcastUpdate();
  } catch (e) {
    if (manual) toast(current(), `Couldn't check for updates: ${e.message}`, 'error');
    else console.error('update check:', e.message);
  } finally {
    updateChecking = false;
  }
}

function scheduleUpdateChecks() {
  clearInterval(updateTimer);
  updateTimer = null;
  if (!canCheckUpdates() || !autoUpdateChecks()) return;
  setTimeout(() => { if (autoUpdateChecks()) checkForUpdates(); }, UPDATE_FIRST_CHECK_MS);
  updateTimer = setInterval(() => checkForUpdates(), UPDATE_INTERVAL_MS);
}

function toggleAutoUpdateChecks() {
  writeSettings({ checkUpdates: !autoUpdateChecks() });
  scheduleUpdateChecks();
  buildMenu();
}

function updateAction(action) {
  if (!update) return;
  if (action === 'download' && updates.isReleaseUrl(update.download)) shell.openExternal(update.download);
  else if (action === 'notes' && updates.isReleaseUrl(update.page)) { shell.openExternal(update.page); return; }
  else if (action === 'skip') writeSettings({ skippedVersion: update.version });
  else if (action !== 'later') return;
  updateHidden = true;
  broadcastUpdate();
}

function buildMenu() {
  const w = current();
  const hasFile = !!w?.currentFile;
  const isMac = process.platform === 'darwin';
  lastMenuKey = w ? menuKey(w) : '';
  // Menu clicks act on the window in front at the time of the click.
  const on = (fn) => () => fn(current());
  const updateMenuItems = [
    { label: 'Check for Updates…', click: () => checkForUpdates({ manual: true }) },
    { label: 'Check for Updates Automatically', type: 'checkbox', checked: autoUpdateChecks(), click: toggleAutoUpdateChecks },
  ];

  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        ...updateMenuItems,
        { type: 'separator' }, { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
        { label: `Quit ${app.name}`, accelerator: 'Cmd+Q', click: confirmQuit },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => { const c = current() || createWindow(); showOpenDialog(c); } },
        ...(isMac ? [{ role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] }] : []),
        { label: 'Close Document', accelerator: 'CmdOrCtrl+W', enabled: hasFile, click: on(closeFile) },
        { type: 'separator' },
        { label: 'Export as PDF…', accelerator: 'CmdOrCtrl+E', enabled: hasFile, click: on(exportPdf) },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', enabled: hasFile, click: on(printDoc) },
        { label: 'Reveal in Finder', enabled: hasFile, click: on((c) => c?.currentFile && shell.showItemInFolder(c.currentFile)) },
        { label: 'Remove Prompt History', enabled: hasFile, click: on(removePromptHistory) },
        { type: 'separator' },
        isMac ? { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' } : { label: 'Quit', click: confirmQuit },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: `Undo ${w?.undoStack.at(-1)?.what || ''}`.trim(), accelerator: 'CmdOrCtrl+Z', enabled: !!w?.undoStack.length, click: on(undoLast) },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Next Section', accelerator: 'Alt+CmdOrCtrl+Down', enabled: hasFile, click: on((c) => navigate(c, 'next')) },
        { label: 'Previous Section', accelerator: 'Alt+CmdOrCtrl+Up', enabled: hasFile, click: on((c) => navigate(c, 'prev')) },
        { label: 'Top of Document', enabled: hasFile, click: on((c) => navigate(c, 'top')) },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Sidebar', accelerator: 'CmdOrCtrl+Alt+S', click: on((c) => send(c, 'toggle', 'drawer')) },
        { label: 'Outline', click: on((c) => send(c, 'toggle', 'outline')) },
        { label: 'Prompt History', click: on((c) => send(c, 'toggle', 'prompts')) },
        { label: 'Agent Terminal', accelerator: 'CmdOrCtrl+J', click: on((c) => send(c, 'toggle', 'agent')) },
        { label: 'Save Prompts in Documents', type: 'checkbox', checked: savePrompts(), click: toggleSavePrompts },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', enabled: hasFile, click: on((c) => setZoom(c, 'in')) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', visible: false, acceleratorWorksWhenHidden: true, enabled: hasFile, click: on((c) => setZoom(c, 'in')) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', enabled: hasFile, click: on((c) => setZoom(c, 'out')) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', enabled: hasFile, click: on((c) => setZoom(c, 'reset')) },
        { type: 'separator' },
        {
          label: 'Appearance',
          submenu: [
            { label: 'System', type: 'radio', checked: appearance() === 'system', click: () => setAppearance('system') },
            { label: 'Light', type: 'radio', checked: appearance() === 'light', click: () => setAppearance('light') },
            { label: 'Dark', type: 'radio', checked: appearance() === 'dark', click: () => setAppearance('dark') },
          ],
        },
        {
          label: 'Agent',
          submenu: [
            { label: 'Pi (built in)', type: 'radio', checked: agentKind() === 'pi', click: () => setAgentKind('pi') },
            { label: 'Claude Code', type: 'radio', checked: agentKind() === 'claude', click: () => setAgentKind('claude') },
            // Its plugin's hooks are sh commands.
            ...(process.platform === 'win32' ? [] : [
              { label: 'Antigravity CLI', type: 'radio', checked: agentKind() === 'agy', click: () => setAgentKind('agy') },
            ]),
            { type: 'separator' },
            { label: 'Sign In to a Model for Pi…', click: on(openLoginFromMenu) },
            ...(process.platform === 'win32' ? [] : [
              { label: 'Remove DOCD Plugin from Antigravity CLI', enabled: agyPluginState() !== 'missing', click: () => removeAgyPlugin() },
            ]),
          ],
        },
        { type: 'separator' },
        { label: 'Reload Document', accelerator: 'CmdOrCtrl+R', enabled: hasFile, click: on(reloadFromDisk) },
        { label: 'Developer Tools (Document)', accelerator: 'Alt+CmdOrCtrl+I', enabled: hasFile, click: on((c) => c?.docView?.webContents.toggleDevTools()) },
        { label: 'Developer Tools (App)', click: on((c) => c?.win?.webContents.toggleDevTools()) },
      ],
    },
    { role: 'windowMenu' },
    ...(isMac ? [] : [{ role: 'help', submenu: updateMenuItems }]),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- IPC

// Every message is handled by the window it came from (its app UI, document view or toast).
const handle = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
  const w = fromSender(e);
  if (w?.win) fn(w, ...args);
});
// Messages only the document view may send.
const handleDoc = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
  const w = fromSender(e);
  if (w?.win && w.docView && e.sender === w.docView.webContents) fn(w, ...args);
});

const nextArg = (n) => (Number.isInteger(n) && n >= 1 ? n : null);

handle('open-dialog', (w) => showOpenDialog(w));
handle('nav', (w, t) => { if (Number.isInteger(t) || ['next', 'prev', 'top'].includes(t)) navigate(w, t); });
handle('export-pdf', (w) => exportPdf(w));
handle('export-menu', (w, { x, y } = {}) => popupExportMenu(w, x, y));
handle('stage-rect', (w, r) => {
  if (r && [r.x, r.y, r.width, r.height].every(Number.isFinite)) { w.stageRect = r; layout(w); }
});
handle('drawer', (w, open) => { w.drawerOpen = !!open; });
// From the app chrome: next is the heading the section ends before (an outline item's), or
// undefined for the section on screen.
handle('drop-paths', (w, { paths, next } = {}) => {
  if (Array.isArray(paths)) handleDrop(w, paths.filter((p) => typeof p === 'string' && p), next === undefined ? undefined : nextArg(next));
});
handleDoc('doc-drop', (w, paths, next) => {
  if (Array.isArray(paths)) handleDrop(w, paths.filter((p) => typeof p === 'string' && p), nextArg(next));
});
handleDoc('doc-outline', (w, items) => setOutline(w, items));
handleDoc('doc-pos', (w, pos) => setPosition(w, pos));
handleDoc('doc-scroll', (w, y) => { if (Number.isFinite(y)) w.scrollY = y; });
handle('agent-start', (w, size) => startAgent(w, size || {}));
handle('agent-stop', (w) => w.agent?.stop());
handle('agent-restart', (w, size) => {
  if (w.agent?.alive) { w.restartAgent = size || {}; w.agent.stop(); } else startAgent(w, size || {});
});
handle('login-start', (w, req) => beginLogin(w, req || {}));
handle('login-answer', (w, { id, value } = {}) => { if (typeof id === 'string' && typeof value === 'string') w.login?.answer(id, value); });
handle('login-cancel', (w) => { w.login?.cancel(); w.login = null; w.loginUrl = null; });
handle('login-open-url', (w) => { if (w.login && w.loginUrl) shell.openExternal(w.loginUrl); });
handle('login-use-claude', (w) => {
  w.login?.cancel(); w.login = null;
  setAgentKind('claude');
  send(w, 'login-hide', {});
  const size = w.pendingAgent; w.pendingAgent = null;
  if (size) startAgent(w, size);
});
handle('open-link', (_w, url) => {
  // Only the pages the sign-in panel links to.
  if (url === 'https://console.anthropic.com/settings/keys') shell.openExternal(url);
});
handle('update-action', (_w, action) => updateAction(action));
handle('move-section', (w, req) => moveSectionInDoc(w, req || {}));
handle('delete-section', (w, req) => deleteSectionFromDoc(w, req || {}));
handle('revert-prompt', (w, id) => revertToPrompt(w, id));
handle('pty-input', (w, data) => { if (typeof data === 'string') w.agent?.write(data); });
handle('pty-resize', (w, { cols, rows } = {}) => w.agent?.resize(cols, rows));
handle('focus-doc', (w) => w.docView?.webContents.focus());
handle('toast-size', (w, { width, height } = {}) => {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0 && n < 4000)) return;
  w.toast.size = { width: Math.ceil(width), height: Math.ceil(height) };
  placeToast(w);
  w.toastView?.webContents.send('toast-placed');
});
handle('toast-hidden', (w) => { w.toast.shown = false; placeToast(w); giveBackFocus(w); });
handle('toast-action', (w, name) => {
  if (name === 'undo') { giveBackFocus(w); undoLast(w); }
  else if (name === 'reveal') { giveBackFocus(w); if (w.toastReveal) shell.showItemInFolder(w.toastReveal); }
  else if (name === 'close') giveBackFocus(w);
});
// The app chrome (terminal, sign-in panel) takes keyboard focus back from the document view.
handle('focus-ui', (w) => w.win.webContents.focus());

// ---------------------------------------------------------------- app lifecycle

// Files opened from Finder / "Open With" / dock drop (macOS).
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (app.isReady() && windows.size) openAnywhere(file);
  else if (app.isReady()) createWindow(path.resolve(file));
  else pendingFile = file;
});

// File given on the command line: `bin/docd doc.docd.html` or `npm start -- doc.docd.html`.
// Relative paths are resolved against the folder the command was typed in (npm runs
// scripts from the repo, so use INIT_CWD).
function fileFromArgs(argv, cwd) {
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || !/\.html?$/i.test(a)) continue;
    const p = path.resolve(cwd, a);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
const argFile = fileFromArgs(process.argv, process.env.INIT_CWD || process.cwd());
if (argFile) pendingFile = argFile;

// `npm start` keeps its own settings and single-instance lock, so it can run next to
// an installed DOCD.app.
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'DOCD Dev'));

// One app at a time: running the command again opens the file in the existing app.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv, cwd) => {
  const f = fileFromArgs(argv, cwd);
  if (!windows.size) return createWindow(f);
  if (f) return openAnywhere(f);
  focusWindow(current());
});

app.whenReady().then(() => {
  if (!gotLock) return;
  // Packaged builds get the icon from build/icon.icns; `npm start` would show Electron's.
  if (!app.isPackaged && process.platform === 'darwin') {
    try { app.dock.setIcon(path.join(__dirname, 'build', 'icon.png')); } catch {}
  }
  appSocket = startAppSocket(app.getPath('userData'), {
    open(session, doc) {
      const w = sessionWindow(session);
      if (!w) throw new Error('No DOCD window belongs to this agent: run it from the agent terminal in DOCD.');
      if (!isDocFile(doc)) throw new Error(`${doc} is not a DOCD document (no <meta name="docd">).`);
      return { ok: true, message: agentShowsDoc(w, doc) };
    },
    used(session, doc) { const w = sessionWindow(session); if (w) agentUsedDoc(w, doc); },
    endCheck(session) { const w = sessionWindow(session); return w ? endCheck(w) : null; },
  });
  nativeTheme.themeSource = appearance();
  nativeTheme.on('updated', () => { for (const w of windows) applyAppearance(w); });
  buildMenu();
  createWindow(pendingFile ? path.resolve(pendingFile) : null);
  pendingFile = null;
  scheduleUpdateChecks();
  app.on('activate', () => { if (!windows.size) createWindow(); });
});

app.on('before-quit', () => { quitting = true; });

app.on('will-quit', () => {
  appSocket?.close();
  for (const w of windows) if (w.agent) { w.agent.stop(); removeAgentFiles(w.agent); }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
