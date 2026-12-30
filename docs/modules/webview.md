# Webview module

Package: `@slidepix/webview`

Purpose: render and manipulate a deck inside the VS Code/Cursor custom-editor
webview. The webview has no direct filesystem or Node access.

## Files and responsibilities

| File | Responsibility |
| --- | --- |
| `src/main.tsx` | React entry point and stylesheet loading. |
| `src/App.tsx` | Editor shell, toolbar, slide rail, transition gaps, selection/manipulation, inspector, notes, clipboard/drop imports, command dispatch, and toolbar PDF/PNG capture. |
| `src/animation-board.tsx` | Animation timeline: groups, arrows, drag-and-drop, and morph steps. Sequence edits go through core `animations.ts`. |
| `src/animation-graph.tsx` | Read-only timing graph for the current slide. Uses core `animationGraph`; does not write the deck. |
| `src/fields.tsx` | Shared number stepper and two-axis slider used by element, slide, and repeat settings. |
| `src/SlideView.tsx` | Interactive React rendering for slides/elements and thumbnails. Must visually agree with core's headless renderer. |
| `src/export-capture.ts` | Pre-inlines images and CSS backgrounds, replaces each video with its first frame plus a play control, replaces each audio element with a play control, replaces each HTML iframe with a labeled still, then rasterizes the slide with `html-to-image`. |
| `src/align.ts` | Page/selection alignment and equal-gap distribution of element boxes. |
| `src/ribbon-scroll.tsx` | Horizontal ribbon overflow: hidden scrollbar and an end arrow that scrolls further. |
| `src/paste.ts` | Places a pasted selection at the pointer when the pointer is on the slide. |
| `src/snap.ts` | Logical-space edge/center snapping against the page and peer boxes. |
| `src/shape-batch.ts` | Copies a shape's pose and paint onto same-named shapes on other slides. |
| `src/store.ts` | Zustand state, single-flight revisioned persistence, semantic external-edit rebasing, immutable mutation helpers, selection, and zoom. |
| `src/vscode.ts` | Typed adapter around `acquireVsCodeApi`, version stamping, host listener, and browser fallback used during local development. |
| `src/toasts.ts` | App-wide transient notification events and stack update helpers. |
| `src/styles.css` / `src/fixes.css` | Layout and editor appearance. Keep logical slide geometry in element data, not CSS-only state. |
| `vite.config.ts` | Builds the webview into the extension's `media` directory. React, markup, diagrams, highlight, PDF, and raster libraries are separate chunks so the editor entry stays smaller. KaTeX CSS keeps only WOFF2 font files. |

## Important methods and flows

- `App()` composes the entire editor. A feature should usually be extracted
  from this file once it has independent state or tests; v0.1 remains compact.
- `SlideView(props)` renders one slide at a logical size and applies a visual
  scale. It sorts elements by `z`, resolves media through a supplied resolver,
  and paints deck header, footer, pagination, progress, and a tagged bibliography.
- The main editor keeps `SlideView` and Moveable inside one logical-size
  `canvas-scale` wrapper. The wrapper alone is zoomed, so selection geometry,
  drag, resize, rotation, and morph inputs stay in logical slide units while
  controls remain visually consistent.
- `useDeckStore.preview(mutator)` clones and updates local UI state without a
  document write. Pointer drags use it for smooth feedback.
- `useDeckStore.commit()` persists the current preview once. A pointer drag
  must commit on release/cancel rather than posting a `WorkspaceEdit` per pixel.
- `useDeckStore.mutate(mutator)` performs a one-step preview and persistence for
  ordinary discrete edits. Do not mutate the existing store deck directly.
- Only one replacement may be in flight. Later mutations remain optimistic and
  coalesce behind it. Continuous text, numeric, color, notes, and keyboard
  nudging preview locally, debounce for 600 ms, and flush on blur or Done.
  A rejected edit keeps the open deck, reports a dismissible error, and stays
  dirty so a later commit can retry. It does not open the invalid-deck screen
  or stop the flush queue. A failure for an edit that is no longer pending is
  ignored.
