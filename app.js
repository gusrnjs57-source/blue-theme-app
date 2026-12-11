'use strict';

/* =========================================================
 * 업무일지 PWA
 * 모든 데이터는 이 기기의 localStorage 에만 저장됩니다.
 *  - entries : 날짜별 업무일지 (근무시간 포함)
 *  - sites   : 현장 (주소, 담당자, 기간, 제품[카메라/라우터 시리얼])
 * ========================================================= */

const ENTRIES_KEY = 'worklog.entries.v1';
const SITES_KEY = 'worklog.sites.v1';
const SETTINGS_KEY = 'worklog.settings.v1';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const TYPE_LABEL = { work: '근무', remote: '재택', trip: '출장', leave: '휴가', half: '반차' };
const SITE_COLORS = ['#3b9cff', '#16b39a', '#ff8a3d', '#8b5cf6', '#f0507a', '#2fa84f', '#d99a00', '#4f5bd5'];
const MAX_LANES = 3;
const STATUS_LABEL = { planned: '입고 예정', active: '수리 중', done: '출고 완료' };

const DEFAULT_SETTINGS = { start: '09:00', end: '18:00', breakMin: 60, dailyTarget: 8, calMode: 'summary' };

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
  sites: loadJSON(SITES_KEY, []),              // Site[]
  settings: { ...DEFAULT_SETTINGS, ...loadJSON(SETTINGS_KEY, {}) },
  view: 'calendar',
  month: startOfMonth(new Date()),
  query: '',
  siteQuery: '',
  siteFilter: 'active',
};

function saveEntries() { localStorage.setItem(ENTRIES_KEY, JSON.stringify(state.entries)); }
function saveSites() { localStorage.setItem(SITES_KEY, JSON.stringify(state.sites)); }
function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); }

/* ---------- date / time helpers ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function toKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function todayKey() { return toKey(new Date()); }
function nowHM() { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function toMin(hm) { if (!hm) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; }
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function maxKey(a, b) { return a > b ? a : b; }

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
function fmtMD(k) { const d = fromKey(k); return `${d.getMonth() + 1}/${d.getDate()}`; }

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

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
  const prev = state.entries[key] || { date: key, start: '', end: '', breakMin: state.settings.breakMin, type: 'work', siteIds: [], done: '', plan: '', note: '' };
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

/* ---------- sites ---------- */
function siteById(id) { return state.sites.find((s) => s.id === id); }
function siteColor(s) { return SITE_COLORS[(s.color ?? 0) % SITE_COLORS.length]; }

