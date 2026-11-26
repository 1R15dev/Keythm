import json
import os
import sys
from pathlib import Path

import numpy as np
from PySide6 import QtCore as C, QtWidgets as W

from features import Aggregator, Collector, FEATURES, macos_input_permission_error
from appearance import Appearance, configure_font, styles_for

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


STYLE = styles_for('dark')


def text(value, kind=None):
    label = W.QLabel(value)
    label.setWordWrap(True)
    if kind:
        label.setObjectName(kind)
    return label


class ConsentDialog(W.QDialog):
    def __init__(self, parent, purpose):
        super().__init__(parent, C.Qt.WindowType.Dialog | C.Qt.WindowType.FramelessWindowHint
                         | C.Qt.WindowType.NoDropShadowWindowHint)
        self.setObjectName('consentDialog')
        self.setWindowTitle(f'{purpose} · 입력 수집 동의')
        # On macOS, window-modal dialogs become native sheets with system corners.
        self.setWindowModality(C.Qt.WindowModality.ApplicationModal)
        self.setAttribute(C.Qt.WidgetAttribute.WA_TranslucentBackground)
        self.setFixedWidth(420)

        card = W.QFrame(self)
        card.setObjectName('consentCard')
        outer = W.QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.addWidget(card)
        content = W.QVBoxLayout(card)
        content.setContentsMargins(24, 24, 24, 24)
        content.setSpacing(0)

        title = text('입력 수집에 동의할까요?', 'consentTitle')
        title.setMinimumHeight(28)
        title.setFocusPolicy(C.Qt.FocusPolicy.ClickFocus)
        content.addWidget(title)
        content.addSpacing(10)
        for line in ('동의하면 키보드와 마우스의 행동 통계를 수집해요.',
                     '입력한 글자는 저장하지 않아요.'):
            detail = text(line, 'consentDetail')
            detail.setFixedHeight(22)
            content.addWidget(detail)

        content.addSpacing(26)
        actions = W.QHBoxLayout()
        actions.setSpacing(10)
        actions.addStretch()
        decline = self.decline_button = W.QPushButton('동의 안 함')
        decline.setObjectName('consentDecline')
        decline.setFixedSize(104, 40)
        decline.clicked.connect(self.reject)
        accept = self.accept_button = W.QPushButton('동의하고 시작')
        accept.setObjectName('consentAccept')
        accept.setFixedSize(126, 40)
        accept.clicked.connect(self.accept)
        actions.addWidget(decline)
        actions.addWidget(accept)
        content.addLayout(actions)
        decline.setDefault(True)
        title.setFocus()

    def focusNextPrevChild(self, forward):
        first, second = self.decline_button, self.accept_button
        if not forward:
            first, second = second, first
        target = second if self.focusWidget() is first else first
        reason = C.Qt.FocusReason.TabFocusReason if forward else C.Qt.FocusReason.BacktabFocusReason
        target.setFocus(reason)
        return True


class PracticePad(W.QFrame):
    """A focus target for practice. Never retains key codes or typed text."""
    def __init__(self):
        super().__init__()
        self.setObjectName('practicePad')
        self.setFocusPolicy(C.Qt.FocusPolicy.StrongFocus)
        self.setAccessibleName('키보드 입력 연습 공간')
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(16, 0, 16, 0)
        layout.setSpacing(16)
        self.title = text('입력 연습 공간', 'sectionTitle')
        self.description = text('학습을 시작하면 여기를 클릭하고 타이핑해 보세요.', 'hint')
        layout.addStretch()
        for label in (self.title, self.description):
            label.setAlignment(C.Qt.AlignmentFlag.AlignCenter)
            label.setAttribute(C.Qt.WidgetAttribute.WA_TransparentForMouseEvents)
            layout.addWidget(label)
        layout.addStretch()
        self.setFixedHeight(105)

    def mousePressEvent(self, event):
        self.setFocus()
        event.accept()

    def keyPressEvent(self, event):
        event.accept()


