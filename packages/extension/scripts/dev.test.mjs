import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { bundlesDependingOn, inputsFromMetafile } from "./dev.mjs";

describe("dev rebuild selection", () => {
  it("resolves metafile inputs against the esbuild working directory", () => {
    const inputs = inputsFromMetafile({
      inputs: {
        "src/extension.ts": { bytes: 1 },
        "../core/src/render.ts": { bytes: 1 }
      }
    }, "/repo/packages/extension");

    expect(inputs.has(path.resolve("/repo/packages/extension/src/extension.ts"))).toBe(true);
    expect(inputs.has(path.resolve("/repo/packages/core/src/render.ts"))).toBe(true);
  });

  it("rebuilds only the bundles whose metafile lists the changed file", () => {
    const extensionFile = path.resolve("/repo/packages/extension/src/editor.ts");
    const renderFile = path.resolve("/repo/packages/core/src/render.ts");
    const bundles = [
      { name: "extension", inputs: new Set([extensionFile, renderFile]) },
      { name: "merge-driver", inputs: new Set([renderFile]) },
      { name: "mcp", inputs: new Set([renderFile]) }
    ];

    expect(bundlesDependingOn([extensionFile], bundles).map((bundle) => bundle.name)).toEqual(["extension"]);
    expect(bundlesDependingOn([renderFile], bundles).map((bundle) => bundle.name)).toEqual([
      "extension",
      "merge-driver",
      "mcp"
    ]);
    expect(bundlesDependingOn([path.resolve("/repo/packages/extension/src/editor.test.ts")], bundles)).toEqual([]);
  });
});
