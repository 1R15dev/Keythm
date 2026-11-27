import { systemPreferences } from 'electron';
import { createRequire } from 'node:module';
import { Aggregator } from '../domain/aggregator';
import { WINDOW_MS } from '../domain/scoring';
import type { uIOhook as Hook } from 'uiohook-napi';
import { legacyScrollAmount } from './native-events';

const require = createRequire(__filename);
const parent = process.parentPort;
let hook: typeof Hook | null = null;
let flush: ReturnType<typeof setInterval> | undefined, activity: ReturnType<typeof setInterval> | undefined;
const aggregator = new Aggregator();
function stop() {
  clearInterval(flush); clearInterval(activity);
  try { hook?.stop(); hook?.removeAllListeners(); } finally { hook = null; aggregator.reset(); }
}
parent?.on('message', ({data}) => {
  if (data?.type === 'stop') { stop(); process.exit(0); }
  if (data?.type === 'probe') {
    try {
      const native = require('uiohook-napi');
      if (typeof native.uIOhook?.start !== 'function') throw new Error('Native binding unavailable');
      parent.postMessage({type: 'probe-ready'});
    } catch { parent.postMessage({type: 'error'}); }
    return;
  }
  if (data?.type !== 'start' || hook) return;
  try {
    // Check this process too: a helper may have a different macOS trust identity.
    // Never invoke a hook which would ask for permission on a denied process.
    if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) throw new Error('Permission required');
    hook = (require('uiohook-napi') as {uIOhook: typeof Hook}).uIOhook;
    hook.on('keydown', event => aggregator.press(event.keycode));
    hook.on('keyup', event => aggregator.release(event.keycode));
    hook.on('mousemove', event => aggregator.move(event.x, event.y));
    hook.on('mousedown', () => aggregator.click());
    hook.on('wheel', event => aggregator.scroll(legacyScrollAmount(event)));
    aggregator.reset(); hook.start();
    parent.postMessage({type: 'ready'});
    flush = setInterval(() => parent.postMessage({type: 'window', window: aggregator.flush()}), WINDOW_MS);
    activity = setInterval(() => parent.postMessage({type: 'activity', counts: aggregator.activity()}), 500);
  } catch { stop(); parent?.postMessage({type: 'error'}); }
});
process.on('exit', () => { try { stop(); } catch {} });
