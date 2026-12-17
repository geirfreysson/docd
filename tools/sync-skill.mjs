#!/usr/bin/env node
// The bundled skill (agent/plugin/skills/docd-documents) is maintained in this repo. The
// spec, the checker, the document tool and the skeleton have their canonical copies in docs/
// and tools/; this copies them into the skill. Runs before every build (npm run sync-skill).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dst = path.join(root, 'agent', 'plugin', 'skills', 'docd-documents');
const copies = [
  ['docs/docd-spec.md', 'docd-spec.md'],
  ['tools/docd-check.mjs', 'docd-check.mjs'],
  ['tools/docd-doc.mjs', 'docd-doc.mjs'],
  ['tools/doc-skeleton.html', 'doc-skeleton.html'],
];
fs.mkdirSync(dst, { recursive: true });
for (const [from, to] of copies) fs.copyFileSync(path.join(root, from), path.join(dst, to));
console.log(`synced ${copies.map(([, to]) => to).join(', ')} -> ${path.relative(root, dst)}`);
