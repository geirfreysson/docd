# DOCD — notes for Claude

Electron app (macOS, Apple Silicon first) that shows, edits and prints single-file HTML
documents (`*.docd.html`) written by an AI agent. A fork of PPTD (`../pptd`) with slides
replaced by documents. Product page: `README.md`. Developer docs: `docs/development.md`.
Document format: `docs/docd-spec.md`.

## Keep the docs current

When a change alters behaviour, update in the same change: `README.md` (features in plain
words, the keys table; no internals), `docs/development.md` (running, building, wiring, one
line per file), `docs/docd-spec.md` (anything the app requires of or does to a document), and
this file (conventions, gotchas).

## Architecture

- **Multi-window.** All per-window state lives in `w` from `newWindowState()` in `main.js`.
  Functions take `w` first. IPC goes through `handle(channel, fn)`; messages only the
  document page may send use `handleDoc`. The menu is built from `current()`; call
  `buildMenu()` when an item's enabled state may change.
- **The outline is built in the page** (`doc-preload.js`), not from the file: h1–h3, tables,
  figures (`.chart`, `.diagram`, svg → diagram, img → image), rebuilt on every DOM mutation,
  plus the reader's position (`doc-pos`) on scroll. Main forwards it to the renderer and writes
  the agent's `<docd-current-section>` note from it. Heading numbers (1-based, document order,
  not inside svg/template) must match `tools/docd-doc.mjs`'s; keep the two in step.
- **Section edits are text edits** (`tools/docd-doc.mjs`): a section runs to the next heading
  of the same or higher level, or to where its parent closes. Moves that would cross a wrapper
  are refused, and `verify` checks headings and balance before anything is saved. The
  renderer sends the heading text with each move/delete so a stale outline can't hit the wrong
  section. To test changes: move and move back must be byte-identical; undo must restore the
  file exactly.
- **The sheet** is `frameCss()` in `main.js`, only for documents with the docd meta and only
  under `@media screen`, so print/PDF are unaffected. Zoom is CSS `zoom` (`zoomCss`), not
  `setZoomLevel`: Chromium zoom is per-origin and every `file://` page (the app UI too) shares
  one. Keep in step with section 5 of the spec.
- **PDFs and screenshots come from the app** (`lib/shot.js`, `printToPDF`), for the menu and,
  through `lib/app-socket.js`, for the agent (`docd-app.mjs pdf|shot`). Never run headless
  Chrome from DOCD: Chrome launched under the app tries to modify its own bundle and macOS
  blames the app. The skill says so too.
- **The agent** (pi default, Claude Code, agy): same skill, system prompt, per-prompt note,
  change notes and events for all three. Claude through `--settings` hooks, pi through
  `agent/pi/docd-extension.js`, agy through `agent/agy-plugin` (hooks act only when
  `DOCD_NODE` is set). Change all three together. pi is vendored in `vendor/pi` and runs on
  the Electron (Helper) binary in Node mode; its config is `appData/DOCD/pi`.
- **User edits reach the agent as notes** (`w.agent?.noteChange`): image drops, section moves
  and deletes, reverts and their undos. Any new app-side edit to a document should send one.
- **Which document a window shows** comes only from its own agent, by exact path (events file,
  `docd-app.mjs open`/`new`, and `shot`/`pdf` of a file it wrote this run). Don't add a folder
  watcher.
- **The skill's copies are synced.** Canonical: `docs/docd-spec.md`, `tools/docd-check.mjs`,
  `tools/docd-doc.mjs`, `tools/doc-skeleton.html`; `npm run sync-skill` copies them into
  `agent/plugin/skills/docd-documents/` (also before every build). Edit the sources. `SKILL.md`
  and `docd-app.mjs` live only in the skill. The `.mjs` tools ship in the app too, so keep them
  dependency-free. `SKILL.md` frontmatter must be strict YAML (pi drops a bad skill silently).

## Gotchas

- **Don't reload the document view on file changes.** A reload repaints from the top (a visible jump) and takes keyboard focus from the agent terminal. Disk changes go
  through `refreshFromDisk` (in-place DOM morph); anything that must reload or `loadFile`
  without focusing the document calls `keepUiFocus(w)` first.
- **Light and dark** (View › Appearance, `nativeTheme.themeSource`): `index.html` colours are
  tokens on `:root` with a light set under `prefers-color-scheme: light`; don't hard-code
  colours. The stage and window colours outside CSS (`editBg()`/`winBg()` in `main.js`) must
  match `--bg`/`--bar`. The terminal has two xterm themes in `renderer.js`; on a switch it sends
  pi the mode-2031 light/dark report (`ESC[?997;1n`/`2n`), which xterm.js doesn't, and pi
  re-reads the colours.
- **Toasts** are `toast.html` in their own transparent `WebContentsView`, added after the document
  view so it sits on top; don't put them back in `index.html` (the document would cover them).
  Call `toast(w, text, kind, { undo: true })` rather than writing "⌘Z to undo" in the text.
  The view is sized to the card, so the rest of the window stays clickable. A click in it
  takes the keyboard, so `giveBackFocus` returns it to the document or the terminal (`w.lastFocus`).
