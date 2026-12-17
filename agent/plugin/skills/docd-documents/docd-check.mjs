#!/usr/bin/env node
// Checks a DOCD document against docs/docd-spec.md.
//   node docd-check.mjs doc.docd.html [more.docd.html …]
// Prints PASS / FAIL (a MUST rule) / WARN (a SHOULD rule) lines and exits 1 on any FAIL.
// Dependency-free; the app and the skill carry copies (tools/sync-skill.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const strip = (html, re) => html.replace(re, (s) => s.replace(/[^\n]/g, ' '));

export function checkHtml(html, { name = 'document' } = {}) {
  const results = [];
  const must = (ok, msg) => results.push({ ok: !!ok, level: 'MUST', msg });
  const should = (ok, msg) => results.push({ ok: !!ok, level: 'SHOULD', msg });

  const noComments = strip(html, /<!--[\s\S]*?-->/g);
  const head = noComments.match(/<head\b[\s\S]*?<\/head\s*>/i)?.[0] || '';
  const body = strip(noComments, /<head\b[\s\S]*?<\/head\s*>/i).replace(/<template\b[\s\S]*?<\/template\s*>/gi, '');

  must(/^\s*<!doctype html>/i.test(html), 'starts with <!doctype html>');
  must(/<meta\s[^>]*name=["']docd["']/i.test(head), 'has <meta name="docd" content="1"> in <head>');
  must(/<meta\s[^>]*charset=["']?utf-8/i.test(head), 'declares <meta charset="utf-8">');
  must(/<title>[^<]*\S[^<]*<\/title>/i.test(head), 'has a non-empty <title>');
  must(!/<script\b/i.test(noComments), 'has no <script> (documents are script-free)');
  must(!/\son[a-z]+\s*=\s*["']/i.test(body.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '')), 'has no inline event handlers (onclick=…)');
  const external = [...noComments.matchAll(/<(img|link|iframe|video|audio|source|object|embed)\b[^>]*\b(src|href)\s*=\s*["']\s*(https?:|\/\/)/gi)];
  must(!external.length, `loads nothing over the network (single self-contained file)${external.length ? `: ${external.length} external <${external[0][1]}>` : ''}`);
  must(!/@import\s+url\(\s*["']?https?:/i.test(noComments), 'imports no remote CSS');
  must(/@page\b/.test(head), 'has an @page rule (page size and margins come from the CSS)');

  // Ids are page-global: SVG markers and gradients included.
  const ids = [...noComments.matchAll(/\sid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  const dupIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  must(!dupIds.length, `ids are unique (SVG marker ids too)${dupIds.length ? `: duplicated ${dupIds.slice(0, 8).map((d) => `#${d}`).join(', ')}` : ''}`);

  // SVG <style> rules are page-global too: two figures defining the same class restyle each other.
  const svgs = [...noComments.matchAll(/<svg\b[\s\S]*?<\/svg\s*>/gi)].map((m) => m[0]);
  const owner = new Map();
  const clashes = new Set();
  svgs.forEach((svg, i) => {
    for (const st of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
      for (const c of st[1].matchAll(/\.([A-Za-z_][\w-]*)\s*[{,:\s]/g)) {
        if (owner.has(c[1]) && owner.get(c[1]) !== i) clashes.add(c[1]);
        else owner.set(c[1], i);
      }
    }
  });
  must(!clashes.size, `each SVG's <style> classes are its own (give every figure its own prefix)${clashes.size ? `: shared ${[...clashes].slice(0, 8).map((c) => `.${c}`).join(', ')}` : ''}`);
  should(svgs.every((s) => /\bviewBox\s*=/.test(s.slice(0, s.indexOf('>') + 1))), 'every <svg> has a viewBox (it scales with the text column)');

  // Headings: the outline is built from h1–h3.
  const hs = [...body.matchAll(/<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1\s*>/gi)].map((m) => ({ level: +m[1], attrs: m[2], text: m[3].replace(/<[^>]*>/g, '').trim() }));
  const h1 = hs.filter((h) => h.level === 1).length;
  must(h1 >= 1, 'has an <h1> (the title)');
  should(h1 <= 1, `has one <h1>${h1 > 1 ? ` (found ${h1}; sections are <h2>)` : ''}`);
  must(hs.every((h) => h.text), 'no empty headings');
  let skipped = null;
  for (let i = 1; i < hs.length; i++) if (hs[i].level > hs[i - 1].level + 1 && !skipped) skipped = hs[i];
  should(!skipped, `heading levels don't skip${skipped ? ` (h${skipped.level} "${skipped.text.slice(0, 40)}" follows a higher level by more than one)` : ''}`);
  const noId = hs.filter((h) => h.level <= 3 && !/\bid\s*=/.test(h.attrs));
  should(!noId.length, `h1–h3 have ids (links, the contents list and the agent's notes use them)${noId.length ? `: ${noId.length} without` : ''}`);

  // Figures and tables: the outline lists them by caption.
  const figures = [...body.matchAll(/<figure\b([^>]*)>([\s\S]*?)<\/figure\s*>/gi)];
  const noCap = figures.filter((f) => !/<figcaption\b/i.test(f[2]));
  should(!noCap.length, `every <figure> has a <figcaption>${noCap.length ? ` (${noCap.length} without)` : ''}`);
  const svgFigs = figures.filter((f) => /<svg\b/i.test(f[2]));
  const unkind = svgFigs.filter((f) => !/\bclass\s*=\s*["'][^"']*\b(diagram|chart)\b/i.test(f[1]));
  should(!unkind.length, `SVG figures say what they are: class="diagram" or class="chart"${unkind.length ? ` (${unkind.length} without)` : ''}`);
  const tables = [...body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi)];
  should(tables.every((t) => /<thead\b|<th\b/i.test(t[1])), 'every table has a header row');
  const unnamed = tables.filter((t) => !/<caption\b/i.test(t[1])).length;
  should(!unnamed, `every table has a <caption> (its name in the outline)${unnamed ? ` (${unnamed} without)` : ''}`);
  should(html.length < 25 * 1048576, `is under 25 MB (${(html.length / 1048576).toFixed(1)} MB)`);

  return { name, results };
}

function report({ name, results }) {
  let fails = 0;
  console.log(path.basename(name));
  for (const r of results) {
    const tag = r.ok ? 'PASS' : r.level === 'MUST' ? 'FAIL' : 'WARN';
    if (tag === 'FAIL') fails++;
    console.log(`  ${tag} ${r.msg}`);
  }
  const warns = results.filter((r) => !r.ok && r.level === 'SHOULD').length;
  console.log(`  ${fails ? `${fails} failure${fails > 1 ? 's' : ''}` : 'OK'}${warns ? `, ${warns} warning${warns > 1 ? 's' : ''}` : ''}`);
  return fails;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('usage: node docd-check.mjs <doc.docd.html> […]'); process.exit(2); }
  let fails = 0;
  for (const f of files) {
    let html;
    try { html = fs.readFileSync(f, 'utf8'); } catch (e) { console.error(`${f}: ${e.message}`); fails++; continue; }
    fails += report(checkHtml(html, { name: f }));
  }
  process.exit(fails ? 1 : 0);
}