class Overlay(W.QWidget):
    closed = C.Signal()

    def __init__(self, profile):
        super().__init__(None, C.Qt.WindowType.Tool | C.Qt.WindowType.WindowStaysOnTopHint)
        self.profile = profile
        self.setWindowTitle('Keythm · 실시간 비교')
        self.setMinimumWidth(430)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(22, 20, 22, 20)
        layout.setSpacing(12)
        layout.addWidget(text('내 패턴과의 일치도', 'sectionTitle'))
        self.score = text('—', 'score')
        layout.addWidget(self.score)
        self.state = text('', 'hint')
        layout.addWidget(self.state)
        layout.addWidget(text(f'비교 기준 {THRESHOLD}% 이상 · 신원 인증을 대신하지 않아요.', 'detail'))
        layout.addSpacing(8)
        layout.addWidget(text('비교에 반영한 특징', 'sectionTitle'))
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
        stop = W.QPushButton('비교 종료'); stop.clicked.connect(self.close)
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
        self.score.setText('—' if score is None else f'{score:.1f}%')
        if score is None:
            self.state.setText('입력 대기 중 · 키보드와 마우스를 함께 사용해 주세요.\n막대는 학습한 기본 반영 비율이에요.')
        else:
            verdict = '내 패턴과 비슷해요.' if score >= THRESHOLD else '내 패턴과 차이가 있어요.'
            self.state.setText(f'{verdict}\n막대는 이번 비교에 적용한 반영 비율이에요.')

    def closeEvent(self, event):
        self.closed.emit()
        super().closeEvent(event)


