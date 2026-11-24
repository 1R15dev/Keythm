"""Build on the target OS. Bundle Python and libraries for end users."""
import platform
import plistlib
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    mac = sys.platform == 'darwin'
    args = [sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean',
            '--windowed', '--name', 'Keythm', '--distpath', str(ROOT / 'dist'),
            '--workpath', str(ROOT / 'build'), '--specpath', str(ROOT / 'build')]
    if mac:
        args += ['--onedir', '--osx-bundle-identifier', 'com.keythm.desktop',
                 '--hidden-import', 'pynput.keyboard._darwin',
                 '--hidden-import', 'pynput.mouse._darwin']
    else:
        args += ['--onefile', '--hidden-import', 'pynput.keyboard._win32',
                 '--hidden-import', 'pynput.mouse._win32']
    subprocess.run(args + [str(ROOT / 'keythm.py')], cwd=ROOT, check=True)
    if mac:
        bundle = ROOT / 'dist' / 'Keythm.app'
        plist_path = bundle / 'Contents' / 'Info.plist'
        with plist_path.open('rb') as file:
            info = plistlib.load(file)
        info.update(CFBundleShortVersionString='1.1.0', CFBundleVersion='1.1.0',
                    NSInputMonitoringUsageDescription='Keythm uses input timing to compare your behavior with your enrolled profile.',
                    NSAccessibilityUsageDescription='Keythm needs permission to observe keyboard and mouse timing after your consent.')
        with plist_path.open('wb') as file:
            plistlib.dump(info, file)
        # Ad-hoc signing preserves bundle integrity. Developer ID notarization
        # requires the owner's Apple developer credentials.
        subprocess.run(['codesign', '--force', '--deep', '--sign', '-', str(bundle)], check=True)
        subprocess.run(['codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)
        smoke = bundle / 'Contents' / 'MacOS' / 'Keythm'
        subprocess.run([str(smoke), '--self-test', str(ROOT / 'build' / 'smoke.txt')], check=True, timeout=120)
        archive = ROOT / 'dist' / f'Keythm-macOS-{platform.machine()}.zip'
        subprocess.run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', str(bundle), str(archive)], check=True)
    else:
        executable = ROOT / 'dist' / 'Keythm.exe'
        subprocess.run([str(executable), '--self-test', str(ROOT / 'build' / 'smoke.txt')], check=True, timeout=120)
        shutil.make_archive(str(ROOT / 'dist' / 'Keythm-Windows-x64'), 'zip', ROOT / 'dist', 'Keythm.exe')


if __name__ == '__main__':
    main()
