import { describe, expect, it } from "vitest";
import { pasteDelta } from "./paste";

const page = { width: 1920, height: 1080 };

describe("pasteDelta", () => {
  it("places the copied box at the pointer when the pointer is on the slide", () => {
    expect(pasteDelta([{ x: 100, y: 80 }, { x: 240, y: 160 }], { x: 400, y: 300 }, page)).toEqual({ dx: 300, dy: 220 });
  });

  it("keeps the default offset when the pointer is outside the slide", () => {
    expect(pasteDelta([{ x: 100, y: 80 }], undefined, page)).toEqual({ dx: 20, dy: 20 });
    expect(pasteDelta([{ x: 100, y: 80 }], { x: -4, y: 20 }, page)).toEqual({ dx: 20, dy: 20 });
    expect(pasteDelta([{ x: 100, y: 80 }], { x: 40, y: 1200 }, page)).toEqual({ dx: 20, dy: 20 });
  });
});
