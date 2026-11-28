import { execFile } from 'node:child_process';
import type { Security } from './security';

export type Run = (executable: string, args: string[], signal?: AbortSignal) => Promise<boolean>;
const execute: Run = (executable, args, signal) => new Promise(resolve => {
  if (signal?.aborted) { resolve(false); return; }
  execFile(executable, args, {signal, timeout: 32_000, maxBuffer: 1024, windowsHide: true}, (error, stdout) => {
    resolve(!error && (args[0] === 'lock' || executable === '/usr/bin/osascript' || stdout.trim() === 'ok'));
  });
});
export interface LockEvents { once(listener: () => void): void; remove(listener: () => void): void }
export class NativeSecurity implements Security {
  constructor(private helper: string, private platform: NodeJS.Platform, private handle: () => string,
    private events: LockEvents, private run: Run = execute) {}
  available() { return this.run(this.helper, ['probe']).catch(() => false); }
  verify(reason: string, signal: AbortSignal) {
    return this.run(this.helper, this.platform === 'win32' ? ['verify', this.handle(), reason] : ['verify', reason], signal);
  }
  async lock(signal?: AbortSignal) {
    if (signal?.aborted) return false;
    // A successful command only requests locking; require the OS notification.
    return new Promise<boolean>(resolve => {
      const request = new AbortController(); let finished = false;
      const finish = (success: boolean) => {
        if (finished) return; finished = true;
        clearTimeout(timer); this.events.remove(locked); signal?.removeEventListener('abort', cancelled); request.abort(); resolve(success);
      };
      const locked = () => finish(true);
      const cancelled = () => finish(false);
      const timer = setTimeout(() => finish(false), 5000);
      this.events.once(locked);
      signal?.addEventListener('abort', cancelled, {once: true});
      const command = this.platform === 'darwin'
        ? this.run('/usr/bin/osascript', ['-e', 'tell application "System Events" to key code 12 using {control down, command down}'], request.signal)
        : this.run(this.helper, ['lock'], request.signal);
      void command.then(success => { if (!success) finish(false); }, () => finish(false));
    });
  }
}
