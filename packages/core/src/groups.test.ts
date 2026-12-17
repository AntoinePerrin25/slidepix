import { describe, expect, it } from "vitest";
import { collectMembers, descendants, groupElements, parentCycle, reidentifyElements, removedElementIds, scaleMembers, topLevelIds, ungroupElements, withoutElements } from "./groups.js";
import { createDeck, elementSchema, groupElementSchema, parseDeckText, type SlideElement } from "./schema.js";

function box(id: string, x: number, parentId?: string): SlideElement {
  return elementSchema.parse({ id, morphKey: id, type: "shape", shape: "rectangle", x, y: 10, width: 40, height: 20, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false, parentId });
}

describe("groups", () => {
  it("nests a group and keeps the link when copied", () => {
    const elements = [box("a", 0), box("b", 80)];
    const group = groupElementSchema.parse({ id: "g", morphKey: "g", type: "group", x: 0, y: 0, width: 10, height: 10, rotation: 0, opacity: 1, z: 0, locked: false, hidden: false });
    expect(groupElements(elements, ["a", "b"], group)).toBe(true);
    expect(elements.find((item) => item.id === "a")?.parentId).toBe("g");
    expect(descendants(elements, "g")).toHaveLength(2);
    const copy = reidentifyElements(elements, true);
    const copiedGroup = copy.find((item) => item.type === "group")!;
    expect(copy.filter((item) => item.parentId === copiedGroup.id)).toHaveLength(2);
    const linked = elementSchema.parse({
      id: "chart", morphKey: "chart", type: "chart", chart: "bar", x: 0, y: 0, width: 80, height: 40,
      dataLink: { elementId: "a", roles: ["category", "series"] }
    });
    const copiedChart = reidentifyElements([elements[0]!, linked]).find((item) => item.type === "chart");
    expect(copiedChart?.type === "chart" ? copiedChart.dataLink?.roles : undefined).toEqual(["category", "series"]);
    expect(ungroupElements(elements, "g")).toBe(true);
    expect(elements.some((item) => item.parentId)).toBe(false);
  });

  it("rejects a parent cycle and an unknown component", () => {
    expect(parentCycle([{ id: "outer", parentId: "inner" }, { id: "inner", parentId: "outer" }], "outer")).toBe(true);
    expect(parentCycle([{ id: "a", parentId: "b" }, { id: "b" }], "a")).toBe(false);
    expect(parentCycle([{ id: "alone" }], "missing")).toBe(false);
    const deck = createDeck();
    const text = JSON.stringify(deck);
    const broken = text.replace(`"elements":[`, `"elements":[{"id":"instance","morphKey":"instance","type":"component","componentId":"missing","x":0,"y":0,"width":10,"height":10},`);
    const parsed = parseDeckText(broken);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain("Unknown component");
  });

  it("groups only a real selection, restores a shared parent, and deletes descendants with their links", () => {
    const elements = [box("a", 0), box("b", 80, "a"), box("c", 160)];
    expect(groupElements(elements, ["b"], groupElementSchema.parse({ id: "too-small", morphKey: "too-small", type: "group", x: 0, y: 0, width: 10, height: 10 }))).toBe(false);
    expect(topLevelIds(elements, ["a", "b", "missing"])).toEqual(["a", "missing"]);
    const group = groupElementSchema.parse({ id: "g", morphKey: "g", type: "group", x: 0, y: 0, width: 10, height: 10 });
    expect(groupElements(elements, ["a", "c"], group)).toBe(true);
    expect(group).toMatchObject({ x: 0, width: 200 });
    expect(group.parentId).toBeUndefined();
    expect(elements.find((item) => item.id === "a")?.parentId).toBe("g");
    expect(elements.find((item) => item.id === "b")?.parentId).toBe("a");

    const nested = groupElementSchema.parse({ id: "inner", morphKey: "inner", type: "group", parentId: "g", x: 0, y: 0, width: 10, height: 10 });
    elements.push(nested);
    elements.find((item) => item.id === "c")!.parentId = "inner";
    expect(ungroupElements(elements, "inner")).toBe(true);
    expect(elements.find((item) => item.id === "c")?.parentId).toBe("g");
    expect(ungroupElements(elements, "missing")).toBe(false);

    const arrow = elementSchema.parse({
      id: "arrow", morphKey: "arrow", type: "vector", kind: "connector", x: 0, y: 0, width: 10, height: 10,
      from: { x: 0, y: 0, elementId: "a", anchor: "right" },
      to: { x: 10, y: 10, anchor: "center" }
    });
    elements.push(arrow);
    expect([...removedElementIds(elements, ["a"])].sort()).toEqual(["a", "b"]);
    const remaining = withoutElements(elements, ["a"]);
    expect(remaining.map((item) => item.id)).toEqual(["c", "g", "arrow"]);
    const kept = remaining.find((item) => item.id === "arrow");
    expect(kept?.type === "vector" ? kept.from?.elementId : "present").toBeUndefined();
    expect(descendants([{ id: "a", parentId: "b" } as SlideElement, { id: "b", parentId: "a" } as SlideElement], "a")).toHaveLength(2);
  });

  it("copies a family with new ids and scales free connector points without dividing by zero", () => {
    const source = elementSchema.parse({ id: "card", morphKey: "keep-me", type: "shape", shape: "rectangle", parentId: "outside", x: 0, y: 0, width: 10, height: 10 });
    const [copied] = reidentifyElements([source], false);
    expect(copied?.id).not.toBe("card");
    expect(copied?.morphKey).not.toBe("keep-me");
    expect(copied?.parentId).toBeUndefined();
    expect(collectMembers([source, box("other", 0)], ["missing", "card"]).map((item) => item.morphKey)).toEqual(["keep-me"]);

    const arrow = elementSchema.parse({
      id: "arrow", morphKey: "arrow", type: "vector", kind: "connector", x: 10, y: 20, width: 30, height: 40,
      from: { x: 10, y: 20, anchor: "center" },
      to: { x: 40, y: 60, elementId: "card", anchor: "left" },
      bend: { x: 25, y: 70 }
    });
    if (arrow.type !== "vector") throw new Error("expected a vector");
    const family = [arrow];
    scaleMembers(family, [{ id: "arrow", x: 10, y: 20, width: 30, height: 40, from: { x: 10, y: 20 }, to: { x: 40, y: 60 }, bend: { x: 25, y: 70 } }], { x: 0, y: 0, width: 0, height: 100 }, { x: 100, y: 0, width: 50, height: 200 });
    expect(arrow).toMatchObject({ x: 110, y: 40, width: 30, height: 80 });
    expect(arrow.from).toMatchObject({ x: 110, y: 40 });
    expect(arrow.to).toMatchObject({ x: 40, y: 60, elementId: "card" });
    expect(arrow.bend).toEqual({ x: 125, y: 140 });

    const free = elementSchema.parse({
      id: "free", morphKey: "free", type: "vector", kind: "connector", x: 0, y: 0, width: 10, height: 10,
      from: { x: 0, y: 0, anchor: "center" },
      to: { x: 10, y: 10, anchor: "center" }
    });
    if (free.type !== "vector") throw new Error("expected a vector");
    scaleMembers([free], [{ id: "free", x: 0, y: 0, width: 10, height: 10, from: { x: 0, y: 0 }, to: { x: 10, y: 10 } }], { x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 20, height: 30 });
    expect(free.from).toMatchObject({ x: 5, y: 5 });
    expect(free.to).toMatchObject({ x: 25, y: 35 });

    const card = box("card", 0);
    const linked = elementSchema.parse({
      id: "linked", morphKey: "linked", type: "vector", kind: "connector", x: 0, y: 0, width: 10, height: 10,
      from: { x: 0, y: 0, elementId: "card", anchor: "right" },
      to: { x: 1, y: 1, elementId: "outside", anchor: "left" }
    });
    const familyCopy = reidentifyElements([card, linked]);
    const copiedCard = familyCopy.find((item) => item.type === "shape");
    const copiedArrow = familyCopy.find((item) => item.type === "vector");
    expect(copiedArrow?.type === "vector" ? copiedArrow.from?.elementId : undefined).toBe(copiedCard?.id);
    expect(copiedArrow?.type === "vector" ? copiedArrow.to?.elementId : "kept").toBeUndefined();
    expect(copiedArrow?.morphKey).toBe("linked");
    const detached = withoutElements([card, linked], ["card"]);
    const keptArrow = detached.find((item) => item.type === "vector");
    expect(keptArrow?.type === "vector" ? keptArrow.from?.elementId : "kept").toBeUndefined();
  });
});
