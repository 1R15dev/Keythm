import { FEATURES, validValue, zeroCounts, type Counts, type Feature, type InputWindow } from '../domain/features';
import { CORE, evaluate, train } from '../domain/scoring';
import { Store, type Theme } from './store';
import type { AppState, Permission } from '../shared/api';

export interface CaptureCallbacks { window(window: InputWindow): void; activity(counts: Counts): void; error(message: string): void }
export interface Capture { start(callbacks: CaptureCallbacks): Promise<void>; stop(): void }
export class Controller {
  private state: AppState;
  private samples: Record<string, number[]> = {};
  private committedCounts = zeroCounts();
  private listeners = new Set<(state: AppState) => void>();
  private generation = 0;
  private pending: Promise<void> = Promise.resolve();
  private themePending: Promise<void> = Promise.resolve();
  private saving = false;
  private deleting = false;
  private closing = false;
  private deletionPending: Promise<void> = Promise.resolve();
  constructor(private store: Store, private capture: Capture, private permission: () => Permission, private now = Date.now) {
    this.state = {mode: 'idle', startingMode: null, theme: 'dark', profile: null, profileError: null,
      permission: {allowed: false, message: null}, notice: null, counts: zeroCounts(),
      progress: {keyboard: 0, mouse: 0}, result: null, history: []};
  }
  async initialize() {
    const loaded = await this.store.loadProfile();
    this.state.profile = loaded.profile; this.state.profileError = loaded.error;
    this.state.theme = await this.store.loadTheme(); this.refreshPermission();
  }
  snapshot(): AppState { return structuredClone(this.state); }
  subscribe(listener: (state: AppState) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { const snapshot = this.snapshot(); for (const listener of this.listeners) listener(snapshot); }
  refreshPermission() { this.state.permission = this.permission(); this.emit(); return this.snapshot(); }
  async start(mode: 'learn' | 'compare', accepted: boolean) {
    if (!accepted || this.state.mode !== 'idle' || this.saving || this.deleting || this.closing) return this.snapshot();
    if (mode === 'compare' && !this.state.profile) return this.snapshot();
    this.state.permission = this.permission();
    if (!this.state.permission.allowed) { this.state.notice = this.state.permission.message; this.emit(); return this.snapshot(); }
    const generation = ++this.generation;
    this.state.mode = 'starting'; this.state.startingMode = mode; this.state.notice = null; this.state.counts = zeroCounts();
    this.committedCounts = zeroCounts(); this.samples = {};
    this.state.progress = {keyboard: 0, mouse: 0}; this.emit();
    try {
      await this.capture.start({
        window: window => { if (generation === this.generation) this.consume(window); },
        activity: counts => {
          if (generation !== this.generation) return;
          for (const key of Object.keys(counts) as (keyof Counts)[]) this.state.counts[key] = this.committedCounts[key] + counts[key];
          this.emit();
        },
        error: message => { if (generation === this.generation) { this.stop(); this.state.notice = message; this.emit(); } },
      });
      if (generation !== this.generation) { this.capture.stop(); return this.snapshot(); }
      this.state.mode = mode; this.state.startingMode = null;
      if (mode === 'compare') { this.state.history = []; this.state.result = null; }
      this.emit();
    } catch {
      if (generation === this.generation) {
        this.stop(); this.state.notice = '입력 수집을 시작할 수 없어요. 권한을 확인하고 앱을 다시 실행해 주세요.'; this.emit();
      }
    }
    return this.snapshot();
  }
  private consume(window: InputWindow) {
    if (this.state.mode !== 'learn' && this.state.mode !== 'compare') return;
    for (const key of Object.keys(this.committedCounts) as (keyof Counts)[]) this.committedCounts[key] += window.counts[key];
    this.state.counts = {...this.committedCounts};
    if (this.state.mode === 'compare') {
      const result = evaluate(this.state.profile!.features, window.values);
      this.state.result = result;
      const lastTime = this.state.history.at(-1)?.at;
      const at = Math.max(this.now(), lastTime === undefined ? 0 : lastTime + 1);
      this.state.history.push({at, score: result.score});
      if (this.state.history.length > 300) this.state.history.shift();
    } else {
      for (const [key, value] of Object.entries(window.values)) {
        if (Object.hasOwn(FEATURES, key) && validValue(value)) {
          const samples = this.samples[key] ??= []; samples.push(value);
          if (samples.length > 60) samples.shift();
        }
      }
      const completed = (group: string) => Math.min(...Object.keys(CORE)
        .filter(key => FEATURES[key as Feature].modality === group).map(key => this.samples[key]?.length ?? 0));
      this.state.progress = {keyboard: Math.min(completed('keyboard'), 4), mouse: Math.min(completed('mouse'), 3)};
      if (Object.entries(CORE).every(([key, required]) => (this.samples[key]?.length ?? 0) >= required!)) {
        const rows = train(this.samples);
        const counts = Object.fromEntries(Object.entries(this.samples).map(([key, values]) => [key, values.length]));
        this.saving = true; this.state.mode = 'saving'; this.capture.stop();
        this.pending = this.store.saveProfile(rows, counts, new Date(this.now()).toISOString()).then(profile => {
          this.state.profile = profile; this.state.profileError = null;
          this.state.result = null; this.state.history = [];
          this.state.notice = '내 패턴을 저장했어요. 실시간 비교를 시작해 보세요.';
        }).catch(() => {
          this.state.notice = '학습 데이터를 저장하지 못했어요. 기존 패턴은 유지했어요. 저장 공간과 폴더 권한을 확인해 주세요.';
        }).finally(() => {
          this.saving = false;
          if (!this.deleting) this.state.mode = 'idle';
          this.samples = {}; this.emit();
        });
      }
    }
    this.emit();
  }
  stop(message?: string) {
    ++this.generation; this.capture.stop();
    this.state.mode = this.deleting ? 'deleting' : this.saving ? 'saving' : 'idle';
    this.state.startingMode = null; this.samples = {};
    if (message) this.state.notice = message;
    this.emit(); return this.snapshot();
  }
  async settled() { await Promise.all([this.pending, this.themePending, this.deletionPending]); }
  async shutdown() { this.closing = true; this.stop(); await this.settled(); }
  async setTheme(theme: Theme) {
    if (this.closing) return this.snapshot();
    this.state.theme = theme; this.emit();
    this.themePending = this.themePending.then(() => this.store.saveTheme(theme)).catch(() => {
      this.state.notice = '화면 모드는 바뀌었지만 선택을 저장하지 못했어요. 다음 실행 때 다시 선택해 주세요.';
    });
    await this.themePending;
    this.emit(); return this.snapshot();
  }
  async deleteProfile(confirmed: boolean) {
    if (!confirmed || this.deleting || this.closing) return this.snapshot();
    this.stop(); this.deleting = true; this.state.mode = 'deleting'; this.emit();
    this.deletionPending = (async () => {
      await this.pending;
      try {
        await this.store.deleteProfile(); this.state.profile = null; this.state.profileError = null;
        this.state.history = []; this.state.result = null; this.state.progress = {keyboard: 0, mouse: 0};
        this.state.counts = zeroCounts(); this.state.notice = '저장된 학습 데이터를 삭제했어요.';
      } catch { this.state.notice = '학습 데이터를 삭제하지 못했어요. 폴더 권한을 확인하고 다시 시도해 주세요.'; }
      finally { this.deleting = false; this.state.mode = 'idle'; }
    })();
    await this.deletionPending;
    this.emit(); return this.snapshot();
  }
}
