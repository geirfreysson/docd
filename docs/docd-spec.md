# The DOCD document format

Version 1. What DOCD requires of a document, what it reads from it, and what it does to it.
`docd-check.mjs` checks the MUST and SHOULD rules below. The house style itself (how a
document looks and reads) is in the skill's `SKILL.md` and `doc-skeleton.html`.

## 1. The file

- MUST be one self-contained HTML file: CSS inline in `<style>`, diagrams and charts as
  inline `<svg>`, images as `data:` URIs. Nothing is loaded over the network.
- MUST start with `<!doctype html>`, declare `<meta charset="utf-8">` and have a `<title>`.
- MUST carry `<meta name="docd" content="1">` in `<head>`. This is how DOCD recognises a
  document whatever its name. Name files `<name>.docd.html` (lowercase-kebab).
- MUST have no `<script>` and no inline event handlers. DOCD never runs document scripts.
- MUST set page size and margins in CSS with an `@page` rule (A4, `27mm 32mm 31mm` in the house
  style). The PDF takes them from there.
- MUST keep every `id` unique, SVG `<marker>` and gradient ids included, and give each SVG's
  own `<style>` classes a prefix no other SVG uses (`.f1bx`, `.c2br`). Ids and SVG styles are
  page-global: a clash silently restyles or re-points another figure.

## 2. Structure and the outline

DOCD's outline is built from the live page:

- **Headings:** every `h1`, `h2` and `h3` in `<body>` (not in a `<template>`), in document
  order, numbered 1… in that order (heading N). `h4`–`h6` are not listed.
- **Objects**, each under the heading before it:
  - `table` → a table, named by its `<caption>`, else its header cells;
  - `figure.chart` → a chart; `figure.diagram`, or any other figure holding an `<svg>`, → a
    diagram; a figure holding an `<img>` → an image; each named by its `<figcaption>`
    without a leading "Figure N —";
  - an `<svg>` outside any figure that is at least 200px wide → a diagram.

Rules:

- MUST have an `<h1>` (the title); SHOULD have only one.
- SHOULD give `h1`–`h3` an `id`, not skip heading levels, give every table a `<caption>` and
  a header row, and give every figure a `<figcaption>` and, for SVG figures, the class
  `diagram` or `chart`.

### Sections

Heading N's **section** is the heading and everything after it up to the next `h1`–`h3` of
the same or a higher level, or up to where the heading's parent element closes, or up to
`</body>`. DOCD (dragging in the outline) and `docd-doc.mjs` move and delete whole sections
by text, keeping everything else byte for byte. A move is refused when it would cross the
edge of a wrapper element (`div`, `section`, `main`, `table`, `figure`, lists…), so keep
sections at the top level of `<body>`.

## 3. Prompt history

When View › Save Prompts in Documents is on, DOCD keeps the prompts that changed a document
in the document itself, in an inert block just before `</head>`:

```html
  <template id="docd-prompts">
    <ol>
      <li data-id="1a2b3c4d" data-at="2026-12-17T10:00:00.000Z" data-hash="…" data-before="…">The prompt text</li>
      <li data-id="5e6f7a8b" data-at="…" data-kind="revert" data-to="1a2b3c4d" data-hash="…">Reverted to #1</li>
    </ol>
  </template>
```

- One `<li>` per agent run that changed the document (or revert). `data-hash` is the SHA-256
  (first 32 hex) of the whole file with this block removed, after the run; `data-before` the
  same before the first prompt. `data-outcome` is `aborted` or `error` for runs that stopped
  early. Text is HTML-escaped and clipped at 4,000 characters.
- Agents MUST keep the block as it is. DOCD rewrites it at the end of each run from the
  history read before the run, so a block an agent dropped comes back.
- Snapshots for reverting are kept on the user's computer (`userData/history`), not in the file.

## 4. Images DOCD adds

An image dropped on the document goes at the end of the section it was dropped on (just
before the next `h1`–`h3`), as:

```html
<figure class="image docd-media">
<img alt="file name" src="data:image/jpeg;base64,…">
<figcaption>file name</figcaption>
</figure>
```

The `data:` URI is on a line of its own. Large photos are scaled to 2400px on the long edge;
HEIC, TIFF and BMP become JPEG or PNG. If the document has no `<style id="docd-media">`, DOCD
adds one to `<head>` (images fit the column, at most 190mm tall). Videos are refused: they
can't go in a PDF.

## 5. What DOCD does to a document on screen

DOCD inserts CSS into the page it shows (never into the file), only for documents with the
`docd` meta, and only under `@media screen`, so printing and the PDF are unaffected:

```css
@media screen {
  html { background: <the app's stage colour> !important; }
  body { width: 210mm; max-width: calc(100% - 48px); margin: 28px auto 56px !important;
         padding: var(--docd-page-padding, 18mm 16mm) !important; background: #fff; box-shadow: …; min-height: 297mm; }
}
```

That shows the body as an A4 sheet with the print margins. When the file changes on disk,
DOCD patches the open page in place (no reload) if the new file is still a script-free DOCD
document; otherwise it reloads and returns to the same scroll position.

## 6. PDF

DOCD prints with Chromium's PDF printer (`printToPDF`): `@page` size and margins, backgrounds
on (`print-color-adjust: exact` on `body` keeps tints), no header or footer, and the headings
as the PDF's bookmarks. `break-before` / `page-break-before` and `break-inside: avoid` work
as in any browser.
