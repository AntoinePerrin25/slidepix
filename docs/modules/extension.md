# Extension module

Package: `slidepix-deck`

Purpose: connect the shared deck model and React webview to VS Code/Cursor APIs,
own assets and persistence, serve presentations, and manage deterministic
PDF, PNG, PowerPoint, and standalone web exports.

## `src/extension.ts`

`activate(context)` constructs one `SlidePixEditorProvider`, creates the
SlidePix log output channel, reveals it, and registers every public command.
**SlidePix: Show Log** opens that channel again.
**SlidePix: Dismiss Warnings** hides the current deck warnings until those
warning keys change. Command IDs must stay
aligned with `package.json` contributions and webview command union members.
Deck open/close, commands, Manim setup, and failed edits are written to that
channel. Successful document replacements are not logged on every keystroke.

Private command helpers:

- `createDeckCommand()` writes `untitled.slidepix.json` beside the selected
  Explorer file/folder (falling back to the active SlidePix document, the
  active editor tab, or the workspace root) and opens it with `writeFile`.
  Existing untitled decks increment to `untitled-2.slidepix.json`. Unique names
  come from `uniqueDeckFilename()` in `src/create-deck.ts`. Command Palette and
  Explorer both skip the save dialog and filename prompt.
- `withDeck(editor, action)` requires an active deck, validates current text,
  and only invokes the action for a valid document.
- `configureMcp(context)` adds a `slidepix` stdio server for Cursor
  (`~/.cursor/mcp.json`), VS Code (profile `mcp.json`), Codex
  (`~/.codex/config.toml`), Claude Code (`~/.claude.json`), and Claude
  Desktop. Other servers and unrelated settings in those files are kept. A
  malformed file is skipped and reported. It also copies `slidepix-pres` and
  `slidepix-mcp-review` into `~/.agents/skills`, `~/.cursor/skills`, and
  `~/.claude/skills`, replacing those skill files when the folders already
  exist. In `ExtensionMode.Development`, activation and **AI** write only the
  workspace files `.cursor/mcp.json` and `.vscode/mcp.json`, pointing at this
  checkout's `dist/mcp.cjs`. User-level configs stay on the installed
  extension, so another IDE window does not lose its server. A write retries
  when the file is briefly locked. Reload the SlidePix MCP entry after the
  path changes.
- Git collaboration commands configure/remove only repository-local settings
  for the active deck and resolve remaining conflicts from Git index stages.

## `src/editor.ts`

`SlidePixEditorProvider` implements `CustomTextEditorProvider`.

| Method | Responsibility |
| --- | --- |
| `register()` | Registers the provider, listens for text changes, and disposes live presentation sessions. |
| `resolveCustomTextEditor(document, panel)` | Configures safe webview roots/CSP, tracks panels, installs message handlers, and preserves multiple views per document. On ready, and when `slidepix.selection.highlight` changes, it sends `editorSettings`. That setting is `outline`, `dim-others`, `blink`, or `dim-and-blink` (the default). It only changes the open editor. |
| `currentDocument()` | Returns the most recently active SlidePix text document for commands. |
| `present(document, presenter?)` | Validates, creates an authenticated loopback session, opens the audience browser, and optionally creates the presenter panel. |
| `updatePanels` / `postDeck` | Reparse every document change and send either a valid deck or diagnostic plus its exact-text revision. A document change is marked `external` only when the file on disk changed and the buffer itself changed to that new file. A user edit, and the user's own save, are not external. A file watcher reports a disk write only when the new file differs from both the open buffer and the last file this editor already knew. The VS Code **Deck modified** notification and the webview banner both call the same disk reload, and the deck posted afterward is marked `reloaded`. The same parse publishes Problems warnings for a repeated element name on one slide and for a name whose type changes on the next slide. |
| `receive` | Validates protocol/base revisions and deck text before applying a `WorkspaceEdit`, records a snapshot, acknowledges the result, and routes host-owned commands. |
| `applyHistory` | Restores the previous or next recorded snapshot through `WorkspaceEdit`. |
| `importAsset` | Enforces the 100 MB limit and stores clipboard/browser file bytes as deduplicated embedded content. |
| `selectMedia` / `resolveMedia` | Chooses or accepts an Explorer-dropped local image, video, or audio file, validates kind/size, links it relative to the deck when it is inside an open workspace, and embeds otherwise. |
| `embedMedia` | Converts selected or all linked media to content-addressed copies and applies the changed deck through `WorkspaceEdit`. |
| `selectFont` | Scans platform font directories, opens a native searchable quick picker, and returns the selected CSS family through the versioned protocol. |
| Manim host messages | `selectManimScript`, `createManimScript`, `openManimScript`, `listManimScenes`, `renderManim`, `renderAllManim`, and `setupManim` keep `.py` sources workspace-linked, run Manim Community through `manim-host.ts` / `manim-render.ts` / `manim-setup.ts`, embed rendered media with `WorkspaceEdit`, and report progress through a cancellable notification. Full Manim stdout and stderr go to the SlidePix output channel. |
| `webviewHtml` | Builds nonce-protected HTML with restricted resource roots and CSP, including `connect-src` limited to `webview.cspSource`, `data:`, and `blob:` so export inlining can fetch already-allowed local assets. `frame-src` is limited to the loopback HTML-embed host and YouTube player origins. |

