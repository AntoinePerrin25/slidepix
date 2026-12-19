import type { Deck, Slide, SlideElement } from "./schema.js";

export type DeckWarning = {
  key: string;
  slideId: string;
  elementId?: string;
  message: string;
};

/** Duplicate names on one slide, and a reused name whose type changes on the next visible slide. */
export function deckWarnings(deck: Deck): DeckWarning[] {
  const warnings: DeckWarning[] = [];
  const visible = deck.slides.filter((slide) => !slide.hidden);
  for (const slide of deck.slides) {
    const named = new Map<string, SlideElement[]>();
    for (const element of slide.elements) {
      const name = element.name?.trim();
      if (!name) continue;
      const group = named.get(name) ?? [];
      group.push(element);
      named.set(name, group);
    }
    for (const [name, group] of named) {
      if (group.length < 2) continue;
      warnings.push({
        key: `dup:${slide.id}:${name}`,
        slideId: slide.id,
        elementId: group[0]?.id,
        message: `Slide “${slide.title || "Untitled"}” has ${group.length} elements named “${name}”. Morph matches a name only when it is unique on the slide.`
      });
    }
  }
  for (let index = 1; index < visible.length; index += 1) {
    const previous = visible[index - 1]!;
    const current = visible[index]!;
    for (const element of namedUnique(current)) {
      const earlier = namedUnique(previous).find((item) => item.name === element.name);
      if (!earlier || earlier.type === element.type) continue;
      warnings.push({
        key: `type:${previous.id}:${current.id}:${element.name}`,
        slideId: current.id,
        elementId: element.id,
        message: `“${element.name}” is a ${earlier.type} on “${previous.title || "Untitled"}” and a ${element.type} on “${current.title || "Untitled"}”. Morph will not match those two objects.`
      });
    }
  }
  return warnings;
}

function namedUnique(slide: Slide): { id: string; name: string; type: SlideElement["type"] }[] {
  const counts = new Map<string, number>();
  for (const element of slide.elements) {
    const name = element.name?.trim();
    if (!name || element.hidden) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return slide.elements.flatMap((element) => {
    const name = element.name?.trim();
    if (!name || element.hidden || counts.get(name) !== 1) return [];
    return [{ id: element.id, name, type: element.type }];
  });
}
