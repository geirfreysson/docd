#!/usr/bin/env node
// Structural edits to a DOCD document (docs/docd-spec.md), shared by the app (drag to reorder
// and delete in the outline, where dropped images go) and the agent (the skill's copy).
// Dependency-free: it works on the file's text, so everything outside the edited range is
// kept byte for byte.
//
//   node docd-doc.mjs list doc.docd.html
//       The outline: every h1–h3 with its number (N), level and line, and the tables and
//       figures (diagram, chart, image) under it.
//   node docd-doc.mjs move doc.docd.html N --before M | --after M
//       Moves heading N's section (the heading and everything up to the next heading of the
//       same or a higher level) to before or after heading M's section.
//   node docd-doc.mjs delete doc.docd.html N
//       Deletes heading N's section.
//
// A section never crosses a wrapper element: it ends where its parent closes. A move whose
// source and destination aren't in the same parent is refused.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WRAPPERS = 'div|section|article|main|table|figure|ul|ol|dl|aside|details|blockquote|header|footer|nav|form';
const TOKEN = new RegExp(`<(/?)(h[1-3]|${WRAPPERS})\\b[^>]*>`, 'gi');

// The text with everything that can't hold outline headings blanked out (same length, so
// offsets still match): comments, <head>, templates, scripts, styles and SVG.
function mask(html) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  return html
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<head\b[\s\S]*?<\/head\s*>/i, blank)
    .replace(/<(template|script|style|svg|textarea)\b[\s\S]*?<\/\1\s*>/gi, blank);
}