/** 상태: planned(예정) / active(진행 중) / done(완료) */
function siteStatus(s, today = todayKey()) {
  if (s.startDate > today) return 'planned';
  if (s.endDate && s.endDate <= today) return 'done';
  return 'active';
}
/** 캘린더에 그릴 마지막 날짜. 종료일이 없으면 오늘까지. */
function siteDisplayEnd(s, today = todayKey()) {
  return s.endDate || maxKey(today, s.startDate);
}
/** 걸린 일수 (시작일, 종료일 포함). 진행 중이면 오늘까지. */
function siteDays(s, today = todayKey()) {
  const st = siteStatus(s, today);
  if (st === 'planned') return s.endDate ? daysBetween(s.startDate, s.endDate) + 1 : 0;
  const end = st === 'done' ? s.endDate : today;
  return daysBetween(s.startDate, end) + 1;
}
function siteDurationText(s) {
  const st = siteStatus(s);
  const days = siteDays(s);
  if (st === 'done') return `출고 완료 · 수리 ${days}일 걸림`;
  if (st === 'planned') return `입고 예정 · ${fmtMD(s.startDate)}`;
  return `수리 중 · ${days}일째${s.endDate ? ` (${fmtMD(s.endDate)} 출고 예정)` : ''}`;
}
function sitePeriodText(s) {
  const end = s.endDate ? `${fmtMD(s.endDate)} 출고` : '수리 중';
  return `${fmtMD(s.startDate)} 입고 ~ ${end}`;
}
const DEVICE_FIELDS = ['model', 'maker', 'camera', 'router'];
function emptyDevice(from) { return { model: from?.model || '', maker: from?.maker || '', camera: '', router: '' }; }
function deviceFilled(d) { return DEVICE_FIELDS.some((f) => d[f]); }
function siteDevices(s) { return (s.devices || []).filter(deviceFilled); }
function siteDeviceCount(s) { return siteDevices(s).length; }
/** 제품명(또는 다른 필드)별 대수: [[이름, 대수], ...] 많은 순 */
function breakdown(devices, field = 'model', empty = '제품명 없음') {
  const m = new Map();
  devices.forEach((d) => { const k = (d[field] || '').trim() || empty; m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function breakdownText(devices, field, limit = 3) {
  const b = breakdown(devices, field);
  const head = b.slice(0, limit).map(([k, n]) => `${k} ${n}`).join(' · ');
  return b.length > limit ? `${head} 외 ${b.length - limit}종` : head;
}
/** 지금까지 입력된 값 목록 (자동완성용) */
function knownValues(field) {
  const set = new Set();
  state.sites.forEach((s) => (s.devices || []).forEach((d) => { if (d[field]) set.add(d[field]); }));
  return [...set].sort();
}
function sitesOnDate(k) {
  return state.sites.filter((s) => s.startDate <= k && k <= siteDisplayEnd(s));
}
function siteWorkLogs(s) {
  const logs = Object.values(state.entries).filter((e) => (e.siteIds || []).includes(s.id));
  return { days: logs.length, minutes: logs.reduce((a, e) => a + workedMinutes(e), 0) };
}
function nextSiteColor() {
  const used = state.sites.filter((s) => siteStatus(s) !== 'done').map((s) => s.color);
  for (let i = 0; i < SITE_COLORS.length; i++) if (!used.includes(i)) return i;
  return state.sites.length % SITE_COLORS.length;
}
function normSerial(v) { return String(v || '').trim().toUpperCase(); }

/* =========================================================
 * Views
 * ========================================================= */
const viewEl = document.getElementById('view');
const fab = document.getElementById('fab');

function render() {
  document.querySelectorAll('.tab[data-view]').forEach((t) => t.classList.toggle('active', t.dataset.view === state.view));
  document.getElementById('topbarDate').textContent = fmtDateKo(todayKey());
  fab.setAttribute('aria-label', state.view === 'sites' ? '새 현장 등록' : '오늘 일지 쓰기');
  ({ calendar: renderCalendar, sites: renderSites, list: renderList, settings: renderMore })[state.view]();
}

/* ---------- 캘린더 ---------- */
function todayCardHTML() {
  const k = todayKey();
  const e = state.entries[k];
  const min = workedMinutes(e);
  let headline, range;
  if (e?.start && !e?.end) {
    const running = workedMinutes({ ...e, end: nowHM() });
    headline = fmtLong(running);
    range = `근무 중 · ${e.start} 출근`;
  } else if (e?.start && e?.end) {
    headline = fmtLong(min);
    range = `${e.start} ~ ${e.end} · 휴게 ${e.breakMin || 0}분`;
  } else {
    headline = '출근 전';
    range = '오늘 근무를 기록해 보세요';
  }
  const activeSites = state.sites.filter((s) => siteStatus(s) === 'active');
  const activeDevices = activeSites.reduce((a, s) => a + siteDeviceCount(s), 0);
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
      ${activeSites.length ? `<div class="today-sites">🔧 수리 중 현장 ${activeSites.length}곳 · 제품 총 ${activeDevices}대</div>` : ''}
    </section>`;
}

/** 보이는 기간의 현장들을 겹치지 않게 줄(lane)에 배치 */
function layoutLanes(fromK, toK) {
  const visible = state.sites
    .filter((s) => s.startDate && s.startDate <= toK && siteDisplayEnd(s) >= fromK)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || siteDisplayEnd(b).localeCompare(siteDisplayEnd(a)));
  const laneEnds = [];
  const laneOf = new Map();
  for (const s of visible) {
    let lane = laneEnds.findIndex((end) => end < s.startDate);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(''); }
    laneEnds[lane] = siteDisplayEnd(s);
    laneOf.set(s.id, lane);
  }
  return { visible, laneOf, laneCount: laneEnds.length };
}

function renderCalendar() {
  const m = state.month;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const gridStart = new Date(first);
  gridStart.setDate(1 - first.getDay());
  const gridEnd = new Date(gridStart);
  gridEnd.setDate(gridStart.getDate() + 41);
  const tKey = todayKey();
  const target = state.settings.dailyTarget * 60;
  const barsMode = state.settings.calMode === 'bars';
  const { visible, laneOf, laneCount } = layoutLanes(toKey(gridStart), toKey(gridEnd));
  const lanesShown = Math.min(laneCount, MAX_LANES);

  let cells = DOW.map((d, i) => `<div class="cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const k = toKey(d);
    const e = state.entries[k];
    const min = workedMinutes(e);
    const cls = ['cal-day'];
    if (d.getMonth() !== m.getMonth()) cls.push('other');
    if (k === tKey) cls.push('is-today');
    if (d.getDay() === 0) cls.push('sun');
    if (d.getDay() === 6) cls.push('sat');

    let inner = `<span class="num">${d.getDate()}</span>`;
    if (min > 0) {
      const lv = min < target * 0.75 ? 1 : min <= target ? 2 : 3;
      inner += `<span class="hrs lv${lv}">${fmtShort(min)}</span>`;
    } else if (e?.start && !e?.end) {
      inner += `<span class="hrs open">근무중</span>`;
    } else if (e && e.type && e.type !== 'work') {
      inner += `<span class="tag leave">${TYPE_LABEL[e.type]}</span>`;
    } else {
      inner += `<span class="hrs-space"></span>`;
    }

    // 현장 표시: 요약(입고/출고/수리 중 숫자) 또는 막대
    if (!barsMode) {
      const ins = state.sites.filter((x) => x.startDate === k).length;
      const outs = state.sites.filter((x) => x.endDate === k).length;
      const inRepair = k <= tKey ? state.sites.filter((x) => x.startDate <= k && k <= siteDisplayEnd(x) && x.endDate !== k && x.startDate !== k).length : 0;
      let ev = '';
      if (ins) ev += `<span class="ev in">입고 ${ins}</span>`;
      if (outs) ev += `<span class="ev out">출고 ${outs}</span>`;
      if (inRepair) ev += `<span class="ev rep">수리 ${inRepair}</span>`;
      if (ev) inner += `<span class="evs">${ev}</span>`;
    } else if (lanesShown) {
      const daySites = visible.filter((s) => s.startDate <= k && k <= siteDisplayEnd(s));
      let lanes = '';
      for (let l = 0; l < lanesShown; l++) {
        const s = daySites.find((x) => laneOf.get(x.id) === l);
        if (!s) { lanes += '<span class="bar-slot"></span>'; continue; }
        const isStart = k === s.startDate;
        const isEnd = k === siteDisplayEnd(s);
        const showName = isStart || d.getDay() === 0 || i === 0;
        const bcls = ['site-bar'];
        if (isStart) bcls.push('s');
        if (isEnd) bcls.push('e');
        if (!s.endDate) bcls.push('open');
        let label = '';
        if (showName) {
          // 이번 주 안에서 막대가 이어지는 칸 수만큼 이름을 펼쳐 보여줌
          const run = Math.min(6 - d.getDay(), daysBetween(k, siteDisplayEnd(s))) + 1;
          label = `<span class="bar-name" style="max-width:calc(${run * 100}% + ${(run - 1) * 4}px - 6px)">${escapeHTML(s.name)}</span>`;
        }
        lanes += `<span class="${bcls.join(' ')}" style="--c:${siteColor(s)}">${label}</span>`;
      }
      const hidden = daySites.filter((x) => laneOf.get(x.id) >= MAX_LANES).length;
      if (hidden) lanes += `<span class="more-sites">+${hidden}</span>`;
      inner += `<span class="lanes">${lanes}</span>`;
    }
    cells += `<button type="button" class="${cls.join(' ')}" data-date="${k}" aria-label="${fmtDateKo(k)}${min ? ' ' + fmtLong(min) : ''}">${inner}</button>`;
  }

  // 이번 달에 걸친 현장
  const mFrom = toKey(first);
  const mTo = toKey(new Date(m.getFullYear(), m.getMonth() + 1, 0));
  const monthSites = state.sites
    .filter((s) => s.startDate <= mTo && siteDisplayEnd(s) >= mFrom)
    .sort((a, b) => ({ active: 0, planned: 1, done: 2 }[siteStatus(a)] - { active: 0, planned: 1, done: 2 }[siteStatus(b)]) || a.startDate.localeCompare(b.startDate));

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
      <div class="seg seg-sm">
        <button type="button" class="seg-btn ${barsMode ? '' : 'on'}" data-calmode="summary">요약 보기</button>
        <button type="button" class="seg-btn ${barsMode ? 'on' : ''}" data-calmode="bars">기간 막대 보기</button>
      </div>
      <div class="cal-grid">${cells}</div>
      <p class="hint">날짜를 누르면 그날 입고·출고·수리 중인 현장과 근무 기록을 볼 수 있어요.</p>
    </section>
    <section class="card">
      <h3>${m.getMonth() + 1}월 현장 · ${monthSites.length}곳 · 제품 ${monthSites.reduce((a, x) => a + siteDeviceCount(x), 0)}대</h3>
      ${monthSites.length ? `<div class="site-mini-list">${monthSites.slice(0, 8).map(siteMiniHTML).join('')}</div>
        ${monthSites.length > 8 ? `<button type="button" class="btn btn-ghost btn-block" data-action="go-sites" style="margin-top:10px">현장 ${monthSites.length}곳 전체 보기</button>` : ''}`
        : `<p class="hint" style="margin:0">이번 달 현장이 없어요. <a href="#" data-action="new-site">입고 등록하기</a></p>`}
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

function siteMiniHTML(s) {
  return `
    <div class="site-mini" data-site="${s.id}" tabindex="0" role="button">
      <i style="background:${siteColor(s)}"></i>
      <div class="site-mini-main">
        <b>${escapeHTML(s.name)}</b>
        <span>${sitePeriodText(s)} · 제품 ${siteDeviceCount(s)}대</span>
      </div>
      <span class="days-badge ${siteStatus(s)}">${siteStatus(s) === 'planned' ? '예정' : siteDays(s) + '일'}</span>
    </div>`;
}

/* ---------- 날짜 상세 ---------- */
const daySheet = document.getElementById('daySheet');
function openDaySheet(k) {
  const e = state.entries[k];
  const min = workedMinutes(e);
  const ins = state.sites.filter((s) => s.startDate === k);
  const outs = state.sites.filter((s) => s.endDate === k);
  const reps = state.sites.filter((s) => s.startDate < k && k <= siteDisplayEnd(s) && s.endDate !== k);
  const group = (title, list) => list.length ? `
    <h4 class="day-group">${title} <small>${list.length}곳 · 제품 ${list.reduce((a, s) => a + siteDeviceCount(s), 0)}대</small></h4>
    <div class="site-mini-list">${list.map(siteMiniHTML).join('')}</div>` : '';
  let work = '근무 기록 없음';
  if (e?.start && e?.end) work = `${e.start} ~ ${e.end} · ${fmtLong(min)}`;
  else if (e?.start) work = `${e.start} 출근 · 근무 중`;
  else if (e?.type && e.type !== 'work') work = TYPE_LABEL[e.type];
  document.getElementById('dayBody').innerHTML = `
    <div class="sheet-head">
      <h2>${fmtDateKo(k)}</h2>
      <button type="button" class="icon-btn" data-day-close aria-label="닫기">✕</button>
    </div>
    <div class="day-work">
      <div><b>근무</b><span>${escapeHTML(work)}</span>${e?.done ? `<p>${escapeHTML(e.done)}</p>` : ''}</div>
      <button type="button" class="btn btn-primary" data-day-write="${k}">${e ? '일지 수정' : '일지 쓰기'}</button>
    </div>
    ${group('📥 입고', ins)}${group('📤 출고', outs)}${group('🔧 수리 중', reps)}
    ${!ins.length && !outs.length && !reps.length ? '<p class="hint">이 날짜에 해당하는 현장이 없어요.</p>' : ''}
    <button type="button" class="btn btn-ghost btn-block" data-day-newsite="${k}" style="margin-top:14px">+ 이 날짜로 입고 등록</button>`;
  if (!daySheet.open) daySheet.showModal();
}
daySheet.addEventListener('click', (ev) => {
  if (ev.target === daySheet || ev.target.closest('[data-day-close]')) { daySheet.close(); return; }
  const w = ev.target.closest('[data-day-write]');
  if (w) { daySheet.close(); openEditor(w.dataset.dayWrite); return; }
  const n = ev.target.closest('[data-day-newsite]');
  if (n) { daySheet.close(); openSiteEditor(null, n.dataset.dayNewsite); return; }
  const s = ev.target.closest('[data-site]');
  if (s) { daySheet.close(); openSiteEditor(s.dataset.site); }
});

/* ---------- 현장 ---------- */
function renderSites() {
  const q = normSerial(state.siteQuery);
  const counts = { active: 0, planned: 0, done: 0 };
  state.sites.forEach((s) => counts[siteStatus(s)]++);

  const items = state.sites
    .filter((s) => state.siteFilter === 'all' || siteStatus(s) === state.siteFilter)
    .map((s) => {
      if (!q) return { s, hits: [] };
      const hay = normSerial([s.name, s.address, s.manager, s.phone, s.memo].join(' '));
      const hits = (s.devices || [])
        .map((d, i) => ({ i, d }))
        .filter(({ d }) => DEVICE_FIELDS.some((f) => normSerial(d[f]).includes(q)));
      return hay.includes(q) || hits.length ? { s, hits } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.s.startDate.localeCompare(a.s.startDate));

  const list = items.length
    ? items.map(({ s, hits }) => `
        <article class="card site-card" data-site="${s.id}" tabindex="0" style="--c:${siteColor(s)}">
          <div class="entry-top">
            <span class="site-name">${escapeHTML(s.name)}</span>
            <span class="days-badge ${siteStatus(s)}">${siteStatus(s) === 'planned' ? '예정' : siteDays(s) + '일'}</span>
          </div>
          <div class="site-meta">${escapeHTML(siteDurationText(s))} · ${sitePeriodText(s)}</div>
          ${s.address ? `<div class="site-line">📍 ${escapeHTML(s.address)} <a class="mini-link" target="_blank" rel="noopener" href="https://map.naver.com/p/search/${encodeURIComponent(s.address)}">지도</a></div>` : ''}
          ${s.manager || s.phone ? `<div class="site-line">👤 ${escapeHTML(s.manager || '')} ${s.phone ? `<a class="mini-link" href="tel:${escapeHTML(s.phone.replace(/[^0-9+]/g, ''))}">${escapeHTML(s.phone)}</a>` : ''}</div>` : ''}
          <div class="site-line">📦 <b>총 ${siteDeviceCount(s)}대</b>${siteDeviceCount(s) ? ` <span class="muted">(${escapeHTML(breakdownText(siteDevices(s), 'model'))})</span>` : ''}</div>
          ${hits.map(({ i, d }) => `<div class="serial-hit">제품 ${i + 1} · ${escapeHTML(d.model || '-')} · ${escapeHTML(d.maker || '-')} 카메라 ${escapeHTML(d.camera || '-')} / 라우터 ${escapeHTML(d.router || '-')}</div>`).join('')}
        </article>`).join('')
    : `<p class="empty">${q ? '검색 결과가 없어요.' : state.sites.length ? '해당하는 현장이 없어요.' : '등록된 현장이 없어요.<br>아래 + 버튼으로 입고를 등록해 보세요.'}</p>`;

  const activeAll = state.sites.filter((s) => siteStatus(s) === 'active');
  const activeDev = activeAll.reduce((a, s) => a + siteDeviceCount(s), 0);
  const seg = (key, label, n) => `<button type="button" class="seg-btn ${state.siteFilter === key ? 'on' : ''}" data-filter="${key}">${label}${n != null ? ` ${n}` : ''}</button>`;
  viewEl.innerHTML = `
    <div class="seg">
      ${seg('active', '수리 중', counts.active)}${seg('planned', '입고 예정', counts.planned)}${seg('done', '출고', counts.done)}${seg('all', '전체', state.sites.length)}
    </div>
    <div class="card total-card">
      <div><b>${activeAll.length}곳</b><span>수리 중 현장</span></div>
      <div><b>${activeDev}대</b><span>수리 중 제품</span></div>
      <div><b>${state.sites.reduce((a, s) => a + siteDeviceCount(s), 0)}대</b><span>누적 입고</span></div>
    </div>
    <input class="search" type="search" placeholder="현장명, 제품명, 제조사, 시리얼 검색" value="${escapeHTML(state.siteQuery)}" id="siteSearch" autocapitalize="characters" />
    <div id="siteItems">${list}</div>`;
}

/* ---------- 일지 목록 ---------- */
function renderList() {
  const q = state.query.trim().toLowerCase();
  const items = Object.values(state.entries)
    .filter((e) => {
      if (!q) return true;
      const siteNames = (e.siteIds || []).map((id) => siteById(id)?.name || '').join(' ');
      return [e.done, e.plan, e.note, e.date, siteNames].join(' ').toLowerCase().includes(q);
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const list = items.length
    ? items.map((e) => {
        const min = workedMinutes(e);
        const body = e.done || e.note || e.plan || '';
        const sites = (e.siteIds || []).map(siteById).filter(Boolean);
        return `
          <article class="card entry" data-date="${e.date}" tabindex="0">
            <div class="entry-top">
              <span class="entry-date">${fmtDateKo(e.date)}<small>${e.date.slice(0, 4)}</small></span>
              <span class="pill">${e.type && e.type !== 'work' ? TYPE_LABEL[e.type] + ' · ' : ''}${min ? fmtLong(min) : e.start ? '근무 중' : '-'}</span>
            </div>
            ${sites.length ? `<div class="entry-sites">${sites.map((s) => `<span class="site-tag" style="--c:${siteColor(s)}">${escapeHTML(s.name)}</span>`).join('')}</div>` : ''}
            <div class="entry-body">${escapeHTML(body || (sites.length ? '' : '(내용 없음)'))}</div>
          </article>`;
      }).join('')
    : `<p class="empty">${q ? '검색 결과가 없어요.' : '아직 작성한 일지가 없어요.<br>아래 + 버튼으로 시작해 보세요.'}</p>`;

  viewEl.innerHTML = `
    <input class="search" type="search" placeholder="업무 내용, 현장명 검색" value="${escapeHTML(state.query)}" id="searchInput" />
    <div id="listItems">${list}</div>`;
}

/* ---------- 통계 · 설정 ---------- */
function renderMore() {
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const monthData = months.map((md) => ({ md, ...summarize(monthEntries(md)) }));
  const maxM = Math.max(60, ...monthData.map((x) => x.total));

  const ws = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(ws); d.setDate(ws.getDate() + i);
    week.push({ d, min: workedMinutes(state.entries[toKey(d)]) });
  }
  const weekTotal = week.reduce((a, x) => a + x.min, 0);
  const maxW = Math.max(state.settings.dailyTarget * 60, ...week.map((x) => x.min));
  const tKey = todayKey();

  // 현장 통계 (이번 달 완료 기준)
  const mPrefix = tKey.slice(0, 7);
  const doneThisMonth = state.sites.filter((s) => siteStatus(s) === 'done' && s.endDate.startsWith(mPrefix));
  const activeDevs = state.sites.filter((s) => siteStatus(s) === 'active').flatMap(siteDevices);
  const bdRows = (field, empty) => breakdown(activeDevs, field, empty).map(([k, n]) => `<div class="bd-row"><span>${escapeHTML(k)}</span><b>${n}대</b></div>`).join('');
  const devicesThisMonth = doneThisMonth.reduce((a, s) => a + siteDeviceCount(s), 0);
  const avgDays = doneThisMonth.length ? (doneThisMonth.reduce((a, s) => a + siteDays(s), 0) / doneThisMonth.length).toFixed(1) : '-';
  const activeCount = state.sites.filter((s) => siteStatus(s) === 'active').length;

  const st = state.settings;
  viewEl.innerHTML = `
    <section class="card">
      <h3>현장 · 이번 달</h3>
      <div class="summary four">
        <div class="stat"><b>${activeCount}곳</b><span>수리 중</span></div>
        <div class="stat"><b>${doneThisMonth.length}곳</b><span>출고</span></div>
        <div class="stat"><b>${devicesThisMonth}대</b><span>출고 제품</span></div>
        <div class="stat"><b>${avgDays}${avgDays === '-' ? '' : '일'}</b><span>평균 기간</span></div>
      </div>
    </section>
    <section class="card">
      <h3>수리 중 제품 · 총 ${activeDevs.length}대</h3>
      ${activeDevs.length ? `
        <div class="bd-grid">
          <div><h4>제품명별</h4>${bdRows('model', '제품명 없음')}</div>
          <div><h4>카메라 제조사별</h4>${bdRows('maker', '제조사 없음')}</div>
        </div>` : '<p class="hint" style="margin:0">수리 중인 제품이 없어요.</p>'}
    </section>
    <section class="card">
      <h3>이번 주 근무 · 총 ${fmtLong(weekTotal)}</h3>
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
      <h3>최근 6개월 근무</h3>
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
      <h3>기본 근무시간</h3>
      <form id="settingsForm">
        <div class="setting-row">
          <label class="field"><span>출근</span><input type="time" name="start" value="${st.start}" /></label>
          <label class="field"><span>퇴근</span><input type="time" name="end" value="${st.end}" /></label>
        </div>
        <div class="setting-row">
          <label class="field"><span>휴게시간 (분)</span><input type="number" name="breakMin" min="0" step="5" value="${st.breakMin}" /></label>
          <label class="field"><span>하루 목표 (시간)</span><input type="number" name="dailyTarget" min="1" max="24" step="0.5" value="${st.dailyTarget}" /></label>
        </div>
        <button class="btn btn-primary btn-block" type="submit">저장</button>
        <p class="hint">새 일지를 쓸 때 이 값이 자동으로 채워져요. 캘린더 색 진하기는 하루 목표 기준이에요.</p>
      </form>
    </section>
    <section class="card">
      <h3>백업 / 내보내기</h3>
      <div class="setting-row">
        <button class="btn btn-ghost" data-action="export-json">전체 백업 (JSON)</button>
        <button class="btn btn-ghost" data-action="import">백업 불러오기</button>
      </div>
      <div class="setting-row" style="margin-top:8px">
        <button class="btn btn-ghost" data-action="export-sites-csv">현장·시리얼 엑셀(CSV)</button>
        <button class="btn btn-ghost" data-action="export-csv">업무일지 엑셀(CSV)</button>
      </div>
      <input type="file" id="importFile" accept="application/json,.json" hidden />
      <p class="hint">데이터는 이 기기의 브라우저에만 저장돼요. 브라우저 데이터를 지우거나 휴대폰을 바꾸면 사라지니 자주 백업해 두세요.</p>
    </section>
    <section class="card">
      <h3>데이터</h3>
      <p class="hint" style="margin:0 0 10px">일지 ${Object.keys(state.entries).length}개 · 현장 ${state.sites.length}곳</p>
      <button class="btn btn-danger" data-action="wipe">전체 삭제</button>
    </section>`;
}

/* =========================================================
 * 일지 편집
 * ========================================================= */
const editor = document.getElementById('editor');
const form = document.getElementById('editorForm');
const sitePicks = document.getElementById('sitePicks');
let editingKey = null;
let pickedSiteIds = [];

function renderSitePicks() {
  const k = form.date.value || editingKey;
  const candidates = state.sites.filter((s) => (s.startDate <= k && k <= siteDisplayEnd(s)) || pickedSiteIds.includes(s.id));
  sitePicks.innerHTML = candidates.length
    ? candidates.map((s) => `<button type="button" class="pick ${pickedSiteIds.includes(s.id) ? 'on' : ''}" data-pick="${s.id}" style="--c:${siteColor(s)}">${escapeHTML(s.name)}</button>`).join('')
    : `<span class="hint" style="margin:0">이 날짜에 진행 중인 현장이 없어요.</span>`;
}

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
  // 새 일지면 그날 진행 중인 현장이 하나뿐일 때 자동 선택
  pickedSiteIds = e ? [...(e.siteIds || [])] : (() => { const on = sitesOnDate(key); return on.length === 1 ? [on[0].id] : []; })();
  renderSitePicks();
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
  if (ev.target.name === 'date' && form.date.value) {
    document.getElementById('editorTitle').textContent = fmtDateKo(form.date.value);
    renderSitePicks();
  }
});

form.addEventListener('click', (ev) => {
  const now = ev.target.closest('[data-now]');
  if (now) { form[now.dataset.now].value = nowHM(); updatePreview(); return; }
  const pick = ev.target.closest('[data-pick]');
  if (pick) {
    const id = pick.dataset.pick;
    pickedSiteIds = pickedSiteIds.includes(id) ? pickedSiteIds.filter((x) => x !== id) : [...pickedSiteIds, id];
    renderSitePicks();
  }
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
    siteIds: pickedSiteIds.filter((id) => siteById(id)),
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
 * 현장 편집
 * ========================================================= */
const siteEditor = document.getElementById('siteEditor');
const siteForm = document.getElementById('siteForm');
let siteDraft = null;   // 편집 중인 현장 (복사본)

function openSiteEditor(id, startDate) {
  const existing = id ? siteById(id) : null;
  siteDraft = existing
    ? JSON.parse(JSON.stringify(existing))
    : { id: null, name: '', address: '', manager: '', phone: '', startDate: startDate || todayKey(), endDate: '', memo: '', color: nextSiteColor(), devices: [emptyDevice()] };
  siteDraft.devices = (siteDraft.devices || []).map((d) => ({ ...emptyDevice(), ...d }));
  if (!siteDraft.devices.length) siteDraft.devices = [emptyDevice()];
  renderSiteForm();
  siteEditor.showModal();
  if (!existing) siteForm.name.focus();
}

function devicesHTML() {
  return siteDraft.devices.map((d, i) => `
    <div class="device" data-idx="${i}">
      <div class="device-head">
        <b>제품 ${i + 1}</b>
        <button type="button" class="link-btn danger" data-dev-remove="${i}" ${siteDraft.devices.length === 1 ? 'hidden' : ''}>삭제</button>
      </div>
      <div class="serial-row">
        <label class="field"><span>🏷️ 제품명(모델)</span>
          <input data-dev="model" list="dl-model" value="${escapeHTML(d.model)}" autocomplete="off" placeholder="제품명" /></label>
        <label class="field"><span>🏭 카메라 제조사</span>
          <input data-dev="maker" list="dl-maker" value="${escapeHTML(d.maker)}" autocomplete="off" placeholder="제조사" /></label>
        <label class="field"><span>📷 카메라 S/N</span>
          <input data-dev="camera" value="${escapeHTML(d.camera)}" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="카메라 시리얼" /></label>
        <label class="field"><span>📶 라우터 S/N</span>
          <input data-dev="router" value="${escapeHTML(d.router)}" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="라우터 시리얼" /></label>
      </div>
    </div>`).join('');
}

function renderSiteForm() {
  const d = siteDraft;
  const isNew = !d.id;
  const logs = isNew ? { days: 0, minutes: 0 } : siteWorkLogs(d);
  siteForm.innerHTML = `
    <div class="sheet-head">
      <h2>${isNew ? '새 입고 등록' : escapeHTML(d.name)}</h2>
      <button type="button" class="icon-btn" data-site-close aria-label="닫기">✕</button>
    </div>

    <label class="field"><span>현장명 *</span><input name="name" required value="${escapeHTML(d.name)}" placeholder="예) 강남 OO빌딩" /></label>
    <label class="field"><span>현장 주소</span><input name="address" value="${escapeHTML(d.address)}" placeholder="도로명 주소" /></label>
    <div class="setting-row">
      <label class="field"><span>현장 담당자</span><input name="manager" value="${escapeHTML(d.manager)}" placeholder="이름 / 직함" /></label>
      <label class="field"><span>연락처</span><input name="phone" type="tel" inputmode="tel" value="${escapeHTML(d.phone)}" placeholder="010-0000-0000" /></label>
    </div>

    <fieldset class="card">
      <legend>수리 기간</legend>
      <div class="time-row">
        <label class="field"><span>입고일 *</span><input type="date" name="startDate" required value="${d.startDate}" /></label>
        <label class="field"><span>출고일</span><input type="date" name="endDate" value="${d.endDate}" /></label>
      </div>
      <div class="duration-line">
        <span id="siteDuration"></span>
        <button type="button" class="chip" data-site-finish>오늘 출고</button>
      </div>
      ${!isNew && logs.days ? `<p class="hint">일지 기준 작업 ${logs.days}일 · 근무 ${fmtLong(logs.minutes)}</p>` : ''}
      <div class="color-row">${SITE_COLORS.map((c, i) => `<button type="button" class="color-dot ${d.color === i ? 'on' : ''}" data-color="${i}" style="background:${c}" aria-label="색 ${i + 1}"></button>`).join('')}</div>
    </fieldset>

    <fieldset class="card">
      <legend>제품 <span id="devCount"></span></legend>
      <p class="hint" style="margin:0 0 4px">제품 1대 = 카메라 1개 + 라우터 1개. 제품을 추가하면 위 제품의 제품명·제조사가 자동으로 채워져요.</p>
      <p class="hint" id="devBreakdown" style="margin:0 0 10px"></p>
      <div id="deviceList">${devicesHTML()}</div>
      <datalist id="dl-model">${knownValues('model').map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>
      <datalist id="dl-maker">${knownValues('maker').map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>
      <div class="setting-row">
        <button type="button" class="btn btn-ghost" data-dev-add="1">+ 제품 추가</button>
        <button type="button" class="btn btn-ghost" data-dev-add="ask">여러 대 추가</button>
      </div>
    </fieldset>

    <label class="field"><span>메모</span><textarea name="memo" rows="3" placeholder="고장 증상, 수리 내용, 특이사항 등">${escapeHTML(d.memo)}</textarea></label>

    <div class="sheet-actions">
      ${isNew ? '<span></span>' : '<button type="button" class="btn btn-danger" data-site-delete>삭제</button>'}
      <button type="submit" class="btn btn-primary">저장</button>
    </div>`;
  updateSiteDuration();
}

function syncDraftFromForm() {
  const f = siteForm;
  Object.assign(siteDraft, {
    name: f.name.value.trim(),
    address: f.address.value.trim(),
    manager: f.manager.value.trim(),
    phone: f.phone.value.trim(),
    startDate: f.startDate.value,
    endDate: f.endDate.value,
    memo: f.memo.value.trim(),
  });
  siteDraft.devices = readDevicesFromForm();
}
function readDevicesFromForm() {
  return [...siteForm.querySelectorAll('.device')].map((el) =>
    Object.fromEntries(DEVICE_FIELDS.map((f) => [f, el.querySelector(`[data-dev=${f}]`).value.trim()])));
}

function updateSiteDuration() {
  const f = siteForm;
  const el = document.getElementById('siteDuration');
  const tmp = { startDate: f.startDate.value, endDate: f.endDate.value };
  if (!tmp.startDate) { el.textContent = ''; }
  else if (tmp.endDate && tmp.endDate < tmp.startDate) { el.textContent = '⚠️ 종료일이 시작일보다 빨라요'; }
  else { el.textContent = siteDurationText(tmp); }
  const devs = readDevicesFromForm().filter(deviceFilled);
  document.getElementById('devCount').textContent = `· 총 ${devs.length}대`;
  document.getElementById('devBreakdown').textContent = devs.length ? breakdownText(devs, 'model', 5) : '';
}

function rerenderDevices(focusLast) {
  document.getElementById('deviceList').innerHTML = devicesHTML();
  updateSiteDuration();
  if (focusLast) {
    const last = siteForm.querySelector('.device:last-child');
    (last.querySelector('[data-dev=model]').value ? last.querySelector('[data-dev=camera]') : last.querySelector('[data-dev=model]')).focus();
  }
}

/** 다른 현장 또는 같은 현장 안에 같은 시리얼이 있는지 검사 */
function findDuplicateSerials(draft) {
  const owners = new Map(); // serial -> [설명]
  const add = (serial, label) => {
    const k = normSerial(serial);
    if (!k) return;
    if (!owners.has(k)) owners.set(k, []);
    owners.get(k).push(label);
  };
  state.sites.filter((s) => s.id !== draft.id).forEach((s) =>
    (s.devices || []).forEach((d, i) => { add(d.camera, `${s.name} 제품${i + 1} 카메라`); add(d.router, `${s.name} 제품${i + 1} 라우터`); }));
  draft.devices.forEach((d, i) => { add(d.camera, `이 현장 제품${i + 1} 카메라`); add(d.router, `이 현장 제품${i + 1} 라우터`); });
  return [...owners.entries()].filter(([, v]) => v.length > 1 && v.some((x) => x.startsWith('이 현장')));
}

siteForm.addEventListener('input', (ev) => {
  if (['startDate', 'endDate'].includes(ev.target.name) || ev.target.dataset.dev) updateSiteDuration();
});

siteForm.addEventListener('keydown', (ev) => {
  // 시리얼 입력 중 Enter(바코드 스캐너 포함) → 다음 칸으로 이동
  if (ev.key === 'Enter' && ev.target.dataset.dev) {
    ev.preventDefault();
    const all = [...siteForm.querySelectorAll('[data-dev]')];
    const next = all[all.indexOf(ev.target) + 1];
    if (next) next.focus();
    else { syncDraftFromForm(); siteDraft.devices.push(emptyDevice(siteDraft.devices.at(-1))); rerenderDevices(true); }
  }
});

siteForm.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t.closest('[data-site-close]')) { siteEditor.close(); return; }
  if (t.closest('[data-site-finish]')) {
    siteForm.endDate.value = todayKey();
    if (siteForm.startDate.value > todayKey()) siteForm.startDate.value = todayKey();
    updateSiteDuration();
    return;
  }
  const color = t.closest('[data-color]');
  if (color) {
    siteDraft.color = Number(color.dataset.color);
    siteForm.querySelectorAll('.color-dot').forEach((b) => b.classList.toggle('on', b === color));
    return;
  }
  const add = t.closest('[data-dev-add]');
  if (add) {
    let n = 1;
    if (add.dataset.devAdd === 'ask') {
      n = parseInt(prompt('추가할 제품 수를 입력하세요', '2'), 10);
      if (!(n > 0 && n <= 100)) return;
    }
    syncDraftFromForm();
    const prev = siteDraft.devices.at(-1);
    // 첫 줄이 비어 있으면 그 줄을 쓰도록 하나 덜 추가
    const blankFirst = siteDraft.devices.length === 1 && !deviceFilled(prev);
    for (let i = 0; i < n - (blankFirst ? 1 : 0); i++) siteDraft.devices.push(emptyDevice(prev));
    rerenderDevices(true);
    return;
  }
  const rm = t.closest('[data-dev-remove]');
  if (rm) {
    syncDraftFromForm();
    const i = Number(rm.dataset.devRemove);
    const d = siteDraft.devices[i];
    if (deviceFilled(d) && !confirm(`제품 ${i + 1}을(를) 삭제할까요?`)) return;
    siteDraft.devices.splice(i, 1);
    rerenderDevices(false);
    return;
  }
  if (t.closest('[data-site-delete]')) {
    if (!confirm(`'${siteDraft.name}' 현장을 삭제할까요?\n시리얼 정보도 함께 삭제돼요.`)) return;
    state.sites = state.sites.filter((s) => s.id !== siteDraft.id);
    Object.values(state.entries).forEach((e) => { if (e.siteIds) e.siteIds = e.siteIds.filter((x) => x !== siteDraft.id); });
    saveSites(); saveEntries();
    siteEditor.close();
    render();
    toast('현장을 삭제했어요');
  }
});

siteForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  syncDraftFromForm();
  const d = siteDraft;
  if (!d.name) { siteForm.name.focus(); return; }
  if (!d.startDate) { siteForm.startDate.focus(); return; }
  if (d.endDate && d.endDate < d.startDate) { alert('종료일이 시작일보다 빨라요.'); return; }

  // 빈 제품 줄은 정리 (최소 0대)
  d.devices = d.devices.filter(deviceFilled);

  const dups = findDuplicateSerials(d);
  if (dups.length) {
    const msg = dups.slice(0, 5).map(([serial, where]) => `• ${serial}\n   ${where.join(', ')}`).join('\n');
    if (!confirm(`이미 등록된 시리얼이 있어요 (재입고이거나 입력 실수일 수 있어요):\n\n${msg}${dups.length > 5 ? `\n…외 ${dups.length - 5}건` : ''}\n\n그래도 저장할까요?`)) {
      if (!d.devices.length) d.devices.push(emptyDevice());
      return;
    }
  }

  const isNew = !d.id;
  if (isNew) {
    d.id = uid();
    d.createdAt = Date.now();
    state.sites.push(d);
  } else {
    state.sites = state.sites.map((s) => (s.id === d.id ? d : s));
  }
  d.updatedAt = Date.now();
  saveSites();
  siteEditor.close();
  if (state.view === 'calendar') state.month = startOfMonth(fromKey(d.startDate));
  render();
  toast(isNew ? `입고 등록 · 제품 ${d.devices.length}대` : '저장했어요');
});

