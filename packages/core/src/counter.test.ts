import { describe, expect, it } from "vitest";
import { countPlayCount, counterCurve, counterLayout, counterMarkup, counterTarget, formatCounter, interpolateCounter } from "./counter.js";
import { elementSchema } from "./schema.js";

const counter = elementSchema.parse({
  id: "c1",
  morphKey: "c1",
  type: "counter",
  x: 0,
  y: 0,
  width: 400,
  height: 120,
  value: 0,
  from: 0,
  to: 100,
  step: 10,
  stages: [0, 25, 50, 100],
  style: {}
});

describe("counter helpers", () => {
  it("formats prefix, suffix, and decimals", () => {
    expect(formatCounter(12.345, 1, "$", "%")).toBe("$12.3%");
    expect(formatCounter(7, 0, "", "", 3, "right")).toBe("  7");
    expect(formatCounter(7, 0, "", "", 3, "right", true)).toBe("007");
    expect(formatCounter(7, 0, "", "", 3, "left")).toBe("7  ");
    expect(formatCounter(7, 0, "", "", 3, "center")).toBe(" 7 ");
  });

  it("keeps a stable digit width from From and To", () => {
    if (counter.type !== "counter") throw new Error("counter");
    expect(counterLayout(counter, 7).body).toBe("  7");
    expect(counterMarkup({ ...counter, prefix: "Text ", value: 7 })).toContain("slidepix-counter-affix");
    expect(counterMarkup({ ...counter, prefix: "Text ", value: 7 })).toContain("is-pad");
  });

  it("eases in slowly then quickly, and the inverse eases out", () => {
    expect(counterCurve(0.5, "linear")).toBe(0.5);
    expect(counterCurve(0.5, "ease-in")).toBe(0.25);
    expect(counterCurve(0.5, "ease-out")).toBe(0.75);
    expect(interpolateCounter(0, 100, 0.5, "ease-in")).toBe(25);
  });

  it("advances by step, stages, explicit totals, and morph values", () => {
    if (counter.type !== "counter") throw new Error("counter");
    expect(counterTarget(counter, { countMode: "step" }, { morphStates: [] })).toBe(10);
    expect(counterTarget({ ...counter, value: 25 }, { countMode: "stages" }, { morphStates: [] })).toBe(50);
    expect(counterTarget(counter, { countMode: "to", countTo: 42 }, { morphStates: [] })).toBe(42);
    expect(counterTarget(counter, { countMode: "state", morphTo: 1 }, { morphStates: [{ id: "a", poses: {} }, { id: "b", poses: { c1: { x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, value: 80 } } }] })).toBe(80);
    expect(counterTarget(counter, { countMode: "state" }, { morphStates: [{ id: "a", poses: { c1: { x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, value: 0 } } }, { id: "b", poses: { c1: { x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, value: 100 } } }] })).toBe(100);
  });

  it("counts how many clicks a step or stages count needs to reach the end", () => {
    if (counter.type !== "counter") throw new Error("counter");
    expect(countPlayCount(counter, { countMode: "step" })).toBe(10);
    expect(countPlayCount({ ...counter, from: 0, to: 100, step: 1 }, { countMode: "step", countBy: 1 })).toBe(100);
    expect(countPlayCount(counter, { countMode: "stages" })).toBe(3);
    expect(countPlayCount(counter, { countMode: "to", countTo: 42 })).toBe(1);
  });
});
