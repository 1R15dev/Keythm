import { FEATURES, validValue, zeroCounts, type Counts, type Feature, type InputWindow } from '../domain/features';
import { CORE, evaluate, train } from '../domain/scoring';
import { Store, type Theme } from './store';
import type { AppState, Permission } from '../shared/api';
import { advanceStreak, LOW_WINDOWS, VERIFY_TIMEOUT_MS } from '../domain/protection';
import { unavailableSecurity, type Security } from './security';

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
  private verification: AbortController | null = null;
  private verificationResult: Promise<boolean> | null = null;
  private locking: AbortController | null = null;
  private challengePending: Promise<void> = Promise.resolve();
  constructor(private store: Store, private capture: Capture, private permission: () => Permission, private now = Date.now,
    private security: Security = unavailableSecurity) {
    this.state = {mode: 'idle', startingMode: null, theme: 'dark', profile: null, profileError: null,
      permission: {allowed: false, message: null}, notice: null, counts: zeroCounts(),
      progress: {keyboard: 0, mouse: 0}, result: null, history: [],
      protection: {available: false, enabled: false, authenticating: false, status: 'off', lowStreak: 0, deadline: null}};
  }
  async initialize() {
    const loaded = await this.store.loadProfile();
    this.state.profile = loaded.profile; this.state.profileError = loaded.error;
    this.state.theme = await this.store.loadTheme();
    this.state.protection.available = await this.security.available().catch(() => false);
    this.refreshPermission();
  }
  snapshot(): AppState { return structuredClone(this.state); }
  subscribe(listener: (state: AppState) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { const snapshot = this.snapshot(); for (const listener of this.listeners) listener(snapshot); }
  refreshPermission() { this.state.permission = this.permission(); this.emit(); return this.snapshot(); }
  async start(mode: 'learn' | 'compare', accepted: boolean) {
    if (!accepted || this.state.mode !== 'idle' || this.saving || this.deleting || this.closing || this.state.protection.authenticating || this.state.protection.status === 'locking') return this.snapshot();
    if (mode === 'compare' && !this.state.profile) return this.snapshot();
    const previousGeneration = this.generation;
    if (mode === 'learn' && (this.state.profile || this.state.profileError) && !await this.authorize('저장된 내 패턴을 다시 학습하려면 본인 확인이 필요해요.')) return this.snapshot();
    if (previousGeneration !== this.generation || this.closing) return this.snapshot();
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
      const result = evaluate(this.state.profile!.features, window.values, true);
      this.state.result = result;
      const lastTime = this.state.history.at(-1)?.at;
      const at = Math.max(this.now(), lastTime === undefined ? 0 : lastTime + 1);
      this.state.history.push({at, score: result.score});
      if (this.state.history.length > 300) this.state.history.shift();
      if (this.state.protection.enabled && this.state.protection.status === 'watching') {
        this.state.protection.lowStreak = advanceStreak(this.state.protection.lowStreak, result.score);
        if (this.state.protection.lowStreak === LOW_WINDOWS) this.challengePending = this.challenge(this.verificationResult);
      }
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
    this.verification?.abort(); this.verification = null; this.verificationResult = null;
    this.locking?.abort(); this.locking = null;
    Object.assign(this.state.protection, {enabled: false, authenticating: false, status: 'off', lowStreak: 0, deadline: null});
    this.state.mode = this.deleting ? 'deleting' : this.saving ? 'saving' : 'idle';
    this.state.startingMode = null; this.samples = {};
    if (message) this.state.notice = message;
    this.emit(); return this.snapshot();
  }
  private authorize(reason: string): Promise<boolean> {
    if (this.verification || this.closing || this.state.protection.status === 'locking') return Promise.resolve(false);
    if (!this.state.protection.available) {
      this.state.notice = '운영체제 본인 확인을 사용할 수 없어요. macOS 계정 암호 또는 Windows 11의 Windows Hello 설정을 확인하고 앱을 다시 실행해 주세요.';
      this.emit(); return Promise.resolve(false);
    }
    const generation = this.generation, verification = new AbortController();
    this.verification = verification; this.state.protection.authenticating = true;
    this.state.protection.deadline = this.now() + VERIFY_TIMEOUT_MS; this.emit();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const aborted = new Promise<boolean>(resolve => verification.signal.addEventListener('abort', () => resolve(false), {once: true}));
    timer = setTimeout(() => verification.abort(), VERIFY_TIMEOUT_MS);
    const result = (async () => { try {
      const verified = await Promise.race([Promise.resolve().then(() => this.security.verify(reason, verification.signal)).catch(() => false), aborted]);
      if (!verified && generation === this.generation) this.state.notice = '운영체제 본인 확인을 완료하지 않아 요청한 변경을 적용하지 않았어요.';
      return verified && !verification.signal.aborted && generation === this.generation && !this.closing;
    } finally {
      clearTimeout(timer); verification.abort();
      if (this.verification === verification) {
        this.verification = null; this.verificationResult = null;
        this.state.protection.authenticating = false; this.state.protection.deadline = null; this.emit();
      }
    } })();
    this.verificationResult = result; return result;
  }
  async protect(accepted: boolean) {
    if (!accepted || !this.state.profile || this.state.mode !== 'idle' || this.closing || this.deleting || this.saving) return this.snapshot();
    const generation = this.generation;
    if (!await this.authorize('지속 보호를 시작하려면 본인 확인이 필요해요.') || generation !== this.generation || this.closing) return this.snapshot();
    await this.start('compare', true);
    if (this.generation === generation + 1 && this.snapshot().mode === 'compare') {
      Object.assign(this.state.protection, {enabled: true, status: 'watching', lowStreak: 0});
      this.state.notice = '지속 보호를 켰어요. 패턴이 연속으로 다르면 운영체제 본인 확인을 요청해요.'; this.emit();
    }
    return this.snapshot();
  }
  async requestStop() {
    if (this.state.protection.authenticating || this.state.protection.status === 'locking') return this.snapshot();
    const generation = this.generation;
    const verified = !this.state.protection.enabled || await this.authorize('지속 보호를 중지하려면 본인 확인이 필요해요.');
    if (generation !== this.generation || this.closing) return this.snapshot();
    if (!verified) {
      this.state.notice = '본인 확인을 완료하지 않아 지속 보호를 유지해요.'; this.emit(); return this.snapshot();
    }
    return this.stop();
  }
  private async challenge(ongoing: Promise<boolean> | null) {
    const generation = this.generation;
    this.state.protection.status = 'challenge';
    this.state.notice = '패턴이 3구간 연속으로 달라요. 30초 안에 운영체제 본인 확인을 완료해 주세요. 취소·실패·시간 초과 시 화면 잠금을 요청해요.';
    this.emit();
    const verified = await (ongoing ?? this.authorize('입력 패턴이 연속으로 달라 본인 확인이 필요해요.'));
    if (generation !== this.generation || !this.state.protection.enabled) return;
    if (verified) {
      this.state.protection.status = 'watching'; this.state.protection.lowStreak = 0;
      this.state.notice = '운영체제 본인 확인을 완료했어요. 지속 보호를 계속해요.'; this.emit(); return;
    }
    this.stop(); this.state.protection.status = 'locking';
    const lockGeneration = this.generation, locking = new AbortController(); this.locking = locking;
    this.state.notice = '본인 확인을 완료하지 않아 화면 잠금을 요청하고 있어요.'; this.emit();
    const cancelled = new Promise<boolean>(resolve => locking.signal.addEventListener('abort', () => resolve(false), {once: true}));
    const locked = await Promise.race([this.security.lock(locking.signal).catch(() => false), cancelled]);
    if (this.locking === locking) this.locking = null;
    if (locking.signal.aborted || lockGeneration !== this.generation || this.closing) return;
    this.state.protection.status = locked ? 'locked' : 'error';
    this.state.notice = locked ? '화면을 잠갔어요. 잠금 해제 후 지속 보호를 직접 다시 켜 주세요.'
      : '화면 잠금을 확인하지 못했어요. 직접 화면을 잠가 주세요. 입력 수집과 보호는 중지됐어요. macOS에서는 시스템 이벤트 제어 권한도 확인해 주세요.';
    this.emit();
  }
  async settled() { await Promise.all([this.pending, this.themePending, this.deletionPending, this.challengePending]); }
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
    if (!confirmed || this.deleting || this.closing || this.state.protection.authenticating || this.state.protection.status === 'locking') return this.snapshot();
    const generation = this.generation;
    if ((this.state.profile || this.state.profileError || this.saving) && !await this.authorize('학습 데이터를 삭제하려면 본인 확인이 필요해요.')) return this.snapshot();
    if (generation !== this.generation || this.closing) return this.snapshot();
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
