import { collectMembers, groupElements, reidentifyElements, scaleMembers, topLevelIds, unionBox, type Box, type SlideElement } from "@slidepix/core";

export const REPEAT_AXIS_MAX = 16;
export const REPEAT_CELL_MAX = 64;

export type RepeatMode = "step" | "fit";

/** `step` keeps the box size and grows by the gap. `fit` sizes every copy from the frame, padding, and gap. */
export type RepeatSpec = {
  mode: RepeatMode;
  columns: number;
  rows: number;
  gapX: number;
  gapY: number;
  padding: number;
  width: number;
  height: number;
};

export type RepeatGrid = {
  cells: Box[];
  frame: Box;
  cell: { width: number; height: number };
};

export type RepeatPlan = {
  grid: RepeatGrid;
  scaled: boolean;
  copyCount: number;
};

type RepeatSnapshot = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  from?: { x: number; y: number };
  to?: { x: number; y: number };
  bend?: { x: number; y: number };
};

export function defaultGap(box: Box): number {
  return Math.round(Math.min(64, Math.max(16, Math.min(box.width, box.height) * 0.08)));
}

export function defaultRepeatSpec(box: Box, page: { width: number; height: number }): RepeatSpec {
  const gap = defaultGap(box);
  const cellW = Math.max(1, Math.round(box.width));
  const cellH = Math.max(1, Math.round(box.height));
  const across = Math.max(1, Math.floor((page.width - box.x + gap) / (cellW + gap)));
  let columns = Math.min(3, across);
  let rows = 1;
  if (columns < 2) {
    columns = 1;
    rows = 2;
  }
  return { mode: "step", columns, rows, gapX: gap, gapY: gap, padding: 0, width: cellW, height: cellH };
}

export function repeatGrid(origin: { x: number; y: number }, spec: RepeatSpec): RepeatGrid | { error: string } {
  const columns = Math.round(spec.columns);
  const rows = Math.round(spec.rows);
  if (!Number.isFinite(columns) || !Number.isFinite(rows) || columns < 1 || rows < 1) return { error: "Enter at least one column and one row." };
  if (columns > REPEAT_AXIS_MAX || rows > REPEAT_AXIS_MAX) return { error: `Repeat at most ${REPEAT_AXIS_MAX} columns and ${REPEAT_AXIS_MAX} rows.` };
  if (columns * rows > REPEAT_CELL_MAX) return { error: `Repeat at most ${REPEAT_CELL_MAX} copies at once.` };
  const width = Math.round(spec.width);
  const height = Math.round(spec.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return { error: "Enter a box size larger than zero." };
  const gapX = Math.max(0, Math.round(Number.isFinite(spec.gapX) ? spec.gapX : 0));
  const gapY = Math.max(0, Math.round(Number.isFinite(spec.gapY) ? spec.gapY : 0));
  const padding = Math.max(0, Math.round(Number.isFinite(spec.padding) ? spec.padding : 0));
  const x0 = Math.round(origin.x);
  const y0 = Math.round(origin.y);
  if (spec.mode === "fit") {
    const innerW = width - padding * 2 - gapX * (columns - 1);
    const innerH = height - padding * 2 - gapY * (rows - 1);
    if (innerW < columns || innerH < rows) return { error: "The frame is too small for this padding and gap." };
    const cells = cellsInFrame({ x: x0, y: y0, width, height }, { columns, rows, gapX, gapY, padding, innerW, innerH });
    return { cells, frame: { x: x0, y: y0, width, height }, cell: { width: cells[0]!.width, height: cells[0]!.height } };
  }
  const cells: Box[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      cells.push({ x: x0 + column * (width + gapX), y: y0 + row * (height + gapY), width, height });
    }
  }
  return { cells, frame: unionBox(cells), cell: { width, height } };
}

export function repeatSummary(grid: RepeatGrid, spec: RepeatSpec): string {
  const across = spec.columns === 1 ? "1 column" : `${spec.columns} columns`;
  const down = spec.rows === 1 ? "1 row" : `${spec.rows} rows`;
  const cell = `${grid.cell.width} × ${grid.cell.height}`;
  const frame = `${grid.frame.width} × ${grid.frame.height}`;
  if (spec.mode === "step") return `${across} by ${down}. Each box is ${cell}. The grid fills ${frame}.`;
  return `${across} by ${down} inside ${frame}. Each box becomes ${cell}.`;
}

