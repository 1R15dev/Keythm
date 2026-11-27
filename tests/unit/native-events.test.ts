import { expect, it } from 'vitest';
import { legacyScrollAmount } from '../../src/main/native-events';
it('keeps vertical wheel detents independent of configured lines or pixel scaling', () => {
  expect(legacyScrollAmount({direction: 3, rotation: 1, amount: 3})).toBe(1);
  expect(legacyScrollAmount({direction: 3, rotation: -2, amount: 10})).toBe(-2);
});
it('keeps horizontal scroll timing without adding vertical scroll distance', () => {
  expect(legacyScrollAmount({direction: 4, rotation: 2, amount: 3})).toBe(0);
});
