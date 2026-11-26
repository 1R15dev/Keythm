"""Native macOS regression: no event taps, real input, or saved profiles.

The subprocess keeps SIGTRAP isolated. Removing main-thread layout loading
fails the API thread guard and can terminate the native probe with signal 5.
"""
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


@unittest.skipUnless(sys.platform == 'darwin', 'macOS-specific regression')
class MacOSStartupTest(unittest.TestCase):
    def test_collector_initialises_during_qt_event_loop_without_sigtrap(self):
        program = r'''
import traceback
import threading
from PySide6.QtCore import QTimer
from PySide6.QtWidgets import QApplication, QWidget
from pynput._util.darwin import CarbonExtra, ListenerMixin
from Quartz import (CGEventCreateKeyboardEvent, CGEventSetFlags,
                    kCGEventFlagsChanged, kCGEventFlagMaskShift,
                    kCGEventKeyDown, kCGEventKeyUp)
from features import Aggregator, Collector
import features

# Exercise native layout loading and listener thread startup, stopping before
# the operating system installs any keyboard or mouse monitoring hooks.
ListenerMixin._create_event_tap = lambda self: None
# Permission handling is tested separately. This native probe never creates
# event taps, so it must exercise layout conversion even without OS access.
features.macos_input_permission_error = lambda: None
app = QApplication([])
window = QWidget()
window.show()
aggregator = Aggregator()
collector = Collector(aggregator)
errors = []
native_property = CarbonExtra.TISGetInputSourceProperty

def main_thread_property(*args):
    # Catch the unsafe API boundary deterministically, without letting a
    # native assertion kill the process or hang listener.wait().
    if threading.current_thread() is not threading.main_thread():
        errors.append('TISGetInputSourceProperty called outside main thread')
        return None
    return native_property(*args)

CarbonExtra.TISGetInputSourceProperty = main_thread_property

def exercise():
    try:
        # Each start must create a fresh listener and a fresh layout snapshot.
        for _ in range(2):
            collector.start()
            keyboard = collector.listeners[0]
            for listener in collector.listeners:
                listener.join(2)
                assert not listener.is_alive()
            # Exercise the real callback conversion with in-memory Quartz
            # events. These events are never posted to the operating system.
            for down, kind in [(True, kCGEventKeyDown), (False, kCGEventKeyUp)]:
                event = CGEventCreateKeyboardEvent(None, 0, down)
                keyboard._handle_message(None, kind, event, None, False)
            # Verify modifier press/release identity as well as ordinary keys.
            for down in (True, False):
                event = CGEventCreateKeyboardEvent(None, 56, down)
                CGEventSetFlags(event, kCGEventFlagMaskShift if down else 0)
                keyboard._handle_message(None, kCGEventFlagsChanged, event, None, False)
            assert aggregator.counts['keyboard'] == 2
            assert len(aggregator.values['hold']) == 2
            assert aggregator.down == {}
            collector.stop()
            assert collector.listeners == []
            assert aggregator.counts['keyboard'] == 0
        print('Native layout, Qt event loop, restart, synthetic callbacks: OK', flush=True)
    except BaseException:
        errors.append(traceback.format_exc())
    finally:
        collector.stop()
        app.quit()

QTimer.singleShot(100, exercise)
app.exec()
if errors:
    raise AssertionError('\n'.join(errors))
'''
        for guard in (True, False):
            with self.subTest(main_thread_guard=guard):
                probe = program if guard else program.replace(
                    'CarbonExtra.TISGetInputSourceProperty = main_thread_property', '')
                result = subprocess.run(
                    [sys.executable, '-X', 'faulthandler', '-c', probe],
                    cwd=ROOT, capture_output=True, text=True, timeout=20,
                )
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertIn('synthetic callbacks: OK', result.stdout)


if __name__ == '__main__':
    unittest.main()