`src/document-history.ts` owns the capped snapshot stack used by undo/redo.
When the current text has drifted, undo and redo merge the other fields and
refuse the step when the same property conflicts, instead of letting the
history side overwrite that field. The error names undo or redo. An empty
stack and a snapshot that does not parse are failures. A history command
without a request id still refreshes the editor flags when the stack changes.
`replaceDocument` applies one `WorkspaceEdit` per document URI at a time and
keeps the base-revision check.
`versionDiff` reads `HEAD` through `src/version-diff.ts` and returns that committed text next to the current document. The webview turns those two texts into a before/after slide comparison. It does not write the file.

`src/editor-recovery.ts` works around a Cursor case where the workbench holds
a deck's text model without synchronizing it to extensions. The custom editor
then fails before `resolveCustomTextEditor` runs, and every reopen of that path
fails the same way. If an active SlidePix tab is unresolved after 1.5 s and
the extension host has no document for it, the provider opens the document
with an explicit encoding, which forces workbench synchronization, then closes
and reopens the tab once per 10 s cooldown. Failures are reported, not
swallowed. `src/editor-recovery.test.ts` covers the decision rules.

Webview-triggered PowerPoint and web exports carry an optional request ID. The
provider reports completion or failure through a typed `notify` message so the
editor can replace its non-blocking progress toast; command-palette PowerPoint
and web exports keep their native VS Code notifications. **Export PDF** and
**Export PNG** from the palette send `startCapture` to the open SlidePix editor,
which captures in the webview and returns `saveExport`. The provider writes
the chosen file through `workspace.fs`. `log` messages append to the SlidePix
output channel and show it on errors.

Normal visual edits must remain `WorkspaceEdit`s in `receive`; direct file writes
would break the editor's autosave/external-change lifecycle.
Each successful replacement records the previous document text on a per-document
snapshot stack (capped), with a short label from `describeDocumentChange`.
Acknowledged history messages restore the previous or
next snapshot through `WorkspaceEdit` instead of `executeCommand("undo")`, which
is a no-op while the custom-editor webview has focus. The same acknowledgement
carries the label list for the editor timeline. The webview serializes
these acknowledgements, so it never races a pending replacement.

## `src/git-collaboration.ts` and `src/merge-driver.ts`

- **Configure Git Collaboration** previews and then writes one managed
  `.gitattributes` block plus repository-local `merge.slidepix` settings.
- The bundled driver is copied to stable extension global storage and invoked
  with the editor's Electron runtime in Node mode. It uses core `mergeDecks` and
  falls back to `git merge-file` markers for invalid or ambiguous inputs.
- **Resolve Git Conflict** reads stages 1/2/3 with argument-safe Git processes,
  collects explicit choices, validates, writes through `WorkspaceEdit`, and
  stages only after a separate action and successful save.
- **Remove Git Collaboration** removes only the managed block and matching
  configuration; customized settings are preserved with a warning.

`src/git-collaboration.test.ts` verifies managed attributes and the bundled
driver directly and through a temporary Git repository, including paths with
spaces and marker fallback. `src/document-history.test.ts` covers snapshot
undo/redo, redo invalidation, and the history cap. `src/mcp-config.test.ts`
covers the Codex table replacement, JSON merges that keep other servers, and
workspace MCP paths used by the Extension Development Host.

