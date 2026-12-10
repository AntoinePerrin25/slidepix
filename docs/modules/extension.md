# Extension module

Package: `slidepix-deck` (`packages/extension`)

Purpose: adapt `@slidepix/host` to VS Code and Cursor. It owns the custom editor, `WorkspaceEdit`, dialogs, settings, output channel, and the `slidepix-live:` file system. Presentation, export, Manim, Git merge, and live session behavior live in [the host module](host.md).

## Open this module when

Changing VS Code contributions, the custom-editor lifecycle, `WorkspaceEdit`, webview CSP for Electron, editor recovery, or the VS Code MCP and skill install targets.

## `src/extension.ts`

`activate(context)` constructs `SlidePixEditorProvider` and `LiveCollaboration`, then registers every command in `package.json`. Command IDs stay aligned with that manifest and with the host engine's command names.

- `createDeckCommand()` writes `untitled.slidepix.json` beside the selected Explorer file or folder and opens it with the custom editor. Names come from `uniqueDeckFilename()`.
- `configureMcp(context)` adds the `slidepix` stdio server for Cursor, VS Code, Codex, Claude Code, and Claude Desktop, and copies skills into `~/.agents/skills`, `~/.cursor/skills`, and `~/.claude/skills`. It does not write the Junie config. JetBrains owns that target.
- Git commands call `git-collaboration.ts`, which installs the shared driver from `@slidepix/host` and still passes the Electron executable as the optional `node-path` sidecar. The repository's `merge.slidepix.driver` line does not mention Electron.

## `src/editor.ts`

`SlidePixEditorProvider` implements `CustomTextEditorProvider` and forwards the webview protocol to `DeckSession`.

| Method | Responsibility |
| --- | --- |
| `register()` | Registers the provider and document, save, tab, and selection-highlight listeners. |
| `resolveCustomTextEditor(document, panel)` | Sets CSP and resource roots, tracks panels, and handles version 2 messages. |
| `replaceDocument(document, text, baseRevision)` | Refuses the edit when the document revision changed, otherwise applies one `WorkspaceEdit`. |

`webviewHtml` keeps `default-src 'none'`, a script nonce, and `connect-src` limited to `webview.cspSource`, `data:`, and `blob:`. `src/editor-recovery.ts` still reopens a Cursor tab whose text model never reached the extension host. `src/editor-recovery.test.ts` covers that decision.

Normal visual edits stay `WorkspaceEdit`s. Direct file writes would skip undo and external-change handling. History snapshots are restored through `WorkspaceEdit` as well. The snapshot stack is `packages/host/src/document-history.ts`.

## Git

`src/git-collaboration.ts` previews and writes the managed `.gitattributes` block and the repository-local `merge.slidepix` settings. Removal keeps a customized block or a customized driver line. `src/git-collaboration.test.ts` builds `packages/host/src/merge-driver.ts` and checks attributes plus a real merge, including paths that contain spaces.

## Live

`src/live/manager.ts` is the VS Code `LiveUi` for `LiveCoordinator`: status bar, URI handler, and the `slidepix-live:` file system in `src/live/live-fs.ts`. Guest edits still become `WorkspaceEdit`s. See [Live collaboration](live-collaboration.md).

## Manifest and build

`package.json` owns the custom editor selector, JSON validation, commands, menus, keybindings, and the VS Code engine range. Its build bundles `src/extension.ts`, the host merge driver, and the MCP server, then stages the iroh binary. See [architecture.md](../../architecture.md) before changing outputs.
