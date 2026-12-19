import { describe, expect, it } from "vitest";
import { coveredBySelectedGroup, drillSelection, elementsAtPoint, keepsCurrentSelection } from "./selection";

const elements = [
  { id: "group", type: "group" },
  { id: "title", type: "text", parentId: "group" },
  { id: "card", type: "shape" }
];

describe("selection gestures", () => {
  it("keeps a multi-selection when one of its members is pressed", () => {
    expect(keepsCurrentSelection(elements, ["title", "card"], "card", false)).toBe(true);
    expect(keepsCurrentSelection(elements, ["title", "card"], "card", true)).toBe(false);
  });

  it("keeps a selected group when one of its members is pressed", () => {
    expect(keepsCurrentSelection(elements, ["group"], "title", false)).toBe(true);
    expect(keepsCurrentSelection(elements, ["group"], "card", false)).toBe(false);
    expect([...coveredBySelectedGroup(elements, ["group"])]).toEqual(["title"]);
  });

  it("lists stacked elements from the front and drills to the one underneath", () => {
    const stack = elementsAtPoint([
      { id: "back", x: 0, y: 0, width: 40, height: 40, z: 1 },
      { id: "front", x: 10, y: 10, width: 40, height: 40, z: 3 },
      { id: "side", x: 80, y: 0, width: 20, height: 20, z: 2 },
      { id: "turned", x: 0, y: 80, width: 40, height: 10, rotation: 90, z: 4 }
    ], 20, 20);
    expect(stack).toEqual(["front", "back"]);
    expect(elementsAtPoint([{ id: "turned", x: 0, y: 80, width: 40, height: 10, rotation: 90, z: 4 }], 20, 90)).toEqual(["turned"]);
    expect(drillSelection(stack, undefined, false)).toBe("front");
    expect(drillSelection(stack, "front", true)).toBe("back");
    expect(drillSelection(stack, "back", true)).toBe("front");
    expect(drillSelection(stack, "front", false)).toBe("front");
  });

  it("treats the later element as frontmost when z values match", () => {
    expect(elementsAtPoint([
      { id: "bottom", x: 0, y: 0, width: 40, height: 40, z: 0 },
      { id: "top", x: 0, y: 0, width: 40, height: 40, z: 0 }
    ], 10, 10)).toEqual(["top", "bottom"]);
  });
});
