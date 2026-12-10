# JetBrains module

Path: `jetbrains/`

Purpose: host the same SlidePix engine inside IntelliJ Platform 2025.1 and later (since-build 251). IDEA, WebStorm, PyCharm, GoLand, Rider, CLion, RustRover, and Android Studio on that base can open a `*.slidepix.json` deck. Fleet is not a target.

## Open this module when

Changing the IntelliJ editor, JCEF page, document undo, plugin actions, settings, or the files bundled into the plugin zip.

## Ownership

The plugin does not parse or write a deck by itself. `SlidePixEngine` starts the Node engine from `@slidepix/host` and answers its JSON-RPC calls. `DocumentBridge` in `jetbrains/bridge` applies text only when the SHA-256 of the current document matches `baseRevision`. That digest matches Node's `revisionForText`. A newer document is left unchanged.

The file editor is placed before the text editor. **Open as Text** keeps the plain editor. The page is a JCEF browser loaded from `http://127.0.0.1` with the session token. `acquireVsCodeApi` is injected by the engine before the webview bundle. There is no `file://` document.

## Behavior

Actions in `plugin.xml` match the VS Code commands: log, create deck, PDF, PNG, PPTX, web, project, present, presenter, MCP, Git, and live. Settings mirror `slidepix.manim.executable`, `slidepix.live.*`, and `slidepix.selection.highlight`. They stay in the IDE, not in the deck.

**Configure MCP** writes `~/.junie/mcp.json` and copies `slidepix-pres` and `slidepix-mcp-review` into `~/.junie/skills`. It does not rewrite Cursor, VS Code, Codex, or Claude configuration.

Git uses `installSharedMergeDriver` and the shared `merge.slidepix.driver` line. The plugin also copies its Node binary to `~/.slidepix/runtime/bin/node` so that launcher and the engine use the same runtime.

A live guest is an in-memory file until **Save a copy**. The audience still opens in the system browser. The presenter is a second JCEF dialog.

## Entry points

| To change... | Start with... | Verify with... |
| --- | --- | --- |
| Revision check | `jetbrains/bridge/src/main/kotlin/com/slidepix/bridge/DocumentBridge.kt` | `jetbrains/gradlew :bridge:test` |
| Engine RPC and dialogs | `SlidePixEngine.kt` | `jetbrains/gradlew :plugin:compileKotlin` |
| Editor and JCEF | `SlidePixFileEditor.kt` | open a deck in a 2025.1 IDE |
| Commands and settings | `plugin.xml`, `SlidePixUi.kt` | the same IDE |
| Bundled runtime | `jetbrains/stage-runtime.mjs` | `jetbrains/gradlew :plugin:buildPlugin` |

`buildPlugin` runs `stage-runtime.mjs`. That builds the host engine and webview if needed, copies the current OS iroh binary, and downloads the Node 22 tarball for the current OS. The user does not install Node. Manim stays external.

## Invariants

- Apply deck text only through `DocumentBridge` inside `WriteCommandAction`.
- Keep the plugin zip's engine, webview, and exporters as the `@slidepix/host` build. Do not reimplement them in Kotlin.
- PDF and PNG pixels may differ from the Electron webview. The deck JSON, assets, project zip, PPTX, and web export must not.
