import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Controller, type Capture, type CaptureCallbacks } from '../../src/main/controller';
import { Store } from '../../src/main/store';
import { train } from '../../src/domain/scoring';
import { zeroCounts, type Values } from '../../src/domain/features';
const good = {typing_speed: 2, hold_mean: .1, interval_mean: .3, mouse_speed: 200, direction_change: .2, straightness: .8};
const bad = {typing_speed: 20, hold_mean: 2, interval_mean: 3, mouse_speed: 2000, direction_change: 2, straightness: .01};
class Input implements Capture {
  callbacks?: CaptureCallbacks; running = false;
  async start(callbacks: CaptureCallbacks) { this.callbacks = callbacks; this.running = true; }
  stop() { this.running = false; }
  window(values: Values) { if (this.running) this.callbacks!.window({values, counts: zeroCounts(), support: {}}); }
}
let directory: string, controller: Controller, capture: Input, store: Store;
const security = {available: vi.fn(async () => true), verify: vi.fn(async (_reason: string, _signal: AbortSignal) => true), lock: vi.fn(async () => true)};
beforeEach(async () => {
  vi.resetAllMocks(); security.available.mockResolvedValue(true); security.verify.mockResolvedValue(true); security.lock.mockResolvedValue(true);
  directory = await mkdtemp(join(tmpdir(), 'keythm-security-')); store = new Store(directory); capture = new Input();
  await store.saveProfile(train(Object.fromEntries(Object.entries(good).map(([k, v]) => [k, [v,v,v,v]]))), {}, new Date().toISOString());
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, security); await controller.initialize();
});
afterEach(async () => { controller.stop(); await controller.settled(); vi.useRealTimers(); await rm(directory, {recursive: true, force: true}); });
it('starts off and ordinary comparison never prompts or locks even on low scores', async () => {
  expect(controller.snapshot().protection.enabled).toBe(false);
  await controller.protect(false); expect(capture.running).toBe(false);
  await controller.start('compare', true);
  for (let i = 0; i < 8; i++) capture.window(bad);
  expect(security.verify).not.toHaveBeenCalled(); expect(security.lock).not.toHaveBeenCalled();
});
it('requires fresh OS verification before enabling and stopping protection', async () => {
  const original = controller.snapshot().profile;
  security.verify.mockResolvedValue(false); await controller.protect(true);
  expect(controller.snapshot().protection.enabled).toBe(false); expect(capture.running).toBe(false);
  security.verify.mockResolvedValue(true); await controller.protect(true);
  expect(controller.snapshot().protection.enabled).toBe(true);
  security.verify.mockResolvedValue(false); await controller.requestStop();
  expect(controller.snapshot().protection.enabled).toBe(true); expect(capture.running).toBe(true);
  expect(controller.snapshot().profile).toEqual(original);
  security.verify.mockResolvedValue(true); await controller.requestStop();
  expect(controller.snapshot().protection.enabled).toBe(false); expect(capture.running).toBe(false);
});
it('resets on gaps, challenges only after three low windows and resumes on verification', async () => {
  await controller.protect(true); const original = controller.snapshot().profile;
  capture.window(bad); capture.window(bad); capture.window({});
  expect(controller.snapshot().protection.lowStreak).toBe(0);
  capture.window(bad); capture.window(good); capture.window(bad); capture.window(bad);
  expect(security.verify).toHaveBeenCalledTimes(1);
  capture.window(bad); await controller.settled();
  expect(security.verify).toHaveBeenCalledTimes(2); expect(security.lock).not.toHaveBeenCalled();
  expect(controller.snapshot().protection.status).toBe('watching');
  expect(controller.snapshot().protection.lowStreak).toBe(0); expect(controller.snapshot().profile).toEqual(original);
});
it('requests lock on challenge cancellation and reports a confirmed lock', async () => {
  await controller.protect(true); security.verify.mockResolvedValue(false);
  for (let i = 0; i < 3; i++) capture.window(bad);
  await controller.settled();
  expect(security.lock).toHaveBeenCalledTimes(1); expect(capture.running).toBe(false);
  expect(controller.snapshot().protection.status).toBe('locked'); expect(controller.snapshot().protection.enabled).toBe(false);
});
it('bounds an unresponsive OS verification and ignores a late successful verdict', async () => {
  await controller.protect(true); vi.useFakeTimers();
  let finish!: (value: boolean) => void;
  security.verify.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  for (let i = 0; i < 3; i++) capture.window(bad);
  expect(controller.snapshot().protection.status).toBe('challenge');
  await vi.advanceTimersByTimeAsync(30_000); await controller.settled();
  expect(security.lock).toHaveBeenCalledTimes(1); expect(controller.snapshot().protection.status).toBe('locked');
  finish(true); await Promise.resolve(); expect(controller.snapshot().protection.enabled).toBe(false);
});
it('reports failed screen locking instead of pretending the computer was secured', async () => {
  await controller.protect(true); security.verify.mockResolvedValue(false); security.lock.mockResolvedValue(false);
  for (let i = 0; i < 3; i++) capture.window(bad);
  await controller.settled(); expect(controller.snapshot().protection.status).toBe('error');
  expect(controller.snapshot().notice).toContain('직접 화면을 잠가'); expect(capture.running).toBe(false);
});
it('a safety stop cancels a pending challenge without a late lock or restart', async () => {
  await controller.protect(true);
  let finish!: (value: boolean) => void;
  security.verify.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  for (let i = 0; i < 3; i++) capture.window(bad);
  await Promise.resolve(); controller.stop('시스템 중지'); await controller.settled();
  finish(true); await Promise.resolve(); expect(security.lock).not.toHaveBeenCalled();
  expect(controller.snapshot().mode).toBe('idle'); expect(controller.snapshot().protection.status).toBe('off');
});
it('protects deletion and retraining even when protection is off', async () => {
  const original = controller.snapshot().profile; security.verify.mockResolvedValue(false);
  await controller.deleteProfile(true); await controller.start('learn', true);
  expect(controller.snapshot().profile).toEqual(original); expect(capture.running).toBe(false);
  expect((await store.loadProfile()).profile).toEqual(original);
  security.verify.mockResolvedValue(true); await controller.deleteProfile(true);
  expect(controller.snapshot().profile).toBeNull(); expect((await store.loadProfile()).profile).toBeNull();
});
it('rejects concurrent mutations and stale authorization after a system stop', async () => {
  let finish!: (value: boolean) => void;
  security.verify.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const deletion = controller.deleteProfile(true); await Promise.resolve();
  await controller.start('learn', true); await controller.start('compare', true); await controller.protect(true);
  expect(capture.running).toBe(false); expect(security.verify).toHaveBeenCalledTimes(1);
  controller.stop(); finish(true); await deletion;
  expect(controller.snapshot().profile).not.toBeNull(); expect(capture.running).toBe(false);
});
it('fails closed when the OS identity API is unavailable', async () => {
  security.available.mockResolvedValue(false);
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, security); await controller.initialize();
  await controller.protect(true); await controller.start('learn', true); await controller.deleteProfile(true);
  expect(security.verify).not.toHaveBeenCalled(); expect(capture.running).toBe(false);
  expect(controller.snapshot().profile).not.toBeNull();
  await controller.start('compare', true); expect(capture.running).toBe(true);
});
it('promotes pending stop verification to a challenge without postponing the original deadline', async () => {
  await controller.protect(true); vi.useFakeTimers();
  let finish!: (value: boolean) => void;
  security.verify.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const stopping = controller.requestStop(); await vi.advanceTimersByTimeAsync(10_000);
  for (let i = 0; i < 3; i++) capture.window(bad);
  expect(controller.snapshot().protection.status).toBe('challenge');
  expect(security.verify).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(20_000); await stopping; await controller.settled();
  expect(security.lock).toHaveBeenCalledTimes(1); expect(controller.snapshot().protection.status).toBe('locked');
  finish(true);
});
it('ignores the outcome of an old screen-lock request after a safety stop and a new session', async () => {
  await controller.protect(true); security.verify.mockResolvedValue(false);
  let finish!: (value: boolean) => void;
  security.lock.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  for (let i = 0; i < 3; i++) capture.window(bad);
  await vi.waitFor(() => expect(controller.snapshot().protection.status).toBe('locking'));
  controller.stop(); security.verify.mockResolvedValue(true); await controller.protect(true);
  finish(false); await controller.settled();
  expect(controller.snapshot().protection.status).toBe('watching');
  expect(controller.snapshot().protection.enabled).toBe(true);
});
it('requires OS verification before overwriting an unreadable existing profile', async () => {
  await writeFile(join(directory, 'profile.json'), '{broken');
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, security); await controller.initialize();
  expect(controller.snapshot().profileError).not.toBeNull(); security.verify.mockResolvedValue(false);
  await controller.start('learn', true);
  expect(security.verify).toHaveBeenCalledTimes(1); expect(capture.running).toBe(false);
});
it('also protects deletion while the very first profile is still being saved', async () => {
  await store.deleteProfile();
  const originalSave = store.saveProfile.bind(store); let release!: () => void;
  vi.spyOn(store, 'saveProfile').mockImplementation(async (...args) => {
    await new Promise<void>(resolve => { release = resolve; }); return originalSave(...args);
  });
  controller = new Controller(store, capture, () => ({allowed: true, message: null}), Date.now, security); await controller.initialize();
  await controller.start('learn', true); for (let i = 0; i < 4; i++) capture.window(good);
  security.verify.mockResolvedValue(false); const deletion = controller.deleteProfile(true);
  await Promise.resolve(); release(); await deletion; await controller.settled();
  expect(security.verify).toHaveBeenCalledTimes(1);
  expect((await store.loadProfile()).profile).not.toBeNull();
});
