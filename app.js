'use strict';

/* =========================================================
 * 업무일지 PWA
 * 모든 데이터는 이 기기의 localStorage 에만 저장됩니다.
 * ========================================================= */

const ENTRIES_KEY = 'worklog.entries.v1';
const SETTINGS_KEY = 'worklog.settings.v1';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const TYPE_LABEL = { work: '근무', remote: '재택', trip: '출장', leave: '휴가', half: '반차' };

const DEFAULT_SETTINGS = { start: '09:00', end: '18:00', breakMin: 60, dailyTarget: 8 };

/* ---------- storage ---------- */
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

const state = {
  entries: loadJSON(ENTRIES_KEY, {}),          // { 'YYYY-MM-DD': Entry }
  settings: { ...DEFAULT_SETTINGS, ...loadJSON(SETTINGS_KEY, {}) },
  view: 'calendar',
  month: startOfMonth(new Date()),
  query: '',
};

function saveEntries() { localStorage.setItem(ENTRIES_KEY, JSON.stringify(state.entries)); }
function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); }

/* ---------- date / time helpers ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function toKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function todayKey() { return toKey(new Date()); }
function nowHM() { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function toMin(hm) { if (!hm) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; }

/** 근무 분 계산. 퇴근이 출근보다 이르면 자정을 넘긴 것으로 처리. */
function workedMinutes(e) {
  if (!e) return 0;
  const s = toMin(e.start), en = toMin(e.end);
  if (s == null || en == null) return 0;
  let diff = en - s;
  if (diff < 0) diff += 24 * 60; // 자정 넘김
  return Math.max(0, diff - (Number(e.breakMin) || 0));
}

function fmtLong(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}
function fmtShort(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}h${pad(m)}` : `${h}h`;
}
function fmtDateKo(k) {
  const d = fromKey(k);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`;
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

/* ---------- entries ---------- */
function upsertEntry(key, patch) {
  const prev = state.entries[key] || { date: key, start: '', end: '', breakMin: state.settings.breakMin, type: 'work', done: '', plan: '', note: '' };
  state.entries[key] = { ...prev, ...patch, date: key, updatedAt: Date.now() };
  saveEntries();
}
function deleteEntry(key) { delete state.entries[key]; saveEntries(); }

function monthEntries(monthDate) {
  const prefix = `${monthDate.getFullYear()}-${pad(monthDate.getMonth() + 1)}-`;
  return Object.values(state.entries).filter((e) => e.date.startsWith(prefix));
}
function summarize(entries) {
  const worked = entries.filter((e) => workedMinutes(e) > 0);
  const total = worked.reduce((a, e) => a + workedMinutes(e), 0);
  return { total, days: worked.length, avg: worked.length ? Math.round(total / worked.length) : 0 };
}

/* =========================================================
 * Views
 * ========================================================= */
const viewEl = document.getElementById('view');

function render() {
  document.querySelectorAll('.tab[data-view]').forEach((t) => t.classList.toggle('active', t.dataset.view === state.view));
  document.getElementById('topbarDate').textContent = fmtDateKo(todayKey());
  ({ calendar: renderCalendar, list: renderList, stats: renderStats, settings: renderSettings })[state.view]();
}

/* ---------- 캘린더 ---------- */
function todayCardHTML() {
  const k = todayKey();
  const e = state.entries[k];
  const min = workedMinutes(e);
  let headline, range;
  if (e?.start && !e?.end) {
    const running = workedMinutes({ ...e, end: nowHM() });
    headline = `근무 중 · ${fmtLong(running)}`;
    range = `${e.start} 출근`;
  } else if (e?.start && e?.end) {
    headline = fmtLong(min);
    range = `${e.start} ~ ${e.end} · 휴게 ${e.breakMin || 0}분`;
  } else {
    headline = '출근 전';
    range = '오늘 근무를 기록해 보세요';
  }
  return `
    <section class="card today">
      <h3>오늘 · ${fmtDateKo(k)}</h3>
      <div class="today-main">
        <div>
          <div class="today-hours">${escapeHTML(headline)}</div>
          <div class="today-range">${escapeHTML(range)}</div>
        </div>
        <div class="today-actions">
          <button class="btn" data-action="clock-in" ${e?.start ? 'disabled' : ''}>출근</button>
          <button class="btn" data-action="clock-out" ${!e?.start ? 'disabled' : ''}>퇴근</button>
        </div>
      </div>
    </section>`;
}

