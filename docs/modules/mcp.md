# MCP module

Package: `@slidepix/mcp`

Purpose: expose deck inspection and a code-mode authoring API over MCP stdio.
The extension's **AI** action writes this server into the Cursor, VS Code,
Codex, Claude Code, and Claude Desktop user configs. Agents only see the tools
after a new chat. This document is an implementation reference, not host setup
instructions.

## `src/server.ts`

`buildServer()` registers four tools before `serveStdio` starts the process:

| Tool | Output |
| --- | --- |
| `list_slides(deckPath)` | Deck title, dimensions, and every slide's ID, 1-based index, title, hidden state, orientation, and notes availability. Never writes. |
| `inspect_slides(deckPath, slideIds?, indices?)` | Compact slide, orientation, transition, timeline, morph, and element geometry, in deck order. Default fields and empty notes are omitted. Hidden slides are included when no filter is given. An empty array selects nothing. Passing both filters is an error. Never writes. |
| `search({ code })` | Runs the JavaScript against the authoring catalog in `codemode`. Never reads or writes a deck. |
| `execute({ deckPath, code, create? })` | Runs the JavaScript against `slidepix` for one deck. The host validates the result and writes that file only when the deck changed. `create` starts a new deck when the path is missing and still skips the write when the script does not change it. |

The tool schemas stay small. Field names, defaults, and short examples live in
`src/catalog.ts` and are read through `search`, so they are not repeated in
every chat's tool list. There is no `apply` operations tool.

The extension's **AI** action points every host at `dist/mcp.cjs` inside the
installed extension and launches it with that host's Node (`ELECTRON_RUN_AS_NODE`).
A separate Node.js runtime is not required. A server process that was already
running keeps its old tools until that MCP entry is reloaded. The Extension
Development Host binds the workspace MCP files to this checkout instead of
rewriting the user-level installed server, so iterating in one window does not
steal the MCP process another IDE already launched.

Guest code returns JSON. Host values cross the sandbox only as JSON, so the
script cannot receive a filesystem or process handle. The server does not copy
media bytes.

## `src/tools.ts`

| Export | Contract |
| --- | --- |
| `loadDeck(deckPath)` | Reads UTF-8 text and validates it through core. It never writes. |
| `selectSlides(deck, slideIds?, indices?)` | Selects ids or 1-based indices in deck order. Passing both throws. An empty array selects nothing. With neither argument, every slide is returned, including hidden ones. Unknown ids or indices throw. |

## `src/editor.ts` and `src/code-mode.ts`

`createEditor(deck, deckPath)` is the host API behind `slidepix`. Each call
clones the deck, applies one operation, and parses the result through
`parseDeckText`. Embedded `src` and poster paths are then checked with
`resolveAssetPath`. Linked paths must stay relative. A video poster uses
`posterStorage`, which defaults to `embedded`.

New text uses the deck's `fontFamily` and `foreground`, with `fontSize` 48 and
`lineHeight` 1.2. Shapes use `theme.accent`. Vector strokes and table text use
the theme foreground and font. Image, video, and audio `storage` defaults to
`embedded`. A background image requires `storage` unless `src` is
`placeholder`. New elements get a non-empty `type-` name, a z above the other
elements on that slide, and a position that starts at x 96, y 140 and steps by
32 and 28. That origin is not the editor's 240, 240.

`slide()` returns full markdown, the timeline, animation groups, morph states,
and slide chaining. Text longer than 800 characters also includes
`preview`. A Mermaid element stores `source`. An HTML embed stores `html`; inspection truncates that markup after 800 characters. Audio inspection includes `playback.display`. `updateElement` applies the schema fields that are safe to change,
including `transparent`, `aspectRatio`, `bend`, `outputMedia`, and `morphKey`.
Unknown fields throw. Unknown style fields are stripped. Video rejects `crop`,
`edgeFade`, and `border`. Changing a Manim element's orientation refits its box
with `manimElementAspectRatio` when `lockAspectRatio` is set. `addSlide` inserts
at a 0-based `index`, so `0` puts the slide first. `defineLayout` stores
`backgroundImage` and keeps element ids the caller passes again. `background:
null` and `backgroundImage: null` clear those fields. `setSlot(ref, id, null)`
clears a text or image slot. A chart placeholder cannot be filled with `setSlot`.
`updateSlide` can set `advance` and `advanceDelayMs`. `addAnimation` accepts
`morphTo` and `groupId`. Groups, morph states, and morph poses have their own
operations. Tool results are compact JSON.

`executeDeck` serializes with `serializeDeck`, refuses a deck path that is not
an absolute `.slidepix.json` file, and skips the write when the canonical text
is unchanged. `create` starts from `createDeck` when the file is missing. That
deck has one slide titled "Title slide". The file is written only when the
script changes the deck, so a read leaves a missing path absent. After the next
text is built, the server reads the file again and aborts if it changed, or if
a missing file now exists. The write uses a temporary file beside the deck and
deletes that file when the rename does not succeed.

Private helpers must continue to call core's `resolveMediaPath` with the
element's explicit storage mode when they read media. The code-mode API does
not read or write asset bytes.

## Native agent guidance

- Review: [`.cursor/rules/slidepix-mcp.mdc`](../../.cursor/rules/slidepix-mcp.mdc) and [`.agents/skills/slidepix-mcp-review/SKILL.md`](../../.agents/skills/slidepix-mcp-review/SKILL.md)
- Authoring: [`.agents/skills/slidepix-pres/SKILL.md`](../../.agents/skills/slidepix-pres/SKILL.md)

## Tests and security boundary

`src/tools.test.ts` covers selection, including hidden slides, empty filters,
conflicting selectors, and deck order. `src/code-mode.test.ts` covers a saved
edit, an unchanged read, a created file left unwritten, a write aborted when
the file changes, rejected elements and unknown fields, catalog search, the
authoring skill script, and the absence of the host process inside guest code.
No MCP code may write, rename, or delete an asset file.
