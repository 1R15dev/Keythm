import { expect, it } from 'vitest';
import { advanceStreak } from '../../src/domain/protection';
import { evaluate, train } from '../../src/domain/scoring';
const values = {typing_speed: 2, hold_mean: .1, interval_mean: .3, mouse_speed: 200, direction_change: .2, straightness: .8};
const profile = train(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, [v,v,v,v]])));
it('requires three consecutive observed low windows and resets on a gap or healthy score', () => {
  expect(advanceStreak(0, 74)).toBe(1);
  expect(advanceStreak(1, 20)).toBe(2);
  expect(advanceStreak(2, 0)).toBe(3);
  expect(advanceStreak(2, null)).toBe(0);
  expect(advanceStreak(2, 75)).toBe(0);
  expect(advanceStreak(2, NaN)).toBe(0);
});
it('supports well-observed keyboard or mouse alone without changing legacy combined evaluation', () => {
  const keyboard = {typing_speed: 2, hold_mean: .1, interval_mean: .3};
  const mouse = {mouse_speed: 200, direction_change: .2, straightness: .8};
  expect(evaluate(profile, keyboard).score).toBeNull();
  expect(evaluate(profile, keyboard, true).score).toBeCloseTo(100);
  expect(evaluate(profile, keyboard, true).basis).toBe('keyboard');
  expect(evaluate(profile, mouse, true).score).toBeCloseTo(100);
  expect(evaluate(profile, mouse, true).basis).toBe('mouse');
  expect(evaluate(profile, values, true).basis).toBe('combined');
  expect(evaluate(profile, {typing_speed: 20, mouse_speed: 2}, true).score).toBeNull();
  expect(evaluate(profile, {}, true).score).toBeNull();
});
it('does not let one weakly observed modality distort a sufficiently observed modality', () => {
  const result = evaluate(profile, {typing_speed: 2, hold_mean: .1, interval_mean: .3, mouse_speed: 20000}, true);
  expect(result.score).toBeCloseTo(100);
  expect(result.details.find(d => d.feature === 'mouse_speed')?.contribution).toBe(0);
});
