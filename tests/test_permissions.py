"""Permission and consent checks; never install real input event taps."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PySide6.QtWidgets import QApplication, QMessageBox

import features
import keythm


@unittest.skipUnless(sys.platform == 'darwin', 'macOS permission API')
class MacOSPermissionTest(unittest.TestCase):
    def test_denied_permission_stops_before_pynput_is_imported(self):
        collector = features.Collector(features.Aggregator())
        import builtins
        original_import = builtins.__import__

        def guarded_import(name, *args, **kwargs):
            if name == 'pynput' or name.startswith('pynput.'):
                self.fail('pynput must not be imported when permission is denied')
            return original_import(name, *args, **kwargs)

        with patch('Quartz.CGPreflightListenEventAccess', return_value=False), \
                patch('Quartz.CGRequestListenEventAccess', side_effect=AssertionError('must not request permission')), \
                patch('builtins.__import__', side_effect=guarded_import):
            with self.assertRaisesRegex(PermissionError, '입력 모니터링'):
                collector.start()
        self.assertEqual(collector.listeners, [])

    def test_allowed_permission_needs_no_warning(self):
        with patch('Quartz.CGPreflightListenEventAccess', return_value=True), \
                patch('Quartz.CGRequestListenEventAccess', side_effect=AssertionError('must not request permission')):
            self.assertIsNone(features.macos_input_permission_error())

    def test_non_macos_does_not_import_quartz(self):
        import builtins
        original_import = builtins.__import__

        def guarded_import(name, *args, **kwargs):
            if name == 'Quartz':
                self.fail('Windows must not import Quartz')
            return original_import(name, *args, **kwargs)

        with patch.object(features.sys, 'platform', 'win32'), \
                patch('builtins.__import__', side_effect=guarded_import):
            self.assertIsNone(features.macos_input_permission_error())


class ConsentTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = QApplication.instance() or QApplication(['keythm-tests', '-platform', 'offscreen'])

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.directory.cleanup()

    def test_denied_permission_keeps_learning_idle_and_explains_settings(self):
        issue = '입력 모니터링 권한이 필요합니다. 시스템 설정에서 허용해 주세요.'
        with patch('keythm.macos_input_permission_error', return_value=issue):
            window = keythm.Keythm(Path(self.directory.name) / 'profile.json')
            with patch.object(window.collector, 'start') as start, \
                    patch.object(QMessageBox, 'question') as consent, \
                    patch.object(QMessageBox, 'warning') as warning:
                window.toggle_learning()
                start.assert_not_called()
                consent.assert_not_called()
                self.assertIn(issue, warning.call_args.args)
                self.assertIsNone(window.mode)
                self.assertFalse(window.timer.isActive())
                self.assertIn('권한', window.status.text())
            window.close()

    def test_permission_does_not_bypass_declined_consent(self):
        with patch('keythm.macos_input_permission_error', return_value=None):
            window = keythm.Keythm(Path(self.directory.name) / 'profile.json')
            with patch.object(window.collector, 'start') as start, \
                    patch.object(QMessageBox, 'question', return_value=QMessageBox.StandardButton.No):
                window.toggle_learning()
                start.assert_not_called()
                self.assertIsNone(window.mode)
                self.assertFalse(window.timer.isActive())
            window.close()

    def test_allowed_permission_and_consent_start_learning(self):
        with patch('keythm.macos_input_permission_error', return_value=None):
            window = keythm.Keythm(Path(self.directory.name) / 'profile.json')
            with patch.object(window.collector, 'start') as start, \
                    patch.object(QMessageBox, 'question', return_value=QMessageBox.StandardButton.Yes):
                window.toggle_learning()
                start.assert_called_once_with()
                self.assertEqual(window.mode, 'learn')
                self.assertTrue(window.timer.isActive())
                self.assertFalse(window.play_button.isEnabled())
            window.close()

    def test_permission_loss_during_start_does_not_enter_learning_mode(self):
        with patch('keythm.macos_input_permission_error', return_value=None):
            window = keythm.Keythm(Path(self.directory.name) / 'profile.json')
            with patch.object(window.collector, 'start', side_effect=PermissionError('권한이 거부되었습니다.')), \
                    patch.object(QMessageBox, 'question', return_value=QMessageBox.StandardButton.Yes), \
                    patch.object(QMessageBox, 'warning') as warning:
                window.toggle_learning()
                warning.assert_called_once()
                self.assertIsNone(window.mode)
                self.assertFalse(window.timer.isActive())
                self.assertEqual(window.learn_button.text(), '학습 시작')
            window.close()


if __name__ == '__main__':
    unittest.main()
