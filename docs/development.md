# Developing DOCD

DOCD is an Electron app, a fork of PPTD's architecture with slides replaced by documents.

## Run

```
npm install        # also vendors pi, ripgrep and fd (tools/vendor-pi.mjs)
npm start          # dev build; settings in "DOCD Dev"
npm start -- path/to/doc.docd.html
npm run check -- doc.docd.html
npm run sync-skill # copy spec, checker, doc tool and skeleton into the skill
npm run build      # dist/mac-arm64/DOCD.app, ad-hoc signed (runs sync-skill and vendor-pi first)
npm run dist:signed  # Developer ID signed, notarized and stapled DMG (see Signing)
```

Local builds are ad-hoc signed, so they run on the Mac that built them.

## The agent's wiring

Each window runs one agent in a pty (pi by default; Claude Code or Antigravity CLI from
View › Agent). Every agent gets:

- the skill `agent/plugin/skills/docd-documents` (the house style from the
  technical-report-pdf skill, adapted: `SKILL.md`, `doc-skeleton.html`, `docd-app.mjs`, and
  synced copies of `docd-spec.md`, `docd-check.mjs`, `docd-doc.mjs`);
- a system prompt (`systemPrompt` in `lib/agent.js`);
- a `<docd-current-section>` note with each prompt, from the state file the app rewrites as
  the reader scrolls;
- `<docd-user-edit>` notes for the user's edits in the app (the changes file);
- an events file it appends written paths and prompt/steer/end/tool events to.

Claude Code gets these through `--settings` hooks, pi through `agent/pi/docd-extension.js`,
agy through the plugin in `agent/agy-plugin`. Environment: `DOCD_STATE_FILE`,
`DOCD_EVENTS_FILE`, `DOCD_CHANGES_FILE`, `DOCD_SOCKET`, `DOCD_SESSION` (agy also
`DOCD_NODE`, `DOCD_SYSTEM_FILE`). pi's config folder is `appData/DOCD/pi`.

The agent reaches the app through a socket (`lib/app-socket.js`, client `docd-app.mjs`):
`open`, `shot` (screenshots, one per screenful), `pdf` (printToPDF) and `end-check`.

## How it works

- `main.js`: windows, the document view and its sheet CSS, in-place refresh, outline and
  position state, image drops, section moves and deletes, undo, PDF/print, agent sessions,
  prompt history, sign-in, menu, updates.
- `doc-preload.js`: runs in the document page; builds the outline, tracks the reader's
  position, scrolls on request, handles drops on the page.
- `preload.js` / `renderer.js` / `index.html`: the chrome: toolbar, sidebar (Outline,
  Prompts), agent terminal, sign-in panel.
- `building.js`: the "Writing your document" animation on the empty stage.
- `toast.html` / `toast.js` / `toast-preload.js`: notifications in their own view.
- `lib/agent.js`: the agent session, its environment, system prompt and section note.
- `lib/app-socket.js`: the agent's socket. `lib/shot.js`: offscreen screenshots and PDFs.
- `lib/media.js`: dropped images as figures. `lib/extract.js`: dropped Word/Excel/PowerPoint
  as Markdown. `lib/history.js`: prompt history and snapshots. `lib/pi-login.js` +
  `agent/pi/login.mjs`: pi sign-in. `lib/updates.js`: the update check.
- `tools/docd-doc.mjs`: outline listing, section move/delete, image insert points (app and
  agent). `tools/docd-check.mjs`: the checker. `tools/doc-skeleton.html`: the house template.
- `tools/sync-skill.mjs`, `tools/vendor-pi.mjs`, `tools/postinstall.mjs`,
  `tools/verify-release-bundle.mjs`, `tools/validate-release.mjs`, `tools/make-icon.py`.

## Signing

Two routes, the same steps (electron-builder with hardened runtime and
`build/entitlements.mac.plist`, notarize the app, notarize and staple the DMG, then
`verify-release-bundle`, `codesign --verify`, `spctl` and `stapler validate`):

**On this Mac:** `npm run dist:signed` (`tools/build-signed-mac.mjs`). It needs the
"Developer ID Application" certificate in the login keychain (double-click the `.p12`) and
notarization credentials, either an App Store Connect API key:

```
APPLE_API_KEY=~/keys/AuthKey_XXXXXXXXXX.p8 APPLE_API_KEY_ID=XXXXXXXXXX \
APPLE_API_ISSUER=<issuer uuid> npm run dist:signed
```

or a stored notarytool profile (`xcrun notarytool store-credentials docd`, then
`APPLE_KEYCHAIN_PROFILE=docd npm run dist:signed`). It stops before building if either is
missing. Output: `dist/DOCD-<version>-arm64.dmg`.

**In CI:** `.github/workflows/release.yml` (from PPTD) builds macOS, Linux and Windows when a
`v*` tag is pushed whose `release-draft.md` starts `# DOCD v<version>`. The macOS job fails
before packaging unless these repository secrets are set on the docd repository:

| Secret | Value |
|---|---|
| `CSC_LINK` | base64 of the Developer ID Application `.p12` certificate |
| `CSC_KEY_PASSWORD` | the `.p12` export password |
| `APPLE_API_KEY_BASE64` | base64 of the App Store Connect API key `AuthKey_XXXXXXXXXX.p8` |
| `APPLE_API_KEY_ID` | the key's ID |
| `APPLE_API_ISSUER` | the issuer UUID |

```
gh secret set CSC_LINK < <(base64 -i DeveloperID.p12)
gh secret set CSC_KEY_PASSWORD
gh secret set APPLE_API_KEY_BASE64 < <(base64 -i AuthKey_XXXXXXXXXX.p8)
gh secret set APPLE_API_KEY_ID
gh secret set APPLE_API_ISSUER
```

PPTD's repository has the same secrets, but GitHub secrets are write-only: they can't be
copied from there, only set again from the original `.p12` and `.p8` (or a Developer ID
identity exported from Keychain Access on the Mac that holds it).
