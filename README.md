# DOCD — Word is dead

**Documents you write by asking.** Tell DOCD what the document should say and an AI agent
writes it, in a clean house style (navy accent, Helvetica, A4, tables, callouts, diagrams and
charts), while you watch it fill in. Read it as a page, steer it section by section, and
export a PDF when it's done.

DOCD is the document sibling of [PPTD](https://github.com/geirfreysson/pptd): the same app,
for reports instead of slides.

**Website and docs:** <https://geirfreysson.github.io/docd/>

## Writing a document

Press **Agent** (⌘J), or click **Write a new one**, and describe the document: what it is
about, who reads it, and any material it should draw on. The agent creates it and DOCD opens
it at once; until then an animation shows it's being written. New documents go in
`Documents/DOCD`.

Ask for changes in plain words. A request that doesn't name a section applies to the section
you're reading, which the agent pane shows. Every change appears as soon as the agent saves
it, and you stay where you were in the document.

**Sign in once.** DOCD comes with its own agent, [Pi](https://github.com/earendil-works/pi).
The first time, choose a model: sign in with ChatGPT or Claude, or paste an Anthropic API key.
You can use Claude Code or Antigravity CLI instead (View › Agent).

**Give it material.** Drop a Word, Excel, PowerPoint or text file on the window and the agent
gets its contents (pictures included) to work from: "turn this into section 3", "make a table
of these figures".

## The outline

The sidebar's **Outline** lists the document's headings, and under each one its tables,
diagrams, charts and images. Click an item to go there; the item you're reading is
highlighted as you scroll. Show or hide each kind with the buttons at the top.

- **Drag a heading** to move its whole section (subsections, tables and figures included).
- **⌫** on a selected heading deletes its section. **⌘Z** undoes either.
- **Drop an image** on the page, or on an outline item, to add it at the end of that section.

## Prompt history

Turn on **View › Save Prompts in Documents** and each prompt that changed a document is kept
in it. The sidebar's **Prompts** tab lists them, and ↺ takes the document back to how it was
after any of them. The prompts travel with the file, so anyone you send it to can read them.
**File › Remove Prompt History** takes them out.

## PDF

**Export PDF** (⌘E) prints the document to A4 with its own page breaks, colours and a
bookmark for every heading. **Print…** (⌘P) is in the same menu.

## Keys

| Keys | Does |
|---|---|
| ⌘J | Agent terminal |
| ⌥⌘S | Sidebar |
| ⌥⌘↓ / ⌥⌘↑ | Next / previous section |
| ⌘E | Export as PDF |
| ⌘P | Print |
| ⌘+ / ⌘− / ⌘0 | Zoom in / out / actual size |
| ⌘Z | Undo a move, delete, image or revert |
| ⌘R | Reload the document |
| ⌘O | Open a document |

## Light and dark

DOCD follows your computer's appearance. To pick one for DOCD alone, choose
**View › Appearance**. The page itself stays white, as it prints.

## The file

Documents are saved as `<name>.docd.html`: one self-contained file with every image inside.
It opens in any browser and prints from there too. The format is in
[`docs/docd-spec.md`](docs/docd-spec.md).

## Licence

GPL-3.0-or-later (see `LICENSE`).

DOCD includes [Pi](https://github.com/earendil-works/pi), © 2025 Mario Zechner, under the MIT
licence (shipped as `pi/LICENSE`).
