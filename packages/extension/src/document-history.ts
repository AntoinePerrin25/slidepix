import { mergeDecksLive, parseDeckText, type Deck, type DeckMergeResolution, type HistoryEdit, type Slide, type SlideElement } from "@slidepix/core";

export const MAX_DOCUMENT_HISTORY = 50;

export type HistoryStep = { before: string; after: string; label: string };

export type DocumentHistory = {
  past: HistoryStep[];
  future: HistoryStep[];
};

export type HistoryRestore =
  | { history: DocumentHistory; text: string }
  | { history: DocumentHistory; error: string };

export function emptyDocumentHistory(): DocumentHistory {
  return { past: [], future: [] };
}

export function recordDocumentEdit(history: DocumentHistory, previousText: string, nextText: string): DocumentHistory {
  if (previousText === nextText) return history;
  const past = [...history.past, { before: previousText, after: nextText, label: describeDocumentChange(previousText, nextText) }];
  if (past.length > MAX_DOCUMENT_HISTORY) past.splice(0, past.length - MAX_DOCUMENT_HISTORY);
  return { past, future: [] };
}

export function undoDocument(history: DocumentHistory, currentText: string): HistoryRestore | undefined {
  const step = history.past.at(-1);
  if (!step) return undefined;
  const reverted = revertText(step.after, currentText, step.before);
  const next = { past: history.past.slice(0, -1), future: [...history.future, step] };
  if (!reverted.ok) return { history, error: reverted.error };
  return { history: next, text: reverted.text };
}

export function redoDocument(history: DocumentHistory, currentText: string): HistoryRestore | undefined {
  const step = history.future.at(-1);
  if (!step) return undefined;
  const restored = revertText(step.before, currentText, step.after);
  const next = { past: [...history.past, step], future: history.future.slice(0, -1) };
  if (!restored.ok) return { history, error: restored.error };
  return { history: next, text: restored.text };
}

export function historyFlags(history: DocumentHistory): { canUndo: boolean; canRedo: boolean; edits: HistoryEdit[] } {
  const past = history.past.map((step, index) => ({ label: step.label, undone: false, current: index === history.past.length - 1 }));
  const future = [...history.future].reverse().map((step) => ({ label: step.label, undone: true, current: false }));
  return { canUndo: past.length > 0, canRedo: future.length > 0, edits: [...past, ...future] };
}

export function describeDocumentChange(beforeText: string, afterText: string): string {
  const before = parseDeckText(beforeText);
  const after = parseDeckText(afterText);
  if (!before.ok || !after.ok) return "Edited the deck";
  const notes = unique(describeDeckChange(before.deck, after.deck));
  if (notes.length === 0) return "Edited the deck";
  if (notes.length <= 2) return notes.join(" · ");
  return `${notes[0]} · ${notes.length - 1} more changes`;
}

function describeDeckChange(before: Deck, after: Deck): string[] {
  const notes: string[] = [];
  if (before.metadata.title !== after.metadata.title) notes.push(`Renamed the deck to ${after.metadata.title}`);
  if (before.metadata.author !== after.metadata.author || before.metadata.description !== after.metadata.description) notes.push("Edited the deck details");
  if (JSON.stringify(before.theme) !== JSON.stringify(after.theme)) notes.push("Changed the theme");
  if (JSON.stringify(before.size) !== JSON.stringify(after.size)) notes.push("Changed the page size");
  if (JSON.stringify(before.header) !== JSON.stringify(after.header)) notes.push("Edited the header");
  if (JSON.stringify(before.footer) !== JSON.stringify(after.footer)) notes.push("Edited the footer");
  if (JSON.stringify(before.pageNumbers) !== JSON.stringify(after.pageNumbers)) notes.push("Edited page numbers");
  if (JSON.stringify(before.bibliography) !== JSON.stringify(after.bibliography)) notes.push("Edited the bibliography");
  if (JSON.stringify(before.layouts) !== JSON.stringify(after.layouts)) notes.push("Edited a layout");
  if (JSON.stringify(before.components) !== JSON.stringify(after.components)) notes.push("Edited a component");
  notes.push(...describeSlides(before.slides, after.slides));
  return notes;
}

