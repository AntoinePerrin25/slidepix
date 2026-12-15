export type DiffRow =
  | { kind: "context" | "add" | "remove"; text: string; oldNumber?: number; newNumber?: number }
  | { kind: "gap"; count: number };

const DIFF_LINE_LIMIT = 4000;

/** Line diff of the committed file against the current document, with a few unchanged lines around each change. */
export function diffDocumentLines(before: string, after: string, context = 3): DiffRow[] {
  const left = linesOf(before);
  const right = linesOf(after);
  const rows = left.length > DIFF_LINE_LIMIT || right.length > DIFF_LINE_LIMIT
    ? unpaired(left, right)
    : aligned(left, right);
  return withContext(rows, context);
}

function linesOf(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
}

function unpaired(left: string[], right: string[]): DiffRow[] {
  return [
    ...left.map((text, index) => ({ kind: "remove" as const, text, oldNumber: index + 1 })),
    ...right.map((text, index) => ({ kind: "add" as const, text, newNumber: index + 1 }))
  ];
}

function aligned(left: string[], right: string[]): DiffRow[] {
  const table = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i]![j] = left[i] === right[j] ? (table[i + 1]![j + 1] ?? 0) + 1 : Math.max(table[i + 1]![j] ?? 0, table[i]![j + 1] ?? 0);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      rows.push({ kind: "context", text: left[i] ?? "", oldNumber: i + 1, newNumber: j + 1 });
      i += 1;
      j += 1;
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
      rows.push({ kind: "remove", text: left[i] ?? "", oldNumber: i + 1 });
      i += 1;
    } else {
      rows.push({ kind: "add", text: right[j] ?? "", newNumber: j + 1 });
      j += 1;
    }
  }
  while (i < left.length) {
    rows.push({ kind: "remove", text: left[i] ?? "", oldNumber: i + 1 });
    i += 1;
  }
  while (j < right.length) {
    rows.push({ kind: "add", text: right[j] ?? "", newNumber: j + 1 });
    j += 1;
  }
  return rows;
}

function withContext(rows: DiffRow[], context: number): DiffRow[] {
  const changed = rows.map((row, index) => row.kind === "context" ? -1 : index).filter((index) => index >= 0);
  if (!changed.length) return [];
  const keep = new Set<number>();
  for (const index of changed) {
    for (let cursor = Math.max(0, index - context); cursor <= Math.min(rows.length - 1, index + context); cursor += 1) keep.add(cursor);
  }
  const view: DiffRow[] = [];
  let skipped = 0;
  rows.forEach((row, index) => {
    if (!keep.has(index)) {
      skipped += 1;
      return;
    }
    if (skipped) view.push({ kind: "gap", count: skipped });
    skipped = 0;
    view.push(row);
  });
  if (skipped) view.push({ kind: "gap", count: skipped });
  return view;
}