siteEditor.addEventListener('click', (ev) => { if (ev.target === siteEditor) siteEditor.close(); });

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
function toCSV(rows) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  // BOM 을 붙여야 엑셀에서 한글이 깨지지 않음
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
}

function exportJSON() {
  const data = { app: 'worklog', version: 2, exportedAt: new Date().toISOString(), settings: state.settings, entries: state.entries, sites: state.sites };
  download(`업무일지_백업_${todayKey()}.json`, JSON.stringify(data, null, 2), 'application/json');
}

function exportCSV() {
  const rows = [['날짜', '요일', '유형', '출근', '퇴근', '휴게(분)', '근무(분)', '근무시간', '현장', '오늘 한 일', '내일 할 일', '메모']];
  Object.values(state.entries).sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
    const min = workedMinutes(e);
    const sites = (e.siteIds || []).map((id) => siteById(id)?.name).filter(Boolean).join(', ');
    rows.push([e.date, DOW[fromKey(e.date).getDay()], TYPE_LABEL[e.type || 'work'], e.start, e.end, e.breakMin, min, fmtLong(min), sites, e.done, e.plan, e.note]);
  });
  download(`업무일지_${todayKey()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
}

function exportSitesCSV() {
  const rows = [['현장명', '주소', '담당자', '연락처', '입고일', '출고일', '상태', '수리기간(일)', '총 대수', '제품번호', '제품명', '카메라 제조사', '카메라 S/N', '라우터 S/N', '메모']];
  const label = STATUS_LABEL;
  [...state.sites].sort((a, b) => a.startDate.localeCompare(b.startDate)).forEach((s) => {
    const devs = siteDevices(s);
    const base = [s.name, s.address, s.manager, s.phone, s.startDate, s.endDate, label[siteStatus(s)], siteDays(s), devs.length];
    if (!devs.length) rows.push([...base, '', '', '', '', '', s.memo]);
    devs.forEach((d, i) => rows.push([...base, i + 1, d.model, d.maker, d.camera, d.router, i === 0 ? s.memo : '']));
  });
  download(`현장_시리얼_${todayKey()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data.entries !== 'object') throw new Error('형식 오류');
      const nE = Object.keys(data.entries).length;
      const nS = Array.isArray(data.sites) ? data.sites.length : 0;
      if (!confirm(`일지 ${nE}개, 현장 ${nS}곳을 불러올까요?\n같은 날짜의 일지와 같은 현장은 덮어써져요.`)) return;
      for (const [k, e] of Object.entries(data.entries)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && e && typeof e === 'object') state.entries[k] = { ...e, date: k };
      }
      if (nS) {
        const byId = new Map(state.sites.map((s) => [s.id, s]));
        data.sites.forEach((s) => { if (s && s.id && s.name && s.startDate) byId.set(s.id, s); });
        state.sites = [...byId.values()];
      }
      if (data.settings) state.settings = { ...DEFAULT_SETTINGS, ...data.settings };
      saveEntries(); saveSites(); saveSettings();
      render();
      toast('백업을 불러왔어요');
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
fab.addEventListener('click', () => (state.view === 'sites' ? openSiteEditor(null) : openEditor(todayKey())));