- An external deck change shows **Deck modified** and **Reload**. The open
  slide stays as it is until Reload, even when the editor had no local edits.
  A change the user makes in the open editor, including saving that change,
  does not show that banner. Reload asks the host for the file on disk and
  drops uncommitted local edits. The VS Code **Reload** notification does the same load. A new host
  revision that is not marked external rebases pending local work through core `mergeDecks`.
  Clean merges retry automatically; structured conflicts stop persistence and
  require an explicit base/ours/theirs choice. Undo and redo are ignored while
  that dialog is open, and a queued undo is dropped when the conflict is
  resolved or the latest deck is kept. Save, undo, redo, Present, Presenter,
  Share, Embed, and exports wait for the pending edit queue to settle, so a
  keystroke still inside the 600 ms debounce is included.
- `postMessage(message)` adds `PROTOCOL_VERSION`; `onHostMessage(handler)`
  filters mismatched host messages.

Clipboard/browser file import sends base64 plus metadata to the host. Explorer
drop and file selection send a file URI to the host, which returns a safe
workspace-relative linked reference or embeds an outside-workspace file. The
inserted media uses the slide, layout, or component that is open when the host
returns the file. A placeholder response fills only the placeholder that
requested it. The webview never resolves or reads a local filesystem path
itself. `SlideView` always calls its resolver with both `src` and `storage`,
including thumbnails.

## Interaction invariants

- Stored coordinates remain logical slide units regardless of zoom.
- Pointer deltas are divided by canvas zoom and inverse-rotated into element
  coordinates before changing radius, fade, crop pan, or crop zoom.
- Crop mode follows a frame/content model: edge handles change the crop frame,
  and dragging the surface moves the image behind that fixed frame. Mouse-wheel
  crop zoom is intentionally disabled. Leaving crop mode restores ordinary
  frame resize; its lock uses the current cropped-frame ratio.
- Editor and advanced-preview math force KaTeX's HTML layer to remain visible
  and keep its MathML accessibility layer visually clipped. This explicit
  webview rule avoids native MathML leaking into the canvas when host styles
  override KaTeX's bundled accessibility CSS.
- Only the interactive canvas emits `element-<id>` DOM IDs. Thumbnails must not
  duplicate them, because selection and Moveable target lookup require a unique
  main-canvas element.
- A locked item cannot be manipulated from the canvas.
- Deleting an element also removes timeline steps that target it. Backspace and Delete remove the current selection unless a text field is focused.
- Selecting another slide clears element selection and leaves layout or
  component editing. Deleting the displayed slide selects the next slide, or
  the previous one when it was last. Duplicating a slide selects the copy.
- Each slide after the first can chain its animations after the previous slide
  and set a delay, from the **Slides** rail. Each slide lists its animations
  collapsed; **Expand all** and **Collapse all** open or close every list.
- Hovering the gap between slides shows **+**, which inserts a blank slide at
  that index and selects it. The bottom **Add slide** still appends. Clicking
  a transition gap opens a visual editor for the destination slide's incoming
  transition and duration. Duration changes preview while the control moves
  and commit once on release. **Apply to all slides** copies that type and
  duration onto every slide.
- Selecting an image exposes canvas handles for radius and four-sided edge
  fade. The fade uses the same geometry-derived rounded SVG mask in editor and
  export, so it follows the configured corner radius. Double-clicking, or
  **Crop edges**, cuts the picture by dragging an edge or corner. Scroll
  zooms that picture from its center: width and height change by the same
  factor, and the zoom stops at an image edge instead of stretching one side.
  **Done** or Escape leaves the mode.
  Videos expose only the shared radius handle.
- Workspace media is linked by default. Properties embeds one selected item;
  **Embed all** embeds every linked image, video, and audio file in the deck.
- Copy/cut writes a typed SlidePix clipboard payload plus a private marker.
  Paste checks it before plain text, assigns new element IDs, and preserves
  the element name only when copying to a different slide in the same deck.
  When the pointer is on the slide, paste places the copied box at that point.
  Otherwise it keeps the 20-unit offset.
