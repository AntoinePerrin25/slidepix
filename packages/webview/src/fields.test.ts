import { describe, expect, it } from "vitest";
import { SCRUB_SHIFT_GAIN, dragScrubGain, formatFieldValue, jumpValue, parseCommittedNumber, scrubValue } from "./fields";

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
    expect(dragScrubGain(true)).toBe(SCRUB_SHIFT_GAIN);
    expect(dragScrubGain(false)).toBe(1);
    expect(scrubValue(0, 40, 0, 80, 80, 1, SCRUB_SHIFT_GAIN)).toBe(8);
    expect(scrubValue(0, 8, 0, 80, 80, 1, 0.1)).toBe(1);
  });

  it("shows whole-number fields without float noise", () => {
    expect(formatFieldValue(360.00000000000006, 1)).toBe("360");
    expect(formatFieldValue(1.1, 0.1)).toBe("1.1");
  });

  it("keeps an empty or unfinished number from becoming zero", () => {
    expect(parseCommittedNumber("")).toBeUndefined();
    expect(parseCommittedNumber("  ")).toBeUndefined();
    expect(parseCommittedNumber("-")).toBeUndefined();
    expect(parseCommittedNumber(".")).toBeUndefined();
    expect(parseCommittedNumber("1.")).toBeUndefined();
    expect(parseCommittedNumber("0")).toBe(0);
    expect(parseCommittedNumber("12.5")).toBe(12.5);
  });

  it("jumps a bounded track from the horizontal position and stays inside the range", () => {
    expect(jumpValue(0, 0, 3000, 100)).toBe(0);
    expect(jumpValue(0.5, 0, 3000, 100)).toBe(1500);
    expect(jumpValue(1.4, 0, 3000, 100)).toBe(3000);
    expect(scrubValue(1500, 800, 0, 80, 3000, 100, 1, 0, 3000)).toBe(3000);
  });
});
