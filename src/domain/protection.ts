import { THRESHOLD } from './scoring';
export const LOW_WINDOWS = 3;
export const VERIFY_TIMEOUT_MS = 30_000;
export function advanceStreak(streak: number, score: number | null) {
  return score !== null && Number.isFinite(score) && score < THRESHOLD ? Math.min(streak + 1, LOW_WINDOWS) : 0;
}