- A canvas drag starts only after the pointer moves 4 CSS pixels, so a click
  on text does not nudge the box. Double-clicking a text element, even when it
  was not already the only selection, opens the in-place editor. The selection
  box lets pointer events through, so Shift-click can add an element that sits
  under that box. Hit testing follows paint order: a higher `z` is in front,
  and equal `z` keeps the later element in front. The first click selects the
  element that received the pointer.   A later click at that same point cycles
  every element under that point, front to back, then back to the front, when
  the pointer is released without a drag. A press that becomes a drag keeps the
  current selection and moves it.
  Double-clicking a text element opens the in-place editor, including when
  that point covers more than one element. A click on the canvas around the
  slide clears the selection. A click on an element that
  is not in the current stack selects that element. The same drill runs
  when the selection handle receives the click, so a selected box does not
  block the element underneath. Empty space in a
  Mermaid box does not capture the pointer, so a title beside the drawing can
  be selected. Appearance edits on a multi-selection apply
  to every selected element of the same type. Names, Markdown, and table cells
  stay on the primary element. Cmd/Ctrl+A selects the text in a focused
  textarea or input. Cmd/Ctrl+Z is handled in the capture phase so it does not
  also undo the Cursor prompt; inside a text field it undoes that field.
- Double-clicking a text element, pressing `Enter`/`F2`, or inserting a new
  text box opens an in-place Markdown textarea at the element's logical
  geometry. Those keys are ignored on a button, a slider, or anywhere inside
  the inspector or ribbon. If opening the editor is blocked, a pending Bold,
  Italic, or list action is discarded instead of waiting for a later text box. Double-clicking a layout text placeholder focuses its text in
  the inspector. Double-clicking an image placeholder opens the image picker. A small **editing...** badge marks inline Markdown editing versus
  the rendered slide. Moveable forwards its intercepted double-click before
  pausing while editing is active. `Escape` and `Ctrl/Cmd+Enter` finish; the
  optional **Advanced editor** retains the larger source and live shared-renderer
  preview for LaTeX and code. Tab inserts a tab stop in the inline editor,
  advanced editor, and table cells; Shift+Tab removes one. Rendered text keeps
  those stops. Text properties include **Vertical spacing**, which sets
  `lineHeight`.
- The primary ribbon and the contextual row scroll horizontally when the window is narrower than their buttons. The scrollbar is hidden. An arrow in a rectangle at the end of each row scrolls further; trackpad and wheel scrolling still work. Insert groups **Media** (text, image, video, audio, HTML, counter), **Shape** (rectangle, circle, triangle, path, SVG), and **Arrow** (arrow, elbow). HTML embeds render as a non-interactive preview in the editor; Present runs the sandboxed iframe and keeps clicks inside it from advancing the slide. A lone YouTube iframe plays as a YouTube player. Audio can show the player, a speaker icon, or stay hidden, and a morph state can start or pause it. Selecting an element opens and highlights the timeline clicks, groups, and entrances that change it. Template, Shape, Arrow, and the other ribbon menus open above that formatting row. **Changes**, beside Undo and Redo, asks the host for the committed file and opens a before/after slide view. Added, removed, and modified elements are outlined and listed. The slide colors themselves stay unchanged.
- The stable second toolbar row is contextual. Text and table selections expose
  compact typography plus icon-button horizontal/vertical alignment. During
  inline text editing, Bold, Italic, and list actions transform the active
  Markdown selection without losing its caret. Element arrange, lock,
  duplicate, and delete actions remain available in the same row.
- Font family uses a portable select plus a host-native **System fonts…** quick
  picker. The extension scans platform font directories and returns the chosen
  CSS family through a typed request/response message, avoiding the unreliable
  Local Font Access API inside VS Code/Cursor webviews.
