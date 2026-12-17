---
title: The agent (Pi)
description: DOCD's built-in agent is Pi, an open-source coding agent by Mario Zechner.
---

# The agent: Pi

The agent that writes your documents is **[Pi](https://github.com/earendil-works/pi)**, an
open-source AI coding agent by Mario Zechner. DOCD ships with Pi built in, so there's nothing
else to install, and runs one Pi session per window in the agent pane.

DOCD adds what Pi needs to write documents:

- a **documents skill** with the house style, a template, the [file format](./file-format.md)
  and a checker;
- a **note with every prompt** saying which document and which section are on screen, so
  "make this shorter" means the section you're reading;
- **notes about your own edits** (moved and deleted sections, image drops, undos), so Pi never
  works from an out-of-date picture of the document;
- **the files you drop in** (Word, Excel, PowerPoint, text), turned into text it can read;
- **screenshots and PDFs from DOCD**, so Pi can check its work page by page.

## Signing in

Pi talks to the model provider you sign in with: your **ChatGPT** account (Plus or Pro), your
**Claude** account (Pro or Max), or an **Anthropic API key**. Your sign-in is kept on your
computer, in DOCD's own settings folder, separate from any Pi you've installed yourself.

## Using Claude Code or Antigravity CLI instead

If you already use **Claude Code** or **Antigravity CLI**, choose it in **View › Agent**. It gets
the same skill and the same notes, so it works the same way in DOCD.

Antigravity CLI only takes this kind of setup from a plugin, so the first time you choose it,
DOCD asks to add one, named "docd", to Antigravity. The plugin does nothing in Antigravity
sessions you start yourself.

## Pi's licence

Pi is free software under the MIT licence, © 2025 Mario Zechner. DOCD includes Pi's licence
in the app, next to the bundled agent (`pi/LICENSE` in the app's resources). DOCD itself is
licensed separately, under GPL-3.0-or-later.
