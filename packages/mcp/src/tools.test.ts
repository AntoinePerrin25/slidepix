import { describe, expect, it } from "vitest";
import { createDeck, duplicateSlide } from "@slidepix/core";
import { selectSlides } from "./tools";

describe("MCP slide selection", () => {
  it("selects by 1-based index and id", () => {
    const deck = createDeck();
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    expect(selectSlides(deck, undefined, [2])[0]!.id).toBe(deck.slides[1]!.id);
    expect(selectSlides(deck, [deck.slides[0]!.id])[0]!.id).toBe(deck.slides[0]!.id);
  });

  it("rejects unknown selections", () => {
    const deck = createDeck();
    expect(() => selectSlides(deck, ["missing"])).toThrow(/Unknown/);
    expect(() => selectSlides(deck, undefined, [8])).toThrow(/out of range/);
  });

  it("includes hidden slides when no filter is given", () => {
    const deck = createDeck();
    deck.slides[0]!.hidden = true;
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    expect(selectSlides(deck).map((slide) => slide.id)).toEqual(deck.slides.map((slide) => slide.id));
  });

  it("selects nothing from an empty filter", () => {
    const deck = createDeck();
    expect(selectSlides(deck, [])).toEqual([]);
    expect(selectSlides(deck, undefined, [])).toEqual([]);
  });

  it("rejects slideIds and indices together", () => {
    const deck = createDeck();
    expect(() => selectSlides(deck, [deck.slides[0]!.id], [1])).toThrow(/not both/);
    expect(() => selectSlides(deck, [], [])).toThrow(/not both/);
  });

  it("returns index selections in deck order", () => {
    const deck = createDeck();
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    expect(selectSlides(deck, undefined, [2, 1]).map((slide) => slide.id)).toEqual([
      deck.slides[0]!.id,
      deck.slides[1]!.id
    ]);
  });
});
