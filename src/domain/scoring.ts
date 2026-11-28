import { FEATURES, validValue, type Feature, type Values } from './features';

export const WINDOW_MS = 6000;
export const THRESHOLD = 75;
export const CORE: Partial<Record<Feature, number>> = {
  typing_speed: 4, hold_mean: 4, interval_mean: 4,
  mouse_speed: 3, direction_change: 3, straightness: 3,
};
export const OPTIONAL: Feature[] = ['click_interval', 'move_to_click', 'scroll_speed', 'scroll_rhythm'];
export interface ProfileRow { feature: Feature; center: number; scale: number; weight: number; modality?: string }
export interface Profile {
  version: 2; trainedAt: string | null; features: ProfileRow[];
  sampleCounts: Partial<Record<Feature, number>>; legacy: boolean;
}
export interface Detail {
  feature: Feature; label: string; unit: string; actual: number | null;
  baseline: number; similarity: number | null; contribution: number;
  direction: 'higher' | 'lower' | 'similar' | 'missing';
}
export interface Comparison { score: number | null; coverage: number; summary: string; details: Detail[]; basis?: 'keyboard' | 'mouse' | 'combined' }
export const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
export const std = (a: number[]) => Math.sqrt(mean(a.map(v => (v - mean(a)) ** 2)));
export function median(a: number[]) {
  const b = [...a].sort((x, y) => x - y), i = Math.floor(b.length / 2);
  return b.length % 2 ? b[i] : (b[i - 1] + b[i]) / 2;
}
export function train(samples: Record<string, number[]>): ProfileRow[] {
  for (const [feature, required] of Object.entries(CORE)) {
    if ((samples[feature] ?? []).filter(validValue).length < required!) throw new Error('학습에 필요한 입력이 아직 부족해요.');
  }
  const rows: ProfileRow[] = [];
  const keys = [...Object.keys(CORE), ...OPTIONAL].sort() as Feature[];
  for (const feature of keys) {
    const values = (samples[feature] ?? []).filter(validValue);
    if (values.length < (CORE[feature] ?? 3)) continue;
    const center = median(values), spread = median(values.map(v => Math.abs(v - center))) * 1.4826;
    const floor = Math.max(Math.abs(center) * .12, .001);
    let weight = Math.min(values.length / 6, 1) / (1 + spread / floor);
    if (OPTIONAL.includes(feature)) weight *= .7;
    rows.push({feature, center, scale: Math.max(spread, floor), weight, modality: FEATURES[feature].modality});
  }
  rows.sort((a, b) => b.weight - a.weight);
  const chosen = ['keyboard', 'mouse'].flatMap(group => rows.filter(r => r.modality === group).slice(0, 2));
  chosen.push(...rows.filter(r => !chosen.includes(r)).slice(0, 6 - chosen.length));
  const total = chosen.reduce((s, r) => s + r.weight, 0);
  return chosen.map(r => ({...r, weight: r.weight / total})).sort((a, b) => b.weight - a.weight);
}
export function evaluate(profile: ProfileRow[], values: Values, allowSingleModality = false): Comparison {
  let observed = profile.filter(r => validValue(values[r.feature]));
  const usable = ['keyboard', 'mouse'].filter(group => {
    const rows = profile.filter(r => FEATURES[r.feature].modality === group);
    const present = observed.filter(r => FEATURES[r.feature].modality === group);
    return present.length >= 2 && present.reduce((s, r) => s + r.weight, 0) >= rows.reduce((s, r) => s + r.weight, 0) * .6;
  });
  if (allowSingleModality) observed = observed.filter(r => {
    const group = FEATURES[r.feature].modality;
    return usable.includes(group === 'click' || group === 'scroll' ? 'mouse' : group);
  });
  const coverage = observed.reduce((s, r) => s + r.weight, 0);
  const modalities = new Set(observed.map(r => FEATURES[r.feature].modality));
  const enough = allowSingleModality ? usable.length > 0 : coverage >= .55 && modalities.has('keyboard') && modalities.has('mouse');
  const details: Detail[] = profile.map(row => {
    const actual = validValue(values[row.feature]) ? values[row.feature]! : null;
    const distance = actual === null ? null : Math.abs(actual - row.center) / row.scale;
    const similarity = distance === null ? null : 100 * Math.exp(-(Math.max(0, distance - .75) ** 2) / 8);
    return {feature: row.feature, label: FEATURES[row.feature].label, unit: FEATURES[row.feature].unit,
      actual, baseline: row.center, similarity,
      contribution: actual === null || !enough || !observed.includes(row) ? 0 : row.weight / coverage,
      direction: actual === null ? 'missing' : distance! <= .75 ? 'similar' : actual > row.center ? 'higher' : 'lower'};
  });
  const score = enough ? Math.min(100, Math.max(0, details.reduce((s, d) => s + (d.similarity ?? 0) * d.contribution, 0))) : null;
  const different = details.filter(d => d.contribution > 0 && d.similarity !== null && d.similarity < THRESHOLD)
    .sort((a, b) => (100 - b.similarity!) * b.contribution - (100 - a.similarity!) * a.contribution)[0];
  const summary = score === null ? (allowSingleModality ? '비교할 입력이 더 필요해요. 키보드나 마우스의 입력이 충분히 모일 때까지 판단을 보류해요.' : '키보드와 마우스 입력이 더 필요해요. 입력이 부족한 구간은 비교하지 않아요.')
    : !different ? '이번 입력은 학습한 패턴과 전반적으로 비슷해요.'
    : `${different.label}${different.direction === 'higher' ? ' 값이 학습 때보다 높아요.' : ' 값이 학습 때보다 낮아요.'}`;
  return {score, coverage, summary, details, ...(allowSingleModality && enough ? {basis: usable.length === 2 ? 'combined' as const : usable[0] as 'keyboard' | 'mouse'} : {})};
}
