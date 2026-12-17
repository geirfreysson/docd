// Runs (isolated) inside every loaded document.
//  - Builds the outline from the live page (docs/docd-spec.md §2): h1–h3 and the tables,
//    diagrams, charts and images under them, again whenever the page changes.
//  - Reports which outline item the reader is at as they scroll.
//  - Scrolls to an outline item, or to the next or previous heading, when the app asks.
//  - Catches dropped files (images → this section; .html → open; documents → the agent).
const { ipcRenderer, webUtils } = require('electron');

let items = [];          // [{ el, kind, level, text, id, n }]
let lastSent = '';
let active = -2;

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const stripNumber = (s) => s.replace(/^(figure|fig\.|chart|diagram|table|image)\s*\d+[a-z]?\s*[.:—–-]\s*/i, '');

function headingsOf() {
  return [...document.body.querySelectorAll('h1, h2, h3')].filter((h) => !h.closest('svg'));
}

function build() {
  if (!document.body) return [];
  const out = [];
  const count = { table: 0, diagram: 0, chart: 0, image: 0 };
  let n = 0;
  for (const el of document.body.querySelectorAll('h1, h2, h3, table, figure, svg')) {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'svg' && el.closest('svg')) continue;
    if (/^h[1-3]$/.test(tag)) {
      n++;
      out.push({ el, kind: 'heading', level: +tag[1], text: clean(el.textContent) || '(untitled)', id: el.id || '', n });
      continue;
    }
    if (!el.getClientRects().length) continue;                       // hidden
    if (tag === 'table') {
      if (el.parentElement?.closest('table')) continue;
      const cap = clean(el.querySelector(':scope > caption')?.textContent);
      const head = [...el.querySelectorAll('thead th, tr:first-child th')].slice(0, 3).map((t) => clean(t.textContent)).filter(Boolean).join(' · ');
      count.table++;
      out.push({ el, kind: 'table', text: stripNumber(cap) || head || `Table ${count.table}`, id: el.id || '' });
    } else if (tag === 'figure') {
      if (el.parentElement?.closest('figure')) continue;
      const cls = el.classList;
      const kind = cls.contains('chart') ? 'chart'
        : cls.contains('diagram') ? 'diagram'
        : el.querySelector('svg') ? 'diagram'
        : el.querySelector('img, picture') ? 'image'
        : el.querySelector('canvas') ? 'chart' : null;
      if (!kind) continue;
      count[kind]++;
      const cap = stripNumber(clean(el.querySelector('figcaption')?.textContent));
      const fallback = kind === 'image' ? clean(el.querySelector('img')?.alt) : clean(el.querySelector('svg')?.getAttribute('aria-label'));
      out.push({ el, kind, text: cap || fallback || `${kind[0].toUpperCase()}${kind.slice(1)} ${count[kind]}`, id: el.id || '' });
    } else if (tag === 'svg') {
      if (el.parentElement?.closest('svg, figure')) continue;
      if (el.getBoundingClientRect().width < 200) continue;
      count.diagram++;
      out.push({ el, kind: 'diagram', text: clean(el.getAttribute('aria-label')) || `Diagram ${count.diagram}`, id: el.id || '' });
    }
  }
  return out;
}

function send() {
  items = build();
  const payload = items.map(({ kind, level, text, id, n }) => ({ kind, level, text, id, n }));
  const key = JSON.stringify(payload);
  if (key !== lastSent) {
    lastSent = key;
    ipcRenderer.send('doc-outline', payload);
    active = -2;
  }
  track();
}

// The item the reader is at: the last one whose top is above a line a quarter down the window.
function current() {
  const line = Math.min(160, window.innerHeight * 0.25);
  let i = -1;
  for (let k = 0; k < items.length; k++) {
    if (items[k].el.getBoundingClientRect().top <= line) i = k; else break;
  }
  return i;
}

