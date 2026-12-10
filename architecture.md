# SlidePix architecture

This is the canonical entry point for developers and coding agents. Read this
file before changing code. Follow only the linked module document relevant to
the task; this keeps context small while making ownership explicit.

## Fast routing

| Goal | Start here | Also inspect |
| --- | --- | --- |
| Change the deck format or defaults | `packages/core/src/schema.ts` | [Core module](docs/modules/core.md), [deck format](docs/format.md) |
| Change Markdown, LaTeX, slide HTML, print, or morph behavior | `packages/core/src/render.ts` | [Core module](docs/modules/core.md) |
| Change editor UI or interactions | `packages/webview/src/App.tsx` | [Webview module](docs/modules/webview.md) |
| Change canvas element rendering | `packages/webview/src/SlideView.tsx` and `packages/core/src/render.ts` | [Webview](docs/modules/webview.md), [Core](docs/modules/core.md) |
| Change save/undo/external-edit behavior | `packages/host/src/session.ts` | [Host module](docs/modules/host.md), [Extension module](docs/modules/extension.md), [JetBrains module](docs/modules/jetbrains.md) |
| Change commands or extension contributions | `packages/extension/src/extension.ts` and `packages/extension/package.json` | [Extension module](docs/modules/extension.md). JetBrains actions live in `jetbrains/plugin/src/main/resources/META-INF/plugin.xml` |
| Change presentation or presenter mode | `packages/host/src/presentation.ts` | [Host module](docs/modules/host.md) |
| Change editor PDF/PNG capture | `packages/webview/src/export-capture.ts` | [Webview module](docs/modules/webview.md) |
| Change PowerPoint export | `packages/host/src/pptx-export.ts` | [Host module](docs/modules/host.md) |
| Change standalone web export | `packages/host/src/web-export.ts` | [Host module](docs/modules/host.md) |
| Change the JetBrains editor, JCEF bridge, or plugin packaging | `jetbrains/plugin` | [JetBrains module](docs/modules/jetbrains.md), [Host module](docs/modules/host.md) |
| Change MCP tools or selection rules | `packages/mcp/src/server.ts` and `packages/mcp/src/tools.ts` | [MCP module](docs/modules/mcp.md) |
| Change Manim slide elements or rendering | `packages/core/src/schema.ts` and `packages/host/src/manim-host.ts` | [Core module](docs/modules/core.md), [Host module](docs/modules/host.md), [Webview module](docs/modules/webview.md) |
| Change live collaboration, invitations, or peer sync | `packages/host/src/live/coordinator.ts` | [Live collaboration](docs/modules/live-collaboration.md), [Host module](docs/modules/host.md) |
| Change build/package/release work | root and package `package.json` files | [Development guide](docs/development.md) |

## System map

```text
talk.slidepix.json ── CustomTextEditorProvider ── versioned messages ── React webview
       │                         │                                      │
       │                         ├── link workspace media               └── visual edits
       │                         ├── embed copy → talk.assets/
       │                         └── WorkspaceEdit ← serialized deck         │
       └──────────────────────────────────────────────────────────────────────┘

base / ours / theirs ── @slidepix/core semantic merge ── validated canonical deck
          ├── live external-edit and multi-panel rebase
          └── repository-local Git merge driver and conflict resolver

@slidepix/core schema + renderer
       ├── editor canvas/thumbnails
       ├── audience and presenter server
       ├── PDF/PNG captured in the editor; a video is its first frame plus a play control
       ├── native editable PPTX through semantic OOXML conversion
       ├── standalone offline web folder
       └── MCP inspection and validated code-mode edits
```

The JSON document is the source of truth. The webview never writes files
directly: it serializes a full deck and asks the host to replace the IDE
document. VS Code does that with `WorkspaceEdit`. JetBrains does it with
`WriteCommandAction`. Either path preserves the IDE's undo, autosave, and
external-edit behavior. `@slidepix/host` is the shared session; the two IDE
packages only adapt documents, dialogs, and settings.

## Package boundaries

