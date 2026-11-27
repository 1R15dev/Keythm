import { expect, it } from 'vitest';
import { chartSegments, historySummary } from '../../src/renderer/history';
it('keeps missing-input gaps and spaces points by real time', () => {
  const points = [{at: 0, score: 100}, {at: 6000, score: null}, {at: 12000, score: 50}, {at: 18000, score: 75}];
  const segments = chartSegments(points, 0, 18000, 180, 100);
  expect(segments).toEqual([[[0, 0]], [[120, 50], [180, 25]]]);
  expect(historySummary(points)).toEqual({valid: 3, missing: 1, mean: 75, min: 50, max: 100});
});
it('ignores missing input instead of showing it as zero percent', () => {
  expect(historySummary([{at: 0, score: null}])).toEqual({valid: 0, missing: 1, mean: null, min: null, max: null});
  expect(chartSegments([{at: 0, score: null}], 0, 60000, 600, 100)).toEqual([]);
});
