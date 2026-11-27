import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import { FEATURES, validValue, type Counts, type InputWindow } from '../domain/features';
import type { Capture, CaptureCallbacks } from './controller';

function countsFrom(value: unknown): Counts | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Counts;
  if (!['keyboard','mouse','click','scroll'].every(key => {
    const number = row[key as keyof Counts]; return Number.isInteger(number) && number >= 0 && number <= 1_000_000;
  })) return null;
  return {keyboard: row.keyboard, mouse: row.mouse, click: row.click, scroll: row.scroll};
}
export class NativeCapture implements Capture {
  private child: UtilityProcess | null = null;
  private cancelStart: (() => void) | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  constructor(private workerPath = join(__dirname, 'collector.cjs')) {}
  async start(callbacks: CaptureCallbacks) {
    this.stop();
    const child = utilityProcess.fork(this.workerPath, [], {stdio: 'pipe', serviceName: 'Keythm input statistics'});
    this.child = child;
    let ready = false, lastMessage = Date.now();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { this.stop(); reject(new Error('Collector timeout')); }, 7000);
      this.cancelStart = () => { clearTimeout(timeout); reject(new Error('Collection cancelled')); };
      const failed = () => {
        if (this.child !== child) return;
        this.stop();
        if (ready) callbacks.error('입력 수집 연결이 끊겼어요. 권한을 확인하고 다시 시작해 주세요.');
      };
      child.on('message', message => {
        if (this.child !== child || !message || typeof message !== 'object') return;
        lastMessage = Date.now();
        if (message.type === 'ready') { ready = true; clearTimeout(timeout); this.cancelStart = null; resolve(); }
        else if (message.type === 'error') failed();
        else if (message.type === 'activity' && ready) {
          const counts = countsFrom(message.counts); if (counts) callbacks.activity(counts);
        } else if (message.type === 'window' && ready) {
          const counts = countsFrom(message.window?.counts);
          if (!counts || !message.window.values || typeof message.window.values !== 'object') return;
          const window: InputWindow = {counts, values: {}, support: {}};
          for (const key of Object.keys(FEATURES) as (keyof typeof FEATURES)[]) {
            const value = message.window.values[key]; window.values[key] = validValue(value) ? value : null;
          }
          callbacks.window(window);
        }
      });
      child.on('exit', failed);
      child.on('spawn', () => { if (this.child === child) child.postMessage({type: 'start'}); });
      this.watchdog = setInterval(() => { if (Date.now() - lastMessage > 12000) failed(); }, 2000);
    });
  }
  stop() {
    const child = this.child; this.child = null;
    this.cancelStart?.(); this.cancelStart = null;
    if (this.watchdog) clearInterval(this.watchdog); this.watchdog = null;
    if (child) { try { child.postMessage({type: 'stop'}); child.kill(); } catch { /* Already exited. */ } }
  }
}
