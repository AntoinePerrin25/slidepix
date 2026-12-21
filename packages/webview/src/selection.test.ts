import { describe, expect, it } from "vitest";
import { coveredBySelectedGroup, defersCanvasDrill, drillSelection, elementsAtPoint, keepsCurrentSelection, nextCanvasClick } from "./selection";
import { slidePointFromClient } from "./SlideView";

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
    expect(nextCanvasClick("front", stack, undefined, false, false)).toBe("front");
    expect(nextCanvasClick("front", stack, "front", true, false)).toBe("back");
    expect(nextCanvasClick("front", stack, "back", true, false)).toBe("front");
    expect(nextCanvasClick("back", stack, "back", true, false)).toBe("front");
    expect(nextCanvasClick("bottom", ["bottom"], "front", true, false)).toBe("bottom");
    expect(defersCanvasDrill(stack, "front", true, false)).toBe(true);
    expect(defersCanvasDrill(stack, "front", false, false)).toBe(false);
    expect(defersCanvasDrill(stack, "front", true, true)).toBe(false);
    expect(defersCanvasDrill(["front"], "front", true, false)).toBe(false);
  });

  it("keeps the three title boxes apart so a click on the bottom title does not hit the pair above", () => {
    const titles = [
      { id: "bottom", x: 119, y: 631, width: 1560, height: 300, z: 0 },
      { id: "top", x: 137, y: 209, width: 1560, height: 300, z: 0 },
      { id: "middle", x: 175, y: 231, width: 1560, height: 300, z: 0 }
    ];
    expect(elementsAtPoint(titles, 900, 780)).toEqual(["bottom"]);
    expect(elementsAtPoint(titles, 900, 400)).toEqual(["middle", "top"]);
    expect(nextCanvasClick("bottom", elementsAtPoint(titles, 900, 780), "middle", true, false)).toBe("bottom");
    expect(nextCanvasClick("middle", elementsAtPoint(titles, 900, 400), undefined, false, false)).toBe("middle");
  });

  it("treats the later element as frontmost when z values match", () => {
    expect(elementsAtPoint([
      { id: "bottom", x: 0, y: 0, width: 40, height: 40, z: 0 },
      { id: "top", x: 0, y: 0, width: 40, height: 40, z: 0 }
    ], 10, 10)).toEqual(["top", "bottom"]);
  });

  it("converts client coordinates to slide coordinates when getBoundingClientRect is unzoomed", () => {
    const page = { width: 1920, height: 1080 };
    const unzoomedSlide = {
      getBoundingClientRect: () => ({ left: 628, top: 462, width: 1920, height: 1080 })
    } as unknown as Element;
    const zoomedSlide = {
      getBoundingClientRect: () => ({ left: 314, top: 231, width: 960, height: 540 })
    } as unknown as Element;

    expect(slidePointFromClient(586, 530, page, unzoomedSlide, 0.5)).toEqual({ x: 544, y: 598 });
    expect(slidePointFromClient(586, 530, page, zoomedSlide, 0.5)).toEqual({ x: 544, y: 598 });
  });
});
