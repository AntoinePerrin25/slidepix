import { describe, expect, it } from "vitest";
import { diffDocumentLines } from "./text-diff";

describe("diffDocumentLines", () => {
  it("returns nothing when the documents match, including a trailing newline", () => {
    expect(diffDocumentLines("a\nb\n", "a\nb\n")).toEqual([]);
  });

  it("shows an inserted line between its neighbors", () => {
    const rows = diffDocumentLines("alpha\nomega\n", "alpha\nmiddle\nomega\n");
    expect(rows.map((row) => row.kind === "gap" ? `gap:${row.count}` : `${row.kind}:${row.text}`)).toEqual([
      "context:alpha",
      "add:middle",
      "context:omega"
    ]);
  });

  it("shows a replaced line as a removal and an addition", () => {
    const rows = diffDocumentLines("keep\nold\nkeep\n", "keep\nnew\nkeep\n");
    expect(rows.filter((row) => row.kind !== "context" && row.kind !== "gap").map((row) => `${row.kind}:${"text" in row ? row.text : ""}`)).toEqual([
      "remove:old",
      "add:new"
    ]);
  });
});
