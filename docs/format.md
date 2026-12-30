# SlidePix deck format

This document records storage invariants. The executable definition is
`packages/core/src/schema.ts`; when prose and code disagree, the schema is the
current behavior and the documentation should be corrected.

## Files

A deck named `talk.slidepix.json` can link media inside the open workspace or
store portable copies in `talk.assets/`:

```text
talk.slidepix.json
talk.assets/
  1ad8…e3.png
  a772…19.mp4
```

New files chosen from or dropped out of the VS Code/Cursor Explorer use
`storage: "linked"` by default and keep a POSIX-style path relative to the deck.
They may resolve only inside an open workspace root. **Embed in .assets** and
the toolbar's **Embed all** command copy linked media into the sibling asset
directory and change the element to `storage: "embedded"`.

Embedded assets are named by SHA-256 content hash plus a safe extension, which
deduplicates identical media. Embedded references resolve only inside the asset
directory. Absolute paths, NUL bytes, and traversal outside the applicable
root are rejected. Decks created before `storage` existed parse as `embedded`
for backward compatibility.

## Coordinates and identity

- Default slide size is 1920×1080 logical units; custom positive dimensions
  are valid. A slide `orientation` of `portrait` swaps that page's width and
  height. `landscape` uses the deck page.
- New decks default to a white background, dark foreground, accent `#2563eb`,
  and a portable system UI font stack. A deck that omits `theme.accent` parses
  as that same blue. Existing decks keep a persisted accent.
- `(0, 0)` is the top-left corner. Positive X moves right; positive Y moves
  down.
- IDs are stable non-empty strings. New objects currently use UUIDs.
- Element `id` identifies one concrete object. Morph matches a trimmed
  `name` that is unique among the visible elements on its slide. A blank name,
  or the same name twice on one slide, does not morph. `morphKey` stays in the
  file for compatibility and is not the match.
- Slide duplication generates a new slide ID and new element IDs, preserves
  element names and morph keys, and clears the animation timeline and its groups.

## Version and validation

`schemaVersion` is currently `1`. A higher version is rejected explicitly so an
older extension cannot silently discard fields. Malformed or schema-invalid
manual edits produce diagnostics and leave the last valid visual preview
untouched in memory; the error screen remains visible until valid source is
saved. Invalid source is not overwritten by the webview.

Serialization uses two-space JSON indentation and one final newline. All writes
pass through the Zod schema, which also fills declared defaults.

Validation also requires unique slide, element, and animation IDs. Every
animation target must exist on its slide, and every slide layout reference must
name a persisted layout.

## Git merge semantics

The optional SlidePix Git driver performs a three-way merge by stable entity
ID. One-sided edits, identical edits, different properties, different table
cells, and concurrent additions merge automatically. When both branches insert
into the same ordered gap, each branch's order is retained and the current
branch's additions come first.

Delete-versus-edit, different values for the same property, and incompatible
two-sided reorders remain conflicts. A one-sided reorder is accepted. Every
clean or interactively resolved result is validated and serialized canonically;
invalid inputs fall back to ordinary Git conflict markers.

## Top-level model

- `metadata`: title, author, and description.
- `size`: logical width and height.
- `theme`: deck background, foreground, accent, and default font family.
- `pageNumbers`: whether a number is shown, its format (`{n}` and `{total}`),
  color, size, alignment, and box. An optional progress bar has its own color,
  thickness, and box. `header` and `footer` are the same kind of text box and
  stay off until enabled.
- `bibliography`: a reference file (`linked` beside the deck, or `embedded` in
  the deck `.assets` folder), the BibTeX `source` kept in the deck, the title
  shown on a tagged slide, a bibliography-list format, an in-slide citation
  format, and the number of spaces inserted for `#indent`. The list defaults
  to Chicago author-date. `[@key]` defaults to `(@shortauthor @year)`, the
  family names and year. `@author` keeps a single name as written. Two or more
  names, separated by `and` in the file, are joined with `, and`.
  `@shortauthor` is the text before the first comma, or the last word when the
  name has no comma (`Vincent van Gogh` becomes `Gogh`). `@number` follows the
  first appearance of each cited key, from the top of each visible slide
  downward, including layout text, slot text, and text inside a component
  instance on that slide. Hidden elements and children of a hidden group are
  not cited. The bibliography slide lists only those cited entries, in that
  same order. `#sup{...}` is a small superscript and
  `#small{...}` is smaller text in slide text. `titleBox` and `listBox` place
  the bibliography title and the citation list. `source` is merged by citation
  key.
