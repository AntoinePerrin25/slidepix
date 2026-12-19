import { describe, expect, it } from "vitest";
import { createDeck, duplicateSlide } from "./schema.js";
import { deckWarnings } from "./warnings.js";

describe("deck warnings", () => {
  it("reports a repeated name on one slide", () => {
    const deck = createDeck("Warnings");
    const title = deck.slides[0]!.elements[0]!;
    title.name = "Title";
    deck.slides[0]!.elements.push({ ...structuredClone(title), id: "copy", morphKey: "copy", name: "Title" });
    expect(deckWarnings(deck).map((item) => item.key)).toEqual([`dup:${deck.slides[0]!.id}:Title`]);
  });

  it("reports a name whose type changes on the next slide", () => {
    const deck = createDeck("Morph");
    deck.slides[0]!.elements[0]!.name = "Title";
    const next = duplicateSlide(deck.slides[0]!);
    next.elements = [{
      id: "picture", morphKey: "picture", name: "Title", type: "image",
      x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, z: 0, locked: false, hidden: false,
      src: "placeholder", storage: "embedded", crop: { x: 0, y: 0, width: 1, height: 1 },
      borderRadius: 0, edgeFade: 0, border: { width: 0, color: "transparent" }, lockAspectRatio: true
    }];
    deck.slides.push(next);
    expect(deckWarnings(deck).some((item) => item.message.includes("image"))).toBe(true);
  });
});
