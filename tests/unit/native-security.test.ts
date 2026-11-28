import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { NativeSecurity, type Run } from '../../src/main/native-security';
afterEach(() => vi.useRealTimers());
function setup(platform: NodeJS.Platform = 'darwin') {
  const events = new EventEmitter(), run = vi.fn<Run>().mockResolvedValue(true);
  const security = new NativeSecurity('/helper', platform, () => '1234', {
    once: listener => { events.once('lock', listener); }, remove: listener => { events.removeListener('lock', listener); },
  }, run);
  return {security, events, run};
}
it('probes without displaying an authentication dialog and passes an abort signal to verification', async () => {
  const {security, run} = setup(); await security.available(); expect(run).toHaveBeenCalledWith('/helper', ['probe']);
  const signal = new AbortController().signal; await security.verify('reason', signal);
  expect(run).toHaveBeenCalledWith('/helper', ['verify', 'reason'], signal);
  const windows = setup('win32'); await windows.security.verify('reason', signal);
  expect(windows.run).toHaveBeenCalledWith('/helper', ['verify', '1234', 'reason'], signal);
});
it('does not report a lock merely because a request command succeeded', async () => {
  vi.useFakeTimers(); const {security, events} = setup();
  const lock = security.lock(); await vi.advanceTimersByTimeAsync(5000);
  expect(await lock).toBe(false); expect(events.listenerCount('lock')).toBe(0);
});
it('requires an OS lock event and cleans its listener on confirmed lock or failed request', async () => {
  const {security, events, run} = setup('win32');
  const lock = security.lock(); events.emit('lock'); expect(await lock).toBe(true);
  expect(events.listenerCount('lock')).toBe(0);
  run.mockResolvedValue(false); expect(await security.lock()).toBe(false);
  expect(events.listenerCount('lock')).toBe(0);
});
