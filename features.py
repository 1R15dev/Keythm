"""Raw keys are transient identities in RAM only. Persisted rows contain aggregates."""
import math
import sys
import threading
import time
from collections import defaultdict
from pathlib import Path
import numpy as np

# name: (display name, unit, modality, minimum observations per window)
FEATURES = {
 'typing_speed': ('타이핑 속도', '회/s', 'keyboard', 12),
 'hold_mean': ('키 누름 시간', 's', 'keyboard', 10),
 'hold_std': ('키 누름 편차', 's', 'keyboard', 10),
 'interval_mean': ('키 입력 간격', 's', 'keyboard', 10),
 'rhythm': ('타이핑 리듬 CV', '', 'keyboard', 10),
 'pause_rate': ('휴식 빈도', '회/min', 'keyboard', 10),
 'pause_mean': ('평균 휴식 시간', 's', 'keyboard', 2),
 'speed_change': ('타이핑 속도 변화', '회/s', 'keyboard', 12),
 'burst_length': ('연속 입력 길이', '회', 'keyboard', 12),
 'mouse_speed': ('마우스 속도', 'px/s', 'mouse', 15),
 'mouse_accel': ('마우스 가속도', 'px/s²', 'mouse', 12),
 'direction_change': ('이동 방향 변화', 'rad', 'mouse', 12),
 'straightness': ('이동 경로 직선성', '', 'mouse', 15),
 'distance': ('마우스 이동 거리', 'px', 'mouse', 15),
 'click_interval': ('클릭 간격', 's', 'click', 3),
 'double_click': ('더블클릭 간격', 's', 'click', 2),
 'move_to_click': ('이동 후 클릭 시간', 's', 'click', 3),
 'scroll_speed': ('스크롤 속도', '단위/s', 'scroll', 3),
 'scroll_rhythm': ('스크롤 간격', 's', 'scroll', 3),
}

