import { _electron as electron, expect, test, type CDPSession, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

let directory: string, app: ElectronApplication, page: Page;
let hovered: {session: CDPSession; nodeId: number} | null = null;
async function clearHover() {
  if (!hovered) return;
  const current = hovered; hovered = null;
  await current.session.send('CSS.forcePseudoState', {nodeId: current.nodeId, forcedPseudoClasses: []});
  await current.session.detach();
}
async function movePointerAway() { await clearHover(); await page.mouse.move(0, 0); }
async function hoverForColors(locator: Locator) {
  await movePointerAway(); await locator.hover();
  const id = await locator.getAttribute('id');
  if (!id) throw new Error('Color-check controls must have an id');
  // Test the real CSS hover state without interference from the host mouse.
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable'); await session.send('CSS.enable');
  const {root} = await session.send('DOM.getDocument');
  const {nodeId} = await session.send('DOM.querySelector', {nodeId: root.nodeId, selector: '#' + id});
  hovered = {session, nodeId};
  await session.send('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: ['hover']});
}
async function launch(permission = 'allowed', startDelay = '0', security: {verify?: string; low?: string; lock?: string} = {}) {
  const environment: Record<string, string> = {...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), KEYTHM_E2E: '1', KEYTHM_DATA_DIR: directory, KEYTHM_TEST_PERMISSION: permission};
  delete environment.ELECTRON_RUN_AS_NODE;
  environment.KEYTHM_TEST_START_DELAY = startDelay;
  environment.KEYTHM_TEST_VERIFY = security.verify ?? 'allowed';
  environment.KEYTHM_TEST_LOW = security.low ?? '0';
  environment.KEYTHM_TEST_LOCK = security.lock ?? 'allowed';
  // Keep rendered-color checks independent of the host display's color profile.
  app = await electron.launch({args: [resolve('.'), '--force-color-profile=srgb'], env: environment});
  page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
}
test.beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'keythm-electron-')); });
test.afterEach(async () => {
  await clearHover();
  await page?.keyboard.press('Escape').catch(() => {});
  // End synthetic sessions even if a failed assertion left verification pending.
  await app?.evaluate(({powerMonitor, BrowserWindow}) => {
    powerMonitor.emit('suspend');
    // Dispose synthetic windows so an AppKit select popup cannot retain its view.
    // Graceful exit is checked explicitly by the lifecycle tests below.
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
  }).catch(() => {});
  await app?.close(); await rm(directory, {recursive: true, force: true});
});
async function learnForProtection() {
  await page.getByRole('button', {name: '학습 시작', exact: true}).click();
  await page.getByRole('button', {name: '동의하고 시작', exact: true}).click();
  await expect(page.getByTestId('trained-at')).toBeVisible();
}
async function enableProtection() {
  await page.getByRole('button', {name: '지속 보호 시작', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText('30초');
  await page.getByRole('button', {name: '동의하고 보호 시작', exact: true}).click();
}
test('protection is separate consent, starts off, and can be stopped after OS verification', async () => {
  await launch(); await learnForProtection();
  await expect(page.getByTestId('protection-status')).toHaveText('보호 꺼짐');
  await page.getByRole('button', {name: '지속 보호 시작', exact: true}).click();
  await page.getByRole('button', {name: '취소', exact: true}).click();
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  await enableProtection(); await expect(page.getByTestId('protection-status')).toContainText('보호 중');
  await page.getByRole('button', {name: '보호 중지', exact: true}).click();
  await expect(page.getByTestId('protection-status')).toHaveText('보호 꺼짐');
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  await app.close(); await launch(); await expect(page.getByTestId('protection-status')).toHaveText('보호 꺼짐');
});
for (const lock of ['allowed', 'denied']) {
  test(`synthetic challenge denial reports ${lock === 'allowed' ? 'confirmed screen lock' : 'screen lock failure'}`, async () => {
    await launch('allowed', '0', {verify: 'challenge-denied', low: '1', lock});
    await learnForProtection(); const profile = await readFile(join(directory, 'profile.json'), 'utf8');
    await enableProtection();
    await expect(page.getByTestId('protection-status')).toHaveText(lock === 'allowed' ? '화면 잠금 완료' : '화면 잠금 실패 · 직접 잠가 주세요');
    await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
    expect(await readFile(join(directory, 'profile.json'), 'utf8')).toBe(profile);
  });
}
test('denied OS verification preserves the saved profile and rejects retraining', async () => {
  await launch('allowed', '0', {verify: 'denied'}); await learnForProtection();
  const profile = await readFile(join(directory, 'profile.json'), 'utf8');
  await page.evaluate(() => window.keythm.deleteProfile(true));
  await expect(page.getByTestId('notice')).toContainText('본인 확인을 완료하지 않아');
  await page.evaluate(() => window.keythm.start('learn', true));
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  expect(await readFile(join(directory, 'profile.json'), 'utf8')).toBe(profile);
});
test('ordinary quit keeps protection on after denial and exits only after successful verification', async () => {
  await launch('allowed', '0', {verify: 'challenge-denied'}); await learnForProtection(); await enableProtection();
  await expect(page.getByTestId('protection-status')).toContainText('보호 중');
  await app.evaluate(({app}) => { app.quit(); });
  await expect(page.getByTestId('notice')).toContainText('지속 보호를 유지');
  expect(await page.evaluate(async () => (await window.keythm.getState()).protection.enabled)).toBe(true);
  // This environment is read only by the excluded synthetic OS adapter.
  await app.evaluate(() => { process.env.KEYTHM_TEST_VERIFY = 'allowed'; });
  await app.close(); await launch();
  await expect(page.getByTestId('protection-status')).toHaveText('보호 꺼짐');
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
});
test('consent, learning, explanations, time chart, data management and theme work together', async () => {
  await launch();
  await expect(page.getByRole('heading', {name: '내 패턴부터 만들어 볼까요?'})).toBeVisible();
  await page.screenshot({path: test.info().outputPath('dark-idle.png'), fullPage: true});
  await expect(page.getByRole('button', {name: '실시간 비교 시작', exact: true})).toBeDisabled();
  await page.getByRole('button', {name: '학습 시작', exact: true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({path: test.info().outputPath('dark-consent.png')});
  await page.getByRole('button', {name: '동의 안 함', exact: true}).click();
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  expect(await readdir(directory)).not.toContain('profile.json');
  await page.getByRole('button', {name: '학습 시작', exact: true}).click();
  await page.getByRole('button', {name: '동의하고 시작', exact: true}).click();
  await expect(page.getByText('내 패턴을 저장했어요. 실시간 비교를 시작해 보세요.', {exact: true})).toBeVisible();
  await expect(page.getByTestId('trained-at')).not.toContainText('기록 없음');
  const saved = JSON.parse(await readFile(join(directory, 'profile.json'), 'utf8'));
  expect(saved.version).toBe(2); expect(saved.features).toHaveLength(6);
  expect(JSON.stringify(saved)).not.toMatch(/keycode|keyTimes|lastPos|down|typed/);
  await page.getByRole('button', {name: '실시간 비교 시작', exact: true}).click();
  await page.getByRole('button', {name: '동의하고 시작', exact: true}).click();
  await expect(page.getByTestId('score')).not.toHaveText('—');
  await expect(page.getByRole('heading', {name: '이번 결과를 읽는 법'})).toBeVisible();
  await expect(page.getByTestId('feature-row')).toHaveCount(6);
  await expect(page.getByRole('img', {name: /일치도 변화 그래프/})).toBeVisible();
  await expect(page.getByTestId('chart-summary')).toContainText('평균');
  await page.locator('.text-history summary').click();
  const before = await page.evaluate(async () => (await window.keythm.getState()).history.length);
  await expect.poll(() => page.evaluate(async () => (await window.keythm.getState()).history.length)).toBeGreaterThan(before);
  await expect(page.locator('.text-history')).toHaveJSProperty('open', true);
  await page.locator('.text-history summary').click();
  await page.screenshot({path: test.info().outputPath('dark-comparison.png'), fullPage: true});
  await page.getByRole('combobox', {name: '그래프 표시 범위'}).selectOption('5');
  await page.getByRole('button', {name: '작은 창', exact: true}).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const overlay = app.windows().find(w => w !== page)!;
  await expect(overlay.getByTestId('score')).not.toHaveText('—');
  await page.getByRole('button', {name: '라이트 모드', exact: true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(overlay.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({path: test.info().outputPath('light-comparison.png'), fullPage: true});
  await overlay.getByRole('button', {name: '비교 중지', exact: true}).click();
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  await page.getByRole('button', {name: '학습 데이터 관리', exact: true}).click();
  await page.getByRole('button', {name: '학습 데이터 삭제', exact: true}).click();
  await page.getByRole('button', {name: '취소', exact: true}).click();
  await expect(page.getByTestId('trained-at')).toBeVisible();
  await page.getByRole('button', {name: '학습 데이터 관리', exact: true}).click();
  await page.getByRole('button', {name: '학습 데이터 삭제', exact: true}).click();
  await page.getByRole('button', {name: '삭제하기', exact: true}).click();
  await expect(page.getByTestId('notice')).toHaveText('저장된 학습 데이터를 삭제했어요.');
  await expect(page.getByRole('button', {name: '실시간 비교 시작', exact: true})).toBeDisabled();
  expect(await readdir(directory)).not.toContain('profile.json');
  expect(await readdir(directory)).toContain('settings.json');
  await overlay.close(); await app.close(); await launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('score')).toHaveText('—');
});
test('denied OS access cannot start collection and the UI explains how to recover', async () => {
  await launch('denied');
  await page.getByRole('button', {name: '학습 시작', exact: true}).click();
  await page.getByRole('button', {name: '동의하고 시작', exact: true}).click();
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  await expect(page.getByTestId('notice')).toContainText('권한');
  expect(await readdir(directory)).not.toContain('profile.json');
});
test('reads legacy profiles and prevents access to Node.js from the screen', async () => {
  const legacy = ['typing_speed','hold_mean','interval_mean','mouse_speed','direction_change','straightness']
    .map(feature => ({feature, center: 1, scale: .12, weight: 1 / 6}));
  await writeFile(join(directory, 'profile.json'), JSON.stringify(legacy));
  await launch();
  await expect(page.getByTestId('trained-at')).toContainText('기록 없음');
  await expect(page.getByRole('button', {name: '실시간 비교 시작', exact: true})).toBeEnabled();
  expect(await page.evaluate(() => typeof (window as unknown as {require: unknown}).require)).toBe('undefined');
  expect(await page.evaluate(() => Object.keys(window.keythm))).not.toContain('send');
  expect(await readFile(join(directory, 'profile.json'), 'utf8')).toBe(JSON.stringify(legacy));
});
test('closing a compact window cancels a comparison which is still starting', async () => {
  const legacy = ['typing_speed','hold_mean','interval_mean','mouse_speed','direction_change','straightness']
    .map(feature => ({feature, center: 1, scale: .12, weight: 1 / 6}));
  await writeFile(join(directory, 'profile.json'), JSON.stringify(legacy));
  await launch('allowed', '1000');
  await page.getByRole('button', {name: '작은 창', exact: true}).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const compact = app.windows().find(w => w !== page)!;
  const started = page.evaluate(async () => window.keythm.start('compare', true));
  await expect(page.getByTestId('collection-state')).toHaveText('수집 준비 중');
  await compact.close(); await started;
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
});
test('losing the main renderer stops comparison and provides a reload action', async () => {
  const legacy = ['typing_speed','hold_mean','interval_mean','mouse_speed','direction_change','straightness']
    .map(feature => ({feature, center: 1, scale: .12, weight: 1 / 6}));
  await writeFile(join(directory, 'profile.json'), JSON.stringify(legacy));
  await launch();
  await page.evaluate(() => window.keythm.start('compare', true));
  await page.getByRole('button', {name: '작은 창', exact: true}).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const compact = app.windows().find(w => w !== page)!;
  await app.evaluate(({BrowserWindow}) => {
    const main = BrowserWindow.getAllWindows().find(window => !window.isAlwaysOnTop())!;
    main.webContents.forcefullyCrashRenderer();
  });
  await expect(compact.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  await expect(compact.getByTestId('notice')).toContainText('화면');
  await app.evaluate(({Menu}) => {
    const item = Menu.getApplicationMenu()!.getMenuItemById('reload-main')!;
    // Invoke the actual native menu command; CDP cannot reload a crashed target.
    (item.click as () => void)();
  });
  await expect.poll(() => app.evaluate(async ({BrowserWindow}) => {
    const main = BrowserWindow.getAllWindows().find(window => !window.isAlwaysOnTop())!;
    if (main.webContents.isLoading()) return null;
    try { return await main.webContents.executeJavaScript('document.querySelector(\'[data-testid="collection-state"]\')?.textContent'); }
    catch { return null; }
  })).toBe('수집 꺼짐');
});
test('permission failure in the compact view shows how to recover there', async () => {
  const legacy = ['typing_speed','hold_mean','interval_mean','mouse_speed','direction_change','straightness']
    .map(feature => ({feature, center: 1, scale: .12, weight: 1 / 6}));
  await writeFile(join(directory, 'profile.json'), JSON.stringify(legacy));
  await launch('denied');
  await page.getByRole('button', {name: '작은 창', exact: true}).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const compact = app.windows().find(w => w !== page)!;
  await compact.getByRole('button', {name: '실시간 비교 시작', exact: true}).click();
  await compact.getByRole('button', {name: '동의하고 시작', exact: true}).click();
  await expect(compact.getByTestId('notice')).toContainText('권한');
});

test('learning bars match Figma when empty, partially filled and complete in both themes', async () => {
  await launch();
  for (const theme of ['light', 'dark'] as const) {
    await page.getByRole('button', {name: theme === 'light' ? '라이트 모드' : '다크 모드', exact: true}).click();
    const track = theme === 'light' ? [240, 242, 245] : [52, 52, 52];
    for (const label of ['키보드 학습 진행률', '마우스 학습 진행률']) {
      const progress = page.getByRole('progressbar', {name: label});
      for (const fraction of [0, 0.5, 1]) {
        await progress.evaluate((element, fraction) => {
          const bar = element as HTMLProgressElement;
          bar.value = bar.max * fraction;
        }, fraction);
        const screenshot = await progress.screenshot({scale: 'css'});
        const pixel = await page.evaluate(async dataUrl => {
          const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), character => character.charCodeAt(0));
          // Compare the encoded pixels without applying the screenshot color profile again.
          const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}), {colorSpaceConversion: 'none'});
          const canvas = document.createElement('canvas');
          canvas.width = image.width; canvas.height = image.height;
          const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
          return Array.from(context.getImageData(Math.floor(image.width / 4), Math.floor(image.height / 2), 1, 1).data).slice(0, 3);
        }, `data:image/png;base64,${screenshot.toString('base64')}`);
        expect(pixel, `${theme} ${label} at ${fraction}`).toEqual(fraction === 0 ? track : [121, 80, 135]);
      }
    }
  }
  await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
  expect(await readdir(directory)).not.toContain('profile.json');
});

test('mode buttons preserve the current theme and highlight the other theme in pale plum', async () => {
  await launch();
  for (const theme of ['light', 'dark'] as const) {
    await page.getByRole('button', {name: theme === 'light' ? '라이트 모드' : '다크 모드', exact: true}).click();
    await movePointerAway();
    const selected = page.locator('.theme-controls button[aria-pressed="true"]');
    const other = page.locator('.theme-controls button[aria-pressed="false"]');
    const before = await selected.evaluate(element => {
      const style = getComputedStyle(element);
      return {background: style.backgroundColor, color: style.color, border: style.borderTopColor};
    });
    await hoverForColors(selected);
    await expect(selected).toHaveCSS('background-color', before.background);
    await expect(selected).toHaveCSS('color', before.color);
    await expect(selected).toHaveCSS('border-top-color', before.border);
    await page.mouse.down();
    await expect(selected).toHaveCSS('background-color', before.background);
    await movePointerAway(); await page.mouse.up();

    await hoverForColors(other);
    await expect(other).toHaveCSS('background-color', 'rgb(239, 230, 242)');
    await expect(other).toHaveCSS('color', 'rgb(0, 0, 0)');
    await page.mouse.down();
    await expect(other).toHaveCSS('background-color', 'rgb(239, 230, 242)');
    await movePointerAway(); await page.mouse.up();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await hoverForColors(other);
    await expect(other).toHaveCSS('background-color', 'rgb(239, 230, 242)');
    await page.screenshot({path: test.info().outputPath(`${theme}-mode-hover.png`), clip: (await page.locator('header').boundingBox())!});
    await movePointerAway();
    await expect(other).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(40, 40, 40)');
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} Figma button states keep consent gated and the range control inside the chart`, async () => {
    await launch();
    await page.getByRole('button', {name: theme === 'light' ? '라이트 모드' : '다크 모드', exact: true}).click();
    await movePointerAway();
    const soft = theme === 'light' ? 'rgb(230, 233, 239)' : 'rgb(59, 59, 59)';
    const softHover = theme === 'light' ? 'rgb(209, 214, 222)' : 'rgb(69, 69, 69)';
    const text = theme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)';
    const compare = page.getByRole('button', {name: '실시간 비교 시작', exact: true});
    await expect(compare).toBeDisabled();
    await expect(compare).toHaveCSS('background-color', soft);
    await hoverForColors(compare);
    await expect(compare).toHaveCSS('background-color', soft);
    await page.mouse.down(); await page.mouse.up();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    expect(await readdir(directory)).not.toContain('profile.json');

    const manage = page.getByRole('button', {name: '학습 데이터 관리', exact: true});
    await movePointerAway();
    await expect(manage).toHaveCSS('background-color', soft);
    await hoverForColors(manage);
    await expect(manage).toHaveCSS('background-color', softHover);
    await expect(manage).toHaveCSS('color', text);
    await page.mouse.down();
    await expect(manage).toHaveCSS('background-color', softHover);
    await expect(manage).toHaveCSS('color', text);
    await movePointerAway(); await page.mouse.up();
    await manage.click();
    await expect(page.getByRole('dialog')).toContainText('저장된 패턴이 없어요.');
    await page.getByRole('button', {name: '닫기', exact: true}).click();

    const learn = page.getByRole('button', {name: '학습 시작', exact: true});
    await movePointerAway();
    await expect(learn).toHaveCSS('background-color', 'rgb(239, 230, 242)');
    await hoverForColors(learn);
    await expect(learn).toHaveCSS('background-color', 'rgb(121, 80, 135)');
    await expect(learn).toHaveCSS('color', 'rgb(255, 255, 255)');
    await page.mouse.down();
    await expect(learn).toHaveCSS('background-color', 'rgb(121, 80, 135)');
    await page.mouse.up();
    await clearHover();
    await expect(page.getByRole('dialog')).toContainText('입력 수집에 동의할까요?');
    await expect(page.getByTestId('collection-state')).toHaveText('수집 꺼짐');
    await page.getByRole('button', {name: '동의 안 함', exact: true}).click();

    for (const width of [1080, 760]) {
      await app.evaluate(({BrowserWindow}, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), width);
      const range = page.getByRole('combobox', {name: '그래프 표시 범위'});
      await expect(range).toBeVisible();
      await movePointerAway();
      const border = theme === 'light' ? 'rgb(225, 229, 235)' : 'rgb(64, 64, 64)';
      await expect(range).toHaveCSS('border-top-color', border);
      await hoverForColors(range);
      await expect(range).toHaveCSS('border-top-color', border);
      await movePointerAway();
      const bounds = await range.evaluate(element => {
        const select = element.getBoundingClientRect();
        const chart = element.closest('.chart-section')!.getBoundingClientRect();
        return {width: select.width, right: select.right, chartRight: chart.right, viewport: innerWidth};
      });
      expect(bounds.width).toBeGreaterThanOrEqual(120);
      expect(bounds.right).toBeLessThanOrEqual(Math.min(bounds.chartRight, bounds.viewport));
      await range.click();
      try { await expect(range).toHaveCSS('outline-style', 'none'); }
      finally { await page.keyboard.press('Escape'); }
      await range.selectOption('30');
      await expect(range).toHaveValue('30');
      await manage.focus();
      await page.keyboard.press('Tab');
      await expect(range).toBeFocused();
      await expect(range).toHaveCSS('outline-style', 'solid');
      await expect(range).toHaveCSS('outline-width', '2px');
      await range.click();
      try { await expect(range).toHaveCSS('outline-style', 'none'); }
      finally { await page.keyboard.press('Escape'); }
    }
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1080, 1000));
    await movePointerAway();
    await page.screenshot({path: test.info().outputPath(`${theme}-figma-idle.png`), fullPage: true});
  });
}