- `layouts`: reusable named backgrounds and elements. A slide's `layout` id
  paints that definition behind its own elements. `slide.slots` overrides a
  placeholder by the layout element's id (`markdown`, or `src` and `storage`).
- `components`: reusable objects. Each definition has a local width, height,
  and elements in component coordinates. A `component` element on a slide or
  layout is one instance and scales that definition into its box.
- `slides`: at least one ordered slide.

A slide contains its title, optional layout/background color, optional
`backgroundImage` (`src` plus explicit linked/embedded storage), speaker notes,
hidden state, an optional bibliography tag, `hidePageNumber` for that slide,
`orientation` (`landscape` or `portrait`, default `landscape`), `advance`
(`click` or `afterPrevious`) with `advanceDelayMs`, incoming
transition, animation timeline, animation groups, morph states, and ordered elements. `landscape` uses
`deck.size`. `portrait` swaps that width and height for the slide. Objects keep
their coordinates. Header, footer, page numbers, the progress bar, and
bibliography boxes keep the same edge insets, and those stored coordinates stay
in deck space. An animation step may set `groupId`. `animationGroups` lists
each group with `id`, `mode` (`together` or `chain`, default `together`),
`start` (`click`, `together`, or `chain`, default `click`), and `at` (the block
index used while the group has no steps, default `0`). The editor keeps a
group's steps contiguous and writes each step's `trigger` from those choices:
the first step follows `start`, and later steps follow `mode`. Playback still
reads `trigger`. A `fly` step with no `direction` enters from the left or
leaves toward the left. A `pop` step grows past its size, then settles; an
exit grows slightly, then shrinks away. A `count` step targets a `counter`.
`countMode` is `step` (add `countBy` or the counter `step` on each click until
`to`), `stages` (advance through `stages` or jump to `countStage`, one stage
per click until the last stage), `state` (read `value` from
`morphStates[morphTo]`, defaulting to state 2), or `to` (`countTo`). `countCurve` is `linear`,
`ease-in` (slow then fast), or `ease-out` (fast then slow). `countMotion` is
`none`, `pulse` (grow then shrink), or `slide` (digits fade in from the top and
out toward the bottom). A `morph` step moves every element to the pose stored
in `morphStates[morphTo]`. `morphStates` is an ordered list of `{ id, poses }`.
Each pose stores `x`, `y`, `width`, `height`, `rotation`, and `opacity` for one
element id, a counter pose may also store `value`, and an audio pose may store `audioPlay`. The saved element geometry is morph state 1.
Background images stretch to the exact logical slide
rectangle in every renderer and export. A bibliography slide lists the deck's
reference file. Text can cite an entry with `[@citation-key]`; the in-slide
citation format decides whether that marker shows a number, the author, the
date, or another token.

Element types are `text`, `image`, `video`, `audio`, `html`, `manim`, `shape`, `table`, `vector`,
`group`, `component`, `chart`, `mermaid`, and `counter`. Shared geometry fields
are `x`, `y`, `width`, `height`, `rotation`, `opacity`, and `z`. The editor
writes `x`, `y`, `width`, `height`, and `rotation` as whole numbers. `opacity`
stays between 0 and 1. Shared behavior
includes locking, hiding, optional name, optional accessibility text, and an
optional `parentId` that must name a group in the same slide, layout, or
component. A `placeholder` (`role` and `prompt`) marks a layout element that a
slide can fill.