class Keythm(W.QWidget):
    def __init__(self, model_file):
        super().__init__()
        self.setWindowTitle('Keythm')
        self.setMinimumSize(800, 620)
        self.resize(940, 660)
        self.model_file = Path(model_file)
        self.appearance = Appearance(self.model_file.with_name('settings.json'), self)
        self.profile = self.load_profile()
        self.aggregator = Aggregator()
        self.collector = Collector(self.aggregator)
        self.mode = None
        self.overlay = None
        self.samples = {}
        self.observed_counts = {'keyboard': 0, 'mouse': 0, 'click': 0, 'scroll': 0}
        self.timer = C.QTimer(self)
        self.timer.setInterval(WINDOW_MS)
        self.timer.timeout.connect(self.tick)
        self.live_timer = C.QTimer(self)
        self.live_timer.setInterval(300)
        self.live_timer.timeout.connect(self.update_activity)
        layout = W.QVBoxLayout(self)
        layout.setContentsMargins(28, 22, 28, 20)
        layout.setSpacing(18)
        header = W.QHBoxLayout()
        header.setSpacing(8)
        header.addWidget(text('Keythm', 'brand'))
        header.addStretch()
        self.collection_state = text('수집 꺼짐', 'collectionState')
        header.addWidget(self.collection_state)
        self.theme_group = W.QButtonGroup(self)
        self.light_button = W.QPushButton('라이트')
        self.dark_button = W.QPushButton('다크')
        for button, theme in ((self.light_button, 'light'), (self.dark_button, 'dark')):
            button.setObjectName('themeButton')
            button.setFixedSize(62, 30)
            button.setCheckable(True)
            button.setAccessibleName(f'{button.text()} 모드')
            self.theme_group.addButton(button)
            button.clicked.connect(lambda checked=False, value=theme: self.appearance.set_theme(value))
            header.addWidget(button)
        self.appearance.changed.connect(self.sync_appearance)
        self.sync_appearance(self.appearance.theme)
        layout.addLayout(header)
        divider = W.QFrame(); divider.setObjectName('divider'); divider.setFixedHeight(1)
        layout.addWidget(divider)
        self.headline = text('', 'heading')
        layout.addWidget(self.headline)
        self.status = text('', 'hint')
        layout.addWidget(self.status)
        self.permission_panel = W.QWidget()
        permission_row = W.QHBoxLayout(self.permission_panel)
        permission_row.setContentsMargins(0, 0, 0, 0)
        self.permission_hint = text('', 'hint')
        permission_row.addWidget(self.permission_hint, 1)
        self.permission_button = W.QPushButton('설정 방법 보기')
        self.permission_button.setObjectName('helpButton')
        self.permission_button.clicked.connect(self.show_permission_help)
        permission_row.addWidget(self.permission_button)
        layout.addWidget(self.permission_panel)
        body = W.QHBoxLayout()
        body.setSpacing(28)
        training = W.QVBoxLayout()
        training.setSpacing(15)
        section_row = W.QHBoxLayout()
        section_row.addWidget(text('내 패턴 학습', 'sectionTitle'))
        section_row.addStretch()
        self.learning_state = text('시작 전', 'detail')
        section_row.addWidget(self.learning_state)
        training.addLayout(section_row)
        self.keyboard_progress, self.keyboard_value = self.add_progress(training, '키보드', 4,
            '타이핑 속도 · 키 누름 시간 · 입력 간격')
        self.mouse_progress, self.mouse_value = self.add_progress(training, '마우스', 3,
            '이동 속도 · 방향 변화 · 경로의 직선성')
        self.practice_pad = PracticePad()
        training.addWidget(self.practice_pad)
        self.activity_label = text('6초마다 분석하고, 필요한 입력이 모이면 완료해요.', 'detail')
        training.addWidget(self.activity_label)
        self.learn_button = W.QPushButton('학습 시작')
        self.learn_button.setObjectName('primaryButton')
        self.learn_button.setFixedHeight(40)
        self.learn_button.clicked.connect(self.toggle_learning)
        training.addWidget(self.learn_button)
        training.addStretch()
        body.addLayout(training, 3)
        summary = W.QFrame(); summary.setObjectName('summaryPanel'); summary.setMinimumWidth(250)
        summary_layout = W.QVBoxLayout(summary)
        summary_layout.setContentsMargins(20, 20, 20, 20)
        summary_layout.setSpacing(13)
        summary_layout.addWidget(text('준비 상태', 'sectionTitle'))
        self.permission_state = self.add_status_row(summary_layout, '입력 모니터링')
        self.profile_state = self.add_status_row(summary_layout, '내 패턴')
        divider = W.QFrame(); divider.setObjectName('divider'); divider.setFixedHeight(1)
        summary_layout.addWidget(divider)
        summary_layout.addWidget(text('실시간 비교', 'sectionTitle'))
        self.comparison_score = text('—', 'score')
        summary_layout.addWidget(self.comparison_score)
        self.comparison_info = text('', 'hint')
        summary_layout.addWidget(self.comparison_info)
        summary_layout.addStretch()
        self.play_button = W.QPushButton('실시간 비교 시작')
        self.play_button.setObjectName('compareButton')
        self.play_button.setFixedHeight(40)
        self.play_button.clicked.connect(self.toggle_simulation)
        summary_layout.addWidget(self.play_button)
        summary_layout.addWidget(text(f'비교 기준 {THRESHOLD}% 이상\n신원 인증을 대신하지 않아요.', 'detail'))
        body.addWidget(summary, 2)
        layout.addLayout(body, 1)
        self.appearance_notice = text('', 'detail')
        self.appearance_notice.hide()
        self.appearance.save_failed.connect(self.show_appearance_notice)
        layout.addWidget(self.appearance_notice)
        layout.addWidget(text('입력한 글자는 저장하지 않아요. 수집은 동의 후 시작하고 언제든 중지할 수 있어요.', 'detail'))
        self.idle()

    @staticmethod
    def add_progress(layout, name, maximum, description):
        group = W.QVBoxLayout()
        group.setSpacing(9)
        row = W.QHBoxLayout()
        row.addWidget(text(name))
        row.addStretch()
        value = text(f'0 / {maximum} 구간', 'detail')
        row.addWidget(value)
        group.addLayout(row)
        progress = W.QProgressBar()
        progress.setRange(0, maximum)
        progress.setValue(0)
        progress.setTextVisible(False)
        progress.setFixedHeight(7)
        progress.setAccessibleName(f'{name} 학습 진행')
        group.addWidget(progress)
        group.addWidget(text(description, 'detail'))
        layout.addLayout(group)
        return progress, value

    @staticmethod
    def add_status_row(layout, name):
        row = W.QHBoxLayout()
        row.addWidget(text(name, 'detail'))
        row.addStretch()
        value = text('', 'detail')
        row.addWidget(value)
        layout.addLayout(row)
        return value

    def sync_appearance(self, theme):
        self.light_button.setChecked(theme == 'light')
        self.dark_button.setChecked(theme == 'dark')
        if hasattr(self, 'appearance_notice'):
            self.appearance_notice.hide()

    def show_appearance_notice(self, message):
        self.appearance_notice.setText(message)
        self.appearance_notice.show()

    def show_permission_help(self):
        issue = self.refresh_permissions()
        W.QMessageBox.information(self, '입력 모니터링 설정', issue or '입력 모니터링이 허용돼 있어요.')

    def set_progress(self, keys, mouse):
        self.keyboard_progress.setValue(min(keys, 4))
        self.mouse_progress.setValue(min(mouse, 3))
        self.keyboard_value.setText(f'{min(keys, 4)} / 4 구간')
        self.mouse_value.setText(f'{min(mouse, 3)} / 3 구간')

    def update_activity(self):
        if self.mode is None:
            return
        with self.aggregator.lock:
            counts = {name: self.observed_counts[name] + amount
                      for name, amount in self.aggregator.counts.items()}
        self.activity_label.setText(f'키 입력 {counts["keyboard"]}회 · 마우스 이동 {counts["mouse"]}회 · 6초마다 분석')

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
        self.learn_button.setText('다시 학습' if self.profile else '학습 시작')
        self.learn_button.setEnabled(True)
        self.play_button.setText('실시간 비교 시작')
        self.play_button.setEnabled(bool(self.profile))
        self.headline.setText('내 입력 패턴' if self.profile else '내 패턴부터 만들어 볼까요?')
        self.status.setText('학습이 완료됐어요. 지금의 입력과 비교할 수 있어요.' if self.profile else
                            '평소의 타이핑과 마우스 움직임을 배워요. 클릭과 스크롤은 선택이에요.')
        self.collection_state.setText('수집 꺼짐')
        self.learning_state.setText('학습 완료' if self.profile else '시작 전')
        self.profile_state.setText('저장됨' if self.profile else '학습 전')
        self.set_progress(4 if self.profile else 0, 3 if self.profile else 0)
        self.practice_pad.setEnabled(False)
        self.practice_pad.title.setText('내 패턴 학습 완료' if self.profile else '입력 연습 공간')
        self.practice_pad.description.setText('다시 학습하면 새 패턴을 만들어요.' if self.profile else
                                              '학습을 시작하면 여기를 클릭하고 타이핑해 보세요.')
        self.activity_label.setText('6초마다 분석하고, 필요한 입력이 모이면 완료해요.')
        self.comparison_score.setText('—')
        self.comparison_info.setText('비교를 시작하면 일치도가 표시돼요.' if self.profile else
                                     '내 패턴을 학습하면 현재 입력과 비교할 수 있어요.')
        self.refresh_permissions()

    def refresh_permissions(self):
        issue = macos_input_permission_error()
        self.permission_hint.setText(
            '입력 모니터링 권한이 필요해요. 설정 방법을 확인해 주세요.'
            if issue else '')
        self.permission_panel.setVisible(bool(issue))
        self.permission_state.setText('확인 필요' if issue else '허용됨')
        return issue

    def begin(self, mode):
        issue = self.refresh_permissions()
        if issue:
            self.status.setText('입력 수집 권한 필요 · 아직 수집을 시작하지 않았습니다.')
            W.QMessageBox.warning(self, '입력 수집 권한 필요', issue)
            return False
        description = '내 패턴 학습' if mode == 'learn' else '실시간 비교'
        consent = ConsentDialog(self, description)
        answer = consent.exec()
        consent.deleteLater()
        if answer != W.QDialog.DialogCode.Accepted:
            return False
        try:
            self.collector.start()
        except Exception as error:
            self.status.setText('입력 수집을 시작할 수 없습니다.')
            W.QMessageBox.warning(self, '수집을 시작할 수 없습니다', str(error))
            return False
        self.mode = mode
        self.observed_counts = {name: 0 for name in self.observed_counts}
        self.collection_state.setText('학습 중' if mode == 'learn' else '비교 중')
        self.timer.start()
        self.live_timer.start()
        return True

    def toggle_learning(self):
        if self.mode == 'learn':
            self.stop()
        elif self.begin('learn'):
            self.samples = {feature: [] for feature in CORE.keys() | OPTIONAL}
            self.headline.setText('패턴 학습 중')
            self.learn_button.setText('학습 중지')
            self.play_button.setEnabled(False)
            self.learning_state.setText('학습 진행 중')
            self.profile_state.setText('학습 중')
            self.practice_pad.setEnabled(True)
            self.practice_pad.title.setText('여기를 클릭하고 타이핑해 보세요.')
            self.practice_pad.description.setText('입력한 글자는 표시하거나 저장하지 않아요.')
            self.comparison_info.setText('학습이 끝나면 실시간 비교를 시작할 수 있어요.')
            self.update_activity()
            self.update_progress()

    def update_progress(self):
        keys = min(len(self.samples[f]) for f in CORE if FEATURES[f][2] == 'keyboard')
        mouse = min(len(self.samples[f]) for f in CORE if FEATURES[f][2] == 'mouse')
        self.set_progress(keys, mouse)
        self.status.setText('키보드와 마우스를 함께 사용해 주세요. 충분한 입력이 모이면 자동으로 완료해요.')

    def toggle_simulation(self):
        if self.overlay is not None:
            self.overlay.close()
        elif self.profile and self.begin('play'):
            self.overlay = Overlay(self.profile)
            self.overlay.closed.connect(self.stop)
            self.overlay.show()
            screen = self.screen().availableGeometry()
            self.overlay.move(screen.right() - self.overlay.width() - 18, screen.top() + 18)
            self.headline.setText('실시간 비교')
            self.status.setText('키보드와 마우스를 사용하면 6초마다 결과가 갱신돼요. 작은 창에서도 볼 수 있어요.')
            self.comparison_info.setText('입력 대기 중 · 키보드와 마우스를 함께 사용해 주세요.')
            self.learn_button.setEnabled(False)
            self.play_button.setText('비교 중지')

    def tick(self):
        if any(not listener.is_alive() for listener in self.collector.listeners):
            if self.overlay:
                self.overlay.close()
            else:
                self.stop()
            self.status.setText('입력 수집이 중단되었습니다. 다시 시작해 주세요.')
            return
        values, _, counts = self.aggregator.flush()
        for name, amount in counts.items():
            self.observed_counts[name] += amount
        self.update_activity()
        if self.mode == 'play':
            self.overlay.update_score(values)
            score, _, _ = evaluate(self.profile, values)
            self.comparison_score.setText('—' if score is None else f'{score:.1f}%')
            self.comparison_info.setText('키보드와 마우스 입력을 기다리고 있어요.' if score is None else
                                         '내 패턴과 비슷해요.' if score >= THRESHOLD else '내 패턴과 차이가 있어요.')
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
        self.live_timer.stop()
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
    configure_font(app)
    app.setStyleSheet(STYLE)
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
