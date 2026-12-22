export function pasteDelta(
  elements: readonly { x: number; y: number }[],
  point: { x: number; y: number } | undefined,
  page: { width: number; height: number },
  fallback = 20
): { dx: number; dy: number } {
  if (!elements.length) return { dx: 0, dy: 0 };
  if (!point || point.x < 0 || point.y < 0 || point.x > page.width || point.y > page.height) {
    return { dx: fallback, dy: fallback };
  }
  const minX = Math.min(...elements.map((element) => element.x));
  const minY = Math.min(...elements.map((element) => element.y));
  return { dx: Math.round(point.x - minX), dy: Math.round(point.y - minY) };
}
