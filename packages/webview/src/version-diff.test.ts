import { describe, expect, it } from "vitest";
import { createDeck } from "@slidepix/core";
import { changedSlides, elementChanges } from "./version-diff";

describe("visual deck diff", () => {
  it("marks an added, removed, and modified element", () => {
    const deck = createDeck("Diff");
    const title = deck.slides[0]!.elements[0]!;
    const moved = { ...title, x: title.x + 40 };
    expect(elementChanges([title], [moved]).map((item) => item.kind)).toEqual(["modified"]);
    expect(elementChanges([title], []).map((item) => item.kind)).toEqual(["removed"]);
    expect(elementChanges([], [title]).map((item) => item.kind)).toEqual(["added"]);
  });

  it("lists only slides whose elements changed", () => {
    const before = createDeck("Diff");
    const after = structuredClone(before);
    after.slides[0]!.elements[0]!.x += 10;
    expect(changedSlides(before, after)).toHaveLength(1);
    expect(changedSlides(before, before)).toHaveLength(0);
  });
});