| Package | Owns | Must not own |
| --- | --- | --- |
| `@slidepix/core` | Zod schema, types, parsing, stable serialization, safe asset paths, shared HTML renderer, message protocol | IDE APIs, React state, MCP transport |
| `@slidepix/host` | Deck session, assets, presentation, PDF/PNG request, PowerPoint, web, and project export, Manim, Git driver, live session, editor loopback server, stdio engine | `vscode` imports, IntelliJ SDK, a second schema or renderer |
| `@slidepix/webview` | React editor, selection, manipulation, inspector, notes, transient UI state | filesystem access, authoritative persistence, headless browser lifecycle |
| `slidepix-deck` extension | VS Code custom editor, `WorkspaceEdit`, dialogs, settings, and the `slidepix-live:` file system | deck-format forks or a second rendering implementation |
| `jetbrains/` | IntelliJ file editor, JCEF, `WriteCommandAction`, dialogs, settings, and the bundled Node runtime | deck JSON writes that bypass the document, or a second engine |
| `@slidepix/mcp` | stdio inspection, the code-mode authoring API, and deterministic slide selection | asset writes, or a deck write that bypasses schema validation |

Detailed ownership and method contracts:

- [Core schema, rendering, assets, and protocol](docs/modules/core.md)
- [React webview and state](docs/modules/webview.md)
- [Shared host, presentation, and export](docs/modules/host.md)
- [VS Code extension adapter](docs/modules/extension.md)
- [JetBrains plugin](docs/modules/jetbrains.md)
- [MCP server and tools](docs/modules/mcp.md)

## Non-negotiable invariants

1. `*.slidepix.json` remains the authoritative, human-readable document.
2. Every persisted deck is parsed and serialized through `deckSchema`; unknown
   future schema versions are rejected without overwriting the source.
3. Element IDs are unique. Duplicating a slide creates new element IDs but
   preserves each element name. Morph matches that name when it is unique on
   the slide.
4. Every media element declares `storage`. `embedded` references stay inside
   the sibling asset directory; `linked` references stay relative and may only
   resolve inside an open workspace root. All consumers receive the storage
   mode explicitly and use the shared safe resolver.
5. Normal editor writes go through the host IDE's document. VS Code applies a
   `WorkspaceEdit`; JetBrains applies `WriteCommandAction` on the same base
   revision. The engine requests the replacement and does not write the deck
   JSON with `writeFile`.
6. Webview HTML keeps a restrictive content security policy and narrowly scoped
   `localResourceRoots`. Markdown does not execute arbitrary HTML or script.
7. Rendering semantics belong in `@slidepix/core`. Editor, presentation, export,
   and MCP should not independently reinterpret deck fields.
8. Presentation HTTP and WebSocket services bind only to `127.0.0.1` and require
   an unguessable per-session token. Live collaboration is the one non-loopback
   service: it runs only during an explicit session, uses encrypted QUIC, and
   admits a peer only after the invitation secret matches and, by default, the
   host approves them.
9. `list_slides` and `inspect_slides` stay read-only. `search` only reads the authoring catalog. `execute` runs guest JavaScript against the deck API, validates the deck, and writes that one deck file only when it changed. MCP does not write assets. Guest code crosses the host only as JSON.
10. PDF and PNG exports are captured in the editor webview. A video is painted
    as its first frame with a play control. The PDF does not contain a playable
    media stream.
11. Every document replacement names its exact base revision. Stale edits are
    semantically rebased or surfaced as conflicts; they are never applied
    blindly over newer source.
12. Remote live peers are untrusted. Every frame is schema-checked, media reads
    go through `resolveMediaPath`, and a peer can only fetch media referenced
    by the current deck or a recent revision.

## Source, generated, and packaged files

Edit source files, then regenerate outputs with the documented commands.

| Path | Kind | Rule |
| --- | --- | --- |
| `packages/*/src/**` | source | Edit directly. |
| `packages/extension/schema/slidepix.schema.json` | generated | Change `packages/core/src/schema.ts`, then run `pnpm build`. |
| `packages/core/dist`, `packages/mcp/dist`, `packages/host/dist`, `packages/extension/dist` | generated | Never hand-edit. |
| `packages/extension/media` | generated webview bundle | Change `packages/webview/src`, then run `pnpm build`. |
| `packages/extension/slidepix-*.vsix` | packaged artifact | Produce with `pnpm package`; do not treat it as source. |

## Commands and scripts

