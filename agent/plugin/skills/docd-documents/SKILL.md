---
name: docd-documents
description: "House style for documents written in DOCD: technical reports, write-ups, assessments, audit responses, architecture and data-flow documents. Each is one self-contained HTML file (*.docd.html) with the house CSS (navy accent, Helvetica, A4, callout boxes, inline-SVG diagrams and charts), shown live in DOCD and printed to PDF by DOCD. Use for every document the user asks for in DOCD, and whenever they ask for a PDF."
---

# Documents in DOCD (house style)

A document is **one self-contained HTML file** named `<name>.docd.html` (CSS inline,
diagrams and charts as inline SVG, images as data: URIs, no scripts, no external assets).
DOCD shows it beside your terminal as a page and reloads it the moment the file changes,
keeping the reader where they were. The HTML is the source; the PDF is a build artefact you
regenerate after changes, when the user wants one.

Everything stays on this computer. Never upload the document, the HTML or the PDF anywhere
(no artifacts, Claude Docs, gists or hosted previews).

## Files in this skill

- `doc-skeleton.html`: every component: cover, contents, headings, tables, note/flag
  callouts, badges, a diagram and a chart. Read it before writing a document. Keep its
  whole `<style>` block unchanged unless there's a reason.
- `docd-app.mjs`: asks DOCD to make, show, screenshot or print a document (below).
- `docd-doc.mjs`: the outline (`list`) and section moves and deletes.
- `docd-check.mjs`: checks a document against `docd-spec.md` (the format DOCD expects).

Run them with `node` from this folder, with absolute paths to the document.

## Making a document

```
node docd-app.mjs new /abs/path/report-name.docd.html --title "Title" [--subtitle "Subtitle"] [--cover]
```

This writes the house frame (the `<head>` and its CSS) and the title, and DOCD shows the new
file in the user's window straight away, so they watch it fill in. Then write the sections
into it with targeted edits, one section at a time, top to bottom.

- Put the file where the user says; otherwise in the folder the session started in.
  Name it in lowercase-kebab (`data-flow-review.docd.html`).
- **Short document (up to about 4 pages):** no `--cover`. It starts with an `<h1>`, a
  one-line muted subtitle (`<p class="small">`), then `<h2>` sections.
- **Longer document:** `--cover` adds a `.cover` section (eyebrow, h1, `.sub`, `.meta`
  key/value block with purpose, status, scope, version and date, audience), "About this
  document", and a `.toc` contents list. Fill every placeholder, and keep the contents list
  in step with the `<h2>` sections (its links point at their ids).
- To show a different existing document: `node docd-app.mjs open /abs/path/doc.docd.html`.

## The outline: headings, tables, diagrams, charts

DOCD builds a navigation outline beside the document from its `h1`, `h2` and `h3`, and lists
every table, diagram, chart and image under the heading it belongs to. Write so that outline
reads well:

- One `<h1>` (the title). Sections are `<h2>`, subsections `<h3>`; `<h4>` is a small label
  and isn't in the outline. Don't skip levels.
- Every `h1`–`h3` has a short, unique, kebab-case `id` (`<h2 id="data-flows">`).
- Number sections (`1.`, `1.1`) in longer documents so other documents and trackers can cite
  `§3.2`.
- Every table has a `<caption>` ("Table N — what it lists") and a header row.
- Every figure is a `<figure>` with a `<figcaption>` ("Figure N — what to notice"), and says
  what it is: `<figure class="diagram">` for boxes-and-arrows, `<figure class="chart">` for
  data, `<figure class="image">` for a picture.
- Keep sections self-contained at the top level of `<body>` (the cover is the one wrapper):
  then the user can drag them around in the outline.

The user can move or delete sections in DOCD's outline and drop images into the document.
You are told in a `<docd-user-edit>` note: re-read the file before editing after one.
`node docd-doc.mjs list <doc>` prints the outline with heading numbers and line numbers; the
`<docd-current-section>` note uses the same numbers.

## Structure and page breaks

- `class="pb"` on an `<h2>` starts it on a new page. Use it for major sections that would
  otherwise start near the bottom of a page, not for every section.
- Wrap anything that must not split (a small table, a block of text and its table) in
  `class="avoid"`. Figures already avoid splitting.
- Page size and margins come from the CSS (`@page { size: A4; margin: 27mm 32mm 31mm; }`).
  `print-color-adjust: exact` on `body` keeps tinted table headers and callouts in the PDF.
  Don't remove it.

## Components

| Element | Use |
|---|---|
| `<div class="note">` (navy left rule, pale blue) | Neutral context: positioning, status, scope, a clarification |
| `<div class="flag">` (amber left rule, pale yellow) | Open item or known gap. Start with `<strong>Open — topic.</strong>` |
| `<span class="badge badge-a">` / `badge-b` / `badge-both` | Short labels on headings or table cells (variant, mode, scope). Blue, amber and grey |
| Tables | Default styling: tinted header row, zebra rows, 9pt. Set `style="width:NN%"` on the first `<th>` for label columns. A bold first cell makes a row label. `class="num"` right-aligns figures |
| `<code>` | Identifiers, file names, config values, routes |
| `<figure class="diagram">` + `<svg>` + `<figcaption>` | Diagrams. Caption starts "Figure N — " and says what to notice, not only what is shown |
| `<figure class="chart">` + `<svg>` + `<figcaption>` | Charts (below) |

