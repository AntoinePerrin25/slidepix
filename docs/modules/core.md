# Core module

Package: `@slidepix/core`

Purpose: define the only authoritative deck model, safe asset addressing,
cross-process message types, and shared DOM/HTML rendering semantics.

## Files and public methods

### `src/schema.ts`

| Export | Contract |
| --- | --- |
| `deckSchema` and child schemas | Zod v4 executable data model. `deckSchema` is also the JSON Schema source. |
| `parseDeckText(text)` | Parses JSON, rejects unsupported future versions, validates the full model, and returns a discriminated success/error result instead of throwing. A legacy counter `format` such as `%3d` becomes `padWidth`, `padAlign`, and `padZero`. A count step that still stores `countMotion: "pulse"` takes the counter `slide` or `none` motion. |
| `serializeDeck(deck)` | Revalidates a deck and returns stable two-space JSON with a final newline. Throws on invalid in-memory data. |
| `createDeck(title?)` | Creates one valid 1920×1080 light-theme deck with a centered dark title using a portable system-font stack. |
| `slideSize(size, orientation?)` | Returns the deck page, or width and height swapped when `orientation` is `portrait`. |
| `fitChromeBox(box, from, to)` | Moves header, footer, page number, progress, and bibliography boxes onto another page size by keeping their edge insets. A box at least half the source page wide or tall stretches between those insets. |
| `duplicateSlide(slide)` | Deep-copies the slide, creates new slide/element IDs, preserves element names and morph keys, and clears the timeline and animation groups. |
| `duplicateElementOntoFollowingSlides(deck, slideId, elementId, every?, limit?)` | Copies one element onto later slides, keeping its name and morph key. Omit `every` to copy onto each later slide; otherwise copy every nth later slide counted from the current one. `limit` stops after that many copies, so `1` copies onto the next matching slide only. |
| `parseBibliography`, `citedEntries`, `bibliographyBody`, `formatCitation`, `expandCitationMarkers`, `mergeBibliographySources` | BibTeX parsing, citation formatting, and entry merge in `src/bibliography.ts`. `citedEntries` keeps referenced keys in first-appearance order. `#indent` inserts the configured spaces. `[@key]` uses `citationFormat`. `@number` is the key's first appearance from the top of each visible slide downward, including text painted from that slide's layout, slot overrides, and instantiated components. A hidden element or a child of a hidden group is skipped. The bibliography lists only those keys in that order. `@shortauthor` is the family name (the last word when the name has no comma) and `@author` joins two or more names with `, and`. `#sup{...}` and `#small{...}` mark a small superscript or smaller text in slide text. Entries added on either side are kept; the same key changed on both sides is a conflict. |
| `Deck`, `Slide`, element and motion types | Types inferred from their schemas; do not maintain parallel handwritten interfaces. |
| `manimElementSchema`, `manimSettingsFingerprint`, `manimRenderResolution`, `manimElementAspectRatio`, `MANIM_STARTER_SCRIPT` | Manim slide element validation, locked 16:9 / 9:16 aspect helpers, render resolution table, and settings fingerprint in `src/manim.ts`. |
| `audioElementSchema` | Audio slide element: `src`, `storage`, and `playback`, including `playback.display`. |
| `htmlElementSchema` | HTML embed: inline `html`, at most 200000 characters. |

When adding a persisted field, define validation/defaults here, add parser and
serialization tests, rebuild the contributed JSON Schema, and update
`docs/format.md`. Schema migrations are planned but not yet implemented; a
version bump must include an explicit migration strategy.

Slides may declare a storage-aware `backgroundImage`. It is resolved through
the same asset resolver as image elements and paints beneath every element.

The deck refinement enforces unique slide, element, animation, and animation-group
IDs, local animation targets, known `groupId` values, and valid layout references.
These checks protect manual and Git-merged documents as well as normal editor writes.

### `src/morph-states.ts`

Slide morph states live here. Each state stores one pose per element. The
editor shows one state at a time. Saving writes state 1 onto the elements and
keeps every pose in `morphStates`. A timeline `morph` step interpolates from
the current pose to `morphTo`. A counter pose may store `value`. An audio pose
may store `audioPlay`.

### `src/animations.ts`

