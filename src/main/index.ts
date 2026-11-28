import { app, BrowserWindow, ipcMain, Menu, nativeTheme, powerMonitor, systemPreferences, utilityProcess } from 'electron';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Controller, type Capture } from './controller';
import { NativeCapture } from './native-capture';
import { NativeSecurity } from './native-security';
import type { Security } from './security';
import { Store } from './store';
import type { Permission } from '../shared/api';

const require = createRequire(__filename);
const testing = !app.isPackaged && process.env.KEYTHM_E2E === '1' && Boolean(process.env.KEYTHM_DATA_DIR);
const smoke = process.argv.indexOf('--self-test');
const smokeDirectory = smoke >= 0 ? process.env.KEYTHM_SMOKE_DIR ?? mkdtempSync(join(tmpdir(), 'keythm-smoke-')) : null;
if (testing || smokeDirectory) {
  const cache = join(smokeDirectory ?? process.env.KEYTHM_DATA_DIR!, 'electron-cache');
  app.setPath('userData', cache); app.setPath('sessionData', cache);
}
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(async () => {
  const directory = smokeDirectory ?? (testing ? process.env.KEYTHM_DATA_DIR! : join(process.env.LOCALAPPDATA || homedir(), 'Keythm'));
  const permission = (): Permission => {
    if (testing) return process.env.KEYTHM_TEST_PERMISSION === 'denied'
      ? {allowed: false, message: '입력 수집 권한이 필요해요. 시스템 설정에서 실행 중인 앱의 권한을 확인해 주세요.'}
      : {allowed: true, message: null};
    const allowed = process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false);
    return {allowed, message: allowed ? null : '입력 수집 권한이 필요해요. 시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 Keythm을 확인해 주세요. 개발 중에는 Electron의 권한을 확인하고 앱을 다시 실행해 주세요. 입력 모니터링 설정도 함께 확인해 주세요.'};
  };
  const capture: Capture = testing ? new (require(join(app.getAppPath(), 'out/test/synthetic.cjs')).SyntheticCapture)() : new NativeCapture();
  let main: BrowserWindow | null = null, overlay: BrowserWindow | null = null;
  const security: Security = testing ? new (require(join(app.getAppPath(), 'out/test/synthetic.cjs')).SyntheticSecurity)() : new NativeSecurity(
    join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'out'), 'native', process.platform === 'win32' ? 'keythm-identity.exe' : 'keythm-identity'),
    process.platform, () => main?.getNativeWindowHandle().readBigUInt64LE().toString() ?? '0',
    {once: listener => { powerMonitor.once('lock-screen', listener); }, remove: listener => { powerMonitor.removeListener('lock-screen', listener); }},
  );
  const controller = new Controller(new Store(directory), capture, permission, Date.now, security);
  await controller.initialize();
  let quitting = false, canQuit = false;
  const windows = new Set<BrowserWindow>();
  function window(compact = false) {
    const state = controller.snapshot();
    const win = new BrowserWindow({
      title: compact ? 'Keythm · 실시간 비교' : 'Keythm',
      width: compact ? 430 : 1080, height: compact ? 570 : 850,
      minWidth: compact ? 360 : 680, minHeight: 500, show: false,
      backgroundColor: state.theme === 'dark' ? '#282828' : '#ffffff',
      alwaysOnTop: compact,
      webPreferences: {preload: join(__dirname, 'preload.cjs'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, webSecurity: true},
    });
    windows.add(win); win.once('closed', () => windows.delete(win));
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    win.webContents.session.setPermissionCheckHandler(() => false);
    const screenLost = () => controller.stop('입력 수집 화면의 연결이 끊겨 수집을 중지했어요. 메뉴의 화면 다시 열기를 누르거나 앱을 다시 실행해 주세요.');
    win.webContents.on('render-process-gone', screenLost);
    win.on('unresponsive', screenLost);
    win.once('ready-to-show', () => win.show());
    void win.loadFile(join(__dirname, '../renderer/index.html'), {query: compact ? {view: 'compact'} : {}});
    return win;
  }
  let lastProtectionStatus = controller.snapshot().protection.status;
  controller.subscribe(state => {
    nativeTheme.themeSource = state.theme;
    if (state.protection.status !== lastProtectionStatus && (state.protection.status === 'challenge' || state.protection.status === 'error')) {
      if (main?.isMinimized()) main.restore();
      main?.show();
    }
    lastProtectionStatus = state.protection.status;
    for (const win of windows) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        try { win.webContents.send('keythm:update', state); } catch { /* A renderer may have just exited. */ }
      }
    }
  });
  nativeTheme.themeSource = controller.snapshot().theme;
  function guard(event: Electron.IpcMainInvokeEvent) {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || ![...windows].some(win => win.webContents === event.sender)) throw new Error('Untrusted request');
  }
  ipcMain.handle('keythm:state', event => { guard(event); return controller.snapshot(); });
  ipcMain.handle('keythm:start', (event, mode, accepted) => {
    guard(event); if ((mode !== 'learn' && mode !== 'compare') || typeof accepted !== 'boolean') throw new Error('Invalid start request');
    return controller.start(mode, accepted);
  });
  ipcMain.handle('keythm:stop', event => { guard(event); return controller.requestStop(); });
  ipcMain.handle('keythm:protect', (event, accepted) => {
    guard(event); if (typeof accepted !== 'boolean') throw new Error('Invalid protection request');
    return controller.protect(accepted);
  });
  ipcMain.handle('keythm:theme', (event, theme) => {
    guard(event); if (theme !== 'light' && theme !== 'dark') throw new Error('Invalid theme'); return controller.setTheme(theme);
  });
  ipcMain.handle('keythm:delete', (event, confirmed) => { guard(event); if (typeof confirmed !== 'boolean') throw new Error('Invalid confirmation'); return controller.deleteProfile(confirmed); });
  ipcMain.handle('keythm:permission', event => { guard(event); return controller.refreshPermission(); });
  ipcMain.handle('keythm:overlay', event => {
    guard(event);
    if (overlay && !overlay.isDestroyed()) { overlay.close(); return; }
    overlay = window(true);
    overlay.once('closed', () => {
      overlay = null;
      const state = controller.snapshot();
      if (!state.protection.enabled && (state.mode === 'compare' || (state.mode === 'starting' && state.startingMode === 'compare'))) controller.stop();
    });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{label: 'Keythm', submenu: [{role: 'about' as const}, {type: 'separator' as const}, {role: 'quit' as const}]}] : []),
    {label: '화면', submenu: [{id: 'reload-main', label: '화면 다시 열기', click: () => { void controller.requestStop().then(state => { if (!state.protection.enabled && !state.protection.authenticating && state.protection.status !== 'locking') main?.webContents.reload(); }); }}, {type: 'separator'}, {role: 'resetZoom'}, {role: 'zoomIn'}, {role: 'zoomOut'}, {role: 'togglefullscreen'}]},
    {label: '편집', submenu: [{role: 'copy'}, {role: 'selectAll'}]},
  ]));
  main = window();
  main.on('close', event => { if (!canQuit) { event.preventDefault(); app.quit(); } });
  main.once('closed', () => { overlay?.destroy(); main = null; });
  app.on('second-instance', () => { if (main?.isMinimized()) main.restore(); main?.focus(); });
  powerMonitor.on('suspend', () => controller.stop('컴퓨터가 잠자기 상태로 전환되어 수집과 보호를 중지했어요. 다시 사용하려면 직접 시작해 주세요.'));
  powerMonitor.on('lock-screen', () => {
    // During our lock request the collector is already stopped. Keep its result visible.
    if (controller.snapshot().protection.status !== 'locking') controller.stop('화면이 잠겨 수집과 보호를 중지했어요. 잠금 해제 후 직접 다시 시작해 주세요.');
  });
  app.on('before-quit', event => {
    if (canQuit) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void controller.requestStop().then(async state => {
      if (state.protection.enabled || state.protection.authenticating || state.protection.status === 'locking') { quitting = false; return; }
      await controller.shutdown(); canQuit = true; app.quit();
    }).catch(() => { quitting = false; });
  });
  if (smokeDirectory) {
    let probe: Electron.UtilityProcess | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        probe = utilityProcess.fork(join(__dirname, 'collector.cjs'), [], {stdio: 'pipe'});
        const timeout = setTimeout(() => reject(new Error('Native module probe timeout')), 7000);
        probe.on('spawn', () => probe!.postMessage({type: 'probe'}));
        probe.on('message', message => { clearTimeout(timeout); message?.type === 'probe-ready' ? resolve() : reject(new Error('Native module probe failed')); });
        probe.on('exit', () => { clearTimeout(timeout); reject(new Error('Native module probe exited')); });
      });
      await new Promise<void>(resolve => main!.webContents.isLoading() ? main!.webContents.once('did-finish-load', () => resolve()) : resolve());
      const ready = await main.webContents.executeJavaScript(`new Promise(resolve => {
        let attempts = 0;
        const timer = setInterval(() => {
          if (document.querySelector('[data-testid="collection-state"]')?.textContent === '수집 꺼짐') { clearInterval(timer); resolve(true); }
          else if (++attempts > 40) { clearInterval(timer); resolve(false); }
        }, 50);
      })`);
      if (!ready || controller.snapshot().mode !== 'idle') throw new Error('Renderer did not initialize');
      const output = process.argv[smoke + 1];
      if (output) await writeFile(output, 'Keythm TypeScript renderer, sandbox, native binding (no collection): OK\n');
      console.log('Keythm smoke test: OK');
    } catch (error) { console.error('Keythm smoke test failed:', error); process.exitCode = 1; }
    finally { probe?.kill(); app.exit(Number(process.exitCode ?? 0)); }
  }
}).catch(error => { console.error('Keythm could not start:', error); app.exit(1); });
