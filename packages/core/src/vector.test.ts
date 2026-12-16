import { describe, expect, it } from "vitest";
import { anchorPoint, isSafePath, isSafeSvg, syncVectors, vectorMarkup, type VectorModel } from "./vector.js";

function connector(partial: Partial<VectorModel> = {}): VectorModel {
  return {
    id: "arrow",
    kind: "connector",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    d: "",
    svg: "",
    fill: "transparent",
    stroke: "#111",
    strokeWidth: 4,
    markerStart: "none",
    markerEnd: "arrow",
    routing: "straight",
    from: { x: 0, y: 0, anchor: "center" },
    to: { x: 100, y: 40, anchor: "center" },
    ...partial
  };
}

describe("vectors", () => {
  it("follows an element anchor and draws an arrow", () => {
    const arrow = connector({ from: { x: 0, y: 0, elementId: "card", anchor: "right" }, to: { x: 10, y: 10, anchor: "center" } });
    syncVectors([arrow], [arrow, { id: "card", x: 20, y: 30, width: 80, height: 40 }]);
    expect(arrow.from?.x).toBe(100);
    expect(arrow.from?.y).toBe(50);
    const markup = vectorMarkup(arrow);
    const tipX = Math.round((arrow.to!.x - arrow.x) * 100) / 100;
    const tipY = Math.round((arrow.to!.y - arrow.y) * 100) / 100;
    expect(markup).toContain("slidepix-vector-head");
    expect(markup).toContain(`M ${tipX} ${tipY}`);
    expect(markup).not.toContain("marker-end");
    const stroke = markup.match(/class="slidepix-vector-stroke" d="([^"]+)"/)?.[1] ?? "";
    expect(stroke.endsWith(`${tipX} ${tipY}`)).toBe(false);
  });

  it("bows a connector through its bend point", () => {
    const arrow = connector({ routing: "curve", bend: { x: 40, y: 80 } });
    syncVectors([arrow], [arrow]);
    expect(arrow.d).toContain("Q ");
  });

  it("rejects scripts and accepts a plain path", () => {
    expect(isSafePath("M 0 0 L 10 10")).toBe(true);
    expect(isSafePath("M 0 0 <script>")).toBe(false);
    expect(isSafeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`)).toBe(true);
    expect(isSafeSvg(`<svg><script>alert(1)</script></svg>`)).toBe(false);
    expect(isSafeSvg(`<svg><rect onclick="alert(1)"/></svg>`)).toBe(false);
    expect(isSafeSvg(`<svg><a href="javascript:alert(1)"/></svg>`)).toBe(false);
    expect(isSafeSvg(`<svg><foreignObject>x</foreignObject></svg>`)).toBe(false);
    expect(isSafeSvg(`<svg><!-- hide --><rect/></svg>`)).toBe(false);
    expect(isSafeSvg(`<div></div>`)).toBe(false);
    expect(isSafeSvg(`<svg><rect/></svg><script></script>`)).toBe(false);
    expect(isSafePath("M 0 0 L 10 10".padEnd(20_001, " "))).toBe(false);
    expect(isSafeSvg("")).toBe(false);
    expect(isSafeSvg(`  <svg><rect/></svg>  `)).toBe(true);
    expect(isSafeSvg("<svg><rect/>")).toBe(false);
    expect(isSafeSvg("prefix</svg>")).toBe(false);
    expect(isSafeSvg(`<svg>${"x".repeat(100_000)}</svg>`)).toBe(false);
    expect(isSafePath("M".padEnd(20_000, " "))).toBe(true);
    for (const svg of [
      "<svg><iframe src='about:blank'/></svg>",
      "<svg><object data='x'/></svg>",
      "<svg><embed src='x'/></svg>",
      "<svg><image href='x'/></svg>",
      "<svg><use href='#a'/></svg>",
      "<svg><link href='x'/></svg>",
      "<svg><style>rect{fill:url(javascript:alert(1))}</style></svg>",
      "<svg><animate attributeName='x'/></svg>",
      "<svg><set attributeName='x'/></svg>",
      "<svg><rect href='data:text/html,hi'/></svg>"
    ]) expect(isSafeSvg(svg)).toBe(false);
  });

  it("rotates an anchor around the element center and refuses to paint an unsafe vector", () => {
    const rotated = anchorPoint({ x: 0, y: 0, width: 100, height: 100, rotation: 90 }, "right");
    expect(rotated.x).toBeCloseTo(50);
    expect(rotated.y).toBeCloseTo(100);
    const painted = vectorMarkup(connector({ kind: "path", d: "M 0 0 L 10 10", markerEnd: "none", stroke: `red" onload="alert(1)` }));
    expect(painted.match(/stroke="([^"]*)"/)?.[1]).toBe("red&quot; onload=&quot;alert(1)");
    expect(vectorMarkup(connector({ kind: "svg", svg: `<svg><script>alert(1)</script></svg>` }))).toBe("");
    expect(vectorMarkup(connector({ kind: "path", d: "M 0 0 <script>", markerEnd: "none" }))).not.toContain("<script>");
  });
});
