import type { Capture, CaptureCallbacks } from '../../src/main/controller';
import { zeroCounts } from '../../src/domain/features';
export class SyntheticCapture implements Capture {
  private timer: ReturnType<typeof setInterval> | null = null;
  async start(callbacks: CaptureCallbacks) {
    const delay = Number(process.env.KEYTHM_TEST_START_DELAY ?? 0);
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    let index = 0;
    this.timer = setInterval(() => {
      const gap = index++ % 8 === 6;
      callbacks.window({values: gap ? {} : {
        typing_speed: index > 5 ? 4 : 2, hold_mean: .1, interval_mean: .3,
        mouse_speed: 200, direction_change: .2, straightness: .8,
      }, support: {}, counts: {...zeroCounts(), keyboard: 12, mouse: 20}});
    }, 180);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