The editor's animation blocks live here. A group is `together` (members share
one start) or `chain` (each member follows the previous one). `start` is
`click`, `together`, or `chain` against the previous block. Arrows and drops
reorder steps and groups; the left arrow on a group's first step lifts that
step out in front of the group, and the next press appends it to the previous
group. `writeAnimationBlocks` stores the order and rewrites `trigger`. Empty
groups stay in `animationGroups` at `at`. `dropAnimationTargets` removes steps
whose elements were deleted and leaves an emptied group in place. Playback
does not read the groups; it plays the triggers this module writes.
`animationGraph` is a derived Gantt view of `slide.timeline`: one lane per
step, one click panel per `onClick` (matching presentation `advance()`), with
start times from `animationOffsets`. Step and stages counts compact into one
panel with a repeat count. When two counters share those clicks and finish at
different times, the shared clicks stay nested in one panel and the remaining
counter continues in the next panel. It does not persist a second model.

### `src/merge.ts`

| Export | Contract |
| --- | --- |
| `mergeDecks(base, ours, theirs, resolutions?)` | Pure ID-aware three-way deck merge with canonical output. It never reads Git or the filesystem. |
| `DeckMergeResult` | Clean result with validated deck/text, or a partial validated deck plus structured conflicts. |
| `DeckMergeConflict` | Stable conflict ID, kind, property path, entity IDs, values, and user-facing message. |
| `DeckMergeResolution` | Explicit `base`, `ours`, or `theirs` choice used to rerun the deterministic merge. |

The editor rebase path, bundled Git driver, and live session must all use this
function or `mergeDecksLive`. Do not create a second merge interpretation in
the extension or webview.

`mergeDecksLive(base, ours, theirs, prefer)` reruns `mergeDecks` and resolves
value, delete-edit, and order conflicts toward `prefer` (`"ours"` or
`"theirs"`). A result that fails deck integrity stays a conflict and is not
applied. `bibliography.source` is merged by citation key before that preference,
so a conflicting key can be chosen without dropping entries the other side added.
`animationGroups` merges by group id, the same way `timeline` merges by animation id. Arrays without ids, such as table cells and series values, merge by index only when every side kept the same length. A length change on both sides of an edit is one conflict for the whole array, so an inserted row does not receive another side's cell edit. Object equality ignores key order. `bibliography.source` keeps `@string`, `@preamble`, and `@comment` blocks when entries from both sides are combined.

### `src/assets.ts`

| Export | Contract |
| --- | --- |
| `deckAssetDirectory(deckPath)` | Maps `talk.slidepix.json` to sibling `talk.assets`. |
| `normalizeAssetReference(reference)` | Converts backslashes to POSIX separators and removes one leading `./`. |
| `resolveAssetPath(deckPath, reference)` | Resolves inside the asset root, follows an existing path with `realpath`, and rejects absolute, empty, NUL, escaping, or symlink paths whose real target leaves the root. |
| `resolveMediaPath(deckPath, reference, storage, allowedLinkedRoots?)` | Resolves embedded media through the asset root or linked media through an allowlist of workspace roots, then applies the same real-path check. |
| `deckMediaReferences(deck, options?)` | Lists image, video, audio, poster, Manim output, chart data file, background, and bibliography-file references. The bibliography file is included whenever its path is set, including hidden slides. Other hidden slides and elements are skipped unless `includeHidden` is set. |

All extension, presentation, export, and MCP asset reads must use these helpers.
Add security tests for path-handling changes.

`src/counter.ts` formats and interpolates counter values. Prefix and suffix stay outside the padded digit body. `padWidth`, `padAlign`, and `padZero` keep each digit in a fixed slot. Presentation starts a counter at `from` and keeps it visible. Without a count animation, each click adds `step` until `to`. When `stages` is set, presentation starts at `value` if that value is a stage before the last one, otherwise at the first stage, and each click advances to the next stage. A count animation uses its Count mode: `step` adds `countBy` or `step` on each click until `to`, `stages` advances one stage per click until the last stage, and `state` reads `morphTo`, defaulting to state 2. A `count` step with `countMode: "state"` reads `morphTo`, defaulting to state 2. `src/html-embed.ts` wraps embed markup in a document whose CSP blocks network access and parent access. Presentation and web export load that document with `srcdoc`. The editor loads the same document from the loopback embed host and does not send pointer events into it. A lone YouTube iframe is rendered as a cross-origin YouTube player. `src/vector.ts`, `src/charts.ts`, `src/chart-sheet.ts`, `src/mermaid.ts`, `src/groups.ts`, and `src/compose.ts` own
connector geometry, chart markup, chart grids parsed from text or XLSX, Mermaid SVG, group membership, and the layout/component
paint order. `render.ts` and the editor call those helpers instead of keeping
a second implementation. `mermaidMarkup` renders `source` with Pele, rejects
unsafe SVG, stretches only the outer diagram so nested icons keep their size,
and keeps the diagram's aspect ratio inside the element box.
Diagram colors come from the deck theme, or from the element's optional
`background`, `foreground`, and `accent`. `deckWarnings` in `src/warnings.ts`
reports a repeated element name on one slide and a unique name whose type
changes on the next visible slide. `syncDeckGeometry` rewrites connector boxes from
their anchors before a deck is painted or saved. An arrow marker is a triangle
whose tip is the path end; the stroke stops at the base of that triangle.
Pasted SVG fills its element box. `vectorMarkup` rewrites each root `svg` to
`width="100%"` and `height="100%"` and positions it against that box, matching
the editor, so a source attribute such as `width="1em"` is not what gets painted.
`src/color.ts` converts solid CSS colors to OKLCH for the morph runtime.

