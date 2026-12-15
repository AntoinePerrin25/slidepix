import { readFile } from "node:fs/promises";
import { parseDeckText, type Deck, type Slide } from "@slidepix/core";

export async function loadDeck(deckPath: string): Promise<Deck> {
  const parsed = parseDeckText(await readFile(deckPath, "utf8"));
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.deck;
}

/** Ids and indices are returned in deck order. An empty array selects nothing. Both filters is an error. */
export function selectSlides(deck: Deck, slideIds?: string[], indices?: number[]): Slide[] {
  if (slideIds !== undefined && indices !== undefined) {
    throw new Error("Pass slideIds or indices, not both.");
  }
  if (slideIds !== undefined) {
    if (slideIds.length === 0) return [];
    const wanted = new Set(slideIds);
    const slides = deck.slides.filter((slide) => wanted.has(slide.id));
    const missing = slideIds.filter((id) => !slides.some((slide) => slide.id === id));
    if (missing.length) throw new Error(`Unknown slide IDs: ${missing.join(", ")}`);
    return slides;
  }
  if (indices !== undefined) {
    if (indices.length === 0) return [];
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 1 || index > deck.slides.length) {
        throw new Error(`Slide index ${index} is out of range (indices are 1-based).`);
      }
    }
    const wanted = new Set(indices);
    return deck.slides.filter((_, position) => wanted.has(position + 1));
  }
  return [...deck.slides];
}
