import { execFileSync } from "node:child_process";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(scriptDir, "..");
const repoDir = path.resolve(extensionDir, "../..");
const coreSrcDir = path.join(repoDir, "packages/core/src");

function runScript(scriptName) {
  execFileSync(process.execPath, [path.join(scriptDir, scriptName)], {
    cwd: extensionDir,
    stdio: "inherit"
  });
}

runScript("generate-schema.mjs");
runScript("copy-skills.mjs");

const contexts = await Promise.all([
  esbuild.context({
    entryPoints: [path.join(extensionDir, "src/extension.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["vscode", "@number0/iroh"],
    outfile: path.join(extensionDir, "dist/extension.cjs"),
    sourcemap: true,
    logLevel: "info"
  }),
  esbuild.context({
    entryPoints: [path.join(extensionDir, "src/merge-driver.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: path.join(extensionDir, "dist/merge-driver.cjs"),
    logLevel: "info"
  }),
  esbuild.context({
    entryPoints: [path.join(extensionDir, "../mcp/src/server.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: path.join(extensionDir, "dist/mcp.cjs"),
    banner: { js: "#!/usr/bin/env node" },
    logLevel: "info"
  })
]);

await Promise.all(contexts.map((ctx) => ctx.watch()));
runScript("stage-native.mjs");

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
  if (schemaTimer) clearTimeout(schemaTimer);
  schemaWatcher.close();
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
