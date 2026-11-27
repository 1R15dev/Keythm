import { mkdir, readFile, rename, unlink, open } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { FEATURES, isFeature, validValue, type Feature } from '../domain/features';
import type { Profile, ProfileRow } from '../domain/scoring';

export type Theme = 'light' | 'dark';
function rowsFrom(value: unknown): ProfileRow[] | null {
  if (!Array.isArray(value) || value.length !== 6) return null;
  const rows: ProfileRow[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object' || !isFeature(row.feature) || !validValue(row.center)
      || !validValue(row.scale) || row.scale <= 0 || !validValue(row.weight) || row.weight <= 0) return null;
    const feature: Feature = row.feature;
    rows.push({feature, center: row.center, scale: row.scale, weight: row.weight, modality: FEATURES[feature].modality});
  }
  if (new Set(rows.map(r => r.feature)).size !== 6 || Math.abs(rows.reduce((s, r) => s + r.weight, 0) - 1) >= .001) return null;
  if (['keyboard', 'mouse'].some(group => rows.filter(r => r.modality === group).length < 2)) return null;
  return rows;
}
export function parseProfile(value: unknown): Profile | null {
  const legacy = Array.isArray(value);
  if (!legacy && (!value || typeof value !== 'object' || (value as Profile).version !== 2)) return null;
  const object = value as Profile;
  const features = rowsFrom(legacy ? value : object.features);
  if (!features) return null;
  const trainedAt = legacy || object.trainedAt === null ? null : typeof object.trainedAt === 'string' && Number.isFinite(Date.parse(object.trainedAt)) ? object.trainedAt : undefined;
  if (trainedAt === undefined) return null;
  const sampleCounts: Partial<Record<Feature, number>> = {};
  if (!legacy && object.sampleCounts && typeof object.sampleCounts === 'object') {
    for (const [key, count] of Object.entries(object.sampleCounts)) {
      if (isFeature(key) && Number.isInteger(count) && count >= 0) sampleCounts[key] = count;
    }
  }
  return {version: 2, features, trainedAt, sampleCounts, legacy: legacy || object.legacy === true};
}
export class Store {
  constructor(readonly directory: string) {}
  async loadProfile(): Promise<{profile: Profile | null; error: string | null}> {
    try {
      const profile = parseProfile(JSON.parse(await readFile(join(this.directory, 'profile.json'), 'utf8')));
      if (!profile) throw new Error('Invalid profile');
      return {profile, error: null};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {profile: null, error: null};
      return {profile: null, error: '저장된 학습 데이터를 읽을 수 없어요. 기존 파일은 유지했어요. 다시 학습하거나 학습 데이터를 삭제해 주세요.'};
    }
  }
  private async write(filename: string, data: unknown) {
    await mkdir(this.directory, {recursive: true, mode: 0o700});
    const temporary = join(this.directory, `${filename}.${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8'); await file.sync(); }
      finally { await file.close(); }
      await rename(temporary, join(this.directory, filename));
    } finally { await unlink(temporary).catch(() => {}); }
  }
  async saveProfile(features: ProfileRow[], sampleCounts: Partial<Record<Feature, number>>, trainedAt = new Date().toISOString()): Promise<Profile> {
    const profile = parseProfile({version: 2, features, sampleCounts, trainedAt, legacy: false});
    if (!profile) throw new Error('저장할 학습 데이터가 올바르지 않아요.');
    await this.write('profile.json', profile); return profile;
  }
  async deleteProfile() {
    await unlink(join(this.directory, 'profile.json')).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  }
  private async preferences(): Promise<Record<string, unknown>> {
    try {
      const object = JSON.parse(await readFile(join(this.directory, 'settings.json'), 'utf8'));
      return object && typeof object === 'object' && !Array.isArray(object) ? object : {};
    } catch { return {}; }
  }
  async loadTheme(): Promise<Theme> { return (await this.preferences()).theme === 'light' ? 'light' : 'dark'; }
  async saveTheme(theme: Theme) { await this.write('settings.json', {...await this.preferences(), theme}); }
}
