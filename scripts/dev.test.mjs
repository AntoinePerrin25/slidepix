import * as path from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isWatchedSource, rebuildPlan } from "./dev.mjs";

const repoDir = path.resolve(import.meta.dirname, "..");

describe("pnpm dev rebuild plan", () => {
  it("watches TypeScript, CSS, and JSON sources", () => {
    assert.equal(isWatchedSource(path.join(repoDir, "packages/core/src/render.ts")), true);
    assert.equal(isWatchedSource(path.join(repoDir, "packages/webview/src/App.tsx")), true);
    assert.equal(isWatchedSource(path.join(repoDir, "packages/webview/src/styles.css")), true);
    assert.equal(isWatchedSource(path.join(repoDir, "packages/core/src/render.js")), false);
  });

  it("rebuilds core and webview after a core source change, and only matching extension bundles", () => {
    const renderFile = path.join(repoDir, "packages/core/src/render.ts");
    const editorFile = path.join(repoDir, "packages/extension/src/editor.ts");
    const appFile = path.join(repoDir, "packages/webview/src/App.tsx");
    const bundles = [
      { name: "extension", inputs: new Set([editorFile, renderFile]) },
      { name: "merge-driver", inputs: new Set([renderFile]) },
      { name: "mcp", inputs: new Set([renderFile]) }
    ];

    assert.deepEqual(rebuildPlan([renderFile], bundles), {
      core: true,
      schema: false,
      webview: true,
      extension: ["extension", "merge-driver", "mcp"]
    });
    assert.deepEqual(rebuildPlan([editorFile], bundles), {
      core: false,
      schema: false,
      webview: false,
      extension: ["extension"]
    });
    assert.deepEqual(rebuildPlan([appFile], bundles), {
      core: false,
      schema: false,
      webview: true,
      extension: []
    });
    assert.equal(rebuildPlan([path.join(repoDir, "packages/core/src/schema.ts")], bundles).schema, true);
  });
});