class Aggregator:
    def __init__(self):
        self.lock = threading.Lock()
        self.down = {}
        self.reset()

    def reset(self):
        self.start = time.monotonic()
        self.values = defaultdict(list)
        self.counts = {'keyboard': 0, 'mouse': 0, 'click': 0, 'scroll': 0}
        self.last_key = self.last_move = self.last_click = self.last_scroll = None
        self.last_pos = self.first_pos = None
        self.last_speed = self.last_angle = None
        self.burst = self.key_count = 0
        self.key_times = []

    def press(self, key, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            if key in self.down:  # ignore OS repeat
                return
            self.down[key] = t
            self.counts['keyboard'] += 1
            self.key_count += 1
            self.key_times.append(t)
            if self.last_key is not None:
                gap = t - self.last_key
                self.values['interval'].append(gap)
                if gap > 2:
                    self.values['pause'].append(gap)
                    self.values['burst'].append(self.burst)
                    self.burst = 0
            self.burst += 1
            self.last_key = t

    def release(self, key, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            start = self.down.pop(key, None)
            if start is not None and 0 <= t-start < 5:
                self.values['hold'].append(t-start)

    def move(self, x, y, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            if self.last_move is not None and t-self.last_move < .016:
                return  # cap mouse sampling near 60 Hz
            self.counts['mouse'] += 1
            if self.first_pos is None:
                self.first_pos = (x, y)
            if self.last_pos is not None:
                dx, dy = x-self.last_pos[0], y-self.last_pos[1]
                dt = max(t-self.last_move, .001)
                distance = math.hypot(dx, dy)
                speed = distance/dt
                angle = math.atan2(dy, dx)
                self.values['distance'].append(distance)
                self.values['speed'].append(speed)
                if self.last_speed is not None:
                    self.values['accel'].append(abs(speed-self.last_speed)/dt)
                if self.last_angle is not None and distance:
                    self.values['angle'].append(abs((angle-self.last_angle+math.pi) % (2*math.pi)-math.pi))
                self.last_speed, self.last_angle = speed, angle
            self.last_pos, self.last_move = (x, y), t

    def click(self, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            self.counts['click'] += 1
            if self.last_click is not None:
                gap = t-self.last_click
                self.values['click'].append(gap)
                if .03 < gap <= .5:
                    self.values['double'].append(gap)
            if self.last_move is not None:
                self.values['move_click'].append(t-self.last_move)
            self.last_click = t

    def scroll(self, dy, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            self.counts['scroll'] += 1
            self.values['scroll_amount'].append(abs(dy))
            if self.last_scroll is not None:
                self.values['scroll_gap'].append(t-self.last_scroll)
            self.last_scroll = t

    def flush(self, now=None):
        t = time.monotonic() if now is None else now
        with self.lock:
            dt = max(t-self.start, .001)
            v, result, support = self.values, {}, {}
            def put(name, source, fn=np.mean):
                support[name] = len(source)
                result[name] = float(fn(source)) if len(source) >= FEATURES[name][3] else None
            put('typing_speed', self.key_times, lambda a: len(a)/dt)
            put('hold_mean', v['hold']); put('hold_std', v['hold'], np.std)
            put('interval_mean', v['interval'])
            put('rhythm', v['interval'], lambda a: np.std(a)/max(np.mean(a), .001))
            put('pause_rate', v['interval'], lambda a: sum(x>2 for x in a)*60/dt)
            put('pause_mean', v['pause'])
            put('speed_change', self.key_times, lambda a: abs(sum(x<self.start+dt/2 for x in a)-sum(x>=self.start+dt/2 for x in a))/(dt/2))
            put('burst_length', self.key_times, lambda a: np.mean(v['burst']+[self.burst]))
            put('mouse_speed', v['speed']); put('mouse_accel', v['accel'])
            put('direction_change', v['angle'])
            put('distance', v['distance'], np.sum)
            net = math.dist(self.first_pos, self.last_pos) if self.first_pos else 0
            put('straightness', v['distance'], lambda a: net/max(sum(a), .001))
            put('click_interval', v['click']); put('double_click', v['double'])
            put('move_to_click', v['move_click'])
            put('scroll_speed', v['scroll_amount'], lambda a: sum(a)/dt)
            put('scroll_rhythm', v['scroll_gap'])
            counts = self.counts.copy()
            self.reset()
            self.down.clear()  # never retain a key identity beyond a window
            return result, support, counts

def macos_input_permission_error():
    """Check existing listen-only access without requesting or changing it."""
    if sys.platform != 'darwin':
        return None
    from Quartz import CGPreflightListenEventAccess
    if CGPreflightListenEventAccess():
        return None
    python_app = Path(sys.base_prefix) / 'Resources' / 'Python.app'
    target = str(python_app.resolve()) if python_app.exists() else sys.executable
    return (
        '키보드·마우스를 수집하려면 입력 모니터링 권한이 필요합니다.\n\n'
        '시스템 설정 → 개인정보 보호 및 보안 → 입력 모니터링에서 '
        '실행한 앱(Python, Terminal 또는 VS Code)을 허용해 주세요.\n'
        'Python이 목록에 없다면 + 버튼으로 아래 항목을 추가할 수 있습니다.\n'
        f'{target}\n\n'
        '허용한 뒤 해당 앱과 Keythm을 종료하고 다시 실행해 주세요.\n'
        'Keythm은 권한을 자동으로 변경하지 않습니다.'
    )


def _keyboard_listener(keyboard, **callbacks):
    if sys.platform != 'darwin':
        return keyboard.Listener(**callbacks)
    if threading.current_thread() is not threading.main_thread():
        raise RuntimeError('macOS 입력 수집은 메인 스레드에서 시작해야 합니다.')

    # pynput 1.8.1 loads the keyboard layout inside its listener thread.
    # On macOS 26, HIToolbox can terminate the process for this with SIGTRAP.
    # Take the layout snapshot on the GUI thread, after collection consent.
    # keycode_context copies the native layout into Python bytes, so no
    # borrowed native input-source pointer is handed to the worker thread.
    from pynput._util.darwin import ListenerMixin, keycode_context
    with keycode_context() as layout_context:
        pass

    class MainThreadLayoutListener(keyboard.Listener):
        def _run(self):
            self._context = layout_context
            try:
                # Keep pynput's event tap, callbacks and stop behaviour,
                # bypassing only Listener._run's background layout lookup.
                # This adapter uses internals of the pinned pynput version.
                ListenerMixin._run(self)
            finally:
                self._context = None

    return MainThreadLayoutListener(**callbacks)


class Collector:
    def __init__(self, aggregator):
        self.aggregator = aggregator
        self.listeners = []

    def start(self):
        self.stop()
        issue = macos_input_permission_error()
        if issue:
            raise PermissionError(issue)
        from pynput import keyboard, mouse
        a = self.aggregator
        # pynput 1.8 Windows includes an `injected` argument. Never allow it
        # to be mistaken for our optional deterministic-test timestamp.
        self.listeners = [_keyboard_listener(keyboard, on_press=lambda key,injected=False:a.press(key),
                                             on_release=lambda key,injected=False:a.release(key)),
            mouse.Listener(on_move=lambda x,y,injected=False:a.move(x,y),
                           on_click=lambda x,y,b,p,injected=False:a.click() if p else None,
                           on_scroll=lambda x,y,dx,dy,injected=False:a.scroll(dy))]
        try:
            for listener in self.listeners:
                listener.start()
                listener.wait()
        except Exception:
            self.stop()
            raise

    def stop(self):
        for listener in self.listeners:
            listener.stop()
        self.listeners = []
        with self.aggregator.lock:
            self.aggregator.down.clear()
            self.aggregator.reset()
