import { FEATURES, zeroCounts, type Counts, type Feature, type InputWindow } from './features';
import { mean, std } from './scoring';

export class Aggregator {
  private down = new Map<number, number>();
  private values: Record<string, number[]> = {};
  private counts = zeroCounts();
  private lastKey: number | null = null;
  private lastMove: number | null = null;
  private lastClick: number | null = null;
  private lastScroll: number | null = null;
  private firstPos: [number, number] | null = null;
  private lastPos: [number, number] | null = null;
  private lastSpeed: number | null = null;
  private lastAngle: number | null = null;
  private keyTimes: number[] = [];
  private burst = 0;
  constructor(private start = performance.now() / 1000) {}
  private add(key: string, value: number) { (this.values[key] ??= []).push(value); }
  press(key: number, now = performance.now() / 1000) {
    if (this.down.has(key)) return;
    this.down.set(key, now); this.counts.keyboard++; this.keyTimes.push(now);
    if (this.lastKey !== null) {
      const gap = now - this.lastKey; this.add('interval', gap);
      if (gap > 2) { this.add('pause', gap); this.add('burst', this.burst); this.burst = 0; }
    }
    this.burst++; this.lastKey = now;
  }
  release(key: number, now = performance.now() / 1000) {
    const started = this.down.get(key); this.down.delete(key);
    if (started !== undefined && now - started >= 0 && now - started < 5) this.add('hold', now - started);
  }
  move(x: number, y: number, now = performance.now() / 1000) {
    if (this.lastMove !== null && now - this.lastMove < .016) return;
    this.counts.mouse++;
    this.firstPos ??= [x, y];
    if (this.lastPos !== null) {
      const dx = x - this.lastPos[0], dy = y - this.lastPos[1], dt = Math.max(now - this.lastMove!, .001);
      const distance = Math.hypot(dx, dy), speed = distance / dt, angle = Math.atan2(dy, dx);
      this.add('distance', distance); this.add('speed', speed);
      if (this.lastSpeed !== null) this.add('accel', Math.abs(speed - this.lastSpeed) / dt);
      if (this.lastAngle !== null && distance) {
        const a = angle - this.lastAngle;
        this.add('angle', Math.abs(Math.atan2(Math.sin(a), Math.cos(a))));
      }
      this.lastSpeed = speed; this.lastAngle = angle;
    }
    this.lastPos = [x, y]; this.lastMove = now;
  }
  click(now = performance.now() / 1000) {
    this.counts.click++;
    if (this.lastClick !== null) {
      const gap = now - this.lastClick; this.add('click', gap);
      if (gap > .03 && gap <= .5) this.add('double', gap);
    }
    if (this.lastMove !== null) this.add('move_click', now - this.lastMove);
    this.lastClick = now;
  }
  scroll(amount: number, now = performance.now() / 1000) {
    this.counts.scroll++; this.add('scroll_amount', Math.abs(amount));
    if (this.lastScroll !== null) this.add('scroll_gap', now - this.lastScroll);
    this.lastScroll = now;
  }
  activity(): Counts { return {...this.counts}; }
  flush(now = performance.now() / 1000): InputWindow {
    const duration = Math.max(now - this.start, .001);
    const values: InputWindow['values'] = {}, support: InputWindow['support'] = {};
    const data = (key: string) => this.values[key] ?? [];
    const put = (feature: Feature, source: number[], fn = mean) => {
      support[feature] = source.length;
      const value = source.length >= FEATURES[feature].minimum ? fn(source) : NaN;
      values[feature] = Number.isFinite(value) && value >= 0 ? value : null;
    };
    put('typing_speed', this.keyTimes, a => a.length / duration);
    put('hold_mean', data('hold')); put('hold_std', data('hold'), std);
    put('interval_mean', data('interval')); put('rhythm', data('interval'), a => std(a) / Math.max(mean(a), .001));
    put('pause_rate', data('interval'), a => a.filter(n => n > 2).length * 60 / duration);
    put('pause_mean', data('pause'));
    put('speed_change', this.keyTimes, a => Math.abs(a.filter(t => t < this.start + duration / 2).length - a.filter(t => t >= this.start + duration / 2).length) / (duration / 2));
    put('burst_length', this.keyTimes, () => mean([...data('burst'), this.burst]));
    put('mouse_speed', data('speed')); put('mouse_accel', data('accel'));
    put('direction_change', data('angle')); put('distance', data('distance'), a => a.reduce((s, n) => s + n, 0));
    const net = this.firstPos && this.lastPos ? Math.hypot(this.lastPos[0] - this.firstPos[0], this.lastPos[1] - this.firstPos[1]) : 0;
    put('straightness', data('distance'), a => net / Math.max(a.reduce((s, n) => s + n, 0), .001));
    put('click_interval', data('click')); put('double_click', data('double'));
    put('move_to_click', data('move_click')); put('scroll_speed', data('scroll_amount'), a => a.reduce((s, n) => s + n, 0) / duration);
    put('scroll_rhythm', data('scroll_gap'));
    const result = {values, support, counts: this.activity()};
    this.reset(now); return result;
  }
  reset(now = performance.now() / 1000) {
    this.start = now; this.down.clear(); this.values = {}; this.counts = zeroCounts();
    this.lastKey = this.lastMove = this.lastClick = this.lastScroll = null;
    this.lastPos = this.firstPos = null; this.lastSpeed = this.lastAngle = null;
    this.keyTimes = []; this.burst = 0;
  }
}
