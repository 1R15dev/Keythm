import type { HistoryPoint } from '../shared/api';
export function chartSegments(points: HistoryPoint[], from: number, to: number, width: number, height: number) {
  const segments: [number, number][][] = [];
  let current: [number, number][] = [];
  for (const point of points) {
    if (point.at < from || point.at > to) continue;
    if (point.score === null) { if (current.length) segments.push(current); current = []; continue; }
    current.push([(point.at - from) / Math.max(to - from, 1) * width, height * (1 - point.score / 100)]);
  }
  if (current.length) segments.push(current);
  return segments;
}
export function historySummary(points: HistoryPoint[]) {
  const values = points.flatMap(point => point.score === null ? [] : [point.score]);
  return {valid: values.length, missing: points.length - values.length,
    mean: values.length ? values.reduce((s, n) => s + n, 0) / values.length : null,
    min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null};
}
