import { realpathSync } from "node:fs";
import { realpath } from "node:fs/promises";
import * as path from "node:path";
import { type MediaStorage } from "@slidepix/core";
import { deckAssetDirectory, resolveMediaPath } from "@slidepix/core/assets";

export class MediaMissingError extends Error {
  constructor(reference: string) {
    super(`Missing media file: ${path.basename(reference)}`);
    this.name = "MediaMissingError";
  }
}

export class MediaEscapeError extends Error {
  constructor() {
    super("Media path escapes the allowed workspace roots.");
    this.name = "MediaEscapeError";
  }
}

/** Call the shared resolver, then reject a real path that leaves the root it allowed. */
export async function resolveContainedMediaPath(
  deckPath: string,
  reference: string,
  storage: MediaStorage = "embedded",
  allowedLinkedRoots: string[] = [path.dirname(deckPath)]
): Promise<string> {
  const resolved = resolveMediaPath(deckPath, reference, storage, allowedLinkedRoots);
  const real = await existingRealpath(resolved, reference);
  assertInside(real, await allowedRealRoots(deckPath, storage, allowedLinkedRoots));
  return real;
}

export function resolveContainedMediaPathSync(
  deckPath: string,
  reference: string,
  storage: MediaStorage = "embedded",
  allowedLinkedRoots: string[] = [path.dirname(deckPath)]
): string {
  const resolved = resolveMediaPath(deckPath, reference, storage, allowedLinkedRoots);
  let real: string;
  try {
    real = realpathSync(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new MediaMissingError(reference);
    throw error;
  }
  assertInside(real, allowedRealRootsSync(deckPath, storage, allowedLinkedRoots));
  return real;
}

async function allowedRealRoots(deckPath: string, storage: MediaStorage, allowedLinkedRoots: string[]): Promise<string[]> {
  const roots = storage === "embedded"
    ? [deckAssetDirectory(deckPath)]
    : (allowedLinkedRoots.length ? allowedLinkedRoots : [path.dirname(deckPath)]);
  return Promise.all(roots.map((root) => canonical(root)));
}

function allowedRealRootsSync(deckPath: string, storage: MediaStorage, allowedLinkedRoots: string[]): string[] {
  const roots = storage === "embedded"
    ? [deckAssetDirectory(deckPath)]
    : (allowedLinkedRoots.length ? allowedLinkedRoots : [path.dirname(deckPath)]);
  return roots.map((root) => canonicalSync(root));
}

async function canonical(root: string): Promise<string> {
  try {
    return await realpath(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return path.resolve(root);
    throw error;
  }
}

function canonicalSync(root: string): string {
  try {
    return realpathSync(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return path.resolve(root);
    throw error;
  }
}

async function existingRealpath(logical: string, reference: string): Promise<string> {
  try {
    return await realpath(logical);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new MediaMissingError(reference);
    throw error;
  }
}

function assertInside(real: string, roots: string[]): void {
  if (!roots.some((root) => real === root || real.startsWith(`${root}${path.sep}`))) throw new MediaEscapeError();
}
