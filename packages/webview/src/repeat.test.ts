import { elementSchema, groupElements, type SlideElement } from "@slidepix/core";
import { describe, expect, it } from "vitest";
import { applyRepeat, defaultRepeatSpec, planRepeat, repeatGrid, repeatSummary } from "./repeat";

function text(id: string, x: number, y: number, width = 100, height = 40, name?: string): SlideElement {
  return elementSchema.parse({
    id,
    morphKey: `${id}-morph`,
    name,
    type: "text",
    x,
    y,
    width,
    height,
    markdown: id,
    style: { fontFamily: "sans-serif", fontSize: 20, fontWeight: 400, color: "#111111", textAlign: "left", verticalAlign: "top" }
  });
}

describe("repeat grid", () => {
  it("keeps the box size and steps by the gap", () => {
    const grid = repeatGrid({ x: 10, y: 20 }, { mode: "step", columns: 3, rows: 2, gapX: 8, gapY: 8, padding: 0, width: 40, height: 20 });
    expect("error" in grid).toBe(false);
    if ("error" in grid) return;
    expect(grid.cells).toEqual([
      { x: 10, y: 20, width: 40, height: 20 },
      { x: 58, y: 20, width: 40, height: 20 },
      { x: 106, y: 20, width: 40, height: 20 },
      { x: 10, y: 48, width: 40, height: 20 },
      { x: 58, y: 48, width: 40, height: 20 },
      { x: 106, y: 48, width: 40, height: 20 }
    ]);
    expect(grid.frame).toEqual({ x: 10, y: 20, width: 136, height: 48 });
    expect(repeatSummary(grid, { mode: "step", columns: 3, rows: 2, gapX: 8, gapY: 8, padding: 0, width: 40, height: 20 })).toBe("3 columns by 2 rows. Each box is 40 × 20. The grid fills 136 × 48.");
  });

  it("fits equal cells inside a frame, leaving padding and gaps", () => {
    const grid = repeatGrid({ x: 0, y: 0 }, { mode: "fit", columns: 2, rows: 2, gapX: 10, gapY: 0, padding: 10, width: 200, height: 100 });
    expect("error" in grid).toBe(false);
    if ("error" in grid) return;
    expect(grid.cells).toEqual([
      { x: 10, y: 10, width: 85, height: 40 },
      { x: 105, y: 10, width: 85, height: 40 },
      { x: 10, y: 50, width: 85, height: 40 },
      { x: 105, y: 50, width: 85, height: 40 }
    ]);
    expect(grid.frame).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it("rejects a frame that cannot hold the padding", () => {
    const grid = repeatGrid({ x: 0, y: 0 }, { mode: "fit", columns: 2, rows: 1, gapX: 0, gapY: 0, padding: 20, width: 30, height: 40 });
    expect(grid).toEqual({ error: "The frame is too small for this padding and gap." });
  });

  it("rejects more than 64 copies", () => {
    const grid = repeatGrid({ x: 0, y: 0 }, { mode: "step", columns: 16, rows: 5, gapX: 0, gapY: 0, padding: 0, width: 10, height: 10 });
    expect(grid).toEqual({ error: "Repeat at most 64 copies at once." });
  });

  it("starts from a short row that still fits on the page", () => {
    expect(defaultRepeatSpec({ x: 0, y: 0, width: 100, height: 80 }, { width: 1000, height: 800 })).toMatchObject({ mode: "step", columns: 3, rows: 1 });
    expect(defaultRepeatSpec({ x: 900, y: 0, width: 100, height: 80 }, { width: 1000, height: 800 })).toMatchObject({ columns: 1, rows: 2 });
  });
});

describe("apply repeat", () => {
  it("duplicates a group of elements down the page and groups each extra tile", () => {
    const elements = [text("a", 0, 0, 80, 30, "Card"), text("b", 100, 10, 40, 20, "Note")];
    const result = applyRepeat(elements, ["a", "b"], { mode: "step", columns: 1, rows: 2, gapX: 12, gapY: 16, padding: 0, width: 140, height: 30 });
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.addedIds).toHaveLength(1);
    expect(elements).toHaveLength(5);
    const copyRoot = elements.find((element) => element.id === result.addedIds[0]);
    expect(copyRoot?.type).toBe("group");
    expect(copyRoot && "name" in copyRoot ? copyRoot.name : undefined).toBeUndefined();
    const children = elements.filter((element) => element.parentId === copyRoot?.id);
    expect(children.map((element) => element.type)).toEqual(["text", "text"]);
    expect(children.every((element) => element.name === undefined)).toBe(true);
    expect(elements.find((element) => element.id === "a")).toMatchObject({ name: "Card", x: 0, y: 0 });
    const copiedText = children.filter((element) => element.type === "text");
    expect(copiedText.find((element) => element.markdown === "a")).toMatchObject({ x: 0, y: 46 });
    expect(copiedText.find((element) => element.markdown === "b")).toMatchObject({ x: 100, y: 56 });
  });

  it("repeats an existing group as one tile", () => {
    const elements = [text("a", 0, 0, 40, 20), text("b", 50, 0, 40, 20)];
    const group = { id: "g", morphKey: "gm", type: "group" as const, x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, z: 0, locked: false, hidden: false };
    expect(groupElements(elements, ["a", "b"], group)).toBe(true);
    const result = applyRepeat(elements, ["g"], { mode: "step", columns: 2, rows: 1, gapX: 10, gapY: 0, padding: 0, width: 90, height: 20 });
    expect(result).toMatchObject({ scaled: false });
    if ("error" in result) return;
    expect(result.addedIds).toHaveLength(1);
    const copy = elements.find((element) => element.id === result.addedIds[0]);
    expect(copy).toMatchObject({ type: "group", x: 100, y: 0, width: 90, height: 20 });
    expect(elements.filter((element) => element.parentId === copy?.id)).toHaveLength(2);
  });

  it("resizes the original into the first cell of a frame", () => {
    const elements = [text("a", 10, 20, 100, 40)];
    const result = applyRepeat(elements, ["a"], { mode: "fit", columns: 1, rows: 1, gapX: 0, gapY: 0, padding: 8, width: 200, height: 80 });
    expect(result).toEqual({ addedIds: [], scaled: true });
    expect(elements[0]).toMatchObject({ x: 18, y: 28, width: 184, height: 64 });
  });

  it("moves an unbound connector with its tile", () => {
    const elements = [elementSchema.parse({
      id: "v",
      morphKey: "vm",
      type: "vector",
      kind: "connector",
      x: 0,
      y: 0,
      width: 80,
      height: 10,
      from: { x: 0, y: 5 },
      to: { x: 80, y: 5 },
      routing: "straight"
    })];
    const result = applyRepeat(elements, ["v"], { mode: "step", columns: 2, rows: 1, gapX: 20, gapY: 0, padding: 0, width: 80, height: 10 });
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    const copy = elements.find((element) => element.id === result.addedIds[0]);
    expect(copy?.type === "vector" && copy.from && copy.to).toBeTruthy();
    if (copy?.type !== "vector" || !copy.from || !copy.to) return;
    expect(copy.from).toMatchObject({ x: 100, y: 5 });
    expect(copy.to).toMatchObject({ x: 180, y: 5 });
  });

  it("does not repeat a locked selection", () => {
    const elements = [text("a", 0, 0)];
    elements[0]!.locked = true;
    expect(planRepeat(elements, ["a"], { mode: "step", columns: 2, rows: 1, gapX: 8, gapY: 8, padding: 0, width: 100, height: 40 })).toEqual({ error: "Unlock the selection before repeating it." });
    expect(elements).toHaveLength(1);
  });
});
