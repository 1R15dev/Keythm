import { expect, it } from 'vitest';
import fixture from '../fixtures/legacy-parity.json';
import { Aggregator } from '../../src/domain/aggregator';
import { evaluate, train } from '../../src/domain/scoring';
import type { Feature } from '../../src/domain/features';
it('matches the original Python trainer and evaluator on independent synthetic fixtures', () => {
  for (const sample of fixture.cases) {
    const rows = train(sample.samples);
    expect(rows.map(r => r.feature)).toEqual(sample.profile.map(r => r.feature));
    rows.forEach((row, i) => {
      expect(row.center).toBeCloseTo(sample.profile[i].center, 10);
      expect(row.scale).toBeCloseTo(sample.profile[i].scale, 10);
      expect(row.weight).toBeCloseTo(sample.profile[i].weight, 10);
    });
    const result = evaluate(rows, sample.values);
    expect(result.score).toBeCloseTo(sample.score, 10);
    expect(result.coverage).toBeCloseTo(sample.coverage, 10);
  }
});
it('matches Python aggregate values and minimum observation thresholds for every feature', () => {
  const aggregator = new Aggregator(0);
  const events: {at: number; run: () => void}[] = [];
  for (let i = 0; i < 20; i++) {
    const t = .1 + i * .22;
    events.push({at: t, run: () => aggregator.press(i, t)}, {at: t + .01, run: () => aggregator.press(i, t + .01)}, {at: t + .07, run: () => aggregator.release(i, t + .07)});
  }
  for (let i = 0; i < 40; i++) events.push({at: .1 + i * .12, run: () => aggregator.move(i * 3, Math.sin(i * .3) * 20, .1 + i * .12)});
  for (const t of [.5,.8,1.7,2.4]) events.push({at: t, run: () => aggregator.click(t)});
  for (const t of [.6,1.3,2,2.9]) events.push({at: t, run: () => aggregator.scroll(2, t)});
  events.sort((a, b) => a.at - b.at).forEach(event => event.run());
  const window = aggregator.flush(6);
  expect(window.counts).toEqual(fixture.aggregate.counts);
  expect(window.support).toEqual(fixture.aggregate.support);
  for (const [name, expected] of Object.entries(fixture.aggregate.values)) {
    if (expected === null) expect(window.values[name as Feature]).toBeNull();
    else expect(window.values[name as Feature]).toBeCloseTo(expected, 10);
  }
});
