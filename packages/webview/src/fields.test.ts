import { describe, expect, it } from "vitest";
import { SCRUB_SHIFT_GAIN, jumpValue, scrubValue } from "./fields";

describe("axis slider", () => {
  it("increases when the pointer moves right or up", () => {
    expect(scrubValue(10, 40, 0, 80, 100, 1, 1)).toBe(60);
    expect(scrubValue(10, 0, -40, 80, 100, 1, 1)).toBe(60);
    expect(scrubValue(10, -40, 0, 80, 100, 1, 1)).toBe(-40);
    expect(scrubValue(10, 0, 40, 80, 100, 1, 1)).toBe(-40);
  });

  it("uses the same distance for both axes and makes Shift five times finer", () => {
    expect(scrubValue(0, 20, -20, 80, 80, 1, 1)).toBe(40);
    expect(SCRUB_SHIFT_GAIN).toBe(0.2);
    expect(scrubValue(0, 40, 0, 80, 80, 1, SCRUB_SHIFT_GAIN)).toBe(8);
    expect(scrubValue(0, 8, 0, 80, 80, 1, 0.1)).toBe(1);
  });

  it("jumps a bounded track from the horizontal position and stays inside the range", () => {
    expect(jumpValue(0, 0, 3000, 100)).toBe(0);
    expect(jumpValue(0.5, 0, 3000, 100)).toBe(1500);
    expect(jumpValue(1.4, 0, 3000, 100)).toBe(3000);
    expect(scrubValue(1500, 800, 0, 80, 3000, 100, 1, 0, 3000)).toBe(3000);
  });
});
