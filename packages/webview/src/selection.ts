type SelectionNode = { id: string; type: string; parentId?: string };

/** A press on a member of the current selection, or on a child of a selected group, keeps that selection. */
export function keepsCurrentSelection(elements: readonly SelectionNode[], selectedIds: readonly string[], id: string | undefined, additive: boolean): boolean {
  if (!id || additive) return false;
  if (selectedIds.includes(id)) return true;
  return selectedIds.some((selected) => {
    if (!elements.some((element) => element.id === selected && element.type === "group")) return false;
    let parent = elements.find((element) => element.id === id)?.parentId;
    const guard = new Set<string>();
    while (parent && !guard.has(parent)) {
      if (parent === selected) return true;
      guard.add(parent);
      parent = elements.find((element) => element.id === parent)?.parentId;
    }
    return false;
  });
}

export type HitBox = { id: string; x: number; y: number; width: number; height: number; rotation?: number; z: number; hidden?: boolean; order?: number };

/** Elements under a slide point, frontmost first. Equal z keeps the later paint order in front. A rotated box is tested in its own axes. */
export function elementsAtPoint(elements: readonly HitBox[], x: number, y: number): string[] {
  return elements
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => !element.hidden && containsPoint(element, x, y))
    .sort((left, right) => right.element.z - left.element.z || (right.element.order ?? right.index) - (left.element.order ?? left.index))
    .map(({ element }) => element.id);
}

/** A repeated click at the same point selects the next element under that point. */
export function drillSelection(stack: readonly string[], selectedId: string | undefined, sameSpot: boolean): string | undefined {
  if (!stack.length) return undefined;
  if (!sameSpot || !selectedId || !stack.includes(selectedId)) return stack[0];
  return stack[(stack.indexOf(selectedId) + 1) % stack.length];
}

/** The first click selects the element that received the pointer. Later clicks at the same point cycle every element under that point. */
export function nextCanvasClick(clickedId: string | undefined, stack: readonly string[], selectedId: string | undefined, repeatClick: boolean, additive: boolean): string | undefined {
  if (!additive && repeatClick && selectedId && stack.length > 1 && stack.includes(selectedId)) {
    return drillSelection(stack, selectedId, true);
  }
  return clickedId ?? stack[0];
}

/** A repeated press at the same point keeps the current selection until the pointer is released without a drag. */
export function defersCanvasDrill(stack: readonly string[], selectedId: string | undefined, repeatClick: boolean, additive: boolean): boolean {
  return Boolean(!additive && repeatClick && selectedId && stack.length > 1 && stack.includes(selectedId));
}

function containsPoint(element: HitBox, x: number, y: number): boolean {
  const radians = (-(element.rotation ?? 0) * Math.PI) / 180;
  const dx = x - (element.x + element.width / 2);
  const dy = y - (element.y + element.height / 2);
  const localX = dx * Math.cos(radians) - dy * Math.sin(radians);
  const localY = dx * Math.sin(radians) + dy * Math.cos(radians);
  return Math.abs(localX) <= element.width / 2 && Math.abs(localY) <= element.height / 2;
}

/** Members drawn above a selected group. They should not take the hit while the group stays selected. */
export function coveredBySelectedGroup(elements: readonly SelectionNode[], selectedIds: readonly string[]): Set<string> {
  const covered = new Set<string>();
  for (const id of selectedIds) {
    if (!elements.some((element) => element.id === id && element.type === "group")) continue;
    const pending = elements.filter((element) => element.parentId === id).map((element) => element.id);
    const guard = new Set<string>();
    while (pending.length) {
      const child = pending.pop()!;
      if (guard.has(child)) continue;
      guard.add(child);
      covered.add(child);
      for (const element of elements) if (element.parentId === child) pending.push(element.id);
    }
  }
  return covered;
}
