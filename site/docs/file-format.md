---
title: File format
description: What a DOCD document is, for anyone writing one with another tool.
---

# File format

A DOCD document is a single HTML file, usually named `<name>.docd.html`, that anyone can open
in a browser. The full specification is
[`docs/docd-spec.md`](https://github.com/geirfreysson/docd/blob/main/docs/docd-spec.md); this
page is the short version.

## The rules

- `<!doctype html>`, `<meta charset="utf-8">`, a `<title>`, and
  `<meta name="docd" content="1">`, which is how DOCD recognises the file.
- **No scripts**, no inline event handlers, and nothing loaded from the network. Images are
  embedded as `data:` URLs.
- An `@page` rule (A4 in the house style), so it prints the same everywhere.
- One `<h1>`, then `<h2>` and `<h3>` for sections, each with an `id`.

## What the outline reads

DOCD builds its outline from the page:

| Element | Shown as |
|---|---|
| `h1`, `h2`, `h3` | headings |
| `table` | a table, named by its `<caption>` |
| `figure.diagram` (or a figure with an `svg`) | a diagram, named by its `<figcaption>` |
| `figure.chart` | a chart |
| `figure` with an `img` | an image |

A **section** runs from its heading to the next heading of the same or a higher level. That's
what moves when you drag a heading.

## What DOCD adds

- **Prompt history**, if you turn it on: a `<template id="docd-prompts">` at the end of the
  body, which browsers don't display.
- **Dropped images**: a `<figure class="image docd-media">` and, once, a small
  `<style id="docd-media">`.

The on-screen sheet (the white A4 page on grey) is DOCD's own styling and isn't written into
the file.

## Checking a file

```
npm run check -- report.docd.html
```

reports anything that breaks the rules above.
