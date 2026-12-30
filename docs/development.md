# Development and release guide

This guide is for people modifying SlidePix. People who only want to use the
extension should follow the root [README](../README.md).

## Prerequisites

Set up Git, Node.js 20, and the pinned pnpm on Ubuntu or macOS (zsh) with
[docs/install.md](install.md). That guide also covers the first `pnpm install`,
`pnpm build`, `pnpm package`, and installing the produced VSIX.

Once the toolchain is present:

- Node.js 20 or newer
- pnpm 10.29.3 (the repository pins this version in `package.json`)
- desktop VS Code for the Extension Development Host

From the repository root:

```sh
pnpm install
pnpm build
pnpm test
pnpm typecheck
pnpm docs:check
pnpm test:live
```

`pnpm test:mutate` is separate from `pnpm test`. It runs Stryker against the
behavioral modules listed in `architecture.md` and writes JSON reports under
`reports/mutation/`. `pnpm test:live` is also separate from `pnpm test`. It binds two local iroh endpoints
with relays disabled. `pnpm package` stages the current platform's iroh binary
and passes `--target` to vsce from a Node script, so the same command works in
`cmd.exe`. Packaging omits `dist/**/*.map` from the VSIX and restores those
maps afterwards. The webview ships KaTeX as WOFF2 only. `pnpm package:all` covers darwin-arm64, linux-x64,
linux-arm64, win32-x64, and win32-arm64. It runs `vsce package` once, then
writes each other target by copying that VSIX and replacing the iroh binary
plus the manifest `TargetPlatform`. `pnpm publish:all` produces those VSIXes
the same way, then uploads every VSIX to the Visual Studio Marketplace in one
`vsce publish` and to Open VSX at the same time. `--no-dependencies` keeps `vsce`
from running `npm list` in this pnpm workspace. Open VSX needs `OVSX_PAT`.
The Marketplace upload uses GitHub Actions trusted publishing, or `VSCE_PAT`
when that variable is set for a local run. Intel macOS has no published iroh
binary; `pnpm build` and `pnpm package` still succeed there and the editor
reports that live collaboration is unavailable. An explicit unsupported
`--target` still fails.

Extension and MCP Vitest configurations alias `@slidepix/core` and its
`assets` and `manim` subpaths directly to source. `tsconfig.base.json` maps
the same names, so typecheck and tests work in a fresh checkout before
`packages/core/dist` exists. Do not remove those aliases or make `pnpm test`
depend on stale build output.

No browser is downloaded by `pnpm install` or embedded in the VSIX. PDF and PNG
export run inside the editor webview. `scripts/render-smoke.mjs` needs Google
Chrome or Microsoft Edge already installed on the machine.

## Debug the extension

1. Run `pnpm build` once (or start `pnpm dev` directly).
2. Open the repository root in VS Code.
3. Press `F5` and choose **VS Code Extension Development** if prompted.
4. In the new Extension Development Host, run **SlidePix: Create Deck**.
5. Keep `pnpm dev` running in a terminal for automatic rebuilds and reloads:
   - `pnpm dev` runs `scripts/dev.mjs`. The first build compiles
     `@slidepix/core`, generates the JSON Schema, builds the webview into
     `packages/extension/media/`, and writes `dist/extension.cjs`,
     `dist/merge-driver.cjs`, and `dist/mcp.cjs`. Later source changes wait
     5 seconds after the last edit. Then core is compiled if needed, the JSON
     Schema is regenerated when `packages/core/src/schema.ts` changed, the
     webview is rebuilt when core or webview sources changed, and only the
     esbuild bundles whose metafile lists a changed file are rebuilt. In
     `ExtensionMode.Development`, a changed `dist/extension.cjs` triggers
     `workbench.action.reloadWindow` automatically, and open editor webviews
     refresh with cache-busted asset URLs while keeping the strict CSP.

The dev watchers in `packages/extension/src/dev-reload.ts` are disabled outside
`vscode.ExtensionMode.Development`.

## Verification by change type

| Change | Minimum verification |
| --- | --- |
| Documentation only | `pnpm docs:check` |
| Schema/assets/protocol | `pnpm test`, `pnpm typecheck`, `pnpm build` |
| Git collaboration/merge driver | Previous checks plus the extension integration tests; manually configure, merge, resolve, stage, and remove in a temporary repository. |
| Webview behavior | `pnpm typecheck`, `pnpm build`, manual Extension Development Host test |
| Rendering/motion | previous checks plus `node scripts/render-smoke.mjs`; inspect the contact sheet, PDF, and `slides/` exact-size PNG frames |
| Presentation/export | previous checks plus audience/presenter and PDF/PNG/PPTX/Web manual smoke tests; inspect native PPTX object editability and motion in PowerPoint, with LibreOffice as an additional compatibility check |
| MCP | `pnpm test`, `pnpm typecheck`, build, start bundled stdio server, and render one/many slides |
| Release | all checks on the target OS, then `pnpm package` and install the produced VSIX. Publish by pushing a tag that matches `packages/extension/package.json`. |

## Package a VSIX

Run:

```sh
pnpm package
```

The current-platform artifact is
`packages/extension/slidepix-deck-<target>-<version>.vsix`. Install that file
with **Extensions → … → Install from VSIX…** in both VS Code and Cursor before
publishing it.

Publish by pushing a tag that matches the extension version. `0.5.0` and
`v0.5.0` both match version `0.5.0`. A branch push does not publish.
`.github/workflows/publish.yml` checks the tag, runs the tests, then
`pnpm publish:all`. It attaches every platform VSIX to the GitHub release
for that tag, including when a registry upload fails after the packages exist.
A manual run of the same workflow publishes the Marketplace only: it skips
Open VSX and does not write the GitHub release.

The Marketplace no longer accepts a Personal Access Token from this workflow.
Create one Trusted Publishing policy at
[the publisher management page](https://marketplace.visualstudio.com/manage/publishers/)
for publisher `antoineperrin`:

- Policy name: `Release workflow`
- Repository owner: `AntoinePerrin25`
- Repository: `slidepix`
- Workflow: `publish.yml`
- Environment: leave this empty

The workflow requests an OIDC token and does not read `VSCE_PAT`. For a
private repository, the first successful run has to happen within 48 hours
after the policy is created. Store `OVSX_PAT` as an Actions secret for the
`antoineperrin` Open VSX namespace. Remove any stored Marketplace PAT.

`pnpm publish:all` builds the workspace once, packages `darwin-arm64`, and
derives `linux-x64`, `linux-arm64`, `win32-x64`, and `win32-arm64` from that
VSIX by swapping the iroh binary and `TargetPlatform`. It then publishes every
Marketplace VSIX in one `vsce publish --oidc` when `VSCE_PAT` is unset, and
uploads the same files to Open VSX. A target already present on either
registry is skipped. Pass targets after the script to publish a subset:
`pnpm --filter slidepix-deck publish:all -- darwin-arm64`.
The first target is the one `vsce package` builds; the rest are derived from
it. Open VSX alone uses `pnpm publish:ovsx` and needs only `OVSX_PAT`.
Those uploads still run concurrently, one per target. Without `VSCE_PAT`,
a local run stops and tells you to push the version tag. When `VSCE_PAT` is
set, `vsce` receives that token instead of using trusted publishing.

## Generated-output discipline

Never patch `dist`, `media`, or the generated JSON Schema.
Change their sources and rebuild. The complete generated-file table and all
script responsibilities are in [architecture.md](../architecture.md).
