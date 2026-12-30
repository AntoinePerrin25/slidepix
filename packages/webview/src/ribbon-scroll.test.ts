import { describe, expect, it } from "vitest";
import { ribbonOverflow } from "./ribbon-scroll";

describe("ribbonOverflow", () => {
  it("hides the arrow when the ribbon fits", () => {
    expect(ribbonOverflow(0, 800, 800)).toEqual({ overflow: false, atEnd: true });
  });

  it("keeps the arrow enabled until the last button is visible", () => {
    expect(ribbonOverflow(0, 400, 900)).toEqual({ overflow: true, atEnd: false });
    expect(ribbonOverflow(500, 400, 900)).toEqual({ overflow: true, atEnd: true });
  });
});