A `vector` is a `path` (`d` in a 0–100 box), a `connector` (`from` and `to`,
each a point with an optional `elementId` and `anchor`, plus `routing` of
`straight`, `elbow`, or `curve`), or one `svg` document. An anchor on a rotated
shape or image aims at the rotated edge, not the axis-aligned box. An empty
`d` draws nothing. Arrowheads are added only for absolute `M`, `L`, `C`, and
`Q` commands. An optional `bend`
point, in slide units, pulls an elbow corner or a curve. Straight routing
ignores it. Markers are `none` or `arrow`. The arrowhead tip sits on the path
end; the stroke stops at the base of the triangle. An `svg` value may include comments, an XML declaration, several `<svg>` elements, and a same-document `<use href="#id">`. It cannot contain
scripts, event handlers, embedded images, or external references. A `group` has no paint of its own;
its members stay in the same element list. A `chart` is `bar`, `line`, `area`,
or `pie`. Its `sheet` stores column headers, a role per column (`category`,
`series`, or `ignore`), and the cell text. An optional `sheet.source` is a
linked or embedded CSV, TSV, or XLSX file; the cells are the snapshot used for
painting, and Refresh reads the file again. A `dataLink` still reads a table
in the same collection, with the same column roles. Without a sheet or a link,
`categories` and `series` are the values. A sheet is used instead of those
fields when both are present and there is no table link. A `mermaid` element
stores `source` text. Optional `background`, `foreground`, and `accent` colors
override the deck theme for that diagram. The shared renderer draws that source
as SVG, including indented diagrams such as mindmap. Invalid
source stays in the deck and the element shows the parse error.
A `counter` stores `value`, `from`, `to`, `step`, optional `stages`, `decimals`,
`prefix`, `suffix`, `padWidth`, `padAlign`, `padZero`, `curve`, `motion`, `bindMorph`, and text style. `from` is
the presentation start, `to` is the end of a step count, and `step` is the
increment. `padWidth` is the digit character count; `0` uses the width of
`from`, `to`, `value`, and `stages`. `padAlign` is `left`, `center`, or `right`.
`padZero` fills a right-aligned width with zeros. Prefix, suffix, and digits
keep the same place while the value changes. A legacy `format` such as `%3d`
or `%03d` is migrated on parse. A count step that still stores the default
`countMotion: "pulse"` takes the counter `slide` or `none` motion. Presentation
starts a counter at `from` unless `bindMorph` reads a morph pose. Without a
count animation, each click adds `step` until `to`. When `stages` is set, presentation starts at `value` if that value is a stage before the last one, otherwise at the first stage, and each click advances to the next stage. A count animation does the same with its own Count mode.
A step or stages count keeps the following clicks on the slide until that end
value.
An `html` element stores inline `html` (at most 200000 characters). The shared
renderer paints it in a sandboxed iframe with `allow-scripts allow-forms` and
without `allow-same-origin`. A lone YouTube iframe is rendered as a cross-origin
YouTube player instead. The editor preview does not receive pointer events.
Present keeps clicks inside the embed from advancing the slide. Project and web
export keep the inline markup. PDF, PNG, and PowerPoint use a labeled still or
placeholder.
Image, video, and audio elements also carry `storage: "linked" | "embedded"`; the
`src` string alone is never enough to decide its security boundary. A video
poster uses `posterStorage` (`embedded` when omitted) and is resolved like
`src`. Video and audio `playback` defaults to manual, unmuted, not looping, with controls.
Audio `playback.display` is `controls`, `icon`, or `hidden`. A morph pose may
set `audioPlay` so that state starts or pauses the clip.
Optional
`lockAspectRatio` defaults to on. `aspectRatio` is the ratio of the current
media frame (width divided by height): new media starts at its source ratio,
while cropping updates it to the cropped frame ratio. The flag constrains
interactive resizing; parsing and saving never rewrite stored geometry.

A `manim` element stores a workspace-linked `script` path (POSIX relative to
the deck), optional `scene` class name, `output` (`image` or `video`),
`orientation` (`horizontal` for 16:9 or `vertical` for 9:16; the host passes
matching `--resolution` and `--transparent` to Manim on render), `quality`
(`low`, `medium`, `high`, or `production`), optional `transparent` background,
optional embedded `outputMedia` produced by the extension host, and video
`playback` settings when `output` is `video`. The `.py` source stays linked in
the workspace. Rendered JPEG/MP4/WebM bytes are embedded in `talk.assets/`
under a persistent name `deck-scene` (the deck file stem and the scene class).
The slide title is not part of the name. Elements that share the same script,
scene, output, orientation, quality, and transparency share that file, including
a copy on the next slide, so morph reuses one image. A different render whose
name collides gets a numeric suffix. Re-rendering overwrites that file. Manim
writes a still as PNG; the host converts it to JPEG afterwards. A transparent
still stays PNG, because JPEG has no alpha channel.

Text paints past its box. The slide still clips at its own edges. Tab characters
in Markdown stay as tab stops. `style.lineHeight` is the spacing within a
paragraph. A blank line separates blocks with a `0.3em` margin on each side.

Shape fills and strokes accept CSS colors including the literal `transparent`.
A shape also stores a shadow object (`enabled`, color, X/Y offset, and blur);
older shapes receive a disabled shadow through schema defaults. Tables store
bounded row/column counts, a Markdown cell matrix, an optional header row, and
typography/fill/border style. Renderers treat missing cells as empty, while the
editor's row/column actions normalize the matrix before it is saved.

See [Core module](modules/core.md) for parser and serializer method contracts.
