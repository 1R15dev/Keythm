import './style.css';
import morphdom from 'morphdom';
import type { AppState } from '../shared/api';
import { THRESHOLD } from '../domain/scoring';
import { chartSegments, historySummary } from './history';

const root = document.querySelector<HTMLDivElement>('#app')!;
const modal = document.querySelector<HTMLDialogElement>('#modal')!;
root.addEventListener('pointerdown', event => {
  if (event.target instanceof HTMLSelectElement && event.target.id === 'range') event.target.dataset.pointerFocus = 'true';
}, true);
function clearRangePointerFocus(event: Event) {
  if (event.target instanceof HTMLSelectElement && event.target.id === 'range') delete event.target.dataset.pointerFocus;
}
root.addEventListener('keydown', clearRangePointerFocus, true);
root.addEventListener('focusout', clearRangePointerFocus, true);
const api = window.keythm;
const compact = new URLSearchParams(location.search).get('view') === 'compact';
document.body.classList.toggle('compact', compact);
let state: AppState;
let range = 5;
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]!));
const percentage = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
const number = (value: number) => value.toLocaleString('ko-KR', {maximumFractionDigits: value < 1 ? 3 : 1});
const date = (value: string | null) => value ? new Date(value).toLocaleString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'}) : '기록 없음 · 이전 버전에서 가져온 패턴';
const clock = (at: number) => new Date(at).toLocaleTimeString('ko-KR', {hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit'});
function progress(label: string, amount: number, maximum: number, description: string) {
  return `<div class="progress-group"><div class="row"><span>${label}</span><span class="muted">${amount} / ${maximum} 구간</span></div>
    <progress aria-label="${label} 학습 진행률" value="${amount}" max="${maximum}"></progress><p class="small muted">${description}</p></div>`;
}
function chart() {
  const end = state.history.at(-1)?.at ?? Date.now();
  const from = Math.max(end - range * 60000, state.history[0]?.at ?? end - 60000);
  const to = Math.max(end, from + 6000);
  const points = state.history.filter(point => point.at >= from);
  const summary = historySummary(points);
  const segments = chartSegments(points, from, to, 840, 150);
  const lines = segments.map(segment => `<polyline points="${segment.map(p => p.join(',')).join(' ')}"/>`).join('');
  const dots = segments.flatMap(segment => segment.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${segment.length === 1 ? 3 : 2}"/>`)).join('');
  const empty = points.length === 0;
  return `<section class="chart-section" aria-labelledby="chart-title">
    <div class="section-heading"><div><h2 id="chart-title">일치도 변화</h2><p class="muted small">현재 비교의 최근 기록 · 앱을 종료하면 사라져요.</p></div>
    <label class="range"><span class="sr-only">그래프 표시 범위</span><select id="range" aria-label="그래프 표시 범위">${[1,5,15,30].map(n => `<option value="${n}" ${n === range ? 'selected' : ''}>최근 ${n}분</option>`).join('')}</select></label></div>
    <div class="chart-wrap ${empty ? 'is-empty' : ''}"><svg role="img" aria-label="일치도 변화 그래프. ${summary.valid}개 비교 구간, ${summary.missing}개 입력 대기 구간." viewBox="0 0 900 205">
      <g class="chart-grid" transform="translate(38 12)">${[0,50,100].map(n => `<line x1="0" x2="840" y1="${150 * (1 - n / 100)}" y2="${150 * (1 - n / 100)}"/><text x="-8" y="${150 * (1 - n / 100) + 4}" text-anchor="end">${n}</text>`).join('')}
      <line class="threshold" x1="0" x2="840" y1="37.5" y2="37.5"/>
      <g class="chart-data">${lines}${dots}</g>
      <text x="0" y="178">${empty ? '' : clock(from)}</text><text x="840" y="178" text-anchor="end">${empty ? '' : clock(to)}</text></g></svg>
      ${empty ? '<p class="chart-empty">실시간 비교를 시작하면 점수의 변화가 여기에 쌓여요.</p>' : ''}</div>
    <div class="chart-footer"><p class="small muted" data-testid="chart-summary">${summary.valid ? `평균 ${percentage(summary.mean)} · 최저 ${percentage(summary.min)} · 최고 ${percentage(summary.max)}` : '아직 비교할 점수가 없어요.'}</p>
    <p class="small muted">점선: 비교 기준 ${THRESHOLD}% · 입력 부족 구간은 선을 끊어 표시해요.</p></div>
    ${points.length ? `<details class="text-history"><summary>숫자로 보기 · ${summary.valid}개 비교 / ${summary.missing}개 대기</summary><ol>${points.slice(-30).map(p => `<li><time>${clock(p.at)}</time><span>${p.score === null ? '입력 부족 · 비교 대기' : percentage(p.score)}</span></li>`).join('')}</ol><p class="small muted">선택 범위의 최근 30개 구간을 표시해요.</p></details>` : ''}
  </section>`;
}
function explanations() {
  if (!state.result) return '';
  return `<section class="explanations" aria-labelledby="explanation-title"><h2 id="explanation-title">이번 결과를 읽는 법</h2>
    <p class="muted">${escape(state.result.summary)}</p><ul class="feature-list">${state.result.details.map(detail => {
      const description = detail.actual === null ? '입력 부족 · 이번 점수에 반영하지 않았어요.'
        : `현재 ${number(detail.actual)} ${detail.unit} / 학습 ${number(detail.baseline)} ${detail.unit}`;
      const verdict = detail.similarity === null ? '대기 중' : detail.similarity >= THRESHOLD ? '비슷함' : detail.direction === 'higher' ? '학습 때보다 높음' : '학습 때보다 낮음';
      return `<li data-testid="feature-row"><div><strong>${detail.label}</strong><p class="small muted">${escape(description)}</p></div>
        <div class="feature-result"><span>${verdict}</span><p class="small muted">${detail.similarity === null ? '—' : `특징 일치도 ${percentage(detail.similarity)} · ${state.result!.score === null ? '종합 비교 대기' : `반영 ${(detail.contribution * 100).toFixed(0)}%`}`}</p></div></li>`;
    }).join('')}</ul><p class="small muted">특징 일치도는 항목별 비슷한 정도예요. 반영 비율은 종합 점수를 계산할 때의 비중이에요.</p></section>`;
}
function protectionStatus() {
  const protection = state.protection;
  const label = protection.status === 'challenge' ? '본인 확인 필요'
    : protection.authenticating ? '운영체제 본인 확인 중'
    : protection.status === 'locking' ? '화면 잠금 요청 중'
    : protection.status === 'locked' ? '화면 잠금 완료'
    : protection.status === 'error' ? '화면 잠금 실패 · 직접 잠가 주세요'
    : protection.enabled ? `보호 중 · 연속 차이 ${protection.lowStreak} / 3구간` : '보호 꺼짐';
  return `<p data-testid="protection-status" role="status">${label}${protection.deadline ? ` · 확인 기한 ${clock(protection.deadline)}` : ''}</p>`;
}
function protectionPanel() {
  const protection = state.protection;
  return `<section class="protection-section" aria-labelledby="protection-title"><div class="section-heading"><h2 id="protection-title">로그인 이후 지속 보호</h2>
    <button id="protect" class="soft-button" data-action="protect" ${!state.profile || state.mode !== 'idle' || protection.authenticating || protection.status === 'locking' || !protection.available ? 'disabled' : ''}>지속 보호 시작</button></div>
    ${protectionStatus()}<p class="small muted">${!protection.available ? '운영체제 본인 확인을 사용할 수 없어요. macOS 계정 암호 또는 Windows 11의 Windows Hello 설정을 확인해 주세요.' : '점수가 3구간 연속 75% 미만이면 본인 확인을 요청해요. 입력 부족은 판단을 보류해요.'}</p>
    <details><summary>보호 방식과 한계</summary><p class="small muted">본인 확인을 30초 안에 완료하지 않거나 취소하면 화면 잠금을 요청해요. 보호 중지·종료와 저장된 패턴 변경에도 본인 확인이 필요해요. 키보드만 또는 마우스만 사용해도 특징이 충분히 모이면 비교해요. 점수는 본인일 확률이 아니며 피로·사용 환경에 따라서도 달라질 수 있어요. 강제 종료를 막는 보안 제품은 아니에요. 화면 잠금·잠자기 후에는 보호를 직접 다시 켜 주세요.</p></details></section>`;
}
function render(next: AppState) {
  state = next;
  document.documentElement.dataset.theme = state.theme;
  const focused = (document.activeElement as HTMLElement | null)?.id;
  const active = state.mode !== 'idle';
  const training = state.mode === 'learn' || state.mode === 'saving';
  const comparing = state.mode === 'compare';
  const collection = training ? '학습 중' : comparing ? '비교 중' : state.mode === 'starting' ? '수집 준비 중' : '수집 꺼짐';
  const title = training ? '내 패턴을 알아가는 중이에요.' : comparing ? '지금의 입력은 얼마나 비슷할까요?' : state.profile ? '내 입력 패턴' : '내 패턴부터 만들어 볼까요?';
  const score = state.result?.score ?? null;
  const compareButton = `<button id="compare" class="soft-button" data-action="compare" ${!state.profile || (active && !comparing) || state.protection.authenticating || state.protection.status === 'locking' ? 'disabled' : ''}>${comparing ? state.protection.enabled ? '보호 중지' : '비교 중지' : '실시간 비교 시작'}</button>`;
  const scoreBlock = `<div class="score-group"><span class="muted small">${!comparing && state.result ? '마지막 비교 결과' : '내 패턴과의 일치도'}</span><div class="score" data-testid="score">${percentage(score)}</div>
    <p class="result-description">${state.result ? escape(state.result.summary) : comparing ? '키보드나 마우스의 충분한 입력을 기다리고 있어요.' : '비교를 시작하면 일치도가 표시돼요.'}</p>${state.result?.basis ? `<p class="small muted" data-testid="comparison-basis">비교에 사용한 입력: ${{keyboard: '키보드', mouse: '마우스', combined: '키보드와 마우스'}[state.result.basis]}</p>` : ''}</div>`;
  const markup = `<div class="shell"><header><a class="brand" href="#" aria-label="Keythm 홈">Keythm</a>
    <div class="header-controls"><span class="collection" data-testid="collection-state">${collection}</span>
    <div class="theme-controls" role="group" aria-label="화면 모드"><button id="light" data-action="light" aria-label="라이트 모드" aria-pressed="${state.theme === 'light'}">라이트</button><button id="dark" data-action="dark" aria-label="다크 모드" aria-pressed="${state.theme === 'dark'}">다크</button></div></div></header>
    <main>${compact ? `<h1 class="compact-title">실시간 비교</h1>${scoreBlock}${protectionStatus()}${compareButton}${state.notice ? `<p class="notice" data-testid="notice" role="status">${escape(state.notice)}</p>` : ''}<p class="small muted disclaimer">비교 기준 ${THRESHOLD}% · 점수는 본인일 확률이 아니에요.</p><div class="compact-detail">${explanations()}</div>` : `
      <div class="intro"><h1>${title}</h1><p class="muted">${training ? '키보드와 마우스를 함께 사용해 주세요. 필요한 입력이 모이면 자동으로 완료해요.' : '키보드와 마우스 사용 패턴을 학습하고 현재 입력과 비교해요.'}</p></div>
      ${protectionPanel()}
      <div class="dashboard"><section class="training" aria-labelledby="training-title"><div class="section-heading"><h2 id="training-title">내 패턴 학습</h2><span class="small muted">${training ? '학습 진행 중' : state.profile ? '학습 완료' : '시작 전'}</span></div>
        ${progress('키보드', training ? state.progress.keyboard : state.profile ? 4 : 0, 4, '타이핑 속도 · 키 누름 시간 · 입력 간격')}
        ${progress('마우스', training ? state.progress.mouse : state.profile ? 3 : 0, 3, '이동 속도 · 방향 변화 · 경로의 직선성')}
        <div id="practice" class="practice ${training ? 'enabled' : ''}" tabindex="${training ? '0' : '-1'}" role="group" aria-label="키보드 입력 연습 공간" aria-disabled="${!training}"><strong>${training ? '여기를 클릭하고 타이핑해 보세요.' : '입력 연습 공간'}</strong><p class="muted small">${training ? '글자를 표시하거나 저장하지 않아요.' : '학습을 시작하면 사용할 수 있어요.'}</p></div>
        <p class="activity small muted">${active ? `키 입력 ${state.counts.keyboard}회 · 마우스 이동 ${state.counts.mouse}회` : '6초마다 분석하고, 필요한 입력이 모이면 완료해요.'}</p>
        <button id="learn" data-action="learn" class="primary" ${(active && !training) || state.mode === 'saving' || state.protection.authenticating || state.protection.status === 'locking' ? 'disabled' : ''}>${state.mode === 'saving' ? '학습 저장 중' : training ? '학습 중지' : state.profile ? '다시 학습' : '학습 시작'}</button>
      </section><aside class="summary-panel"><h2>준비 상태</h2><div class="status-row"><span class="muted">입력 수집 권한</span><button id="permissions" class="text-button" data-action="permission">${state.permission.allowed ? '확인됨' : '확인 필요'}</button></div>
        <div class="status-row"><span class="muted">내 패턴</span><span>${state.profile ? '저장됨' : '학습 전'}</span></div>
        ${state.profile ? `<p class="small muted" data-testid="trained-at">학습일 ${escape(date(state.profile.trainedAt))}</p>` : ''}
        <button id="manage" class="soft-button small-button manage" data-action="manage">학습 데이터 관리</button>
        <div class="summary-divider"></div>${scoreBlock}<div class="compare-actions">${compareButton}<button id="overlay" class="soft-button small-button" data-action="overlay" ${!state.profile ? 'disabled' : ''}>작은 창</button></div>
        <p class="small muted disclaimer">비교 기준 ${THRESHOLD}% 이상<br>신원 인증을 대신하지 않아요.</p>
      </aside></div>
      ${state.profileError ? `<p class="notice" role="status">${escape(state.profileError)}</p>` : ''}
      ${state.notice ? `<p class="notice" data-testid="notice" role="status">${escape(state.notice)}</p>` : '<p class="notice" data-testid="notice" hidden></p>'}
      ${chart()}${explanations()}
    `}</main><footer>입력한 글자는 저장하지 않아요. 수집은 동의 후 시작해요. 지속 보호 중에는 본인 확인 후 중지할 수 있어요.</footer></div>`;
  morphdom(root, `<div id="app">${markup}</div>`, {onBeforeElUpdated(from, to) {
    if (from instanceof HTMLDetailsElement && from.open) to.setAttribute('open', '');
    if (from.id === 'range' && document.activeElement === from) return false;
    return !from.isEqualNode(to);
  }});
  if (focused && document.activeElement?.id !== focused) document.getElementById(focused)?.focus({preventScroll: true});
}
root.addEventListener('keydown', event => {
  if ((event.target as HTMLElement).id === 'practice' && !['Tab', 'Escape'].includes(event.key)) {
    event.preventDefault();
  }
  });
let returnFocus: HTMLElement | null = null;
function dialog(content: string, onAction: (action: string) => void) {
  if (modal.open) modal.close();
  returnFocus = document.activeElement as HTMLElement | null;
  modal.innerHTML = content;
  modal.onclick = event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-dialog]');
    if (button) onAction(button.dataset.dialog!);
  };
  modal.showModal(); modal.querySelector<HTMLElement>('#modal-title')?.focus();
}
function closeDialog() { modal.close(); returnFocus?.focus(); }
modal.addEventListener('close', () => { returnFocus?.focus(); });
function consent(mode: 'learn' | 'compare') {
  dialog(`<h2 id="modal-title" tabindex="-1">입력 수집에 동의할까요?</h2><p>동의하면 키보드와 마우스의 행동 통계를 수집해요.</p><p>입력한 글자는 저장하지 않아요.</p>
    <div class="dialog-actions"><button data-dialog="cancel">동의 안 함</button><button class="primary" data-dialog="accept">동의하고 시작</button></div>`, action => {
      closeDialog(); if (action === 'accept') void perform(() => api.start(mode, true));
    });
}
function protectionConsent() {
  dialog('<h2 id="modal-title" tabindex="-1">지속 보호를 켤까요?</h2><p>동의하면 키보드·마우스 행동 통계를 수집하고 운영체제 본인 확인 후 보호를 시작해요. 입력한 글자는 저장하지 않아요.</p><p class="small muted">75% 미만이 3구간 연속 이어지면 다시 본인 확인을 요청해요. 30초 안에 완료하지 않거나 취소·실패하면 화면 잠금을 요청해요. macOS에서 시스템 이벤트 제어 권한이 필요할 수 있어요. 보호 중지·종료와 저장된 학습 정보 변경도 본인 확인이 필요해요. 보호는 다음 실행 시 자동으로 켜지지 않아요.</p><div class="dialog-actions"><button data-dialog="cancel">취소</button><button class="primary" data-dialog="accept">동의하고 보호 시작</button></div>', action => {
    closeDialog(); if (action === 'accept') void perform(() => api.protect(true));
  });
}
function manage() {
  dialog(`<h2 id="modal-title" tabindex="-1">학습 데이터 관리</h2><p>${state.profile ? `학습일 ${escape(date(state.profile.trainedAt))}` : '저장된 패턴이 없어요.'}</p>
    ${state.profile ? `<p>키보드·마우스의 ${state.profile.features.length}개 특징을 저장했어요.</p>` : ''}<p class="muted small">다시 학습하다 중지해도 이전 패턴은 유지돼요. 저장된 패턴 변경·삭제는 운영체제 본인 확인 후 진행해요. 비교 중 입력으로 자동 재학습하지 않아요. 점수 그래프는 파일로 저장하지 않아요.</p>
    <div class="dialog-actions management-actions"><button data-dialog="cancel">닫기</button><button data-dialog="delete" ${!state.profile && !state.profileError ? 'disabled' : ''}>학습 데이터 삭제</button><button class="primary" data-dialog="retrain" ${state.mode !== 'idle' ? 'disabled' : ''}>다시 학습</button></div>`, action => {
      if (action === 'delete') confirmDelete();
      else { closeDialog(); if (action === 'retrain') consent('learn'); }
    });
}
function confirmDelete() {
  dialog('<h2 id="modal-title" tabindex="-1">학습 데이터를 삭제할까요?</h2><p>저장된 내 패턴을 삭제하고 입력 수집을 중지해요. 다시 비교하려면 새로 학습해야 해요.</p><p class="muted small">화면 모드 설정은 유지돼요.</p><div class="dialog-actions"><button data-dialog="cancel">취소</button><button class="primary" data-dialog="delete">삭제하기</button></div>', action => {
    closeDialog(); if (action === 'delete') void perform(() => api.deleteProfile(true));
  });
}
async function perform(action: () => Promise<AppState | void>) {
  try { const next = await action(); if (next) render(next); }
  catch { dialog('<h2 id="modal-title" tabindex="-1">작업을 완료하지 못했어요.</h2><p>잠시 후 다시 시도해 주세요. 입력 수집 상태도 확인해 주세요.</p><div class="dialog-actions"><button data-dialog="close">닫기</button></div>', closeDialog); }
}
root.addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (action === 'learn') { if (state.mode === 'learn') void perform(() => api.stop()); else consent('learn'); }
  if (action === 'compare') { if (state.mode === 'compare') void perform(() => api.stop()); else consent('compare'); }
  if (action === 'protect') protectionConsent();
  if (action === 'light' || action === 'dark') void perform(() => api.setTheme(action));
  if (action === 'manage') manage();
  if (action === 'overlay') void perform(() => api.toggleOverlay());
  if (action === 'permission') void api.refreshPermission().then(next => {
    render(next); dialog(`<h2 id="modal-title" tabindex="-1">입력 수집 권한</h2><p>${escape(next.permission.message ?? '입력 수집 권한이 확인됐어요. 앱에서 수집에 동의해야 입력 수집을 시작해요.')}</p><div class="dialog-actions"><button data-dialog="close">닫기</button></div>`, closeDialog);
  });
});
root.addEventListener('change', event => {
  const select = event.target as HTMLSelectElement;
  if (select.id === 'range') { range = Number(select.value); render(state); }
});
api.subscribe(render);
void api.getState().then(render).catch(() => { root.innerHTML = '<main><h1>앱을 준비하지 못했어요.</h1><p>Keythm을 종료한 뒤 다시 실행해 주세요.</p></main>'; });