## `src/manim-host.ts`, `src/manim-render.ts`, and `src/manim-setup.ts`

These own Manim argv construction (including `--transparent` and
`--progress_bar`), scene discovery, subprocess rendering, persistent
`deck-scene` output names, and deck updates. The slide title is not part of
the file name. Elements with the same script, scene, and render settings share
one file across slides, and one render updates every copy. **Render all** runs
one Manim process per distinct render, up to one process per CPU core, each
limited to one math thread. Stills are written by Manim as PNG and converted
to JPEG with Pillow from that Manim environment; a transparent still stays PNG.
Progress ticks update the bars and are not copied into the log,
so a full pipe cannot leave the other processes idle. Rendered bytes are written
under a temporary asset name and replace the referenced file only after
`replaceDocument` succeeds. A rejected deck edit leaves the previous asset
bytes in place. A render lock is per document, so one deck does not block
another. Successful embeds are
applied with one `WorkspaceEdit`. Starter scripts are written with `workspace.fs` and removed if
the deck edit does not apply. `manim-setup.ts` locates `.venv/bin/manim` or
`.venv/Scripts/manim.exe`, or installs uv and Manim Community after
confirmation. `src/manim-render.test.ts` covers argv, names, and scene parsing
without invoking a real `manim` binary.

`src/fonts.ts`

`discoverSystemFontFamilies()` scans bounded platform font directories without
loading font binaries. `fontFamilyFromFilename()` derives searchable family
labels and `cssFontFamily()` creates a quoted stack with a suitable fallback.
Keep these pure helpers independently testable; the VS Code picker stays in
`editor.ts`.

## Bibliography file

`src/bibliography-file.ts` reads `bibliography.source`, then the referenced file
through `resolveMediaPath` and its `linked` or `embedded` storage. The editor
sends that text to the webview, watches the file, and writes `source` back
only when that text itself changed. A file that diverged on disk is left in
place; the deck text is kept and the editor shows a `notify` warning. A failed
import is not overwritten by the next keystroke. Choosing a file stores its
text in `source`. For a `slidepix-live:` document the picker and the file
read use the mirror path from `paths()`, not the virtual URI. **Embed in
assets** copies it into the deck `.assets` folder with `WorkspaceEdit`.
Presentation, web export, and PowerPoint export use the same read. A linked
file must stay inside an open workspace root.

## `src/html-embed-host.ts`

`HtmlEmbedHost` binds an ephemeral port on `127.0.0.1` and serves `/embed` only
when the request token matches. The editor posts the current embed markup, then
loads that URL in a sandboxed iframe. The response carries its own CSP and a
`sandbox` directive, so embed script can run without inheriting the webview
nonce policy and still cannot reach the editor or the network.

## `src/presentation.ts`

`PresentationServer` owns one short-lived HTTP/WebSocket service.

- `start()` binds an ephemeral port on `127.0.0.1`, requires the session token
  for HTTP and WebSocket access, and sends initial state.
- `url(pathname)` returns a tokenized loopback URL.
- `replaceDeck()` keeps that port and token, then tells connected audience
  pages to reload. **Present** reuses a running session so a browser refresh
  of the open URL stays authorized.
- Each audience, print, contact, and frame request calls `adoptLatestDeck()`.
  A dirty editor buffer wins; otherwise the saved deck file is read, so a
  refresh is not stuck on the snapshot from when Present started. Saving or
  editing the deck reloads connected audience pages onto a new `rev` query
  while keeping the same token. Asset URLs include the file modification time.
  Closing the presenter does not stop the audience server.
- `command(next|previous|first|last|skip)` clamps visible-slide state and broadcasts
  only when the index changes. `show(index)` jumps to a visible slide from the
  presenter overview. A deck with no visible slides stays at index 0.
  Forward navigation initializes entrance state.
  `skip` and backward navigation complete the destination's timeline so a
  previously visited slide is not an unexpectedly empty canvas.
- Shift+Right on the audience finishes the current slide's remaining
  animations. A second Shift+Right opens the next slide with its timeline
  already finished. The same key in the presenter asks the audience to do that.
- `control(next|previous|skip-slide)` asks the connected audience to advance
  its current animation sequence, or to finish-or-skip, before moving slides;
  without an audience it falls back to direct clamped navigation.