let trackQueued = false;
function track() {
  if (trackQueued) return;
  trackQueued = true;
  requestAnimationFrame(() => {
    trackQueued = false;
    const i = current();
    let h = null;
    for (let k = i; k >= 0; k--) if (items[k].kind === 'heading') { h = items[k]; break; }
    // At the very end of the page the last items may never reach the line.
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2 && window.scrollY > 0;
    const idx = atEnd && items.length ? Math.max(i, items.length - 1) : i;
    if (idx === active) return;
    active = idx;
    const head = atEnd ? [...items].reverse().find((x) => x.kind === 'heading') || h : h;
    ipcRenderer.send('doc-pos', {
      index: idx,
      heading: head ? { n: head.n, level: head.level, text: head.text, id: head.id } : null,
      headings: items.filter((x) => x.kind === 'heading').length,
    });
  });
}

let scrollTimer = null;
window.addEventListener('scroll', () => {
  track();
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => ipcRenderer.send('doc-scroll', window.scrollY), 250);
}, { passive: true });
window.addEventListener('resize', () => { active = -2; track(); });

let mutTimer = null;
function watch() {
  send();
  new MutationObserver(() => { clearTimeout(mutTimer); mutTimer = setTimeout(send, 120); })
    .observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'id', 'style', 'hidden'] });
  // Fonts and images change positions after load.
  document.fonts?.ready.then(() => { active = -2; track(); });
  window.addEventListener('load', () => { active = -2; track(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
else watch();

// ---------------------------------------------------------------- scrolling for the app

function flash(el) {
  try {
    el.animate([{ backgroundColor: 'rgba(47,127,200,.22)' }, { backgroundColor: 'rgba(47,127,200,0)' }],
      { duration: 1400, easing: 'ease-out' });
  } catch {}
}
function goTo(el, smooth = true) {
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
  flash(el);
}

ipcRenderer.on('scroll-to', (_e, i) => goTo(items[i]?.el));
ipcRenderer.on('scroll-y', (_e, y) => { window.scrollTo(0, y); active = -2; track(); });
ipcRenderer.on('nav', (_e, where) => {
  const hs = items.filter((x) => x.kind === 'heading');
  if (where === 'top') return window.scrollTo({ top: 0, behavior: 'smooth' });
  const line = Math.min(160, window.innerHeight * 0.25) + 2;
  if (where === 'next') goTo(hs.find((h) => h.el.getBoundingClientRect().top > line)?.el);
  else if (where === 'prev') {
    const above = hs.filter((h) => h.el.getBoundingClientRect().top < -2);
    goTo(above.at(-1)?.el || (window.scrollY > 0 ? document.body : null));
  }
});

// ---------------------------------------------------------------- drop

let overlay = null;
let depth = 0;

function showOverlay(on, label = 'Drop to add it to this section') {
  if (on && !overlay) {
    overlay = document.createElement('div');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed', 'inset:10px', 'z-index:2147483647', 'pointer-events:none',
      'border:3px dashed #2f7fc8', 'border-radius:14px', 'background:rgba(47,127,200,.08)',
      'display:flex', 'align-items:center', 'justify-content:center',
      'font:600 18px -apple-system,BlinkMacSystemFont,sans-serif', 'color:#1f4e79',
    ].join(';');
    const pill = document.createElement('span');
    pill.style.cssText = 'background:rgba(255,255,255,.96);padding:10px 18px;border-radius:999px;box-shadow:0 4px 18px rgba(0,0,0,.18)';
    pill.textContent = label;
    overlay.appendChild(pill);
    document.documentElement.appendChild(overlay);
  } else if (!on && overlay) {
    overlay.remove();
    overlay = null;
  }
}

const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  const files = [...(e.dataTransfer.items || [])].filter((i) => i.kind === 'file');
  const docsOnly = files.length && files.every((i) => !/^image\//.test(i.type) && i.type !== 'text/html');
  showOverlay(true, docsOnly ? 'Drop to give it to the agent' : undefined);
}, true);
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();                      // also stops Chromium navigating to the file
  e.dataTransfer.dropEffect = 'copy';
}, true);
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  depth = Math.max(0, depth - 1);
  if (!depth) showOverlay(false);
}, true);
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  depth = 0;
  showOverlay(false);
  const paths = [...e.dataTransfer.files].map((f) => webUtils.getPathForFile(f)).filter(Boolean);
  // The section dropped on ends where the next heading below the drop point starts.
  const next = headingsOf().findIndex((h) => h.getBoundingClientRect().top > e.clientY);
  if (paths.length) ipcRenderer.send('doc-drop', paths, next >= 0 ? next + 1 : null);
}, true);
