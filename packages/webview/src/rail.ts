/** The slide that should become current after `removedId` leaves `ids` (the list before removal). */
export function slideAfterRemoval(ids: readonly string[], removedId: string): string | undefined {
  const index = ids.indexOf(removedId);
  if (index < 0) return undefined;
  const remaining = ids.filter((id) => id !== removedId);
  return remaining[Math.min(index, remaining.length - 1)];
}

export function railDropIndex(midpoints: number[], pointerY: number, from: number): number {
  let insert = 0;
  for (let index = 0; index < midpoints.length; index += 1) {
    if (pointerY > midpoints[index]!) insert = index + 1;
  }
  return Math.max(0, Math.min(midpoints.length - 1, insert > from ? insert - 1 : insert));
}
