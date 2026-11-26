"""Application-only appearance; never changes macOS settings."""
import json
import sys
import tempfile
from pathlib import Path

from PySide6 import QtCore as C, QtGui as G, QtWidgets as W


PALETTES = {
    'light': dict(background='#ffffff', surface='#f0f2f5', text='#000000',
                  muted='#646e7b', border='#e1e5eb', control='#ffffff',
                  accent='#795087', on_accent='#ffffff', selected='#efe6f2',
                  plum_tint='#efe6f2', on_mode='#000000', on_action='#000000',
                  track='#f0f2f5', disabled='#a0a8b3'),
    'dark': dict(background='#282828', surface='#2e2e2e', text='#ffffff',
                 muted='#aaaaaa', border='#404040', control='#303030',
                 accent='#c9a8d6', on_accent='#1e1e1e', selected='#3b3b3b',
                 plum_tint='#efe6f2', on_mode='#282828', on_action='#1e1e1e',
                 track='#3b3b3b', disabled='#858585'),
}


def styles_for(theme):
    c = PALETTES[theme]
    return f'''
QWidget {{ background: {c['background']}; color: {c['text']}; font-size: 13px; }}
QLabel {{ background: transparent; }}
QLabel#brand {{ font-size: 21px; font-weight: 600; }}
QLabel#heading {{ font-size: 27px; font-weight: 600; }}
QLabel#sectionTitle {{ font-size: 15px; font-weight: 600; }}
QLabel#score {{ font-size: 46px; font-weight: 500; }}
QLabel#hint, QLabel#detail, QLabel#permissionHint {{ color: {c['muted']}; }}
QLabel#detail {{ font-size: 11px; }}
QLabel#collectionState {{ color: {c['muted']}; font-size: 12px; }}
QFrame#summaryPanel {{ background: {c['surface']}; border: none; border-radius: 12px; }}
QFrame#divider {{ background: {c['border']}; border: none; }}
QFrame#practicePad {{ background: {c['surface']}; border: 2px solid transparent; border-radius: 10px; }}
QFrame#practicePad:focus {{ border: 2px solid {c['accent']}; }}
QPushButton {{ background: {c['control']}; border: 1px solid {c['border']}; border-radius: 7px; padding: 9px 14px; min-height: 20px; }}
QPushButton:hover {{ background: {c['selected']}; }}
QPushButton:focus {{ border: 2px solid {c['accent']}; }}
QPushButton:disabled {{ color: {c['disabled']}; background: {c['track']}; border-color: transparent; }}
QPushButton#primaryButton, QPushButton#consentAccept {{
    background: {c['plum_tint']}; color: {c['on_action']}; border-color: transparent;
}}
QPushButton#primaryButton:focus, QPushButton#consentAccept:focus {{ border: 2px solid {c['accent']}; }}
QPushButton#primaryButton:disabled {{ background: {c['track']}; color: {c['disabled']}; }}
QPushButton#compareButton {{ background: {c['background']}; border-color: transparent; }}
QPushButton#compareButton:enabled:hover {{ background: {c['selected']}; }}
QPushButton#compareButton:enabled:focus {{ border: 2px solid {c['accent']}; }}
QPushButton#compareButton:disabled {{ color: {c['muted']}; }}
QPushButton#themeButton {{ background: {c['background']}; border-color: {c['plum_tint']}; padding: 0; font-size: 12px; }}
QPushButton#themeButton:checked {{ background: {c['plum_tint']}; color: {c['on_mode']}; border-color: transparent; }}
QPushButton#themeButton:focus {{ border: 2px solid {c['accent']}; }}
QPushButton#helpButton {{ padding: 4px 10px; font-size: 11px; min-height: 16px; }}
QDialog#consentDialog {{ background: transparent; }}
QFrame#consentCard {{ background: {c['background']}; border-radius: 12px; }}
QLabel#consentTitle {{ font-size: 20px; font-weight: 700; }}
QLabel#consentDetail {{ font-size: 14px; color: {c['muted']}; }}
QPushButton#consentDecline, QPushButton#consentAccept {{ padding: 0; min-height: 38px; font-weight: 500; }}
QPushButton#consentAccept:focus {{ border: 1px solid {c['accent']}; }}
QPushButton#consentDecline {{ border-color: {c['plum_tint']}; }}
QPushButton#consentDecline:focus {{ border-color: {c['accent']}; }}
QProgressBar {{ background: {c['track']}; border: none; border-radius: 3px; color: {c['text']}; }}
QProgressBar::chunk {{ background: {c['accent']}; border-radius: 3px; }}
QToolTip {{ background: {c['surface']}; color: {c['text']}; border: 1px solid {c['border']}; padding: 6px; }}
'''


def configure_font(app):
    if sys.platform == 'darwin' and 'Apple SD Gothic Neo' in G.QFontDatabase.families():
        font = app.font()
        font.setFamily('Apple SD Gothic Neo')
        app.setFont(font)


class Appearance(C.QObject):
    changed = C.Signal(str)
    save_failed = C.Signal(str)

    def __init__(self, settings_file, parent=None):
        super().__init__(parent)
        self.settings_file = Path(settings_file)
        try:
            settings = json.loads(self.settings_file.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            settings = {}
        self.settings = settings if isinstance(settings, dict) else {}
        theme = self.settings.get('theme')
        self.set_theme(theme if isinstance(theme, str) and theme in PALETTES else 'dark', persist=False)

    def set_theme(self, theme, persist=True):
        if theme not in PALETTES:
            raise ValueError('Unknown appearance')
        self.theme = theme
        app = W.QApplication.instance()
        app.styleHints().setColorScheme(C.Qt.ColorScheme.Light if theme == 'light' else C.Qt.ColorScheme.Dark)
        configure_font(app)
        c = PALETTES[theme]
        palette = G.QPalette()
        roles = {'Window': 'background', 'WindowText': 'text', 'Base': 'background',
                 'AlternateBase': 'surface', 'Text': 'text', 'Button': 'control',
                 'ButtonText': 'text', 'Highlight': 'accent', 'HighlightedText': 'on_accent',
                 'ToolTipBase': 'surface', 'ToolTipText': 'text', 'PlaceholderText': 'muted',
                 'Link': 'accent'}
        for role, token in roles.items():
            palette.setColor(getattr(G.QPalette.ColorRole, role), G.QColor(c[token]))
        app.setPalette(palette)
        app.setStyleSheet(styles_for(theme))
        self.changed.emit(theme)
        if not persist:
            return
        self.settings['theme'] = theme
        temporary = None
        try:
            self.settings_file.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8',
                                             dir=self.settings_file.parent,
                                             prefix='.settings-', suffix='.tmp', delete=False) as stream:
                temporary = Path(stream.name)
                json.dump(self.settings, stream, ensure_ascii=False, indent=2)
            temporary.replace(self.settings_file)
        except OSError:
            self.save_failed.emit('화면 모드는 바뀌었지만 선택을 저장하지 못했어요. 다음 실행 때 다시 선택해 주세요.')
        finally:
            if temporary is not None:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    pass
