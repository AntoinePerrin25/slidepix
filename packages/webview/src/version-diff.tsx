import { parseDeckText, type Deck, type HostToWebviewMessage, type MediaStorage, type Slide, type SlideElement } from "@slidepix/core";
import { useMemo, useState } from "react";
import { SlideView } from "./SlideView";

type VersionDiffResult = Extract<HostToWebviewMessage, { type: "versionDiffResult" }>;

export type ElementChange = { kind: "added" | "removed" | "modified"; id: string; label: string };

export function VersionDiffPanel({ result, onClose, resolveAsset }: { result: VersionDiffResult; onClose: () => void; resolveAsset?: (source: string, storage: MediaStorage) => string }) {
  const before = result.status === "different" ? parseDeckText(result.committed ?? "") : undefined;
  const after = result.status === "different" ? parseDeckText(result.current ?? "") : undefined;
  const slides = before?.ok && after?.ok ? changedSlides(before.deck, after.deck) : [];
  const [index, setIndex] = useState(0);
  const current = slides[Math.min(index, Math.max(0, slides.length - 1))];
  return (
    <section className="version-diff" role="dialog" aria-label="Changes from the committed version">
      <header>
        <strong>Changes from the committed version</strong>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      {result.status === "same" && <p>The open file matches the committed version.</p>}
      {result.status === "untracked" && <p>This file is not in the committed history yet.</p>}
      {result.status === "unavailable" && <p>{result.message ?? "The committed version is unavailable."}</p>}
      {result.status === "different" && (!before?.ok || !after?.ok) && <p>One of the versions could not be read as a deck.</p>}
      {result.status === "different" && before?.ok && after?.ok && slides.length === 0 && <p>The slides match. Other deck fields changed.</p>}
      {current && before?.ok && after?.ok && (
        <div className="version-diff-body">
          <div className="version-diff-nav">
            <button type="button" disabled={index <= 0} onClick={() => setIndex((value) => value - 1)}>Previous</button>
            <span>{current.title} · {index + 1}/{slides.length}</span>
            <button type="button" disabled={index >= slides.length - 1} onClick={() => setIndex((value) => value + 1)}>Next</button>
          </div>
          <div className="version-diff-slides">
            <DiffSlide label="Committed" deck={before.deck} slide={current.before} marks={current.changes} side="before" resolveAsset={resolveAsset} />
            <DiffSlide label="Current" deck={after.deck} slide={current.after} marks={current.changes} side="after" resolveAsset={resolveAsset} />
          </div>
          <ul className="version-diff-changes">
            {current.changes.map((change) => <li key={`${change.kind}:${change.id}`} className={`version-diff-${change.kind}`}>{change.kind}: {change.label}</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}

function DiffSlide({ label, deck, slide, marks, side, resolveAsset }: { label: string; deck: Deck; slide?: Slide; marks: ElementChange[]; side: "before" | "after"; resolveAsset?: (source: string, storage: MediaStorage) => string }) {
  const ids = useMemo(() => new Set(marks.filter((mark) => side === "before" ? mark.kind !== "added" : mark.kind !== "removed").map((mark) => mark.id)), [marks, side]);
  if (!slide) return <figure className="version-diff-pane"><figcaption>{label}</figcaption><p>Slide removed</p></figure>;
  const page = deck.size;
  const scale = 360 / page.width;
  return (
    <figure className="version-diff-pane">
      <figcaption>{label}</figcaption>
      <div className="version-diff-stage" style={{ width: page.width * scale, height: page.height * scale }}>
        <div style={{ width: page.width, height: page.height, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <SlideView deck={deck} slide={slide} resolveAsset={resolveAsset} emphasizedIds={[...ids]} />
        </div>
        {slide.elements.filter((element) => ids.has(element.id)).map((element) => {
          const change = marks.find((mark) => mark.id === element.id);
          return <i key={element.id} className={`version-diff-mark version-diff-mark-${change?.kind ?? "modified"}`} style={{ left: element.x * scale, top: element.y * scale, width: element.width * scale, height: element.height * scale }} />;
        })}
      </div>
    </figure>
  );
}

export function changedSlides(before: Deck, after: Deck): { title: string; before?: Slide; after?: Slide; changes: ElementChange[] }[] {
  const beforeById = new Map(before.slides.map((slide) => [slide.id, slide]));
  const afterById = new Map(after.slides.map((slide) => [slide.id, slide]));
  const ids = [...new Set([...before.slides.map((slide) => slide.id), ...after.slides.map((slide) => slide.id)])];
  return ids.flatMap((id) => {
    const left = beforeById.get(id);
    const right = afterById.get(id);
    const changes = elementChanges(left?.elements ?? [], right?.elements ?? []);
    if (!changes.length && JSON.stringify(left) === JSON.stringify(right)) return [];
    return [{ title: right?.title || left?.title || "Slide", before: left, after: right, changes }];
  });
}

export function elementChanges(before: readonly SlideElement[], after: readonly SlideElement[]): ElementChange[] {
  const left = matchElements(before);
  const right = matchElements(after);
  const keys = new Set([...left.keys(), ...right.keys()]);
  const changes: ElementChange[] = [];
  for (const key of keys) {
    const previous = left.get(key);
    const next = right.get(key);
    if (previous && !next) changes.push({ kind: "removed", id: previous.id, label: labelOf(previous) });
    else if (!previous && next) changes.push({ kind: "added", id: next.id, label: labelOf(next) });
    else if (previous && next && JSON.stringify(previous) !== JSON.stringify(next)) changes.push({ kind: "modified", id: next.id, label: labelOf(next) });
  }
  return changes;
}

function matchElements(elements: readonly SlideElement[]): Map<string, SlideElement> {
  const names = new Map<string, number>();
  for (const element of elements) {
    const name = element.name?.trim();
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  }
  const matched = new Map<string, SlideElement>();
  for (const element of elements) {
    const name = element.name?.trim();
    matched.set(name && names.get(name) === 1 ? `name:${name}` : `id:${element.id}`, element);
  }
  return matched;
}

function labelOf(element: SlideElement): string {
  return element.name?.trim() || `${element.type} ${element.id.slice(0, 6)}`;
}
