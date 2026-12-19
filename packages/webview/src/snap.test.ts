import { describe, expect, it } from "vitest";
import { mergeSnapGuides, neighborGaps, peerBoxes, resizeEdges, snapMove, snapResize, snapThreshold } from "./snap";

const page = { width: 1000, height: 800 };
const peer = { id: "peer", x: 200, y: 100, width: 120, height: 80 };

describe("snapMove", () => {
  it("snaps a left edge to another element's left edge", () => {
    const moved = snapMove({ x: 188, y: 40, width: 50, height: 40 }, [peer], page, 16);
    expect(moved.x).toBe(200);
    expect(moved.guides).toContainEqual({ axis: "x", position: 200 });
  });

  it("snaps a top edge to another element's bottom edge", () => {
    const moved = snapMove({ x: 10, y: 188, width: 50, height: 40 }, [peer], page, 16);
    expect(moved.y).toBe(180);
    expect(moved.guides).toContainEqual({ axis: "y", position: 180 });
  });

  it("snaps a right edge to another element's left edge", () => {
    const moved = snapMove({ x: 70, y: 40, width: 120, height: 40 }, [peer], page, 16);
    expect(moved.x + 120).toBe(200);
    expect(moved.guides).toContainEqual({ axis: "x", position: 200 });
  });

  it("snaps centers to the page midline", () => {
    const moved = snapMove({ x: 470, y: 370, width: 40, height: 40 }, [], page, 16);
    expect(moved.x).toBe(480);
    expect(moved.y).toBe(380);
  });

  it("does not snap when every edge is outside the threshold", () => {
    const moved = snapMove({ x: 700, y: 500, width: 40, height: 40 }, [peer], page, 16);
    expect(moved).toMatchObject({ x: 700, y: 500, guides: [] });
  });

  it("prefers the closest matching edge", () => {
    const near = { id: "near", x: 205, y: 0, width: 10, height: 10 };
    const moved = snapMove({ x: 204, y: 40, width: 40, height: 40 }, [peer, near], page, 16);
    expect(moved.x).toBe(205);
  });

  it("rounds a snapped move to whole slide units", () => {
    const moved = snapMove({ x: 188.4, y: 40.2, width: 50, height: 40 }, [peer], page, 16);
    expect(moved.x).toBe(200);
    expect(Number.isInteger(moved.y)).toBe(true);
  });

  it("centers a box between two neighbors and reports the gaps", () => {
    const left = { id: "left", x: 0, y: 40, width: 40, height: 40 };
    const right = { id: "right", x: 160, y: 40, width: 40, height: 40 };
    const moved = snapMove({ x: 74, y: 40, width: 40, height: 40 }, [left, right], page, 16);
    expect(moved.x).toBe(80);
    expect(neighborGaps({ x: 80, y: 40, width: 40, height: 40 }, [left, right]).map((gap) => gap.gap)).toEqual([40, 40]);
  });
});

describe("neighborGaps", () => {
  it("measures the immediate neighbors of a box placed between two others", () => {
    const above = { id: "above", x: 40, y: 0, width: 80, height: 40 };
    const below = { id: "below", x: 40, y: 160, width: 80, height: 40 };
    const marks = neighborGaps({ x: 50, y: 70, width: 60, height: 50 }, [above, below]);
    expect(marks).toEqual([
      { axis: "y", start: 40, end: 70, cross: 80, gap: 30, fromEdge: [40, 120], toEdge: [50, 110] },
      { axis: "y", start: 120, end: 160, cross: 80, gap: 40, fromEdge: [50, 110], toEdge: [40, 120] }
    ]);
  });

  it("does not jump over an overlapping neighbor to a farther box", () => {
    const far = { id: "far", x: 0, y: 0, width: 80, height: 20 };
    const overlap = { id: "overlap", x: 0, y: 40, width: 80, height: 50 };
    const below = { id: "below", x: 0, y: 140, width: 80, height: 20 };
    const marks = neighborGaps({ x: 10, y: 70, width: 60, height: 40 }, [far, overlap, below]);
    expect(marks.map((mark) => mark.gap)).toEqual([30]);
    expect(marks[0]).toMatchObject({ axis: "y", start: 110, end: 140 });
  });
});

describe("snapResize", () => {
  it("snaps a dragged right edge to a peer left edge", () => {
    const resized = snapResize({ x: 40, y: 40, width: 152, height: 40 }, [peer], page, 16, { right: true });
    expect(resized.width).toBe(160);
    expect(resized.guides).toContainEqual({ axis: "x", position: 200 });
  });

  it("does not snap a stationary edge while resizing the opposite side", () => {
    const resized = snapResize({ x: 8, y: 40, width: 184, height: 40 }, [peer], page, 16, { right: true });
    expect(resized.x).toBe(8);
    expect(resized.width).toBe(192);
    expect(resized.guides).toEqual([{ axis: "x", position: 200 }]);
  });

  it("keeps a locked resize guide until the pointer pulls away", () => {
    const held = snapResize(
      { x: 40, y: 40, width: 168, height: 40 },
      [peer],
      page,
      16,
      { right: true },
      [{ axis: "x", position: 200 }],
    );
    expect(held.width).toBe(160);
    const released = snapResize(
      { x: 40, y: 40, width: 190, height: 40 },
      [peer],
      page,
      16,
      { right: true },
      [{ axis: "x", position: 200 }],
    );
    expect(released.width).toBe(190);
    expect(released.guides).toEqual([]);
  });
});

describe("resizeEdges", () => {
  it("maps Moveable direction to the edges that are actually moving", () => {
    expect(resizeEdges([1, 0])).toEqual({ left: false, right: true, top: false, bottom: false });
    expect(resizeEdges([-1, 1])).toEqual({ left: true, right: false, top: false, bottom: true });
  });
});

describe("snapThreshold", () => {
  it("keeps a constant screen-pixel catch radius as the canvas zooms", () => {
    expect(snapThreshold(1)).toBe(24);
    expect(snapThreshold(0.5)).toBe(48);
  });
});

describe("mergeSnapGuides", () => {
  it("draws one line when several guides share an edge", () => {
    expect(mergeSnapGuides([
      { axis: "x", position: 200.2, preview: true },
      { axis: "x", position: 200, preview: true },
      { axis: "x", position: 199.6 },
      { axis: "y", position: 80, preview: true }
    ])).toEqual([
      { axis: "x", position: 200 },
      { axis: "y", position: 80, preview: true }
    ]);
  });
});

describe("peerBoxes", () => {
  it("skips hidden and selected elements", () => {
    expect(peerBoxes([
      { id: "a", x: 0, y: 0, width: 10, height: 10 },
      { id: "b", x: 20, y: 0, width: 10, height: 10, hidden: true },
      { id: "c", x: 40, y: 0, width: 10, height: 10 },
    ], ["a"])).toEqual([{ id: "c", x: 40, y: 0, width: 10, height: 10 }]);
  });
});
