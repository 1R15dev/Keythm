import json
import os
import sys
from pathlib import Path

import numpy as np
from PySide6 import QtCore as C, QtWidgets as W

from features import Aggregator, Collector, FEATURES

WINDOW_MS = 6000
THRESHOLD = 75
CORE = {
    'typing_speed': 4, 'hold_mean': 4, 'interval_mean': 4,
    'mouse_speed': 3, 'direction_change': 3, 'straightness': 3,
}
OPTIONAL = {'click_interval', 'move_to_click', 'scroll_speed', 'scroll_rhythm'}

# Shorter windows need fewer events. Rare actions never gate enrollment.
for feature, minimum in {'typing_speed': 8, 'hold_mean': 6, 'interval_mean': 6,
                         'mouse_speed': 8, 'direction_change': 6, 'straightness': 8,
                         'click_interval': 2, 'move_to_click': 2,
                         'scroll_speed': 2, 'scroll_rhythm': 2}.items():
    name, unit, group, _ = FEATURES[feature]
    FEATURES[feature] = (name, unit, group, minimum)


def train(samples):
    profile = []
    for feature in sorted(CORE.keys() | OPTIONAL):
        values = samples[feature]
        required = CORE.get(feature, 3)
        if len(values) < required:
            continue
        center = float(np.median(values))
        spread = float(np.median(np.abs(np.asarray(values) - center))) * 1.4826
        floor = max(abs(center) * .12, .001)
        reliability = min(len(values) / 6, 1) / (1 + spread / floor)
        if feature in OPTIONAL:
            reliability *= .7
        profile.append(dict(feature=feature, center=center, scale=max(spread, floor), weight=reliability))
    ranked = sorted(profile, key=lambda item: item['weight'], reverse=True)
    # Keep at least two keyboard and two movement features so one activity
    # cannot dominate the list merely because the other varied in training.
    chosen = []
    for group in ('keyboard', 'mouse'):
        chosen.extend([row for row in ranked if FEATURES[row['feature']][2] == group][:2])
    chosen.extend([row for row in ranked if row not in chosen][:6-len(chosen)])
    total = sum(row['weight'] for row in chosen)
    for row in chosen:
        row['weight'] /= total
    return sorted(chosen, key=lambda row: row['weight'], reverse=True)


def evaluate(profile, values):
    observed = [row for row in profile if values.get(row['feature']) is not None]
    coverage = sum(row['weight'] for row in observed)
    modalities = {FEATURES[row['feature']][2] for row in observed}
    if coverage < .55 or not {'keyboard', 'mouse'}.issubset(modalities):
        return None, observed, coverage
    weighted = 0.0
    for row in observed:
        distance = abs(values[row['feature']] - row['center']) / row['scale']
        weighted += row['weight'] * np.exp(-max(0, distance - .75)**2 / 8)
    return float(100 * weighted / coverage), observed, coverage


STYLE = '''
QWidget { background: #101726; color: #ecf3ff; font-family: "Malgun Gothic"; font-size: 13px; }
QLabel#heading { font-size: 30px; font-weight: bold; color: #71e4c6; }
QLabel#hint { color: #b5c5dd; }
QPushButton { background: #214259; border: 1px solid #356783; border-radius: 7px; padding: 10px; }
QPushButton:disabled { color: #8292a9; background: #202e41; }
QProgressBar { background: #243249; border: 0; border-radius: 4px; }
QProgressBar::chunk { background: #54cdb0; border-radius: 4px; }
'''


def text(value, kind=None):
    label = W.QLabel(value)
    label.setWordWrap(True)
    if kind:
        label.setObjectName(kind)
    return label