function renderCalendar() {
  const m = state.month;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const gridStart = new Date(first);
  gridStart.setDate(1 - first.getDay());
  const tKey = todayKey();
  const target = state.settings.dailyTarget * 60;

  let cells = DOW.map((d, i) => `<div class="cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const k = toKey(d);
    const e = state.entries[k];
    const min = workedMinutes(e);
    const cls = ['cal-day'];
    if (d.getMonth() !== m.getMonth()) cls.push('other');
    if (k === tKey) cls.push('today');
    if (d.getDay() === 0) cls.push('sun');
    if (d.getDay() === 6) cls.push('sat');

    let inner = `<span class="num">${d.getDate()}</span>`;
    if (min > 0) {
      const lv = min < target * 0.75 ? 1 : min <= target ? 2 : 3;
      inner += `<span class="hrs lv${lv}">${fmtShort(min)}</span>`;
    } else if (e?.start && !e?.end) {
      inner += `<span class="hrs open">근무중</span>`;
    }
    if (e && e.type && e.type !== 'work') {
      inner += `<span class="tag ${e.type === 'leave' || e.type === 'half' ? 'leave' : ''}">${TYPE_LABEL[e.type]}</span>`;
    } else if (e && (e.done || e.plan || e.note)) {
      inner += `<span class="dot" aria-label="일지 있음"></span>`;
    }
    cells += `<button type="button" class="${cls.join(' ')}" data-date="${k}" aria-label="${fmtDateKo(k)}${min ? ' ' + fmtLong(min) : ''}">${inner}</button>`;
  }

  const s = summarize(monthEntries(m));
  viewEl.innerHTML = `
    ${todayCardHTML()}
    <section class="card">
      <div class="cal-head">
        <button class="icon-btn" data-action="prev-month" aria-label="이전 달">‹</button>
        <div class="cal-title">${m.getFullYear()}년 ${m.getMonth() + 1}월
          <small><a href="#" data-action="this-month" style="color:inherit">오늘로</a></small>
        </div>
        <button class="icon-btn" data-action="next-month" aria-label="다음 달">›</button>
      </div>
      <div class="cal-grid">${cells}</div>
    </section>
    <section class="card">
      <h3>${m.getMonth() + 1}월 근무 요약</h3>
      <div class="summary">
        <div class="stat"><b>${fmtShort(s.total)}</b><span>총 근무</span></div>
        <div class="stat"><b>${s.days}일</b><span>근무일</span></div>
        <div class="stat"><b>${fmtShort(s.avg)}</b><span>일 평균</span></div>
      </div>
    </section>`;
}

/* ---------- 목록 ---------- */
function renderList() {
  const q = state.query.trim().toLowerCase();
  const items = Object.values(state.entries)
    .filter((e) => !q || [e.done, e.plan, e.note, e.date].join(' ').toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date));

  const list = items.length
    ? items.map((e) => {
        const min = workedMinutes(e);
        const body = e.done || e.note || e.plan || '(내용 없음)';
        return `
          <article class="card entry" data-date="${e.date}" tabindex="0">
            <div class="entry-top">
              <span class="entry-date">${fmtDateKo(e.date)}<small>${e.date.slice(0, 4)}</small></span>
              <span class="pill">${e.type && e.type !== 'work' ? TYPE_LABEL[e.type] + ' · ' : ''}${min ? fmtLong(min) : e.start ? '근무 중' : '-'}</span>
            </div>
            <div class="entry-body">${escapeHTML(body)}</div>
          </article>`;
      }).join('')
    : `<p class="empty">${q ? '검색 결과가 없어요.' : '아직 작성한 일지가 없어요.<br>아래 + 버튼으로 시작해 보세요.'}</p>`;

  viewEl.innerHTML = `
    <input class="search" type="search" placeholder="업무 내용 검색" value="${escapeHTML(state.query)}" id="searchInput" />
    <div id="listItems">${list}</div>`;
}

/* ---------- 통계 ---------- */
function renderStats() {
  const now = new Date();
  // 최근 6개월
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const monthData = months.map((md) => ({ md, ...summarize(monthEntries(md)) }));
  const maxM = Math.max(60, ...monthData.map((x) => x.total));

  // 이번 주 (일~토)
  const ws = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(ws); d.setDate(ws.getDate() + i);
    week.push({ d, min: workedMinutes(state.entries[toKey(d)]) });
  }
  const weekTotal = week.reduce((a, x) => a + x.min, 0);
  const maxW = Math.max(state.settings.dailyTarget * 60, ...week.map((x) => x.min));
  const tKey = todayKey();

  viewEl.innerHTML = `
    <section class="card">
      <h3>이번 주 · 총 ${fmtLong(weekTotal)}</h3>
      <div class="bars">
        ${week.map((x) => `
          <div class="bar ${toKey(x.d) === tKey ? 'cur' : ''}">
            <em>${x.min ? fmtShort(x.min) : ''}</em>
            <i style="height:${(x.min / maxW) * 100}%"></i>
            <span>${DOW[x.d.getDay()]}</span>
          </div>`).join('')}
      </div>
      <p class="hint">주 52시간 기준 남은 시간: ${fmtLong(Math.max(0, 52 * 60 - weekTotal))}</p>
    </section>
    <section class="card">
      <h3>최근 6개월</h3>
      <div class="bars">
        ${monthData.map((x, i) => `
          <div class="bar ${i === 5 ? 'cur' : ''}">
            <em>${x.total ? Math.round(x.total / 60) + 'h' : ''}</em>
            <i style="height:${(x.total / maxM) * 100}%"></i>
            <span>${x.md.getMonth() + 1}월</span>
          </div>`).join('')}
      </div>
    </section>
    <section class="card">
      <h3>이번 달</h3>
      <div class="summary">
        <div class="stat"><b>${fmtShort(monthData[5].total)}</b><span>총 근무</span></div>
        <div class="stat"><b>${monthData[5].days}일</b><span>근무일</span></div>
        <div class="stat"><b>${fmtShort(monthData[5].avg)}</b><span>일 평균</span></div>
      </div>
    </section>`;
}

/* ---------- 설정 ---------- */
function renderSettings() {
  const s = state.settings;
  viewEl.innerHTML = `
    <section class="card">
      <h3>기본 근무시간</h3>
      <form id="settingsForm">
        <div class="setting-row">
          <label class="field"><span>출근</span><input type="time" name="start" value="${s.start}" /></label>
          <label class="field"><span>퇴근</span><input type="time" name="end" value="${s.end}" /></label>
        </div>
        <div class="setting-row">
          <label class="field"><span>휴게시간 (분)</span><input type="number" name="breakMin" min="0" step="5" value="${s.breakMin}" /></label>
          <label class="field"><span>하루 목표 (시간)</span><input type="number" name="dailyTarget" min="1" max="24" step="0.5" value="${s.dailyTarget}" /></label>
        </div>
        <button class="btn btn-primary btn-block" type="submit">저장</button>
        <p class="hint">새 일지를 쓸 때 이 값이 자동으로 채워져요. 캘린더 색 진하기는 하루 목표 기준이에요.</p>
      </form>
    </section>
    <section class="card">
      <h3>백업 / 복원</h3>
      <div class="setting-row">
        <button class="btn btn-ghost" data-action="export-json">JSON 백업</button>
        <button class="btn btn-ghost" data-action="export-csv">CSV(엑셀) 내보내기</button>
        <button class="btn btn-ghost" data-action="import">백업 불러오기</button>
      </div>
      <input type="file" id="importFile" accept="application/json,.json" hidden />
      <p class="hint">데이터는 이 기기의 브라우저에만 저장돼요. 브라우저 데이터를 지우면 사라지니 가끔 백업해 두세요.</p>
    </section>
    <section class="card">
      <h3>데이터</h3>
      <p class="hint" style="margin:0 0 10px">저장된 일지 ${Object.keys(state.entries).length}개</p>
      <button class="btn btn-danger" data-action="wipe">전체 삭제</button>
    </section>`;
}

/* =========================================================
 * Editor
 * ========================================================= */
const editor = document.getElementById('editor');
const form = document.getElementById('editorForm');
let editingKey = null;

function openEditor(key) {
  editingKey = key;
  const e = state.entries[key];
  const s = state.settings;
  form.date.value = key;
  form.start.value = e ? e.start : s.start;
  form.end.value = e ? e.end : s.end;
  form.breakMin.value = e ? (e.breakMin ?? 0) : s.breakMin;
  form.type.value = e?.type || 'work';
  form.done.value = e?.done || '';
  form.plan.value = e?.plan || '';
  form.note.value = e?.note || '';
  document.getElementById('editorTitle').textContent = fmtDateKo(key);
  document.getElementById('editorDelete').style.visibility = e ? 'visible' : 'hidden';
  updatePreview();
  editor.showModal();
}

function updatePreview() {
  const min = workedMinutes({ start: form.start.value, end: form.end.value, breakMin: form.breakMin.value });
  document.getElementById('workedPreview').textContent = `근무 ${fmtLong(min)}`;
}

form.addEventListener('input', (ev) => {
  if (['start', 'end', 'breakMin'].includes(ev.target.name)) updatePreview();
  if (ev.target.name === 'date' && form.date.value) document.getElementById('editorTitle').textContent = fmtDateKo(form.date.value);
});

form.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-now]');
  if (btn) { form[btn.dataset.now].value = nowHM(); updatePreview(); }
});

form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const newKey = form.date.value;
  if (!newKey) return;
  if (newKey !== editingKey && state.entries[newKey] && !confirm(`${fmtDateKo(newKey)}에 이미 일지가 있어요. 덮어쓸까요?`)) return;
  if (newKey !== editingKey && state.entries[editingKey]) deleteEntry(editingKey);
  upsertEntry(newKey, {
    start: form.start.value,
    end: form.end.value,
    breakMin: Number(form.breakMin.value) || 0,
    type: form.type.value,
    done: form.done.value.trim(),
    plan: form.plan.value.trim(),
    note: form.note.value.trim(),
  });
  editor.close();
  state.month = startOfMonth(fromKey(newKey));
  render();
  toast('저장했어요');
});

document.getElementById('editorDelete').addEventListener('click', () => {
  if (!state.entries[editingKey]) return;
  if (!confirm(`${fmtDateKo(editingKey)} 일지를 삭제할까요?`)) return;
  deleteEntry(editingKey);
  editor.close();
  render();
  toast('삭제했어요');
});
document.getElementById('editorClose').addEventListener('click', () => editor.close());
editor.addEventListener('click', (ev) => { if (ev.target === editor) editor.close(); });

/* =========================================================
 * Export / import
 * ========================================================= */
function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportJSON() {
  const data = { app: 'worklog', version: 1, exportedAt: new Date().toISOString(), settings: state.settings, entries: state.entries };
  download(`업무일지_백업_${todayKey()}.json`, JSON.stringify(data, null, 2), 'application/json');
}

function exportCSV() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['날짜', '요일', '유형', '출근', '퇴근', '휴게(분)', '근무(분)', '근무시간', '오늘 한 일', '내일 할 일', '메모']];
  Object.values(state.entries).sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
    const min = workedMinutes(e);
    rows.push([e.date, DOW[fromKey(e.date).getDay()], TYPE_LABEL[e.type || 'work'], e.start, e.end, e.breakMin, min, fmtLong(min), e.done, e.plan, e.note]);
  });
  // BOM 을 붙여야 엑셀에서 한글이 깨지지 않음
  download(`업무일지_${todayKey()}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data.entries !== 'object') throw new Error('형식 오류');
      const count = Object.keys(data.entries).length;
      if (!confirm(`일지 ${count}개를 불러올까요? 같은 날짜의 기존 일지는 덮어써져요.`)) return;
      for (const [k, e] of Object.entries(data.entries)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && e && typeof e === 'object') state.entries[k] = { ...e, date: k };
      }
      if (data.settings) state.settings = { ...DEFAULT_SETTINGS, ...data.settings };
      saveEntries();
      saveSettings();
      render();
      toast(`${count}개를 불러왔어요`);
    } catch {
      alert('백업 파일을 읽을 수 없어요.');
    }
  };
  reader.readAsText(file);
}

