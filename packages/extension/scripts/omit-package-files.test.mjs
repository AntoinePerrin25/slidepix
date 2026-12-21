import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { omittedPackageFile, withOmittedPackageFiles } from "./omit-package-files.mjs";

const directories = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it("omits only generated source maps from the packaged dist tree", () => {
  expect(omittedPackageFile("dist/extension.cjs.map")).toBe(true);
  expect(omittedPackageFile("dist/extension.cjs")).toBe(false);
  expect(omittedPackageFile("media/webview.js")).toBe(false);
});

it("hides source maps while packaging and restores them afterwards", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "slidepix-omit-"));
  directories.push(root);
  await mkdir(path.join(root, "dist"), { recursive: true });
  await writeFile(path.join(root, "dist", "extension.cjs"), "bundle");
  await writeFile(path.join(root, "dist", "extension.cjs.map"), "map");

  const seen = await withOmittedPackageFiles(root, async () => {
    const bundle = await readFile(path.join(root, "dist", "extension.cjs"), "utf8");
    let mapPresent = true;
    try {
      await readFile(path.join(root, "dist", "extension.cjs.map"), "utf8");
    } catch {
      mapPresent = false;
    }
    return { bundle, mapPresent };
  });

  expect(seen).toEqual({ bundle: "bundle", mapPresent: false });
  expect(await readFile(path.join(root, "dist", "extension.cjs.map"), "utf8")).toBe("map");
});
