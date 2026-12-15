import { mkdtemp, mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { deckAssetDirectory } from "@slidepix/core/assets";
import { resolveContainedMediaPath } from "./contained-media";

describe("contained media paths", () => {
  it("returns a file that stays inside the asset directory", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "slidepix-contained-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(assets);
    await writeFile(path.join(assets, "picture.png"), "pixels");
    await expect(resolveContainedMediaPath(deckPath, "picture.png", "embedded", [root])).resolves.toBe(await realpath(path.join(assets, "picture.png")));
  });

  it("rejects a symlink that leaves the asset directory", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "slidepix-contained-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(assets);
    const secret = path.join(root, "secret.txt");
    await writeFile(secret, "secret");
    await symlink(secret, path.join(assets, "picture.png"));
    await expect(resolveContainedMediaPath(deckPath, "picture.png", "embedded", [root])).rejects.toThrow(/escapes/);
  });
});