- `dispose()` closes clients and the server. The host stops that server when
  the last editor for the document closes. Closing only the presenter does not.
- A socket reconnect receives the current slide and animation state. It does
  not force `animationState` back to `initial`.
- One presenter click is one audience step. Echoes of that in-flight command
  are applied once, even when two audience sockets are open.
- Private routing serves `/audience`, `/print`, `/contact`, `/frame`, and safe
  `/asset/<reference>` resources through storage-aware core rendering and safe
  embedded/workspace-linked resolution. After `resolveMediaPath`, the real path
  must still stay inside the root that resolver allowed. SVG is served as
  sanitized `image/svg+xml` with `Content-Security-Policy: default-src 'none'`.
  Asset responses that carry the session token in the URL use that same CSP.
  HTTP 500 bodies do not include filesystem paths.
  `/frame` uses core's viewport-fitting frame mode for presenter previews and
  returns an explicit end-of-presentation frame for out-of-range indices.

Presenter current/next iframes are double-buffered. A loaded preview replaces
the old frame atomically, preventing black flashes or stale rapid-click loads.
Preview shells and the explicit end-of-deck frame use the deck theme background
instead of a hard-coded dark placeholder.

Keep notes out of the audience document. New endpoints must retain token checks,
`no-store`, MIME safety, and loopback-only binding.
The audience runtime pauses every video and audio element on the slide being left and whenever
the browser becomes hidden; autoplay media resumes only on the active slide.
A click on audio or video controls, or while the pointer is over an HTML embed, does not advance the slide.

`src/presentation.test.ts` verifies boundary navigation, audience-less control
fallback, the explicit end-of-deck frame, token rejection, hidden-slide
clamping, and SVG/CSS sanitizing. `pnpm test:mutate` mutation-tests this server.

## `src/presenter.ts`

`presenterHtml(session, deck, index)` builds the VS Code presenter panel without
depending on the VS Code runtime, so its current/next double-buffer behavior is
unit-testable in `src/presenter.test.ts`. A new panel opens at `session.index`
and continues the session timer. Reusing the panel, or reloading the deck,
posts the current index, notes, and a frame revision instead of replacing the
HTML. Keep speaker notes in this private
panel and out of audience HTML. The panel shows how many animations the current
slide has. **Skip to next** opens the next slide with that timeline finished.
Escape opens a grid of the visible slides. Clicking a thumbnail jumps the
audience to that slide and closes the grid. Escape again closes it without
changing the slide.

## `src/pptx-export.ts` and `src/pptx-export-command.ts`

- `exportPptx(context, deck, deckPath)` owns the save dialog, progress, and the
  approximation report in the SlidePix PowerPoint Export output channel. It
  does not install or launch Chromium.
- `buildPptxExport(deck, deckPath, destination, allowedLinkedRoots)` validates
  every visible media reference with `resolveMediaPath`, builds native objects,
  writes a sibling temporary file, and replaces the selected `.pptx` only after
  generation succeeds.
- A slide background image is resolved with the same storage-aware path rules
  and exported as the bottommost full-slide native picture.
- The extension generates OOXML directly with pinned PptxGenJS. LibreOffice is
  useful as a compatibility oracle in development but is not a runtime
  dependency or conversion step.
- A chart data file is linked or embedded with the same path rules as an image.
  The deck stores the cell snapshot, so a presentation does not reread the file.
- Vectors, charts, and Mermaid diagrams become SVG pictures. Groups emit nothing. A component
  instance expands into scaled copies of its definition. A missing component
  is a warning.
- Rich Markdown and Highlight.js tokens become editable PowerPoint text runs.
  Equations use native OfficeMath in an OOXML compatibility choice, with an
  editable linear-math fallback for readers that do not implement OfficeMath;
  unsupported conversions also retain editable linear LaTeX and emit a warning.
  Shapes, tables, pictures, video, audio, notes, and page numbers remain native objects.
  An HTML embed becomes a labeled placeholder and a warning.
  There is no screenshot fallback.
- `src/pptx-ooxml.ts` patches package XML for OfficeMath, picture crop/rounding/
  soft-edge/border effects, fade/push/Morph transitions, `!!` object names
  taken from the unique element name, and appear/pop/fade/fly animation timing.
  A `pop` step is exported as a PowerPoint zoom and reported as approximated.
