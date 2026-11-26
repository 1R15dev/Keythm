"""Exercise appearance controls without real keyboard/mouse monitoring."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PySide6 import QtCore as C, QtGui as G, QtWidgets as W
from PySide6.QtTest import QTest

import keythm


class AppearanceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = W.QApplication.instance() or W.QApplication(['keythm-tests', '-platform', 'offscreen'])

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.folder = Path(self.directory.name)
        self.permission = patch('keythm.macos_input_permission_error', return_value=None)
        self.permission.start()
        self.windows = []

    def tearDown(self):
        for window in self.windows:
            window.close()
            window.deleteLater()
        self.permission.stop()
        self.directory.cleanup()

    def window(self):
        window = keythm.Keythm(self.folder / 'profile.json')
        self.windows.append(window)
        window.show()
        self.app.processEvents()
        return window

    def test_buttons_switch_the_visible_palette(self):
        window = self.window()
        self.assertTrue(hasattr(window, 'light_button'), 'The dashboard needs a light-mode control')
        QTest.mouseClick(window.light_button, C.Qt.MouseButton.LeftButton)
        self.app.processEvents()
        self.assertGreater(self.app.palette().color(G.QPalette.ColorRole.Window).lightnessF(), .8)
        self.assertTrue(window.light_button.isChecked())
        QTest.mouseClick(window.dark_button, C.Qt.MouseButton.LeftButton)
        self.app.processEvents()
        self.assertLess(self.app.palette().color(G.QPalette.ColorRole.Window).lightnessF(), .2)
        self.assertTrue(window.dark_button.isChecked())
        self.assertFalse(window.timer.isActive())
        self.assertEqual(window.collector.listeners, [])

    def test_selection_is_restored_from_its_own_preferences_file(self):
        window = self.window()
        self.assertTrue(hasattr(window, 'light_button'), 'The app must expose an appearance choice')
        QTest.mouseClick(window.light_button, C.Qt.MouseButton.LeftButton)
        self.assertEqual(json.loads((self.folder / 'settings.json').read_text())['theme'], 'light')
        reopened = self.window()
        self.assertTrue(reopened.light_button.isChecked())
        self.assertFalse((self.folder / 'profile.json').exists())

    def test_invalid_preferences_fall_back_without_overwriting_them(self):
        settings = self.folder / 'settings.json'
        for content in ('not-json', '[]', '{"theme":"invalid"}'):
            settings.write_text(content)
            window = self.window()
            self.assertTrue(hasattr(window, 'dark_button'), 'Invalid preferences need a usable default theme')
            self.assertTrue(window.dark_button.isChecked())
            self.assertEqual(settings.read_text(), content)

    def test_switch_during_learning_preserves_samples_and_collection(self):
        window = self.window()
        self.assertTrue(hasattr(window, 'light_button'), 'Appearance changes must work during learning')
        with patch.object(window.collector, 'start'), \
                patch.object(W.QMessageBox, 'question', return_value=W.QMessageBox.StandardButton.Yes):
            window.toggle_learning()
        samples = window.samples
        samples['typing_speed'].append(2.5)
        with patch.object(window.collector, 'stop') as stop, \
                patch.object(window.collector, 'start') as start:
            QTest.mouseClick(window.light_button, C.Qt.MouseButton.LeftButton)
            self.assertEqual(window.mode, 'learn')
            self.assertTrue(window.timer.isActive())
            self.assertIs(window.samples, samples)
            self.assertEqual(window.samples['typing_speed'], [2.5])
            start.assert_not_called()
            stop.assert_not_called()

    def test_open_overlay_follows_the_same_palette(self):
        window = self.window()
        self.assertTrue(hasattr(window, 'light_button'), 'The overlay must follow the main appearance control')
        samples = {feature: [1.0] * 4 for feature in keythm.CORE}
        samples.update({feature: [] for feature in keythm.OPTIONAL})
        overlay = keythm.Overlay(keythm.train(samples))
        self.windows.append(overlay)
        overlay.show()
        QTest.mouseClick(window.light_button, C.Qt.MouseButton.LeftButton)
        self.app.processEvents()
        self.assertGreater(overlay.palette().color(G.QPalette.ColorRole.Window).lightnessF(), .8)
        QTest.mouseClick(window.dark_button, C.Qt.MouseButton.LeftButton)
        self.app.processEvents()
        self.assertLess(overlay.palette().color(G.QPalette.ColorRole.Window).lightnessF(), .2)

    def test_save_error_still_applies_the_selected_theme(self):
        (self.folder / 'settings.json').mkdir()
        window = self.window()
        self.assertTrue(hasattr(window, 'light_button'), 'Preference errors must not prevent appearance changes')
        QTest.mouseClick(window.light_button, C.Qt.MouseButton.LeftButton)
        self.app.processEvents()
        self.assertTrue(window.light_button.isChecked())
        self.assertGreater(self.app.palette().color(G.QPalette.ColorRole.Window).lightnessF(), .8)
        self.assertIn('저장', window.appearance_notice.text())
        self.assertFalse(window.timer.isActive())

    def test_progress_and_practice_follow_learning_state(self):
        window = self.window()
        self.assertTrue(hasattr(window, 'keyboard_progress'), 'Training progress must be visible')
        self.assertFalse(window.practice_pad.isEnabled())
        with patch.object(window.collector, 'start'), \
                patch.object(W.QMessageBox, 'question', return_value=W.QMessageBox.StandardButton.Yes):
            window.toggle_learning()
        self.assertTrue(window.practice_pad.isEnabled())
        for feature in keythm.CORE:
            amount = 2 if keythm.FEATURES[feature][2] == 'keyboard' else 1
            window.samples[feature] = [1.0] * amount
        window.update_progress()
        self.assertEqual(window.keyboard_progress.value(), 2)
        self.assertEqual(window.mouse_progress.value(), 1)
        window.stop()
        self.assertFalse(window.practice_pad.isEnabled())

    def test_comparison_is_visible_but_disabled_until_training_is_saved(self):
        window = self.window()
        self.assertTrue(window.play_button.isVisible())
        self.assertFalse(window.play_button.isEnabled())
        self.assertTrue(window.comparison_score.isVisible())
        self.assertEqual(window.comparison_score.text(), '—')
        with patch.object(window.collector, 'start'), \
                patch.object(W.QMessageBox, 'question', return_value=W.QMessageBox.StandardButton.Yes):
            window.toggle_learning()
        self.assertFalse(window.play_button.isEnabled())
        window.samples = {feature: [1.0] * 4 for feature in keythm.CORE}
        window.samples.update({feature: [] for feature in keythm.OPTIONAL})
        window.finish_learning()
        self.app.processEvents()
        self.assertTrue(window.play_button.isVisible())
        self.assertTrue(window.play_button.isEnabled())
        self.assertTrue(window.comparison_score.isVisible())
        self.assertFalse(window.timer.isActive())
        reopened = self.window()
        self.assertTrue(reopened.play_button.isVisible())
        self.assertTrue(reopened.play_button.isEnabled())

    def test_stopping_retraining_restores_comparison_for_existing_profile(self):
        window = self.window()
        samples = {feature: [1.0] * 4 for feature in keythm.CORE}
        samples.update({feature: [] for feature in keythm.OPTIONAL})
        window.profile = keythm.train(samples)
        window.idle()
        with patch.object(window.collector, 'start'), \
                patch.object(W.QMessageBox, 'question', return_value=W.QMessageBox.StandardButton.Yes):
            window.toggle_learning()
        self.assertFalse(window.play_button.isEnabled())
        window.stop()
        self.assertTrue(window.play_button.isVisible())
        self.assertTrue(window.play_button.isEnabled())


@unittest.skipUnless(sys.platform == 'darwin', 'Native macOS window appearance')
class NativeAppearanceTest(unittest.TestCase):
    def test_native_window_scheme_follows_both_controls(self):
        # Offscreen has no platform theme and always reports Unknown. Exercise
        # macOS chrome in its own Cocoa subprocess, without input monitoring.
        program = r'''
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from PySide6 import QtCore as C, QtWidgets as W
from PySide6.QtTest import QTest
import keythm
app = W.QApplication([])
with TemporaryDirectory() as directory, patch('keythm.macos_input_permission_error', return_value=None):
    window = keythm.Keythm(Path(directory) / 'profile.json')
    window.show()
    for button, scheme in ((window.light_button, C.Qt.ColorScheme.Light),
                           (window.dark_button, C.Qt.ColorScheme.Dark)):
        button.click()
        QTest.qWait(60)
        assert app.styleHints().colorScheme() == scheme, (app.styleHints().colorScheme(), scheme)
        assert not window.timer.isActive()
        assert window.collector.listeners == []
    window.close()
print('Native light/dark appearance: OK')
'''
        environment = dict(os.environ, QT_QPA_PLATFORM='cocoa')
        result = subprocess.run([sys.executable, '-c', program], cwd=Path(__file__).resolve().parents[1],
                                env=environment, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('Native light/dark appearance: OK', result.stdout)


if __name__ == '__main__':
    unittest.main()