- The Insert ribbon's Media, Shape, Arrow, Chart, Component, and Manim controls use the same themed dropdown as Export.
  Manim uses the same pattern: **Still image** or **Video** inserts a centered
  box and opens Manim properties for script, scene, quality, and **Render**.
  **Render all** renders every ready Manim scene at the same time and
  shows a progress toast with a bar for the whole batch. The Manim properties
  panel of the scene currently rendering shows that scene's bar under
  **Render**. **Quality** entries set that quality on
  every Manim image and video. **Set up Manim…** opens a quick pick to locate
  Manim, install it with `uv tool install manim`, or create a `.venv` beside
  the deck with `uv venv -p 3.12` and `uv pip install manim`. Cancelling from
  the element **Render** button is not implemented yet.
  Until a render exists, image and video Manim elements both show the same
  bordered placeholder with the linked `.py` filename centered in the box.
  The Insert ribbon also adds a line, arrow, elbow, or SVG shape, a bar,
  line, area, or pie chart, and a Mermaid diagram. Properties edits the
  Mermaid source, including indented diagrams such as mindmap. Tab inserts two
  spaces in that source. Background, foreground, and accent override the deck
  theme for that diagram. **Edit data** opens a grid on the canvas: type, paste,
  or drop a CSV, TSV, or XLSX file, and mark each column as categories, a series,
  or ignored. A linked file can be refreshed. Dragging a bar or a point changes
  that cell. A chart can still read a table on the same slide.
  **Template** inserts a ready-made layout: a title, text, and image
  placeholders such as two pictures on the left and text on the right. An
  empty slide, or a slide that already uses a layout, receives that layout in
  place. A slide that has its own objects and no layout gets a new slide after
  it. Choosing the same template again reuses the layout of
  that name, so a later layout edit is shared, while each slide fills its own
  placeholders. **Edit layout** opens the layout. There you can add a text or
  image placeholder, change its prompt, or delete it. A portrait slide uses a separate layout built for the swapped
  page. **Group** wraps the selection; groups can contain groups.
  **Repeat**, beside Duplicate, lays the selection out in columns and rows.
  **Keep size** uses the selection’s box plus a gap and grows the grid.
  **Fit in a frame** takes a frame size, an optional inner padding, and the
  gap, then sizes every copy — including the original, which stays in the
  first cell — to fill that frame. Several selected objects repeat as one
  tile, and each extra tile is grouped. A ghost grid previews the result
  before it is applied. Across and down each run from 1 to 16, with at most
  64 cells. **Component**
  saves the selection as a reusable object or inserts one. Slide properties
  can save the current slide as a layout and later slides can use it.
  Editing a layout or a component replaces the canvas until **Done**. Choosing
  a slide thumbnail leaves that mode. Speaker notes and the Animations tab do
  not edit the slide underneath. **Quality** applies to Manim elements in the
  open layout or component, and stays disabled when that definition has none.
  **Duplicate on following slides** stays disabled there, because it only
  copies an element from one slide onto later slides.
  The Insert ribbon adds a 3×3 table. Properties provides direct cell editing,
  add/remove row and column actions, a header toggle, typography, and
  transparent header/cell/border colors. Limits match the core schema.
- Shape Properties provides explicit transparent fill/border toggles and an
  optional silhouette-aware shadow with color, offsets, and blur. Image borders
  use the same transparent toggle. **Batch edit** is off until toggled and
  resets when another element is selected. While on, color, size, and pose
  edits — including canvas drag, resize, grouped resize, rotate, and keyboard
  nudges — copy onto shapes with the same element name on the other slides. A blank name does not sync, and
  renaming does not rename the matches.
- Toolbar Undo/Redo and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, or Ctrl+Y flush previews,
  then enter one request-ID-based queue. The host keeps a snapshot stack of
  committed decks and restores the previous or next snapshot through
  `WorkspaceEdit`, so delete/add/move undo works while the webview has focus.
  The host reports `canUndo`/`canRedo` and a display-only edit timeline on deck
  and history acknowledgements. The **Edit history** strip under the ribbon
  shows each recorded change; undone steps stay visible and faded. Clicking a
  step does not restore it. The animation timeline is the inspector
  **animations** tab. A vertical morph-state rail sits beside the slide. Click
  a number to edit that state, **+** to add a state, and double-click a number
  to delete it.
- The export ribbon orders PNG, PDF, PPTX, then Web. PPTX delegates destination
  selection and native OOXML generation to the extension host and never reads
  local media from the webview.
- Properties starts with the editable element `name`; immutable IDs remain the
  timeline reference. Missing names display as `<type>-<id prefix>`.
