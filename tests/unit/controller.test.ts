import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { Controller, type Capture, type CaptureCallbacks } from '../../src/main/controller';
import { Store } from '../../src/main/store';
import type { Security } from '../../src/main/security';
const trusted: Security = {available: async () => true, verify: async () => true, lock: async () => true};
import { type InputWindow, zeroCounts } from '../../src/domain/features';

class ManualCapture implements Capture {
  callbacks?: CaptureCallbacks; running = false; stopped = 0;
  async start(callbacks: CaptureCallbacks) { this.callbacks = callbacks; this.running = true; }
  stop() { this.running = false; this.stopped++; }
  window(values: InputWindow['values'] = goodValues) {
    if (this.running) this.callbacks!.window({values, support: {}, counts: {...zeroCounts(), keyboard: 12, mouse: 20}});
  }
}
const goodValues = {typing_speed: 2, hold_mean: .1, interval_mean: .3, mouse_speed: 200, direction_change: .2, straightness: .8};
let directory: string, capture: ManualCapture, controller: Controller;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'keythm-controller-'));
  capture = new ManualCapture();
  controller = new Controller(new Store(directory), capture, () => ({allowed: true, message: null}), () => 1_800_000_000_000, trusted);
  await controller.initialize();
});
afterEach(async () => { controller.stop(); await rm(directory, {recursive: true, force: true}); });
async function learn() {
  await controller.start('learn', true);
  for (let i = 0; i < 4; i++) capture.window();
  await controller.settled();
}
it('starts no capture until explicit acceptance and existing OS permission', async () => {
  await controller.start('learn', false);
  expect(capture.running).toBe(false); expect(controller.snapshot().mode).toBe('idle');
  controller = new Controller(new Store(directory), capture, () => ({allowed: false, message: '권한 필요'}));
  await controller.initialize(); await controller.start('learn', true);
  expect(capture.running).toBe(false); expect(controller.snapshot().notice).toContain('권한');
});
it('saves training metadata then explains comparisons and preserves gaps', async () => {
  await learn();
  expect(controller.snapshot().profile?.trainedAt).toBe('2027-01-15T08:00:00.000Z');
  expect(controller.snapshot().profile?.sampleCounts.typing_speed).toBe(4);
  expect(controller.snapshot().mode).toBe('idle');
  await controller.start('compare', true); capture.window(); capture.window({});
  const state = controller.snapshot();
  expect(state.history[0].score).toBeCloseTo(100); expect(state.history[1].score).toBeNull();
  expect(state.result?.summary).toContain('더 필요');
  expect(state.result?.details).toHaveLength(6);
});
it('keeps the saved profile when retraining is cancelled', async () => {
  await learn(); const profile = controller.snapshot().profile;
  await controller.start('learn', true); capture.window(); controller.stop();
  expect(controller.snapshot().profile).toEqual(profile);
  expect((await new Store(directory).loadProfile()).profile).toEqual(profile);
});
it('deletes only after confirmation, stops capture and clears comparison history', async () => {
  await learn(); await controller.start('compare', true); capture.window();
  await controller.deleteProfile(false); expect(controller.snapshot().profile).not.toBeNull();
  await controller.deleteProfile(true);
  expect(capture.running).toBe(false); expect(controller.snapshot().mode).toBe('idle');
  expect(controller.snapshot().profile).toBeNull(); expect(controller.snapshot().history).toEqual([]);
  expect(controller.snapshot().result).toBeNull();
  expect((await new Store(directory).loadProfile()).profile).toBeNull();
});
it('bounds session history and starts a new series on each comparison', async () => {
  await learn(); await controller.start('compare', true);
  for (let i = 0; i < 350; i++) capture.window();
  expect(controller.snapshot().history).toHaveLength(300);
  controller.stop(); await controller.start('compare', true);
  expect(controller.snapshot().history).toEqual([]);
});
it('returns to idle with an actionable message if the native process exits', async () => {
  await controller.start('learn', true); capture.callbacks!.error('입력 수집 연결이 끊겼어요. 다시 시작해 주세요.');
  expect(controller.snapshot().mode).toBe('idle'); expect(capture.running).toBe(false);
  expect(controller.snapshot().notice).toContain('다시 시작');
});
it('a late collector start cannot reactivate collection after stop', async () => {
  let resume!: () => void;
  const slow = new ManualCapture();
  slow.start = async function(callbacks) { await new Promise<void>(resolve => {resume = resolve;}); this.callbacks = callbacks; this.running = true; };
  controller = new Controller(new Store(directory), slow, () => ({allowed: true, message: null}), Date.now, trusted);
  await controller.initialize(); const start = controller.start('learn', true);
  controller.stop(); resume(); await start;
  expect(slow.running).toBe(false); expect(controller.snapshot().mode).toBe('idle');
});
it('a failed save leaves the previous learned profile usable', async () => {
  await learn(); const old = controller.snapshot().profile;
  const store = new Store(directory);
  vi.spyOn(store, 'saveProfile').mockRejectedValue(new Error('disk full'));
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, trusted);
  await controller.initialize(); await learn();
  expect(controller.snapshot().profile).toEqual(old);
  expect(controller.snapshot().notice).toContain('저장');
});
it('finishes a pending save before deletion and prevents a concurrent new session', async () => {
  await learn();
  const store = new Store(directory), save = store.saveProfile.bind(store);
  let release!: () => void;
  vi.spyOn(store, 'saveProfile').mockImplementation(async (...args) => {
    await new Promise<void>(resolve => { release = resolve; }); return save(...args);
  });
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, trusted);
  await controller.initialize(); await controller.start('learn', true);
  for (let i = 0; i < 4; i++) capture.window();
  const deletion = controller.deleteProfile(true);
  await controller.start('compare', true);
  expect(capture.running).toBe(false);
  release(); await deletion;
  expect(controller.snapshot().profile).toBeNull();
  expect((await store.loadProfile()).profile).toBeNull();
  expect(controller.snapshot().mode).toBe('idle');
});
it('serializes rapid theme changes so the last choice also survives restart', async () => {
  const store = new Store(directory);
  let release!: () => void;
  vi.spyOn(store, 'saveTheme').mockImplementation(async theme => {
    if (theme === 'light') await new Promise<void>(resolve => { release = resolve; });
    writeFileSync(join(directory, 'settings.json'), JSON.stringify({theme}));
  });
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, trusted);
  await controller.initialize();
  const first = controller.setTheme('light');
  await Promise.resolve();
  const last = controller.setTheme('dark');
  release(); await Promise.all([first, last]);
  expect(controller.snapshot().theme).toBe('dark');
  expect(await store.loadTheme()).toBe('dark');
});
it('shutdown drains accepted theme writes and rejects new collection starts', async () => {
  const store = new Store(directory), save = store.saveTheme.bind(store);
  let release!: () => void;
  vi.spyOn(store, 'saveTheme').mockImplementation(async theme => {
    await new Promise<void>(resolve => { release = resolve; }); return save(theme);
  });
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, trusted);
  await controller.initialize(); const theme = controller.setTheme('light');
  await Promise.resolve();
  let finished = false;
  const quit = controller.shutdown().then(() => { finished = true; });
  await controller.start('learn', true);
  expect(capture.running).toBe(false); expect(finished).toBe(false);
  release(); await Promise.all([theme, quit]);
  expect(await store.loadTheme()).toBe('light'); expect(finished).toBe(true);
});
