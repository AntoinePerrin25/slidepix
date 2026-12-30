import { execFileSync } from "node:child_process";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(scriptDir, "..");
const repoDir = path.resolve(extensionDir, "../..");
const coreSrcDir = path.join(repoDir, "packages/core/src");
const mcpSrcDir = path.join(repoDir, "packages/mcp/src");
const extensionSrcDir = path.join(extensionDir, "src");
const rebuildDebounceMs = 5000;

export function inputsFromMetafile(metafile, absWorkingDir) {
  return new Set(Object.keys(metafile.inputs).map((input) => path.resolve(absWorkingDir, input)));
}

export function bundlesDependingOn(changedFiles, bundles) {
  return bundles.filter((bundle) => changedFiles.some((file) => bundle.inputs.has(file)));
}

function runScript(scriptName) {
  execFileSync(process.execPath, [path.join(scriptDir, scriptName)], {
    cwd: extensionDir,
    stdio: "inherit"
  });
}

function canonicalPath(filePath) {
  return path.resolve(filePath);
}

async function main() {
  runScript("generate-schema.mjs");
  runScript("copy-skills.mjs");

  const bundles = await createExtensionBundles();
  await rebuildExtensionBundles(bundles);
  runScript("stage-native.mjs");

  const pendingFiles = new Set();
  let rebuildTimer;
  let rebuilding = false;
  let rebuildQueued = false;

  async function flushRebuild() {
    rebuildTimer = undefined;
    if (rebuilding) {
      rebuildQueued = true;
      return;
    }
    const changedFiles = [...pendingFiles];
    pendingFiles.clear();
    const targets = bundlesDependingOn(changedFiles, bundles);
    if (targets.length === 0) {
      if (changedFiles.length > 0) {
        console.log(`[dev] no bundle depends on ${changedFiles.map((file) => path.relative(repoDir, file)).join(", ")}`);
      }
      return;
    }
    rebuilding = true;
    console.log(`[dev] rebuilding ${targets.map((bundle) => bundle.name).join(", ")}`);
    try {
      await rebuildExtensionBundles(bundles, [...targets.map((bundle) => bundle.name)]);
    } catch (error) {
      console.error("[dev] rebuild failed:", error instanceof Error ? error.message : error);
    } finally {
      rebuilding = false;
      if (rebuildQueued || pendingFiles.size > 0) {
        rebuildQueued = false;
        scheduleRebuild();
      }
    }
  }

  function scheduleRebuild() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      void flushRebuild();
    }, rebuildDebounceMs);
  }

  function onSourceChange(rootDir, filename) {
    if (!filename) {
      for (const bundle of bundles) {
        for (const input of bundle.inputs) pendingFiles.add(input);
      }
      scheduleRebuild();
      return;
    }
    const changed = canonicalPath(path.join(rootDir, String(filename)));
    if (bundlesDependingOn([changed], bundles).length === 0) return;
    const alreadyPending = pendingFiles.has(changed);
    pendingFiles.add(changed);
    if (!alreadyPending) {
      console.log(`[dev] change: ${path.relative(repoDir, changed)}; rebuild in ${rebuildDebounceMs / 1000}s`);
    }
    scheduleRebuild();
  }

  const watchers = [extensionSrcDir, coreSrcDir, mcpSrcDir].map((dir) => {
    const watcher = watch(dir, { recursive: true }, (_event, filename) => {
      onSourceChange(dir, filename);
    });
    watcher.on("error", (error) => {
      console.error(`[dev] watcher error for ${dir}:`, error instanceof Error ? error.message : error);
    });
    return watcher;
  });

  let schemaTimer;
  const schemaWatcher = watch(coreSrcDir, (_event, filename) => {
    if (filename !== "schema.ts") return;
    if (schemaTimer) clearTimeout(schemaTimer);
    schemaTimer = setTimeout(() => {
      schemaTimer = undefined;
      try {
        runScript("generate-schema.mjs");
      } catch (error) {
        console.error("[dev] schema generation failed:", error instanceof Error ? error.message : error);
      }
    }, 150);
  });

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    if (schemaTimer) clearTimeout(schemaTimer);
    schemaWatcher.close();
    for (const watcher of watchers) watcher.close();
    await disposeExtensionBundles(bundles);
    process.exit(0);
  }

  console.log(`[dev] watching extension, core, and mcp sources; rebuilds wait ${rebuildDebounceMs / 1000}s after the last change`);

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

export async function createExtensionBundles() {
  const builds = [
    {
      name: "extension",
      options: {
        entryPoints: [path.join(extensionDir, "src/extension.ts")],
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node20",
        external: ["vscode", "@number0/iroh"],
        outfile: path.join(extensionDir, "dist/extension.cjs"),
        sourcemap: true,
        logLevel: "info"
      }
    },
    {
      name: "merge-driver",
      options: {
        entryPoints: [path.join(extensionDir, "src/merge-driver.ts")],
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node20",
        outfile: path.join(extensionDir, "dist/merge-driver.cjs"),
        logLevel: "info"
      }
    },
    {
      name: "mcp",
      options: {
        entryPoints: [path.join(extensionDir, "../mcp/src/server.ts")],
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node20",
        outfile: path.join(extensionDir, "dist/mcp.cjs"),
        banner: { js: "#!/usr/bin/env node" },
        logLevel: "info"
      }
    }
  ];

  return Promise.all(builds.map(async (build) => {
    const ctx = await esbuild.context({
      ...build.options,
      absWorkingDir: extensionDir,
      metafile: true
    });
    return { name: build.name, ctx, inputs: new Set() };
  }));
}

export async function rebuildExtensionBundles(bundles, names) {
  const targets = names ? bundles.filter((bundle) => names.includes(bundle.name)) : bundles;
  await Promise.all(targets.map(async (bundle) => {
    const result = await bundle.ctx.rebuild();
    if (!result.metafile) {
      throw new Error(`[dev] ${bundle.name} rebuild produced no metafile`);
    }
    bundle.inputs = inputsFromMetafile(result.metafile, extensionDir);
  }));
  return targets;
}

export async function disposeExtensionBundles(bundles) {
  await Promise.all(bundles.map((bundle) => bundle.ctx.dispose()));
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  await main();
}
