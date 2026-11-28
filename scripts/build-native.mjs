import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
mkdirSync('out/native', {recursive: true});
if (process.platform === 'darwin') {
  const architecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', `${architecture}-apple-macos12.0`, 'native/identity-macos.swift', '-o', 'out/native/keythm-identity'], {stdio: 'inherit'});
} else if (process.platform === 'win32') {
  // Run from a VS developer shell. CI sets this up before building.
  execFileSync('cl.exe', ['/nologo', '/std:c++20', '/EHsc', '/MT', 'native/identity-windows.cpp',
    '/Fe:' + resolve('out/native/keythm-identity.exe'), '/Fo:' + resolve('out/native/identity.obj'),
    '/link', 'windowsapp.lib', 'user32.lib'], {stdio: 'inherit'});
} else {
  throw new Error('Keythm OS identity verification requires macOS or Windows.');
}
