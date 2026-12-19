export type SnapBox = { id?: string; x: number; y: number; width: number; height: number };
export type PageSize = { width: number; height: number };
export type SnapGuide = { axis: "x" | "y"; position: number; preview?: boolean };
export type GapMark = {
  axis: "x" | "y";
  start: number;
  end: number;
  cross: number;
  gap: number;
  fromEdge: [number, number];
  toEdge: [number, number];
};
export type SnapMove = { x: number; y: number; guides: SnapGuide[]; gaps: GapMark[] };
export type SnapSize = { x: number; y: number; width: number; height: number; guides: SnapGuide[] };
export type SnapEdges = { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean };

export const SNAP_SCREEN_PX = 24;
export const SNAP_RELEASE = 1.5;

export function snapThreshold(zoom: number): number {
  return SNAP_SCREEN_PX / Math.max(zoom, 0.1);
}

export function resizeEdges(direction: readonly number[]): SnapEdges {
  const dx = direction[0] ?? 0;
  const dy = direction[1] ?? 0;
  return { left: dx < 0, right: dx > 0, top: dy < 0, bottom: dy > 0 };
}

export function peerBoxes(
  elements: Array<{ id: string; x: number; y: number; width: number; height: number; hidden?: boolean }>,
  selectedIds: Iterable<string>,
): SnapBox[] {
  const skip = new Set(selectedIds);
  return elements
    .filter((element) => !element.hidden && !skip.has(element.id))
    .map((element) => ({ id: element.id, x: element.x, y: element.y, width: element.width, height: element.height }));
}

export function snapMove(moving: SnapBox, targets: SnapBox[], page: PageSize, threshold: number): SnapMove {
  const xs = xStops(targets, page);
  const ys = yStops(targets, page);
  const xSnap = closestDelta([moving.x, moving.x + moving.width / 2, moving.x + moving.width], xs, threshold);
  const ySnap = closestDelta([moving.y, moving.y + moving.height / 2, moving.y + moving.height], ys, threshold);
  let x = moving.x + (xSnap?.delta ?? 0);
  let y = moving.y + (ySnap?.delta ?? 0);
  const guides: SnapGuide[] = [];
  if (xSnap) guides.push({ axis: "x", position: xSnap.stop });
  if (ySnap) guides.push({ axis: "y", position: ySnap.stop });
  const spaced = { ...moving, x, y };
  if (!xSnap) {
    const gapSnap = spacingDelta(spaced, targets, "x", threshold);
    if (gapSnap) {
      x += gapSnap;
      guides.push({ axis: "x", position: Math.round(x) });
    }
  }
  if (!ySnap) {
    const gapSnap = spacingDelta({ ...spaced, x }, targets, "y", threshold);
    if (gapSnap) {
      y += gapSnap;
      guides.push({ axis: "y", position: Math.round(y) });
    }
  }
  const placed = { ...moving, x: Math.round(x), y: Math.round(y) };
  for (const ray of alignmentRays(placed, targets, page, threshold * 2)) {
    if (!guides.some((guide) => guide.axis === ray.axis && guide.position === ray.position)) guides.push(ray);
  }
  return { x: placed.x, y: placed.y, guides: mergeSnapGuides(guides), gaps: neighborGaps(placed, targets) };
}

/** One line per axis and position. A snapped guide replaces a preview ray at the same place. */
export function mergeSnapGuides(guides: SnapGuide[]): SnapGuide[] {
  const merged = new Map<string, SnapGuide>();
  for (const guide of guides) {
    const position = Math.round(guide.position);
    const key = `${guide.axis}:${position}`;
    const previous = merged.get(key);
    if (!previous || (previous.preview && !guide.preview)) merged.set(key, guide.preview ? { axis: guide.axis, position, preview: true } : { axis: guide.axis, position });
  }
  return [...merged.values()];
}

/** Edge lines of nearby elements, including ones the moving box has not reached yet. */
export function alignmentRays(moving: SnapBox, targets: SnapBox[], page: PageSize, threshold: number): SnapGuide[] {
  const rays: SnapGuide[] = [];
  const movingXs = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const movingYs = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  for (const stop of xStops(targets, page)) {
    if (movingXs.some((edge) => Math.abs(edge - stop) <= threshold)) rays.push({ axis: "x", position: stop, preview: true });
  }
  for (const stop of yStops(targets, page)) {
    if (movingYs.some((edge) => Math.abs(edge - stop) <= threshold)) rays.push({ axis: "y", position: stop, preview: true });
  }
  return rays;
}

/** Gaps from the moving box to the nearest overlapping neighbor on each side. */
export function neighborGaps(moving: SnapBox, targets: SnapBox[]): GapMark[] {
  const marks: GapMark[] = [];
  const left = nearestSide(moving, targets, "left");
  const right = nearestSide(moving, targets, "right");
  const top = nearestSide(moving, targets, "top");
  const bottom = nearestSide(moving, targets, "bottom");
  if (left) marks.push(gapMark("x", left.x + left.width, moving.x, overlapCross(moving, left, "y"), [left.y, left.y + left.height], [moving.y, moving.y + moving.height]));
  if (right) marks.push(gapMark("x", moving.x + moving.width, right.x, overlapCross(moving, right, "y"), [moving.y, moving.y + moving.height], [right.y, right.y + right.height]));
  if (top) marks.push(gapMark("y", top.y + top.height, moving.y, overlapCross(moving, top, "x"), [top.x, top.x + top.width], [moving.x, moving.x + moving.width]));
  if (bottom) marks.push(gapMark("y", moving.y + moving.height, bottom.y, overlapCross(moving, bottom, "x"), [moving.x, moving.x + moving.width], [bottom.x, bottom.x + bottom.width]));
  return marks.filter((mark) => mark.gap > 0);
}

