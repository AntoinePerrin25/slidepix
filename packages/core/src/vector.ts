/** SVG paths, connectors, and sanitized inline SVG. */

const PATH_COMMANDS = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/;
const BLOCKED_SVG = /<\s*\/?\s*(script|foreignObject|iframe|object|embed|image|feImage|link|style|animate(?:Transform)?|set|meta)\b|[\s/]on[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:/i;
const INTERNAL_SVG_REF = /^#[A-Za-z0-9_.-]+$/;
const PATH_TOKEN = /[A-Za-z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;

export type Point = { x: number; y: number };
export type VectorAnchorName = "center" | "top" | "right" | "bottom" | "left";
export type VectorAnchor = { x: number; y: number; elementId?: string; anchor: VectorAnchorName };
export type VectorRouting = "straight" | "elbow" | "curve";

export type VectorModel = {
  id: string;
  kind: "path" | "connector" | "svg";
  x: number;
  y: number;
  width: number;
  height: number;
  d: string;
  svg: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  markerStart: "none" | "arrow";
  markerEnd: "none" | "arrow";
  routing: VectorRouting;
  bend?: Point;
  from?: VectorAnchor;
  to?: VectorAnchor;
};

type Box = { id: string; x: number; y: number; width: number; height: number; rotation?: number };
type Segment =
  | { op: "M" | "L"; p: Point }
  | { op: "C"; c1: Point; c2: Point; p: Point }
  | { op: "Q"; c: Point; p: Point };

export type PathHandle = {
  segment: number;
  field: "p" | "c1" | "c2" | "c";
  x: number;
  y: number;
  kind: "anchor" | "control";
  linkSegment?: number;
};

export function isSafePath(value: string): boolean {
  return value.length <= 20_000 && PATH_COMMANDS.test(value);
}

/** Inline SVG may include comments, an XML declaration, several `<svg>` roots, and `<use href="#id">`. Scripts, handlers, embedded images, and external references are rejected. */
export function isSafeSvg(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 100_000) return false;
  const withoutComments = stripHtmlComments(trimmed);
  if (withoutComments === undefined || !isSvgDocumentSequence(withoutComments)) return false;
  const scanned = decodeSvgForScan(withoutComments);
  return !BLOCKED_SVG.test(scanned) && usesStayInsideDocument(scanned);
}

function stripHtmlComments(value: string): string | undefined {
  let out = "";
  let index = 0;
  while (index < value.length) {
    const start = value.indexOf("<!--", index);
    if (start < 0) {
      out += value.slice(index);
      break;
    }
    out += value.slice(index, start);
    const cursor = start + 4;
    if (value[cursor] === ">") {
      index = cursor + 1;
      continue;
    }
    if (value[cursor] === "-" && value[cursor + 1] === ">") {
      index = cursor + 2;
      continue;
    }
    const end = value.indexOf("-->", cursor);
    if (end < 0) return undefined;
    index = end + 3;
  }
  return out;
}

function decodeSvgForScan(value: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", colon: ":", tab: "\t", newline: "\n" };
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);?/gi, (_, dec: string) => codePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (entity, name: string) => named[name.toLowerCase()] ?? entity)
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u001F\u007F]/g, " ");
}

function codePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD";
  return String.fromCodePoint(code);
}

