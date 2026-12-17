// Insert dropped images into a DOCD document.
//
// Images are embedded as data: URIs (documents are single files), in a <figure> with a
// caption, at the end of the section they were dropped on. The URI sits on a line of its own
// so agents can edit around it without reading it.

const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');

const IMAGE = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.heic': 'image/heic', '.heif': 'image/heic', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.bmp': 'image/bmp',
};
const VIDEO = ['.mp4', '.m4v', '.mov', '.webm', '.ogv'];

const MAX_IMAGE_EDGE = 2400;   // plenty for a full-width figure on A4 at print resolution

const MEDIA_CSS = `<style id="docd-media">
    /* Added by DOCD for dropped images. Keep the docd-media class on these figures. */
    .docd-media { margin: 1.1em 0 1.4em; page-break-inside: avoid; }
    .docd-media > img { display: block; max-width: 100%; max-height: 190mm; width: auto; height: auto; margin: 0 auto; }
  </style>`;

const kindOf = (file) => {
  const ext = path.extname(file).toLowerCase();
  if (IMAGE[ext]) return 'image';
  if (VIDEO.includes(ext)) return 'video';
  return null;
};

// macOS: decode formats Chromium can't (HEIC from iPhones) with the built-in sips tool.
function viaSips(file) {
  const os = require('os');
  const { execFileSync } = require('child_process');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'docd-')), 'image.jpg');
  try {
    execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', file, '--out', tmp], { stdio: 'ignore', timeout: 30000 });
    return nativeImage.createFromPath(tmp);
  } catch { return null; } finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
}

// Returns { mime, data: Buffer, note } for an image, re-encoded where useful.
function encodeImage(file) {
  const ext = path.extname(file).toLowerCase();
  const raw = fs.readFileSync(file);
  if (['.gif', '.svg', '.webp', '.avif'].includes(ext)) return { mime: IMAGE[ext], data: raw };

  let img = nativeImage.createFromPath(file);
  if (img.isEmpty() && process.platform === 'darwin') img = viaSips(file) || img;   // HEIC, some TIFFs
  if (img.isEmpty()) {
    if (['.png', '.jpg', '.jpeg'].includes(ext)) return { mime: IMAGE[ext], data: raw };
    throw new Error(`Can't read ${path.basename(file)} as an image.`);
  }
  const { width, height } = img.getSize();
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
  const needsConvert = !['.png', '.jpg', '.jpeg'].includes(ext);
  if (scale === 1 && !needsConvert) return { mime: IMAGE[ext], data: raw };

  const out = scale < 1 ? img.resize({ width: Math.round(width * scale), quality: 'best' }) : img;
  const note = scale < 1 ? `scaled to ${Math.round(width * scale)}×${Math.round(height * scale)}` : null;
  if (ext === '.png') return { mime: 'image/png', data: out.toPNG(), note };
  return { mime: 'image/jpeg', data: out.toJPEG(88), note };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function figureHtml(mime, data, alt) {
  return `<figure class="image docd-media">\n<img alt="${esc(alt)}" src="data:${mime};base64,${data.toString('base64')}">\n`
    + `<figcaption>${esc(alt)}</figcaption>\n</figure>\n\n`;
}

// Pure: the html with `figures` inserted at text offset `at` (from docd-doc.mjs insertPoint),
// and the media CSS added to <head> if the document lacks it.
function insertAt(html, at, figures) {
  let block = figures;
  if (at > 0 && html[at - 1] !== '\n') block = `\n${block}`;
  let out = html.slice(0, at) + block + html.slice(at);
  if (!/<style\b[^>]*id\s*=\s*["']docd-media["']/i.test(out)) {
    const head = out.search(/<\/head>/i);
    if (head < 0) throw new Error('The document has no </head>.');
    out = `${out.slice(0, head)}  ${MEDIA_CSS}\n${out.slice(head)}`;
  }
  return out;
}

module.exports = { kindOf, encodeImage, figureHtml, insertAt };