class Overlay(W.QWidget):
    closed = C.Signal()

    def __init__(self, profile):
        super().__init__(None, C.Qt.WindowType.Tool | C.Qt.WindowType.WindowStaysOnTopHint)
        self.profile = profile
        self.setWindowTitle('Keythm · 실시간 판정')
        self.setWindowOpacity(.94)
        self.setMinimumWidth(420)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(16, 13, 16, 13)
        self.score = text('관리자 일치도  —', 'heading')
        layout.addWidget(self.score)
        self.state = text('', 'hint')
        layout.addWidget(self.state)
        layout.addWidget(text(f'관리자 판정 기준  {THRESHOLD}% 이상 · 행동 유사도 기준', 'hint'))
        layout.addSpacing(8)
        layout.addWidget(text('판정 가중치 상위 6개'))
        self.bars = {}
        for row in profile:
            feature = row['feature']
            line = W.QHBoxLayout()
            name = text(FEATURES[feature][0]); name.setFixedWidth(115)
            bar = W.QProgressBar(); bar.setRange(0, 1000); bar.setTextVisible(False)
            bar.setFixedHeight(9)
            value = text(''); value.setFixedWidth(94)
            line.addWidget(name); line.addWidget(bar, 1); line.addWidget(value)
            layout.addLayout(line)
            self.bars[feature] = bar, value
        stop = W.QPushButton('시뮬레이션 종료'); stop.clicked.connect(self.close)
        layout.addWidget(stop)
        self.update_score({})

    def update_score(self, values):
        score, observed, coverage = evaluate(self.profile, values)
        present = {row['feature'] for row in observed}
        for row in self.profile:
            feature = row['feature']
            bar, label = self.bars[feature]
            weight = row['weight']
            if score is not None:
                weight = weight / coverage if feature in present else 0
            bar.setValue(round(weight * 1000))
            suffix = ' · 대기' if feature not in present else ''
            label.setText(f'{weight:.1%}{suffix}')
        self.score.setText('관리자 일치도  —' if score is None else f'관리자 일치도  {score:.1f}%')
        if score is None:
            self.state.setText('● 수집 중 · 키보드와 마우스 입력 대기\n막대는 학습된 기본 가중치입니다.')
        else:
            verdict = '관리자 기준 충족' if score >= THRESHOLD else '관리자 기준 미달'
            self.state.setText(f'● 수집 중 · {verdict}\n막대는 이번 판정에 적용된 가중치입니다.')

    def closeEvent(self, event):
        self.closed.emit()
        super().closeEvent(event)


