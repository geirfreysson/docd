---
title: Overview
description: What DOCD is and how it works.
---

# Overview

**DOCD** ("Word is dead") is a desktop app for documents you write by asking. Tell it what the
document should say and an AI agent writes it while you read: reports, write-ups,
assessments, architecture notes. Then keep going: "tighten the summary", "turn these figures
into a table", "add a diagram of the data flow". Every change appears straight away, where
you are reading.

Each document is a **single HTML file**. It opens in any browser, prints to A4 and needs
nothing installed to read, so you can send it the way you'd send a PDF, or export the PDF
itself.

## What you can do

- **[Write a document by asking](./writing-documents.md).** Describe it in a sentence; the agent
  writes it and DOCD opens it as soon as it's saved.
- **Change it by talking about what you read.** Every message carries the section on screen,
  so "make this shorter" means *this* section.
- **[Find your way with the outline](./editing-by-hand.md#the-outline).** Headings, tables,
  diagrams, charts and images, built from the document as it changes.
- **[Edit by hand](./editing-by-hand.md).** Drag a heading to move its section, delete one,
  drop in images, hand the agent a Word, Excel or PowerPoint file.
- **[Go back to any prompt](./writing-documents.md#go-back-to-any-prompt).** Optionally keep
  every prompt with the document and rewind to any of them.
- **[Export a PDF](./pdf.md)** with a bookmark for every heading, or print.

The agent is [Pi](./pi.md), an open-source coding agent that comes built in. You can use
Claude Code or Antigravity CLI instead if you have one of them.

## Try one

The document on the [home page](/) is a real DOCD file. You can also
[open it on its own](pathname:///demo/docd-demo.docd.html), save it and print it: it's the
whole document, in one file, with no scripts.

## A sibling of PPTD

DOCD is built on [PPTD](https://geirfreysson.github.io/pptd/), which does the same for
presentations. The agent, the prompt history and the way edits work are shared; DOCD swaps
slides for pages and the slide strip for an outline.

DOCD is free and open source under the GPL-3.0-or-later licence.