/* =========================================================
 * Global events
 * ========================================================= */
document.querySelectorAll('.tab[data-view]').forEach((t) =>
  t.addEventListener('click', () => { state.view = t.dataset.view; render(); window.scrollTo(0, 0); })
);
document.getElementById('writeToday').addEventListener('click', () => openEditor(todayKey()));

viewEl.addEventListener('click', (ev) => {
  const day = ev.target.closest('[data-date]');
  if (day) { openEditor(day.dataset.date); return; }

  const a = ev.target.closest('[data-action]');
  if (!a) return;
  ev.preventDefault();
  switch (a.dataset.action) {
    case 'prev-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); render(); break;
    case 'next-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); render(); break;
    case 'this-month': state.month = startOfMonth(new Date()); render(); break;
    case 'clock-in': upsertEntry(todayKey(), { start: nowHM(), end: '' }); render(); toast(`${nowHM()} 출근 기록`); break;
    case 'clock-out': upsertEntry(todayKey(), { end: nowHM() }); render(); toast(`${nowHM()} 퇴근 기록 · 수고했어요!`); break;
    case 'export-json': exportJSON(); break;
    case 'export-csv': exportCSV(); break;
    case 'import': document.getElementById('importFile').click(); break;
    case 'wipe':
      if (confirm('모든 일지를 삭제할까요? 되돌릴 수 없어요.')) { state.entries = {}; saveEntries(); render(); toast('모두 삭제했어요'); }
      break;
  }
});

