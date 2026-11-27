export const FEATURES = {
  typing_speed: {label: '타이핑 속도', unit: '회/s', modality: 'keyboard', minimum: 8},
  hold_mean: {label: '키 누름 시간', unit: 's', modality: 'keyboard', minimum: 6},
  hold_std: {label: '키 누름 편차', unit: 's', modality: 'keyboard', minimum: 10},
  interval_mean: {label: '키 입력 간격', unit: 's', modality: 'keyboard', minimum: 6},
  rhythm: {label: '타이핑 리듬 CV', unit: '', modality: 'keyboard', minimum: 10},
  pause_rate: {label: '휴식 빈도', unit: '회/min', modality: 'keyboard', minimum: 10},
  pause_mean: {label: '평균 휴식 시간', unit: 's', modality: 'keyboard', minimum: 2},
  speed_change: {label: '타이핑 속도 변화', unit: '회/s', modality: 'keyboard', minimum: 12},
  burst_length: {label: '연속 입력 길이', unit: '회', modality: 'keyboard', minimum: 12},
  mouse_speed: {label: '마우스 속도', unit: 'px/s', modality: 'mouse', minimum: 8},
  mouse_accel: {label: '마우스 가속도', unit: 'px/s²', modality: 'mouse', minimum: 12},
  direction_change: {label: '이동 방향 변화', unit: 'rad', modality: 'mouse', minimum: 6},
  straightness: {label: '이동 경로 직선성', unit: '', modality: 'mouse', minimum: 8},
  distance: {label: '마우스 이동 거리', unit: 'px', modality: 'mouse', minimum: 15},
  click_interval: {label: '클릭 간격', unit: 's', modality: 'click', minimum: 2},
  double_click: {label: '더블클릭 간격', unit: 's', modality: 'click', minimum: 2},
  move_to_click: {label: '이동 후 클릭 시간', unit: 's', modality: 'click', minimum: 2},
  scroll_speed: {label: '스크롤 속도', unit: '단위/s', modality: 'scroll', minimum: 2},
  scroll_rhythm: {label: '스크롤 간격', unit: 's', modality: 'scroll', minimum: 2},
} as const;
export type Feature = keyof typeof FEATURES;
export type Values = Partial<Record<Feature, number | null>>;
export interface Counts { keyboard: number; mouse: number; click: number; scroll: number }
export interface InputWindow { values: Values; support: Partial<Record<Feature, number>>; counts: Counts }
export const zeroCounts = (): Counts => ({keyboard: 0, mouse: 0, click: 0, scroll: 0});
export const isFeature = (value: string): value is Feature => Object.hasOwn(FEATURES, value);
export const validValue = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