viewEl.addEventListener('click', (ev) => {
  if (ev.target.closest('a.mini-link')) return; // 지도 / 전화 링크는 그대로
  const site = ev.target.closest('[data-site]');
  if (site) { openSiteEditor(site.dataset.site); return; }
  const day = ev.target.closest('[data-date]');
  if (day) { day.classList.contains('cal-day') ? openDaySheet(day.dataset.date) : openEditor(day.dataset.date); return; }
  const cm = ev.target.closest('[data-calmode]');
  if (cm) { state.settings.calMode = cm.dataset.calmode; saveSettings(); render(); return; }
  const filter = ev.target.closest('[data-filter]');
  if (filter) { state.siteFilter = filter.dataset.filter; renderSites(); return; }

  const a = ev.target.closest('[data-action]');
  if (!a) return;
  ev.preventDefault();
  switch (a.dataset.action) {
    case 'prev-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); render(); break;
    case 'next-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); render(); break;
    case 'this-month': state.month = startOfMonth(new Date()); render(); break;
    case 'new-site': openSiteEditor(null); break;
    case 'go-sites': state.view = 'sites'; state.siteFilter = 'all'; render(); window.scrollTo(0, 0); break;
    case 'clock-in': upsertEntry(todayKey(), { start: nowHM(), end: '' }); render(); toast(`${nowHM()} 출근 기록`); break;
    case 'clock-out': upsertEntry(todayKey(), { end: nowHM() }); render(); toast(`${nowHM()} 퇴근 기록 · 수고했어요!`); break;
    case 'export-json': exportJSON(); break;
    case 'export-csv': exportCSV(); break;
    case 'export-sites-csv': exportSitesCSV(); break;
    case 'import': document.getElementById('importFile').click(); break;
    case 'wipe':
      if (confirm('모든 일지와 현장을 삭제할까요? 되돌릴 수 없어요.')) {
        state.entries = {}; state.sites = []; saveEntries(); saveSites(); render(); toast('모두 삭제했어요');
      }
      break;
  }
});