- Hidden slides and elements are omitted. System fonts are referenced rather
  than embedded; unsupported CSS easing and browser-only details use the closest
  native PowerPoint equivalent and produce structured warnings.
- PowerPoint has one page size. When every exported slide shares one orientation,
  the file uses that page and header, footer, and page numbers keep their edge
  insets. A mix keeps the deck page and warns that content outside it is left out.

## `src/project-export.ts` and `src/project-export-command.ts`

- `buildProjectArchive(deck, deckPath, allowedLinkedRoots, options?)` writes a
  stored zip containing the serialized deck, every file already in the sibling
  `.assets` directory, and linked media or Manim scripts that sit beside the deck.
- When the deck has rendered Manim media, `exportProject` asks whether to
  include it. Skipping removes those `outputMedia` references from the exported
  deck and does not read the render files, so a deleted render does not fail
  the export. Including a missing render reports `Missing media file`.
- Linked files outside the deck directory are copied into `.assets/linked/`
  and the exported deck points at those copies. Media becomes `embedded`.
  A Manim script keeps a linked path inside that asset folder. The open deck
  is not modified.
- Asset reads go through `resolveMediaPath`. Symlinks in the asset directory
  are rejected. Archive paths cannot escape the zip root.
- `exportProject(deck, deckPath)` owns the save dialog and progress. The user
  chooses the `.zip` location.

## `src/web-export.ts` and `src/web-export-command.ts`

- `buildWebExport(deck, deckPath, destination, allowedLinkedRoots)` stages a
  static `index.html` plus content-addressed media under `assets/`, then renames
  the complete directory into place. Existing destinations are never merged or
  replaced, and failed builds remove their private staging directory.
- The bundle uses core's `present` document and adds only the offline
  click/keyboard controller needed in place of the live server's WebSocket
  bridge. Shift+Right finishes the current timeline, then opens the next slide
  with its timeline already finished. Hidden slides, notes, source JSON, and unused media are excluded.
- Embedded and linked media reads must pass through `resolveMediaPath`, then
  `resolveContainedMediaPath`, which rejects a real path outside the root the
  resolver allowed. The same check is used when the host embeds media, serves
  it in a presentation, exports it, or sends it to a live peer. Linked
  files are limited to open file-workspace roots, while video posters retain
  the renderer's embedded-storage contract.
- `exportWeb(deck, deckPath)` owns the save dialog, collision retry, progress,
  and user-facing completion/error messages. It does not install Chromium.

## Manifest and build scripts

`package.json` owns custom editor selectors, JSON validation, commands, menus,
keybindings, bundled files, and VS Code engine compatibility. Its build emits
the extension, MCP server, and standalone semantic merge-driver bundles.
`package.json` `files` stays the VSIX whitelist, so packaging cannot also use
`.vscodeignore`. `scripts/omit-package-files.mjs` moves `dist/**/*.map` aside
while `vsce package` runs, then restores them for local debugging. The webview
build keeps only KaTeX WOFF2 fonts; the VS Code webview loads those.
`scripts/package-targets.mjs` writes every platform VSIX: `vsce package` runs
once, then each other target is a copy with a different iroh binary and
manifest `TargetPlatform`. `scripts/publish-all.mjs` uploads every Marketplace VSIX in one
`vsce publish`, then uploads the same files to Open VSX. A tag push runs
`.github/workflows/publish.yml`, which calls this script with Marketplace
trusted publishing. See the script table in root [architecture.md](../../architecture.md)
before altering build outputs.

The Explorer context menu contributes **SlidePix: Create Deck** so the selected
file or folder URI can be used as the creation location without opening a
filesystem-wide save dialog or filename prompt.

## Live collaboration

`src/live/` owns invitations, the iroh transport, host sequencing, the guest
client, the `slidepix-live:` file system, and the guest media mirror. The host
document stays the only saved deck. Remote edits become `WorkspaceEdit`s.
Undo restores only the local step when another person has edited a different
property, and refuses the step when the same property conflicts.
Guest bibliography and chart picks resolve through the mirror from `paths()`.
Guest uploads are capped at the announced 100 MB before they are stored, and a
file named `upload` is kept once its metadata arrives. **Save locally** and
**Save a copy** fail and list media that could not be read. See [Live collaboration](live-collaboration.md).
