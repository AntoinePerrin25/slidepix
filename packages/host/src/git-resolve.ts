import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import * as path from "node:path";
import { mergeDecks, parseDeckText, type DeckMergeResolution } from "@slidepix/core";
import { revisionForText } from "./document-revision.js";

const execFile = promisify(execFileCallback);

export interface GitResolveUi {
  warn(message: string): void;
  error(message: string): void;
  info(message: string): void;
  pick(title: string, placeholder: string, items: { id: DeckMergeResolution; label: string; description: string }[]): Promise<DeckMergeResolution | undefined>;
  confirm(message: string, button: string): Promise<boolean>;
  text(): string;
  apply(text: string, baseRevision: string): Promise<boolean>;
  save(): Promise<boolean>;
}

export async function resolveGitConflictAt(deckPath: string, ui: GitResolveUi): Promise<void> {
  const workingRevision = revisionForText(ui.text());
  const root = await findGitRoot(deckPath);
  if (!root) return ui.error("The active deck is not inside a Git repository, or Git is unavailable.");
  const relative = path.relative(root, deckPath).replaceAll(path.sep, "/");
  const stages = await Promise.all([1, 2, 3].map((stage) => gitShowStage(root, stage, relative)));
  if (stages.some((text) => text === undefined)) return ui.error("Git does not have base, ours, and theirs stages for this deck.");
  const parsed = stages.map((text) => parseDeckText(text!));
  if (parsed.some((result) => !result.ok)) return ui.error("One of Git's stored deck versions is invalid and cannot be semantically merged.");
  const decks = parsed.map((result) => result.ok ? result.deck : undefined);
  const base = decks[0];
  const ours = decks[1];
  const theirs = decks[2];
  if (!base || !ours || !theirs) return;

  const resolutions: Record<string, DeckMergeResolution> = {};
  let result = mergeDecks(base, ours, theirs, resolutions);
  while (!result.ok) {
    const conflict = result.conflicts[0];
    if (!conflict) return ui.error("SlidePix could not produce a valid merged deck.");
    const choice = await ui.pick(`Resolve ${conflict.kind}: ${conflict.path}`, conflict.message, [
      { id: "ours", label: "Keep ours", description: preview(conflict.ours) },
      { id: "theirs", label: "Use theirs", description: preview(conflict.theirs) },
      { id: "base", label: "Use base", description: preview(conflict.base) }
    ]);
    if (!choice) return;
    resolutions[conflict.id] = choice;
    result = mergeDecks(base, ours, theirs, resolutions);
  }

  if (revisionForText(ui.text()) !== workingRevision) return ui.warn("The deck changed while conflicts were being resolved. No resolution was applied; start the resolver again.");
  if (!await ui.apply(result.text, workingRevision)) return ui.error("The editor rejected the resolved SlidePix document.");
  if (await ui.confirm("The SlidePix conflict is resolved and validated.", "Stage resolved file")) {
    if (!await ui.save()) return ui.error("The resolved deck could not be saved, so it was not staged.");
    await git(root, ["add", "--", relative]);
    ui.info("The resolved SlidePix deck was staged.");
  }
}

export async function findGitRoot(filePath: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFile("git", ["-C", path.dirname(filePath), "rev-parse", "--show-toplevel"], { encoding: "utf8" });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await execFile("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

export async function gitValue(root: string, key: string): Promise<string | undefined> {
  try { return (await git(root, ["config", "--local", "--get", key])).trim() || undefined; } catch { return undefined; }
}

export async function gitUnset(root: string, key: string): Promise<void> {
  try { await git(root, ["config", "--local", "--unset-all", key]); } catch { /* Already absent. */ }
}

async function gitShowStage(root: string, stage: number, relative: string): Promise<string | undefined> {
  try { return await git(root, ["show", `:${stage}:${relative}`]); } catch { return undefined; }
}

function preview(value: unknown): string {
  if (value === undefined) return "(deleted)";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}
