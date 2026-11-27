import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const directory = await mkdtemp(join(tmpdir(), 'keythm-smoke-'));
const executable = process.argv[2] || (process.platform === 'darwin'
  ? 'release/mac-arm64/Keythm.app/Contents/MacOS/Keythm'
  : 'release/win-unpacked/Keythm.exe');
try {
  const report = join(directory, 'result.txt');
  const environment = {...process.env, KEYTHM_SMOKE_DIR: directory};
  delete environment.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => {
    const child = spawn(executable, ['--self-test', report], {env: environment, stdio: 'inherit'});
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Packaged smoke test timed out')); }, 25000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); resolve(code); });
  });
  if (code !== 0) throw new Error(`Packaged smoke test exited with ${code}`);
  const result = await readFile(report, 'utf8');
  if (!result.includes('no collection): OK')) throw new Error('Smoke test report missing');
  console.log(result.trim());
} finally { await rm(directory, {recursive: true, force: true}); }