function usesStayInsideDocument(value: string): boolean {
  for (const tag of value.matchAll(/<use\b([^>]*)>/gi)) {
    const refs = [...(tag[1] ?? "").matchAll(/\b(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)];
    if (refs.length === 0) return false;
    for (const ref of refs) {
      if (!INTERNAL_SVG_REF.test((ref[1] ?? ref[2] ?? ref[3] ?? "").trim())) return false;
    }
  }
  return true;
}

function isSvgDocumentSequence(value: string): boolean {
  let index = 0;
  const skipSpace = () => {
    while (index < value.length && /\s/.test(value[index] ?? "")) index += 1;
  };
  skipSpace();
  if (value.startsWith("<?xml", index)) {
    const end = value.indexOf("?>", index);
    if (end < 0 || /stylesheet|href/i.test(value.slice(index, end))) return false;
    index = end + 2;
  }
  let documents = 0;
  while (index < value.length) {
    skipSpace();
    if (index >= value.length) break;
    if (!/^<svg[\s>]/i.test(value.slice(index))) return false;
    const close = value.toLowerCase().indexOf("</svg>", index);
    if (close < 0) return false;
    index = close + "</svg>".length;
    documents += 1;
  }
  return documents > 0;
}

export function anchorPoint(box: { x: number; y: number; width: number; height: number; rotation?: number }, anchor: VectorAnchorName): Point {
  const unrotated = anchor === "top"
    ? { x: box.x + box.width / 2, y: box.y }
    : anchor === "bottom"
      ? { x: box.x + box.width / 2, y: box.y + box.height }
      : anchor === "left"
        ? { x: box.x, y: box.y + box.height / 2 }
        : anchor === "right"
          ? { x: box.x + box.width, y: box.y + box.height / 2 }
          : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const radians = ((box.rotation ?? 0) * Math.PI) / 180;
  if (!radians) return unrotated;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = unrotated.x - cx;
  const dy = unrotated.y - cy;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

const ANCHORS: readonly VectorAnchorName[] = ["center", "top", "right", "bottom", "left"];

/** Closest side or center of another element, in slide units, within `maxDistance`. */
export function nearestAnchor(point: Point, boxes: readonly Box[], selfId: string, maxDistance: number): VectorAnchor | undefined {
  let best: { distance: number; anchor: VectorAnchor } | undefined;
  for (const box of boxes) {
    if (box.id === selfId) continue;
    for (const name of ANCHORS) {
      const at = anchorPoint(box, name);
      const distance = Math.hypot(at.x - point.x, at.y - point.y);
      if (distance <= maxDistance && (!best || distance < best.distance)) {
        best = { distance, anchor: { x: at.x, y: at.y, elementId: box.id, anchor: name } };
      }
    }
  }
  return best?.anchor;
}

/** Where the bend handle sits. A straight connector offers its midpoint so a drag can bow it. */
export function connectorBendPoint(start: Point, end: Point, routing: VectorRouting, bend?: Point): Point {
  if (bend && routing !== "straight") return bend;
  if (routing === "elbow") {
    const horizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
    return horizontal ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
  }
  return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
}

export function pathHandles(d: string): PathHandle[] {
  const segments = parsePath(d);
  if (!segments) return [];
  const handles: PathHandle[] = [];
  let anchor = -1;
  segments.forEach((segment, index) => {
    if (segment.op === "M" || segment.op === "L") {
      handles.push({ segment: index, field: "p", x: segment.p.x, y: segment.p.y, kind: "anchor" });
      anchor = index;
      return;
    }
    if (segment.op === "Q") {
      handles.push({ segment: index, field: "c", x: segment.c.x, y: segment.c.y, kind: "control", linkSegment: anchor });
      handles.push({ segment: index, field: "p", x: segment.p.x, y: segment.p.y, kind: "anchor" });
      anchor = index;
      return;
    }
    if (segment.op !== "C") return;
    handles.push({ segment: index, field: "c1", x: segment.c1.x, y: segment.c1.y, kind: "control", linkSegment: anchor });
    handles.push({ segment: index, field: "c2", x: segment.c2.x, y: segment.c2.y, kind: "control", linkSegment: index });
    handles.push({ segment: index, field: "p", x: segment.p.x, y: segment.p.y, kind: "anchor" });
    anchor = index;
  });
  return handles;
}

export function movePathHandle(d: string, segment: number, field: PathHandle["field"], x: number, y: number): string {
  const segments = parsePath(d);
  const target = segments?.[segment];
  if (!segments || !target) return d;
  const point = { x, y };
  if (field === "p") target.p = point;
  else if (target.op === "C" && (field === "c1" || field === "c2")) target[field] = point;
  else if (target.op === "Q" && field === "c") target.c = point;
  else return d;
  return serializePath(segments);
}

function resolveAnchor(anchor: VectorAnchor, boxes: readonly Box[], selfId: string): Point {
  const target = anchor.elementId ? boxes.find((item) => item.id === anchor.elementId && item.id !== selfId) : undefined;
  if (!target) return { x: anchor.x, y: anchor.y };
  return anchorPoint(target, anchor.anchor);
}

function route(start: Point, end: Point, routing: VectorRouting, bend?: Point): Point[] {
  if (routing === "elbow") return [start, connectorBendPoint(start, end, routing, bend), end];
  if (routing === "curve" && bend) return [start, bend, end];
  return [start, end];
}

function pathData(points: Point[], start: Point, end: Point, routing: VectorRouting, originX: number, originY: number, bend?: Point): string {
  const local = (point: Point) => `${trim(point.x - originX)} ${trim(point.y - originY)}`;
  if (routing === "curve") {
    const pull = bend ?? connectorBendPoint(start, end, "straight");
    if (bend) return `M ${local(start)} Q ${local(pull)} ${local(end)}`;
    const dx = (end.x - start.x) / 2;
    const dy = (end.y - start.y) / 2;
    return `M ${local(start)} C ${local({ x: start.x + dx, y: start.y })} ${local({ x: end.x - dx, y: end.y - dy })} ${local(end)}`;
  }
  return points.map((point, index) => `${index === 0 ? "M" : "L"} ${local(point)}`).join(" ");
}

function trim(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** Rewrites connector boxes from their anchors. Path and SVG elements keep the box the author set. */
export function syncVectors(vectors: VectorModel[], boxes: readonly Box[]): void {
  for (const element of vectors) {
    if (element.kind !== "connector" || !element.from || !element.to) continue;
    const start = resolveAnchor(element.from, boxes, element.id);
    const end = resolveAnchor(element.to, boxes, element.id);
    element.from.x = start.x;
    element.from.y = start.y;
    element.to.x = end.x;
    element.to.y = end.y;
    const points = route(start, end, element.routing, element.bend);
    const pad = Math.max(24, element.strokeWidth * 6);
    const minX = Math.min(...points.map((point) => point.x)) - pad;
    const minY = Math.min(...points.map((point) => point.y)) - pad;
    const maxX = Math.max(...points.map((point) => point.x)) + pad;
    const maxY = Math.max(...points.map((point) => point.y)) + pad;
    element.x = minX;
    element.y = minY;
    element.width = Math.max(1, maxX - minX);
    element.height = Math.max(1, maxY - minY);
    element.d = pathData(points, start, end, element.routing, minX, minY, element.bend);
  }
}

export function vectorMarkup(element: VectorModel): string {
  if (element.kind === "svg") {
    return isSafeSvg(element.svg) ? fitSvgToBox(element.svg.trim()) : "";
  }
  const viewBox = element.kind === "path" ? "0 0 100 100" : `0 0 ${trim(element.width)} ${trim(element.height)}`;
  const d = element.d.trim();
  if (!d || !isSafePath(d)) return `<svg class="slidepix-vector-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"></svg>`;
  const arrow = arrowheadMarkup(d, element.strokeWidth, element.markerStart === "arrow", element.markerEnd === "arrow", element.stroke);
  const cap = element.markerStart === "arrow" || element.markerEnd === "arrow" ? "butt" : "round";
  return `<svg class="slidepix-vector-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="none"><path class="slidepix-vector-stroke" d="${escapeAttr(arrow.d)}" fill="${escapeAttr(element.fill)}" stroke="${escapeAttr(element.stroke)}" stroke-width="${trim(element.strokeWidth)}" stroke-linecap="${cap}" stroke-linejoin="round"/>${arrow.heads}</svg>`;
}

/** Source attributes such as `width="1em"` would paint at the font size. The element box is the viewport. */
function fitSvgToBox(value: string): string {
  return value.replace(/<svg\b([^>]*)>/gi, (_tag, raw: string) => sizedSvg(raw));
}

/** Stretch only the outer diagram. Nested icon `<svg>` elements keep their own size. */
export function fitRootSvgToBox(value: string): string {
  return value.replace(/<svg\b([^>]*)>/i, (_tag, raw: string) => sizedSvg(raw));
}

function sizedSvg(raw: string): string {
  let attrs = raw.replace(/\s*\/\s*$/, "");
  attrs = attrs.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi, "");
  const style = attrs.match(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const existing = style?.[1] ?? style?.[2] ?? "";
  const kept = existing.split(";").map((part) => part.trim()).filter((part) => part && !/^(?:position|inset|top|right|bottom|left|width|height)\s*:/i.test(part));
  const body = [...kept, "position:absolute", "inset:0", "width:100%", "height:100%"].join(";");
  if (style) attrs = attrs.replace(style[0], "");
  return `<svg${attrs} width="100%" height="100%" style="${body.replace(/"/g, "&quot;")}">`;
}

/** Generated diagrams may nest `<svg>` icons. Scripts, handlers, and external references stay rejected. */
export function isSafeGeneratedSvg(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 500_000) return false;
  const withoutComments = stripHtmlComments(trimmed);
  if (withoutComments === undefined || !/^<svg[\s>]/i.test(withoutComments) || !/<\/svg>\s*$/i.test(withoutComments)) return false;
  const scanned = decodeSvgForScan(withoutComments);
  return !BLOCKED_SVG.test(scanned) && usesStayInsideDocument(scanned);
}

function arrowheadMarkup(d: string, strokeWidth: number, start: boolean, end: boolean, color: string): { d: string; heads: string } {
  const segments = parsePath(d);
  if (!segments || (!start && !end)) return { d, heads: "" };
  const length = Math.max(10, strokeWidth * 3.4);
  const heads: string[] = [];
  if (end) {
    const last = segments[segments.length - 1];
    const toward = incomingPoint(segments);
    if (last && toward) heads.push(placeHead(last, toward, length, color));
  }
  if (start) {
    const first = segments[0];
    const next = segments[1];
    const toward = outgoingPoint(segments);
    if (first?.op === "M" && next && toward) {
      const tip = { ...first.p };
      const retired = retreat(tip, toward, length);
      const tucked = retreat(tip, toward, Math.max(0, retired.used - Math.min(0.75, retired.used / 2)));
      const delta = { x: tucked.point.x - tip.x, y: tucked.point.y - tip.y };
      first.p = tucked.point;
      if (next.op === "C") next.c1 = { x: next.c1.x + delta.x, y: next.c1.y + delta.y };
      else if (next.op === "Q") next.c = { x: next.c.x + delta.x, y: next.c.y + delta.y };
      heads.push(`<path class="slidepix-vector-head" d="${triangle(tip, retired.point)}" fill="${escapeAttr(color)}" stroke="none"/>`);
    }
  }
  return { d: serializePath(segments), heads: heads.join("") };
}

function placeHead(segment: Segment, toward: Point, length: number, color: string): string {
  const tip = { ...segment.p };
  const retired = retreat(tip, toward, length);
  const tucked = retreat(tip, toward, Math.max(0, retired.used - Math.min(0.75, retired.used / 2)));
  const delta = { x: tucked.point.x - tip.x, y: tucked.point.y - tip.y };
  segment.p = tucked.point;
  if (segment.op === "C") segment.c2 = { x: segment.c2.x + delta.x, y: segment.c2.y + delta.y };
  else if (segment.op === "Q") segment.c = { x: segment.c.x + delta.x, y: segment.c.y + delta.y };
  return `<path class="slidepix-vector-head" d="${triangle(tip, retired.point)}" fill="${escapeAttr(color)}" stroke="none"/>`;
}

function retreat(tip: Point, toward: Point, distance: number): { point: Point; used: number } {
  const dx = toward.x - tip.x;
  const dy = toward.y - tip.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return { point: { ...tip }, used: 0 };
  const used = Math.min(distance, len * 0.45);
  return { point: { x: tip.x + (dx / len) * used, y: tip.y + (dy / len) * used }, used };
}

function triangle(tip: Point, base: Point): string {
  const dx = tip.x - base.x;
  const dy = tip.y - base.y;
  const dist = Math.hypot(dx, dy) || 1;
  const half = dist * 0.42;
  const px = -dy / dist;
  const py = dx / dist;
  return `M ${trim(tip.x)} ${trim(tip.y)} L ${trim(base.x + px * half)} ${trim(base.y + py * half)} L ${trim(base.x - px * half)} ${trim(base.y - py * half)} Z`;
}

function incomingPoint(segments: readonly Segment[]): Point | undefined {
  const last = segments[segments.length - 1];
  if (!last || last.op === "M") return undefined;
  if (last.op === "C") return last.c2;
  if (last.op === "Q") return last.c;
  const previous = segments[segments.length - 2];
  return previous?.p;
}

function outgoingPoint(segments: readonly Segment[]): Point | undefined {
  const next = segments[1];
  if (!next) return undefined;
  if (next.op === "C") return next.c1;
  if (next.op === "Q") return next.c;
  return next.p;
}

function parsePath(d: string): Segment[] | undefined {
  const tokens = d.match(PATH_TOKEN);
  if (!tokens) return undefined;
  const commands: { op: string; nums: number[] }[] = [];
  let op = "";
  let nums: number[] = [];
  const flush = () => { if (op) commands.push({ op, nums }); };
  for (const token of tokens) {
    if (/[A-Za-z]/.test(token)) {
      flush();
      op = token;
      nums = [];
    } else nums.push(Number(token));
  }
  flush();
  const segments: Segment[] = [];
  for (const command of commands) {
    const head = command.op.toUpperCase();
    if (command.op !== head) return undefined;
    if ((head === "M" || head === "L") && command.nums.length === 2) segments.push({ op: head, p: { x: command.nums[0]!, y: command.nums[1]! } });
    else if (head === "C" && command.nums.length === 6) segments.push({ op: "C", c1: { x: command.nums[0]!, y: command.nums[1]! }, c2: { x: command.nums[2]!, y: command.nums[3]! }, p: { x: command.nums[4]!, y: command.nums[5]! } });
    else if (head === "Q" && command.nums.length === 4) segments.push({ op: "Q", c: { x: command.nums[0]!, y: command.nums[1]! }, p: { x: command.nums[2]!, y: command.nums[3]! } });
    else if (head === "Z") continue;
    else return undefined;
  }
  return segments.length ? segments : undefined;
}

function serializePath(segments: readonly Segment[]): string {
  return segments.map((segment) => {
    if (segment.op === "C") return `C ${trim(segment.c1.x)} ${trim(segment.c1.y)} ${trim(segment.c2.x)} ${trim(segment.c2.y)} ${trim(segment.p.x)} ${trim(segment.p.y)}`;
    if (segment.op === "Q") return `Q ${trim(segment.c.x)} ${trim(segment.c.y)} ${trim(segment.p.x)} ${trim(segment.p.y)}`;
    return `${segment.op} ${trim(segment.p.x)} ${trim(segment.p.y)}`;
  }).join(" ");
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
