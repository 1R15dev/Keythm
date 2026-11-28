import type { Capture, CaptureCallbacks } from '../../src/main/controller';
import { zeroCounts } from '../../src/domain/features';
import type { Security } from '../../src/main/security';
export class SyntheticSecurity implements Security {
  private verifications = 0;
  async available() { return true; }
  async verify(_reason: string, signal: AbortSignal) {
    await new Promise(resolve => setTimeout(resolve, 40));
    const attempt = ++this.verifications;
    return !signal.aborted && process.env.KEYTHM_TEST_VERIFY !== 'denied'
      && !(process.env.KEYTHM_TEST_VERIFY === 'challenge-denied' && attempt > 1);
  }
  async lock() { return process.env.KEYTHM_TEST_LOCK !== 'denied'; }
}
export class SyntheticCapture implements Capture {
  private timer: ReturnType<typeof setInterval> | null = null;
  async start(callbacks: CaptureCallbacks) {
    const delay = Number(process.env.KEYTHM_TEST_START_DELAY ?? 0);
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    let index = 0;
    this.timer = setInterval(() => {
      const gap = index++ % 8 === 6;
      const protectionLow = process.env.KEYTHM_TEST_LOW === '1' && index > 4;
      callbacks.window({values: gap ? {} : protectionLow ? {
        typing_speed: 20, hold_mean: 2, interval_mean: 3, mouse_speed: 2000, direction_change: 2, straightness: .01,
      } : {
        typing_speed: index > 5 ? 4 : 2, hold_mean: .1, interval_mean: .3,
        mouse_speed: 200, direction_change: .2, straightness: .8,
      }, support: {}, counts: {...zeroCounts(), keyboard: 12, mouse: 20}});
    }, 180);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
