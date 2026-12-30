import { spawn } from "node:child_process";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  bundlesDependingOn,
  createExtensionBundles,
  disposeExtensionBundles,
  rebuildExtensionBundles
} from "../packages/extension/scripts/dev.mjs";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const coreDir = path.join(repoDir, "packages/core");
const webviewDir = path.join(repoDir, "packages/webview");
const extensionDir = path.join(repoDir, "packages/extension");
const rebuildDebounceMs = 5000;

const watchRoots = [
  path.join(coreDir, "src"),
  path.join(webviewDir, "src"),
  path.join(extensionDir, "src"),
  path.join(repoDir, "packages/mcp/src")
];

export function isWatchedSource(filePath) {
  const normalized = filePath.replaceAll("\\", "/");
  if (normalized.endsWith(".d.ts")) return false;
  return /\.(?:ts|tsx|css|json)$/.test(normalized);
}

export function rebuildPlan(changedFiles, extensionBundles = []) {
  const files = changedFiles.map((file) => path.resolve(file));
  const coreSrcDir = path.join(coreDir, "src");
  const webviewSrcDir = path.join(webviewDir, "src");
  const coreChanged = files.some((file) => file === coreSrcDir || file.startsWith(coreSrcDir + path.sep));
  const webviewChanged = files.some((file) =>
    file === webviewSrcDir || file.startsWith(webviewSrcDir + path.sep) || file === path.join(webviewDir, "vite.config.ts")
  );
  const schemaChanged = files.some((file) => file === path.join(coreDir, "src/schema.ts"));
  const extensionTargets = extensionBundles.length === 0
    ? []
    : bundlesDependingOn(files, extensionBundles).map((bundle) => bundle.name);
  return {
    core: coreChanged,
    schema: schemaChanged,
    webview: coreChanged || webviewChanged,
    extension: extensionTargets
  };
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} failed${signal ? ` (${signal})` : ` with code ${code}`}`));
    });
  });
}

function runNodeScript(scriptPath, cwd) {
  return run(process.execPath, [scriptPath], cwd);
}

async function rebuildCore() {
  console.log("[dev] compiling @slidepix/core");
  await run("pnpm", ["exec", "tsc", "-p", "tsconfig.json", "--incremental", "--pretty", "false"], coreDir);
}

async function rebuildWebview() {
  console.log("[dev] building @slidepix/webview");
  await run("pnpm", ["exec", "vite", "build"], webviewDir);
}

async function generateSchema() {
  console.log("[dev] generating JSON Schema");
  await runNodeScript(path.join(extensionDir, "scripts/generate-schema.mjs"), extensionDir);
}

async function main() {
  await rebuildCore();
  await generateSchema();
  await runNodeScript(path.join(extensionDir, "scripts/copy-skills.mjs"), extensionDir);
  const bundles = await createExtensionBundles();
  await rebuildExtensionBundles(bundles);
  await runNodeScript(path.join(extensionDir, "scripts/stage-native.mjs"), extensionDir);
  await rebuildWebview();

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
    const unknownChange = changedFiles.some((file) => watchRoots.includes(file));
    const plan = unknownChange
      ? { core: true, schema: true, webview: true, extension: bundles.map((bundle) => bundle.name) }
      : rebuildPlan(changedFiles, bundles);
    if (!plan.core && !plan.webview && plan.extension.length === 0) {
      return;
    }
    rebuilding = true;
    const steps = [
      plan.core ? "core" : undefined,
      plan.schema ? "schema" : undefined,
      plan.webview ? "webview" : undefined,
      plan.extension.length > 0 ? plan.extension.join(", ") : undefined
    ].filter(Boolean);
    console.log(`[dev] rebuilding ${steps.join("; ")}`);
    try {
      if (plan.core) await rebuildCore();
      if (plan.schema) await generateSchema();
      if (plan.webview) await rebuildWebview();
      if (plan.extension.length > 0) await rebuildExtensionBundles(bundles, plan.extension);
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
      pendingFiles.add(rootDir);
      scheduleRebuild();
      return;
    }
    const changed = path.resolve(rootDir, String(filename));
    if (!isWatchedSource(changed) && changed !== path.join(webviewDir, "vite.config.ts")) return;
    const alreadyPending = pendingFiles.has(changed);
    pendingFiles.add(changed);
    if (!alreadyPending) {
      console.log(`[dev] change: ${path.relative(repoDir, changed)}; rebuild in ${rebuildDebounceMs / 1000}s`);
    }
    scheduleRebuild();
  }

  const watchers = watchRoots.map((dir) => {
    const watcher = watch(dir, { recursive: true }, (_event, filename) => {
      onSourceChange(dir, filename);
    });
    watcher.on("error", (error) => {
      console.error(`[dev] watcher error for ${dir}:`, error instanceof Error ? error.message : error);
    });
    return watcher;
  });

  const viteConfigWatcher = watch(webviewDir, (_event, filename) => {
    if (filename !== "vite.config.ts") return;
    onSourceChange(webviewDir, filename);
  });

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    viteConfigWatcher.close();
    for (const watcher of watchers) watcher.close();
    await disposeExtensionBundles(bundles);
    process.exit(0);
  }

  console.log(`[dev] watching core, webview, extension, and mcp sources; rebuilds wait ${rebuildDebounceMs / 1000}s after the last change`);
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  await main();
}