- Animation cards identify their target by element name. Groups and loose steps
  follow timeline order from top to bottom. A group appears all at once or one
  after another, and starts on click, together with the previous item, or
  chained after it. Drag a grip to reorder or move an element between groups.
  A graph above the cards shows each step's target, effect, trigger, delay,
  duration, and chaining for the current slide, including appear, appear with
  animation, fade, fly, morph, and count. A new counter count goes to the counter `to`. A counter with no count animation still counts on click from `from` to `to` by `step`, or through `stages`. A step count keeps later clicks on the slide until `to`. The graph puts repeated count clicks into one panel. Two counters that share those clicks stay nested until one of them finishes. Graph clicks, groups, and cards start collapsed. **Expand all**
  and **Collapse all** open or close the graph and the cards together.
  Delay and duration preview while the field changes and commit once on release.
  Arrows move an element or a whole group. The left arrow on a group's first
  element lifts it out in front of the group; the next press puts it at the end
  of the previous group. The right arrow does the opposite. Ungroup releases
  the elements in place.
- Ctrl/Cmd plus mouse wheel and the docked zoom-in/zoom-out controls on the
  right of the context toolbar adjust canvas zoom. Speaker notes can collapse
  to a compact header without changing persisted notes. The slide rail and
  inspector collapse independently from chevrons on their inner edges; both
  collapsed states stay transient. Hold a slide thumbnail and drag it up or
  down to reorder; the deck updates once on release.
- Checkbox fields use an explicit horizontal row so narrow inspectors do not
  separate the control from its label.
- Numeric Properties fields use large decrement/increment targets, select their
  value on focus, support focused-wheel adjustment, and use Shift for ×10 or
  Alt for ×0.1 nudges. The wheel changes a number only while that field is
  focused. Clearing the field leaves it empty until it is left, and does not
  write 0 in the meantime. Dragging on the number itself changes it: right or
  up increases the value, and left or down decreases it. Holding Shift makes
  that drag five times finer. Alt does not change the drag. A click still
  selects the number for typing. Range
  properties keep a visible slider with the same drag directions, and Shift
  makes that drag five times finer too. The repeat popover uses the same stepper.
- All persistent changes go through `mutate` or the `preview`/`commit` queue;
  selections, zoom, open tabs, panel collapse, the batch-edit toggle, and modal
  state stay transient.
- Drag and resize snap only while Shift is held, in logical slide units, to
  visible peer left/center/right and top/middle/bottom edges and to the slide
  edges and center. Resize snaps only the dragged edges, and stays on a guide
  until the pointer pulls away. The catch radius is 24 CSS pixels, divided by
  canvas zoom. Shift snaps whether it is held before the click or pressed after
  the drag has started. While Shift is held, nearby peer edges draw as high-contrast
  preview rays, and guides that land on the same edge draw as one line. The gap to the nearest neighbor on each side is labeled in
  whole slide units. The dimension line runs between the two facing edges, with
  those edges highlighted. An overlapping neighbor hides the gap on that side
  instead of measuring through it to a farther box. A box between two neighbors
  snaps to equal gaps. Drag, resize, and geometry
  fields write whole numbers. Opacity and line height stay fractional. Slide thumbnails stay clipped to their rail rectangle, including
  when the canvas is zoomed. Shift-click without a drag adds or removes items
  from the selection. Shift-drag moves the pressed element on the snap guides
  in the same gesture, including when that element was not selected yet.
  Shift-click followed by a drag keeps the selection and
  moves it on the snap guides. Pressing an item that is
  already selected, or a child of a selected group, keeps that selection so a
  drag, resize, or geometry edit does not drop it. A click without a drag
  reduces a multi-selection to that item. Children of a selected group do not
  take the hit. The host setting `slidepix.selection.highlight` can draw the
  other elements at half opacity, pulse the selected elements by opacity, or
  both. The default is both. The effect is editor-only.
  The contextual toolbar aligns left/center/right and top/middle/bottom to the
  page or the selection, centers on the page, and distributes three or more
  unlocked items by centers or equal gaps. Dragging one selected item moves
  the whole unlocked selection. Resizing several items scales each one, and
  its group members, from its own box. Geometry fields apply the same delta
  or scale to every selected item. Opacity uses the same delta across the
  selection. A group stays axis-aligned, so Rotate is disabled for a group.
  Resizing several items keeps each item's locked aspect ratio the same way a
  single resize does.