## SVG diagrams

Diagrams are hand-written inline SVG, drawn to explain the real mechanism (boxes are real
components, arrows are real calls or data movement).

- `viewBox="0 0 660 H"`, 660 units scaled to the 146 mm text column, with `font-family="Helvetica, Arial, sans-serif"`.
- Palette (same tokens as the CSS):
  - Plain component: fill `#ffffff`, stroke `#9aa5b1`
  - Core / "inside our system": fill `#eef3f8`, stroke `#1f4e79` (1.4–1.5px)
  - External / crosses a boundary: fill `#fdf6ea`, stroke `#c69a3e`
  - Storage: fill `#f4f6f8`, stroke `#9aa5b1`
  - Zone / grouping: no fill or `#f7f9fb`, stroke `#c3ccd6`, `stroke-dasharray:4 3`, rx 6
  - Text: titles 10–10.5px `#14181d` weight 600; detail 8.5–8.6px `#5a6572`; zone labels
    8.5–9px uppercase, letter-spacing .08em, `#5a6572` or `#1f4e79`
  - Arrows: stroke `#5a6572` 1.2px with a triangle marker; amber arrows (`#c69a3e`) for
    traffic that leaves the platform
  - Step numbers: navy circle r=8 (`#1f4e79`) with white 9px bold numerals at the box's top-left corner
- Add a small legend inside the SVG when colour carries meaning.
- **Gotcha: SVG `<style>` and marker ids are global to the whole HTML page.** Give each figure
  its own class prefix (`.f1bx`, `.f2bx`, … for diagrams; `.c1br`, `.c2br`, … for charts) and
  marker ids (`m1`, `m2`, …). Otherwise a later figure silently restyles an earlier one.
  The checker fails a document that shares either.
- SVG text doesn't wrap. Keep box labels short, split onto `<text>` lines about 11px apart,
  and check the screenshot that nothing overruns its box.

## SVG charts

Charts are inline SVG too, computed from the real numbers (work the coordinates out; don't
eyeball them), in the same 660-wide column. `doc-skeleton.html` has a bar chart to start from.

- Bars `#1f4e79`; a highlighted bar or second series amber `#c69a3e`; further series
  `#5a8fc0`, `#9aa5b1`. Never more than four colours; label series directly where you can,
  else a small legend.
- Gridlines `#e3e7ec` 1px, axis `#9aa5b1`; tick labels 8.6px `#5a6572`; value labels 8.6px
  `#14181d` weight 600. Axes start at zero for bars. Use round tick steps.
- Pick the form from the question: comparison across categories → bars (horizontal when the
  labels are long); change over time → a line (`stroke-width:2`, points r=2.5); parts of a
  whole → a stacked bar, not a pie.
- Say the source and the period in the caption, and what the reader should take from it.
- When the numbers also matter on their own, give them in a table too.

## Images

The user can drop an image onto the document: DOCD embeds it at the end of the section it
was dropped on as `<figure class="image docd-media">` with the file name as its caption, and
tells you. Rewrite the caption and `alt` to say what it shows; move it if it belongs
elsewhere. Never retype the data: URI.

## Looking at it, checking it, printing it

- **Look:** `node docd-app.mjs shot /abs/doc.docd.html` prints PNG paths, one per screen of
  the document as DOCD shows it (`shot doc 2-3` for some). Read the PNGs. This catches
  overflowing SVG text, broken diagrams and crowded tables. Look after every diagram or chart
  you draw.
- **Check:** `node docd-check.mjs /abs/doc.docd.html`. Fix every FAIL; fix WARNs unless
  there's a reason.
- **PDF:** `node docd-app.mjs pdf /abs/doc.docd.html [/abs/Report-Name.pdf]` prints it with
  DOCD's own renderer and reports the page count. Name the PDF in Title-Case-With-Hyphens.
  The user can also press Export PDF in DOCD. Page breaks only exist in the PDF, so mention
  anything that might break badly, and ask the user to glance at it.
- **Never run Chrome or any other browser** to render or print: DOCD does it. (Chrome started
  from inside the app tries to modify its own bundle, and macOS blames DOCD.) Don't install
  wkhtmltopdf, weasyprint, puppeteer and so on.

## Writing voice

- Describe; don't grade. State what the system does, where data goes and what is open.
  Avoid evaluative or auditor framing ("the stronger position", "this matters for the audit",
  "X needs to…", "belongs in the assessment").
- Be specific: real component names, regions, TTLs, file names and versions, taken from
  the source, not paraphrased.
- Gaps go in a `.flag` and are stated plainly: what is missing, and the plan if one exists.
  Don't put open gaps in the running text.
- Label planned or not-yet-built work as such in the heading ("(planned)") and keep it
  separate from the description of what exists.
- Prefer tables for anything with a repeated shape (components, stores, retention, access paths).
- When the user dropped source material (a Word, Excel or PowerPoint file, extracted to
  Markdown for you), take names, numbers and wording from it, not from memory.
