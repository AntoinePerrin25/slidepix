import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";

export function omittedPackageFile(relativePath) {
  const normalized = relativePath.split(path.sep).join("/");
  return normalized.startsWith("dist/") && normalized.endsWith(".map");
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

export async function withOmittedPackageFiles(extensionRoot, run) {
  const dist = path.join(extensionRoot, "dist");
  const stash = await mkdtemp(path.join(tmpdir(), "slidepix-vsix-omit-"));
  const moved = [];
  try {
    for (const file of await listFiles(dist)) {
      const relative = path.relative(extensionRoot, file);
      if (!omittedPackageFile(relative)) continue;
      const destination = path.join(stash, relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await rename(file, destination);
      moved.push([file, destination]);
    }
    return await run();
  } finally {
    for (const [file, destination] of moved) {
      await mkdir(path.dirname(file), { recursive: true });
      await rename(destination, file);
    }
    await rm(stash, { recursive: true, force: true });
  }
}
