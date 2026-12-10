import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createRequire } from "node:module";
import { currentTarget, nativeFile, resolveNativeBinary } from "../packages/extension/scripts/stage-native.mjs";

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.resolve(process.argv[2] ?? "");
if (!destination) throw new Error("Usage: node jetbrains/stage-runtime.mjs <destination>");

const nodeVersion = "v22.23.5";
const nodeTargets = {
  "linux-x64": "linux-x64",
  "linux-arm64": "linux-arm64",
  "darwin-arm64": "darwin-arm64",
  "darwin-x64": "darwin-x64",
  "win32-x64": "win-x64",
  "win32-arm64": "win-arm64"
};

await mkdir(destination, { recursive: true });
await buildHost();
await buildWebview();
await copyEngine();
await copyMedia();
await copySkills();
await copyIroh();
await installNode();
await writeManifest();

async function buildHost() {
  const engine = path.join(repo, "packages/host/dist/engine.cjs");
  try {
    await readFile(engine);
  } catch {
    await exec("pnpm", ["--filter", "@slidepix/host", "build"], { cwd: repo });
  }
}

async function buildWebview() {
  const bundle = path.join(repo, "packages/extension/media/webview.js");
  try {
    await readFile(bundle);
  } catch {
    await exec("pnpm", ["--filter", "@slidepix/core", "build"], { cwd: repo });
    await exec("pnpm", ["--filter", "@slidepix/webview", "build"], { cwd: repo });
  }
}

async function copyEngine() {
  const source = path.join(repo, "packages/host/dist");
  const target = path.join(destination, "engine");
  await mkdir(target, { recursive: true });
  for (const name of ["engine.cjs", "engine.cjs.map", "merge-driver.cjs", "mcp.cjs"]) {
    await cp(path.join(source, name), path.join(target, name));
  }
}

async function copyMedia() {
  await cp(path.join(repo, "packages/extension/media"), path.join(destination, "media"), { recursive: true });
}

async function copySkills() {
  const target = path.join(destination, "skills");
  await mkdir(target, { recursive: true });
  for (const name of ["slidepix-pres", "slidepix-mcp-review"]) {
    await cp(path.join(repo, ".agents/skills", name), path.join(target, name), { recursive: true });
  }
}

async function copyIroh() {
  const targetName = currentTarget();
  const binary = resolveNativeBinary(targetName);
  const file = nativeFile(targetName);
  const target = path.join(destination, "engine", "native", "iroh");
  await mkdir(target, { recursive: true });
  if (!binary || !file) {
    console.log(`No iroh binary for ${targetName}. Live collaboration will report that it is unavailable.`);
    return;
  }
  const loader = createRequire(path.join(repo, "packages/extension/package.json")).resolve("@number0/iroh");
  await cp(loader, path.join(target, "index.js"));
  await cp(binary, path.join(target, file));
}

async function installNode() {
  const nodeName = process.platform === "win32" ? "node.exe" : "node";
  const target = path.join(destination, "node", "bin", nodeName);
  try {
    await readFile(target);
    return;
  } catch { /* download once */ }
  const dist = nodeTargets[`${process.platform}-${process.arch}`];
  if (!dist) throw new Error(`No bundled Node runtime for ${process.platform}/${process.arch}.`);
  const archiveName = process.platform === "win32"
    ? `node-${nodeVersion}-${dist}.zip`
    : `node-${nodeVersion}-${dist}.tar.xz`;
  const archive = path.join(destination, archiveName);
  const url = `https://nodejs.org/dist/${nodeVersion}/${archiveName}`;
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not download ${url}: ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  const extracted = path.join(destination, "node-extract");
  await mkdir(extracted, { recursive: true });
  if (archive.endsWith(".zip")) await exec("unzip", ["-q", archive, "-d", extracted]);
  else await exec("tar", ["-xJf", archive, "-C", extracted]);
  const unpacked = (await readdir(extracted)).find((name) => name.startsWith("node-"));
  if (!unpacked) throw new Error("The Node archive did not contain a runtime.");
  await mkdir(path.dirname(target), { recursive: true });
  const binary = process.platform === "win32"
    ? path.join(extracted, unpacked, "node.exe")
    : path.join(extracted, unpacked, "bin", "node");
  await cp(binary, target);
  if (process.platform !== "win32") await exec("chmod", ["755", target]);
}

async function writeManifest() {
  const files = [];
  await walk(destination, "");
  await writeFile(path.join(destination, "manifest.txt"), `${files.sort().join("\n")}\n`);

  async function walk(directory, prefix) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === "manifest.txt" || entry.name.startsWith("node-v") || entry.name === "node-extract") continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative);
      else if (entry.isFile()) files.push(relative);
    }
  }
}