export function planRepeat(elements: readonly SlideElement[], selectedIds: readonly string[], spec: RepeatSpec): RepeatPlan | { error: string } {
  const issue = repeatIssue(elements, selectedIds, spec);
  if (issue) return { error: issue };
  const origin = unionBox(collectMembers(elements, selectedIds));
  const grid = repeatGrid(origin, spec);
  if ("error" in grid) return grid;
  const first = grid.cells[0]!;
  return { grid, scaled: !sameBox(origin, first), copyCount: grid.cells.length - 1 };
}

export function applyRepeat(elements: SlideElement[], selectedIds: readonly string[], spec: RepeatSpec): { addedIds: string[]; scaled: boolean } | { error: string } {
  const plan = planRepeat(elements, selectedIds, spec);
  if ("error" in plan) return plan;
  const members = collectMembers(elements, selectedIds);
  const origin = unionBox(members);
  const first = plan.grid.cells[0]!;
  if (plan.scaled) scaleMembers(elements, members.map(snapshot), origin, first);
  const addedIds: string[] = [];
  for (const cell of plan.grid.cells.slice(1)) {
    const clones = reidentifyElements(structuredClone(members), false);
    for (const copy of clones) delete copy.name;
    scaleMembers(clones, clones.map(snapshot), origin, cell);
    const roots = clones.filter((copy) => !copy.parentId || !clones.some((other) => other.id === copy.parentId));
    if (roots.length > 1) {
      const group = emptyGroup();
      groupElements(clones, roots.map((root) => root.id), group);
      addedIds.push(group.id);
    } else if (roots[0]) addedIds.push(roots[0].id);
    elements.push(...clones);
  }
  return { addedIds, scaled: plan.scaled };
}

function repeatIssue(elements: readonly SlideElement[], selectedIds: readonly string[], spec: RepeatSpec): string | undefined {
  const tops = topLevelIds(elements, selectedIds).flatMap((id) => {
    const element = elements.find((item) => item.id === id);
    return element ? [element] : [];
  });
  if (!tops.length) return "Select an element to repeat.";
  if (tops.some((element) => element.locked)) return "Unlock the selection before repeating it.";
  const grid = repeatGrid(unionBox(collectMembers(elements, selectedIds)), spec);
  return "error" in grid ? grid.error : undefined;
}

function cellsInFrame(frame: Box, grid: { columns: number; rows: number; gapX: number; gapY: number; padding: number; innerW: number; innerH: number }): Box[] {
  const cellW = grid.innerW / grid.columns;
  const cellH = grid.innerH / grid.rows;
  const cells: Box[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const left = frame.x + grid.padding + column * (cellW + grid.gapX);
      const top = frame.y + grid.padding + row * (cellH + grid.gapY);
      const right = column === grid.columns - 1 ? frame.x + frame.width - grid.padding : frame.x + grid.padding + (column + 1) * cellW + column * grid.gapX;
      const bottom = row === grid.rows - 1 ? frame.y + frame.height - grid.padding : frame.y + grid.padding + (row + 1) * cellH + row * grid.gapY;
      const x = Math.round(left);
      const y = Math.round(top);
      cells.push({ x, y, width: Math.max(1, Math.round(right) - x), height: Math.max(1, Math.round(bottom) - y) });
    }
  }
  return cells;
}

function sameBox(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function snapshot(element: SlideElement): RepeatSnapshot {
  return {
    id: element.id,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    from: element.type === "vector" && element.from ? { x: element.from.x, y: element.from.y } : undefined,
    to: element.type === "vector" && element.to ? { x: element.to.x, y: element.to.y } : undefined,
    bend: element.type === "vector" && element.bend ? { x: element.bend.x, y: element.bend.y } : undefined
  };
}

function emptyGroup(): Extract<SlideElement, { type: "group" }> {
  return { id: crypto.randomUUID(), morphKey: crypto.randomUUID(), type: "group", x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, z: 0, locked: false, hidden: false };
}