class Keythm(W.QWidget):
    def __init__(self, model_file):
        super().__init__()
        self.setWindowTitle('Keythm')
        self.setMinimumWidth(475)
        self.model_file = model_file
        self.profile = self.load_profile()
        self.aggregator = Aggregator()
        self.collector = Collector(self.aggregator)
        self.mode = None
        self.overlay = None
        self.samples = {}
        self.timer = C.QTimer(self)
        self.timer.setInterval(WINDOW_MS)
        self.timer.timeout.connect(self.tick)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(22, 18, 22, 18)
        layout.addWidget(text('Keythm', 'heading'))
        layout.addWidget(text('키보드·마우스 행동으로 관리자 패턴을 학습합니다.', 'hint'))
        self.status = text('')
        layout.addWidget(self.status)
        self.learn_button = W.QPushButton('관리자 학습 시작')
        self.learn_button.clicked.connect(self.toggle_learning)
        layout.addWidget(self.learn_button)
        self.play_button = W.QPushButton('시뮬레이션 시작')
        self.play_button.clicked.connect(self.toggle_simulation)
        layout.addWidget(self.play_button)
        self.idle()

    def load_profile(self):
        try:
            profile = json.loads(self.model_file.read_text(encoding='utf-8'))
            if len(profile) == 6 and len({row['feature'] for row in profile}) == 6 and all(
                row['feature'] in FEATURES and np.isfinite([row['center'], row['scale'], row['weight']]).all()
                and row['scale'] > 0 and row['weight'] > 0 for row in profile
            ) and abs(sum(row['weight'] for row in profile) - 1) < .001:
                return profile
        except (OSError, ValueError, TypeError, KeyError):
            pass
        return None

    def idle(self):
        self.learn_button.setText('관리자 다시 학습' if self.profile else '관리자 학습 시작')
        self.learn_button.setEnabled(True)
        self.play_button.setText('시뮬레이션 시작')
        self.play_button.setEnabled(bool(self.profile))
        self.status.setText('관리자 학습 완료 · 시뮬레이션을 시작할 수 있습니다.' if self.profile else
                            '타이핑과 마우스 이동만으로 학습할 수 있습니다. 클릭과 스크롤은 선택입니다.')

    def begin(self, mode):
        description = '관리자 학습' if mode == 'learn' else '실시간 시뮬레이션'
        answer = W.QMessageBox.question(
            self, description, '동의하면 키보드와 마우스의 행동 통계를 수집합니다. 입력한 문자는 저장하지 않습니다.\n\n'
            '이 컴퓨터를 사용하는 사람이 수집에 동의합니까?',
            W.QMessageBox.StandardButton.Yes | W.QMessageBox.StandardButton.No,
            W.QMessageBox.StandardButton.No,
        )
        if answer != W.QMessageBox.StandardButton.Yes:
            return False
        try:
            self.collector.start()
        except Exception as error:
            W.QMessageBox.warning(self, '수집을 시작할 수 없습니다', str(error))
            return False
        self.mode = mode
        self.timer.start()
        return True

    def toggle_learning(self):
        if self.mode == 'learn':
            self.stop()
        elif self.begin('learn'):
            self.samples = {feature: [] for feature in CORE.keys() | OPTIONAL}
            self.learn_button.setText('관리자 학습 중지')
            self.play_button.setEnabled(False)
            self.update_progress()

    def update_progress(self):
        keys = min(len(self.samples[f]) for f in CORE if FEATURES[f][2] == 'keyboard')
        mouse = min(len(self.samples[f]) for f in CORE if FEATURES[f][2] == 'mouse')
        self.status.setText(f'● 학습 중 · 타이핑 {min(keys,4)}/4 · 마우스 이동 {min(mouse,3)}/3\n'
                            '평소처럼 타이핑하고 마우스를 움직여 주세요. 6초마다 갱신합니다.')

    def toggle_simulation(self):
        if self.overlay is not None:
            self.overlay.close()
        elif self.profile and self.begin('play'):
            self.overlay = Overlay(self.profile)
            self.overlay.closed.connect(self.stop)
            self.overlay.show()
            screen = self.screen().availableGeometry()
            self.overlay.move(screen.right() - self.overlay.width() - 18, screen.top() + 18)
            self.status.setText('● 실시간 시뮬레이션 중 · 화면 오른쪽 위에 판정 그래프가 표시됩니다.')
            self.learn_button.setEnabled(False)
            self.play_button.setText('시뮬레이션 종료')

    def tick(self):
        if any(not listener.is_alive() for listener in self.collector.listeners):
            if self.overlay:
                self.overlay.close()
            else:
                self.stop()
            self.status.setText('입력 수집이 중단되었습니다. 다시 시작해 주세요.')
            return
        values, _, _ = self.aggregator.flush()
        if self.mode == 'play':
            self.overlay.update_score(values)
        elif self.mode == 'learn':
            for feature in self.samples:
                if values[feature] is not None:
                    self.samples[feature].append(values[feature])
            self.update_progress()
            if all(len(self.samples[f]) >= n for f, n in CORE.items()):
                self.finish_learning()

    def finish_learning(self):
        profile = train(self.samples)
        try:
            self.model_file.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.model_file.with_suffix('.tmp')
            temporary.write_text(json.dumps(profile, allow_nan=False), encoding='utf-8')
            temporary.replace(self.model_file)
        except OSError as error:
            self.stop()
            W.QMessageBox.warning(self, '학습을 저장할 수 없습니다', str(error))
            return
        self.profile = profile
        self.stop()

    def stop(self):
        self.timer.stop()
        self.collector.stop()
        self.mode = None
        self.samples = {}
        if self.overlay:
            self.overlay.deleteLater()
            self.overlay = None
        self.idle()

    def closeEvent(self, event):
        if self.overlay:
            self.overlay.close()
        else:
            self.stop()
        super().closeEvent(event)


def main():
    smoke = len(sys.argv) == 3 and sys.argv[1] == '--self-test'
    if smoke:
        os.environ['QT_QPA_PLATFORM'] = 'offscreen'
    app = W.QApplication([sys.argv[0]])
    app.setStyleSheet(STYLE)
    if sys.platform == 'darwin':
        path = Path.home() / 'Library' / 'Application Support' / 'Keythm' / 'profile.json'
    else:
        path = Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'Keythm' / 'profile.json'
    window = Keythm(path)
    window.show()
    if smoke:
        from pynput import keyboard, mouse
        assert keyboard.Listener and mouse.Listener
        samples = {f: [1.0, 1.1, .9, 1.0] for f in CORE}
        samples.update({f: [] for f in OPTIONAL})
        profile = train(samples)
        assert len(profile) == 6
        assert evaluate(profile, {})[0] is None
        assert evaluate(profile, {f: 1.0 for f in CORE})[0] >= THRESHOLD
        assert evaluate(profile, {f: 10.0 for f in CORE})[0] < THRESHOLD
        overlay = Overlay(profile)
        overlay.show()
        assert overlay.isVisible() and len(overlay.bars) == 6
        assert overlay.windowFlags() & C.Qt.WindowType.WindowStaysOnTopHint
        overlay.update_score({f: 1.0 for f in CORE})
        app.processEvents()
        Path(sys.argv[2]).write_text('Keythm GUI, hooks import, scoring, threshold and overlay: OK', encoding='utf-8')
        return 0
    return app.exec()


if __name__ == '__main__':
    raise SystemExit(main())