### `src/render.ts`

| Export | Contract |
| --- | --- |
| `renderMarkdown(source)` | Produces sanitized HTML from Markdown with KaTeX/MathML and deterministic Highlight.js code tokens. Raw HTML is disabled; links receive safe attributes. |
| `parsePresentationMarkdown(source)` | Produces presentation-neutral rich text, list, code, math, and table blocks from the same configured Markdown parser for semantic exporters. |
| `renderPresentationMathMl(latex, displayMode?)` | Produces MathML for native equation exporters using the core KaTeX dependency. |
| `renderSlideMarkup(deck, slide, visibleIndex, resolveAsset?)` | Produces one positioned logical slide with all supported element types. |
| `renderDeckDocument(deck, resolveAsset?, options?)` | Produces a standalone document for `present`, `frame`, `print`, or `contact` mode, including shared CSS and the relevant viewport/motion runtime. |
| `AssetResolver` | Maps `(reference, storage)` to a webview URL, loopback URL, or data URI without changing render logic. Never infer storage from the path string. |

The React canvas has a separate component tree because it needs interaction,
but it must match this renderer's visual semantics. Any field that changes how
an element looks should be implemented and tested in both `render.ts` and
`packages/webview/src/SlideView.tsx`.

Slides are isolated stacking contexts: their background paints below every
element, including deliberately negative `z` values. Print mode relies on each
slide's exact page height and avoids breaks inside slides; it does not force an
after-break that could create a trailing blank PDF page. Shared code-token
classes and colors are consumed by editor, presentation, export, and MCP.
Text keeps its declared logical pixel size in every output: editor and
standalone documents use the same `slidepix-text-content` typography contract
and disable browser text autoscaling. Text is allowed to paint outside its box
so a short box does not clip copy; the slide frame still clips at the page
edge. Tab characters in text and table Markdown stay as tab stops (`tab-size: 4`)
instead of collapsing or becoming indented code. Markdown line breaks omit the
parser's trailing formatting newline so preserved whitespace does not create a
second visual line. Blocks use compact `0.3em` margins, and paragraph-to-list
spacing collapses further. Inline KaTeX is non-wrapping; standalone documents
show MathML and hide the unstyled HTML fallback so equations are not duplicated.
`markdown-it-katex` owns delimiter tokenization only; its bundled legacy KaTeX
markup is replaced by the core's current direct KaTeX renderer so the editor's
bundled stylesheet and generated HTML always use the same version.
Header, footer, page number, and progress bar share one chrome renderer.
A page number can be turned off for the deck or for one slide. A slide
`orientation` of `portrait` paints that page at `slideSize`. Print uses a named
`@page` for each distinct page size. Present and frame mode read `data-width`
and `data-height` so each slide letterboxes from its own page. `slidepixComplete`
finishes the current slide's timeline when steps remain, leaving it ready for
the next slide. `withPrevious` starts when the previous step starts.
`afterPrevious` waits for the latest end of the steps that started together,
so a group that appears all at once can follow a chained group. The presentation script plays those precomputed offsets and drops pending timers when the slide resets, finishes, or changes. An exit plays from the visible state to the hidden state. A `pop` entrance grows past the resting size, then settles; a `pop` exit grows slightly, then shrinks away. `{n}` and
`{total}` are the only format tokens. A bibliography slide uses `bibliography.format`. `[@key]` markers use
`bibliography.citationFormat`. Both use the reference text passed as
`bibliographySource`; the core package does not read that file. Tables render cell Markdown through the
same sanitizer and center header cells independently of body alignment. Image
edge fade is a geometry-derived blurred rounded-rectangle SVG mask shared with
the editor, so it follows corner radius rather than producing square corners.
Shape shadows use CSS drop shadows so triangles and ellipses follow their
silhouette.
Morph matches a trimmed element name that is unique on each slide. A blank or
repeated name does not match, so that object fades in. Matched text color,
shape fill, shape and image borders, table borders, and vector strokes
interpolate in OKLCH: both animation endpoints are `oklch()` colors from
`src/color.ts`. Presentation state is
initialized before a destination morph starts; otherwise timeline reset would
immediately cancel the new Web Animations. An element whose first step is an
entrance stays hidden through that morph and appears with the step. The runtime
also tolerates browsers that omit `Element.getAnimations`. Directional slide
transitions keep both complete slides mounted and push them together across an
absolutely positioned stage clipped to the fitted slide rectangle. Going
backward through a directional push plays the opposite direction of the
transition on the slide being left, with that transition's duration. Present
and frame documents letterbox on black outside that rectangle, so a window
that is not the slide aspect ratio shows static black bars. A push transition
moves only inside the clip and does not carry those bars with the slides.
Print and contact output keep the deck theme background. The slide itself
still paints its own background.