- `index.html` CSS: `.main` is the layout grid under the toolbar. Don't reuse generic class
  names like `main` on components (a Play button that did got squashed to zero width).
- **Keyboard focus:** the document is a separate WebContentsView and usually holds keyboard focus,
  so `term.focus()` alone does nothing. The renderer calls `viewer.focusUi()` (main:
  `w.win.webContents.focus()`) before focusing the terminal or the sign-in panel. Documents the
  agent opens use `openFile(w, f, { focus: false })` so they don't take the keyboard from the
  agent; keys typed while a session starts are queued in the renderer and sent on `pty-start`.
- The skill's `SKILL.md` frontmatter must be strict YAML (quote a description that contains
  `: `). Claude Code tolerates bad YAML; pi drops the skill without saying so.
- The agent terminal is xterm.js, which sends a bare `\r` for Shift+Enter and supports neither
  the Kitty keyboard protocol nor modifyOtherKeys. `renderer.js` remaps Shift+Enter itself
  (`attachCustomKeyEventHandler`): `ESC[13;2u` to pi, `ESC CR` to Claude Code.
- To test pi without a real model, point `PI_CODING_AGENT_DIR` at a scratch folder with a
  `models.json` for a local fake OpenAI-compatible server, and run pi with `-p … </dev/null`
  (pi waits for piped stdin otherwise).
- A standalone Electron test script that destroys its only window quits the app (Electron's
  default without a `window-all-closed` handler), so the next load fails with `ERR_FAILED (-2)`.
  Add `app.on('window-all-closed', () => {})` to such scripts; main.js already has one.
- In a standalone test script, `app.getVersion()` is Electron's version (45.x), not DOCD's;
  stub it when testing the update check. Stub `app.requestSingleInstanceLock` too if an
  `npm start` copy may be running, or the script quits (and pokes that copy).
- Running `npx @electron/asar extract-file` writes into the current directory. Run it from
  the scratchpad, not the repo, or it overwrites repo files.

## Run, test, install

- `npm start` (dev; settings in `DOCD Dev`).
- No test suite. Smoke-test with a script that `require`s `main.js`, waits for
  `app.whenReady()`, drives the UI with `executeJavaScript` and menu items via
  `Menu.getApplicationMenu()`, and run it with `npx electron <script> <doc.docd.html>` (from the
  repo; put the script in a scratch folder). Add `app.on('window-all-closed', () => {})`.
- `npm run check -- doc.docd.html` validates a document.
- Install locally: `npm run build` → `dist/mac-arm64/DOCD.app`, quit the installed app (check
  it has no running agent first), `rm -rf /Applications/DOCD.app && ditto
  dist/mac-arm64/DOCD.app /Applications/DOCD.app`.
- Signed build: `npm run dist:signed` locally, or the release workflow on a `v*` tag; both
  need the Developer ID certificate and an App Store Connect key (`docs/development.md`,
  Signing). Never commit the `.p12`/`.p8` or print their contents.
- Copying from PPTD: never `rsync --exclude dist` over `node_modules`; Electron and pi keep
  their code in nested `dist/` folders.

## Releases

When the user asks for a release, follow the whole procedure through publication and
verification. Use the version they requested. If unspecified, suggest the next minor
version and confirm it before tagging.

1. Check the worktree and remote tags. Keep unrelated changes out of the release.
2. Set the version with `npm version <x.y.z> --no-git-tag-version` if it changed. This
   updates both package files. Write `release-draft.md` starting with exactly
   `# DOCD v<x.y.z>`. Describe user-visible changes since the previous release
   (`git describe --tags --abbrev=0`), or the whole history for the first release.
3. Run `npm run release:validate -- v<x.y.z>`, the Checks step from
   `.github/workflows/release.yml`, `npm run build` and
   `node tools/verify-release-bundle.mjs dist/mac-arm64/DOCD.app/Contents/Resources`.
4. Commit the version and notes with `Release v<x.y.z>`. Create an annotated tag with
   `git tag -a v<x.y.z> -F release-draft.md`, push main to origin, then push the tag.
   Check signing configuration before pushing (see below).
5. Report the commit and tag. Watch the run with `gh run watch <id> --exit-status`.
   Verify the public release, checksums and live website downloads on every platform.

The workflow normally builds on native runners and publishes after all three jobs pass.
The macOS job requires the Apple secrets in `docs/development.md`. Keep the HTML file
association macOS-only to avoid taking over all HTML files on Windows and Linux.

For a locally signed Mac release, set the repository variable LOCAL_MAC_RELEASE_TAG
to the exact tag before pushing. This skips the macOS and publish jobs for that tag.
Use `npm run dist:signed` on the signing Mac. Verify the app and DMG with stapler and
Gatekeeper. Download the Windows and Linux artifacts from the matching workflow run.
Stage the DMG under both versioned and stable names with SHA-256 files as in the workflow.
Create a draft GitHub release from the tag with the release notes and
`.github/release-install.md`. Upload all platforms and checksums, then publish as latest.

The website uses stable filenames under releases/latest/download. The in-app update
banner uses the versioned Mac and Windows filenames in lib/updates.js and links to the
release page on Linux. Check the banner with a local HTTP feed via DOCD_UPDATE_FEED
and a simulated newer version. Confirm the current public version triggers no banner.
