import { describe, expect, it } from "vitest";
import { applyPlaceholder, elementCollections, isPlaceholderImage, paintLayoutElements, syncDeckGeometry, vectorsForPaint } from "./compose.js";
import { createDeck, elementSchema, type SlideElement } from "./schema.js";

function text(id: string, markdown: string, placeholder?: SlideElement["placeholder"]): SlideElement {
  return elementSchema.parse({ id, morphKey: id, type: "text", x: 0, y: 0, width: 100, height: 40, markdown, style: {}, placeholder });
}

describe("compose", () => {
  it("syncs connector anchors on slides, layouts, and components without changing the paint input", () => {
    const deck = createDeck("Geometry");
    const card = elementSchema.parse({ id: "card", morphKey: "card", type: "shape", shape: "rectangle", x: 20, y: 30, width: 80, height: 40 });
    const arrow = elementSchema.parse({
      id: "arrow", morphKey: "arrow", type: "vector", kind: "connector", x: 0, y: 0, width: 10, height: 10,
      from: { x: 0, y: 0, elementId: "card", anchor: "right" },
      to: { x: 10, y: 10, anchor: "center" }
    });
    deck.slides[0]!.elements = [card, structuredClone(arrow)];
    deck.layouts.stage = { name: "Stage", elements: [structuredClone(card), structuredClone(arrow)] };
    deck.components.mark = { name: "Mark", width: 100, height: 40, elements: [structuredClone(card), structuredClone(arrow)] };

    syncDeckGeometry(deck);

    for (const elements of [deck.slides[0]!.elements, deck.layouts.stage.elements, deck.components.mark.elements]) {
      const synced = elements.find((element) => element.type === "vector");
      expect(synced?.type === "vector" ? synced.from : undefined).toMatchObject({ x: 100, y: 50, elementId: "card" });
    }
    expect(elementCollections(deck).length).toBeGreaterThanOrEqual(3);

    const original = deck.slides[0]!.elements.find((element) => element.type === "vector");
    const painted = vectorsForPaint(deck.slides[0]!.elements);
    if (original?.type !== "vector" || painted[1]?.type !== "vector") throw new Error("expected a connector");
    painted[1].from = { x: 1, y: 1, anchor: "center" };
    expect(original.from).toMatchObject({ x: 100, y: 50 });
    expect(vectorsForPaint([card], deck.slides[0]!.elements)).toEqual([card]);
  });

  it("fills empty placeholders and routes slot media onto layout elements", () => {
    const deck = createDeck("Placeholders");
    const title = text("title", "Title", { role: "title", prompt: "Add a title" });
    const picture = elementSchema.parse({
      id: "picture", morphKey: "picture", type: "image", x: 0, y: 0, width: 10, height: 10, src: "placeholder", storage: "embedded",
      placeholder: { role: "image", prompt: "Drop" }
    });
    const plain = text("plain", "Kept");
    deck.slides[0]!.slots = {
      title: { markdown: "   " },
      picture: { src: "photo.png" }
    };
    expect(paintLayoutElements(deck.slides[0]!, undefined, "prompt")).toEqual([]);
    const prompted = paintLayoutElements(deck.slides[0]!, { name: "Stage", elements: [title, picture, plain] }, "prompt");
    expect(prompted[0]).toMatchObject({ type: "text", markdown: "Add a title" });
    expect(prompted[1]).toMatchObject({ type: "image", src: "photo.png", storage: "embedded" });
    expect(prompted[2]).toBe(plain);
    deck.slides[0]!.slots.title = { markdown: "Given" };
    deck.slides[0]!.slots.picture = { src: "linked.png", storage: "linked" };
    const filled = applyPlaceholder(title, deck.slides[0]!.slots.title, "blank");
    const linked = applyPlaceholder(picture, deck.slides[0]!.slots.picture, "blank");
    expect(filled).toMatchObject({ markdown: "Given" });
    expect(linked).toMatchObject({ src: "linked.png", storage: "linked" });
    expect(applyPlaceholder(text("empty", "   ", { role: "body", prompt: "Write" }), { markdown: "" }, "blank")).toMatchObject({ markdown: "" });
    expect(applyPlaceholder(picture, undefined, "prompt")).toBe(picture);
    expect(isPlaceholderImage(picture)).toBe(true);
    expect(isPlaceholderImage(title)).toBe(false);
  });
});
