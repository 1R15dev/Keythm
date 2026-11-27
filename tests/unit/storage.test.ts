import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../src/main/store';
import type { Feature } from '../../src/domain/features';
const legacy = ([
  'typing_speed', 'hold_mean', 'interval_mean', 'mouse_speed', 'direction_change', 'straightness'
] as Feature[]).map(feature => ({feature, center: 1, scale: .12, weight: 1 / 6}));
let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'keythm-store-')); });
afterEach(async () => { await rm(directory, {recursive: true, force: true}); });
describe('local profile and preferences', () => {
  it('loads a legacy profile without rewriting or inventing its training date', async () => {
    const content = JSON.stringify(legacy);
    await writeFile(join(directory, 'profile.json'), content);
    const store = new Store(directory);
    const result = await store.loadProfile();
    expect(result.profile?.features).toHaveLength(6);
    expect(result.profile?.trainedAt).toBeNull();
    expect(await readFile(join(directory, 'profile.json'), 'utf8')).toBe(content);
  });
  it('keeps malformed data untouched and reports a recovery action', async () => {
    await writeFile(join(directory, 'profile.json'), 'broken');
    const result = await new Store(directory).loadProfile();
    expect(result.profile).toBeNull(); expect(result.error).toContain('학습');
    expect(await readFile(join(directory, 'profile.json'), 'utf8')).toBe('broken');
  });
  it('rejects duplicate features, wrong weights and unknown profile versions', async () => {
    for (const value of [[...legacy.slice(0, 5), legacy[0]], legacy.map(r => ({...r, weight: 1})), {version: 99, features: legacy}]) {
      await writeFile(join(directory, 'profile.json'), JSON.stringify(value));
      expect((await new Store(directory).loadProfile()).profile).toBeNull();
    }
  });
  it('saves metadata and deletes only the profile, preserving preferences', async () => {
    const store = new Store(directory);
    await store.saveTheme('light');
    const loaded = await store.saveProfile(legacy, {'typing_speed': 4}, '2026-11-27T01:00:00.000Z');
    expect(loaded.trainedAt).toBe('2026-11-27T01:00:00.000Z');
    expect((await store.loadProfile()).profile?.sampleCounts.typing_speed).toBe(4);
    await store.deleteProfile();
    expect((await store.loadProfile()).profile).toBeNull();
    expect(await store.loadTheme()).toBe('light');
  });
  it('does not replace the existing profile on a failed write', async () => {
    await writeFile(join(directory, 'profile.json'), JSON.stringify(legacy));
    const store = new Store(directory);
    await chmod(directory, 0o500);
    try { await expect(store.saveProfile(legacy, {}, '2026-11-27T01:00:00Z')).rejects.toThrow(); }
    finally { await chmod(directory, 0o700); }
    expect(JSON.parse(await readFile(join(directory, 'profile.json'), 'utf8'))).toEqual(legacy);
  });
});