viewEl.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.matches('.entry[data-date]')) openEditor(ev.target.dataset.date);
});

viewEl.addEventListener('input', (ev) => {
  if (ev.target.id === 'searchInput') {
    state.query = ev.target.value;
    const pos = ev.target.selectionStart;
    renderList();
    const input = document.getElementById('searchInput');
    input.focus();
    input.setSelectionRange(pos, pos);
  }
});

viewEl.addEventListener('change', (ev) => {
  if (ev.target.id === 'importFile' && ev.target.files[0]) importJSON(ev.target.files[0]);
});

viewEl.addEventListener('submit', (ev) => {
  if (ev.target.id !== 'settingsForm') return;
  ev.preventDefault();
  const f = ev.target;
  state.settings = {
    start: f.start.value || DEFAULT_SETTINGS.start,
    end: f.end.value || DEFAULT_SETTINGS.end,
    breakMin: Number(f.breakMin.value) || 0,
    dailyTarget: Number(f.dailyTarget.value) || DEFAULT_SETTINGS.dailyTarget,
  };
  saveSettings();
  toast('설정을 저장했어요');
});

// 근무 중일 때 오늘 카드의 경과 시간 갱신
setInterval(() => {
  const e = state.entries[todayKey()];
  if (state.view === 'calendar' && e?.start && !e?.end && !editor.open) render();
}, 60 * 1000);

// 앱으로 돌아왔을 때 날짜가 바뀌었을 수 있으니 다시 그림
document.addEventListener('visibilitychange', () => { if (!document.hidden && !editor.open) render(); });

render();

/* ---------- service worker ---------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