export function snapResize(
  moving: SnapBox,
  targets: SnapBox[],
  page: PageSize,
  threshold: number,
  edges: SnapEdges,
  hold: SnapGuide[] = [],
): SnapSize {
  const xs = xStops(targets, page);
  const ys = yStops(targets, page);
  const holdX = hold.find((guide) => guide.axis === "x")?.position;
  const holdY = hold.find((guide) => guide.axis === "y")?.position;
  const left = edges.left ? snapEdge(moving.x, xs, threshold, holdX) : undefined;
  const right = edges.right ? snapEdge(moving.x + moving.width, xs, threshold, holdX) : undefined;
  const top = edges.top ? snapEdge(moving.y, ys, threshold, holdY) : undefined;
  const bottom = edges.bottom ? snapEdge(moving.y + moving.height, ys, threshold, holdY) : undefined;
  let { x, y, width, height } = moving;
  const guides: SnapGuide[] = [];
  if (left !== undefined) {
    width = Math.max(1, x + width - left);
    x = left;
    guides.push({ axis: "x", position: left });
  } else if (right !== undefined) {
    width = Math.max(1, right - x);
    guides.push({ axis: "x", position: right });
  }
  if (top !== undefined) {
    height = Math.max(1, y + height - top);
    y = top;
    guides.push({ axis: "y", position: top });
  } else if (bottom !== undefined) {
    height = Math.max(1, bottom - y);
    guides.push({ axis: "y", position: bottom });
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), guides: mergeSnapGuides(guides) };
}

function spacingDelta(moving: SnapBox, targets: SnapBox[], axis: "x" | "y", threshold: number): number | undefined {
  const before = nearestSide(moving, targets, axis === "x" ? "left" : "top");
  const after = nearestSide(moving, targets, axis === "x" ? "right" : "bottom");
  if (!before || !after) return undefined;
  const start = axis === "x" ? before.x + before.width : before.y + before.height;
  const end = axis === "x" ? after.x : after.y;
  const size = axis === "x" ? moving.width : moving.height;
  const origin = axis === "x" ? moving.x : moving.y;
  const gap = (end - start - size) / 2;
  if (gap < 0) return undefined;
  const target = start + gap;
  const delta = target - origin;
  return Math.abs(delta) <= threshold ? delta : undefined;
}

function nearestSide(moving: SnapBox, targets: SnapBox[], side: "left" | "right" | "top" | "bottom"): SnapBox | undefined {
  let best: { box: SnapBox; distance: number } | undefined;
  for (const target of targets) {
    const overlaps = side === "left" || side === "right"
      ? moving.y < target.y + target.height && target.y < moving.y + moving.height
      : moving.x < target.x + target.width && target.x < moving.x + moving.width;
    if (!overlaps) continue;
    const distance = side === "left" ? moving.x - (target.x + target.width)
      : side === "right" ? target.x - (moving.x + moving.width)
      : side === "top" ? moving.y - (target.y + target.height)
      : target.y - (moving.y + moving.height);
    if (distance < 0) {
      const blocks = side === "left" ? target.x < moving.x
        : side === "right" ? target.x + target.width > moving.x + moving.width
        : side === "top" ? target.y < moving.y
        : target.y + target.height > moving.y + moving.height;
      if (blocks) return undefined;
      continue;
    }
    if (!best || distance < best.distance) best = { box: target, distance };
  }
  return best?.box;
}

function overlapCross(moving: SnapBox, target: SnapBox, axis: "x" | "y"): number {
  const start = axis === "x" ? Math.max(moving.x, target.x) : Math.max(moving.y, target.y);
  const end = axis === "x" ? Math.min(moving.x + moving.width, target.x + target.width) : Math.min(moving.y + moving.height, target.y + target.height);
  if (end < start) return axis === "x" ? moving.x + moving.width / 2 : moving.y + moving.height / 2;
  return (start + end) / 2;
}

function gapMark(axis: "x" | "y", start: number, end: number, cross: number, fromEdge: [number, number], toEdge: [number, number]): GapMark {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  return { axis, start: from, end: to, cross, gap: Math.round(to - from), fromEdge, toEdge };
}

function xStops(targets: SnapBox[], page: PageSize): number[] {
  return unique([0, page.width / 2, page.width, ...targets.flatMap((box) => [box.x, box.x + box.width / 2, box.x + box.width])]);
}

function yStops(targets: SnapBox[], page: PageSize): number[] {
  return unique([0, page.height / 2, page.height, ...targets.flatMap((box) => [box.y, box.y + box.height / 2, box.y + box.height])]);
}

function closestDelta(edges: number[], stops: number[], threshold: number): { delta: number; stop: number } | undefined {
  let best: { delta: number; stop: number; distance: number } | undefined;
  for (const edge of edges) {
    for (const stop of stops) {
      const distance = Math.abs(edge - stop);
      if (distance > threshold) continue;
      if (!best || distance < best.distance) best = { delta: stop - edge, stop, distance };
    }
  }
  return best;
}

function snapEdge(value: number, stops: number[], threshold: number, hold?: number): number | undefined {
  if (hold !== undefined && Math.abs(value - hold) <= threshold * SNAP_RELEASE) return hold;
  let best: { stop: number; distance: number } | undefined;
  for (const stop of stops) {
    const distance = Math.abs(value - stop);
    if (distance > threshold) continue;
    if (!best || distance < best.distance) best = { stop, distance };
  }
  return best?.stop;
}

function unique(values: number[]): number[] {
  return [...new Set(values.map((value) => Math.round(value)))];
}
