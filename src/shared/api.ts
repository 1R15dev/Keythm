import type { Counts } from '../domain/features';
import type { Comparison, Profile } from '../domain/scoring';
import type { Theme } from '../main/store';
export type Mode = 'idle' | 'starting' | 'learn' | 'compare' | 'saving' | 'deleting';
export interface Permission { allowed: boolean; message: string | null }
export interface HistoryPoint { at: number; score: number | null }
export interface Protection {
  available: boolean; enabled: boolean; authenticating: boolean;
  status: 'off' | 'watching' | 'challenge' | 'locking' | 'locked' | 'error';
  lowStreak: number; deadline: number | null;
}
export interface AppState {
  mode: Mode; startingMode: 'learn' | 'compare' | null; theme: Theme; profile: Profile | null; profileError: string | null;
  permission: Permission; notice: string | null; counts: Counts;
  progress: {keyboard: number; mouse: number}; result: Comparison | null;
  history: HistoryPoint[];
  protection: Protection;
}
export interface KeythmAPI {
  getState(): Promise<AppState>;
  subscribe(listener: (state: AppState) => void): () => void;
  start(mode: 'learn' | 'compare', accepted: boolean): Promise<AppState>;
  stop(): Promise<AppState>;
  protect(accepted: boolean): Promise<AppState>;
  setTheme(theme: Theme): Promise<AppState>;
  deleteProfile(confirmed: boolean): Promise<AppState>;
  refreshPermission(): Promise<AppState>;
  toggleOverlay(): Promise<void>;
}
declare global { interface Window { keythm: KeythmAPI } }
