---
title: Getting started
description: Download DOCD, sign in once, and write your first document.
---

# Getting started

## Download

Get the latest version from the
[Releases page](https://github.com/geirfreysson/docd/releases/latest), or pick your platform:

| Platform | Download |
|---|---|
| **macOS** (Apple Silicon) | [DOCD-mac-arm64.dmg](https://github.com/geirfreysson/docd/releases/latest/download/DOCD-mac-arm64.dmg) |
| **Windows** (x64) | [DOCD-windows-x64-setup.exe](https://github.com/geirfreysson/docd/releases/latest/download/DOCD-windows-x64-setup.exe) |
| **Linux** (x64) | [AppImage](https://github.com/geirfreysson/docd/releases/latest/download/DOCD-linux-x86_64.AppImage) · [.deb](https://github.com/geirfreysson/docd/releases/latest/download/DOCD-linux-amd64.deb) |

**macOS:** open the DMG and drag DOCD to Applications. Release builds are Developer ID signed
and notarized by Apple. macOS gets the most use; the Windows and Linux builds are newer.

**From source:** clone the [repository](https://github.com/geirfreysson/docd), then
`npm install` and `npm start`.

### New versions

DOCD checks for a new version when it starts and every few hours after, and shows a bar under
the toolbar when there is one. It never downloads or installs anything by itself, and the
check sends nothing about you or your documents. **Check for Updates…** in the DOCD menu
checks right away, or turns the check off.

## Sign in once

DOCD comes with its own agent, [Pi](./pi.md), so there's nothing else to install. The first
time you open the agent, sign in with your **ChatGPT** account (Plus or Pro), your **Claude**
account (Pro or Max), or an **Anthropic API key**.

If you already use **Claude Code** or **Antigravity CLI**, you can choose it in **View › Agent**
instead.

## Write your first document

1. Click **Write a new one** on the start screen, or press **⌘J**.
2. Ask for what you want: *"Write a two-page assessment of our backup setup, for the IT
   manager."*
3. An animation shows the document being written, and DOCD opens it as soon as it's saved.

New documents go in `Documents/DOCD`.

Next: [Writing documents](./writing-documents.md).