### `src/protocol.ts`

`PROTOCOL_VERSION` (currently 2), `HostToWebviewMessage`, and
`WebviewToHostMessage` define the
only extension↔webview messages. `selectMedia` and `linkMedia` accept `kind` of `image`, `video`, or `audio`. `htmlEmbedHost` gives the editor the loopback origin and token; `htmlEmbedContent` stores markup for one embed key and `htmlEmbedReady` acknowledges it. Media import, native system-font selection,
and serialized history use request IDs with typed host responses. History
results include the authoritative post-command revision before another
undo/redo runs. Optional `canUndo`/`canRedo` flags and an `edits` list of
short labels on deck, edit, and history messages reflect the host snapshot
stack. The labels are display-only. `versionDiff` asks the host for the committed Git text of the open file; `versionDiffResult` returns that text beside the current document, or reports that the file is untracked or that Git is unavailable. Add a new union member for a new operation and handle it
exhaustively on both sides. Bump the protocol only for an incompatible wire
change, not for every new compatible message.

Export commands include the compatible `exportPptx` and `exportProject`
members; adding them did not change protocol version 2. Toolbar PDF/PNG capture sends a compatible
`saveExport` payload (data URI plus format) so the host can show a save dialog
without changing protocol version 2. The command palette asks the open editor
to capture through the compatible `startCapture` message.

Host `notify` messages update a webview toast by stable notification ID.
`renderAllManim` and `setupManim` are compatible Manim messages and did not
change protocol version 2. Export commands may include a request ID so host
completion or failure replaces the progress toast without changing protocol
version 2. `presence`, `collaboration`, and `assetsUpdated` are compatible
live-collaboration messages and did not change protocol version 2. `copyText`
asks the host to write one string to the clipboard and did not change protocol
version 2. `editorSettings` carries the editor-only selection highlight and did
not change protocol version 2. A deck message may set `external` when the file
changed outside this editor and the open buffer itself changed to that new file. The webview keeps the open slide until Reload. A user edit or the user's own save is not external. `reloadDeck` asks the host to load the file on disk. The deck posted after that load sets `reloaded` so both the editor banner and the VS Code notification apply the file.

Deck messages carry an opaque exact-text revision. Replacement requests echo
their base revision and receive an explicit accepted, stale, invalid, or failed
response; a host must never apply a replacement against another revision.

### `src/index.ts`

The package's stable root export surface. Asset helpers use the
`@slidepix/core/assets` subpath. Manim render settings use
`@slidepix/core/manim`. Add exports intentionally; consumers should not
reach into `src`.

## Tests

`src/schema.test.ts` covers deck creation, round-trip serialization, invalid
JSON, future schema versions, identity/reference integrity, morph-key
duplication, and asset traversal. `src/assets.test.ts` covers which media a
deck points at and the real-path containment of embedded and linked files.
`src/groups.test.ts`, `src/animations.test.ts`, `src/morph-states.test.ts`, `src/manim.test.ts`,
`src/counter.test.ts`, and `src/vector.test.ts` cover grouping, animation timing, morph states, Manim settings, counters, and
SVG/path safety. `pnpm test:mutate` mutation-tests those modules.
`src/merge.test.ts` covers clean semantic
merges, additions, cells, delete/edit and value conflicts, resolutions,
ordering, and determinism.
`src/render.test.ts` covers presenter-frame selection/fitting, presentation
animation state and video lifecycle, negative layers, print pagination CSS,
syntax highlighting, typography parity, transparent paint, shape shadows,
Markdown tables, four-sided image fades, and resolver storage routing. Put
pure core regressions here before using slower integration tests.