const lineStart = (html, i) => {
  let j = i;
  while (j > 0 && (html[j - 1] === ' ' || html[j - 1] === '\t')) j--;
  return j === 0 || html[j - 1] === '\n' ? j : i;
};

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&middot;/g, '·').replace(/&amp;/g, '&');
const textOf = (s) => decode(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

function parse(html) {
  const m = mask(html);
  const bodyOpen = /<body\b[^>]*>/i.exec(m);
  const bodyStart = bodyOpen ? bodyOpen.index + bodyOpen[0].length : 0;
  let bodyEnd = m.search(/<\/body\s*>/i);
  if (bodyEnd < 0) bodyEnd = m.length;
  const tokens = [];
  TOKEN.lastIndex = bodyStart;
  let t;
  while ((t = TOKEN.exec(m)) && t.index < bodyEnd) {
    const name = t[2].toLowerCase();
    const heading = /^h[1-3]$/.test(name);
    if (heading && t[1]) continue;              // </hN> is not a wrapper
    tokens.push({ at: t.index, len: t[0].length, close: !!t[1], name, heading, level: heading ? +name[1] : 0 });
  }
  const headings = [];
  tokens.forEach((tk, ti) => {
    if (!tk.heading) return;
    const closeRe = new RegExp(`</${tk.name}\\s*>`, 'i');
    const rest = html.slice(tk.at + tk.len);
    const cm = closeRe.exec(rest);
    const inner = cm ? rest.slice(0, cm.index) : '';
    const tag = html.slice(tk.at, tk.at + tk.len);
    headings.push({ n: headings.length + 1, ti, level: tk.level, at: tk.at, text: textOf(inner), id: tag.match(/\bid\s*=\s*["']([^"']*)["']/i)?.[1] || '' });
  });
  // Each heading's section: up to the next heading of the same or a higher level at the same
  // depth, or to where the heading's parent closes, or to </body>.
  for (const h of headings) {
    let depth = 0, end = bodyEnd;
    for (let k = h.ti + 1; k < tokens.length; k++) {
      const tk = tokens[k];
      if (tk.heading) { if (depth === 0 && tk.level <= h.level) { end = tk.at; break; } continue; }
      depth += tk.close ? -1 : 1;
      if (depth < 0) { end = tk.at; break; }
    }
    h.start = lineStart(html, h.at);
    h.end = lineStart(html, end);
  }
  return { masked: m, tokens, headings, bodyStart, bodyEnd };
}

// Wrapper tags in [a, b) open and close in order (never below zero, back to zero at the end).
function balanced(masked, a, b) {
  let depth = 0;
  const re = new RegExp(`<(/?)(?:${WRAPPERS})\\b[^>]*>`, 'gi');
  re.lastIndex = a;
  let t;
  while ((t = re.exec(masked)) && t.index < b) {
    depth += t[1] ? -1 : 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

export function listHeadings(html) {
  return parse(html).headings.map(({ n, level, text, id, start, end }) => ({ n, level, text, id, start, end }));
}

const get = (p, n) => {
  const h = p.headings[n - 1];
  if (!h) throw new Error(`No heading ${n}: the document has ${p.headings.length} (h1–h3).`);
  return h;
};
const quote = (h) => `“${h.text.length > 60 ? `${h.text.slice(0, 59)}…` : h.text}”`;

// Moves heading `from`'s section to before or after heading `target`'s section.
export function moveSection(html, from, target, where = 'before') {
  const p = parse(html);
  const a = get(p, from), b = get(p, target);
  if (where !== 'before' && where !== 'after') throw new Error('where must be before or after');
  const at = where === 'before' ? b.start : b.end;
  if (at >= a.start && at <= a.end) {
    if (b.n !== a.n && (b.start >= a.start && b.end <= a.end)) throw new Error(`Heading ${target} is inside the section being moved.`);
    return { html, title: a.text, message: 'Nothing to move: it is already there.', unchanged: true };
  }
  const [lo, hi] = at < a.start ? [at, a.start] : [a.end, at];
  if (!balanced(p.masked, lo, hi) || !balanced(p.masked, a.start, a.end)) {
    throw new Error(`Can't move ${quote(a)} there: it would cross the edge of a wrapper element (a <div>, <section>…). Ask the agent to move it.`);
  }
  let block = html.slice(a.start, a.end);
  if (!block.endsWith('\n')) block += '\n';
  let out;
  if (at < a.start) out = html.slice(0, at) + block + html.slice(at, a.start) + html.slice(a.end);
  else out = html.slice(0, a.start) + html.slice(a.end, at) + block + html.slice(at);
  return { html: out, title: a.text, message: `Moved ${quote(a)} ${where} ${quote(b)}.` };
}

export function deleteSection(html, n) {
  const p = parse(html);
  const h = get(p, n);
  if (!balanced(p.masked, h.start, h.end)) throw new Error(`Can't delete ${quote(h)}: its section isn't self-contained.`);
  return { html: html.slice(0, h.start) + html.slice(h.end), title: h.text, message: `Deleted ${quote(h)}.` };
}

// Where new content for the section before heading `next` goes (the end of that section):
// the start of heading `next`, or with no `next` (null, or past the last heading), the end of
// the last section, else just before </body>. Returns a text offset.
export function insertPoint(html, next) {
  const p = parse(html);
  if (Number.isInteger(next) && next >= 1 && next <= p.headings.length) return p.headings[next - 1].start;
  // The last section ends where its parent closes (inside a <main> wrapper, say) or at </body>.
  if (p.headings.length) return p.headings.at(-1).end;
  return lineStart(html, p.bodyEnd);
}

// After an edit by the app: the same headings, in any order, and the body still balanced.
export function verify(before, after, name = 'document') {
  const a = listHeadings(before).map((h) => `${h.level}:${h.text}`).sort();
  const b = listHeadings(after).map((h) => `${h.level}:${h.text}`).sort();
  if (b.length > a.length || b.some((x) => !a.includes(x))) throw new Error(`${path.basename(name)}: the edit changed headings it shouldn't have; nothing was saved.`);
  const p = parse(after);
  if (!balanced(p.masked, p.bodyStart, p.bodyEnd)) throw new Error(`${path.basename(name)}: the edit would unbalance the document; nothing was saved.`);
  return true;
}

// Tables and figures, for `list` (the app's outline is built from the live page instead).
function objects(html) {
  const m = mask(html);
  const out = [];
  const re = /<(table|figure)\b[^>]*>/gi;
  let t;
  while ((t = re.exec(m))) {
    const tag = html.slice(t.index, t.index + t[0].length);
    const cls = tag.match(/\bclass\s*=\s*["']([^"']*)["']/i)?.[1] || '';
    let kind = t[1].toLowerCase();
    const rest = html.slice(t.index, t.index + 200000);
    const close = rest.search(new RegExp(`</${kind}\\s*>`, 'i'));
    const inner = close > 0 ? rest.slice(0, close) : '';
    let label = '';
    if (kind === 'table') label = textOf(inner.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i)?.[1] || '');
    else {
      kind = /\bchart\b/.test(cls) ? 'chart' : /\bdiagram\b/.test(cls) || /<svg\b/i.test(inner) ? 'diagram' : /<img\b/i.test(inner) ? 'image' : 'figure';
      label = textOf(inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1] || '');
    }
    out.push({ at: t.index, kind, label });
  }
  return out;
}

const lineOf = (html, i) => html.slice(0, i).split('\n').length;

export function listText(html) {
  const hs = listHeadings(html);
  const objs = objects(html);
  const lines = [];
  const pre = objs.filter((o) => !hs.length || o.at < hs[0].start);
  for (const o of pre) lines.push(`      ${o.kind.padEnd(8)} ${o.label || '(no caption)'}  [line ${lineOf(html, o.at)}]`);
  hs.forEach((h, i) => {
    lines.push(`${String(h.n).padStart(3)}  ${'  '.repeat(h.level - 1)}h${h.level} ${h.text}${h.id ? `  #${h.id}` : ''}  [line ${lineOf(html, h.start)}]`);
    const next = hs[i + 1]?.start ?? Infinity;
    for (const o of objs) if (o.at > h.start && o.at < next) lines.push(`     ${'  '.repeat(h.level)}${o.kind} ${o.label || '(no caption)'}  [line ${lineOf(html, o.at)}]`);
  });
  if (!hs.length) lines.push('(no h1–h3 headings)');
  return lines.join('\n');
}

// ---------------------------------------------------------------- CLI

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, file, ...rest] = process.argv.slice(2);
  const usage = () => {
    console.error('usage: node docd-doc.mjs list <doc>\n       node docd-doc.mjs move <doc> N --before M|--after M\n       node docd-doc.mjs delete <doc> N');
    process.exit(2);
  };
  if (!cmd || !file) usage();
  let html;
  try { html = fs.readFileSync(file, 'utf8'); } catch (e) { console.error(e.message); process.exit(1); }
  try {
    if (cmd === 'list') { console.log(listText(html)); process.exit(0); }
    let res;
    if (cmd === 'move') {
      const n = +rest[0], where = rest[1] === '--before' ? 'before' : rest[1] === '--after' ? 'after' : null, m = +rest[2];
      if (!Number.isInteger(n) || !Number.isInteger(m) || !where) usage();
      res = moveSection(html, n, m, where);
    } else if (cmd === 'delete') {
      const n = +rest[0];
      if (!Number.isInteger(n)) usage();
      res = deleteSection(html, n);
    } else usage();
    if (!res.unchanged) {
      verify(html, res.html, file);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, res.html);
      fs.renameSync(tmp, file);
    }
    console.log(res.message);
    console.log('Heading numbers have changed; run `list` again before the next move.');
  } catch (e) { console.error(e.message); process.exit(1); }
}