function describeSlides(before: Slide[], after: Slide[]): string[] {
  const notes: string[] = [];
  const beforeIds = before.map((slide) => slide.id);
  const afterIds = after.map((slide) => slide.id);
  const added = after.filter((slide) => !beforeIds.includes(slide.id));
  const removed = before.filter((slide) => !afterIds.includes(slide.id));
  if (added.length === 1) notes.push(`Added slide ${added[0]!.title}`);
  else if (added.length > 1) notes.push(`Added ${added.length} slides`);
  if (removed.length === 1) notes.push(`Removed slide ${removed[0]!.title}`);
  else if (removed.length > 1) notes.push(`Removed ${removed.length} slides`);
  if (added.length === 0 && removed.length === 0 && beforeIds.join("\n") !== afterIds.join("\n")) notes.push("Reordered the slides");
  for (const slide of after) {
    const prior = before.find((item) => item.id === slide.id);
    if (prior) notes.push(...describeSlide(prior, slide));
  }
  return notes;
}

function describeSlide(before: Slide, after: Slide): string[] {
  const notes: string[] = [];
  const title = after.title || "Untitled slide";
  if (before.title !== after.title) notes.push(`Renamed slide to ${after.title}`);
  if (before.hidden !== after.hidden) notes.push(after.hidden ? `Hid ${title}` : `Showed ${title}`);
  if (before.orientation !== after.orientation) notes.push(`Set ${title} to ${after.orientation}`);
  if (before.notes !== after.notes) notes.push(`Edited notes on ${title}`);
  if (JSON.stringify(before.transition) !== JSON.stringify(after.transition)) notes.push(`Changed the transition on ${title}`);
  if ((before.background ?? "") !== (after.background ?? "") || JSON.stringify(before.backgroundImage ?? null) !== JSON.stringify(after.backgroundImage ?? null)) notes.push(`Changed the background of ${title}`);
  if (JSON.stringify(before.timeline) !== JSON.stringify(after.timeline) || JSON.stringify(before.animationGroups) !== JSON.stringify(after.animationGroups)) notes.push(`Edited animations on ${title}`);
  for (const note of describeElements(before.elements, after.elements)) notes.push(`${note} on ${title}`);
  return notes;
}

function describeElements(before: SlideElement[], after: SlideElement[]): string[] {
  const notes: string[] = [];
  const beforeIds = new Set(before.map((element) => element.id));
  const afterIds = new Set(after.map((element) => element.id));
  const added = after.filter((element) => !beforeIds.has(element.id));
  const removed = before.filter((element) => !afterIds.has(element.id));
  if (added.length === 1) notes.push(`Added ${elementName(added[0]!)}`);
  else if (added.length > 1) notes.push(`Added ${added.length} elements`);
  if (removed.length === 1) notes.push(`Removed ${elementName(removed[0]!)}`);
  else if (removed.length > 1) notes.push(`Removed ${removed.length} elements`);
  const changed = after.filter((element) => {
    const prior = before.find((item) => item.id === element.id);
    return prior !== undefined && JSON.stringify(prior) !== JSON.stringify(element);
  });
  if (changed.length === 1) notes.push(`Edited ${elementName(changed[0]!)}`);
  else if (changed.length > 1) notes.push(`Edited ${changed.length} elements`);
  return notes;
}

function elementName(element: SlideElement): string {
  return element.name?.trim() || element.type;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function revertText(expected: string, current: string, target: string): { ok: true; text: string } | { ok: false; error: string } {
  if (current === expected) return { ok: true, text: target };
  const merged = mergeDocumentTexts(expected, current, target, "theirs");
  return merged.ok ? { ok: true, text: merged.text } : { ok: false, error: merged.error };
}

function mergeDocumentTexts(
  baseText: string,
  oursText: string,
  theirsText: string,
  prefer: Exclude<DeckMergeResolution, "base">
): { ok: true; text: string } | { ok: false; error: string } {
  const base = parseDeckText(baseText);
  const ours = parseDeckText(oursText);
  const theirs = parseDeckText(theirsText);
  if (!base.ok || !ours.ok || !theirs.ok) {
    return { ok: false, error: "SlidePix could not undo because the deck text is not a valid document." };
  }
  const merged = mergeDecksLive(base.deck, ours.deck, theirs.deck, prefer);
  if (!merged.ok || !merged.text) {
    return { ok: false, error: "SlidePix could not undo without overwriting another change." };
  }
  return { ok: true, text: merged.text };
}
