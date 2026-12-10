import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { deckAssetDirectory } from "@slidepix/core/assets";
import type { IdeFiles } from "./ide.js";

export function nodeFiles(): IdeFiles {
  return {
    async readFile(filePath) { return new Uint8Array(await readFile(filePath)); },
    async writeFile(filePath, bytes) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, bytes);
    },
    async deleteFile(filePath) { await rm(filePath, { force: true }); },
    async stat(filePath) {
      try {
        const info = await stat(filePath);
        return { size: info.size, directory: info.isDirectory() };
      } catch {
        return undefined;
      }
    },
    async readDirectory(filePath) {
      const entries = await readdir(filePath, { withFileTypes: true });
      return entries.map((entry) => ({ name: entry.name, directory: entry.isDirectory() }));
    },
    async createDirectory(filePath) { await mkdir(filePath, { recursive: true }); }
  };
}

export async function storeEmbeddedBytes(files: IdeFiles, deckPath: string, bytes: Uint8Array, name: string, mime: string): Promise<string> {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const reference = `${hash}${safeExtension(name, mime)}`;
  const directory = deckAssetDirectory(deckPath);
  await files.createDirectory(directory);
  await files.writeFile(path.join(directory, reference), bytes);
  return reference;
}

export async function storeNamedAsset(files: IdeFiles, deckPath: string, bytes: Uint8Array, fileName: string): Promise<string> {
  const base = path.basename(fileName);
  if (base !== fileName || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(base)) throw new Error("Unsafe Manim output name.");
  const directory = deckAssetDirectory(deckPath);
  await files.createDirectory(directory);
  await files.writeFile(path.join(directory, base), bytes);
  return base;
}

export function isInside(root: string, target: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

export function mediaKind(filePath: string): "image" | "video" | undefined {
  const extension = path.extname(filePath).toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"].includes(extension)) return "image";
  if ([".mp4", ".webm", ".mov", ".m4v", ".ogv"].includes(extension)) return "video";
  return undefined;
}

function safeExtension(name: string, mime: string): string {
  const fromName = path.extname(name).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const known: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "text/x-bibtex": ".bib" };
  return known[mime] ?? ".bin";
}
