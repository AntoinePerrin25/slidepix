# Host module

Package: `@slidepix/host` (`packages/host`)

Purpose: own the SlidePix session that both editors host. It edits a deck, stores assets, presents, exports, runs Manim, merges Git, and runs live collaboration. It does not import `vscode` or the IntelliJ SDK.

## Open this module when

Changing document replacement, assets, presentation, PowerPoint, web or project export, Manim, the Git merge driver, live sessions, or the stdio engine.

## Ownership

`DeckSession` owns one open deck's editing behavior and talks to the IDE through `IdePort`. The IDE owns the document text. `EditorServer` serves the webview on `127.0.0.1` with a session token. `packages/host/src/engine.ts` is the JetBrains process: newline JSON-RPC on stdio. VS Code constructs `DeckSession` in-process instead.

`@slidepix/core` still owns the schema, `serializeDeck`, and rendering. This package must not grow a second copy of those.

## Behavior

A webview message uses protocol version 2. `replaceDocument` applies only when `revisionForText` of the current document equals `baseRevision`. The revision is the SHA-256 hex digest of the UTF-8 text. A mismatch returns `documentEditResult` with reason `stale` and leaves the document unchanged.

Asset bytes are files after `resolveMediaPath`. Embedded media is content-addressed in the sibling `.assets` directory. Project zip bytes come only from `buildProjectArchive`: a stored zip, the canonical deck text, and no modification of the open deck. PowerPoint and web export use `buildPptxExport` and `buildWebExport`.

The Git driver installs `~/.slidepix/git/slidepix-merge` and `slidepix-merge-driver.cjs`. Both IDEs write the same `merge.slidepix.driver` line: `sh '<home>/.slidepix/git/slidepix-merge' "%O" "%A" "%B"`. The launcher picks `~/.slidepix/runtime/bin/node`, then the optional `node-path` sidecar VS Code writes for Electron, then `node` on `PATH`. Reconfiguring from the other IDE does not change the repository config line. The managed `.gitattributes` block stays `*.slidepix.json text eol=lf merge=slidepix`.

Live sessions live in `LiveCoordinator`. A guest's chosen folder is remembered in `~/.slidepix/guest-places.json`.

## Entry points

| To change... | Start with... | Verify with... |
| --- | --- | --- |
| Document edits | `src/session.ts`, `src/ide.ts` | `src/invariance.test.ts` |
| Loopback editor | `src/editor-server.ts` | `src/invariance.test.ts` |
| Project zip | `src/project-export.ts` | `src/project-export.test.ts`, `src/invariance.test.ts` |
| PowerPoint / web | `src/pptx-export.ts`, `src/web-export.ts` | their `*.test.ts` |
| Presentation | `src/presentation.ts`, `src/presenter.ts` | their `*.test.ts` |
| Manim | `src/manim-host.ts`, `src/manim-setup.ts` | `src/manim-render.test.ts` |
| Git driver | `src/git-driver.ts`, `src/merge-driver.ts` | `src/invariance.test.ts`, extension `git-collaboration.test.ts` |
| JetBrains process | `src/engine.ts` | `jetbrains/gradlew :plugin:buildPlugin` |

`pnpm --filter @slidepix/host build` writes `dist/engine.cjs`, `dist/merge-driver.cjs`, and `dist/mcp.cjs`. `@number0/iroh` stays external. The engine looks for `native/iroh` beside that bundle.

## Invariants

- Do not `writeFile` a deck from the session. Ask `IdePort.applyText`.
- Do not add a `vscode` import to this package.
- JSON-RPC `post` of key `"*"` goes to every open editor page.
- The editor URL keeps the token in the path (`/s/<token>/embedded/` and `/linked/`) so the webview's `new URL(reference, base)` does not drop it.
- Missing or wrong tokens get HTTP 401. Media files must stay inside the bundled media directory.
