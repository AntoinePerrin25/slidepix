import { describe, expect, it } from "vitest";
import { anchorPoint, connectorBendPoint, isSafePath, isSafeSvg, movePathHandle, nearestAnchor, pathHandles, syncVectors, vectorMarkup, type VectorModel } from "./vector.js";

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
    expect(isSafeSvg(`<svg><!-- hide --><rect/></svg>`)).toBe(true);
    expect(isSafeSvg(`<div></div>`)).toBe(false);
    expect(isSafeSvg(`<svg><rect/></svg><script></script>`)).toBe(false);
    expect(isSafePath("M 0 0 L 10 10".padEnd(20_001, " "))).toBe(false);
    expect(isSafeSvg("")).toBe(false);
    expect(isSafeSvg(`  <svg><rect/></svg>  `)).toBe(true);
    expect(isSafeSvg("<svg><rect/>")).toBe(false);
    expect(isSafeSvg("prefix</svg>")).toBe(false);
    expect(isSafeSvg(`<svg>${"x".repeat(100_000)}</svg>`)).toBe(false);
    expect(isSafePath("M".padEnd(20_000, " "))).toBe(true);
    expect(isSafePath("M".padEnd(20_001, " "))).toBe(false);
    expect(isSafeSvg("   ")).toBe(false);
    const room = 100_000 - "<svg></svg>".length;
    expect(isSafeSvg(`<svg>${"x".repeat(room)}</svg>`)).toBe(true);
    expect(isSafeSvg(`<svg>${"x".repeat(room + 1)}</svg>`)).toBe(false);
    for (const svg of [
      "<svg><iframe src='about:blank'/></svg>",
      "<svg><object data='x'/></svg>",
      "<svg><embed src='x'/></svg>",
      "<svg><image href='x'/></svg>",
      "<svg><use href='https://evil.example/icon.svg#a'/></svg>",
      "<svg><use href='#a' xlink:href='https://evil.example/icon.svg'/></svg>",
      "<svg><use/></svg>",
      "<svg><link href='x'/></svg>",
      "<svg><style>rect{fill:url(javascript:alert(1))}</style></svg>",
      "<svg><animate attributeName='x'/></svg>",
      "<svg><set attributeName='x'/></svg>",
      "<svg><rect href='data:text/html,hi'/></svg>",
      "<svg><feImage href='https://evil.example/a.svg'/></svg>",
      "<svg/onload=alert(1)></svg>",
      "<svg\nonload=alert(1)></svg>",
      "<svg><a href=\"java\0script:alert(1)\"/></svg>",
      `<svg><a href="&#106;avascript:alert(1)"/></svg>`,
      "<svg></svg><!--><script>alert(1)</script>-->",
      "<!-- <svg></svg>",
      `<?xml-stylesheet type="text/xsl" href="http://evil.example/a.xsl"?><svg></svg>`
    ]) expect(isSafeSvg(svg)).toBe(false);
  });

  it("accepts comments, internal sprites, and ordinary drawing markup", () => {
    const sprite = `<!-- Uploaded to: SVG Repo, www.svgrepo.com, Generator: SVG Repo Mixer Tools -->
<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" style="display:none"><symbol id="svgrepo-489223" viewBox="0 0 24 24"><path d="M12 2v4"/></symbol></svg>
<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><use href="#svgrepo-489223"/></svg>`;
    expect(isSafeSvg(sprite)).toBe(true);
    const painted = vectorMarkup(connector({ kind: "svg", svg: sprite }));
    expect(painted).toContain("<!-- Uploaded to: SVG Repo");
    expect(painted).toContain("display:none");
    expect(painted).toContain('width="100%"');
    expect(painted).not.toContain('width="24"');
    expect(painted.match(/width="100%"/g)).toHaveLength(2);
    expect(isSafeSvg(`<!-- license --><?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect fill="url(#g)"/><use xlink:href="#g"/></svg>`)).toBe(true);
    expect(isSafeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><a href="https://example.com"><rect width="1" height="1"/></a></svg>`)).toBe(true);
  });

  it("picks the nearest side of another element and ignores a bend on a straight route", () => {
    const box = { x: 10, y: 20, width: 100, height: 40 };
    expect(anchorPoint(box, "top")).toEqual({ x: 60, y: 20 });
    expect(anchorPoint(box, "bottom")).toEqual({ x: 60, y: 60 });
    expect(anchorPoint(box, "left")).toEqual({ x: 10, y: 40 });
    expect(anchorPoint(box, "center")).toEqual({ x: 60, y: 40 });
    expect(anchorPoint({ ...box, rotation: 0 }, "right")).toEqual({ x: 110, y: 40 });

    const boxes = [
      { id: "self", x: 0, y: 0, width: 10, height: 10 },
      { id: "near", x: 40, y: 0, width: 10, height: 10 },
      { id: "far", x: 400, y: 0, width: 20, height: 20 }
    ];
    expect(nearestAnchor({ x: 5, y: 5 }, boxes, "self", 80)).toMatchObject({ elementId: "near", anchor: "left" });
    expect(nearestAnchor({ x: 5, y: 5 }, boxes, "self", 10)).toBeUndefined();
    expect(connectorBendPoint({ x: 0, y: 0 }, { x: 100, y: 10 }, "elbow")).toEqual({ x: 100, y: 0 });
    expect(connectorBendPoint({ x: 0, y: 0 }, { x: 10, y: 100 }, "elbow")).toEqual({ x: 0, y: 100 });
    expect(connectorBendPoint({ x: 0, y: 0 }, { x: 10, y: 10 }, "straight", { x: 3, y: 4 })).toEqual({ x: 5, y: 5 });
    expect(connectorBendPoint({ x: 0, y: 0 }, { x: 10, y: 10 }, "curve", { x: 3, y: 4 })).toEqual({ x: 3, y: 4 });

    const curved = connector({ routing: "curve" });
    syncVectors([curved], [curved]);
    expect(curved.d.startsWith("M ")).toBe(true);
    expect(curved.d).toContain(" C ");
  });

  it("exposes path handles, moves them, and draws arrowheads on curves", () => {
    const handles = pathHandles("M 0 0 L 10 10 Q 12 14 20 10 C 22 10 24 12 30 12 Z");
    expect(handles.map((handle) => `${handle.kind}:${handle.field}`)).toEqual([
      "anchor:p",
      "anchor:p",
      "control:c",
      "anchor:p",
      "control:c1",
      "control:c2",
      "anchor:p"
    ]);
    expect(pathHandles("m 0 0 l 10 10")).toEqual([]);
    expect(pathHandles("")).toEqual([]);
    expect(movePathHandle("M 0 0 L 10 10", 1, "p", 4, 5)).toBe("M 0 0 L 4 5");
    expect(movePathHandle("M 0 0 C 1 2 3 4 5 6", 1, "c1", 8, 9)).toBe("M 0 0 C 8 9 3 4 5 6");
    expect(movePathHandle("M 0 0 C 1 2 3 4 5 6", 1, "c2", 8, 9)).toBe("M 0 0 C 1 2 8 9 5 6");
    expect(movePathHandle("M 0 0 Q 1 2 3 4", 1, "c", 7, 8)).toBe("M 0 0 Q 7 8 3 4");
    expect(movePathHandle("M 0 0 L 10 10", 1, "c", 1, 1)).toBe("M 0 0 L 10 10");
    expect(movePathHandle("not a path", 0, "p", 1, 1)).toBe("not a path");

    const svg = `  <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em"><rect width="1" height="1"/></svg>\n`;
    const painted = vectorMarkup(connector({ kind: "svg", svg, markerEnd: "none" }));
    expect(painted).toContain('width="100%"');
    expect(painted).toContain("height:100%");
    expect(painted).toContain("<rect");
    expect(painted).not.toContain('width="1em"');
    const cubic = vectorMarkup(connector({ kind: "path", d: "M 0 0 C 10 0 20 0 30 0", markerStart: "arrow", markerEnd: "none" }));
    const quadratic = vectorMarkup(connector({ kind: "path", d: "M 0 0 Q 10 20 30 0", markerStart: "none", markerEnd: "arrow" }));
    const both = vectorMarkup(connector({ kind: "path", d: "M 0 0 Q 15 20 30 0", markerStart: "arrow", markerEnd: "arrow" }));
    const tiny = vectorMarkup(connector({ kind: "path", d: "M 0 0 L 0.1 0", markerStart: "arrow", markerEnd: "arrow" }));
    for (const markup of [cubic, quadratic, both, tiny]) expect(markup.match(/slidepix-vector-head/g)?.length).toBeGreaterThan(0);
    expect(vectorMarkup(connector({ kind: "path", d: "m 0 0 l 10 10", markerEnd: "arrow" }))).not.toContain("slidepix-vector-head");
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
