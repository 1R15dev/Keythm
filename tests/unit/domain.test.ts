import { describe, expect, it } from 'vitest';
import { Aggregator } from '../../src/domain/aggregator';
import { CORE, evaluate, train } from '../../src/domain/scoring';

function samples() {
  return Object.fromEntries(Object.keys(CORE).map(key => [key, [1, 1.1, .9, 1]]));
}
describe('behavior statistics and scoring compatibility', () => {
  it('suppresses key repeat and keeps only timing after release', () => {
    const a = new Aggregator(0);
    for (let i = 0; i < 10; i++) {
      a.press(30, i * .4); a.press(30, i * .4 + .01); a.release(30, i * .4 + .1);
    }
    const window = a.flush(6);
    expect(window.counts.keyboard).toBe(10);
    expect(window.values.typing_speed).toBeCloseTo(10 / 6);
    expect(window.values.hold_mean).toBeCloseTo(.1);
    expect(window.values.interval_mean).toBeCloseTo(.4);
    expect(window.values.mouse_speed).toBeNull();
    expect(a.flush(12).counts.keyboard).toBe(0);
    expect(JSON.stringify(window)).not.toMatch(/keycode|keyTimes|lastPos|down/);
  });
  it('does not invent values for too few observations', () => {
    const a = new Aggregator(0); a.press(3, .2); a.release(3, .3);
    expect(a.flush(6).values.typing_speed).toBeNull();
  });
  it('preserves robust six-feature training and normalized weights', () => {
    const rows = train(samples());
    expect(rows).toHaveLength(6);
    expect(rows.filter(r => r.modality === 'keyboard')).toHaveLength(3);
    expect(rows.reduce((sum, r) => sum + r.weight, 0)).toBeCloseTo(1);
    expect(rows[0].center).toBe(1);
    expect(rows[0].scale).toBe(.12);
  });
  it('gates scores on both activities and sufficient profile coverage', () => {
    const rows = train(samples());
    expect(evaluate(rows, {}).score).toBeNull();
    expect(evaluate(rows, {typing_speed: 1, hold_mean: 1, interval_mean: 1}).score).toBeNull();
    expect(evaluate(rows, {typing_speed: 1, hold_mean: 1, interval_mean: 1}).details.every(d => d.contribution === 0)).toBe(true);
    expect(evaluate(rows, Object.fromEntries(Object.keys(CORE).map(k => [k, 1]))).score).toBe(100);
  });
  it('explains actual per-feature differences instead of repeating weights', () => {
    const rows = train(samples());
    const values = Object.fromEntries(Object.keys(CORE).map(k => [k, 1]));
    values.typing_speed = 2;
    const result = evaluate(rows, values);
    expect(result.score).toBeCloseTo(83.346, 2);
    const speed = result.details.find(d => d.feature === 'typing_speed')!;
    expect(speed.similarity).toBeLessThan(1);
    expect(speed.direction).toBe('higher');
    expect(speed.actual).toBe(2);
    expect(speed.baseline).toBe(1);
    expect(result.details.find(d => d.feature === 'mouse_speed')!.similarity).toBe(100);
    expect(result.summary).toContain('타이핑 속도');
  });
  it('rejects incomplete training and excludes nonfinite or negative input', () => {
    expect(() => train({typing_speed: [1]})).toThrow();
    const rows = train(samples());
    expect(evaluate(rows, {typing_speed: NaN, mouse_speed: Infinity, hold_mean: -1}).score).toBeNull();
  });
});