| Command or script | Responsibility |
| --- | --- |
| `pnpm build` | Builds core, host, webview, MCP, and extension in dependency order; also generates schema. The host build emits the stdio engine, merge driver, and MCP bundle. |
| `pnpm dev` | Watches the webview and extension packages for local extension development. |
| `pnpm test` | Runs core, host, webview, extension, and MCP tests. The host suite includes the IDE-independent project archive check. |
| `pnpm typecheck` | Type-checks every workspace package without emitting files. |
| `pnpm docs:check` | Verifies local Markdown links and required agent-native files. |
| `pnpm package` | Performs a full workspace build and creates the VSIX for the current platform. The vsce target is computed in Node. Intel macOS skips the missing iroh binary and still packages. |
| `pnpm test:live` | Connects two local iroh endpoints with relays disabled and exchanges a frame and a media file. It is not part of `pnpm test`. |
| `pnpm package:all` | Builds, runs `vsce package` once, then writes each other target by copying that VSIX and replacing the iroh binary and manifest `TargetPlatform`. Restores the host binary in `dist/native/iroh` afterward. |
| `pnpm publish:all` | Builds, writes one VSIX per target the same way as `package:all`, then uploads those VSIXes to the Marketplace and Open VSX concurrently. |
| `pnpm publish:ovsx` | Same packages as `pnpm publish:all`, uploaded only to Open VSX, concurrently across targets. |
| `packages/extension/scripts/generate-schema.mjs` | Converts the Zod deck schema into the contributed draft-7 JSON Schema. |
| `scripts/render-smoke.mjs [deck] [output]` | Uses the installed Google Chrome or Microsoft Edge to create a smoke-test PDF, contact sheet, exact-size single-slide PNG, and one exact-size PNG per visible slide from a built deck. |
| `scripts/build-demo.mjs <hero> [video poster]` | Rebuilds the canonical light-theme product demo through the core schema; the optional embedded reel is generated separately from exported PNGs with FFmpeg. |
| `scripts/check-docs.mjs` | Implements `pnpm docs:check`; reports broken local links or missing native agent files. |
| `jetbrains/gradlew :bridge:test` | Checks the JetBrains document bridge: SHA-256 matches Node, and a stale revision is not applied. |
| `jetbrains/gradlew :plugin:buildPlugin` | Builds the IntelliJ plugin zip with the engine, webview, iroh binary, and Node runtime for the current OS. |

See [docs/install.md](docs/install.md) for Linux/macOS (zsh) toolchain setup,
first build, packaging, and local VSIX install. See
[docs/development.md](docs/development.md) for exact commands, debugging,
verification levels, and packaging.

## Change protocol

For any nontrivial change:

1. Locate the owning package using **Fast routing**.
2. Read its module document and the source it names.
3. Identify whether a schema, protocol, renderer, or security invariant changes.
4. Make the smallest change in the owning module; reuse shared rendering.
5. Add or update the closest test.
6. Run `pnpm docs:check`, `pnpm test`, `pnpm typecheck`, and `pnpm build` as
   appropriate to the touched packages.
7. If visuals changed, run the render smoke test and inspect both outputs.
8. Update this index or the relevant module document when ownership, public
   methods, scripts, commands, or invariants change.

## Current v0.3 gaps

Do not assume every planned feature is complete. Current known gaps include:

- groups stay axis-aligned, and a component instance has no per-instance text
  overrides (edit the definition, or detach it);
- vector paths are edited as commands, not with a freehand pen;
- **Export Project** writes a zip of the deck JSON, its `.assets` folder, and
  the linked media needed to reopen that project. Rendered Manim media is
  included only when the export prompt says so. A single-file `.slidepix`
  container, font importing, and embedded fonts are not implemented;
- the text source editor is a textarea; CodeMirror and syntax-highlighted code
  output are not integrated;
- automated VS Code custom-editor integration and Cursor smoke tests are still
  missing;
- PDF and PNG captures use whichever webview the IDE embeds. Electron and JCEF
  may rasterize differently. JSON, assets, the project zip, PPTX, and web
  export stay identical;
- Manim is not bundled. An empty `slidepix.manim.executable` uses
  `.venv/bin/manim` or `.venv/Scripts/manim.exe` only when that file exists.
  A deleted virtualenv is not launched through `uv run`. **Set up Manim** can
  browse for an executable, install uv and Manim Community, or create a Python
  3.12 virtualenv beside the deck. SlidePix does
  not install a system Python by itself.
- The Manim **Render** button cannot cancel a render. Batch and per-scene
  progress bars are in the editor. Notification progress can still cancel,
  and the full Manim log is written to the SlidePix output channel.
- Live collaboration does not merge characters inside one text property; the
  later edit wins that whole property. Manim runs only on the host. Linked
  media outside the deck's workspace folder is not copied to guests. A session
  admits at most 8 guests. There is no view-only role.

When implementing a gap, update this list in the same change.