- A selected arrow shows draggable ends that snap to another element's side
  or center, and an orange bend handle. A path shows a handle on each point
  and curve control. Connector boxes are not resized from their bounds.
- Image and video Properties include **Keep original aspect ratio**, on by
  default for newly inserted media. Turning it on measures the source ratio
  and fits the box inside the slide. Later width edits, including a width
  written into the deck, keep that ratio.   Header, footer, pagination, and the
  progress bar are edited in Slide Properties and painted on every slide.
  In the editor, header, footer, bibliography, and citations show their name
  just above the box (inside the page when the box sits on the top edge).
  The violet frame appears while that chrome is selected, and for five
  seconds after the pointer leaves it. Dragging or resizing one updates
  the deck-wide box, so every slide uses the new place.
  Header and footer text, color, and number fields commit when the field is left.
  Header, Footer, and Pagination start collapsed; the heading arrow opens them.
  **Hide pagination on this slide** suppresses the number and the bar.
  Slide properties include **Format**: Landscape or Portrait. Portrait swaps
  the page. Objects keep their coordinates. Header, footer, page numbers, and
  the progress bar follow the page edges and stay non-interactive there, because
  their stored boxes remain in deck coordinates. A new blank slide copies the
  orientation of the selected slide, or of the slide above an insertion gap.
  A template applied on a portrait slide builds its layout at that page size.
  Text renders past its box; the slide still clips at the page edge.
- **Element name** is the morph link. The same name on both slides morphs
  that object. A blank name, or the same name twice on one slide, does not.
  **Duplicate on following slides** copies the element and keeps that name.
  Hovering the button offers every later slide, the next slide only, every
  second following slide, or a custom interval confirmed with Enter.
- Slide Properties exposes the same incoming transition controls as the rail,
  including **Apply to all slides**, and can choose, replace, or remove a
  storage-aware background image. Tagging **Bibliography slide** opens a
  Bibliography tab for the reference file, displayed title, bibliography
  format, in-slide citation format, indent, and a short citation cheat sheet.
  **Copy bibliography** copies the displayed title and the cited entries.
  **Embed in assets** stores that file in
  the deck `.assets` folder.
- Blocking browser alerts are not used. Success toasts auto-dismiss after 2.5
  seconds, errors remain dismissible, and host-owned exports update a progress
  toast through the versioned protocol. PowerPoint, Web, and Project replace
  that toast when the host replies. PDF and PNG do not announce success from
  the webview; the host confirms those saves itself.
- App-wide canvas paste handling ignores inputs, textareas, selects, and
  content-editable targets, so pasting inside the Markdown editor or inspector
  edits that field instead of creating a new slide element.
- Live collaboration shows a status banner, peer initials, colored slide dots,
  remote selections, and a dashed ghost while another peer drags. Presence is
  throttled to 15 Hz and is not saved. A soft lock stops a second person from
  opening the same text. Guests cannot run Manim. When the session has ended,
  document edits stop until the guest saves a copy.

## Verification

Vite uses a relative asset base so bundled Codicon and KaTeX fonts resolve from
the VS Code webview origin instead of appearing as missing-glyph squares.

Run `pnpm --filter @slidepix/webview typecheck` and `pnpm build`, then test the
changed flow in an Extension Development Host. Visual changes also require a
render/export comparison because the core renderer is a second consumer.
`src/store.test.ts` covers write serialization, debounce, rebasing, conflicts,
failed edits, deferred document commands, and host undo availability. `src/presence.test.ts` covers the 15 Hz limit, the text lock, slide marks, and ghost poses. `src/export-capture.test.ts` covers image error-event formatting, CSS `url()` extraction, capture timeouts, data-URI inlining, and the video play control. `src/align.test.ts` covers page
and selection alignment plus distribution. `src/paste.test.ts` covers paste placement at the pointer and the fallback offset. `src/snap.test.ts` covers edge
snapping, equal neighbor gaps, blocked overlapping neighbors, merged coincident guides, whole-unit rounding, and the zoom-aware catch radius. `src/selection.test.ts` covers stacked hit order, first-click selection of the pointed element, repeated-click drilling, and deferring that drill until a click is released without a drag.