viewEl.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  if (ev.target.matches('[data-site]')) openSiteEditor(ev.target.dataset.site);
  else if (ev.target.matches('.entry[data-date]')) openEditor(ev.target.dataset.date);
});

function keepFocus(id, renderFn) {
  const el = document.getElementById(id);
  const pos = el.selectionStart;
  renderFn();
  const input = document.getElementById(id);
  input.focus();
  input.setSelectionRange(pos, pos);
}
viewEl.addEventListener('input', (ev) => {
  if (ev.target.id === 'searchInput') { state.query = ev.target.value; keepFocus('searchInput', renderList); }
  if (ev.target.id === 'siteSearch') {
    state.siteQuery = ev.target.value;
    if (state.siteQuery && state.siteFilter !== 'all') state.siteFilter = 'all'; // 검색은 전체에서
    keepFocus('siteSearch', renderSites);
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
    ...state.settings,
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
  if (state.view === 'calendar' && e?.start && !e?.end && !editor.open && !siteEditor.open && !daySheet.open) render();
}, 60 * 1000);

// 앱으로 돌아왔을 때 날짜가 바뀌었을 수 있으니 다시 그림
document.addEventListener('visibilitychange', () => { if (!document.hidden && !editor.open && !siteEditor.open) render(); });

render();

/* ---------- service worker ---------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
