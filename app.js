'use strict';

/* 바로가기·자동화 주소(?action=…)는 읽자마자 주소창에서 지움 — 뒤로가기 기록에 남아 다시 실행되지 않게 */
const LAUNCH_QS = new URLSearchParams(location.search);
if (LAUNCH_QS.get('action')) history.replaceState(null, '', location.pathname);

/* =========================================================
 * 업무일지 PWA
 * 모든 데이터는 이 기기의 localStorage 에만 저장됩니다.
 *  - entries : 날짜별 업무일지 (출퇴근 시간 포함)
 *  - sites   : 수리(입고) / 생산 기록. kind 로 구분
 *      devices[]: 제품명, 카메라 제조사, 카메라·라우터 S/N, 유심, 라우터 개통일,
 *                 증상/수리 내용, 부품 교체 이력(history)
 * ========================================================= */

const ENTRIES_KEY = 'worklog.entries.v1';
const SITES_KEY = 'worklog.sites.v1';
const SETTINGS_KEY = 'worklog.settings.v1';
const DRAFT_REC_KEY = 'worklog.draft.record';
const DRAFT_ENTRY_KEY = 'worklog.draft.entry';
const DRAFTS_KEY = 'worklog.drafts.v1'; // 수리·생산 임시저장글 여러 건
const LAST_BACKUP_KEY = 'worklog.lastBackup';
const CONTACTS_KEY = 'worklog.contacts.v1';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const TYPE_LABEL = { work: '근무', remote: '재택', trip: '출장', annual: '연차', am: '오전반차', pm: '오후반차', half: '반차', sick: '병가', leave: '휴가' };
const LEAVE_TYPES = ['annual', 'am', 'pm', 'sick', 'leave'];
const TYPE_SHORT = { am: '오전반', pm: '오후반' }; // 캘린더 칸이 좁아서 짧게
const LEAVE_DAYS = { annual: 1, am: 0.5, pm: 0.5, half: 0.5 }; // 연차 사용일 계산
const DEFAULT_CAL_COLORS = { weekday: '#1d2b4f', sat: '#3b82f6', sun: '#ff5a7a', holiday: '#e11d48' };
const CAL_COLOR_PRESETS = ['#1d2b4f', '#64748b', '#3b82f6', '#0ea5e9', '#8b5cf6', '#16a34a', '#f59e0b', '#ff5a7a', '#e11d48', '#000000'];
const SITE_COLORS = ['#3b9cff', '#16b39a', '#ff8a3d', '#8b5cf6', '#f0507a', '#2fa84f', '#d99a00', '#4f5bd5'];
const MAX_LANES = 3;
const PART_LABEL = { camera: '카메라', router: '라우터', usim: '유심' };

const KIND = {
  repair: {
    label: '수리', icon: '🔧', newTitle: '새 입고 등록', addBtn: '입고 등록',
    nameLabel: '현장명', namePh: '예) 강남 OO빌딩',
    addrLabel: '현장 주소', addrPh: '도로명 주소', addrIcon: '📍',
    mgrLabel: '현장 담당자', mgrShort: '현장 담당', mgrSec: '고객 쪽 <b>현장 담당자</b> · 연락받을 분',
    startLabel: '입고일', endLabel: '출고일', finish: '오늘 출고',
    status: { planned: '입고 예정', waiting: '입고됨 · 수리 대기', active: '수리 중', hold: '보류', done: '출고 완료' },
    filter: { active: '입고·수리 중', planned: '입고 예정', done: '출고' },
    memoPh: '입고 경위, 특이사항 등',
  },
  production: {
    label: '생산', icon: '🏭', newTitle: '새 생산 등록', addBtn: '생산 등록',
    nameLabel: '생산명 (주문/프로젝트)', namePh: '예) 12월 A사 납품분',
    addrLabel: '납품 현장명', addrPh: '모르면 비워 두세요', addrIcon: '🏢',
    mgrLabel: '납품처 담당자', mgrShort: '납품처 담당', mgrSec: '고객 쪽 <b>납품처 담당자</b> · 연락받을 분',
    startLabel: '생산 시작일', endLabel: '생산 완료일', finish: '오늘 완료',
    status: { planned: '생산 예정', active: '생산 중', done: '생산 완료' },
    filter: { active: '생산 중', planned: '예정', done: '완료' },
    memoPh: '특이사항',
  },
};

const DEFAULT_SETTINGS = { start: '09:00', end: '18:00', breakMin: 60, dailyTarget: 8, breakStart: '12:00', calMode: 'summary', warrantyMonths: 12, repairWarrantyMonths: 1 };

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
  entries: loadJSON(ENTRIES_KEY, {}),
  sites: loadJSON(SITES_KEY, []),
  contacts: loadJSON(CONTACTS_KEY, null),     // 거래처 · 담당자 (null 이면 아직 한 번도 안 만듦)
  contactQuery: '',
  contactKind: 'repair',
  settings: { ...DEFAULT_SETTINGS, ...loadJSON(SETTINGS_KEY, {}) },
  view: 'home',
  month: startOfMonth(new Date()),
  monthDir: '',
  query: '',
  recQuery: { repair: '', production: '' },
  recBiz: '', // 수리 목록 회사 필터 ('' 전체, '-' 회사 미입력)
  recFilter: { repair: 'active', production: 'active' },
};

/* ---------- 저장: 공간이 꽉 차면 알려줌 ---------- */
let quotaWarnedAt = 0;
function safeSet(key, val) {
  try { localStorage.setItem(key, val); return true; } catch (e) {
    if (Date.now() - quotaWarnedAt > 30000) {
      quotaWarnedAt = Date.now();
      alert('⚠️ 앱 저장 공간이 가득 차서 방금 내용을 저장하지 못했어요.\n\n설정 › 💾 백업 파일 저장으로 먼저 백업해 주세요.\n그다음 오래된 임시저장글이나 견적서 양식을 정리하면 공간이 생겨요.');
    }
    return false;
  }
}
/** 브라우저 저장소 사용량 (글자 수 기준, 한도 약 5MB) */
function storageUsage() {
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; }
  return { mb: n / 1048576, pct: Math.min(100, Math.round((n / (5 * 1048576)) * 100)) };
}
/* 브라우저가 공간이 부족할 때 이 앱 데이터를 지우지 않도록 요청 */
let storagePersisted = null;
// 안드로이드 앱은 앱 전용 저장 공간이라 브라우저가 지우지 않음 (앱을 지울 때만 지워짐)
if (typeof IS_APP !== 'undefined' && IS_APP) storagePersisted = 'app';
else if (navigator.storage?.persisted) navigator.storage.persisted().then((p) => p || navigator.storage.persist()).then((p) => { storagePersisted = !!p; }).catch(() => {});
/* 마지막으로 이 화면이 읽거나 쓴 저장 내용 — 다른 창(크롬 탭 등)이 바꿨는지 알아보려고 */
let lastEntriesRaw = localStorage.getItem(ENTRIES_KEY) || '';
let lastSettingsRaw = localStorage.getItem(SETTINGS_KEY) || '';
function saveEntries() { lastEntriesRaw = JSON.stringify(state.entries); safeSet(ENTRIES_KEY, lastEntriesRaw); }
let sitesVer = 0;
function saveSites() { sitesVer++; safeSet(SITES_KEY, JSON.stringify(state.sites)); }
function saveContacts() { safeSet(CONTACTS_KEY, JSON.stringify(state.contacts)); }
if (state.settings.hireDate === undefined) {
  state.settings.hireDate = '2026-10-12'; // 입사일 (확인됨)
  safeSet(SETTINGS_KEY, JSON.stringify(state.settings));
}
function saveSettings() { lastSettingsRaw = JSON.stringify(state.settings); safeSet(SETTINGS_KEY, lastSettingsRaw); }
/** 다른 창(예: MacroDroid가 크롬 탭으로 연 업무일지)에서 출퇴근이 찍혔으면 다시 읽어서 화면에 반영.
 *  안 그러면 켜져 있던 앱이 예전 기록을 보여 주고, 다음 저장 때 그 출근 기록을 덮어씀 */
function syncFromStorage() {
  let changed = false;
  const er = localStorage.getItem(ENTRIES_KEY) || '';
  if (er && er !== lastEntriesRaw) { try { state.entries = JSON.parse(er); lastEntriesRaw = er; changed = true; } catch {} }
  const sr = localStorage.getItem(SETTINGS_KEY) || '';
  if (sr && sr !== lastSettingsRaw) { try { state.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(sr) }; lastSettingsRaw = sr; changed = true; } catch {} }
  if (changed && typeof render === 'function' && !document.querySelector('dialog[open]')) render();
  return changed;
}
window.addEventListener('storage', (ev) => { if (ev.key === ENTRIES_KEY || ev.key === SETTINGS_KEY) syncFromStorage(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncFromStorage(); });
window.addEventListener('focus', () => syncFromStorage());

/* ---------- date / time helpers ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function toKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function todayKey() { return toKey(new Date()); }
function addDaysKey(k, n) { const d = fromKey(k); d.setDate(d.getDate() + n); return toKey(d); }
function nowHM(d = new Date()) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function toMin(hm) { if (!hm) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; }
/** 분 → 'HH:MM' (하루를 넘기면 돌려 맞춤) */
function fromMin(m) { const t = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; }
function addMinHM(hm, n) { return fromMin(toMin(hm) + n); }
/** 하루 기준 근무 (설정 › 하루 목표) 분 */
function dayTargetMin() { return Math.round((Number(state.settings.dailyTarget) || 8) * 60); }
function round3(x) { return Math.round(x * 1000) / 1000; }
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function maxKey(a, b) { return a > b ? a : b; }

/** 근무 분 계산. 퇴근이 출근보다 이르면 자정을 넘긴 것으로 처리. */
const WORK_TYPES = ['work', 'remote', 'trip'];
const WORK_LABEL = { work: '출근', remote: '재택', trip: '출장' };
function isLeave(e) { return !!(e && e.type && !WORK_TYPES.includes(e.type)); }
function spanMin(a, b) { const x = toMin(a), y = toMin(b); if (x == null || y == null) return 0; let d = y - x; if (d < 0) d += 1440; return d; }
/** 연차·반차로 인정되는 분 */
function leaveMinutes(e) {
  if (!isLeave(e)) return 0;
  if (e.leaveStart && e.leaveEnd) return spanMin(e.leaveStart, e.leaveEnd);
  return LEAVE_DAYS[e.type] === 0.5 ? Math.round(dayTargetMin() / 2) : dayTargetMin();
}
/** 연차에서 빠지는 일수. 시간을 지정했으면 시간만큼 (하루 기준 시간으로 나눔) */
function leaveDayValue(e) {
  const base = LEAVE_DAYS[e?.type] || 0;
  if (!base) return 0;
  return e.leaveStart && e.leaveEnd ? round3(spanMin(e.leaveStart, e.leaveEnd) / dayTargetMin()) : base;
}
/** 오늘 근무 중이면 지금까지 */
function liveEntry(e, k) { return e?.start && !e.end && k === todayKey() ? { ...e, end: nowHM() } : e; }
function liveWorked(e, k) {
  if (!e?.start) return 0;
  if (!e.end) return k === todayKey() ? workedMinutes(liveEntry(e, k)) : 0;
  return workedMinutes(e);
}
function liveOver(e, k) { return e?.start && (e.end || k === todayKey()) ? overtimeMinutes(liveEntry(e, k)) : 0; }
function dayCredit(e, k) { return liveWorked(e, k) + leaveMinutes(e); }

/** 잔업 체크를 안 한 날은 하루 기준(설정 › 하루 목표, 반차·연차 시간은 빼고)까지만 근무로 계산 */
function workCap(e) {
  return Math.max(0, dayTargetMin() - leaveMinutes(e));
}
function workedMinutes(e) {
  const raw = rawWorkedMinutes(e);
  return e && !e.ot ? Math.min(raw, workCap(e)) : raw;
}
/** 하루 기준을 넘긴 시간 (잔업 체크 여부와 상관없이) */
function overtimeMinutes(e) { return e ? Math.max(0, rawWorkedMinutes(e) - workCap(e)) : 0; }
function rawWorkedMinutes(e) {
  if (!e) return 0;
  const s = toMin(e.start), en = toMin(e.end);
  if (s == null || en == null) return 0;
  const diff = spanMin(e.start, e.end);
  let brk = Number(e.breakMin) || 0;
  if (en >= s && e.breakStart && brk) {
    // 휴게 시작 시간이 있으면 근무 시간과 겹치는 만큼만 뺌 (반차·지금 근무 중일 때 정확하게)
    const bs = toMin(e.breakStart);
    brk = Math.max(0, Math.min(en, bs + brk) - Math.max(s, bs));
  }
  return Math.max(0, diff - brk);
}

function fmtLong(min) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h}시간 ${m}분` : `${h}시간`; }
function fmtShort(min) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h}h${pad(m)}` : `${h}h`; }
function fmtDateKo(k) { const d = fromKey(k); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`; }
function fmtMD(k) { const d = fromKey(k); return `${d.getMonth() + 1}/${d.getDate()}`; }
function fmtYMD(k) { return k ? k.slice(2).replace(/-/g, '.') : ''; }

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function normSerial(v) { return String(v || '').trim().toUpperCase(); }

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, ms = 2000) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/* =========================================================
 * 업무일지 (entries)
 * ========================================================= */
function upsertEntry(key, patch) {
  const prev = state.entries[key] || { date: key, start: '', end: '', breakMin: state.settings.breakMin, breakStart: state.settings.breakStart || '', type: 'work', siteIds: [], done: '', plan: '', note: '' };
  state.entries[key] = { ...prev, ...patch, date: key, updatedAt: Date.now() };
  saveEntries();
}
function deleteEntry(key) { delete state.entries[key]; saveEntries(); }

/* ---------- 연차 · 공휴일 · 캘린더 색 ---------- */
/* 대한민국 법정 공휴일 (대체공휴일 포함). 처음 한 번 공휴일 목록에 넣어 줌 — 쉬지 않는 날은 지우면 됨 */
const KR_HOLIDAYS = [
  ['2026-01-01', '신정'], ['2026-02-16', '설날 연휴'], ['2026-02-17', '설날'], ['2026-02-18', '설날 연휴'],
  ['2026-03-01', '삼일절'], ['2026-03-02', '대체공휴일(삼일절)'], ['2026-05-01', '노동절'], ['2026-05-05', '어린이날'],
  ['2026-05-24', '부처님오신날'], ['2026-05-25', '대체공휴일(부처님오신날)'], ['2026-06-03', '지방선거일'], ['2026-06-06', '현충일'],
  ['2026-08-15', '광복절'], ['2026-08-17', '대체공휴일(광복절)'], ['2026-09-24', '추석 연휴'], ['2026-09-25', '추석'],
  ['2026-09-26', '추석 연휴'], ['2026-10-03', '개천절'], ['2026-10-05', '대체공휴일(개천절)'], ['2026-10-09', '한글날'],
  ['2026-12-25', '성탄절'],
  ['2027-01-01', '신정'], ['2027-02-06', '설날 연휴'], ['2027-02-07', '설날'], ['2027-02-08', '설날 연휴'], ['2027-02-09', '대체공휴일(설날)'],
  ['2027-03-01', '삼일절'], ['2027-05-01', '노동절'], ['2027-05-05', '어린이날'], ['2027-05-13', '부처님오신날'], ['2027-06-06', '현충일'],
  ['2027-08-15', '광복절'], ['2027-08-16', '대체공휴일(광복절)'], ['2027-09-14', '추석 연휴'], ['2027-09-15', '추석'], ['2027-09-16', '추석 연휴'],
  ['2027-10-03', '개천절'], ['2027-10-04', '대체공휴일(개천절)'], ['2027-10-09', '한글날'], ['2027-10-11', '대체공휴일(한글날)'],
  ['2027-12-25', '성탄절'], ['2027-12-27', '대체공휴일(성탄절)'],
];
function seedKrHolidays() {
  if ((state.settings.krHolVer || 0) >= 1) return;
  const list = Array.isArray(state.settings.holidays) ? [...state.settings.holidays] : [];
  for (const [date, name] of KR_HOLIDAYS) {
    if (!list.some((h) => h.date === date || (h.yearly && h.date.slice(5) === date.slice(5)))) list.push({ id: uid(), date, name, yearly: false, preset: true });
  }
  state.settings.holidays = list;
  state.settings.krHolVer = 1;
  saveSettings();
}
function holidayList() { return Array.isArray(state.settings.holidays) ? state.settings.holidays : []; }
/** 그 날짜의 공휴일 (매년 반복 포함) */
function holidayOf(k) {
  return holidayList().find((h) => h.date === k) || holidayList().find((h) => h.yearly && h.date.slice(5) === k.slice(5)) || null;
}
/* 연차: 입사일 기준 (근로기준법)
 * - 1년 미만: 한 달 개근마다 1일 (최대 11일)
 * - 1년 이상: 15일, 3년차부터 2년마다 1일 추가 (최대 25일) */
function addYearsKey(k, n) { const d = fromKey(k); return toKey(new Date(d.getFullYear() + n, d.getMonth(), d.getDate())); }
function addMonthsKey(k, n) { const d = fromKey(k); return toKey(new Date(d.getFullYear(), d.getMonth() + n, d.getDate())); }
function leaveDaysBetween(a, b) {
  return round3(Object.values(state.entries).filter((e) => e.date >= a && e.date <= b).reduce((s, e) => s + leaveDayValue(e), 0));
}
function leaveInfo(ref = todayKey()) {
  const h = state.settings.hireDate;
  if (!h || ref < h) return null;
  let y = 0;
  while (addYearsKey(h, y + 1) <= ref) y++;
  const start = addYearsKey(h, y);
  const end = addDaysKey(addYearsKey(h, y + 1), -1);
  let total, next = null, rule;
  if (y === 0) {
    let m = 0;
    while (m < 11 && addMonthsKey(h, m + 1) <= ref) m++;
    total = m;
    next = m < 11 ? addMonthsKey(h, m + 1) : null;
    rule = '입사 1년 미만 · 한 달 개근마다 1일 (최대 11일)';
  } else {
    total = Math.min(25, 15 + Math.floor((y - 1) / 2));
    rule = y < 3 ? '1년 이상 · 15일' : `${y + 1}년차 · 15일 + 근속 가산 ${total - 15}일`;
  }
  // 입사 1년 미만에 생긴 연차(최대 11일)는 없어지지 않고 다음 해로 넘어감
  let carry = 0;
  if (y === 1) {
    carry = Math.max(0, round3(11 - leaveDaysBetween(h, addDaysKey(start, -1))));
    if (carry) { total = round3(total + carry); rule += ` + 1년 미만에 남은 ${carry}일`; }
  }
  const used = leaveDaysBetween(start, end);
  return { years: y, start, end, total, used, carry, left: round3(total - used), next, rule, nextYear: Math.min(25, 15 + Math.floor(y / 2)) };
}
function leaveSummaryHTML() {
  const li = leaveInfo();
  if (!li) return `<p class="hint" style="margin:10px 0 0">올해 연차 사용 <b>${leaveUsed(new Date().getFullYear())}일</b> · <button type="button" class="link-btn" data-go="calset">입사일 설정하면 남은 연차 계산</button></p>`;
  return `<p class="hint leave-sum" style="margin:10px 0 0">🌴 연차 남은 <b class="${li.left < 0 ? 'neg' : ''}">${li.left}일</b> <span class="muted">/ ${li.total}일 (사용 ${li.used}) · ${fmtYMD(li.start)}~${fmtYMD(li.end)}</span></p>`;
}
function leaveUsed(year) {
  return round3(Object.values(state.entries).filter((e) => e.date.startsWith(`${year}-`)).reduce((a, e) => a + leaveDayValue(e), 0));
}
/** 출퇴근·연차·일지 내용이 하나도 없는 기록인지 */
function entryEmpty(e) {
  return !e.start && !e.end && !isLeave(e) && !e.done && !e.plan && !e.note && !(e.siteIds || []).length && !(e.visits || []).length;
}
/** 빈 기록이 됐으면 지움 */
function cleanupEntry(k) { const e = state.entries[k]; if (e && entryEmpty(e)) deleteEntry(k); }
function setDayType(k, type) {
  if (type === 'work' && !state.entries[k]) return;
  upsertEntry(k, { type, leaveStart: '', leaveEnd: '' });
  cleanupEntry(k);
}
/** 색 코드 정리: 'f66' · '#FF6666' · 'ff6666' → '#ff6666' (아니면 '') */
function normHex(v) {
  let h = String(v || '').trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(h)) h = h.split('').map((x) => x + x).join('');
  return /^[0-9a-f]{6}$/.test(h) ? '#' + h : '';
}
let calColorOpen = null; // 색 코드 칸을 연 줄 (weekday|sat|sun|holiday)
function calColorRecent() { return (state.settings.calColorRecent || []).filter((v) => normHex(v)); }
function setCalColor(key, v) {
  const hex = normHex(v);
  if (!hex || !DEFAULT_CAL_COLORS[key]) return false;
  state.settings.calColors = { ...calColors(), [key]: hex };
  if (!CAL_COLOR_PRESETS.includes(hex)) state.settings.calColorRecent = [hex, ...calColorRecent().filter((x) => x !== hex)].slice(0, 8);
  saveSettings(); applyCalColors();
  return true;
}
function calColors() { return { ...DEFAULT_CAL_COLORS, ...(state.settings.calColors || {}) }; }
function applyCalColors() {
  const c = calColors();
  const r = document.documentElement.style;
  r.setProperty('--c-weekday', c.weekday);
  r.setProperty('--sat', c.sat);
  r.setProperty('--sun', c.sun);
  r.setProperty('--holiday', c.holiday);
}
function monthEntries(monthDate) {
  const prefix = `${monthDate.getFullYear()}-${pad(monthDate.getMonth() + 1)}-`;
  return Object.values(state.entries).filter((e) => e.date.startsWith(prefix));
}
function summarize(entries) {
  const worked = entries.filter((e) => workedMinutes(e) > 0);
  const total = worked.reduce((a, e) => a + workedMinutes(e), 0);
  return { total, days: worked.length, avg: worked.length ? Math.round(total / worked.length) : 0 };
}
const WEEK_TARGET_MIN = 40 * 60; // 주 40시간 기준
const WEEK_LIMIT_MIN = 52 * 60;  // 주 52시간 (법정 최대)
/** 그 주 월~일 날짜 */
function weekKeys(k = todayKey()) {
  const mon = addDaysKey(k, -((fromKey(k).getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDaysKey(mon, i));
}
/** 이번 주 근무 (오늘 근무 중이면 지금까지 포함) */
function weekMinutes(k = todayKey()) { return weekKeys(k).reduce((a, x) => a + liveWorked(state.entries[x], x), 0); }
/** 이번 주 근무 + 연차·반차로 인정된 시간 (40시간 채우기 계산용) */
function weekCredit(k = todayKey()) { return weekKeys(k).reduce((a, x) => a + dayCredit(state.entries[x], x), 0); }
/** 잔업 체크한 날의 잔업 합계 */
function otMinutesOf(keys) { return keys.reduce((a, x) => { const e = state.entries[x]; return a + (e?.ot ? liveOver(e, x) : 0); }, 0); }
function monthKeys(k = todayKey()) {
  const d = fromKey(k), n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${k.slice(0, 8)}${pad(i + 1)}`);
}
/** 하루 목표(연차 시간 빼고)를 채우는 퇴근 시각 */
function fullDayEndHM(e) {
  if (!e?.start) return '';
  const cap = workCap(e);
  for (let m = cap; m <= 1440; m++) { const end = addMinHM(e.start, m); if (rawWorkedMinutes({ ...e, end }) >= cap) return end; }
  return '';
}
/** 예상 잔업수당 (시급 × 1.5, 시급을 적었을 때만) */
function otPay(min) { const w = Number(state.settings.hourlyWage) || 0; return w ? Math.round((min / 60) * w * 1.5) : 0; }
/** 홈·출퇴근 카드 아래: 퇴근 가능 시각 · 이번 주 남은 시간 · 52시간 경고 */
function todayExtraHTML(k = todayKey()) {
  const e = state.entries[k];
  const st = attStatus(e, k);
  const lines = [];
  if (st.kind === 'working') {
    const cap = workCap(e), now = liveWorked(e, k);
    const at = fullDayEndHM(e);
    if (cap && raw(e, k) < cap && at) lines.push(`🏁 <b>${at}</b>에 퇴근하면 ${fmtLong(cap)} 채워요`);
    else if (cap) lines.push(`✅ 오늘 ${fmtLong(cap)} 다 채웠어요${e.ot ? ` · 잔업 ${fmtLong(liveOver(e, k))}` : ''}`);
    else if (now) lines.push(`오늘 ${fmtLong(now)} 근무 중`);
  }
  const credit = weekCredit(k), worked = weekMinutes(k);
  const left = WEEK_TARGET_MIN - credit;
  lines.push(left > 0 ? `📅 이번 주 ${fmtShort(credit)} · 40시간까지 <b>${fmtLong(left)}</b> 남음` : `📅 이번 주 ${fmtShort(credit)} · 40시간 다 채웠어요`);
  const wot = otMinutesOf(weekKeys(k));
  if (wot) lines.push(`⏱️ 이번 주 잔업 ${fmtLong(wot)}${otPay(wot) ? ` · 약 ${won(otPay(wot))}` : ''}`);
  let warn = '';
  if (worked >= WEEK_LIMIT_MIN) warn = `⚠️ 이번 주 근무 ${fmtShort(worked)} · 주 52시간을 넘었어요`;
  else if (worked >= WEEK_LIMIT_MIN - 4 * 60) warn = `⚠️ 이번 주 근무 ${fmtShort(worked)} · 52시간까지 ${fmtLong(WEEK_LIMIT_MIN - worked)} 남았어요`;
  return `<div class="today-extra">${lines.map((l) => `<div>${l}</div>`).join('')}${warn ? `<div class="warn52">${warn}</div>` : ''}</div>`;
  function raw(x, kk) { return rawWorkedMinutes(liveEntry(x, kk)); }
}

/* =========================================================
 * 수리 / 생산 기록 (sites)
 * ========================================================= */
// 예전 데이터 호환: kind 가 없으면 수리
function migrateSites() {
  state.sites.forEach((s) => {
    if (!s.kind) s.kind = 'repair';
    // 예전 기록(수리 시작 단계가 없던 버전)은 기존처럼 '수리 중'으로 둠
    if (s.kind === 'repair' && s.repairing === undefined) s.repairing = true;
  });
}
migrateSites();
applyCalColors();

const DEVICE_FIELDS = ['model', 'maker', 'camera', 'router', 'usim', 'openDate', 'note'];
const SERIAL_FIELDS = ['camera', 'router', 'usim'];
const INFO_FIELDS = ['model', 'maker', 'cameraIp', 'camera', 'router', 'usim', 'openDate', 'usimExp'];
function partsOf(kind) { return kind === 'production' ? ['camera', 'router', 'usim'] : ['camera', 'router']; }

function K(s) { return KIND[s.kind || 'repair']; }
function siteById(id) { return state.sites.find((s) => s.id === id); }
function siteColor(s) { return SITE_COLORS[(s.color ?? 0) % SITE_COLORS.length]; }
function siteStatus(s, today = todayKey()) {
  if (s.startDate > today) return 'planned';
  if (s.endDate && s.endDate <= today) return 'done';
  if ((s.kind || 'repair') === 'repair' && s.hold) return 'hold'; // 보류: 진행 안 하고 회사에 보관
  if ((s.kind || 'repair') === 'repair' && !s.repairing) return 'waiting'; // 입고만 되고 수리 시작 전
  return 'active';
}
/** 목록 필터: '입고·수리 중'(active)은 대기 중인 것도 함께 보여줌 */
function statusMatches(s, filter) {
  const st = siteStatus(s);
  return filter === 'all' || st === filter || (filter === 'active' && st === 'waiting');
}
function stageLogText(s) {
  const log = s.stageLog || [];
  if (!log.length) return '';
  return log.slice(-3).map((x) => `${{ start: '🔧 수리 시작', cancel: '⏸ 수리 취소', hold: '💤 보류', unhold: '▶ 보류 해제' }[x.action] || ''} ${fmtMD(x.date)}${x.time ? ' ' + x.time : ''}`).join(' → ');
}
/** 수리 시작 / 취소. 기록 객체를 바로 바꿈 */
function setRepairing(s, on) {
  s.repairing = on;
  s.stageLog = [...(s.stageLog || []), { action: on ? 'start' : 'cancel', date: todayKey(), time: nowHM() }];
}
function siteDisplayEnd(s, today = todayKey()) { return s.endDate || maxKey(siteStatus(s, today) === 'hold' && s.hold.date && s.hold.date < today ? s.hold.date : today, s.startDate); }
/** 수리 보류 / 해제 (기록 객체를 바로 바꿈) */
function setHold(s, on, note = '') {
  if (on) s.hold = { date: todayKey(), note };
  else delete s.hold;
  s.stageLog = [...(s.stageLog || []), { action: on ? 'hold' : 'unhold', date: todayKey(), time: nowHM() }];
}
function siteDays(s, today = todayKey()) {
  const st = siteStatus(s, today);
  if (st === 'planned') return s.endDate ? daysBetween(s.startDate, s.endDate) + 1 : 0;
  if (st === 'hold') return Math.max(1, daysBetween(s.startDate, siteDisplayEnd(s, today)) + 1);
  return daysBetween(s.startDate, st === 'done' ? s.endDate : today) + 1;
}
function siteDurationText(s) {
  const k = K(s), st = siteStatus(s), days = siteDays(s);
  if (st === 'done') return `${k.status.done} · ${days}일 걸림`;
  if (st === 'planned') return `${k.status.planned} · ${fmtMD(s.startDate)}`;
  if (st === 'hold') return `보류 중${s.hold?.date ? ` · ${fmtMD(s.hold.date)}부터` : ''}${s.hold?.note ? ` · ${s.hold.note}` : ''}`;
  if (st === 'waiting') return `입고됨 · 수리 대기 ${days}일째${s.endDate ? ` (${fmtMD(s.endDate)} 출고 예정)` : ''}`;
  return `${k.status.active} · ${days}일째${s.endDate ? ` (${fmtMD(s.endDate)} ${s.kind === 'production' ? '완료' : '출고'} 예정)` : ''}`;
}
function sitePeriodText(s) {
  if (s.kind === 'production') return `${fmtMD(s.startDate)} 시작 ~ ${s.endDate ? fmtMD(s.endDate) + ' 완료' : '생산 중'}`;
  if (!s.endDate && siteStatus(s) === 'hold') return `${fmtMD(s.startDate)} 입고`;
  return `${fmtMD(s.startDate)} 입고 ~ ${s.endDate ? fmtMD(s.endDate) + ' 출고' : { waiting: '수리 대기' }[siteStatus(s)] || '수리 중'}`;
}

function emptyDevice(from, kind) {
  return {
    model: from?.model || '', maker: from?.maker || '', cameraIp: '', camera: '', router: '', usim: '',
    openDate: kind === 'production' ? (from?.openDate || '') : '', openUnknown: false, usimExp: '',
    note: '', history: [], moves: [], // moves: 현장 이동 기록 [{date, from, to, reason}]
    failed: false, failDate: '', failReason: '', failDisp: '', // 수리 불가 판정
  };
}
function deviceFilled(d) { return ['model', 'maker', 'cameraIp', 'camera', 'router', 'usim'].some((f) => d[f]); }
/* ---------- 수리비 (부가세 10%) ---------- */
const VAT_RATE = 0.1;
function won(n) { return `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`; }
function parseWon(v) { const n = Number(String(v ?? '').replace(/[^\d]/g, '')); return Number.isFinite(n) ? n : 0; }
/** cost: 입력 금액, mode: 'excl'(부가세 별도 = 공급가액 입력) | 'incl'(부가세 포함 금액 입력) */
function costBreakdown(cost, mode) {
  const amt = parseWon(cost);
  if (!amt) return null;
  if (mode === 'incl') { const supply = Math.round(amt / (1 + VAT_RATE)); return { supply, vat: amt - supply, total: amt }; }
  const vat = Math.round(amt * VAT_RATE);
  return { supply: amt, vat, total: amt + vat };
}
function costOf(rec) { return rec.kind === 'repair' && !rec.costFree ? costBreakdown(rec.cost, rec.costMode) : null; }
const FAIL_DISP = { '': '처리 미정', site: '현장 반송', company: '회사 처리' };
function failSummary(devs) {
  const f = devs.filter((d) => d.failed);
  if (!f.length) return '';
  const c = { site: 0, company: 0, '': 0 };
  f.forEach((d) => { c[d.failDisp in c ? d.failDisp : '']++; });
  const parts = Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${FAIL_DISP[k]} ${n}`);
  return `⛔ 수리 불가 <b>${f.length}대</b> <span class="muted">(${parts.join(' · ')})</span>`;
}
function siteDevices(s) { return (s.devices || []).filter(deviceFilled); }
function siteDeviceCount(s) { return siteDevices(s).length; }
function sitesOfKind(kind) { return state.sites.filter((s) => (s.kind || 'repair') === kind); }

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
function sitesOnDate(k) { return state.sites.filter((s) => s.startDate <= k && k <= siteDisplayEnd(s)); }
function siteWorkLogs(s) {
  const logs = Object.values(state.entries).filter((e) => (e.siteIds || []).includes(s.id));
  return { days: logs.length, minutes: logs.reduce((a, e) => a + workedMinutes(e), 0) };
}
function nextSiteColor() {
  const used = state.sites.filter((s) => siteStatus(s) !== 'done').map((s) => s.color);
  for (let i = 0; i < SITE_COLORS.length; i++) if (!used.includes(i)) return i;
  return state.sites.length % SITE_COLORS.length;
}

/* ---------- 무상기간 ---------- */
/** 개통일 + N개월 - 1일 (예: 2026-03-15 개통, 12개월 → 2027-03-14 까지 무상) */
function warrantyEnd(openDate, months = state.settings.warrantyMonths) {
  const d = fromKey(openDate);
  const t = new Date(d.getFullYear(), d.getMonth() + Number(months), d.getDate());
  if (t.getDate() !== d.getDate()) { t.setDate(0); return toKey(t); } // 말일 보정 (예: 2/29)
  t.setDate(t.getDate() - 1);
  return toKey(t);
}
/** 수리 보증 종료일: 출고일 + N개월 - 1일 (기본 1개월) */
function repairWarrantyEnd(endDate) { return warrantyEnd(endDate, state.settings.repairWarrantyMonths); }
/** 이 제품이 이전 수리의 보증기간 안에 다시 들어왔는지 */
function repairCoverage(dev, refKey, excludeId) {
  for (const f of ['camera', 'router']) {
    for (const h of findSerial(dev[f], excludeId)) {
      const r = h.rec;
      if (r.kind === 'repair' && r.endDate && r.endDate <= refKey && refKey <= repairWarrantyEnd(r.endDate)) {
        return { end: repairWarrantyEnd(r.endDate), rec: r };
      }
    }
  }
  return null;
}
/**
 * 기준일(수리는 입고일, 생산은 오늘)에 무상인지 판단
 *  1) 라우터 개통일 + 12개월 이내 → 무상 (제품 보증)
 *  2) 이전 수리 출고일 + 1개월 이내에 다시 입고 → 무상 (수리 보증)
 */
function warrantyInfo(dev, refKey, excludeId) {
  const prodEnd = dev.openDate ? warrantyEnd(dev.openDate) : null;
  if (prodEnd && refKey <= prodEnd) return { state: 'free', why: 'product', end: prodEnd };
  const rc = repairCoverage(dev, refKey, excludeId);
  if (rc) return { state: 'free', why: 'repair', end: rc.end, rec: rc.rec };
  if (!prodEnd) return { state: 'none' };
  return { state: 'paid', end: prodEnd };
}
function warrantyRef(s, startOverride) {
  return s.kind === 'production' ? todayKey() : (startOverride || s.startDate || todayKey());
}
function warrantyChip(dev, refKey, excludeId) {
  const w = warrantyInfo(dev, refKey, excludeId);
  if (w.state === 'none') return `<span class="w-chip none">${dev.openUnknown ? '개통일 없음' : '개통일 미입력'}</span>`;
  if (w.state === 'free' && w.why === 'repair') return `<span class="w-chip free" title="${escapeHTML(w.rec.name)} 수리 보증">무상(수리보증) · ~${fmtYMD(w.end)}</span>`;
  if (w.state === 'free') return `<span class="w-chip free">무상 · ~${fmtYMD(w.end)}</span>`;
  return `<span class="w-chip paid">유상 · ${fmtYMD(w.end)} 만료</span>`;
}
function warrantyCounts(s) {
  const c = { free: 0, paid: 0, none: 0 };
  siteDevices(s).forEach((d) => c[warrantyInfo(d, warrantyRef(s), s.id).state]++);
  return c;
}
function repairWarrantyHTML(s, long) {
  if (s.kind !== 'repair') return '';
  const months = state.settings.repairWarrantyMonths;
  if (!s.endDate) return long ? `<span class="muted">🧾 출고일을 넣으면 수리 보증(출고일로부터 ${months}개월)이 계산돼요</span>` : '';
  const end = repairWarrantyEnd(s.endDate);
  const left = daysBetween(todayKey(), end);
  if (left < 0) return `🧾 수리 보증 <span class="w-chip none">${fmtYMD(end)} 만료</span>`;
  return `🧾 수리 보증 <span class="w-chip free">~${fmtYMD(end)} · ${left === 0 ? '오늘까지' : `D-${left}`}</span>${long ? ` <span class="muted">(출고일로부터 ${months}개월)</span>` : ''}`;
}
function warrantyCountsHTML(c) {
  const parts = [];
  if (c.free) parts.push(`<span class="w-chip free">무상 ${c.free}</span>`);
  if (c.paid) parts.push(`<span class="w-chip paid">유상 ${c.paid}</span>`);
  if (c.none) parts.push(`<span class="w-chip none">미입력 ${c.none}</span>`);
  return parts.join(' ');
}

/* ---------- 시리얼 조회 (생산 기록 / 수리 이력) ---------- */
/* 시리얼 색인: 기록이 많아도 빠르게 (기록이 바뀌면 다시 만듦) */
let serialIdx = null, serialIdxKey = '';
function serialIndex() {
  const key = `${sitesVer}|${state.sites.length}`;
  if (serialIdx && serialIdxKey === key) return serialIdx;
  serialIdx = new Map(); serialIdxKey = key;
  state.sites.forEach((rec) => (rec.devices || []).forEach((d, idx) => {
    const cur = new Set(SERIAL_FIELDS.map((f) => normSerial(d[f])).filter(Boolean));
    const old = new Set((d.history || []).map((h) => normSerial(h.from)).filter((v) => v && !cur.has(v)));
    const add = (k, isOld) => { let l = serialIdx.get(k); if (!l) serialIdx.set(k, l = []); l.push({ rec, dev: d, idx, old: isOld }); };
    cur.forEach((k) => add(k, false)); old.forEach((k) => add(k, true));
  }));
  return serialIdx;
}
function findSerial(serial, excludeId) {
  const k = normSerial(serial);
  if (!k) return [];
  return (serialIndex().get(k) || []).filter((h) => h.rec.id !== excludeId && state.sites.includes(h.rec))
    .sort((a, b) => b.rec.startDate.localeCompare(a.rec.startDate));
}
/** 기록이 가리키는 현장: 수리는 현장명, 생산은 납품처(없으면 이름) */
function siteNameOf(rec) { return ((rec.kind === 'production' ? prodSite(rec) || rec.name : rec.name) || '').trim(); }
/** 생산 납품처: 현장명이 있으면 현장, 없으면 회사명 (현장 미정) */
function prodSite(r) { return ((r.address || r.bizName) || '').trim(); }
/** 예전 생산 기록: '납품처' 한 칸 → 회사명으로 옮김 (현장명은 비움) */
function migrateProdBiz() {
  let n = 0;
  state.sites.forEach((r) => {
    if (r.kind !== 'production' || r.prodSplit) return;
    if (r.address && !r.bizName) { r.bizName = r.address; r.address = ''; }
    r.prodSplit = 1; n++;
  });
  if (n) saveSites();
}
function sameSite(a, b) { const k = (v) => String(v || '').replace(/\s+/g, ''); return k(a) === k(b); }
function devSerials(dev) { return SERIAL_FIELDS.map((f) => dev[f]).filter(Boolean); }
/** 이 제품이 전에 있던 현장 (가장 최근 다른 기록 기준) */
function previousSiteOf(dev, excludeId) {
  const seen = new Map();
  devSerials(dev).forEach((v) => findSerial(v, excludeId).forEach((h) => { if (!h.old) seen.set(h.rec.id, h); }));
  const list = [...seen.values()].sort((a, b) => b.rec.startDate.localeCompare(a.rec.startDate));
  for (const h of list) {
    const lastMove = (h.dev.moves || []).at(-1);
    const name = lastMove?.to || siteNameOf(h.rec);
    if (name) return { name, rec: h.rec };
  }
  return null;
}
/** 같은 제품(시리얼)이 들어 있던 다른 수리 기록. before=true면 기준일 이전 것만 */
function otherRepairsOf(dev, excludeId) {
  const seen = new Map();
  SERIAL_FIELDS.forEach((f) => findSerial(dev[f], excludeId).forEach((h) => { if (h.rec.kind === 'repair' && !seen.has(h.rec.id)) seen.set(h.rec.id, h); }));
  return [...seen.values()].sort((a, b) => b.rec.startDate.localeCompare(a.rec.startDate) || (b.rec.createdAt || 0) - (a.rec.createdAt || 0));
}
const isBefore = (r, refKey, refCreated) => r.startDate < refKey || (r.startDate === refKey && (r.createdAt || 0) < (refCreated || Infinity));
/** 이전 수리 한 건: 입고~출고, 수리 내용, 교체 부품, 판정, 수리비 */
function priorRepairRowHTML(h, serial, refKey) {
  const r = h.rec, d = h.dev;
  const inW = refKey && r.endDate && r.endDate <= refKey && refKey <= repairWarrantyEnd(r.endDate);
  const parts = (d.history || []).filter((x) => x.date >= r.startDate && (!r.endDate || x.date <= r.endDate)).map((x) => PART_LABEL[x.part]);
  const cost = r.costFree ? '무상' : costOf(r) ? `수리비 ${won(costOf(r).total)}${siteDeviceCount(r) > 1 ? ` (${siteDeviceCount(r)}대 합계)` : ''}` : '';
  return `<button type="button" class="pr-row" ${serial ? `data-trace="${escapeHTML(serial)}"` : 'disabled'}>
    <span class="pr-date">${fmtYMD(r.startDate)}${r.endDate ? ` ~ ${fmtYMD(r.endDate)}` : ` · ${K(r).status[siteStatus(r)]}`}${inW ? ' <i class="pr-w">🛡️ 보증 기간 중</i>' : ''}</span>
    <span class="pr-site">🏗️ ${escapeHTML(r.name || '(현장 없음)')}</span>
    ${d.note ? `<span class="pr-note">🛠️ ${escapeHTML(d.note)}</span>` : ''}
    ${parts.length || d.failed || cost ? `<span class="pr-sub">${parts.length ? `🔁 ${[...new Set(parts)].join('·')} 교체 ` : ''}${d.failed ? '⛔ 수리 불가 ' : ''}${cost ? `💰 ${cost}` : ''}</span>` : ''}
  </button>`;
}
function priorRecordsHTML(dev, excludeId, idx) {
  const seen = new Map();
  SERIAL_FIELDS.forEach((f) => findSerial(dev[f], excludeId).forEach((h) => seen.set(h.rec.id, h.rec)));
  if (!seen.size) return '';
  const refKey = (siteEditor.open && siteForm.startDate?.value) || siteDraft?.startDate || todayKey();
  const refCreated = siteDraft?.createdAt;
  const reps = siteDraft?.kind === 'repair' ? otherRepairsOf(dev, excludeId) : [];
  const before = reps.filter((h) => isBefore(h.rec, refKey, refCreated));
  const after = reps.length - before.length;
  const others = [...seen.values()].filter((r) => r.kind !== 'repair' || !reps.length).sort((a, b) => b.startDate.localeCompare(a.startDate))
    .map((r) => `${K(r).icon} ${escapeHTML(r.name)} (${fmtYMD(r.startDate)})`);
  const serial = devSerials(dev)[0];
  const allBtn = serial ? ` <button type="button" class="link-btn" data-trace="${escapeHTML(serial)}">전체 이력</button>` : '';
  let html = '';
  if (before.length) {
    html += `<div class="prior-box"><div class="prior-head"><b>🔁 전에 수리한 제품 · ${before.length}번</b>${allBtn}</div>
      ${(() => { const w = before.find((h) => h.rec.endDate && h.rec.endDate <= refKey && refKey <= repairWarrantyEnd(h.rec.endDate)); return w ? `<div class="pr-warn">🛡️ <b>수리 보증 기간 안에 다시 들어왔어요.</b><br>${fmtYMD(w.rec.endDate)} 출고 → ${fmtYMD(repairWarrantyEnd(w.rec.endDate))}까지 무상 (출고 후 ${daysBetween(w.rec.endDate, refKey)}일 만에 재입고)</div>` : ''; })()}
      ${before.slice(0, 3).map((h) => priorRepairRowHTML(h, serial, refKey)).join('')}
      ${before.length > 3 ? `<small class="muted">그 전에도 ${before.length - 3}번 더 있어요 (전체 이력에서 볼 수 있어요)</small>` : ''}
      ${after ? `<small class="muted">이 기록 뒤에도 ${after}번 더 수리됐어요</small>` : ''}</div>`;
  } else if (after) {
    html += `<div class="prior-box later"><div class="prior-head"><b>📜 이 기록 뒤에 ${after}번 더 수리됐어요</b>${allBtn}</div></div>`;
  }
  if (others.length) html += `📜 ${reps.length ? '생산 기록' : '이전 기록'}: ${others.slice(0, 4).join(' · ')}${others.length > 4 ? ` 외 ${others.length - 4}건` : ''}${before.length || after ? '' : allBtn}`;
  // 다른 현장에서 쓰던 제품인지
  const cur = siteEditor.open && siteDraft ? (siteDraft.kind === 'production' ? siteForm.address?.value || siteForm.bizName?.value || siteForm.name?.value : siteForm.name?.value) || '' : '';
  const prev = previousSiteOf(dev, excludeId);
  const moved = (dev.moves || []).some((m) => sameSite(m.from, prev?.name) && sameSite(m.to, cur));
  if (prev && cur.trim() && !sameSite(prev.name, cur) && idx != null) {
    html += moved
      ? `<div class="move-alert done">🚚 <b>${escapeHTML(prev.name)}</b> → <b>${escapeHTML(cur)}</b> 이동 기록됨</div>`
      : `<div class="move-alert">🚚 전에 <b>${escapeHTML(prev.name)}</b>에서 쓰던 제품이에요 (${fmtYMD(prev.rec.startDate)} ${K(prev.rec).label}). 지금 현장 <b>${escapeHTML(cur.trim())}</b>와 달라요.
          <button type="button" class="btn btn-primary mini" data-move-quick="${idx}" data-from="${escapeHTML(prev.name)}">이동 기록 남기기</button></div>`;
  }
  return html;
}

/* =========================================================
 * 화면 (Views)
 * ========================================================= */
const viewEl = document.getElementById('view');
const TAB_OF = { home: 'home', calendar: 'calendar', repair: 'repair', production: 'production', attend: '', logs: '', stats: '', settings: '', contacts: '', drafts: '', calset: 'calendar', biz: 'sites', site: 'sites', sites: 'sites', homeset: '', report: '' };
const TITLE_OF = { attend: '출퇴근', home: '업무일지', calendar: '캘린더', repair: '수리', production: '생산', logs: '일지 목록', stats: '통계', settings: '설정', contacts: '거래처', drafts: '임시저장', calset: '연차·달력', biz: '회사 관리', site: '현장', sites: '현장', homeset: '홈 화면 편집', report: '업무 보고서' };
let lastView = null;
let enterTimer;

/** 📔 일지를 다이어리처럼 보기 (설정 · 기본 켬) — 보기만 바뀌고 기능은 그대로 */
const DIARY_PAPERS = [
  { id: 'cream', label: '줄노트' },
  { id: 'grid', label: '모눈' },
  { id: 'kraft', label: '크라프트' },
  { id: 'pink', label: '벚꽃' },
  { id: 'night', label: '밤하늘' },
];
function diaryPaper() { const v = state.settings.diaryPaper; return DIARY_PAPERS.some((p) => p.id === v) ? v : 'cream'; }
function applyDiaryLook() {
  document.body.classList.toggle('diary', state.settings.diaryLook !== false);
  document.body.dataset.paper = diaryPaper();
}
function render() {
  applyDiaryLook();
  const animate = state.view !== lastView;
  lastView = state.view;
  document.querySelectorAll('.tab[data-view]').forEach((t) => t.classList.toggle('active', t.dataset.view === TAB_OF[state.view]));
  updateTopClock();
  document.getElementById('pageTitle').textContent = TITLE_OF[state.view];
  updateBell();
  ({
    home: renderHome, calendar: renderCalendar, repair: () => renderRecords('repair'), production: () => renderRecords('production'),
    attend: renderAttend, logs: renderLogs, stats: renderStats, settings: renderSettings, contacts: renderContacts, drafts: renderDrafts, calset: renderCalSettings, biz: renderBiz, site: () => renderSite(), sites: () => renderSites(), homeset: renderHomeSet, report: renderReport,
  })[state.view]();
  document.body.classList.toggle('cover-home-on', !!viewEl.querySelector('.cover-home'));
  if (animate) {
    viewEl.classList.remove('enter');
    void viewEl.offsetWidth; // 애니메이션 재시작
    viewEl.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => viewEl.classList.remove('enter'), 700);
  }
}
/* 뒤로가기용 화면 기록: 홈이 맨 아래, 화면을 옮길 때마다 쌓임 */
let navStack = [], navCur = null, navPopping = false;
function go(view) {
  if (view === 'menu') { openDrawer(); return; } // 예전 메뉴 화면 → 왼쪽 위 메뉴
  const prev = navCur || { view: state.view || 'home', siteKey: state.siteKey };
  state.view = view; render(); window.scrollTo({ top: 0 });
  const cur = { view, siteKey: state.siteKey };
  if (!navPopping) {
    if (view === 'home') navStack = [];
    else if (prev.view !== cur.view || (view === 'site' && prev.siteKey !== cur.siteKey)) {
      navStack.push(prev);
      if (navStack.length > 30) navStack.shift();
    }
  }
  navCur = cur;
}

/* =========================================================
 * 알림 (임시저장글, 백업, 오래 대기 중인 수리) · 왼쪽 메뉴
 * ========================================================= */
const NOTI_KEY = 'worklog.noti.v1'; // { backupSnooze: ts, waitSeen: 'id,id' }
function notiState() { return loadJSON(NOTI_KEY, {}); }

/* ---------- 📣 새 기능 안내 ----------
 * 새 버전을 올릴 때 맨 앞에 한 줄씩 더함 (v: 앱 버전 · 웹도 같은 번호로 보여 줌).
 * 아직 안 본 안내가 있으면 🔔·홈 '확인할 것' 맨 위에 "새 기능이 생겼어요"가 뜨고, 보면 사라짐. 설정에서 언제든 다시 봄.
 */
const WHATS_NEW = [
  { v: '1.0.24', date: '2026-12-30', items: [
    ['📱', '커버 화면 위젯', '안드로이드 앱에서만 돼요. 갤럭시 Z 플립을 접은 채로 근무 시간과 남은 할 일을 보고 출근·퇴근을 눌러요. 휴대폰 설정 › 커버 화면 › 위젯에서 ‘업무일지 오늘’을 켜 주세요.'],
    ['🎤', '접은 채로 말로 일지 쓰기', '커버 화면 위젯의 ‘말로 일지 쓰기’를 누르고 말해요. 글을 보고 저장을 누르면, 업무일지를 열 때 오늘 일지에 들어가요. ‘내일’ 뒤에 말한 것은 내일 할 일로 들어가요.'],
  ] },
  { v: '1.0.23', date: '2026-12-28', items: [
    ['💌', '편지가 퇴근을 바로 알아요', '홈에서 퇴근을 누르고 바로 편지를 열면 아직 근무 중이라고 쓰던 것을 고쳤어요.'],
  ] },
  { v: '1.0.22', date: '2026-12-28', items: [
    ['🏠', '싯딤의 상자 홈과 연결', '안드로이드 앱에서만 돼요. 싯딤의 상자 홈에서 근무 시간과 오늘 할 일을 보고, 출근·퇴근과 끝낸 일을 바로 적어요. 홈의 ‘업무일지 연결하기’를 눌러 시작하고, 설정에서 끊을 수 있어요.'],
    ['💌', '하루 끝 편지', '퇴근한 뒤 홈의 봉투를 누르면 샬레 로비의 학생이 오늘 하루에 대해 짧은 편지를 써 줘요. 설정 › 싯딤의 상자 홈에서도 열 수 있어요.'],
  ] },
  { v: '1.0.21', date: '2026-12-27', items: [
    ['🤖', '업무 비서', '위쪽 로봇 단추를 누르고 "이번 주 한 일 정리해 줘", "연차 며칠 남았어?", "강남빌딩 언제 갔어?"처럼 물어보세요. "오늘 카메라 교체했다고 적어 줘"라고 하면 일지에 적어요.'],
    ['🌸', '샬레 로비와 이어져요', '안드로이드 앱에서만 돼요. 샬레 로비 2.2 이상에 받아 둔 AI로 일지를 짧게 정리하고 자유롭게 묻고 답해요. 로비에서 "업무일지에서 이번 주 한 일 알려 줘"라고 해도 여기서 답해요. 내용은 휴대폰 밖으로 나가지 않아요.'],
  ] },
  { v: '1.0.20', date: '2026-12-26', items: [
    ['🌸', '샬레 로비에서 말로 일지 쓰기', '안드로이드 앱에서만 돼요. 샬레 로비 앱의 아로나에게 "오늘 강남빌딩 카메라 교체했다고 업무일지에 적어 줘"라고 하면, 업무일지를 열 때 그날 일지 밑에 들어가요.'],
  ] },
  { v: '1.0.19', date: '2026-12-25', items: [
    ['📣', '새 기능 안내', '업데이트하면 이렇게 바뀐 것을 알려 드려요. 설정 › 새 기능 안내에서 언제든 다시 볼 수 있어요.'],
  ] },
  { v: '1.0.18', date: '2026-12-25', items: [
    ['📥', '엑셀로 일지 한꺼번에 올리기', '회사 엑셀·이카운트 파일(.xlsx·.csv)을 올리면 칸을 알아서 맞추고, 미리 본 뒤 날짜별 일지에 넣어요. 일지 목록 화면이나 설정에서 열어요.'],
  ] },
  { v: '1.0.17', date: '2026-12-19', items: [
    ['📲', '플렉스 자동 출퇴근이 꺼져 있으면 알려 줘요', '🔔에 알림이 뜨고, 켜기를 누르면 바로 켜는 화면으로 가요.'],
    ['💾', '일주일마다 백업 파일 자동 저장', '내 파일 › 다운로드 › 업무일지에 저장돼요. 앱을 지워도 파일은 남아요.'],
  ] },
  { v: '1.0.16', date: '2026-12-19', items: [
    ['💾', '백업 알림 기간 직접 입력', '설정 › 백업 파일 저장에서 "직접 입력"을 고르고 1~365일을 넣어요.'],
  ] },
  { v: '1.0.15', date: '2026-12-19', items: [
    ['🏢', '회사 다닌 기록', '출퇴근 화면 달력 아래에 입사 며칠째, 총 근무일·근무 시간·잔업, 평균 출퇴근, 월별 표가 나와요.'],
    ['🏖️', '주말·공휴일은 일지 알림 안 받기', '설정 › 업무일지에서 켜고 끌 수 있어요 (처음부터 켜져 있어요).'],
  ] },
  { v: '1.0.14', date: '2026-12-18', items: [
    ['📔', '일지 다이어리 모양', '손글씨 글꼴과 줄 공책 모양이에요. 종이 5가지는 설정 › 업무일지에서 골라요.'],
    ['💾', '백업 알림 기간 고르기', '끔·3·7·14·30일 중에 골라요.'],
    ['🎨', '달력 색 코드 입력', '연차·달력 화면에서 🎨를 누르고 #FF6B6B처럼 넣어요. 써 본 색은 남아요.'],
    ['📲', '플렉스 자동 퇴근 고침', '화면을 켜 둔 동안 1분마다 확인하고, 문구가 다른 플렉스 알림도 내용을 남겨요.'],
  ] },
];
function whatsNewUnseen() {
  const seen = state.settings.whatsNewSeen || '';
  return WHATS_NEW.filter((x) => verCmp(x.v, seen) > 0);
}
function verCmp(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
const wnSheet = document.createElement('dialog');
wnSheet.className = 'sheet wn-sheet';
wnSheet.innerHTML = '<div class="sheet-body" id="wnBody"></div>';
document.body.appendChild(wnSheet);
function openWhatsNew(all = false) {
  const unseen = whatsNewUnseen();
  const list = all || !unseen.length ? WHATS_NEW : unseen;
  document.getElementById('wnBody').innerHTML = `<div class="sheet-head"><h2>📣 새 기능 안내</h2><button type="button" class="icon-btn" data-wn-close aria-label="닫기">✕</button></div>
    ${list.map((x) => `<section class="wn-ver"><b class="wn-v">${escapeHTML(x.v)} <small>${fmtYMD(x.date)}</small></b>
      ${x.items.map(([ic, t, d]) => `<div class="wn-item"><span class="wn-ic">${ic}</span><div><b>${escapeHTML(t)}</b><small>${escapeHTML(d)}</small></div></div>`).join('')}</section>`).join('')}
    ${!all && list.length < WHATS_NEW.length ? '<button type="button" class="link-btn" data-wn-all>지난 안내도 보기 ›</button>' : ''}
    <button type="button" class="btn btn-primary btn-block" data-wn-close style="margin-top:14px">확인했어요</button>`;
  // 본 것으로 표시
  state.settings.whatsNewSeen = WHATS_NEW[0].v;
  saveSettings();
  if (!wnSheet.open) wnSheet.showModal();
  if (typeof updateBell === 'function') updateBell();
}
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-wn-open]')) openWhatsNew(true); });
wnSheet.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t === wnSheet || t.closest('[data-wn-close]')) { wnSheet.close(); render(); return; }
  if (t.closest('[data-wn-all]')) openWhatsNew(true);
});
// 처음 쓰는 사람(기록이 없음)은 지난 안내를 띄우지 않음
if (!state.settings.whatsNewSeen && !Object.keys(state.entries).length && !state.sites.length) { state.settings.whatsNewSeen = WHATS_NEW[0].v; saveSettings(); }
function saveNotiState(v) { safeSet(NOTI_KEY, JSON.stringify(v)); }
const WAIT_DAYS = 7;
/** 수리 기록을 열고 수리비 칸으로 바로 이동 */
function openCostOf(id) {
  openRecordEditor(id);
  setTimeout(() => { const c = siteForm.querySelector('.cost-card'); if (c) { c.scrollIntoView({ block: 'start', behavior: 'smooth' }); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 1600); } }, 250);
}
function repairsWithoutCost() {
  const from = addDaysKey(todayKey(), -90);
  return sitesOfKind('repair')
    .filter((r) => r.endDate && r.endDate >= from && !r.costFree && !(Number(r.cost) > 0) && (r.devices || []).some((d) => deviceFilled(d) && !d.failed))
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
}
/** 주말·공휴일은 일지 알림 안 받기 (설정 · 기본 켬) */
function skipLogRemind(k) {
  if (state.settings.weekendLogRemind) return false;
  const w = fromKey(k).getDay();
  return w === 0 || w === 6 || !!holidayOf(k);
}
function notifications() {
  const out = [];
  const ns = notiState();
  // 📣 새 기능 안내 (안 본 게 있으면 맨 위)
  const wn = whatsNewUnseen();
  if (wn.length) out.push({ id: 'whatsnew', icon: '📣', title: `새 기능이 생겼어요 · ${wn[0].v}`, sub: wn.flatMap((x) => x.items.map((i) => i[1])).slice(0, 3).join(' · '), action: 'whatsnew', btn: '보기' });
  // 임시저장글
  // 출퇴근은 찍혔는데 일지가 빈 날 (최근 7일)
  const nolog = [];
  for (let i = 0; i <= 7; i++) {
    const d = addDaysKey(todayKey(), -i), e = state.entries[d];
    if (skipLogRemind(d)) continue;
    if (e?.start && e.end && !e.wip && !entryHasText(e)) nolog.push(d);
  }
  const nologSig = nolog.join(',');
  if (nolog.length && nologSig !== ns.nologSeen) {
    out.push({ id: 'nolog', icon: '📒', title: nolog.length === 1 ? `${fmtDateKo(nolog[0])} 일지를 아직 안 썼어요` : `일지를 안 쓴 날 ${nolog.length}일`,
      sub: nolog.length === 1 ? '출퇴근은 기록됐어요 · 한 일을 적어 두세요' : nolog.slice(0, 4).map(fmtMD).join(', ') + (nolog.length > 4 ? ' …' : ''),
      action: 'entry:' + nolog[0], btn: '쓰기', dismiss: 'nolog', sig: nologSig });
  }
  wipEntries().slice(0, 3).forEach((e) => out.push({ id: 'entry-' + e.date, icon: '✏️', title: `${fmtDateKo(e.date)} 일지 작성 중`, sub: `저장돼 있어요 · ${timeAgo(e.updatedAt || Date.now())} · 다 쓰면 작성 완료`, action: 'entry:' + e.date, btn: '이어 쓰기' }));
  loadRecDrafts().forEach((x) => {
    const k = KIND[x.draft.kind || 'repair'];
    out.push({ id: x.did, icon: '📝', title: `${k.icon} ${x.draft.name || '(이름 없음)'} 작성 중`, sub: `${k.label} 임시저장 · 제품 ${(x.draft.devices || []).filter(deviceFilled).length}대 · ${timeAgo(x.savedAt)}`, draft: x.did, btn: '이어서' });
  });
  // 오래 대기 중인 수리
  const waiting = sitesOfKind('repair').filter((r) => siteStatus(r) === 'waiting' && siteDays(r) > WAIT_DAYS);
  const sig = waiting.map((r) => r.id).sort().join(',');
  if (waiting.length && sig !== ns.waitSeen) {
    out.push({ id: 'wait', icon: '⏳', title: `수리 시작 전 ${WAIT_DAYS}일 넘은 곳 ${waiting.length}곳`, sub: waiting.slice(0, 3).map((r) => `${r.name} ${siteDays(r)}일`).join(' · '), go: 'repair', btn: '보기', dismiss: 'wait', sig });
  }
  // 유심 만료 (제품마다 가장 최근 기록 기준, 30일 이내 또는 지남)
  const exp = usimExpiring();
  const usig = exp.map((x) => `${x.key}:${x.exp}`).sort().join(',');
  if (exp.length && usig !== ns.usimSeen) {
    out.push({ id: 'usim', icon: '⏳', title: `유심 만료 임박 ${exp.length}대`, sub: exp.slice(0, 3).map((x) => `${x.name} ${fmtYMD(x.exp)}${x.days < 0 ? ' (지남)' : ` (D-${x.days})`}`).join(' · '), go: x0go(exp), btn: '보기', dismiss: 'usim', sig: usig });
  }
  // 출고했는데 수리비를 안 적은 수리 (최근 90일)
  const noCost = repairsWithoutCost();
  const csig = noCost.map((r) => r.id).sort().join(',');
  if (noCost.length && csig !== ns.costSeen) {
    out.push({ id: 'nocost', icon: '💰', title: `출고했는데 수리비가 비어 있어요 ${noCost.length}곳`, sub: noCost.slice(0, 3).map((r) => `${r.name} (${fmtYMD(r.endDate)} 출고)`).join(' · '), action: `rec:${noCost[0].id}`, btn: noCost.length > 1 ? '첫 번째부터' : '입력하기', dismiss: 'cost', sig: csig });
  }
  // 종료한 현장에 남은 제품
  if (typeof closedSitesWithStock === 'function') {
    const cs = closedSitesWithStock();
    const ssig = cs.map((x) => `${x.s.key}:${x.n}`).sort().join(',');
    if (cs.length && ssig !== ns.closedSeen) out.push({ id: 'closed', icon: '🏁', title: `종료한 현장에 남은 제품 ${cs.reduce((a, x) => a + x.n, 0)}대`, sub: cs.slice(0, 3).map((x) => `${x.s.name} ${x.n}대`).join(' · ') + ' · 이동이나 폐기로 정리해 주세요', action: `site:${cs[0].s.name}`, btn: '보기', dismiss: 'closed', sig: ssig });
  }
  // 현장에 나가 있는 제품 무상기간 끝남 (제품 30일 · 수리 보증 7일 전부터)
  const wend = typeof warrantyEnding === 'function' ? warrantyEnding() : [];
  const wsig = wend.map((x) => `${x.key}:${x.w.end}`).sort().join(',');
  if (wend.length && wsig !== ns.wendSeen) {
    const bySite = [...wend.reduce((m, x) => m.set(x.site, [...(m.get(x.site) || []), x]), new Map()).entries()];
    out.push({ id: 'wend', icon: '🛡️', title: `무상기간 끝나는 제품 ${wend.length}대`, sub: bySite.slice(0, 3).map(([n, xs]) => `${n} ${xs.length}대 (D-${Math.min(...xs.map((x) => x.d))})`).join(' · '), action: 'wend', btn: '보기', dismiss: 'wend', sig: wsig });
  }
  // 연차 사라지는 날 (입사 1년 이후 · 연차 기간 끝나기 60일 전부터)
  const li = leaveInfo();
  if (li && li.years >= 1 && li.left > 0) {
    const dl = daysBetween(todayKey(), li.end);
    const lsig = `${li.end}:${li.left}`;
    if (dl <= 60 && lsig !== ns.leaveSeen) out.push({ id: 'leaveexp', icon: '🌴', title: `연차 ${li.left}일이 ${fmtMD(li.end)}에 없어져요`, sub: `D-${dl} · 없어지기 전에 써 주세요`, go: 'calset', btn: '보기', dismiss: 'leave', sig: lsig });
  }
  // 앱: 플렉스 알림 읽기가 꺼져 있음
  const fo = typeof flexOffNotice === 'function' ? flexOffNotice() : null;
  if (fo && fo.sig !== ns.flexOffSeen) out.push(fo);
  // 백업 (설정에서 고른 기간마다)
  const bd = backupDue();
  if (bd && !(ns.backupSnooze && Date.now() < ns.backupSnooze)) {
    out.push({ id: 'backup', icon: '💾', title: bd.days === null ? '아직 백업한 적이 없어요' : `백업한 지 ${bd.days}일 지났어요`, sub: '휴대폰을 바꾸거나 데이터가 지워져도 백업 파일로 되살릴 수 있어요.', action: 'go-backup', btn: '백업하기', dismiss: 'backup' });
  }
  return out;
}
function usimExpiring(within = 30) {
  const latest = new Map();
  [...state.sites].sort((a, b) => (a.startDate || '').localeCompare(b.startDate || '')).forEach((rec) => {
    (rec.devices || []).forEach((d) => {
      const key = normSerial(d.usim) || normSerial(d.router) || normSerial(d.camera);
      if (key) latest.set(key, { key, rec, d });
    });
  });
  const today = todayKey();
  return [...latest.values()].filter((x) => x.d.usimExp).map((x) => ({
    key: x.key, exp: x.d.usimExp, name: x.rec.name, kind: x.rec.kind,
    days: Math.round((fromKey(x.d.usimExp) - fromKey(today)) / 86400000),
  })).filter((x) => x.days <= within).sort((a, b) => a.days - b.days);
}
function x0go(list) { return list[0]?.kind === 'production' ? 'production' : 'repair'; }
function updateBell() {
  const n = notifications().length;
  const b = document.getElementById('bellBadge');
  b.hidden = !n;
  b.textContent = n > 9 ? '9+' : n;
  document.getElementById('bellBtn').classList.toggle('has', !!n);
}
const notiSheet = document.getElementById('notiSheet');
function renderNoti() {
  const list = notifications();
  document.getElementById('notiBody').innerHTML = `
    <div class="noti-head"><b>🔔 알림 ${list.length ? `<small>${list.length}</small>` : ''}</b><button type="button" class="icon-btn" data-noti-close aria-label="닫기">✕</button></div>
    ${list.length ? list.map((x) => `
      <div class="noti-item">
        <span class="noti-icon">${x.icon}</span>
        <div class="noti-main"><b>${escapeHTML(x.title)}</b><small>${escapeHTML(x.sub)}</small>
          ${x.dismiss ? `<button type="button" class="link-btn" data-noti-dismiss="${x.dismiss}" data-sig="${escapeHTML(x.sig || '')}">${x.dismiss === 'backup' ? `${backupRemindDays()}일 동안 숨기기` : '확인함'}</button>` : ''}
        </div>
        <button type="button" class="btn btn-primary" ${x.draft ? `data-noti-draft="${x.draft}"` : x.go ? `data-noti-go="${x.go}"` : `data-noti-action="${x.action}"`}>${x.btn}</button>
      </div>`).join('') : '<p class="noti-empty">새 알림이 없어요 ✨</p>'}
    ${loadRecDrafts().length > 1 ? '<button type="button" class="link-btn noti-more" data-noti-go="drafts">임시저장글 모두 관리 ›</button>' : ''}`;
}
document.getElementById('bellBtn').addEventListener('click', () => { renderNoti(); notiSheet.showModal(); });
notiSheet.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t === notiSheet || t.closest('[data-noti-close]')) { notiSheet.close(); return; }
  const dm = t.closest('[data-noti-dismiss]');
  if (dm) {
    const ns = notiState();
    if (dm.dataset.notiDismiss === 'backup') ns.backupSnooze = Date.now() + backupRemindDays() * 86400000;
    else if (dm.dataset.notiDismiss === 'usim') ns.usimSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'cost') ns.costSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'closed') ns.closedSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'nolog') ns.nologSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'leave') ns.leaveSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'wend') ns.wendSeen = dm.dataset.sig;
    else if (dm.dataset.notiDismiss === 'flexoff') ns.flexOffSeen = dm.dataset.sig;
    else ns.waitSeen = dm.dataset.sig;
    saveNotiState(ns);
    if (dm.dataset.notiDismiss === 'backup' && typeof appRescheduleSoon === 'function') appRescheduleSoon();
    renderNoti(); updateBell();
    return;
  }
  const dr = t.closest('[data-noti-draft]');
  if (dr) { notiSheet.close(); openRecordEditor(null, null, null, dr.dataset.notiDraft); return; }
  const g = t.closest('[data-noti-go]');
  if (g) { notiSheet.close(); if (g.dataset.notiGo === 'repair') state.recFilter.repair = 'active'; go(g.dataset.notiGo); return; }
  const a = t.closest('[data-noti-action]');
  if (a) {
    notiSheet.close();
    if (a.dataset.notiAction === 'go-backup') go('settings');
    else if (a.dataset.notiAction.startsWith('entry:')) openEditor(a.dataset.notiAction.slice(6));
    else if (a.dataset.notiAction.startsWith('rec:')) openCostOf(a.dataset.notiAction.slice(4));
    else if (a.dataset.notiAction.startsWith('site:')) openSite(a.dataset.notiAction.slice(5));
    else if (a.dataset.notiAction === 'wend') openWarrantyEnding();
    else if (a.dataset.notiAction === 'whatsnew') { notiSheet.close(); openWhatsNew(); }
  }
});

const drawer = document.getElementById('drawer');
/** 그날 출퇴근 상태 (홈·위쪽 시계·메뉴·출퇴근 카드·일지가 모두 이걸로 판단)
 *  kind: working(근무 중) · done(출퇴근 다 있음) · noEnd(지난날 퇴근 없음) · endOnly(퇴근만 있음) · leave(연차·휴가만) · none */
function attStatus(e, k = todayKey()) {
  const leave = isLeave(e) ? TYPE_LABEL[e.type] : '';
  const wtype = e && e.type !== 'work' && WORK_LABEL[e.type] ? WORK_LABEL[e.type] : ''; // 재택 · 출장
  let kind = 'none';
  if (e?.start && e.end) kind = 'done';
  else if (e?.start) kind = k === todayKey() ? 'working' : 'noEnd';
  else if (e?.end) kind = 'endOnly';
  else if (leave) kind = 'leave';
  const extra = [wtype, kind !== 'leave' && leave].filter(Boolean).join(' · ');
  return { kind, start: e?.start || '', end: e?.end || '', min: liveWorked(e, k), leave, wtype, extra: extra ? ` · ${extra}` : '' };
}
/** 오늘 카드 제목·설명 */
function todayHead(st) {
  switch (st.kind) {
    case 'working': return { headline: fmtLong(st.min), sub: `근무 중 · ${st.start} 출근${st.extra}` };
    case 'done': return { headline: fmtLong(st.min), sub: `${st.start} ~ ${st.end} · 오늘 근무 완료${st.extra}` };
    case 'endOnly': return { headline: `${st.end} 퇴근`, sub: `출근 기록이 없어요 · 출근 시간을 넣어 주세요${st.extra}` };
    case 'leave': return { headline: st.leave, sub: '오늘은 쉬는 날이에요' };
    default: return { headline: '출근 전', sub: '' };
  }
}
function attendDesc() {
  const st = attStatus(state.entries[todayKey()]);
  return { working: `근무 중 · ${st.start} 출근`, done: `오늘 ${st.start} ~ ${st.end}`, endOnly: `오늘 ${st.end} 퇴근 · 출근 기록 없음`, leave: `오늘 ${st.leave}`, none: '출근 전 · 눌러서 출근 기록' }[st.kind] + (st.kind === 'leave' ? '' : st.extra);
}
function backupAgo() {
  const last = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
  if (!last) return '아직 백업 안 함';
  const d = Math.floor((Date.now() - last) / 86400000);
  return d <= 0 ? '오늘 백업함' : `${d}일 전 백업`;
}
const DRAWER_GROUPS = () => {
  const recD = loadRecDrafts();
  const repD = recD.filter((x) => (x.draft.kind || 'repair') === 'repair').length;
  const proD = recD.filter((x) => x.draft.kind === 'production').length;
  const sites = state.sites || [];
  const waiting = sites.filter((x) => siteStatus(x) === 'waiting').length;
  const active = sites.filter((x) => x.kind === 'repair' && siteStatus(x) === 'active').length;
  const hold = sites.filter((x) => siteStatus(x) === 'hold').length;
  const prodActive = sites.filter((x) => x.kind === 'production' && siteStatus(x) === 'active').length;
  const cnt = (k) => state.contacts.filter((c) => c.kind === k).length;
  const notiN = notifications().length;
  const wipN = wipEntries().length;
  const li = leaveInfo();
  return [
    ['바로가기', [
      ['assist', '🤖', '업무 비서', '일지·근무·연차·현장을 말로 묻고, 말로 적기'],
      ['attend', '⏰', '출퇴근', attendDesc()],
      ['home', '🏠', '홈', '수리·생산 현황'],
      ['sites', '🏗️', '현장', '생산 납품·수리를 현장별로 한곳에'],
      ['calendar', '📅', '캘린더', '입고·출고·연차·공휴일'],
      ['repair', '🔧', '수리', waiting || active || hold ? `대기 ${waiting} · 수리 중 ${active}${hold ? ` · 보류 ${hold}` : ''}` : '입고된 제품 수리 기록'],
      ['production', '🏭', '생산', prodActive ? `진행 중 ${prodActive}` : '생산 제품 · 유심 기록'],
    ]],
    ['기록', [
      ['noti', '🔔', '알림', notiN ? `확인할 알림 ${notiN}건` : '새 알림 없음', notiN],
      ['drafts', '📝', '임시저장글', `수리 ${repD} · 생산 ${proD}${wipN ? ` · 작성 중 일지 ${wipN}` : ''}`, repD + proD + wipN],
      ['logs', '📒', '업무일지 목록', '날짜별 일지 · 검색'],
      ['report', '🗒️', '업무 보고서', '주간·월간 한 일 모아서 복사 · 엑셀'],
      ['trace', '🔎', '통합 검색', '시리얼·현장·회사·담당자·연락처·일지'],
    ]],
    ['관리', [
      ['biz', '🏢', '회사 · 현장', `회사 ${bizSummary().length}곳 · 현장별 제품 현황`],
      ['contacts', '📇', '거래처 · 담당자', `수리 ${cnt('repair')}곳 · 생산 ${cnt('production')}곳`],
      ['stats', '📊', '통계', '근무시간 · 수리·생산 현황'],
      ['calset', '🎨', '연차 · 캘린더 설정', li ? `연차 남은 ${li.left}일 · 공휴일 ${holidayList().length}개` : `입사일 · 숫자 색 · 공휴일 ${holidayList().length}개`],
      ['settings', '⚙️', '설정 · 백업', backupAgo()],
    ]],
  ];
};
function renderDrawer() {
  const groups = DRAWER_GROUPS();
  const curTab = TAB_OF[state.view];
  const listed = groups.flatMap((g) => g[1]).some((i) => i[0] === state.view);
  document.getElementById('drawerBody').innerHTML = `
    <div class="drawer-head">
      <img src="icons/icon.svg" alt="" width="36" height="36" />
      <div><b>업무일지</b><small>${fmtDateKo(todayKey())}</small></div>
      <button type="button" class="icon-btn" data-drawer-close aria-label="닫기">✕</button>
    </div>
    <div class="drawer-quick">
      <button type="button" class="btn btn-primary" data-drawer-action="new-repair">＋ 입고</button>
      <button type="button" class="btn btn-primary alt" data-drawer-action="new-production">＋ 생산</button>
      <button type="button" class="btn btn-ghost" data-drawer-action="write-today">✍️ 오늘 일지</button>
    </div>
    ${groups.map(([title, items]) => `
      <div class="drawer-group">
        <h4>${title}</h4>
        ${items.map(([view, icon, label, desc, n]) => `
          <button type="button" class="drawer-item ${state.view === view || (!listed && curTab === view) ? 'on' : ''}" data-drawer-go="${view}">
            <span class="d-icon">${icon}</span>
            <span class="d-text"><span>${label}</span>${desc ? `<small>${escapeHTML(desc)}</small>` : ''}</span>
            ${n ? `<span class="menu-badge">${n}</span>` : ''}
          </button>`).join('')}
      </div>`).join('')}
    <p class="drawer-foot">데이터는 이 기기에만 저장돼요 · 설정 · 백업에서 자주 백업해 두세요</p>`;
}
function openDrawer() { renderDrawer(); if (!drawer.open) drawer.showModal(); }
document.getElementById('drawerBtn').addEventListener('click', openDrawer);
function closeDrawer(then) {
  drawer.classList.add('closing');
  setTimeout(() => { drawer.classList.remove('closing'); drawer.close(); then?.(); }, 160);
}
drawer.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t === drawer || t.closest('[data-drawer-close]')) { closeDrawer(); return; }
  const g = t.closest('[data-drawer-go]');
  if (g) {
    const v = g.dataset.drawerGo;
    closeDrawer(() => { if (v === 'assist') openAssist(); else if (v === 'trace') openTrace(''); else if (v === 'noti') { renderNoti(); notiSheet.showModal(); } else go(v); });
    return;
  }
  const a = t.closest('[data-drawer-action]');
  if (a) {
    const act = a.dataset.drawerAction;
    closeDrawer(() => { if (act === 'new-repair') openRecordEditor(null, 'repair'); else if (act === 'new-production') openRecordEditor(null, 'production'); else openEditor(todayKey()); });
  }
});
drawer.addEventListener('cancel', (ev) => { ev.preventDefault(); closeDrawer(); });
// 왼쪽 끝에서 오른쪽으로 밀면 메뉴 열기, 메뉴에서 왼쪽으로 밀면 닫기
let edgeX = null;
document.addEventListener('touchstart', (ev) => { const x = ev.touches[0].clientX; edgeX = !anyDialogOpen() && x < 18 ? x : null; }, { passive: true });
document.addEventListener('touchend', (ev) => { if (edgeX != null && ev.changedTouches[0].clientX - edgeX > 60) openDrawer(); edgeX = null; });
let drawerX = null;
drawer.addEventListener('touchstart', (ev) => { drawerX = ev.touches[0].clientX; }, { passive: true });
drawer.addEventListener('touchend', (ev) => { if (drawerX != null && drawerX - ev.changedTouches[0].clientX > 60) closeDrawer(); drawerX = null; });
function subHead(title) {
  return `<div class="sub-head"><button type="button" class="icon-btn" data-go="home" aria-label="홈으로">‹</button><h2>${title}</h2></div>`;
}

/* ---------- 홈 ---------- */
/** 상단 날짜 옆 출퇴근 시간 (설정에서 표시/숨김) */
function topClockText() {
  const st = attStatus(state.entries[todayKey()]);
  return { working: `⏰ ${st.start} 출근 · ${fmtShort(st.min)}`, done: `⏰ ${st.start} ~ ${st.end}`, endOnly: `⏰ ${st.end} 퇴근 · 출근 기록 없음`, leave: `🌴 ${st.leave}`, none: '⏰ 출근 전' }[st.kind];
}
function updateTopClock() {
  const el = document.getElementById('topbarDate');
  const show = state.settings.showTopClock !== false;
  const e = state.entries[todayKey()];
  el.classList.toggle('with-clock', show);
  el.classList.toggle('working', show && !!(e?.start && !e?.end));
  el.innerHTML = `<span>${fmtDateKo(todayKey())}</span>${show ? `<small>${escapeHTML(topClockText())}</small>` : ''}`;
}
function topClockToggleHTML() {
  const on = state.settings.showTopClock !== false;
  return `<label class="check-row switch-row"><input type="checkbox" data-topclock ${on ? 'checked' : ''} /> <span>상단 날짜 옆에 출퇴근 시간 표시</span></label>`;
}
/** 홈: 오늘 근무 상태만 (출퇴근 버튼은 ☰ 메뉴 › 출퇴근) */
function todayStatusHTML() {
  const k = todayKey();
  const e = state.entries[k];
  const st = attStatus(e, k);
  let { headline, sub } = todayHead(st);
  if (st.kind === 'none') sub = '출퇴근은 ☰ 메뉴 › 출퇴근에서 기록해요';
  const y = state.entries[addDaysKey(k, -1)];
  return `
    <section class="card today today-status" data-go="attend" role="button" tabindex="0">
      <h3>오늘 · ${fmtDateKo(k)}</h3>
      <div class="today-main">
        <div>
          <div class="today-hours">${escapeHTML(headline)}</div>
          <div class="today-range">${escapeHTML(sub)}</div>
        </div>
        <span class="today-go">⏰ 출퇴근 ›</span>
      </div>
      ${todayExtraHTML(k)}
      ${y?.start && !y?.end ? `<div class="today-notice">어제(${fmtMD(y.date)}) 퇴근 기록이 없어요</div>` : ''}
    </section>`;
}
function todayCardHTML() {
  const k = todayKey();
  const e = state.entries[k];
  const st = attStatus(e, k);
  let { headline, sub } = todayHead(st);
  const btn = {
    working: `<button class="clock-btn out" data-action="clock-out"><b>퇴근</b><small>누르면 바로 기록</small></button>`,
    done: `<button class="clock-btn done" data-action="edit-today"><b>수정</b><small>기록 고치기</small></button>`,
    endOnly: `<button class="clock-btn done" data-action="edit-today-work"><b>출근 시간</b><small>넣기</small></button>`,
  }[st.kind] || `<button class="clock-btn in" data-action="clock-in"><b>출근</b><small>누르면 바로 기록</small></button>`;
  if (st.kind === 'none' || st.kind === 'leave') sub = st.kind === 'leave' ? `${sub} · 출근하면 버튼을 눌러요` : '버튼을 누르면 바로 기록돼요';
  // 어제 퇴근을 안 찍었으면 알려줌
  const y = state.entries[addDaysKey(k, -1)];
  const yNotice = y?.start && !y?.end
    ? `<div class="today-notice">어제(${fmtMD(y.date)}) 퇴근 기록이 없어요. <a href="#" data-action="edit-yesterday">퇴근 시간 입력</a></div>` : '';
  return `
    <section class="card today">
      <h3>오늘 · ${fmtDateKo(k)}</h3>
      <div class="today-main">
        <div>
          <div class="today-hours">${escapeHTML(headline)}</div>
          <div class="today-range">${escapeHTML(sub)}</div>
        </div>
        ${btn}
      </div>
      ${todayExtraHTML(k)}
      ${yNotice}
    </section>`;
}

/* ---------- 임시저장글 (수리·생산 여러 건) ---------- */
function loadRecDrafts() {
  let list = loadJSON(DRAFTS_KEY, null);
  if (!Array.isArray(list)) {
    list = [];
    const old = loadJSON(DRAFT_REC_KEY, null); // 예전 버전(1건만 저장) 옮기기
    if (old?.draft) list.push({ did: uid(), savedAt: old.savedAt || Date.now(), draft: old.draft });
    localStorage.removeItem(DRAFT_REC_KEY);
    storeRecDrafts(list);
  }
  return list.filter((x) => x && x.draft).sort((a, b) => b.savedAt - a.savedAt);
}
function storeRecDrafts(list) { safeSet(DRAFTS_KEY, JSON.stringify(list)); }
function recDraftById(did) { return did ? loadRecDrafts().find((x) => x.did === did) || null : null; }
function removeRecDraft(did) { storeRecDrafts(loadRecDrafts().filter((x) => x.did !== did)); }
function upsertRecDraft(did, draft) {
  const list = loadRecDrafts().filter((x) => x.did !== did);
  list.unshift({ did, savedAt: Date.now(), draft });
  storeRecDrafts(list);
}
/** 작성 중인 업무일지 (작성 완료를 아직 안 누른 날) */
function wipEntries() { return Object.values(state.entries).filter((e) => e.wip).sort((a, b) => b.date.localeCompare(a.date)); }
function draftCount() { return loadRecDrafts().length + wipEntries().length; }
(function migrateEntryDraft() {
  const dr = loadJSON(DRAFT_ENTRY_KEY, null);
  if (!dr) return;
  if (dr.key && dr.values) {
    const v = dr.values;
    const cur = state.entries[dr.key];
    // 출퇴근 시간은 옮기지 않음 (임시저장 안의 시간은 기본 근무시간이 채워진 것일 수 있어서). 지난 날이고 출근 기록이 없을 때만
    const times = !cur?.start && dr.key < todayKey() ? { start: v.start, end: v.end, breakMin: Number(v.breakMin) || 0 } : {};
    if (v.type && v.type !== 'work' && (!cur?.type || cur.type === 'work')) times.type = v.type;
    state.entries[dr.key] = { ...(cur || { date: dr.key, siteIds: [], start: '', end: '' }), ...times,
      done: v.done || '', plan: v.plan || '', note: v.note || '', siteIds: v.siteIds || [], date: dr.key, wip: true, updatedAt: dr.savedAt || Date.now() };
    saveEntries();
  }
  localStorage.removeItem(DRAFT_ENTRY_KEY);
})();

function recDraftRowHTML(x, withDelete) {
  const d = x.draft;
  const k = KIND[d.kind || 'repair'];
  const editing = d.id && siteById(d.id);
  const n = (d.devices || []).filter(deviceFilled).length;
  const bits = [editing ? '기존 기록 수정' : `새 ${k.label}`, d.manager, `제품 ${n}대`, timeAgo(x.savedAt)].filter(Boolean);
  return `<div class="draft-row">
    <div><b>${k.icon} ${escapeHTML(d.name || '(이름 없음)')}</b><span>${escapeHTML(bits.join(' · '))}</span></div>
    <div class="draft-btns">
      ${withDelete ? `<button class="btn btn-ghost" data-draft-del="${x.did}">삭제</button>` : ''}
      <button class="btn btn-primary" data-draft-open="${x.did}">이어서</button>
    </div>
  </div>`;
}
function entryDraftRowHTML(e) {
  const body = (e.done || e.plan || e.note || '').replace(/\s+/g, ' ').slice(0, 40);
  return `<div class="draft-row">
    <div><b>✏️ ${fmtDateKo(e.date)} 일지</b><span>${escapeHTML(body || '내용 없음')} · ${timeAgo(e.updatedAt || Date.now())}</span></div>
    <div class="draft-btns">
      <button class="btn btn-ghost" data-entry-done="${e.date}">완료</button>
      <button class="btn btn-primary" data-entry="${e.date}">이어 쓰기</button>
    </div>
  </div>`;
}
function draftsCardHTML() {
  const recs = loadRecDrafts();
  const wips = wipEntries();
  const ed = wips[0];
  const total = recs.length + wips.length;
  if (!total) return '';
  const rows = [];
  if (ed) rows.push(entryDraftRowHTML(ed));
  recs.slice(0, ed ? 2 : 3).forEach((x) => rows.push(recDraftRowHTML(x, false)));
  return `<section class="card draft-card">
    <div class="draft-head"><h3>📝 임시저장글 ${total}건</h3><button class="link-btn" data-go="drafts">모두 보기 ›</button></div>
    ${rows.join('')}
  </section>`;
}

function renderDrafts() {
  const recs = loadRecDrafts();
  const wips = wipEntries();
  const group = (kind) => {
    const k = KIND[kind];
    const list = recs.filter((x) => (x.draft.kind || 'repair') === kind);
    return `<section class="card draft-card plain">
      <div class="draft-head"><h3>${k.icon} ${k.label} 임시저장 <small>${list.length}건</small></h3>
        <button class="link-btn" data-action="new-${kind}">＋ 새 ${k.label}</button></div>
      ${list.length ? list.map((x) => recDraftRowHTML(x, true)).join('') : `<p class="hint" style="margin:6px 0">임시 저장된 ${k.label} 글이 없어요.</p>`}
    </section>`;
  };
  viewEl.innerHTML = `
    ${subHead('임시저장글')}
    <p class="hint">수리·생산을 작성하다 닫거나 <b>임시저장</b> 버튼을 누르면 여기에 보관돼요. 여러 건을 따로 저장해 두고 나중에 이어서 쓸 수 있어요.</p>
    ${group('repair')}
    ${group('production')}
    ${wips.length ? `<section class="card draft-card plain"><div class="draft-head"><h3>✏️ 작성 중인 업무일지 <small>${wips.length}건</small></h3></div>
      <p class="hint" style="margin:0 0 6px">업무일지는 쓰는 대로 그날 일지에 저장돼요. 다 쓰면 <b>완료</b>를 눌러 주세요.</p>
      ${wips.map(entryDraftRowHTML).join('')}</section>` : ''}
    ${recs.length > 1 ? '<button class="btn btn-danger btn-block" data-action="drafts-clear">수리·생산 임시저장글 모두 삭제</button>' : ''}`;
}
function backupReminderHTML() {
  const bd = backupDue();
  if (!bd) return '';
  return `<section class="card backup-remind">
    <div><b>💾 ${bd.days === null ? '아직 백업한 적이 없어요' : `백업한 지 ${bd.days}일 지났어요`}</b><span>휴대폰을 바꾸거나 데이터가 지워져도 백업 파일로 되살릴 수 있어요.</span></div>
    <button class="btn btn-primary" data-action="go-backup">백업하기</button>
  </section>`;
}
function timeAgo(ts) {
  if (!ts) return '';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return '방금 저장';
  if (m < 60) return `${m}분 전 저장`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전 저장`;
  return `${Math.round(m / 1440)}일 전 저장`;
}

/* 플립 바깥 화면(작고 네모난 화면)에서는 출퇴근·일지만 크게 */
function isCoverScreen() { return window.innerWidth <= 480 && window.innerHeight <= 560; }
let wasCover = isCoverScreen();
document.body.classList.toggle('cover', wasCover);
window.addEventListener('resize', () => {
  const c = isCoverScreen();
  if (c === wasCover) return;
  wasCover = c;
  document.body.classList.toggle('cover', c);
  if (!c) state.coverFull = false;
  if (state.view === 'home' && !anyDialogOpen()) render();
});
function renderCoverHome() {
  viewEl.innerHTML = `
    <div class="cover-home">
      ${typeof nearSiteHTML === 'function' ? nearSiteHTML() : ''}
      ${todayCardHTML()}
      <button type="button" class="btn btn-primary btn-block cover-log" data-cover-log>📒 오늘 일지 쓰기</button>
      <button type="button" class="link-btn cover-full" data-cover-full>전체 홈 보기 ›</button>
    </div>`;
}
viewEl.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-cover-log]')) { openEditor(todayKey()); return; }
  if (ev.target.closest('[data-cover-full]')) { state.coverFull = true; render(); }
});
function renderHome() {
  if (isCoverScreen() && !state.coverFull) { renderCoverHome(); return; }
  const reps = sitesOfKind('repair');
  const repActive = reps.filter((s) => siteStatus(s) === 'active');
  const repWaiting = reps.filter((s) => siteStatus(s) === 'waiting');
  const repHold = reps.filter((s) => siteStatus(s) === 'hold');
  const prodActive = sitesOfKind('production').filter((s) => siteStatus(s) === 'active');
  const devCount = (list) => list.reduce((a, s) => a + siteDeviceCount(s), 0);
  const today = todayKey();
  const mPrefix = today.slice(0, 7);
  const outThisMonth = reps.filter((s) => siteStatus(s) === 'done' && s.endDate.startsWith(mPrefix));
  const inThisMonth = reps.filter((s) => s.startDate.startsWith(mPrefix) && s.startDate <= today);
  const weekMin = weekMinutes();
  const WEEK_MIN = WEEK_TARGET_MIN;
  const weekPct = Math.min(100, Math.round((weekMin / WEEK_MIN) * 100));
  // 회사에 있는 수리: 수리 중(오래된 순) → 대기 → 보류
  const inHouse = [...repActive.sort((a, b) => siteDays(b) - siteDays(a)), ...repWaiting.sort((a, b) => siteDays(b) - siteDays(a)), ...repHold];
  const recentOut = reps.filter((s) => siteStatus(s) === 'done').sort((a, b) => b.endDate.localeCompare(a.endDate) || (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4);
  const noti = notifications().filter((x) => !String(x.id).startsWith('entry') && !x.draft);
  // 현장 요약
  let field = null;
  if (typeof fieldUnits === 'function') {
    const units = fieldUnits(), sites = allSites();
    let here = 0; const used = new Set();
    for (const u of units.values()) if (!u.loc.startsWith('@')) { here++; used.add(u.loc); }
    const closed = typeof closedSitesWithStock === 'function' ? closedSitesWithStock() : [];
    field = { sites: used.size, all: sites.size, here, closed: closed.reduce((a, x) => a + x.n, 0) };
  }
  const outRow = (s) => `
    <div class="site-mini out-row" data-site="${s.id}" tabindex="0" role="button">
      <i style="background:${siteColor(s)}"></i>
      <div class="site-mini-main"><b>${escapeHTML(s.name)}</b><span>${fmtMD(s.endDate)} 출고 · 제품 ${siteDeviceCount(s)}대${s.bizName ? ` · ${escapeHTML(s.bizName)}` : ''}</span></div>
      ${!s.costFree && !(Number(s.cost) > 0) ? '<span class="w-chip nocost-chip">💰 미입력</span>' : s.costFree ? '<span class="w-chip free">무상</span>' : `<span class="out-cost">${won(costOf(s)?.total)}</span>`}
    </div>`;

  const B = {
    quick: () => `
    <section class="quick-grid">
      <button class="quick q-repair" data-go="repair"><span><em>🔧</em>수리 중</span><b>${repActive.length}<small class="unit">곳</small></b><small>제품 ${devCount(repActive)}대${repWaiting.length ? `<br>입고 대기 ${repWaiting.length}곳 · ${devCount(repWaiting)}대` : ''}${repHold.length ? `<br>💤 보류 ${repHold.length}곳 · ${devCount(repHold)}대` : ''}</small></button>
      <button class="quick q-prod" data-go="production"><span><em>🏭</em>생산 중</span><b>${prodActive.length}<small class="unit">건</small></b><small>제품 ${devCount(prodActive)}대</small></button>
      <button class="quick q-work" data-go="stats"><span><em>⏱️</em>이번 주 근무</span><b>${fmtShort(weekMin)}</b><div class="q-bar"><i style="width:${weekPct}%"></i></div><small>${weekMin > WEEK_MIN ? `주 40시간 + ${fmtShort(weekMin - WEEK_MIN)} 초과` : `주 40시간의 ${weekPct}%`}</small></button>
      <button class="quick q-out" data-go="repair" data-filter-go="done"><span><em>📤</em>이번 달 출고</span><b>${outThisMonth.length}<small class="unit">곳</small></b><small>제품 ${devCount(outThisMonth)}대 · 입고 ${inThisMonth.length}곳</small></button>
    </section>`,
    actions: () => `
    <section class="quick-actions">
      <button class="btn btn-primary" data-action="new-repair">＋ 입고 등록</button>
      <button class="btn btn-primary alt" data-action="new-production">＋ 생산 등록</button>
      <button class="btn btn-ghost" data-action="write-today">✎ 오늘 일지</button>
    </section>`,
    today: () => todayStatusHTML(),
    plan: () => homePlanHTML(),
    wip: () => homeWipHTML(),
    month: () => homeMonthHTML(),
    noti: () => noti.length ? `
    <section class="card home-card home-noti">
      <div class="home-head"><h3>🔔 확인할 것 <small>${noti.length}</small></h3><button type="button" class="link-btn" data-go="noti">모두 보기 ›</button></div>
      <div class="home-noti-list">${noti.slice(0, 3).map((x) => `<button type="button" class="home-noti-row" data-go="noti"><span class="hn-icon">${x.icon}</span><span class="hn-main"><b>${escapeHTML(x.title)}</b>${x.sub ? `<small>${escapeHTML(x.sub)}</small>` : ''}</span></button>`).join('')}</div>
    </section>` : '',
    inhouse: () => `
    <section class="card home-card">
      <div class="home-head"><h3>🏢 회사에 있는 수리 <small>${inHouse.length}곳</small></h3>${inHouse.length ? '<button type="button" class="link-btn" data-go="repair">전체 ›</button>' : ''}</div>
      ${inHouse.length ? `<div class="home-pills">
          ${repActive.length ? `<span class="stage-pill active">🔧 수리 중 ${repActive.length}</span>` : ''}
          ${repWaiting.length ? `<span class="stage-pill waiting">📥 대기 ${repWaiting.length}</span>` : ''}
          ${repHold.length ? `<span class="stage-pill hold">💤 보류 ${repHold.length}</span>` : ''}
        </div>
        <div class="site-mini-list">${inHouse.slice(0, 5).map(siteMiniHTML).join('')}</div>
        ${inHouse.length > 5 ? `<button type="button" class="link-btn home-more" data-go="repair">${inHouse.length - 5}곳 더 보기 ›</button>` : ''}`
        : '<p class="home-empty">✨ 지금 회사에 있는 수리가 없어요.<br><small>제품이 들어오면 ＋ 입고 등록을 눌러 주세요.</small></p>'}
    </section>`,
    recentOut: () => recentOut.length ? `
    <section class="card home-card">
      <div class="home-head"><h3>📤 최근 출고</h3><button type="button" class="link-btn" data-go="repair" data-filter-go="done">전체 ›</button></div>
      <div class="site-mini-list">${recentOut.map(outRow).join('')}</div>
    </section>` : '',
    field: () => field && field.all ? `
    <button type="button" class="card home-card home-field" data-go="sites">
      <div class="home-head"><h3>🏗️ 현장 현황</h3><span class="link-btn">현장 목록 ›</span></div>
      <div class="hf-stats">
        <div><b>${field.here}</b><span>현장에 있는 제품</span></div>
        <div><b>${field.sites}</b><span>제품 있는 현장</span></div>
        <div class="${field.closed ? 'warn' : ''}"><b>${field.closed}</b><span>종료 현장에 남음</span></div>
      </div>
    </button>` : '',
  };
  viewEl.innerHTML = (typeof nearSiteHTML === 'function' ? nearSiteHTML() : '') + homeLayout().filter((x) => x.on && B[x.id]).map((x) => B[x.id]()).join('')
    + '<button type="button" class="link-btn home-edit" data-go="homeset">✏️ 홈 화면 편집</button>';
}

/* ---------- 업무 보고서 (기간을 골라 '오늘 한 일'을 모아 복사 · 엑셀) ---------- */
const REPORT_RANGES = [['thisWeek', '이번 주'], ['lastWeek', '지난 주'], ['thisMonth', '이번 달'], ['lastMonth', '지난 달'], ['custom', '직접']];
function reportRange() {
  const r = state.settings.report || {};
  const t = todayKey(), d = fromKey(t);
  const mon = addDaysKey(t, -((d.getDay() + 6) % 7)); // 이번 주 월요일
  switch (r.kind || 'thisWeek') {
    case 'lastWeek': return [addDaysKey(mon, -7), addDaysKey(mon, -1)];
    case 'thisMonth': return [toKey(startOfMonth(d)), toKey(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
    case 'lastMonth': return [toKey(new Date(d.getFullYear(), d.getMonth() - 1, 1)), toKey(new Date(d.getFullYear(), d.getMonth(), 0))];
    case 'custom': return [r.from || mon, r.to || t].sort();
    default: return [mon, addDaysKey(mon, 6)];
  }
}
function reportData() {
  const [from, to] = reportRange();
  const days = [];
  let work = 0, over = 0;
  for (let k = from; k <= to; k = addDaysKey(k, 1)) {
    const e = state.entries[k];
    if (!e) continue;
    const st = attStatus(e, k);
    const sites = (e.siteIds || []).map(siteById).filter(Boolean).map((s) => s.name);
    if (!e.done && !e.note && !sites.length && st.kind === 'none') continue;
    work += st.min; over += e.ot ? liveOver(e, k) : 0;
    days.push({ k, e, st, sites });
  }
  return { from, to, days, work, over, workDays: days.filter((x) => x.st.min).length };
}
function reportText(r) {
  const opt = state.settings.report || {};
  const lines = [`[업무 보고] ${fmtYMD(r.from)} ~ ${fmtYMD(r.to)}`, `근무 ${r.workDays}일 · ${fmtLong(r.work)}${r.over ? ` (잔업 ${fmtLong(r.over)})` : ''}`];
  for (const { k, e, st, sites } of r.days) {
    const time = opt.noTimes ? '' : st.kind === 'done' ? `  ${st.start}~${st.end}` : st.kind === 'leave' ? `  ${st.leave}` : '';
    lines.push('', `■ ${fmtDateKo(k)}${time}${st.kind !== 'leave' ? st.extra : ''}`);
    if (sites.length) lines.push(`· 현장: ${sites.join(', ')}`);
    if (e.done) e.done.split('\n').map((x) => x.trim()).filter(Boolean).forEach((x) => lines.push(/^[-·•*]/.test(x) ? x : `- ${x}`));
    if (opt.withNote && e.note) lines.push(`※ ${e.note.replace(/\s+/g, ' ')}`);
  }
  if (!r.days.length) lines.push('', '(이 기간에 적은 일지가 없어요)');
  return lines.join('\n');
}
function renderReport() {
  const opt = state.settings.report || {};
  const kind = opt.kind || 'thisWeek';
  const r = reportData();
  viewEl.innerHTML = `
    ${subHead('업무 보고서')}
    <section class="card">
      <div class="chip-row">${REPORT_RANGES.map(([k, l]) => `<button type="button" class="chip ${k === kind ? 'on' : ''}" data-rp-kind="${k}">${l}</button>`).join('')}</div>
      ${kind === 'custom' ? `<div class="setting-row" style="margin-top:10px">
        <label class="field"><span>시작</span><input type="date" data-rp-from value="${r.from}" /></label>
        <label class="field"><span>끝</span><input type="date" data-rp-to value="${r.to}" /></label></div>` : ''}
      <div class="rp-opts">
        <label class="check-row"><input type="checkbox" data-rp-opt="noTimes" ${opt.noTimes ? '' : 'checked'} /> 출퇴근 시간 넣기</label>
        <label class="check-row"><input type="checkbox" data-rp-opt="withNote" ${opt.withNote ? 'checked' : ''} /> 메모 넣기</label>
      </div>
      <p class="rp-sum">${fmtYMD(r.from)} ~ ${fmtYMD(r.to)} · 일지 <b>${r.days.length}일</b> · 근무 <b>${fmtLong(r.work)}</b>${r.over ? ` · 잔업 ${fmtLong(r.over)}` : ''}</p>
      <div class="setting-row">
        <button type="button" class="btn btn-primary" data-rp-copy>📋 복사</button>
        <button type="button" class="btn btn-ghost" data-rp-csv>📊 엑셀(CSV)</button>
      </div>
    </section>
    <section class="card"><pre class="rp-pre">${escapeHTML(reportText(r))}</pre></section>`;
}
function setReportOpt(patch) { state.settings.report = { ...(state.settings.report || {}), ...patch }; saveSettings(); renderReport(); }
viewEl.addEventListener('click', async (ev) => {
  if (state.view !== 'report') return;
  const kb = ev.target.closest('[data-rp-kind]');
  if (kb) { setReportOpt({ kind: kb.dataset.rpKind }); return; }
  if (ev.target.closest('[data-rp-copy]')) {
    const text = reportText(reportData());
    try { await navigator.clipboard.writeText(text); toast('보고서를 복사했어요 · 카톡·메일에 붙여넣기'); }
    catch { prompt('길게 눌러 복사해 주세요', text); }
    return;
  }
  if (ev.target.closest('[data-rp-csv]')) {
    const r = reportData();
    const rows = [['날짜', '요일', '출근', '퇴근', '근무', '잔업', '연차·휴가', '현장/생산', '오늘 한 일', '메모']];
    for (const { k, e, st, sites } of r.days) rows.push([k, DOW[fromKey(k).getDay()], st.start, st.end, st.min ? fmtLong(st.min) : '', e.ot && liveOver(e, k) ? fmtLong(liveOver(e, k)) : '', st.leave, sites.join(', '), e.done || '', e.note || '']);
    download(`report_${r.from}_${r.to}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
    toast('엑셀 파일로 저장했어요');
  }
});
viewEl.addEventListener('change', (ev) => {
  if (state.view !== 'report') return;
  const o = ev.target.closest('[data-rp-opt]');
  if (o) { setReportOpt({ [o.dataset.rpOpt]: o.dataset.rpOpt === 'noTimes' ? !o.checked : o.checked }); return; }
  if (ev.target.matches('[data-rp-from]')) setReportOpt({ from: ev.target.value });
  if (ev.target.matches('[data-rp-to]')) setReportOpt({ to: ev.target.value });
});

/* ---------- 홈 화면 구성 (설정 › 홈 화면 편집) ---------- */
const HOME_BLOCKS = [
  { id: 'today', icon: '⏰', name: '오늘 출퇴근', desc: '오늘 출근 시간 · 근무 중 시간', on: true },
  { id: 'quick', icon: '📊', name: '요약 4칸', desc: '수리 중 · 생산 중 · 이번 주 근무 · 이번 달 출고', on: true },
  { id: 'actions', icon: '⚡', name: '빠른 버튼', desc: '입고 등록 · 생산 등록 · 오늘 일지', on: true },
  { id: 'plan', icon: '📌', name: '오늘 할 일', desc: '어제 일지에 적은 내일 할 일', on: false },
  { id: 'wip', icon: '✏️', name: '작성 중인 글', desc: '작성 중인 일지 · 수리·생산 임시저장', on: false },
  { id: 'noti', icon: '🔔', name: '확인할 것', desc: '알림 중 중요한 것 3개', on: true },
  { id: 'inhouse', icon: '🏢', name: '회사에 있는 수리', desc: '수리 중 · 대기 · 보류', on: true },
  { id: 'recentOut', icon: '📤', name: '최근 출고', desc: '최근 출고 4곳 · 수리비', on: true },
  { id: 'month', icon: '📅', name: '이번 달 근무', desc: '이번 달 근무 시간 · 연차', on: false },
  { id: 'field', icon: '🏗️', name: '현장 현황', desc: '현장에 있는 제품 수', on: true },
];
/** 저장된 순서 + 새로 생긴 칸은 끝에 */
function homeLayout() {
  const saved = Array.isArray(state.settings.homeLayout) ? state.settings.homeLayout.filter((x) => HOME_BLOCKS.some((b) => b.id === x.id)) : [];
  const rest = HOME_BLOCKS.filter((b) => !saved.some((x) => x.id === b.id)).map((b) => ({ id: b.id, on: saved.length ? false : b.on }));
  return [...saved.map((x) => ({ id: x.id, on: !!x.on })), ...rest];
}
// 예전에 홈을 편집해 둔 경우에도 '오늘 출퇴근'을 한 번 맨 위에 켜 줌 (그 뒤로는 홈 화면 편집에서 정한 대로)
if (Array.isArray(state.settings.homeLayout) && !state.settings.homeTodayOn) {
  const rest = state.settings.homeLayout.filter((x) => x.id !== 'today');
  state.settings.homeLayout = [{ id: 'today', on: true }, ...rest];
  state.settings.homeTodayOn = true;
  safeSet(SETTINGS_KEY, JSON.stringify(state.settings));
}
function setHomeLayout(list) { state.settings.homeLayout = list.map((x) => ({ id: x.id, on: !!x.on })); saveSettings(); }
viewEl.addEventListener('click', (ev) => {
  const d = ev.target.closest('[data-entry-done]');
  if (!d) return;
  ev.stopPropagation();
  const k = d.dataset.entryDone;
  if (!state.entries[k]) return;
  upsertEntry(k, { wip: false });
  render();
  toast(`✅ ${fmtDateKo(k)} 일지 작성 완료`);
}, true);
/** '어제' / '12/11 (금)' — 그 할 일을 적은 날 */
function prevPlanLabel(p, k) {
  const ago = daysBetween(p.date, k);
  return ago === 1 ? '어제' : fmtMD(p.date) + (ago <= 7 ? ` (${DOW[fromKey(p.date).getDay()]})` : '');
}
function homePlanHTML() {
  const p = prevPlanOf(todayKey());
  return `<section class="card home-card">
    <div class="home-head"><h3>📌 오늘 할 일</h3><button type="button" class="link-btn" data-action="write-today">오늘 일지 ›</button></div>
    ${p ? `<p class="home-plan-from">${prevPlanLabel(p, todayKey())} 일지에 적은 내일 할 일</p><p class="home-plan">${escapeHTML(p.plan)}</p>` : '<p class="home-empty">어제 일지에 적은 내일 할 일이 없어요.</p>'}
  </section>`;
}
function homeWipHTML() {
  const wips = wipEntries(), recs = loadRecDrafts();
  if (!wips.length && !recs.length) return '';
  return `<section class="card home-card draft-card">
    <div class="home-head"><h3>✏️ 작성 중인 글 <small>${wips.length + recs.length}</small></h3><button type="button" class="link-btn" data-go="drafts">모두 보기 ›</button></div>
    ${wips.slice(0, 2).map(entryDraftRowHTML).join('')}${recs.slice(0, 2).map((x) => recDraftRowHTML(x, false)).join('')}
  </section>`;
}
function homeMonthHTML() {
  const m = startOfMonth(new Date());
  let work = 0, leave = 0, days = 0;
  monthEntries(m).forEach((e) => {
    const w = liveWorked(e, e.date), l = leaveMinutes(e);
    if (w + l) { work += w; leave += l; days++; }
  });
  return `<button type="button" class="card home-card home-month" data-go="attend">
    <div class="home-head"><h3>📅 ${m.getMonth() + 1}월 근무</h3><span class="link-btn">출퇴근 달력 ›</span></div>
    <div class="hf-stats">
      <div><b>${fmtShort(work + leave)}</b><span>근무 시간</span></div>
      <div><b>${days}일</b><span>근무일</span></div>
      <div><b>${leave ? fmtShort(leave) : '-'}</b><span>연차 포함</span></div>
    </div>
  </button>`;
}
function renderHomeSet() {
  const list = homeLayout();
  viewEl.innerHTML = `
    ${subHead('홈 화면 편집')}
    <p class="hint">체크로 켜고 끄고, 왼쪽 <b>≡</b>를 잡고 끌어서 순서를 바꿔요 (▲▼로도 돼요). 바꾸면 바로 저장돼요.</p>
    <section class="card home-set">
      ${list.map((x, i) => { const b = HOME_BLOCKS.find((h) => h.id === x.id); return `
      <div class="hs-row ${x.on ? 'on' : ''}" data-hs-id="${x.id}">
        <span class="hs-grip" data-hs-grip aria-label="끌어서 순서 바꾸기">≡</span>
        <label class="hs-main"><input type="checkbox" data-hs-on="${x.id}" ${x.on ? 'checked' : ''} /><span><b>${b.icon} ${b.name}</b><small>${b.desc}</small></span></label>
        <div class="hs-btns">
          <button type="button" class="icon-btn" data-hs-move="${x.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="위로">▲</button>
          <button type="button" class="icon-btn" data-hs-move="${x.id}" data-dir="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="아래로">▼</button>
        </div>
      </div>`; }).join('')}
    </section>
    <div class="setting-row">
      <button type="button" class="btn btn-ghost" data-hs-reset>처음 상태로</button>
      <button type="button" class="btn btn-primary" data-go="home">🏠 홈에서 보기</button>
    </div>`;
}
/* 홈 화면 편집: ≡ 잡고 끌어서 순서 바꾸기 (손가락·마우스 모두) */
let hsDrag = null;
viewEl.addEventListener('pointerdown', (ev) => {
  const g = ev.target.closest('[data-hs-grip]');
  if (!g || state.view !== 'homeset') return;
  ev.preventDefault();
  const row = g.closest('.hs-row');
  hsDrag = { row, box: row.parentElement, grabY: ev.clientY - row.getBoundingClientRect().top, id: ev.pointerId };
  row.classList.add('dragging');
  try { g.setPointerCapture(ev.pointerId); } catch {}
  navigator.vibrate?.(15);
});
function hsDragMove(clientY) {
  const { row, box, grabY } = hsDrag;
  // 손가락 아래에 오는 자리로 줄을 옮김
  const others = [...box.querySelectorAll('.hs-row')].filter((r) => r !== row);
  const before = others.find((r) => { const rc = r.getBoundingClientRect(); return clientY < rc.top + rc.height / 2; });
  if (before) { if (row.nextElementSibling !== before) box.insertBefore(row, before); }
  else if (box.lastElementChild !== row) box.appendChild(row);
  // 줄이 손가락을 따라오게
  row.style.transform = '';
  const top = row.getBoundingClientRect().top;
  row.style.transform = `translateY(${clientY - grabY - top}px)`;
}
viewEl.addEventListener('pointermove', (ev) => {
  if (!hsDrag || ev.pointerId !== hsDrag.id) return;
  ev.preventDefault();
  hsDragMove(ev.clientY);
  // 화면 끝에 가까우면 스크롤
  if (ev.clientY < 90) window.scrollBy(0, -10); else if (ev.clientY > innerHeight - 110) window.scrollBy(0, 10);
});
function hsDragEnd(ev) {
  if (!hsDrag || (ev && ev.pointerId !== hsDrag.id)) return;
  const { row, box } = hsDrag;
  hsDrag = null;
  row.classList.remove('dragging');
  row.style.transform = '';
  const ids = [...box.querySelectorAll('.hs-row')].map((r) => r.dataset.hsId);
  const cur = homeLayout();
  const next = ids.map((id) => cur.find((x) => x.id === id)).filter(Boolean);
  if (next.map((x) => x.id).join() !== cur.map((x) => x.id).join()) { setHomeLayout(next); toast('순서를 바꿨어요'); }
  renderHomeSet();
}
viewEl.addEventListener('pointerup', hsDragEnd);
viewEl.addEventListener('pointercancel', hsDragEnd);
viewEl.addEventListener('change', (ev) => {
  if (state.view !== 'homeset') return;
  const on = ev.target.closest('[data-hs-on]');
  if (!on) return;
  const list = homeLayout();
  const x = list.find((y) => y.id === on.dataset.hsOn);
  x.on = on.checked;
  setHomeLayout(list);
  renderHomeSet();
});
viewEl.addEventListener('click', (ev) => {
  if (state.view !== 'homeset') return;
  const mv = ev.target.closest('[data-hs-move]');
  if (mv) {
    const list = homeLayout();
    const i = list.findIndex((y) => y.id === mv.dataset.hsMove), j = i + Number(mv.dataset.dir);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setHomeLayout(list);
    renderHomeSet();
    viewEl.querySelector(`[data-hs-move="${list[j].id}"][data-dir="${mv.dataset.dir}"]`)?.focus();
    return;
  }
  if (ev.target.closest('[data-hs-reset]')) {
    if (!confirm('홈 화면을 처음 상태로 돌릴까요?')) return;
    delete state.settings.homeLayout; saveSettings(); renderHomeSet(); toast('처음 상태로 돌렸어요');
  }
});

/* ---------- 출퇴근 ---------- */
const ATT_RANGES = [{ days: 7, label: '1주' }, { days: 14, label: '2주' }, { days: 30, label: '1달' }, { days: 90, label: '3달' }];
function attViewSeg(cur) {
  return `<div class="seg seg-sm att-view">
    <button type="button" class="seg-btn ${cur === 'cal' ? 'on' : ''}" data-att-view="cal">📅 달력</button>
    <button type="button" class="seg-btn ${cur === 'list' ? 'on' : ''}" data-att-view="list">📋 목록</button></div>`;
}
function renderAttend() {
  if (state.settings.attView !== 'list') { renderAttendCal(); return; }
  const k = todayKey();
  const range = ATT_RANGES.some((r) => r.days === state.settings.attRange) ? state.settings.attRange : 7;
  const days = [];
  for (let i = 0; i < range; i++) days.push(addDaysKey(k, -i));
  let total = 0, workDays = 0, lastMonth = '';
  const rows = days.map((d) => {
    const e = state.entries[d];
    const dow = fromKey(d).getDay();
    const st = attStatus(e, d);
    const txt = { working: `${st.start} ~ 근무 중`, done: `${st.start} ~ ${st.end}`, noEnd: `${st.start} ~ 퇴근 기록 없음`, endOnly: `출근 기록 없음 ~ ${st.end}`, leave: st.leave }[st.kind]
      ?? (holidayOf(d) ? holidayOf(d).name : dow === 0 || dow === 6 ? '주말' : '기록 없음');
    const min = liveWorked(e, d);
    if (min) { total += min; workDays++; }
    const ym = d.slice(0, 7);
    const sep = range > 14 && ym !== lastMonth ? `<div class="att-month">${Number(ym.slice(5))}월</div>` : '';
    lastMonth = ym;
    return sep + `<button type="button" class="att-row ${d === k ? 'now' : ''} ${e?.start && !e?.end && d !== k ? 'warn' : ''}" data-att-edit="${d}">
      <span class="att-date ${dow === 0 || holidayOf(d) ? 'sun' : dow === 6 ? 'sat' : ''}">${fmtMD(d)} <small>${DOW[dow]}</small></span>
      <span class="att-time">${escapeHTML(txt)}</span>
      <b>${min ? fmtShort(min) : ''}</b></button>`;
  }).join('');
  viewEl.innerHTML = `
    ${todayCardHTML()}
    ${attViewSeg('list')}
    <section class="card">
      <div class="att-head">
        <h3>출퇴근 기록</h3>
        <div class="seg att-range">${ATT_RANGES.map((r) => `<button type="button" class="${r.days === range ? 'on' : ''}" data-att-range="${r.days}">${r.label}</button>`).join('')}</div>
      </div>
      <p class="att-sum">${fmtMD(days[days.length - 1])} ~ ${fmtMD(k)} · 근무 <b>${workDays}일</b> · 합계 <b>${fmtShort(total) || '0분'}</b> <span class="muted">· 이번 주 ${fmtShort(weekMinutes())}</span></p>
      <div class="att-list">${rows}</div>
      <p class="hint">날짜를 누르면 출근·퇴근 시간을 고칠 수 있어요.</p>
    </section>
    <section class="card">${topClockToggleHTML()}</section>`;
}

/* ---------- 캘린더 ---------- */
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
  // 이 달에 필요한 주만 (4~6주) — 다음 달만 있는 줄은 빼서 한 화면에 다 보이게
  const weeks = Math.ceil((first.getDay() + new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()) / 7);
  const gridEnd = new Date(gridStart);
  gridEnd.setDate(gridStart.getDate() + weeks * 7 - 1);
  const tKey = todayKey();
  const target = state.settings.dailyTarget * 60;
  const barsMode = state.settings.calMode === 'bars';
  const { visible, laneOf, laneCount } = layoutLanes(toKey(gridStart), toKey(gridEnd));
  const lanesShown = Math.min(laneCount, MAX_LANES);
  const repairs = sitesOfKind('repair');
  const prods = sitesOfKind('production');

  let cells = DOW.map((d, i) => `<div class="cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('');
  for (let i = 0; i < weeks * 7; i++) {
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
    const hol = holidayOf(k);
    if (hol) cls.push('holiday');

    let inner = `<span class="num">${d.getDate()}</span>${e?.wip ? '<span class="wip-mark" title="작성 중">✏️</span>' : ''}`;
    if (hol) inner += `<span class="hol-name">${escapeHTML(hol.name)}</span>`;
    if (min > 0) {
      const lv = min < target * 0.75 ? 1 : min <= target ? 2 : 3;
      inner += `<span class="hrs lv${lv}">${fmtShort(min)}</span>`;
      if (isLeave(e)) inner += `<span class="tag leave">${TYPE_SHORT[e.type] || TYPE_LABEL[e.type]}</span>`;
      else if (WORK_LABEL[e.type] && e.type !== 'work') inner += `<span class="tag wt">${WORK_LABEL[e.type]}</span>`;
    } else if (e?.start && !e?.end) {
      inner += `<span class="hrs open">근무중</span>`;
    } else if (isLeave(e)) {
      inner += `<span class="tag leave">${TYPE_SHORT[e.type] || TYPE_LABEL[e.type]}</span>`;
    } else if (!hol) {
      inner += `<span class="hrs-space"></span>`;
    }

    if (!barsMode) {
      const ins = repairs.filter((x) => x.startDate === k).length;
      const outs = repairs.filter((x) => x.endDate === k).length;
      const inRepair = k <= tKey ? repairs.filter((x) => x.startDate < k && k <= siteDisplayEnd(x) && x.endDate !== k).length : 0;
      const prod = prods.filter((x) => x.startDate <= k && k <= siteDisplayEnd(x)).length;
      let ev = '';
      if (ins) ev += `<span class="ev in">입고 ${ins}</span>`;
      if (outs) ev += `<span class="ev out">출고 ${outs}</span>`;
      if (inRepair) ev += `<span class="ev rep">수리 ${inRepair}</span>`;
      if (prod) ev += `<span class="ev prod">생산 ${prod}</span>`;
      if (ev) inner += `<span class="evs">${ev}</span>`;
    } else if (lanesShown) {
      const daySites = visible.filter((s) => s.startDate <= k && k <= siteDisplayEnd(s));
      let lanes = '';
      for (let l = 0; l < lanesShown; l++) {
        const s = daySites.find((x) => laneOf.get(x.id) === l);
        if (!s) { lanes += '<span class="bar-slot"></span>'; continue; }
        const isStart = k === s.startDate;
        const isEnd = k === siteDisplayEnd(s);
        const bcls = ['site-bar'];
        if (isStart) bcls.push('s');
        if (isEnd) bcls.push('e');
        if (!s.endDate && siteStatus(s) !== 'hold') bcls.push('open');
        let label = '';
        if (isStart || d.getDay() === 0 || i === 0) {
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

  const mFrom = toKey(first);
  const mTo = toKey(new Date(m.getFullYear(), m.getMonth() + 1, 0));
  const order = { active: 0, waiting: 1, planned: 2, done: 3 };
  const monthSites = state.sites
    .filter((s) => s.startDate <= mTo && siteDisplayEnd(s) >= mFrom)
    .sort((a, b) => order[siteStatus(a)] - order[siteStatus(b)] || a.startDate.localeCompare(b.startDate));
  const s = summarize(monthEntries(m));

  viewEl.innerHTML = `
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
      <div class="cal-grid ${state.monthDir ? 'slide-' + state.monthDir : ''}">${cells}</div>
      <div class="cal-foot">
        <p class="hint">날짜를 누르면 근무 기록, 입고·출고 목록을 보고 <b>연차·공휴일</b>도 등록할 수 있어요.</p>
        <div class="chip-row"><button type="button" class="chip" data-go="attend">⏰ 출퇴근 달력</button><button type="button" class="chip" data-go="calset">🌴 연차 · 🎨 색 · 공휴일</button></div>
      </div>
    </section>
    <section class="card">
      <h3>${m.getMonth() + 1}월 근무 요약</h3>
      <div class="summary">
        <div class="stat"><b>${fmtShort(s.total)}</b><span>총 근무</span></div>
        <div class="stat"><b>${s.days}일</b><span>근무일</span></div>
        <div class="stat"><b>${fmtShort(s.avg)}</b><span>일 평균</span></div>
      </div>
      ${monthOffHTML(m)}
    </section>
    <section class="card">
      <h3>${m.getMonth() + 1}월 수리·생산 · ${monthSites.length}건</h3>
      ${monthSites.length ? `<div class="site-mini-list">${monthSites.slice(0, 8).map(siteMiniHTML).join('')}</div>
        ${monthSites.length > 8 ? `<p class="hint">외 ${monthSites.length - 8}건은 수리 / 생산 메뉴에서 볼 수 있어요.</p>` : ''}`
        : '<p class="hint" style="margin:0">이번 달 기록이 없어요.</p>'}
    </section>`;
  state.monthDir = '';
}

function siteMiniHTML(s) {
  return `
    <div class="site-mini" data-site="${s.id}" tabindex="0" role="button">
      <i style="background:${siteColor(s)}"></i>
      <div class="site-mini-main">
        <b>${K(s).icon} ${escapeHTML(s.name)}</b>
        <span>${sitePeriodText(s)} · 제품 ${siteDeviceCount(s)}대</span>
      </div>
      <span class="days-badge ${siteStatus(s)}">${{ planned: '예정', hold: '💤 보류', waiting: `대기 ${siteDays(s)}일` }[siteStatus(s)] || siteDays(s) + '일'}</span>
    </div>`;
}

/** 이번 달 공휴일 · 휴가 요약 */
function monthOffHTML(m) {
  const y = m.getFullYear(), mo = m.getMonth();
  const days = new Date(y, mo + 1, 0).getDate();
  const items = [];
  for (let d = 1; d <= days; d++) {
    const k = toKey(new Date(y, mo, d));
    const h = holidayOf(k);
    const e = state.entries[k];
    if (h) items.push(`<span class="off-chip hol">🎌 ${d}일 ${escapeHTML(h.name)}</span>`);
    if (isLeave(e)) items.push(`<span class="off-chip lv">🌴 ${d}일 ${TYPE_LABEL[e.type]}</span>`);
  }
  return `${leaveSummaryHTML()}
    ${items.length ? `<div class="off-list">${items.join('')}</div>` : ''}`;
}

/* ---------- 캘린더 설정: 숫자 색, 공휴일 ---------- */
function leaveCardHTML() {
  const li = leaveInfo();
  const h = state.settings.hireDate || '';
  return `
    <section class="card">
      <h3>🌴 연차 (입사일 기준)</h3>
      <div class="setting-row"><label class="field"><span>입사일</span><input type="date" data-hire value="${escapeHTML(h)}" /></label></div>
      ${li ? `
      <div class="leave-box">
        <div><small>남은 연차</small><b class="${li.left < 0 ? 'neg' : ''}">${li.left}일</b></div>
        <div><small>발생</small><b>${li.total}일</b></div>
        <div><small>사용</small><b>${li.used}일</b></div>
      </div>
      <p class="hint">${li.rule}<br>이번 연차 기간: <b>${fmtYMD(li.start)} ~ ${fmtYMD(li.end)}</b> (입사일 기준)
      ${li.next ? `<br>다음 연차 +1일: <b>${fmtYMD(li.next)}</b>` : ''}
      <br>${fmtYMD(addDaysKey(li.end, 1))}부터: <b>${li.nextYear}일</b>${li.years === 0 ? ` + 지금까지 남은 연차 (1년 미만에 생긴 연차는 없어지지 않고 다음 해로 넘어가요)` : ''}
      ${li.years >= 1 && li.left > 0 ? `<br>⏳ 남은 ${li.left}일은 <b>${fmtYMD(li.end)}</b>까지 쓰지 않으면 없어져요` : ''}</p>`
      : `<p class="hint">입사일을 넣으면 남은 연차를 자동으로 계산해요. 연차·반차는 캘린더에서 날짜를 눌러 등록해요 (반차 0.5일).</p>`}
    </section>`;
}
function renderCalSettings() {
  const c = calColors();
  const recent = calColorRecent().filter((v) => !CAL_COLOR_PRESETS.includes(v));
  const row = (key, label) => {
    const cur = c[key].toLowerCase();
    const extra = [...new Set([...(CAL_COLOR_PRESETS.includes(cur) ? [] : [cur]), ...recent])];
    const sw = (v) => `<button type="button" class="swatch ${cur === v ? 'on' : ''}" style="background:${v}" data-calcolor="${key}" data-v="${v}" aria-label="${v}"></button>`;
    const open = calColorOpen === key;
    return `
    <div class="color-set">
      <div class="color-set-head"><b>${label}</b><span class="color-preview" style="color:${cur}">12</span></div>
      <div class="swatches">
        ${CAL_COLOR_PRESETS.map(sw).join('')}${extra.map(sw).join('')}
        <button type="button" class="swatch custom ${open ? 'on' : ''}" data-calcolor-open="${key}" aria-label="색 코드로 고르기">🎨</button>
      </div>
      ${open ? `<div class="hex-box">
        <span class="hex-pv" style="background:${cur}"></span>
        <input type="text" class="hex-in" data-hex-input="${key}" value="${cur.toUpperCase()}" maxlength="7" spellcheck="false" autocomplete="off" autocapitalize="characters" placeholder="#3B9CFF" aria-label="${label} 색 코드" />
        <label class="btn btn-ghost hex-pick" title="색판에서 고르기">🌈<input type="color" value="${cur}" data-calcolor-input="${key}" /></label>
        <button type="button" class="btn btn-primary" data-hex-apply="${key}">적용</button>
      </div>
      <p class="hint hex-hint">색 코드를 넣고 <b>적용</b>을 눌러요. 예) <b>#FF6B6B</b> · 3자리 <b>#F66</b>도 돼요. 🌈는 색판에서 고르기. 써 본 색은 위에 남아요.</p>` : ''}
    </div>`;
  };
  const hols = [...holidayList()].sort((a, b) => (a.yearly ? '0000' + a.date.slice(4) : a.date).localeCompare(b.yearly ? '0000' + b.date.slice(4) : b.date));
  viewEl.innerHTML = `
    <div class="sub-head"><button type="button" class="icon-btn" data-go="calendar" aria-label="캘린더로">‹</button><h2>연차 · 캘린더 설정</h2></div>
    ${leaveCardHTML()}
    <section class="card">
      <h3>🎨 달력 숫자 색</h3>
      <div class="cal-preview">
        ${['일', '월', '화', '수', '목', '금', '토'].map((d, i) => `<span class="pv ${i === 0 ? 'sun' : i === 6 ? 'sat' : i === 3 ? 'holiday' : ''}"><small>${d}</small>${11 + i}${i === 3 ? '<i>공휴일</i>' : ''}</span>`).join('')}
      </div>
      ${row('weekday', '평일')}${row('sat', '토요일')}${row('sun', '일요일')}${row('holiday', '공휴일')}
      <button type="button" class="btn btn-ghost btn-block" data-action="calcolor-reset">기본 색으로 되돌리기</button>
    </section>
    <section class="card">
      <h3>🎌 공휴일 추가</h3>
      <div class="setting-row">
        <label class="field"><span>날짜</span><input type="date" id="holDate" value="${todayKey()}" /></label>
        <label class="field"><span>이름</span><input id="holName" placeholder="예) 창립기념일" autocomplete="off" /></label>
      </div>
      <label class="check-row"><input type="checkbox" id="holYearly" /> 매년 같은 날 반복 (예: 근로자의 날 5/1)</label>
      <button type="button" class="btn btn-primary btn-block" data-action="hol-add">＋ 공휴일 추가</button>
      <p class="hint">캘린더에서 날짜를 눌러서 바로 추가할 수도 있어요. 공휴일은 일요일처럼 빨간 숫자로 표시돼요.</p>
    </section>
    <section class="card">
      <h3>📋 공휴일 목록 <small class="muted">${hols.length}개</small></h3>
      <p class="hint" style="margin:0 0 8px">2026·2027년 법정 공휴일(대체공휴일 포함)은 자동으로 들어가 있어요. 회사가 쉬지 않는 날은 삭제하세요.</p>
      ${hols.length ? hols.map((h) => `
        <div class="hol-row">
          <span class="hol-date">${h.yearly ? `매년 ${Number(h.date.slice(5, 7))}.${Number(h.date.slice(8))}` : dotDate(h.date)}</span>
          <b>${escapeHTML(h.name)}</b>
          <button type="button" class="link-btn danger" data-hol-del="${h.id}">삭제</button>
        </div>`).join('') : '<p class="hint" style="margin:0">아직 추가한 공휴일이 없어요.</p>'}
    </section>`;
}
function addHoliday(date, name, yearly) {
  name = (name || '').trim() || '공휴일';
  const list = holidayList().filter((h) => !(h.date === date || (yearly && h.yearly && h.date.slice(5) === date.slice(5))));
  list.push({ id: uid(), date, name, yearly: !!yearly });
  state.settings.holidays = list;
  saveSettings();
}
function removeHoliday(id) {
  state.settings.holidays = holidayList().filter((h) => h.id !== id);
  saveSettings();
}

/* ---------- 통합 검색 (시리얼 → 제품 이력, 현장·회사·담당자·연락처 → 현장) ---------- */
const traceSheet = document.createElement('dialog');
traceSheet.className = 'sheet';
traceSheet.innerHTML = '<div class="sheet-body" id="traceBody"></div>';
document.body.append(traceSheet);
let traceQuery = '';
const cmpSer = (v) => (typeof cmpSerial === 'function' ? cmpSerial(v) : normSerial(v));
function traceEvents(serial) {
  const k = cmpSer(serial);
  const ev = [];
  if (!k) return ev;
  // 시리얼 하나로 그 제품 전체(카메라·라우터·예전 부품)를 찾음
  const uk = typeof unitKeyForSerial === 'function' ? unitKeyForSerial(serial) : '';
  const resolve = uk ? unitAliases() : null;
  const inUnit = (d, t) => !!uk && !!d && !!unitKeyOf(d) && resolve(unitKeyOf(d), t) === uk;
  state.sites.forEach((rec) => (rec.devices || []).forEach((d, idx) => {
    const cur = SERIAL_FIELDS.find((f) => cmpSer(d[f]) === k) || (inUnit(d, recT(rec)) && 'unit');
    const whole = cur === 'unit' || inUnit(d, recT(rec));
    const hist = (d.history || []).filter((h) => whole || cmpSer(h.from) === k || cmpSer(h.to) === k);
    if (!cur && !hist.length) return;
    const evStart = ev.length;
    const site = siteNameOf(rec);
    const label = `${d.model || '제품'}${d.maker ? ` · ${d.maker}` : ''}`;
    if (rec.kind === 'production') {
      ev.push({ date: rec.startDate, icon: '🏭', title: `생산 · ${rec.name}`, sub: `${rec.address ? `납품처 ${rec.address} · ` : ''}${sitePeriodText(rec)}`, rec, site: rec.address });
    } else {
      ev.push({ date: rec.startDate, icon: '📥', title: `입고 · ${rec.name}`, sub: `${sitePeriodText(rec)} · ${K(rec).status[siteStatus(rec)]}${d.note ? ` · ${d.note}` : ''}`, rec, site });
      if (rec.endDate) ev.push({ date: rec.endDate, icon: '📤', title: d.shipTo && !sameSite(d.shipTo, rec.name) ? `출고 · ${rec.name} → ${d.shipTo}` : `출고 · ${rec.name}`, sub: label, rec, site: d.shipTo || site });
      if (d.failed) ev.push({ date: d.failDate || rec.startDate, icon: '⛔', title: '수리 불가 판정', sub: `${d.failReason || ''}${d.failReason ? ' · ' : ''}${FAIL_DISP[d.failDisp || '']}`, rec, warn: true });
    }
    hist.forEach((h) => ev.push({ date: h.date, icon: '🔁', title: `${PART_LABEL[h.part]} 교체${cmpSer(h.from) === k ? ' (이 부품을 뺌)' : cmpSer(h.to) === k ? ' (이 부품으로 바꿈)' : ''}`, sub: `${h.from || '(없음)'} → ${h.to}${h.reason ? ` · ${h.reason}` : ''}`, rec }));
    if (cur) (d.moves || []).forEach((m) => ev.push({ date: m.date, icon: '🚚', title: `현장 이동`, sub: `${m.from || '(모름)'} → ${m.to || '(모름)'}${m.reason ? ` · ${m.reason}` : ''}`, rec, move: m }));
    for (let x = evStart; x < ev.length; x++) ev[x].dev = d;
  }));
  // 현장 관리에서 적은 기록 (직접 등록 · 이동 · 폐기)
  if (typeof state.field !== 'undefined') {
    const res = resolve || unitAliases();
    const mine = (key) => (uk ? res(key) === uk : ['C:', 'R:'].some((p) => res(p + normSerial(serial)) === res(key)));
    state.field.events.forEach((e) => {
      const fake = { id: '', name: e.site || e.to || '' };
      const d0 = e.date || keyDate(e.createdAt);
      if (e.type === 'add' && (cmpSer(e.dev?.camera) === k || cmpSer(e.dev?.router) === k || inUnit(e.dev, evT(e)))) ev.push({ date: d0, icon: '📌', title: `현장에서 확인 · ${e.site}`, sub: `${e.dev.model || ''}${e.date ? '' : ' · 날짜 모름(적은 날)'}${e.note ? ` · ${e.note}` : ''}`, rec: fake, site: e.site, field: true, evId: e.id });
      if (e.type === 'move' && mine(e.key)) ev.push({ date: d0, icon: '🚚', title: '현장 이동', sub: `${e.from || '(모름)'} → ${e.to}${e.date ? '' : ' · 날짜 모름'}${e.note ? ` · ${e.note}` : ''}`, rec: fake, move: { from: e.from, to: e.to }, field: true, evId: e.id });
      if (e.type === 'dispose' && mine(e.key)) ev.push({ date: d0, icon: '🗑', title: `폐기 · ${e.site}`, sub: `${e.date ? '' : '날짜 모름'}${e.note ? ` ${e.note}` : ''}`, rec: fake, warn: true, field: true, evId: e.id });
    });
  }
  // 같은 이동이 여러 기록에 남아 있으면 하나만
  const seen = new Set();
  return ev.filter((e) => { const key = `${e.date}|${e.icon}|${e.title}|${e.sub}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .map((e, i) => ({ ...e, seq: i }))
    // 같은 날: 다른 기록끼리는 먼저 시작한 기록이 먼저 (A현장 출고 → B현장 입고),
    // 같은 기록 안에서는 생산 → 현장 이동 → 입고 → 판정·교체 → 출고 순서
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')
      || (a.rec !== b.rec ? traceRecKey(b.rec).localeCompare(traceRecKey(a.rec)) : 0)
      || TRACE_ORDER[b.icon] - TRACE_ORDER[a.icon] || b.seq - a.seq);
}
const traceRecKey = (r) => `${r.startDate || '9999'}|${String(r.createdAt || 0).padStart(15, '0')}`;
const TRACE_ORDER = { '🏭': 0, '🚚': 1, '📌': 1, '📥': 2, '⛔': 3, '🔁': 4, '📤': 5, '🗑': 6 };
function sitePathOf(events) {
  const path = [];
  [...events].reverse().forEach((e) => {
    const names = e.move ? [e.move.from, e.move.to] : [e.site];
    names.filter(Boolean).forEach((n) => { if (!path.length || !sameSite(path.at(-1), n)) path.push(n); });
  });
  return path;
}
/** 통합 검색: 수리·생산 기록, 업무일지, 거래처 (띄어쓰기·하이픈 무시) */
const gsNorm = (v) => String(v || '').toLowerCase().replace(/[\s\-_.:/()]/g, '');
function globalSearch(q, sort = 'recent') {
  const qn = gsNorm(q);
  if (!qn) return { recs: [], entries: [], contacts: [] };
  const has = (...vals) => vals.some((v) => gsNorm(v).includes(qn));
  const recs = state.sites.map((s) => {
    const why = [];
    if (has(s.name)) why.push(s.kind === 'production' ? '이름' : '현장');
    if (has(s.bizName)) why.push('회사');
    if (has(s.manager, ...(s.moreMgrs || []).map((m) => m.manager))) why.push('담당자');
    if (has(s.phone, s.email, ...(s.moreMgrs || []).flatMap((m) => [m.phone, m.email]))) why.push('연락처');
    if (has(s.address)) why.push(s.kind === 'production' ? '납품 현장' : '주소');
    if (has(s.memo, s.nvrFen)) why.push('메모');
    const devs = (s.devices || []).filter((d) => has(d.model, d.maker, d.cameraIp, ...SERIAL_FIELDS.map((f) => d[f]), d.note, d.failReason, ...(d.history || []).flatMap((h) => [h.from, h.to])));
    if (devs.length) why.push('제품');
    return why.length ? { s, why, devs } : null;
  }).filter(Boolean).sort((a, b) => {
    const byDate = (b.s.startDate || '').localeCompare(a.s.startDate || '');
    const byName = (a.s.name || '').localeCompare(b.s.name || '', 'ko');
    return sort === 'reg' ? (b.s.createdAt || 0) - (a.s.createdAt || 0) || byDate
      : sort === 'old' ? -byDate || byName
      : sort === 'name' ? byName || byDate
      : sort === 'nameDesc' ? -byName || byDate
      : byDate || (b.s.createdAt || 0) - (a.s.createdAt || 0);
  });
  const entries = Object.values(state.entries).filter((e) => has(e.done, e.plan, e.note, ...(e.siteIds || []).map((id) => siteById(id)?.name)))
    .sort((a, b) => sort === 'reg' ? (b.updatedAt || 0) - (a.updatedAt || 0) || b.date.localeCompare(a.date)
      : sort === 'old' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  const cName = (a, b) => (a.company || '').localeCompare(b.company || '', 'ko') || (a.manager || '').localeCompare(b.manager || '', 'ko');
  const contacts = (state.contacts || []).filter((c) => has(c.company, c.manager, c.phone, c.email, c.address, c.memo))
    .sort((a, b) => sort === 'reg' ? (b.createdAt || 0) - (a.createdAt || 0) || cName(a, b)
      : sort === 'old' ? (a.createdAt || 0) - (b.createdAt || 0) || cName(a, b)
      : sort === 'nameDesc' ? cName(b, a) : cName(a, b));
  return { recs, entries, contacts };
}
/** 일지 본문에서 검색어 주변만 잘라 보여주기 */
function gsSnippet(e, q) {
  const text = [e.done, e.plan, e.note].filter(Boolean).join(' / ').replace(/\s+/g, ' ');
  const i = text.toLowerCase().indexOf(q.trim().toLowerCase());
  const cut = i < 0 ? text.slice(0, 60) : `${i > 20 ? '…' : ''}${text.slice(Math.max(0, i - 20), i + 40)}`;
  return cut + (text.length > (i < 0 ? 60 : i + 40) ? '…' : '');
}
function globalSearchHTML(q, sort = 'recent', limit = 15) {
  const { recs, entries, contacts } = globalSearch(q, sort);
  const head = (t, n) => `<div class="ss-head gs-head"><b>${t} ${n}건</b></div>`;
  const moreHint = (n) => (n > limit ? `<p class="hint">${limit}건까지만 보여드려요. 검색어를 더 적어 주세요.</p>` : '');
  let html = '';
  if (recs.length) html += head('🔧 수리 · 생산 기록', recs.length) + `<div class="ss-list">${recs.slice(0, limit).map(({ s, why, devs }) => {
    const k = K(s);
    const d = devs[0];
    return `<button type="button" class="ss-row" data-trace-rec="${s.id}">
      <div class="ss-top"><b>${k.icon} ${escapeHTML(s.name || '(이름 없음)')}</b><span class="ss-cnt">${k.status[siteStatus(s)]}</span></div>
      <div class="ss-sub">${s.bizName ? `<span>🏢 ${escapeHTML(s.bizName)}</span>` : ''}<span>📅 ${fmtYMD(s.startDate)}${s.endDate ? ` ~ ${fmtYMD(s.endDate)}` : ''}</span>${s.manager ? `<span>👤 <small>${k.mgrShort}</small> ${escapeHTML(s.manager)}</span>` : ''}</div>
      ${d ? `<div class="ss-sub gs-dev"><span>${escapeHTML(d.model || '제품')}</span>${d.camera ? `<span class="mono">📷 ${escapeHTML(d.camera)}</span>` : ''}${d.router ? `<span class="mono">📶 ${escapeHTML(d.router)}</span>` : ''}${devs.length > 1 ? `<span>외 ${devs.length - 1}대</span>` : ''}</div>` : ''}
      <div class="ss-why">${why.map((w) => `<i>${w}</i>`).join('')} 일치</div>
    </button>`;
  }).join('')}</div>${moreHint(recs.length)}`;
  if (entries.length) html += head('📒 업무일지', entries.length) + `<div class="ss-list">${entries.slice(0, limit).map((e) => {
    const names = (e.siteIds || []).map(siteById).filter(Boolean).map((s) => s.name);
    return `<button type="button" class="ss-row" data-trace-entry="${e.date}">
      <div class="ss-top"><b>📒 ${fmtDateKo(e.date)} <small>${e.date.slice(0, 4)}</small></b></div>
      ${names.length ? `<div class="ss-sub">${names.slice(0, 3).map((n) => `<span>🏗️ ${escapeHTML(n)}</span>`).join('')}</div>` : ''}
      <div class="gs-snip">${escapeHTML(gsSnippet(e, q) || '(내용 없음)')}</div>
    </button>`;
  }).join('')}</div>${moreHint(entries.length)}`;
  if (contacts.length) html += head('📇 거래처', contacts.length) + `<div class="ss-list">${contacts.slice(0, limit).map((c) => `<button type="button" class="ss-row" data-trace-contact="${c.id}">
      <div class="ss-top"><b>${KIND[c.kind]?.icon || '📇'} ${escapeHTML(c.company || '(거래처명 없음)')}</b><span class="ss-cnt">${KIND[c.kind]?.label || ''} 거래처</span></div>
      <div class="ss-sub">${c.manager ? `<span>👤 ${escapeHTML(c.manager)}</span>` : ''}${c.phone ? `<span>📞 ${escapeHTML(c.phone)}</span>` : ''}${c.email ? `<span>✉️ ${escapeHTML(c.email)}</span>` : ''}</div>
    </button>`).join('')}</div>${moreHint(contacts.length)}`;
  return html;
}
function renderTrace() {
  const q = traceQuery.trim();
  const events = traceEvents(q);
  const sort = state.settings.traceSort || 'recent';
  const path = sitePathOf(events);
  const body = document.getElementById('traceBody');
  body.innerHTML = `
    <div class="sheet-head">
      <h2>🔎 통합 검색</h2>
      <button type="button" class="icon-btn" data-trace-close aria-label="닫기">✕</button>
    </div>
    <input class="search" type="search" id="traceInput" placeholder="시리얼·현장·회사·담당자·일지" value="${escapeHTML(q)}" autocapitalize="characters" spellcheck="false" />
    ${!events.length ? `<label class="gs-sortbar"><span>정렬</span><select id="traceSort">${SITE_SORTS.map(([k, l]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
    ${!q ? `<p class="hint">한 번에 다 찾아요. 시리얼은 제품 이력, 현장·회사·담당자·연락처는 현장과 수리·생산 기록, 일지 내용은 업무일지, 거래처까지 같이 보여드려요.</p>${siteSearchHTML('', sort)}`
      : !events.length ? (() => { const cand = typeof traceSerialCandidates === 'function' ? traceSerialCandidates(q) : []; const sites = siteSearchHTML(q, sort); const more = globalSearchHTML(q, sort); return (sites || cand.length || more) ? `${sites}${more}${cand.length
        ? `<p class="hint">${sites ? '비슷한 시리얼도 있어요.' : '정확히 같은 시리얼은 없어요. 이 중에 찾는 게 있나요?'}</p><div class="trace-cands">${cand.map((c) => `<button type="button" class="trace-cand" data-trace-pick="${escapeHTML(c.serial)}"><span class="mono">${c.kind} ${escapeHTML(c.serial)}</span><small>${escapeHTML(c.where || '')}</small></button>`).join('')}</div>` : ''}`
        : `<p class="empty">찾는 기록이 없어요.<br><small>시리얼, 현장, 회사, 담당자, 연락처, 제품명, 일지 내용으로 찾을 수 있어요.</small></p>`; })() : `
      <div class="trace-path">
        <b>📍 거쳐 간 현장 ${path.length}곳</b>
        <div>${path.map((n, i) => `<span class="${i === path.length - 1 ? 'now' : ''}">${escapeHTML(n)}</span>`).join('<i>→</i>')}</div>
        ${(() => { const uk = typeof unitKeyForSerial === 'function' ? unitKeyForSerial(q) : ''; const u = uk ? fieldUnits().get(uk) : null; const now = u ? (u.loc === '@company' && u.last.rec && siteStatus(u.last.rec) === 'hold' ? '우리 회사 (보류)' : u.loc.startsWith('@') ? LOC_LABEL[u.loc] : (() => { const st = allSites().get(u.loc); return st ? st.name + (st.bizOnly ? ' (현장 미정)' : '') : u.loc; })()) : path.at(-1); return now ? `<small>지금 위치: <b>${escapeHTML(now)}</b>${u && !u.loc.startsWith('@') ? ` <button type="button" class="link-btn" data-trace-site="${escapeHTML(now.replace(/ \(현장 미정\)$/, ''))}">현장 보기 ›</button>` : ''}</small>` : ''; })()}
      </div>
      ${traceProductHTML(events)}
      <div class="timeline tr-list">${traceCardsHTML(events)}
      </div>`}`;
}
/** 이력 맨 위: 제품 정보 (가장 최근 기록 기준) */
function traceProductHTML(events) {
  const d = events.find((e) => e.dev)?.dev || events.find((e) => e.field && e.rec)?.dev;
  if (!d) return '';
  const recs = new Set(events.filter((e) => e.rec?.id && e.rec.kind === 'repair').map((e) => e.rec.id));
  return `<div class="tr-product">
    <b>${escapeHTML(d.model || '제품')}${d.maker ? ` <small>${escapeHTML(d.maker)}</small>` : ''}</b>
    <div class="mono">${d.camera ? `<span>📷 ${escapeHTML(d.camera)}</span>` : ''}${d.router ? `<span>📶 ${escapeHTML(d.router)}</span>` : ''}${d.usim ? `<span>💳 ${escapeHTML(d.usim)}</span>` : ''}</div>
    <small>수리 ${recs.size}번${d.openDate ? ` · 개통 ${fmtYMD(d.openDate)}` : ''}</small>
  </div>`;
}
/** 이력: 같은 수리·생산 기록은 카드 하나로 (입고~출고, 수리 내용, 교체 부품, 판정, 수리비) */
function traceCardsHTML(events) {
  const groups = [], byRec = new Map();
  events.forEach((e) => {
    if (e.field || !e.rec?.id) { groups.push({ single: e }); return; }
    let g = byRec.get(e.rec.id);
    if (!g) { g = { rec: e.rec, dev: e.dev, events: [] }; byRec.set(e.rec.id, g); groups.push(g); }
    g.events.push(e);
    if (e.dev) g.dev = e.dev;
  });
  const line = (icon, html, cls = '') => `<div class="tr-line ${cls}"><span>${icon}</span><div>${html}</div></div>`;
  return groups.map((g) => {
    if (g.single) {
      const e = g.single;
      return `<div class="tl-wrap">
          <button type="button" class="tl-row ${e.warn ? 'warn' : ''} ${e.move ? 'move' : ''}" data-trace-site="${escapeHTML(e.site || e.move?.to || '')}">
            <span class="tl-date">${e.date ? fmtYMD(e.date) : '-'}</span>
            <span class="tl-icon">${e.icon}</span>
            <span class="tl-main"><b>${escapeHTML(e.title)}</b><small>${escapeHTML(e.sub)}</small></span>
          </button>${e.evId ? `<button type="button" class="tl-del" data-trace-evdel="${e.evId}" aria-label="이 기록 지우기">🗑</button>` : ''}</div>`;
    }
    const r = g.rec, d = g.dev || {}, st = siteStatus(r);
    const parts = g.events.filter((e) => e.icon === '🔁');
    const moves = g.events.filter((e) => e.icon === '🚚');
    if (r.kind === 'production') {
      return `<div class="tr-card prod">
        <div class="tr-head"><span class="tr-kind">🏭 생산</span><b>${escapeHTML(r.name)}</b></div>
        ${line('📅', `${fmtYMD(r.startDate)}${r.endDate ? ` ~ ${fmtYMD(r.endDate)} 완료` : ' · 생산 중'}`)}
        ${prodSite(r) ? line('📦', `납품처 <b>${escapeHTML([r.bizName, r.address].filter(Boolean).join(' · '))}</b>`) : ''}
        ${parts.map((e) => line('🔁', `${escapeHTML(e.title)} <small>${escapeHTML(e.sub)}${e.date ? ` · ${fmtYMD(e.date)}` : ''}</small>`)).join('')}
        ${moves.map((e) => line('🚚', `현장 이동 <small>${escapeHTML(e.sub)}</small>`)).join('')}
        <button type="button" class="link-btn tr-open" data-trace-rec="${r.id}">기록 열기 ›</button>
      </div>`;
    }
    const ship = d.shipTo && !sameSite(d.shipTo, r.name) ? d.shipTo : '';
    const c = costOf(r), n = siteDeviceCount(r);
    const items = (r.costItems || []).map((it) => it.spec || it.name).filter(Boolean);
    return `<div class="tr-card ${d.failed ? 'fail' : ''}">
      <div class="tr-head"><span class="tr-kind">🔧 수리</span><b>${escapeHTML(r.name)}</b><span class="days-badge ${st}">${{ planned: '예정', waiting: '대기', active: '수리 중', hold: '보류', done: '출고' }[st]}</span></div>
      ${r.bizName ? `<div class="tr-biz">🏢 ${escapeHTML(r.bizName)}</div>` : ''}
      ${line('📅', `${fmtYMD(r.startDate)} 입고 → ${r.endDate ? `${fmtYMD(r.endDate)} 출고${ship ? ` <b class="tr-ship">→ ${escapeHTML(ship)}</b>` : ''}` : `<b>${st === 'hold' ? '보류 중' : '아직 출고 전'}</b>`}${r.endDate ? ` <small>(${siteDays(r)}일)</small>` : ''}`)}
      ${d.note ? line('🛠️', `<b>수리 내용</b><br>${escapeHTML(d.note).replace(/\n/g, '<br>')}`) : line('🛠️', '<span class="muted">수리 내용을 안 적었어요</span>')}
      ${parts.map((e) => line('🔁', `${escapeHTML(e.title)} <small>${escapeHTML(e.sub)}${e.date ? ` · ${fmtYMD(e.date)}` : ''}</small>`)).join('')}
      ${d.failed ? line('⛔', `<b>수리 불가</b> ${escapeHTML(d.failReason || '')}${d.failDisp ? ` <small>· ${escapeHTML(FAIL_DISP[d.failDisp] || '')}</small>` : ''}`, 'warn') : ''}
      ${r.costFree ? line('💰', '무상 수리') : c ? line('💰', `수리비 <b>${won(c.total)}</b>${n > 1 ? ` <small>(이 기록 ${n}대 전체)</small>` : ''}${items.length ? `<br><small>${escapeHTML(items.join(', '))}</small>` : ''}`) : r.endDate ? line('💰', '<span class="muted">수리비 미입력</span>') : ''}
      ${moves.map((e) => line('🚚', `현장 이동 <small>${escapeHTML(e.sub)}</small>`)).join('')}
      <button type="button" class="link-btn tr-open" data-trace-rec="${r.id}">기록 열기 ›</button>
    </div>`;
  }).join('');
}
function openTrace(serial = '') {
  traceQuery = serial;
  renderTrace();
  if (!traceSheet.open) traceSheet.showModal();
  if (!serial) document.getElementById('traceInput').focus();
}
traceSheet.addEventListener('change', (ev) => {
  if (ev.target.id !== 'traceSort') return;
  state.settings.traceSort = ev.target.value; saveSettings(); renderTrace();
});
traceSheet.addEventListener('input', (ev) => {
  if (ev.target.id !== 'traceInput') return;
  traceQuery = ev.target.value;
  const pos = ev.target.selectionStart;
  renderTrace();
  const inp = document.getElementById('traceInput');
  inp.focus(); inp.setSelectionRange(pos, pos);
});
traceSheet.addEventListener('click', (ev) => {
  if (ev.target === traceSheet || ev.target.closest('[data-trace-close]')) { traceSheet.close(); return; }
  const pk = ev.target.closest('[data-trace-pick]');
  if (pk) { traceQuery = pk.dataset.tracePick; renderTrace(); return; }
  const ed = ev.target.closest('[data-trace-evdel]');
  if (ed) {
    const e = state.field.events.find((x) => x.id === ed.dataset.traceEvdel);
    if (!e || !confirm(`현장에서 적은 이 기록을 지울까요?\n${{ add: '📌 현장에서 확인', move: '🚚 현장 이동', dispose: '🗑 폐기' }[e.type]} · ${e.type === 'move' ? `${e.from || '(모름)'} → ${e.to}` : e.site}`)) return;
    snapBefore('현장 기록 지우기 전');
    state.field.events = state.field.events.filter((x) => x !== e);
    saveField(); renderTrace(); render(); toast('기록을 지웠어요');
    return;
  }
  const ts = ev.target.closest('[data-trace-site]');
  if (ts && ts.dataset.traceSite) {
    if (siteEditor.open) { toast('지금 작성 중인 화면을 닫은 뒤 열 수 있어요'); return; }
    traceSheet.close(); daySheet.open && daySheet.close();
    openSite(ts.dataset.traceSite); return;
  }
  const te = ev.target.closest('[data-trace-entry]');
  if (te) {
    if (siteEditor.open) { toast('지금 작성 중인 화면을 닫은 뒤 열 수 있어요'); return; }
    traceSheet.close(); daySheet.open && daySheet.close();
    openEditor(te.dataset.traceEntry); return;
  }
  const tc = ev.target.closest('[data-trace-contact]');
  if (tc) {
    traceSheet.close(); daySheet.open && daySheet.close();
    openContactEditor(tc.dataset.traceContact); return;
  }
  const r = ev.target.closest('[data-trace-rec]');
  if (r) {
    if (siteEditor.open) { toast('지금 작성 중인 화면을 닫은 뒤 열 수 있어요'); return; }
    traceSheet.close(); daySheet.open && daySheet.close();
    openRecordEditor(r.dataset.traceRec);
  }
});

/* ---------- 날짜 상세 ---------- */
const daySheet = document.getElementById('daySheet');
function openDaySheet(k) {
  const e = state.entries[k];
  const hol = holidayOf(k);
  const min = workedMinutes(e);
  const reps = sitesOfKind('repair');
  const prods = sitesOfKind('production');
  const groups = [
    ['📥 입고', reps.filter((s) => s.startDate === k)],
    ['📤 출고', reps.filter((s) => s.endDate === k)],
    ['🔧 수리 중', reps.filter((s) => s.startDate < k && k <= siteDisplayEnd(s) && s.endDate !== k)],
    ['🏭 생산 중', prods.filter((s) => s.startDate <= k && k <= siteDisplayEnd(s) && s.endDate !== k)],
    ['✅ 생산 완료', prods.filter((s) => s.endDate === k)],
  ].filter(([, list]) => list.length);
  const work = entryTimesText(e, k) || '근무 기록 없음';
  document.getElementById('dayBody').innerHTML = `
    <div class="sheet-head">
      <h2>${fmtDateKo(k)}</h2>
      <button type="button" class="icon-btn" data-day-close aria-label="닫기">✕</button>
    </div>
    ${hol ? `<div class="day-hol">🎌 <b>${escapeHTML(hol.name)}</b>${hol.yearly ? ' <small>(매년)</small>' : ''}</div>` : ''}
    <div class="day-work">
      <div><b>근무</b><span>${escapeHTML(work)}</span>${e?.done ? `<p>${escapeHTML(e.done)}</p>` : ''}</div>
      <button type="button" class="btn btn-primary" data-day-write="${k}">${e ? '일지 수정' : '일지 쓰기'}</button>
    </div>
    <div class="day-box">
      <div class="day-box-head"><b>🌴 휴가 · 연차 등록</b><small>${leaveInfo() ? `남은 연차 ${leaveInfo().left}일 / ${leaveInfo().total}일` : `올해 연차 ${leaveUsed(k.slice(0, 4))}일 사용`}</small></div>
      <div class="chip-row">
        ${LEAVE_TYPES.map((t) => `<button type="button" class="chip ${e?.type === t ? 'on' : ''}" data-day-type="${t}">${TYPE_LABEL[t]}</button>`).join('')}
        ${isLeave(e) ? '<button type="button" class="chip off" data-day-type="work">✕ 해제</button>' : ''}
      </div>
    </div>
    <div class="day-box">
      <div class="day-box-head"><b>🎌 공휴일</b>${hol ? `<button type="button" class="link-btn danger" data-day-hol-del="${hol.id}">공휴일 해제</button>` : ''}</div>
      ${hol ? `<p class="hint" style="margin:0">${hol.yearly ? '매년 반복되는 공휴일이에요. 해제하면 모든 해에서 빠져요.' : '이 날짜만 공휴일이에요.'}</p>` : `
      <div class="with-btn">
        <input id="dayHolName" placeholder="공휴일 이름 (예: 창립기념일)" autocomplete="off" />
        <button type="button" class="btn btn-primary" data-day-hol-add="${k}">추가</button>
      </div>
      <label class="check-row"><input type="checkbox" id="dayHolYearly" /> 매년 ${Number(k.slice(5, 7))}월 ${Number(k.slice(8))}일 반복</label>`}
    </div>
    ${groups.map(([title, list]) => `
      <h4 class="day-group">${title} <small>${list.length}건 · 제품 ${list.reduce((a, s) => a + siteDeviceCount(s), 0)}대</small></h4>
      <div class="site-mini-list">${list.map(siteMiniHTML).join('')}</div>`).join('')}
    ${groups.length ? '' : '<p class="hint">이 날짜에 해당하는 수리·생산 기록이 없어요.</p>'}
    <div class="setting-row" style="margin-top:14px">
      <button type="button" class="btn btn-ghost" data-day-new="repair" data-k="${k}">＋ 이 날짜로 입고</button>
      <button type="button" class="btn btn-ghost" data-day-new="production" data-k="${k}">＋ 이 날짜로 생산</button>
    </div>`;
  if (!daySheet.open) daySheet.showModal();
}
daySheet.addEventListener('click', (ev) => {
  if (ev.target === daySheet || ev.target.closest('[data-day-close]')) { daySheet.close(); return; }
  const dk = document.querySelector('#dayBody [data-day-write]')?.dataset.dayWrite;
  const dt = ev.target.closest('[data-day-type]');
  if (dt) {
    const t = dt.dataset.dayType;
    setDayType(dk, t);
    openDaySheet(dk); render();
    toast(t === 'work' ? '휴가를 해제했어요' : `${fmtMD(dk)} ${TYPE_LABEL[t]} 등록`);
    return;
  }
  const ha = ev.target.closest('[data-day-hol-add]');
  if (ha) {
    const name = document.getElementById('dayHolName').value;
    if (!name.trim()) { document.getElementById('dayHolName').focus(); toast('공휴일 이름을 적어 주세요'); return; }
    addHoliday(ha.dataset.dayHolAdd, name, document.getElementById('dayHolYearly').checked);
    openDaySheet(dk); render();
    toast(`🎌 '${name.trim()}' 공휴일 추가`);
    return;
  }
  const hd = ev.target.closest('[data-day-hol-del]');
  if (hd) {
    if (!confirm('이 공휴일을 해제할까요?')) return;
    removeHoliday(hd.dataset.dayHolDel);
    openDaySheet(dk); render();
    toast('공휴일을 해제했어요');
    return;
  }
  const w = ev.target.closest('[data-day-write]');
  if (w) { daySheet.close(); openEditor(w.dataset.dayWrite); return; }
  const n = ev.target.closest('[data-day-new]');
  if (n) { daySheet.close(); openRecordEditor(null, n.dataset.dayNew, n.dataset.k); return; }
  const s = ev.target.closest('[data-site]');
  if (s) { daySheet.close(); openRecordEditor(s.dataset.site); }
});

/* ---------- 수리 / 생산 목록 ---------- */
let recLimit = 60, recLimitKey = '';
function renderRecords(kind) {
  const limKey = `${kind}|${state.recFilter[kind]}|${state.recQuery[kind]}|${state.recBiz}`;
  if (limKey !== recLimitKey) { recLimitKey = limKey; recLimit = 60; }
  const k = KIND[kind];
  const list = sitesOfKind(kind);
  const q = normSerial(state.recQuery[kind]);
  const filter = state.recFilter[kind];
  const counts = { active: 0, planned: 0, done: 0, hold: 0 };
  list.forEach((s) => { const st = siteStatus(s); counts[st === 'waiting' ? 'active' : st]++; });
  const active = list.filter((s) => siteStatus(s) === 'active');
  const waiting = list.filter((s) => siteStatus(s) === 'waiting');
  const activeDev = active.reduce((a, s) => a + siteDeviceCount(s), 0);
  const totalDev = list.reduce((a, s) => a + siteDeviceCount(s), 0);

  const bizF = kind === 'repair' ? state.recBiz : '';
  const items = list
    .filter((s) => statusMatches(s, filter))
    .filter((s) => !bizF || (bizF === '-' ? !bizKey(s.bizName) : bizKey(s.bizName) === bizKey(bizF)))
    .map((s) => {
      if (!q) return { s, hits: [] };
      const hay = normSerial([s.bizName, s.name, s.address, s.manager, s.phone, s.email, s.nvrFen, s.memo, ...(s.moreMgrs || []).flatMap((m) => [m.manager, m.phone, m.email])].join(' '));
      const hits = (s.devices || []).map((d, i) => ({ i, d })).filter(({ d }) =>
        ['model', 'maker', 'cameraIp', ...SERIAL_FIELDS, 'note', 'failReason'].some((f) => normSerial(d[f]).includes(q)) ||
        (d.history || []).some((h) => normSerial(h.from).includes(q)) ||
        (d.moves || []).some((m) => normSerial(`${m.from} ${m.to}`).includes(q)));
      return hay.includes(q) || hits.length ? { s, hits } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.s.startDate.localeCompare(a.s.startDate));

  const grouping = kind === 'repair' && state.settings.groupByBiz;
  if (grouping) items.sort((a, b) => (bizKey(a.s.bizName) || '\uffff').localeCompare(bizKey(b.s.bizName) || '\uffff') || b.s.startDate.localeCompare(a.s.startDate));
  let lastBiz = null;
  const bizHead = (s) => {
    if (!grouping) return '';
    const k = bizKey(s.bizName);
    if (k === lastBiz) return '';
    lastBiz = k;
    const grp = items.filter((x) => bizKey(x.s.bizName) === k);
    const sites = new Set(grp.map((x) => (x.s.name || '').trim()));
    return `<h4 class="biz-group-head">🏢 ${k ? escapeHTML(s.bizName.trim()) : '회사명 미입력'} <small>현장 ${sites.size}곳 · ${grp.length}건 · 제품 ${grp.reduce((a, x) => a + siteDeviceCount(x.s), 0)}대</small></h4>`;
  };
  const cards = items.length
    ? items.slice(0, recLimit).map(({ s, hits }) => {
        const wc = warrantyCounts(s);
        return `${bizHead(s)}
        <article class="card site-card" data-site="${s.id}" tabindex="0" style="--c:${siteColor(s)}">
          ${s.bizName && !grouping && s.kind === 'repair' ? `<div class="site-biz">🏢 ${escapeHTML(s.bizName)}</div>` : ''}
          <div class="entry-top">
            <span class="site-name">${escapeHTML(s.name)}</span>
            <span class="days-badge ${siteStatus(s)}">${siteStatus(s) === 'planned' ? '예정' : siteStatus(s) === 'waiting' ? `대기 ${siteDays(s)}일` : siteDays(s) + '일'}</span>
          </div>
          <div class="site-meta">${escapeHTML(siteDurationText(s))} · ${sitePeriodText(s)}</div>
          ${['waiting', 'active', 'hold'].includes(siteStatus(s)) && s.kind === 'repair' ? `
          <div class="stage-row">
            <span class="stage-pill ${siteStatus(s)}">${{ waiting: '📥 입고됨', hold: '💤 보류' }[siteStatus(s)] || '🔧 수리 중'}</span>
            <span class="stage-btns">
            ${siteStatus(s) === 'hold'
              ? `<button type="button" class="btn btn-primary stage-btn" data-hold="${s.id}">▶ 보류 해제</button>`
              : `<button type="button" class="btn btn-ghost stage-btn hold-btn" data-hold="${s.id}">💤 보류</button>${siteStatus(s) === 'waiting'
              ? `<button type="button" class="btn btn-primary stage-btn" data-stage="${s.id}" data-on="1">🔧 수리 시작</button>`
              : `<button type="button" class="btn btn-ghost stage-btn" data-stage="${s.id}" data-on="0">⏸ 수리 취소</button>`}`}
            </span>
          </div>` : ''}
          ${s.kind === 'production' && prodSite(s) ? `<div class="site-line">🏢 납품 <b>${escapeHTML(s.bizName || '')}</b>${s.address ? `${s.bizName ? ' · ' : ''}${escapeHTML(s.address)}` : s.bizName ? ' <span class="muted">(현장 미정)</span>' : ''}</div>` : ''}
          ${s.address && s.kind === 'repair' ? `<div class="site-line">${k.addrIcon} ${escapeHTML(s.address)}${kind === 'repair' ? ` <a class="mini-link" target="_blank" rel="noopener" href="https://map.naver.com/p/search/${encodeURIComponent(s.address)}">지도</a>` : ''}</div>` : ''}
          ${[s, ...(s.moreMgrs || [])].filter((m) => m.manager || m.phone || m.email).map((m) => `<div class="site-line">👤 <small class="muted">${k.mgrShort}</small> ${escapeHTML(m.manager || '')} ${m.phone ? `<a class="mini-link" href="tel:${escapeHTML(m.phone.replace(/[^0-9+]/g, ''))}">${escapeHTML(m.phone)}</a>` : ''} ${m.email ? `<a class="mini-link" href="mailto:${escapeHTML(m.email)}">✉️ ${escapeHTML(m.email)}</a>` : ''}</div>`).join('')}
          <div class="site-line">📦 <b>총 ${siteDeviceCount(s)}대</b>${siteDeviceCount(s) ? ` <span class="muted">(${escapeHTML(breakdownText(siteDevices(s), 'model'))})</span>` : ''}</div>
          ${s.kind === 'repair' ? (() => { const o = siteDevices(s).filter((d) => d.shipTo && !sameSite(d.shipTo, s.name)); return o.length ? `<div class="site-line">📤 다른 현장으로 ${s.endDate ? '출고' : '출고 예정'} <b>${o.length}대</b> <span class="muted">(${escapeHTML([...new Set(o.map((d) => d.shipTo))].join(', '))})</span></div>` : ''; })() : ''}
          ${s.kind === 'repair' ? `<div class="site-line"><button type="button" class="link-btn" data-open-site="${escapeHTML(s.name)}">🏗️ 현장 현황 보기 ›</button></div>` : ''}
          ${s.kind === 'repair' && s.endDate && !s.costFree && !(Number(s.cost) > 0) ? `<div class="site-line nocost">💰 <b>수리비 미입력</b> <button type="button" class="link-btn" data-cost-open="${s.id}">입력하기 ›</button></div>` : ''}
          ${s.kind === 'repair' && (s.costFree || costOf(s)) ? `<div class="site-line">💰 ${s.costFree ? '<span class="w-chip free">무상 수리</span>' : `수리비 <b>${won(costOf(s).total)}</b> <span class="muted">(부가세 포함 · 공급가 ${won(costOf(s).supply)})</span>`}</div>` : ''}
          ${s.kind === 'repair' && (s.endDate || s.quote) ? `<div class="quote-row"><button type="button" class="btn ${s.quote ? 'btn-ghost' : 'btn-primary'} quote-btn" data-quote="${s.id}">🧾 견적서${s.quote ? ` <span class="mono muted">${escapeHTML(s.quote.no)}</span>` : ' 만들기'}</button>${s.endDate ? `<button type="button" class="btn ${s.shipNotice ? 'btn-ghost' : 'btn-primary alt'} quote-btn" data-ship="${s.id}">📤 출고 안내${s.shipNotice ? ` <span class="muted">${fmtMD(keyDate(s.shipNotice.at))} 보냄</span>` : ''}</button>` : ''}</div>` : ''}
          ${s.nvrFen ? `<div class="site-line">🖥️ NVR FEN <span class="mono">${escapeHTML(s.nvrFen)}</span></div>` : ''}
          ${siteDeviceCount(s) ? `<div class="site-line">🛡️ 입고 시 ${warrantyCountsHTML(wc)}</div>` : ''}
          ${siteDevices(s).some((d) => (d.moves || []).length) ? `<div class="site-line">🚚 현장 이동 기록 <b>${siteDevices(s).filter((d) => (d.moves || []).length).length}대</b> <span class="muted">(${escapeHTML([...new Set(siteDevices(s).flatMap((d) => (d.moves || []).map((m) => m.from)).filter(Boolean))].slice(0, 2).join(', '))}에서)</span></div>` : ''}
          ${s.kind === 'repair' ? (() => { const re = siteDevices(s).map((d) => otherRepairsOf(d, s.id).filter((h) => isBefore(h.rec, s.startDate, s.createdAt))).filter((x) => x.length); if (!re.length) return ''; const last = re.flat().sort((a, b) => b.rec.startDate.localeCompare(a.rec.startDate))[0]; const inW = siteDevices(s).filter((d) => repairCoverage(d, s.startDate, s.id)).length; return `${inW ? `<div class="site-line re-in w">🛡️ <b>수리 보증 중 재입고 ${inW}대</b> <span class="muted">(무상 대상)</span></div>` : ''}<div class="site-line re-in">🔁 <b>다시 들어온 제품 ${re.length}대</b> <span class="muted">(전에 수리 ${re.reduce((a, x) => a + x.length, 0)}번 · 최근 ${fmtYMD(last.rec.startDate)}${!sameSite(last.rec.name, s.name) ? ` ${escapeHTML(last.rec.name)}` : ''})</span></div>`; })() : ''}
          ${s.kind === 'repair' && failSummary(siteDevices(s)) ? `<div class="site-line">${failSummary(siteDevices(s))}</div>` : ''}
          ${s.kind === 'repair' && s.endDate ? `<div class="site-line">${repairWarrantyHTML(s)}</div>` : ''}
          ${hits.map(({ i, d }) => `<div class="serial-hit">제품 ${i + 1} · ${escapeHTML(d.model || '-')} · 카메라 ${escapeHTML(d.camera || '-')} / 라우터 ${escapeHTML(d.router || '-')}${d.usim ? ` / 유심 ${escapeHTML(d.usim)}` : ''}${(d.history || []).length ? ` · 교체 ${(d.history || []).length}회` : ''}</div>`).join('')}
        </article>`;
      }).join('')
    : `<p class="empty">${q ? '검색 결과가 없어요.' : list.length ? '해당하는 기록이 없어요.' : `등록된 ${k.label} 기록이 없어요.<br>위의 ＋ ${k.addBtn} 버튼으로 시작해 보세요.`}</p>`;

  const seg = (key, label, n) => `<button type="button" class="seg-btn ${filter === key ? 'on' : ''}" data-filter="${key}">${label}${n != null ? ` ${n}` : ''}</button>`;
  viewEl.innerHTML = `
    <div class="page-actions">
      <button class="btn btn-primary ${kind === 'production' ? 'alt' : ''} btn-block" data-action="new-${kind}">＋ ${k.addBtn}</button>
    </div>
    <div class="card total-card">
      ${kind === 'repair' ? `<div><b>${waiting.length}곳</b><span>입고 · 수리 대기</span></div>
      <div><b>${active.length}곳</b><span>수리 중 · ${activeDev}대</span></div>` : `<div><b>${active.length}건</b><span>${k.status.active}</span></div>
      <div><b>${activeDev}대</b><span>${k.status.active} 제품</span></div>`}
      <div><b>${totalDev}대</b><span>${kind === 'repair' ? '누적 입고' : '누적 생산'}</span></div>
    </div>
    <div class="seg">
      ${seg('active', k.filter.active, counts.active)}${counts.hold || filter === 'hold' ? seg('hold', '💤 보류', counts.hold) : ''}${seg('planned', k.filter.planned, counts.planned)}${seg('done', k.filter.done, counts.done)}${seg('all', '전체', list.length)}
    </div>
    <input class="search" type="search" placeholder="${kind === 'repair' ? '회사, 현장, 제품명, 시리얼 검색' : '이름, 제품명, 시리얼, 유심 검색'}" value="${escapeHTML(state.recQuery[kind])}" id="recSearch" data-kind="${kind}" autocapitalize="characters" />
    ${kind === 'repair' ? bizFilterHTML(list) : ''}
    <div>${cards}</div>${items.length > recLimit ? `<button type="button" class="btn btn-ghost btn-block" data-rec-more>${Math.min(100, items.length - recLimit)}건 더 보기 <small class="muted">(${recLimit}/${items.length})</small></button>` : ''}`;
}

/* ---------- 거래처 · 담당자 ---------- */
function renderContacts() {
  const q = state.contactQuery.trim().toLowerCase();
  const kind = state.contactKind;
  const count = (k) => state.contacts.filter((c) => c.kind === k).length;
  const list = state.contacts
    .filter((c) => c.kind === kind)
    .map((c) => {
      const rel = relatedRecords(c);
      const lastRec = latestRecord(rel);
      return { c, rel, lastRec, last: lastRec ? (lastRec.endDate || lastRec.startDate) : '' };
    })
    .filter(({ c }) => !q || [c.company, c.manager, c.phone, c.email, c.address, c.memo].join(' ').toLowerCase().includes(q))
    .sort((a, b) => b.last.localeCompare(a.last) || (a.c.company || '').localeCompare(b.c.company || ''));
  const tel = (p) => p.replace(/[^0-9+]/g, '');
  const cards = list.map(({ c, rel, lastRec }, i) => {
    const active = rel.filter((s) => siteStatus(s) === 'active').length;
    return `
      <article class="contact-card" data-contact="${c.id}" style="--i:${Math.min(i, 12)}">
        <div class="contact-top">
          <span class="contact-avatar">${escapeHTML((c.manager || c.company || '?').trim().charAt(0))}</span>
          <div class="contact-main">
            <b>${escapeHTML(c.company || '(거래처명 없음)')}</b>
            <span>👤 ${escapeHTML(c.manager || '담당자 미입력')}</span>
          </div>
          ${active ? `<span class="w-chip none">${KIND[kind].status.active} ${active}</span>` : ''}
        </div>
        <div class="contact-links">
          ${c.phone ? `<a class="mini-link" href="tel:${escapeHTML(tel(c.phone))}">📞 ${escapeHTML(c.phone)}</a>` : ''}
          ${c.email ? `<a class="mini-link" href="mailto:${escapeHTML(c.email)}">✉️ ${escapeHTML(c.email)}</a>` : ''}
        </div>
        ${c.address ? `<div class="site-line">📍 ${escapeHTML(c.address)}</div>` : ''}
        <div class="contact-meta">${lastRec ? `<b>${lastDoneText(lastRec)}</b><span>${escapeHTML(lastRec.name)} · 총 ${rel.length}건</span>` : `<span>아직 ${KIND[kind].label} 기록 없음</span>`}</div>
      </article>`;
  }).join('');
  viewEl.innerHTML = `
    ${subHead('📇 거래처 · 담당자')}
    <div class="seg">
      <button type="button" class="seg-btn ${kind === 'repair' ? 'on' : ''}" data-ctkind="repair">🔧 수리 거래처 ${count('repair')}</button>
      <button type="button" class="seg-btn ${kind === 'production' ? 'on' : ''}" data-ctkind="production">🏭 생산 거래처 ${count('production')}</button>
    </div>
    <input id="contactSearch" class="search" type="search" placeholder="🔍 거래처, 담당자, 전화, 이메일 검색" value="${escapeHTML(state.contactQuery)}" />
    <button class="btn btn-primary btn-block ${kind === 'production' ? 'alt' : ''}" data-action="new-contact" style="margin-bottom:12px">＋ 새 ${KIND[kind].label} 거래처</button>
    <p class="hint">${KIND[kind].label} 거래처는 ${KIND[kind].label} 입력에서만 자동 입력돼요. ${KIND[kind].label} 기록을 저장하면 처음 보는 담당자는 자동으로 추가돼요.</p>
    ${cards || `<p class="empty">${q ? '검색 결과가 없어요.' : '아직 거래처가 없어요.'}</p>`}`;
}

const contactSheet = document.getElementById('contactSheet');
const contactForm = document.getElementById('contactForm');
let editingContactId = null;

function openContactEditor(id) {
  const c = id ? state.contacts.find((x) => x.id === id) : null;
  editingContactId = c ? c.id : null;
  const d = c || { kind: state.contactKind, company: '', manager: '', phone: '', email: '', address: '', memo: '' };
  const k = KIND[d.kind];
  const rel = c ? relatedRecords(c).sort((a, b) => b.startDate.localeCompare(a.startDate)) : [];
  contactForm.innerHTML = `
    <div class="sheet-head">
      <h2>${c ? `📇 ${escapeHTML(c.company || c.manager)}` : `📇 새 ${k.label} 거래처`}</h2>
      <button type="button" class="icon-btn" data-ct-close aria-label="닫기">✕</button>
    </div>
    <p class="ct-kind ${d.kind}">${k.icon} ${k.label} 거래처</p>
    <label class="field"><span>${d.kind === 'production' ? '납품 회사명 *' : '거래처 / 현장명 *'}</span><input name="company" required value="${escapeHTML(d.company)}" placeholder="예) 강남 OO빌딩, OO건설" /></label>
    <div class="setting-row">
      <label class="field"><span>${d.kind === 'production' ? '납품처 담당자' : '현장 담당자'}</span><input name="manager" value="${escapeHTML(d.manager)}" placeholder="이름" /></label>
      <label class="field"><span>연락처</span><input name="phone" type="tel" inputmode="tel" value="${escapeHTML(d.phone)}" placeholder="전화번호" /></label>
    </div>
    <label class="field"><span>이메일</span><input name="email" type="email" inputmode="email" autocapitalize="off" spellcheck="false" value="${escapeHTML(d.email)}" placeholder="name@company.com" /></label>
    <label class="field"><span>주소</span><input name="address" value="${escapeHTML(d.address)}" placeholder="현장 / 회사 주소" /></label>
    <label class="field"><span>메모</span><textarea name="memo" rows="2" placeholder="예) 오전에만 통화 가능, 세금계산서 이메일">${escapeHTML(d.memo || '')}</textarea></label>
    ${rel.length ? `
      <div class="ct-last">${lastDoneText(rel[0])}<small>${escapeHTML(rel[0].name)}</small></div>
      <label class="check-row"><input type="checkbox" name="applyRelated" checked /> <span>관련 ${k.label} 기록 ${rel.length}건에도 바뀐 내용 반영<small>담당자 · 연락처 · 이메일${d.kind === 'repair' ? ' · 주소' : ''}가 함께 바뀌어요</small></span></label>
      <details class="bk-sec" open><summary>관련 기록 <b>${rel.length}</b></summary>
        ${rel.slice(0, 30).map((s) => `<button type="button" class="bk-row ct-rec" data-ct-rec="${s.id}"><span>${KIND[s.kind].icon} ${escapeHTML(s.name)}</span><small>${fmtYMD(s.startDate)} ~ ${s.endDate ? fmtYMD(s.endDate) : KIND[s.kind].status[siteStatus(s)]} · ${(s.devices || []).filter(deviceFilled).length}대</small></button>`).join('')}
      </details>` : ''}
    <div class="sheet-actions">
      ${c ? '<button type="button" class="btn btn-danger" data-ct-delete>삭제</button>' : '<span></span>'}
      <button type="submit" class="btn btn-primary">저장</button>
    </div>`;
  contactSheet.showModal();
  if (!c) contactForm.company.focus();
}

contactForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = contactForm;
  const v = Object.fromEntries(['company', 'manager', 'phone', 'email', 'address', 'memo'].map((k) => [k, f[k].value.trim()]));
  if (!v.company) { f.company.focus(); return; }
  if (v.email && !isEmail(v.email) && !confirm(`이메일 형식이 맞지 않아요: ${v.email}\n그래도 저장할까요?`)) { f.email.focus(); return; }
  const kind = state.contacts.find((c) => c.id === editingContactId)?.kind || state.contactKind;
  const dup = state.contacts.find((c) => c.id !== editingContactId && c.kind === kind && contactKey(c.company, c.manager) === contactKey(v.company, v.manager));
  if (dup && !confirm(`'${v.company} · ${v.manager || '담당자 없음'}'은(는) 이미 있어요. 그래도 저장할까요?`)) return;
  const old = state.contacts.find((c) => c.id === editingContactId);
  let applied = 0;
  if (old) {
    const rel = relatedRecords(old);
    if (f.applyRelated?.checked && rel.length) {
      rel.forEach((s) => {
        s.manager = v.manager; s.phone = v.phone; s.email = v.email;
        if (s.kind === 'production') s.bizName = v.company;
        else { s.name = v.company; if (v.address) s.address = v.address; }
        s.updatedAt = Date.now();
      });
      applied = rel.length;
      saveSites();
    }
    Object.assign(old, v, { updatedAt: Date.now() });
  } else {
    state.contacts.push({ id: uid(), kind, ...v, createdAt: Date.now(), updatedAt: Date.now() });
  }
  saveContacts();
  contactSheet.close();
  render();
  toast(old ? (applied ? `저장했어요 · 관련 기록 ${applied}건에도 반영` : '저장했어요') : `'${v.company}' ${KIND[kind].label} 거래처를 추가했어요`, 2400);
});
contactForm.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-ct-close]')) { contactSheet.close(); return; }
  const r = ev.target.closest('[data-ct-rec]');
  if (r) { contactSheet.close(); openRecordEditor(r.dataset.ctRec); return; }
  if (ev.target.closest('[data-ct-delete]')) {
    const c = state.contacts.find((x) => x.id === editingContactId);
    if (!c || !confirm(`'${c.company}' 거래처를 삭제할까요?\n(수리·생산 기록은 그대로 남아요)`)) return;
    snapBefore(`거래처 '${c.company}' 삭제 전`);
    state.contacts = state.contacts.filter((x) => x.id !== c.id);
    saveContacts();
    contactSheet.close();
    render();
    toast('거래처를 삭제했어요');
  }
});
// 작성 화면은 바깥(어두운 부분)을 눌러도 닫히지 않음 → ✕ 또는 뒤로가기로 닫기

/* ---------- 업무일지 목록 ---------- */
function renderLogs() {
  const q = state.query.trim().toLowerCase();
  const items = Object.values(state.entries)
    .filter((e) => {
      if (!q) return true;
      const names = (e.siteIds || []).map((id) => siteById(id)?.name || '').join(' ');
      return [e.done, e.plan, e.note, e.date, names].join(' ').toLowerCase().includes(q);
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  const list = items.length
    ? items.map((e) => {
        const min = workedMinutes(e);
        const body = e.done || e.note || e.plan || '';
        const sites = (e.siteIds || []).map(siteById).filter(Boolean);
        let tt;
        return `
          <article class="card entry" data-entry="${e.date}" tabindex="0">
            <div class="entry-top">
              <span class="entry-date">${fmtDateKo(e.date)}<small>${e.date.slice(0, 4)}</small></span>
              <span class="pill-wrap">${e.wip ? '<span class="pill wip">✏️ 작성 중</span>' : ''}<span class="pill">${e.type && e.type !== 'work' ? TYPE_LABEL[e.type] + ' · ' : ''}${min ? fmtLong(min) : e.start ? '근무 중' : '-'}</span></span>
            </div>
            ${sites.length ? `<div class="entry-sites">${sites.map((s) => `<span class="site-tag" style="--c:${siteColor(s)}">${K(s).icon} ${escapeHTML(s.name)}</span>`).join('')}</div>` : ''}
            ${(tt = entryTimesText(e, e.date)) ? `<div class="entry-times-line">⏰ ${escapeHTML(tt)}</div>` : ''}
            <div class="entry-body">${escapeHTML(body || (sites.length ? '' : '(내용 없음)'))}</div>
          </article>`;
      }).join('')
    : `<p class="empty">${q ? '검색 결과가 없어요.' : '아직 작성한 일지가 없어요.'}</p>`;
  viewEl.innerHTML = `
    ${subHead('업무일지')}
    <div class="page-actions"><button class="btn btn-primary" data-action="write-today">✎ 오늘 일지 쓰기</button><button class="btn btn-ghost" data-go="report">🗒️ 보고서</button></div>
    <button type="button" class="link-btn imp-open-link" data-imp-open>📥 엑셀 파일로 일지 한꺼번에 올리기 ›</button>
    <input class="search" type="search" placeholder="업무 내용, 현장명 검색" value="${escapeHTML(state.query)}" id="searchInput" />
    <div>${list}</div>`;
}

/* ---------- 통계 ---------- */
function renderStats() {
  const now = new Date();
  const tKey = todayKey();
  const mPrefix = tKey.slice(0, 7);
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  const monthData = months.map((md) => ({ md, ...summarize(monthEntries(md)) }));
  const maxM = Math.max(60, ...monthData.map((x) => x.total));
  const ws = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)); // 월요일부터
  const week = [];
  for (let i = 0; i < 7; i++) { const d = new Date(ws); d.setDate(ws.getDate() + i); week.push({ d, min: workedMinutes(state.entries[toKey(d)]) }); }
  const weekTotal = week.reduce((a, x) => a + x.min, 0);
  const maxW = Math.max(state.settings.dailyTarget * 60, ...week.map((x) => x.min));

  const reps = sitesOfKind('repair');
  const repActive = reps.filter((s) => siteStatus(s) === 'active');
  const repDone = reps.filter((s) => siteStatus(s) === 'done' && s.endDate.startsWith(mPrefix));
  const avgDays = repDone.length ? (repDone.reduce((a, s) => a + siteDays(s), 0) / repDone.length).toFixed(1) + '일' : '-';
  const activeDevs = repActive.flatMap(siteDevices);
  const wc = { free: 0, paid: 0, none: 0 };
  repActive.forEach((s) => { const c = warrantyCounts(s); wc.free += c.free; wc.paid += c.paid; wc.none += c.none; });
  const prods = sitesOfKind('production');
  const prodDone = prods.filter((s) => siteStatus(s) === 'done' && s.endDate.startsWith(mPrefix));
  const prodActive = prods.filter((s) => siteStatus(s) === 'active');
  const bdRows = (devs, field, empty) => breakdown(devs, field, empty).map(([k, n]) => `<div class="bd-row"><span>${escapeHTML(k)}</span><b>${n}대</b></div>`).join('');

  viewEl.innerHTML = `
    ${subHead('통계')}
    <section class="card">
      <h3>🔧 수리 · 이번 달</h3>
      <div class="summary four">
        <div class="stat"><b>${repActive.length}곳</b><span>수리 중</span></div>
        <div class="stat"><b>${repDone.length}곳</b><span>출고</span></div>
        <div class="stat"><b>${repDone.reduce((a, s) => a + siteDeviceCount(s), 0)}대</b><span>출고 제품</span></div>
        <div class="stat"><b>${avgDays}</b><span>평균 기간</span></div>
      </div>
      ${(() => {
        const cs = repDone.map(costOf).filter(Boolean);
        const sum = (f) => cs.reduce((a, c) => a + c[f], 0);
        const year = reps.filter((s) => s.endDate && s.endDate.startsWith(mPrefix.slice(0, 4)) && siteStatus(s) === 'done').map(costOf).filter(Boolean);
        return `<div class="cost-sum stat-cost">
          <div><span>이번 달 출고 수리비 (${cs.length}건)</span><b>${won(sum('total'))}</b></div>
          <div><span>└ 공급가액 / 부가세</span><b class="muted">${won(sum('supply'))} / ${won(sum('vat'))}</b></div>
          <div><span>올해 누적 (부가세 포함)</span><b>${won(year.reduce((a, c) => a + c.total, 0))}</b></div>
        </div>`;
      })()}
    </section>
    <section class="card">
      <h3>수리 중 제품 · 총 ${activeDevs.length}대</h3>
      ${activeDevs.length ? `
        <div class="warranty-bar">
          <div class="free" style="flex:${wc.free}"></div><div class="paid" style="flex:${wc.paid}"></div><div class="none" style="flex:${wc.none}"></div>
        </div>
        <p class="hint" style="margin:6px 0 12px">${warrantyCountsHTML(wc)} <span class="muted">(입고일 기준 · 개통일 + ${state.settings.warrantyMonths}개월, 또는 이전 수리 출고일 + ${state.settings.repairWarrantyMonths}개월)</span></p>
        <div class="bd-grid">
          <div><h4>제품명별</h4>${bdRows(activeDevs, 'model', '제품명 없음')}</div>
          <div><h4>카메라 제조사별</h4>${bdRows(activeDevs, 'maker', '제조사 없음')}</div>
        </div>` : '<p class="hint" style="margin:0">수리 중인 제품이 없어요.</p>'}
    </section>
    <section class="card">
      <h3>🏭 생산 · 이번 달</h3>
      <div class="summary">
        <div class="stat"><b>${prodActive.length}건</b><span>생산 중</span></div>
        <div class="stat"><b>${prodDone.length}건</b><span>생산 완료</span></div>
        <div class="stat"><b>${prodDone.reduce((a, s) => a + siteDeviceCount(s), 0)}대</b><span>완료 제품</span></div>
      </div>
    </section>
    <section class="card">
      <h3>⏱️ 이번 주 근무 · 총 ${fmtLong(weekTotal)}</h3>
      <div class="bars">
        ${week.map((x) => `
          <div class="bar ${toKey(x.d) === tKey ? 'cur' : ''}">
            <em>${x.min ? fmtShort(x.min) : ''}</em>
            <i style="height:${(x.min / maxW) * 100}%"></i>
            <span>${DOW[x.d.getDay()]}</span>
          </div>`).join('')}
      </div>
      <p class="hint">주 40시간 기준 남은 시간: ${fmtLong(Math.max(0, WEEK_TARGET_MIN - weekCredit()))} <span class="muted">(연차 포함)</span></p>
      ${(() => { const w = otMinutesOf(weekKeys()), m = otMinutesOf(monthKeys()); return `<div class="summary ot-sum">
        <div class="stat"><b>${fmtShort(w) || '0'}</b><span>이번 주 잔업</span></div>
        <div class="stat"><b>${fmtShort(m) || '0'}</b><span>이번 달 잔업</span></div>
        <div class="stat"><b>${state.settings.hourlyWage ? won(otPay(m)) : '-'}</b><span>${state.settings.hourlyWage ? '이번 달 예상 잔업수당' : '시급을 적으면 잔업수당'}</span></div>
      </div>`; })()}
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
    </section>`;
}

/* ---------- 설정 · 백업 ---------- */
function renderSettings() {
  const st = state.settings;
  const last = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
  viewEl.innerHTML = `
    ${subHead('설정 · 백업')}
    <button type="button" class="card setting-link" data-go="homeset"><span><b>🏠 홈 화면 편집</b><small>홈에 보일 칸 고르기 · 순서 바꾸기</small></span><i>›</i></button>
    <button type="button" class="card setting-link" data-wn-open><span><b>📣 새 기능 안내</b><small>버전마다 새로 생기고 바뀐 것 · 지금 ${WHATS_NEW[0].v}</small></span><i>›</i></button>
    <section class="card">
      <h3>📒 업무일지</h3>
      <label class="check-row switch-row"><input type="checkbox" data-plan-checklist ${st.planChecklist ? 'checked' : ''} /> <span>어제 적은 '내일 할 일'을 체크리스트로 보기</span></label>
      <p class="hint" style="margin:6px 0 0">켜면 다음 일지에서 할 일이 한 줄씩 체크 칸으로 나와요. 체크하면 '오늘 한 일'로 들어가고, 못 한 건 버튼 하나로 다시 '내일 할 일'로 넘겨요.</p>
      <label class="check-row switch-row" style="margin-top:10px"><input type="checkbox" data-weekend-log ${st.weekendLogRemind ? '' : 'checked'} /> <span>🏖️ 주말·공휴일은 일지 알림 안 받기</span></label>
      <p class="hint" style="margin:6px 0 0">켜 두면 주말이나 공휴일에 출근해도 '일지를 아직 안 썼어요' 알림이 안 떠요. 출퇴근 기록과 근무 시간 계산은 그대로예요.</p>
      <label class="check-row switch-row" style="margin-top:10px"><input type="checkbox" data-diary-look ${st.diaryLook !== false ? 'checked' : ''} /> <span>📔 일지를 다이어리처럼 보기</span></label>
      <p class="hint" style="margin:6px 0 0">종이 공책에 손글씨로 쓰는 느낌이에요. 보기만 바뀌고 기록과 기능은 그대로예요.</p>
      ${st.diaryLook !== false ? `<div class="paper-picks">${DIARY_PAPERS.map((p) => `<button type="button" class="paper-pick ${diaryPaper() === p.id ? 'on' : ''}" data-paper-pick="${p.id}" aria-label="${p.label}"><i data-paper="${p.id}"></i>${p.label}</button>`).join('')}</div>` : ''}
    </section>
    <section class="card">
      <h3>📗 전체 엑셀 파일</h3>
      <p class="hint" style="margin:0 0 10px">일지·출퇴근·월별 근무·수리·생산·견적서·현장 제품·거래처·연차를 <b>엑셀 파일 하나</b>에 시트별로 정리해서 저장해요.</p>
      <button class="btn btn-primary btn-block" data-action="export-xlsx">📗 전체 엑셀로 저장</button>
    </section>
    ${typeof quoteSettingsCardHTML === 'function' ? quoteSettingsCardHTML() : ''}
    ${typeof appNotiCardHTML === 'function' ? appNotiCardHTML() : ''}
    <section class="card" id="snapCard">${snapCardHTML()}</section>
    <section class="card backup-card">
      <h3>💾 백업 파일 저장</h3>
      <p class="hint" style="margin:0 0 12px">일지·수리·생산 기록 전체를 파일 하나로 저장해요. 파일 이름에 저장한 날짜와 시간이 들어가요.<br>예) <b>backup_${fileStamp()}.json</b> → ${fileStamp().replace(/^(\d+)-(\d+)-(\d+)_(\d+)-(\d+)$/, '$1년 $2월 $3일 $4시 $5분')}</p>
      <div class="setting-row">
        <button class="btn btn-primary" data-action="export-json">⬇️ 파일로 저장</button>
        ${canShareFiles() ? '<button class="btn btn-primary alt" data-action="share-json">📤 카톡·메일로 보내기</button>' : ''}
      </div>
      <p class="hint">마지막 백업: <b>${last ? fmtDateTime(new Date(last)) : '아직 없음'}</b></p>
      ${(() => { const cur = backupRemindDays(), custom = backupCustomOpen || !BACKUP_REMIND_OPTS.includes(cur); return `<label class="backup-every">🔔 백업 안 했다고 알려 주기
        <select data-backup-remind>${BACKUP_REMIND_OPTS.map((n) => `<option value="${n}" ${!custom && cur === n ? 'selected' : ''}>${n ? `${n}일 지나면` : '알리지 않기'}</option>`).join('')}<option value="custom" ${custom ? 'selected' : ''}>직접 입력</option></select>
      </label>
      ${custom ? `<div class="backup-custom"><input type="number" inputmode="numeric" min="1" max="365" step="1" value="${cur || ''}" data-backup-days aria-label="며칠마다 알릴지" /><span>일 지나면 알려 주기</span><button type="button" class="btn btn-primary" data-backup-days-save>저장</button></div>
      <p class="hint" style="margin:4px 0 0">1일부터 365일까지 넣을 수 있어요.</p>` : ''}`; })()}
      ${typeof autoBackupRowHTML === 'function' ? autoBackupRowHTML() : ''}
      ${(() => { const u = storageUsage(); return `<div class="storage-box ${u.pct >= 70 ? 'warn' : ''}">
        <div class="storage-top"><span>📦 앱 저장 공간</span><b>${u.mb < 0.1 ? '0.1MB 미만' : u.mb.toFixed(1) + 'MB'} / 약 5MB (${u.pct}%)</b></div>
        <div class="storage-bar"><i style="width:${Math.max(2, u.pct)}%"></i></div>
        ${u.pct >= 70 ? '<small>⚠️ 거의 찼어요. 백업한 뒤 오래된 임시저장글을 정리해 주세요.</small>' : ''}
        ${storagePersisted === 'app' ? '<small>🔒 앱 안에 저장돼요 · 앱을 지우지 않는 한 그대로 남아요. 휴대폰을 바꿀 때는 백업 파일로 옮겨요</small>' : storagePersisted === true ? '<small>🔒 데이터 보호 켜짐 · 휴대폰 공간이 부족해도 브라우저가 이 앱 데이터를 지우지 않아요</small>' : storagePersisted === false ? '<small>🔓 데이터 보호 꺼짐 · 앱을 홈 화면에 설치해 두면 켜지는 경우가 많아요. 백업을 자주 해 주세요</small>' : ''}
      </div>`; })()}
    </section>
    <section class="card">
      <h3>📥 엑셀로 일지 한꺼번에 올리기</h3>
      <p class="hint" style="margin:0 0 10px">회사 엑셀이나 이카운트에서 뽑은 파일(.xlsx·.csv)을 올리면 날짜별로 일지에 넣어요. 칸은 앱이 알아서 맞추고, 가져오기 전에 미리 보여 드려요.</p>
      <button type="button" class="btn btn-primary btn-block" data-imp-open>📥 엑셀 파일 올리기</button>
    </section>
    <section class="card">
      <h3>📂 백업 파일 불러오기</h3>
      <label class="dropzone" for="importFile">
        <span class="dz-icon">📄</span>
        <b>백업 파일 선택</b>
        <small>여기를 누르거나, PC에서는 파일을 끌어다 놓으세요</small>
      </label>
      <input type="file" id="importFile" accept="application/json,.json" hidden />
      <p class="hint">파일을 올리면 <b>안에 저장된 내용을 먼저 보여드려요.</b> 확인한 뒤 "합치기" 또는 "바꾸기"를 눌러야 적용돼요.</p>
    </section>
    <section class="card">
      <h3>📊 엑셀로 내보내기 (CSV)</h3>
      <div class="setting-row">
        <button class="btn btn-ghost" data-action="export-records-csv" data-kind="repair">🔧 수리</button>
        <button class="btn btn-ghost" data-action="export-records-csv" data-kind="production">🏭 생산</button>
        <button class="btn btn-ghost" data-action="export-csv">📒 업무일지</button>
      </div>
      <p class="hint">보고용으로 엑셀에서 바로 열 수 있어요. 다시 불러오는 건 위의 백업 파일로 해요.</p>
    </section>
    <section class="card">
      <form id="settingsForm">
        <h3>무상기간</h3>
        <div class="setting-row">
          <label class="field"><span>제품 무상 (라우터 개통일로부터, 개월)</span><input type="number" name="warrantyMonths" min="1" max="120" value="${st.warrantyMonths}" /></label>
          <label class="field"><span>수리 보증 (출고일로부터, 개월)</span><input type="number" name="repairWarrantyMonths" min="1" max="60" value="${st.repairWarrantyMonths}" /></label>
        </div>
        <p class="hint" style="margin:0 0 12px">수리 입고 시 ① 개통일 + ${st.warrantyMonths}개월 이내이거나 ② 이전 수리 출고일 + ${st.repairWarrantyMonths}개월 이내에 다시 들어오면 무상으로 표시해요.</p>
        <h3>기본 근무시간</h3>
        <p class="hint" style="margin:0 0 10px">지난 날짜 일지를 새로 쓸 때 미리 채워 넣는 시간이에요. 오늘 출근·퇴근은 여기 시간으로 찍히지 않고 <b>출근·퇴근 버튼이나 플렉스 알림</b>으로만 찍혀요.</p>
        ${topClockToggleHTML()}
        <div class="setting-row">
          <label class="field"><span>출근</span><input type="time" name="start" value="${st.start}" /></label>
          <label class="field"><span>퇴근</span><input type="time" name="end" value="${st.end}" /></label>
        </div>
        <div class="setting-row">
          <label class="field"><span>점심 시작</span><input type="time" name="breakStart" value="${st.breakStart || ''}" /></label>
          <label class="field"><span>휴게시간 (분)</span><input type="number" name="breakMin" min="0" step="5" value="${st.breakMin}" /></label>
          <label class="field"><span>하루 목표 (시간)</span><input type="number" name="dailyTarget" min="1" max="24" step="0.5" value="${st.dailyTarget}" /></label>
        </div>
        <div class="setting-row">
          <label class="field"><span>시급 (원, 잔업수당 계산용 · 비워도 돼요)</span><input type="text" inputmode="numeric" name="hourlyWage" placeholder="예) 12000" value="${st.hourlyWage ? Number(st.hourlyWage).toLocaleString('ko-KR') : ''}" /></label>
        </div>
        <p class="hint" style="margin:0 0 12px">시급을 적으면 잔업 시간 × 시급 × 1.5로 예상 잔업수당을 보여 줘요 (대략이에요).</p>
        <button class="btn btn-primary btn-block" type="submit">설정 저장</button>
      </form>
    </section>
    <section class="card">
      <h3>데이터</h3>
      <p class="hint" style="margin:0 0 10px">일지 ${Object.keys(state.entries).length}개 · 수리 ${sitesOfKind('repair').length}건 · 생산 ${sitesOfKind('production').length}건</p>
      <button class="btn btn-danger" data-action="wipe">전체 삭제</button>
    </section>`;
}

/* =========================================================
 * 출퇴근
 * ========================================================= */
function hasDrafts() { return draftCount() > 0; }
function clockIn(t = nowHM(), extra = {}, k = todayKey()) {
  const e = state.entries[k];
  // 출근 없이 퇴근만 찍혀 있던 날: 퇴근이 출근보다 뒤면 그 퇴근 기록은 그대로 둠
  const keepEnd = e?.end && !e.start && toMin(e.end) > toMin(t);
  upsertEntry(k, { start: t, startBy: 'button', ...(keepEnd ? {} : { end: '', endBy: '' }), ...extra });
  render();
  toast(`${t} 출근 기록 완료`);
}
function clockOut(t = nowHM(), extra = {}, k = todayKey()) {
  upsertEntry(k, { end: t, endBy: 'button', ...extra });
  render();
  toast(wipEntries().length ? `${t} 퇴근 기록 · 작성 중인 일지가 있어요 (✏️ 작성 중)` : hasDrafts() ? `${t} 퇴근 기록 · 작성 중이던 내용은 임시 저장돼 있어요` : `${t} 퇴근 기록 · 수고했어요!`, 3000);
}

/* =========================================================
 * 업무일지 편집 (+ 임시 저장)
 * ========================================================= */
const editor = document.getElementById('editor');
const form = document.getElementById('editorForm');
const sitePicks = document.getElementById('sitePicks');
let editingKey = null;
let pickedSiteIds = [];
let entryOriginal = '';

function readEntryForm() {
  return {
    date: form.date.value, done: form.done.value, plan: form.plan.value, note: form.note.value, siteIds: [...pickedSiteIds],
  };
}
function fillEntryForm(v) {
  ['date', 'done', 'plan', 'note'].forEach((f) => { form[f].value = v[f] ?? ''; });
  pickedSiteIds = [...(v.siteIds || [])];
}
/* 업무일지는 쓰는 대로 그날 일지에 바로 저장. '작성 완료'를 누르기 전까지는 ✏️ 작성 중 */
let entrySnapshot = null, entryChanged = false, entryAutoTimer = null, entryWip = true;
function entryHasText(e) { return !!(e && (e.done || e.plan || e.note)); }
/** 쓰던 일지를 지금 바로 저장 (입력이 멈추면 · 닫을 때 · 앱을 내릴 때) */
function saveEntryDraft() {
  clearTimeout(entryAutoTimer);
  if (!editor.open || !editingKey) return;
  if (form.date.value && form.date.value !== editingKey) return; // 날짜를 바꾼 중에는 원래 날짜를 덮지 않음
  const v = readEntryForm();
  if (!entryChanged && JSON.stringify(v) === entryOriginal) return;
  // 업무일지는 내용만 저장 (출퇴근 시간은 버튼·플렉스 알림으로만)
  upsertEntry(editingKey, { siteIds: (v.siteIds || []).filter((id) => siteById(id)), done: v.done, plan: v.plan, note: v.note, wip: entryWip });
  entryChanged = true;
  document.getElementById('editorDelete').style.visibility = 'visible';
  renderEntryStatus();
}
function autoSaveEntry() { clearTimeout(entryAutoTimer); entryAutoTimer = setTimeout(saveEntryDraft, 1000); }
function renderEntryStatus() {
  const box = document.getElementById('entryRestore');
  const e = state.entries[editingKey];
  if (!entryChanged) {
    box.innerHTML = e?.wip ? '<div class="entry-status">✏️ 작성 중 · 저장돼 있어요</div>'
      : entryHasText(e) ? '<div class="entry-status done">✅ 작성 완료된 일지 · 고치면 바로 저장돼요</div>' : '';
    return;
  }
  if (!e) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="entry-status ${e.wip ? '' : 'done'}">${e.wip ? '✏️ 작성 중' : '✅ 작성 완료'} · 자동 저장됨 ${nowHM(new Date(e.updatedAt || Date.now()))}
    <button type="button" class="link-btn" data-entry-discard>↩ 되돌리기</button></div>`;
}

/** 이 날짜 전에 마지막으로 적은 '내일 할 일' (최근 30일) */
function prevPlanOf(k) {
  for (let i = 1; i <= 30; i++) {
    const d = addDaysKey(k, -i);
    const e = state.entries[d];
    if (e?.plan?.trim()) return { date: d, plan: e.plan.trim() };
  }
  return null;
}
/** '내일 할 일'을 한 줄씩 (앞의 -, •, 1. 같은 표시는 뺌) */
function planLines(plan) {
  return String(plan || '').split('\n').map((l) => l.replace(/^\s*(?:[-•*·▪︎]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}
/** 오늘 한 일 칸에 이 줄이 들어 있는지 (앞 표시·띄어쓰기 무시) */
function doneHasLine(done, line) {
  const n = (v) => v.replace(/\s+/g, '');
  return planLines(done).some((l) => n(l) === n(line));
}
function appendLines(field, lines) {
  const cur = field.value.trimEnd();
  const add = lines.map((l) => `- ${l}`).join('\n');
  field.value = cur ? `${cur}\n${add}` : add;
}
function renderPrevPlan() {
  const box = document.getElementById('prevPlan');
  const k = form.date.value || editingKey;
  const p = k ? prevPlanOf(k) : null;
  const act = k ? dayActivity(k) : [];
  const actNew = act.filter((a) => !doneHasLine(form.done.value, a.text));
  const actHTML = act.length ? `<div class="day-act">
    <div class="pp-head"><b>📥 이날 앱에 남은 기록 ${act.length}건</b>
      <button type="button" class="chip ${actNew.length ? '' : 'on'}" data-day-act ${actNew.length ? '' : 'disabled'}>${actNew.length ? (actNew.length < act.length ? `남은 ${actNew.length}건 넣기` : '오늘 한 일로 넣기') : '✓ 넣었어요'}</button></div>
    <ul>${act.map((a) => `<li class="${doneHasLine(form.done.value, a.text) ? 'got' : ''}">${escapeHTML(a.text)}</li>`).join('')}</ul></div>` : '';
  if (!p) { box.innerHTML = actHTML; return; }
  if (state.settings.planChecklist) {
    const lines = planLines(p.plan);
    const left = lines.filter((l) => !doneHasLine(form.done.value, l));
    const curPlan = planLines(form.plan.value);
    const carried = left.length && left.every((l) => curPlan.some((c) => c.replace(/\s+/g, '') === l.replace(/\s+/g, '')));
    box.innerHTML = `<div class="prev-plan">
      <div class="pp-head"><b>📌 ${prevPlanLabel(p, k)} 적은 내일 할 일</b><small class="muted">${lines.length - left.length}/${lines.length} 끝냄</small></div>
      <div class="pp-list">${lines.map((l, i) => { const on = !left.includes(l); return `<label class="pp-item ${on ? 'on' : ''}"><input type="checkbox" data-plan-check="${i}" ${on ? 'checked' : ''} /><span>${escapeHTML(l)}</span></label>`; }).join('')}</div>
      ${left.length ? `<button type="button" class="chip ${carried ? 'on' : ''}" data-plan-carry ${carried ? 'disabled' : ''}>${carried ? '✓ 내일 할 일로 넘겼어요' : `못 한 ${left.length}개 내일 할 일로 넘기기`}</button>` : '<p class="pp-all">🎉 다 끝냈어요</p>'}
    </div>${actHTML}`;
    return;
  }
  const got = form.done.value.includes(p.plan);
  box.innerHTML = `<div class="prev-plan">
    <div class="pp-head"><b>📌 ${prevPlanLabel(p, k)} 적은 내일 할 일</b>
      <button type="button" class="chip ${got ? 'on' : ''}" data-prev-plan ${got ? 'disabled' : ''}>${got ? '✓ 가져왔어요' : '오늘 한 일로 가져오기'}</button></div>
    <p>${escapeHTML(p.plan)}</p></div>${actHTML}`;
}
/**
 * 그날 앱에 남은 업무 기록 → '오늘 한 일' 줄 목록
 * 수리 입고·수리 시작·보류·부품 교체·수리 불가·출고, 견적서, 생산 시작·완료, 현장 제품 등록·이동·폐기
 */
function dayActivity(k) {
  const out = [];
  const add = (text, siteId) => { if (!out.some((x) => x.text === text)) out.push({ text, siteId }); };
  const cnt = (s) => { const n = siteDeviceCount(s); return n ? ` ${n}대` : ''; };
  (state.entries[k]?.visits || []).forEach((v) => add(typeof visitLine === 'function' ? visitLine(v) : `${v.site} 현장 방문`));
  [...state.sites].sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.createdAt || 0) - (b.createdAt || 0)).forEach((s) => {
    const name = s.name || '(이름 없음)';
    if ((s.kind || 'repair') === 'production') {
      const to = prodSite(s);
      if (s.startDate === k && s.endDate !== k) add(`${name} 생산 시작${cnt(s)}`, s.id);
      if (s.endDate === k) add(`${name} 생산 완료${cnt(s)}${to ? ` · ${to} 납품` : ''}`, s.id);
      return;
    }
    if (s.startDate === k) add(`${name} 입고${cnt(s)}`, s.id);
    (s.stageLog || []).filter((x) => x.date === k).forEach((x) => {
      const t = { start: '수리 시작', hold: '수리 보류', unhold: '보류 해제' }[x.action];
      if (t) add(`${name} ${t}`, s.id);
    });
    (s.devices || []).forEach((d) => {
      const label = d.model || '제품';
      (d.history || []).filter((h) => h.date === k).forEach((h) => add(`${name} ${label} ${PART_LABEL[h.part] || '부품'} 교체${h.reason ? ` (${h.reason})` : ''}`, s.id));
      if (d.failed && d.failDate === k) add(`${name} ${label} 수리 불가 판정${d.failReason ? ` (${d.failReason})` : ''}`, s.id);
    });
    if (s.endDate === k) {
      const fail = (s.devices || []).filter((d) => deviceFilled(d) && d.failed).length;
      add(`${name} 수리 완료 · 출고${cnt(s)}${fail ? ` (수리 불가 ${fail}대)` : ''}`, s.id);
    }
    if (s.quote?.date === k) add(`${name} 견적서 작성 (${s.quote.no})`, s.id);
  });
  // 현장 관리에서 적은 기록: 같은 종류·같은 현장끼리 묶어서
  const groups = new Map();
  (state.field?.events || []).filter((e) => (e.date || keyDate(e.createdAt)) === k).forEach((e) => {
    const g = e.type === 'move' ? `move|${e.from}|${e.to}` : `${e.type}|${e.site}`;
    groups.set(g, [...(groups.get(g) || []), e]);
  });
  groups.forEach((list) => {
    const e = list[0];
    if (e.type === 'add') add(`${e.site} 현장 제품 확인·등록 ${list.length}대`);
    if (e.type === 'move') add(`${e.from || '(모름)'} → ${e.to} 제품 ${list.length}대 이동`);
    if (e.type === 'dispose') add(`${e.site} 제품 ${list.length}대 폐기`);
  });
  return out;
}
function renderSitePicks() {
  const k = form.date.value || editingKey;
  const candidates = state.sites.filter((s) => (s.startDate <= k && k <= siteDisplayEnd(s)) || pickedSiteIds.includes(s.id));
  sitePicks.innerHTML = candidates.length
    ? candidates.map((s) => `<button type="button" class="pick ${pickedSiteIds.includes(s.id) ? 'on' : ''}" data-pick="${s.id}" style="--c:${siteColor(s)}">${K(s).icon} ${escapeHTML(s.name)}</button>`).join('')
    : `<span class="hint" style="margin:0">이 날짜에 진행 중인 수리·생산이 없어요.</span>`;
}

function openEditor(key) {
  editingKey = key;
  const e = state.entries[key];
  const s = state.settings;
  const base = {
    date: key, done: e?.done || '', plan: e?.plan || '', note: e?.note || '',
    siteIds: e ? [...(e.siteIds || [])] : (() => { const on = sitesOnDate(key); return on.length === 1 ? [on[0].id] : []; })(),
  };
  fillEntryForm(base);
  entryOriginal = JSON.stringify(readEntryForm());
  entrySnapshot = e ? JSON.parse(JSON.stringify(e)) : null;
  entryChanged = false;
  // 처음 쓰는 일지(출근 기록만 있던 날 포함)는 작성 완료 전까지 ✏️ 작성 중
  entryWip = !e || !!e.wip || !entryHasText(e);
  renderEntryStatus();
  renderSitePicks();
  renderPrevPlan();
  document.getElementById('editorTitle').textContent = fmtDateKo(form.date.value || key);
  document.getElementById('editorDelete').style.visibility = entryHasText(e) ? 'visible' : 'hidden';
  renderEntryTimes();
  editor.showModal();
}
function closeEditor() {
  const moved = form.date.value && form.date.value !== editingKey;
  if (moved) {
    // 날짜를 바꿨으면: 바꾼 날짜로 옮길지 묻기 (아니오면 원래 날짜 일지는 그대로)
    if (confirm(`날짜를 ${fmtDateKo(form.date.value)}(으)로 바꾼 일지를 저장할까요?\n취소를 누르면 바꾼 내용은 버리고 ${fmtDateKo(editingKey)} 일지는 그대로 둬요.`)) {
      if (!commitEntry(entryWip)) return;
      toast(`${fmtDateKo(form.date.value)}(으)로 옮겼어요${entryWip ? ' · ✏️ 작성 중' : ''}`);
    }
    editor.close();
    render();
    return;
  }
  saveEntryDraft();
  const e = state.entries[editingKey];
  if (entryChanged && e) toast(e.wip ? '✏️ 작성 중으로 저장했어요 · 다 쓰면 작성 완료를 눌러 주세요' : '저장했어요', 3000);
  editor.close();
  render();
}
/** 그날 출퇴근 기록 (읽기 전용 · 출퇴근 달력에서 고침) */
function entryTimesText(e, k) {
  const st = attStatus(e, k);
  const over = e?.ot ? liveOver(e, k) : 0;
  const ot = over ? ` (잔업 ${fmtLong(over)})` : '';
  const base = {
    working: `출근 ${st.start} · 지금 근무 중 · ${fmtLong(st.min)}${ot}`,
    done: `출근 ${st.start} · 퇴근 ${st.end} · 근무 ${fmtLong(st.min)}${ot}`,
    noEnd: `출근 ${st.start} · 퇴근 기록 없음`,
    endOnly: `출근 기록 없음 · 퇴근 ${st.end}`,
    leave: st.leave,
    none: '',
  }[st.kind];
  return st.kind === 'leave' || st.kind === 'none' ? base : base + st.extra;
}
function renderEntryTimes() {
  const k = editingKey;
  const t = entryTimesText(state.entries[k], k);
  document.getElementById('entryTimes').innerHTML = `<div class="entry-times"><span>⏰ ${t ? escapeHTML(t) : '출퇴근 기록 없음'}</span>
    <button type="button" class="link-btn" data-entry-att>출퇴근 고치기 ›</button></div>`;
}

form.addEventListener('input', (ev) => {
  if (ev.target.name === 'done' || ev.target.name === 'plan') renderPrevPlan();
  if (ev.target.name === 'date' && form.date.value) {
    document.getElementById('editorTitle').textContent = fmtDateKo(form.date.value);
    renderSitePicks();
    renderPrevPlan();
    return; // 날짜 바꾸기는 작성 완료 때 적용
  }
  autoSaveEntry();
});
form.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-entry-att]')) {
    const k = editingKey;
    saveEntryDraft(); editor.close(); render();
    openAttDay(k);
    return;
  }
  if (ev.target.closest('[data-day-act]')) {
    const k = form.date.value || editingKey;
    const list = dayActivity(k).filter((a) => !doneHasLine(form.done.value, a.text));
    if (!list.length) return;
    appendLines(form.done, list.map((a) => a.text));
    list.forEach((a) => { if (a.siteId && siteById(a.siteId) && !pickedSiteIds.includes(a.siteId)) pickedSiteIds.push(a.siteId); });
    renderSitePicks(); renderPrevPlan();
    saveEntryDraft();
    toast(`오늘 한 일 칸에 ${list.length}줄 넣었어요 · 고쳐 써도 돼요`, 2500);
    return;
  }
  const chk = ev.target.closest('[data-plan-check]');
  if (chk) {
    const p = prevPlanOf(form.date.value || editingKey);
    const line = p && planLines(p.plan)[Number(chk.dataset.planCheck)];
    if (!line) return;
    if (chk.checked) { if (!doneHasLine(form.done.value, line)) appendLines(form.done, [line]); }
    else {
      const n = (v) => v.replace(/\s+/g, '');
      form.done.value = form.done.value.split('\n').filter((l) => n(planLines(l)[0] || '') !== n(line)).join('\n');
    }
    renderPrevPlan();
    saveEntryDraft();
    return;
  }
  if (ev.target.closest('[data-plan-carry]')) {
    const p = prevPlanOf(form.date.value || editingKey);
    if (!p) return;
    const cur = planLines(form.plan.value).map((l) => l.replace(/\s+/g, ''));
    const left = planLines(p.plan).filter((l) => !doneHasLine(form.done.value, l) && !cur.includes(l.replace(/\s+/g, '')));
    if (!left.length) return;
    appendLines(form.plan, left);
    renderPrevPlan();
    saveEntryDraft();
    toast(`못 한 ${left.length}개를 내일 할 일에 넣었어요`, 2500);
    return;
  }
  if (ev.target.closest('[data-prev-plan]')) {
    const p = prevPlanOf(form.date.value || editingKey);
    if (!p) return;
    const cur = form.done.value.trimEnd();
    form.done.value = cur ? `${cur}\n${p.plan}` : p.plan;
    renderPrevPlan();
    saveEntryDraft();
    toast('오늘 한 일 칸에 넣었어요 · 못 한 건 지우거나 고쳐 주세요', 2500);
    return;
  }
  const pick = ev.target.closest('[data-pick]');
  if (pick) {
    const id = pick.dataset.pick;
    pickedSiteIds = pickedSiteIds.includes(id) ? pickedSiteIds.filter((x) => x !== id) : [...pickedSiteIds, id];
    renderSitePicks();
    saveEntryDraft();
    return;
  }
  if (ev.target.closest('[data-entry-discard]')) {
    if (!confirm('이번에 고친 내용을 버리고 열었을 때로 되돌릴까요?')) return;
    clearTimeout(entryAutoTimer);
    if (entrySnapshot) { state.entries[editingKey] = entrySnapshot; saveEntries(); } else deleteEntry(editingKey);
    const k = editingKey;
    editor.close();
    openEditor(k);
    render();
    toast('되돌렸어요');
  }
});
/** 일지 내용을 폼의 날짜에 저장. 날짜를 바꿨으면 원래 날짜에서는 일지 내용만 빼고(출퇴근은 그대로) 옮김 */
function commitEntry(wip) {
  const newKey = form.date.value;
  if (!newKey) return false;
  clearTimeout(entryAutoTimer);
  const target = state.entries[newKey];
  if (newKey !== editingKey && entryHasText(target) && !confirm(`${fmtDateKo(newKey)}에 이미 일지 내용이 있어요. 덮어쓸까요?`)) return false;
  if (newKey !== editingKey && state.entries[editingKey]) {
    if (entrySnapshot) { state.entries[editingKey] = entrySnapshot; saveEntries(); }
    clearEntryText(editingKey);
  }
  upsertEntry(newKey, {
    siteIds: pickedSiteIds.filter((id) => siteById(id)),
    done: form.done.value.trim(), plan: form.plan.value.trim(), note: form.note.value.trim(), wip: !!wip,
  });
  return newKey;
}
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const newKey = commitEntry(false);
  if (!newKey) return;
  editor.close();
  state.month = startOfMonth(fromKey(newKey));
  render();
  toast('✅ 작성 완료');
});
/** 일지 내용만 지움. 출퇴근·연차 기록이 없으면 그날 기록째 삭제 */
function clearEntryText(k) {
  const e = state.entries[k];
  if (!e) return;
  upsertEntry(k, { done: '', plan: '', note: '', siteIds: [], wip: false });
  cleanupEntry(k);
}
document.getElementById('editorDelete').addEventListener('click', () => {
  if (!state.entries[editingKey]) return;
  if (!confirm(`${fmtDateKo(editingKey)} 일지 내용을 지울까요?\n출퇴근 기록은 그대로 남아요.`)) return;
  snapBefore(`${fmtDateKo(editingKey)} 일지 삭제 전`);
  clearTimeout(entryAutoTimer);
  clearEntryText(editingKey);
  editor.close();
  render();
  toast('삭제했어요');
});
document.getElementById('editorClose').addEventListener('click', closeEditor);

editor.addEventListener('cancel', (ev) => { ev.preventDefault(); closeEditor(); }); // Esc / 뒤로가기

/* =========================================================
 * 수리 / 생산 편집 (+ 임시 저장, 부품 교체)
 * ========================================================= */
const siteEditor = document.getElementById('siteEditor');
const siteForm = document.getElementById('siteForm');
let siteDraft = null;
let recOriginal = '';
let curDraftId = null;

function normalizeRecord(r) {
  const kind = r.kind || 'repair';
  const devices = (r.devices || []).map((d) => ({ ...emptyDevice(null, kind), ...d, history: [...(d.history || [])], moves: [...(d.moves || [])] }));
  return { ...r, kind, bizName: r.bizName || '', email: r.email || '', nvrFen: r.nvrFen || '', cost: r.cost || '', costMode: r.costMode || 'excl', costFree: !!r.costFree, costMemo: r.costMemo || '', costItems: initialCostItems(r), devices: devices.length ? devices : [emptyDevice(null, kind)] };
}
/** 전에 쓴 회사명 (최근 순) */
function bizNameList() {
  const m = new Map();
  [...state.sites].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).forEach((s) => { const v = (s.bizName || '').trim(); if (v && !m.has(v.toLowerCase())) m.set(v.toLowerCase(), v); });
  (state.settings.bizExtra || []).forEach((v) => { if (v && !m.has(v.toLowerCase())) m.set(v.toLowerCase(), v); });
  Object.values(state.field?.meta || {}).forEach((x) => { const v = (x.biz || '').trim(); if (v && !m.has(v.toLowerCase())) m.set(v.toLowerCase(), v); });
  return [...m.values()];
}
const bizKey = (v) => (v || '').trim().toLowerCase();
/** 회사별 요약: 현장(수리 기록) 수, 진행 중, 제품 대수, 마지막 입고 */
function bizSummary() {
  const reps = sitesOfKind('repair');
  return bizNameList().map((name) => {
    const recs = reps.filter((s) => bizKey(s.bizName) === bizKey(name));
    const siteList = typeof allSites === 'function' ? [...allSites().values()].filter((x) => bizKey(x.biz) === bizKey(name)) : [];
    const siteNames = siteList.length ? siteList.map((x) => x.name) : [...new Set(recs.map((s) => (s.name || '').trim()).filter(Boolean))];
    return {
      name, recs, siteNames, siteList,
      open: recs.filter((s) => ['waiting', 'active'].includes(siteStatus(s))).length,
      devs: recs.reduce((a, s) => a + siteDeviceCount(s), 0),
      last: recs.reduce((a, s) => (s.startDate > a ? s.startDate : a), ''),
      memo: (state.settings.bizMemo || {})[bizKey(name)] || '',
    };
  }).sort((a, b) => b.open - a.open || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
}
function renameBiz(oldName, newName) {
  const ok = bizKey(oldName), nk = bizKey(newName);
  let n = 0;
  state.sites.forEach((s) => { if (bizKey(s.bizName) === ok) { s.bizName = newName; s.updatedAt = Date.now(); n++; } });
  state.settings.bizExtra = [...new Set((state.settings.bizExtra || []).map((v) => (bizKey(v) === ok ? newName : v)))].filter((v, i, a) => a.findIndex((x) => bizKey(x) === bizKey(v)) === i);
  const memo = state.settings.bizMemo || {};
  if (memo[ok] != null && ok !== nk) { memo[nk] = [memo[nk], memo[ok]].filter(Boolean).join(' / '); delete memo[ok]; }
  state.settings.bizMemo = memo;
  if (bizKey(state.recBiz) === ok) state.recBiz = newName;
  saveSites(); saveSettings();
  return n;
}
function renderBiz() {
  const all = bizSummary();
  const units = fieldUnits();
  const q = (state.bizQuery || '').trim().toLowerCase();
  const list = all.filter((b) => !q || [b.name, b.memo, ...b.siteNames].join(' ').toLowerCase().includes(q));
  const none = sitesOfKind('repair').filter((s) => !bizKey(s.bizName));
  const noBizSites = [...allSites().values()].filter((x) => !bizKey(x.biz)).filter((x) => !q || x.name.toLowerCase().includes(q));
  viewEl.innerHTML = `
    <section class="card">
      <h3>🏢 회사 관리 <small class="muted">${all.length}곳</small></h3>
      <p class="hint" style="margin:0 0 10px"><b>현장</b>을 누르면 그 현장에 지금 있는 제품을 볼 수 있어요. 회사 이름을 누르면 그 회사의 수리 목록으로 가요.</p>
      <div class="biz-add"><input id="bizNew" placeholder="새 회사 이름" autocomplete="off" /><button type="button" class="btn btn-primary" data-biz-add>＋ 추가</button></div>
      ${all.length > 5 ? `<input class="search" type="search" id="bizSearch" placeholder="회사, 현장명 검색" value="${escapeHTML(state.bizQuery || '')}" />` : ''}
    </section>
    ${list.length ? list.map((b) => `
    <article class="card biz-card">
      <button type="button" class="biz-main" data-biz-open="${escapeHTML(b.name)}">
        <div class="biz-top"><b>🏢 ${escapeHTML(b.name)}</b>${b.open ? `<span class="days-badge active">수리 중 ${b.open}</span>` : ''}</div>
        <div class="biz-meta">현장 <b>${b.siteNames.length}곳</b> · 현장에 있는 제품 <b>${b.siteList.reduce((a, x) => a + siteHereCount(x.key, units), 0)}대</b> · 수리 ${b.recs.length}건${b.last ? ` · 최근 입고 ${fmtYMD(b.last)}` : ''}</div>
        ${b.memo ? `<div class="biz-memo">📝 ${escapeHTML(b.memo)}</div>` : ''}
      </button>
      ${b.siteList.length ? `<div class="biz-site-list">${b.siteList.sort((x, y) => !!x.meta.closed - !!y.meta.closed || x.name.localeCompare(y.name)).map((x) => `<button type="button" class="biz-site ${x.meta.closed ? 'closed' : ''}" data-open-site="${escapeHTML(x.name)}"><span>${x.meta.closed ? '🏁 ' : x.bizOnly ? '📦 ' : '🏗️ '}${x.bizOnly ? '현장 미정 <small class="muted">(회사명으로만 납품)</small>' : escapeHTML(x.name)}</span><b>${siteHereCount(x.key, units)}${x.meta.total ? `<small>/${x.meta.total}</small>` : ''}대</b></button>`).join('')}</div>` : '<div class="biz-meta muted" style="margin-top:6px">아직 현장 없음</div>'}
      <div class="device-actions">
        <button type="button" class="act-btn" data-biz-site-add="${escapeHTML(b.name)}">＋ 현장</button>
        <button type="button" class="act-btn" data-biz-new="${escapeHTML(b.name)}">＋ 입고 등록</button>
        <button type="button" class="act-btn" data-biz-memo="${escapeHTML(b.name)}">📝 메모</button>
        <button type="button" class="act-btn" data-biz-rename="${escapeHTML(b.name)}">✏️ 이름 바꾸기</button>
        <button type="button" class="act-btn del" data-biz-del="${escapeHTML(b.name)}">삭제</button>
      </div>
    </article>`).join('') : `<p class="empty">${q ? '검색 결과가 없어요' : '아직 회사가 없어요. 위에서 추가하거나 수리 기록에 회사명을 적어 주세요.'}</p>`}
    ${noBizSites.length ? `<section class="card"><b>❔ 회사명 없는 현장 ${noBizSites.length}곳</b><div class="biz-meta" style="margin-bottom:6px">현장을 눌러 <b>🏢 회사</b>를 정해 주세요.</div>
      <div class="biz-site-list">${noBizSites.map((x) => `<button type="button" class="biz-site ${x.meta.closed ? 'closed' : ''}" data-open-site="${escapeHTML(x.name)}"><span>${x.meta.closed ? '🏁 ' : x.bizOnly ? '📦 ' : '🏗️ '}${x.bizOnly ? '현장 미정 <small class="muted">(회사명으로만 납품)</small>' : escapeHTML(x.name)}</span><b>${siteHereCount(x.key, units)}대</b></button>`).join('')}</div>
      ${none.length ? `<button type="button" class="link-btn" data-biz-open="-" style="margin-top:8px">회사명 없는 수리 기록 ${none.length}건 보기 ›</button>` : ''}</section>` : ''}`;
}

/** 수리 목록의 회사 필터 줄 */
function bizFilterHTML(list) {
  const counts = new Map();
  let none = 0;
  list.forEach((s) => { const k = bizKey(s.bizName); if (!k) { none++; return; } const c = counts.get(k) || { name: s.bizName.trim(), n: 0 }; c.n++; counts.set(k, c); });
  if (!counts.size) return '';
  const cur = state.recBiz;
  const chips = [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return `<div class="biz-filter">
    <button type="button" class="chip ${!cur ? 'on' : ''}" data-recbiz="">🏢 전체</button>
    ${chips.map((c) => `<button type="button" class="chip ${bizKey(cur) === bizKey(c.name) ? 'on' : ''}" data-recbiz="${escapeHTML(c.name)}">${escapeHTML(c.name)} <small>${c.n}</small></button>`).join('')}
    ${none ? `<button type="button" class="chip ${cur === '-' ? 'on' : ''}" data-recbiz="-">미입력 <small>${none}</small></button>` : ''}
    <button type="button" class="chip ghost ${state.settings.groupByBiz ? 'on' : ''}" data-biz-group>${state.settings.groupByBiz ? '✓ ' : ''}회사별 묶기</button>
  </div>`;
}
/** 같은 현장명으로 전에 적은 회사명 */
function bizNameForSite(name, excludeId) {
  const nk = (v) => (v || '').replace(/\s+/g, '');
  const key = nk(name);
  if (!key) return '';
  const hit = [...state.sites].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).find((s) => s.id !== excludeId && s.kind === 'repair' && nk(s.name) === key && (s.bizName || '').trim());
  return hit ? hit.bizName.trim() : '';
}
/* ---------- 수리비 품목 (견적서 품목과 같은 데이터) ---------- */
const blankCostItem = (o = {}) => ({ cat: '', name: '', perf: '', spec: '', period: '', qty: 1, price: '', etc: '', ...o });
function initialCostItems(r) {
  if (r.costItems?.length) return r.costItems.map((it) => blankCostItem(it));
  if (r.quote?.items?.length) return r.quote.items.map((it) => blankCostItem(it));
  if (r.cost && !r.costFree) {
    const c = costBreakdown(r.cost, r.costMode || 'excl');
    return [blankCostItem({ spec: '수리비', price: c ? c.supply : Number(r.cost) || 0 })];
  }
  return [];
}
function costItemsTotal(items) { return (items || []).reduce((a, it) => a + (Number(it.qty) || 0) * (Number(it.price) || 0), 0); }
function costItemPresets() {
  const qs = typeof quoteSettings === 'function' ? quoteSettings() : { repairPrice: '', partPrice: {} };
  return [
    { spec: '수리비', price: qs.repairPrice ?? '' },
    ...Object.entries(PART_LABEL).map(([k, lab]) => ({ spec: `${lab} 교체`, price: qs.partPrice?.[k] ?? '' })),
    { spec: '출장비', price: qs.extraPrice?.['출장비'] ?? '' },
  ];
}
function draftModelGuess() {
  const ms = [...new Set((siteDraft?.devices || []).map((d) => (d.model || '').trim()).filter(Boolean))];
  return ms.length === 1 ? ms[0] : '';
}
function costItemsHTML() {
  const items = siteDraft.costItems || [];
  if (!items.length) return '<p class="hint ci-empty"><b>＋ 품목 추가</b>를 누르고 항목을 적어 주세요. 전에 쓴 항목은 목록에서 고를 수 있어요. 견적서에도 그대로 들어가요.</p>';
  return items.map((it, i) => `
    <div class="ci-row" data-ci-i="${i}">
      <div class="ci-top"><b>${i + 1}</b><span class="ci-combo ci-spec"><input data-ci="spec" value="${escapeHTML(it.spec)}" placeholder="항목 입력·선택" autocomplete="off" /><div class="combo-list ci-list" hidden></div></span><output class="ci-amt">${((Number(it.qty) || 0) * (Number(it.price) || 0)).toLocaleString('ko-KR')}원</output><button type="button" class="icon-btn sm" data-ci-del="${i}" aria-label="품목 삭제">✕</button></div>
      <div class="ci-grid">
        <label class="ci-combo"><span>제품명</span><input data-ci="name" value="${escapeHTML(it.name)}" autocomplete="off" /><div class="combo-list ci-list" hidden></div></label>
        <label><span>수량</span><input data-ci="qty" inputmode="numeric" value="${escapeHTML(it.qty)}" /></label>
        <label><span>단가</span><input data-ci="price" inputmode="numeric" value="${it.price === '' ? '' : Number(it.price).toLocaleString('ko-KR')}" placeholder="0" /></label>
      </div>
      <div class="ci-quick">${[[1000, '+1천'], [5000, '+5천'], [10000, '+1만'], [50000, '+5만'], [100000, '+10만']].map(([v, l]) => `<button type="button" class="chip" data-ci-plus="${v}">${l}</button>`).join('')}<button type="button" class="chip off" data-ci-plus="0">0</button></div>
    </div>`).join('');
}
/** 전에 쓴 품목 항목/제품명: 최근 순, 마지막 단가 */
const CI_SEED = ['수리비', '카메라 교체', '라우터 교체', '유심 교체', '출장비', '점검비'];
function costItemStats(field) {
  const m = new Map();
  state.sites.forEach((s) => {
    const items = s.costItems?.length ? s.costItems : s.quote?.items || [];
    const t = s.updatedAt || s.createdAt || 0;
    items.forEach((it) => {
      const v = String(it[field] || '').trim();
      if (!v) return;
      const key = v.toLowerCase();
      const cur = m.get(key) || { v, n: 0, last: -1, price: '' };
      cur.n++;
      if (t >= cur.last) { cur.last = t; if (it.price !== '' && it.price != null) cur.price = Number(it.price); }
      m.set(key, cur);
    });
  });
  if (field === 'name') valueStats('model').forEach((x) => { if (!m.has(x.v.toLowerCase())) m.set(x.v.toLowerCase(), { v: x.v, n: 0, last: -2, price: '' }); });
  const list = [...m.values()].sort((a, b) => b.last - a.last || b.n - a.n);
  if (field === 'spec') {
    const qs = typeof quoteSettings === 'function' ? quoteSettings() : { partPrice: {} };
    const seedPrice = { '수리비': qs.repairPrice, '카메라 교체': qs.partPrice?.camera, '라우터 교체': qs.partPrice?.router, '유심 교체': qs.partPrice?.usim };
    CI_SEED.forEach((v) => { if (!m.has(v.toLowerCase())) list.push({ v, n: 0, last: -3, price: seedPrice[v] ?? '', seed: true }); });
  }
  return list;
}
function openCiCombo(inp, showAll) {
  const field = inp.dataset.ci;
  const list = inp.closest('.ci-combo').querySelector('.ci-list');
  const q = showAll ? '' : inp.value.trim().toLowerCase();
  let items = costItemStats(field).filter((x) => !q || x.v.toLowerCase().includes(q));
  if (!showAll && items.length === 1 && items[0].v.toLowerCase() === q) items = [];
  closeCombos(list);
  if (!items.length) { list.hidden = true; list.innerHTML = ''; return; }
  list.innerHTML = `<div class="combo-title">${field === 'spec' ? '전에 쓴 항목 · 마지막 단가' : '전에 쓴 제품명'}</div>` +
    items.slice(0, 30).map((x) => `<button type="button" class="combo-item ci-item" data-v="${escapeHTML(x.v)}" data-price="${x.price === '' || x.price == null ? '' : x.price}">
      <span>${escapeHTML(x.v)}</span><small>${field === 'spec' ? (x.price !== '' && x.price != null ? won(x.price) : '') + (x.seed ? ' 기본' : '') : x.n ? `${x.n}번` : '제품'}</small></button>`).join('');
  list.hidden = false;
}
siteForm.addEventListener('focusin', (ev) => {
  const f = ev.target.dataset?.ci;
  if (f === 'spec' || f === 'name') openCiCombo(ev.target, !ev.target.value.trim());
});
siteForm.addEventListener('input', (ev) => {
  const f = ev.target.dataset?.ci;
  if (f === 'spec' || f === 'name') openCiCombo(ev.target, !ev.target.value.trim());
});
siteForm.addEventListener('focusout', (ev) => {
  const f = ev.target.dataset?.ci;
  if (f === 'spec' || f === 'name') setTimeout(() => { if (!ev.target.closest('.ci-combo')?.contains(document.activeElement)) ev.target.closest('.ci-combo')?.querySelector('.ci-list')?.setAttribute('hidden', ''); }, 150);
});
siteForm.addEventListener('click', (ev) => {
  const item = ev.target.closest('.ci-item');
  if (!item) return;
  ev.stopPropagation();
  const box = item.closest('.ci-combo');
  const inp = box.querySelector('input[data-ci]');
  const row = item.closest('.ci-row');
  const it = siteDraft.costItems[Number(row.dataset.ciI)];
  inp.value = item.dataset.v;
  it[inp.dataset.ci] = item.dataset.v;
  box.querySelector('.ci-list').hidden = true;
  // 항목을 고르면 단가가 비어 있을 때 마지막에 쓴 단가를 채움
  if (inp.dataset.ci === 'spec' && item.dataset.price !== '' && !(Number(it.price) > 0)) {
    it.price = Number(item.dataset.price);
    row.querySelector('[data-ci=price]').value = it.price.toLocaleString('ko-KR');
    row.querySelector('output').textContent = `${((Number(it.qty) || 0) * it.price).toLocaleString('ko-KR')}원`;
    updateCostSum();
  }
  saveRecDraft();
  inp.blur();
}, true);
siteForm.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.ci-item')) ev.preventDefault(); });
siteForm.addEventListener('mousedown', (ev) => { if (ev.target.closest('.ci-item')) ev.preventDefault(); });

function rerenderCostItems() {
  const box = document.getElementById('costItems');
  if (box) box.innerHTML = costItemsHTML();
  updateCostSum();
}

/**
 * @param id 기존 기록 id (새로 만들면 null)
 * @param kind 'repair' | 'production' (새로 만들 때)
 * @param startDate 새로 만들 때 기본 날짜
 */
/** 입고일·출고일 '오늘' 버튼: 누른 뒤엔 '되돌리기', 출고일이 차 있으면 '지우기' */
let todayUndo = {};
function updateTodayBtns() {
  siteForm.querySelectorAll('[data-today]').forEach((b) => {
    const f = b.dataset.today, v = siteForm[f]?.value || '';
    const mode = todayUndo[f] && v === todayKey() ? 'undo' : f === 'endDate' && v ? 'clear' : 'today';
    b.dataset.mode = mode;
    b.textContent = { undo: '↩ 되돌리기', clear: '지우기', today: '오늘' }[mode];
    b.classList.toggle('undo', mode !== 'today');
  });
}
function openRecordEditor(id, kind, startDate, did, pre) {
  todayUndo = {};
  if (typeof resetAutoNvr === 'function') resetAutoNvr();
  // did: 임시저장글 id (임시저장글에서 이어서 쓸 때)
  let dr = did ? recDraftById(did) : null;
  if (!dr && id) dr = loadRecDrafts().find((x) => x.draft.id === id) || null; // 기존 기록 수정 중이던 임시저장
  if (dr) { id = dr.draft.id || null; kind = dr.draft.kind || 'repair'; }
  const existing = id ? siteById(id) : null;
  kind = existing ? existing.kind : (kind || 'repair');
  curDraftId = dr ? dr.did : uid();

  const base = existing
    ? normalizeRecord(JSON.parse(JSON.stringify(existing)))
    : normalizeRecord({ id: dr ? id : null, kind, repairing: false, stageLog: [], name: '', address: '', manager: '', phone: '', startDate: startDate || todayKey(), endDate: '', memo: '', color: nextSiteColor(), devices: [], ...(pre || {}) });
  siteDraft = base;
  renderSiteForm(false);
  syncDraftFromForm();
  recOriginal = JSON.stringify(siteDraft);

  if (dr) {
    siteDraft = normalizeRecord(dr.draft);
    renderSiteForm(true);
  }
  siteEditor.showModal();
  if (!existing && !dr) siteForm.manager.focus();
}

function deviceHTML(d, i, kind, refKey) {
  const hist = d.history || [];
  const prior = priorRecordsHTML(d, siteDraft.id, i);
  const rpBtn = (part, label = '교체') => `<button type="button" class="mini-btn" data-dev-replace="${i}" data-part="${part}">🔁 ${label}</button>`;
  return `
    <div class="device ${d.failed ? 'failed' : ''}" data-idx="${i}">
      <div class="device-head">
        <b>제품 ${i + 1}</b>
        <span class="w-slot">${warrantyChip(d, refKey, siteDraft.id)}</span>
        ${d.failed ? '<span class="w-chip fail">⛔ 수리 불가</span>' : ''}
      </div>
      <div class="device-actions">
        <button type="button" class="act-btn" data-dev-move="${i}">🚚 현장 이동</button>
        ${kind === 'repair' ? `<button type="button" class="act-btn ${d.failed ? 'on' : ''}" data-dev-fail="${i}">${d.failed ? '↩ 판정 취소' : '불가 판정'}</button>` : ''}
        <button type="button" class="act-btn del" data-dev-remove="${i}" ${siteDraft.devices.length === 1 ? 'hidden' : ''}>삭제</button>
      </div>
      <div class="serial-row">
        <div class="field"><span>🏷️ 제품명(모델)</span><span class="combo"><input data-dev="model" value="${escapeHTML(d.model)}" autocomplete="off" placeholder="제품명" /><button type="button" class="combo-btn" data-combo tabindex="-1" aria-label="전에 등록한 제품명">▾</button></span><div class="combo-list" hidden></div></div>
        <div class="field"><span class="field-head"><i>🏭 카메라 제조사</i>${rpBtn('camera', '카메라 교체')}</span><span class="combo"><input data-dev="maker" value="${escapeHTML(d.maker)}" autocomplete="off" placeholder="제조사" /><button type="button" class="combo-btn" data-combo tabindex="-1" aria-label="전에 등록한 제조사">▾</button></span><div class="combo-list" hidden></div></div>
        <label class="field"><span>🌐 카메라 IP</span><input class="mono" data-dev="cameraIp" value="${escapeHTML(d.cameraIp || '')}" inputmode="decimal" spellcheck="false" autocomplete="off" placeholder="192.168.0.10" /></label>
        <div class="field"><span class="field-head"><i>📷 카메라 S/N</i><button type="button" class="mini-btn qr-btn" data-qr="camera">▦ QR</button></span><input class="mono" data-dev="camera" value="${escapeHTML(d.camera)}" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="카메라 시리얼" /></div>
        <div class="field"><span class="field-head"><i>📶 라우터 S/N</i>${rpBtn('router')}</span><input class="mono" data-dev="router" value="${escapeHTML(d.router)}" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="라우터 시리얼" /></div>
        ${kind === 'production' ? `<div class="field"><span class="field-head"><i>💳 유심</i>${rpBtn('usim', '유심 교체')}</span><input class="mono" data-dev="usim" value="${escapeHTML(d.usim)}" inputmode="numeric" spellcheck="false" autocomplete="off" placeholder="유심(ICCID) 번호" /></div>` : ''}
        <div class="field"><span class="field-head"><i>📅 라우터 개통일</i><button type="button" class="mini-btn ${d.openUnknown ? 'on' : ''}" data-open-unknown="${i}">${d.openUnknown ? '✓ 없음' : '없음'}</button></span>
          ${d.openUnknown ? '<input class="unknown-box" value="개통일 없음" disabled />' : `<input type="date" data-dev="openDate" value="${escapeHTML(d.openDate)}" />`}</div>
      </div>
      <details class="more-info" ${d.usimExp ? 'open' : ''}>
        <summary>＋ 추가 정보${d.usimExp ? ` · 유심 만료 ${fmtYMD(d.usimExp)}` : ' (유심 만료일)'}</summary>
        <div class="field"><span class="field-head"><i>⏳ 유심 개통 만료일</i>${d.usimExp ? `<button type="button" class="mini-btn" data-usimexp-clear="${i}">지우기</button>` : ''}</span><input type="date" data-dev="usimExp" value="${escapeHTML(d.usimExp || '')}" /></div>
        <p class="hint" style="margin:4px 0 0">모르면 비워 두세요. 적어 두면 만료 30일 전부터 🔔 알림으로 알려드려요.</p>
      </details>
      ${kind === 'repair' ? `<label class="field"><span>🛠️ 증상 / 수리 내용</span><textarea data-dev="note" rows="2" placeholder="고장 증상, 조치 내용 (점검만 했으면 '점검')">${escapeHTML(d.note)}</textarea></label>` : ''}
      ${kind === 'repair' && typeof shipToHTML === 'function' ? shipToHTML(d, i) : ''}
      ${d.failed ? `
        <div class="fail-panel">
          <b>⛔ 수리 불가 판정</b>
          <div class="serial-row">
            <label class="field"><span>판정일</span><input type="date" data-dev="failDate" value="${escapeHTML(d.failDate || '')}" /></label>
            <label class="field"><span>제품 처리</span>
              <select data-dev="failDisp">${Object.entries(FAIL_DISP).map(([v, t]) => `<option value="${v}" ${(d.failDisp || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          </div>
          <label class="field"><span>수리 불가 사유</span><textarea data-dev="failReason" rows="2" placeholder="예) 메인보드 침수, 부품 단종">${escapeHTML(d.failReason || '')}</textarea></label>
          <p class="hint" style="margin:0 0 8px">제품 정보와 교체 이력은 그대로 남아요. <b>현장 반송</b> = 현장에 다시 보냄, <b>회사 처리</b> = 회사에서 보관·폐기, <b>처리 미정</b> = 아직 결정 안 됨.</p>
        </div>` : ''}
      <div class="dev-prior" data-prior>${prior}</div>
      ${hist.length ? `
        <div class="history">
          <b>교체 이력</b>
          ${hist.map((h, hi) => `
            <div class="history-row">
              <span>${fmtYMD(h.date)} · ${PART_LABEL[h.part]} <s>${escapeHTML(h.from || '(없음)')}</s> → <b>${escapeHTML(h.to)}</b>${h.reason ? ` · ${escapeHTML(h.reason)}` : ''}</span>
              ${hi === hist.length - 1 ? `<button type="button" class="link-btn danger" data-rp-undo="${i}">되돌리기</button>` : ''}
            </div>`).join('')}
        </div>` : ''}
      ${(d.moves || []).length ? `
        <div class="history moves">
          <b>🚚 현장 이동 이력</b>
          ${d.moves.map((m, mi) => `
            <div class="history-row">
              <span>${fmtYMD(m.date)} · <span class="muted">${escapeHTML(m.from || '(모름)')}</span> → <b>${escapeHTML(m.to || '(모름)')}</b>${m.reason ? ` · ${escapeHTML(m.reason)}` : ''}</span>
              ${mi === d.moves.length - 1 ? `<button type="button" class="link-btn danger" data-move-undo="${i}">되돌리기</button>` : ''}
            </div>`).join('')}
        </div>` : ''}
      <div class="move-panel" hidden>
        <b>🚚 현장 이동 기록</b>
        <div class="serial-row">
          <label class="field"><span>원래 있던 현장</span><input data-mv="from" list="dl-sites" autocomplete="off" placeholder="예) 강남 A빌딩" /></label>
          <label class="field"><span>옮긴 현장</span><input data-mv="to" list="dl-sites" autocomplete="off" placeholder="예) 서초 B센터" /></label>
        </div>
        <div class="serial-row">
          <label class="field"><span>이동일</span><input type="date" data-mv="date" value="${todayKey()}" /></label>
          <label class="field"><span>사유 (선택)</span><input data-mv="reason" autocomplete="off" placeholder="예) 현장 증설로 이동" /></label>
        </div>
        <p class="hint" style="margin:0 0 8px">제품 정보는 그대로 두고, 어느 현장에서 어느 현장으로 옮겼는지만 기록해요. <b>메뉴 › 통합 검색</b>에서 시리얼로 모아 볼 수 있어요.</p>
        <div class="setting-row">
          <button type="button" class="btn btn-ghost" data-mv-cancel>취소</button>
          <button type="button" class="btn btn-primary" data-mv-apply>이동 기록</button>
        </div>
      </div>
      <div class="replace-panel" hidden>
        <b class="rp-title">부품 교체</b>
        <input type="hidden" data-rp="part" value="camera" />
        <div class="serial-row">
          <label class="field"><span>교체일</span><input type="date" data-rp="date" value="${todayKey()}" /></label>
          <label class="field"><span>새 시리얼</span><input class="mono" data-rp="serial" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="새로 단 부품 번호" /></label>
        </div>
        <label class="field"><span>사유 (선택)</span><input data-rp="reason" autocomplete="off" placeholder="예) 영상 불량" /></label>
        <p class="hint" style="margin:0 0 8px">교체하면 시리얼이 새 번호로 바뀌고, 예전 번호는 교체 이력에 남아요. 개통일은 바뀌지 않아요.</p>
        <div class="setting-row">
          <button type="button" class="btn btn-ghost" data-rp-cancel>취소</button>
          <button type="button" class="btn btn-primary" data-rp-apply>교체 기록</button>
        </div>
      </div>
    </div>`;
}
function devicesHTML(ref = warrantyRef(siteDraft, siteForm.startDate?.value)) {
  return siteDraft.devices.map((d, i) => deviceHTML(d, i, siteDraft.kind, ref)).join('');
}

function renderSiteForm(restored) {
  const d = siteDraft;
  const k = KIND[d.kind];
  const isNew = !d.id;
  const logs = isNew ? { days: 0, minutes: 0 } : siteWorkLogs(d);
  siteForm.innerHTML = `
    <div class="sheet-head">
      <h2>${isNew ? k.newTitle : `${k.icon} ${escapeHTML(d.name)}`}</h2>
      <button type="button" class="icon-btn" data-site-close aria-label="닫기">✕</button>
    </div>
    ${restored ? `<div class="restore-banner">📝 임시 저장된 내용을 불러왔어요 <button type="button" class="link-btn" data-rec-discard>원래대로</button></div>` : ''}
    ${!restored && isNew ? otherDraftsBanner(d.kind) : ''}

    <div class="mgr-sec">👤 ${k.mgrSec}</div>
    <div class="setting-row">
      <div class="field"><span class="field-head"><i>${k.mgrLabel}</i><button type="button" class="mini-btn" data-mgr-all>▾ 목록</button></span><input name="manager" value="${escapeHTML(d.manager)}" placeholder="이름" autocomplete="off" /></div>
      <label class="field"><span>연락처</span><input name="phone" type="tel" inputmode="tel" value="${escapeHTML(d.phone)}" placeholder="전화번호" autocomplete="off" /></label>
    </div>
    <label class="field"><span>이메일</span><input name="email" type="email" inputmode="email" value="${escapeHTML(d.email || '')}" placeholder="name@company.com" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
    <div class="suggest" data-suggest="manager"></div>
    <div class="more-mgrs">${moreMgrsHTML(d.moreMgrs)}</div>
    <button type="button" class="link-btn mgr-add" data-mgr-add>＋ ${k.mgrLabel} 추가 <small class="muted">(${d.kind === 'production' ? '한 납품처에' : '한 현장에'} 여러 명일 때)</small></button>
    ${d.kind === 'repair' ? `<label class="field"><span>🏢 회사명</span><input name="bizName" list="dl-biz" value="${escapeHTML(d.bizName || '')}" placeholder="예) OO건설, OO통신" autocomplete="off" /></label>
    <datalist id="dl-biz">${bizNameList().map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>` : ''}
    <div class="field"><span class="field-head"><i>${k.nameLabel} *</i>${d.kind === 'repair' ? '<button type="button" class="mini-btn" data-site-pick>▾ 기존 현장</button>' : ''}</span><input name="name" required value="${escapeHTML(d.name)}" placeholder="${k.namePh}" autocomplete="off" />${d.kind === 'repair' ? '<div class="combo-list site-combo" hidden></div>' : ''}${d.kind === 'repair' ? `<p class="site-match">${typeof siteMatchText === 'function' ? siteMatchText(d.name, d.id, 'repair') : ''}</p>` : ''}<div class="site-pick" hidden></div></div>
    ${d.kind === 'repair' ? '<div class="suggest" data-suggest="name"></div>' : ''}
    ${d.kind === 'production' ? `<fieldset class="card deliver-card">
      <legend>🏢 납품처</legend>
      <label class="field"><span>회사명</span><input name="bizName" list="dl-biz" value="${escapeHTML(d.bizName || '')}" placeholder="예) OO통신, OO건설" autocomplete="off" /></label>
      <datalist id="dl-biz">${bizNameList().map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>
      <div class="suggest" data-suggest="bizName"></div>
      <div class="field"><span class="field-head"><i>${k.addrLabel}</i><button type="button" class="mini-btn" data-site-pick="address">▾ 기존 현장</button></span><input name="address" value="${escapeHTML(d.address)}" placeholder="${k.addrPh}" autocomplete="off" /><div class="combo-list site-combo" hidden></div><p class="site-match">${typeof siteMatchText === 'function' ? siteMatchText(d.address, d.id, 'production') : ''}</p><div class="site-pick" hidden></div></div>
    </fieldset>` : `<label class="field"><span>${k.addrLabel}</span><input name="address" value="${escapeHTML(d.address)}" placeholder="${k.addrPh}" autocomplete="off" /></label>`}
    ${d.kind === 'production' ? `<label class="field"><span>🖥️ NVR FEN <small class="muted">(설치 후 적어도 돼요)</small></span><input name="nvrFen" class="mono" value="${escapeHTML(d.nvrFen || '')}" placeholder="모르면 비워 두세요" autocapitalize="characters" spellcheck="false" autocomplete="off" /></label>` : ''}
    ${d.kind === 'repair' ? `<label class="field"><span>🖥️ NVR FEN <small class="muted">(현장당 1개)</small></span><input name="nvrFen" class="mono" value="${escapeHTML(d.nvrFen || '')}" placeholder="NVR FEN 번호" autocapitalize="characters" spellcheck="false" autocomplete="off" /></label>` : ''}

    <fieldset class="card">
      <legend>${d.kind === 'repair' ? '수리 기간' : '생산 기간'}</legend>
      <div class="time-row">
        <div class="field"><span class="field-head"><i>${k.startLabel} *</i><button type="button" class="mini-btn" data-today="startDate">오늘</button></span><input type="date" name="startDate" required value="${d.startDate}" /></div>
        <div class="field"><span class="field-head"><i>${k.endLabel}</i><button type="button" class="mini-btn" data-today="endDate">오늘</button></span><input type="date" name="endDate" value="${d.endDate}" /></div>
      </div>
      <div class="duration-line">
        <span id="siteDuration"></span>
        <span class="duration-btns">
          ${d.kind === 'repair' ? '<button type="button" class="chip hold-chip" data-hold-toggle hidden></button><button type="button" class="chip stage-chip" data-stage-toggle hidden></button>' : ''}
        </span>
      </div>
      ${d.kind === 'repair' ? '<p class="hint stage-log" id="stageLog"></p><p class="hint repair-warranty" id="repairWarranty"></p>' : ''}
      ${!isNew && logs.days ? `<p class="hint">일지 기준 작업 ${logs.days}일 · 근무 ${fmtLong(logs.minutes)}</p>` : ''}
      <div class="color-row">${SITE_COLORS.map((c, i) => `<button type="button" class="color-dot ${d.color === i ? 'on' : ''}" data-color="${i}" style="background:${c}" aria-label="색 ${i + 1}"></button>`).join('')}</div>
    </fieldset>

    <fieldset class="card">
      <legend>제품 <span id="devCount"></span></legend>
      <p class="hint" style="margin:0 0 4px">제품 1대 = 카메라 1개 + 라우터 1개. 추가하면 위 제품의 제품명·제조사가 자동으로 채워져요.</p>
      ${d.kind === 'repair' ? '<p class="hint" style="margin:0 0 4px">💡 시리얼을 입력하면 생산·이전 수리 기록에서 제품명, 개통일 등을 자동으로 불러와요.</p>' : ''}
      <p class="hint" id="devBreakdown" style="margin:0 0 10px"></p>
      <div id="deviceList">${devicesHTML(warrantyRef(d))}</div>
      <datalist id="dl-sites">${[...new Set(state.sites.map(siteNameOf).filter(Boolean))].sort().map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>
      <div class="setting-row">
        <button type="button" class="btn btn-ghost" data-dev-add="1">＋ 제품 추가</button>
        <button type="button" class="btn btn-ghost" data-dev-add="ask">여러 대 추가</button>
      </div>
    </fieldset>

    <label class="field"><span>메모</span><textarea name="memo" rows="3" placeholder="${k.memoPh}">${escapeHTML(d.memo)}</textarea></label>
    ${d.kind === 'repair' ? `
    <fieldset class="card cost-card">
      <legend>💰 수리비용</legend>
      <div id="freeHint"></div>
      <label class="check-row free-row"><input type="checkbox" name="costFree" ${d.costFree ? 'checked' : ''} /> <span>무상 수리 (비용 없음)</span></label>
      <div class="cost-inputs" ${d.costFree ? 'hidden' : ''}>
        <p class="hint" style="margin:0 0 8px">품목을 적으면 수리비가 계산되고, <b>견적서에도 똑같이</b> 들어가요. (금액은 부가세 별도)</p>
        <div id="costItems">${costItemsHTML()}</div>
        <button type="button" class="btn btn-ghost btn-block ci-add-btn" data-ci-add="blank">＋ 품목 추가</button>
        <button type="button" class="link-btn ci-auto" data-ci-auto>↺ 수리 기록으로 자동 채우기</button>
        <div class="cost-sum" id="costSum"></div>
        <label class="field"><span>비용 메모 (선택)</span><input name="costMemo" value="${escapeHTML(d.costMemo || '')}" placeholder="예) 부품비 포함, 출장비 별도" autocomplete="off" /></label>
      </div>
      <button type="button" class="btn btn-primary alt btn-block" data-cost-quote>🧾 ${d.quote ? '저장하고 견적서 열기' : '저장하고 견적서 만들기'} <small>(엑셀 · PDF)</small></button>
    </fieldset>` : ''}

    <p class="hint autosave-hint">✍️ 입력하는 내용은 자동으로 임시 저장돼요. 다 못 썼으면 <b>임시저장</b>을 누르세요. 메뉴 › 임시저장글에서 이어서 쓸 수 있어요.</p>
    <div class="sheet-actions">
      ${isNew ? '' : '<button type="button" class="btn btn-danger" data-site-delete>삭제</button>'}
      <button type="button" class="btn btn-ghost" data-rec-temp>임시저장</button>
      <button type="submit" class="btn btn-primary">저장</button>
    </div>`;
  updateSiteDuration();
}

/* ---------- 담당자 / 거래처 자동 입력 ---------- */
// 거래처(contact) 하나 = { company, manager, phone, email, address }
// 수리: 거래처명 ↔ 현장명, 주소 ↔ 현장 주소 / 생산: 거래처명 ↔ 납품처
const CONTACT_FIELDS = ['manager', 'company', 'address', 'phone', 'email'];
let suggestions = {};

function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
function contactCompanyOf(rec) { return ((rec.kind === 'production' ? rec.bizName || rec.address : rec.name) || '').trim(); }
function contactKey(company, manager) { return `${(company || '').trim().toLowerCase()}|${(manager || '').trim().toLowerCase()}`; }
/** 폼 칸 → 거래처 항목 */
function formMap(kind) {
  return kind === 'production'
    ? { manager: 'manager', bizName: 'company', phone: 'phone', email: 'email' }
    : { manager: 'manager', name: 'company', address: 'address', phone: 'phone', email: 'email' };
}
function suggestFields(kind) { return kind === 'production' ? ['manager', 'bizName'] : ['manager', 'name']; }

/** 이 거래처와 연결된 수리·생산 기록 */
function relatedRecords(c, exceptId) {
  const ck = (c.company || '').trim().toLowerCase();
  const mk = (c.manager || '').trim().toLowerCase();
  if (!ck && !mk) return [];
  return state.sites.filter((s) => s.id !== exceptId
    && (!c.kind || s.kind === c.kind)
    && contactCompanyOf(s).toLowerCase() === ck
    && (!mk || (s.manager || '').trim().toLowerCase() === mk));
}

/** 가장 최근 기록 (입고/시작일 기준) */
function latestRecord(list) {
  return list.reduce((m, s) => (!m || s.startDate > m.startDate ? s : m), null);
}
/** '마지막 수리 26.11.10 출고' 같은 한 줄 */
function lastDoneText(rec) {
  if (!rec) return '';
  if (rec.kind === 'production') {
    return rec.endDate ? `🏭 마지막 생산 ${fmtYMD(rec.endDate)} 완료` : `🏭 마지막 생산 ${fmtYMD(rec.startDate)} 시작 · 생산 중`;
  }
  return rec.endDate
    ? `🔧 마지막 수리 ${fmtYMD(rec.endDate)} 출고 (${fmtYMD(rec.startDate)} 입고)`
    : `🔧 마지막 수리 ${fmtYMD(rec.startDate)} 입고 · 수리 중`;
}

/** 추가 담당자 (한 현장에 여러 명) */
function moreMgrsHTML(list) {
  const names = [...new Set(state.contacts.filter((c) => c.kind === 'repair' && c.manager).map((c) => c.manager.trim()))];
  return `${(list || []).map((m, i) => `<div class="mgr-row" data-mx-row="${i}">
      <div class="mgr-row-top"><b>👤 ${KIND[siteDraft?.kind || 'repair'].mgrLabel} ${i + 2}</b><button type="button" class="icon-btn sm" data-mgr-del="${i}" aria-label="이 담당자 빼기">✕</button></div>
      <div class="setting-row"><input data-mx="manager" value="${escapeHTML(m.manager || '')}" placeholder="이름" list="dl-mgrs" autocomplete="off" /><input data-mx="phone" type="tel" inputmode="tel" value="${escapeHTML(m.phone || '')}" placeholder="연락처" autocomplete="off" /></div>
      <input data-mx="email" type="email" inputmode="email" value="${escapeHTML(m.email || '')}" placeholder="이메일" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </div>`).join('')}<datalist id="dl-mgrs">${names.map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>`;
}
function readMoreMgrs() {
  return [...siteForm.querySelectorAll('[data-mx-row]')].map((row) => Object.fromEntries(['manager', 'phone', 'email'].map((f) => [f, row.querySelector(`[data-mx=${f}]`).value.trim()])));
}
/** 거래처 목록 + 이전 기록에서 (담당자, 거래처, 주소, 연락처, 이메일) 묶음. 거래처 먼저, 그다음 최근 기록 */
function contactBook(kind, excludeId) {
  const map = new Map();
  state.contacts.filter((c) => c.kind === kind).forEach((c) => {
    const rel = relatedRecords(c, excludeId);
    const lastRec = latestRecord(rel);
    map.set(contactKey(c.company, c.manager), { manager: c.manager || '', company: c.company || '', address: c.address || '', phone: c.phone || '', email: c.email || '', contactId: c.id, lastRec, count: rel.length });
  });
  state.sites
    .filter((s) => s.kind === kind && s.id !== excludeId && (s.manager || s.phone || s.email))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))
    .forEach((s) => {
      const company = contactCompanyOf(s);
      const key = contactKey(company, s.manager);
      if (map.has(key)) return;
      const rel = relatedRecords({ kind, company, manager: s.manager }, excludeId);
      map.set(key, { manager: (s.manager || '').trim(), company, address: s.kind === 'repair' ? (s.address || '').trim() : '', phone: (s.phone || '').trim(), email: (s.email || '').trim(), lastRec: latestRecord(rel), count: rel.length });
    });
  return [...map.values()];
}
function currentOf(c, kind) {
  const m = formMap(kind);
  return Object.keys(m).every((f) => !c[m[f]] || c[m[f]] === siteForm[f].value.trim());
}
function renderSuggest(field, all = false) {
  const box = siteForm.querySelector(`[data-suggest=${field}]`);
  if (!box) return;
  const kind = siteDraft.kind;
  const key = formMap(kind)[field];
  const q = all ? '' : siteForm[field].value.trim().toLowerCase();
  const list = all ? contactBook(kind, siteDraft.id).filter((c) => c.manager) : q ? contactBook(kind, siteDraft.id).filter((c) => c[key].toLowerCase().includes(q)) : [];
  suggestions[field] = all ? list.slice(0, 40) : list.filter((c) => !currentOf(c, kind)).slice(0, 5);
  if (all && !suggestions[field].length) { box.innerHTML = '<p class="hint" style="margin:4px 0">아직 저장된 담당자가 없어요. 한 번 적어 두면 다음부터 여기서 고를 수 있어요.</p>'; return; }
  box.innerHTML = suggestions[field].map((c, i) => `
    <button type="button" class="suggest-item" data-fill="${field}" data-idx="${i}">
      <b>${c.contactId ? '<span class="ct-badge">거래처</span>' : ''}👤 ${escapeHTML(c.manager || '(담당자 없음)')} · ${escapeHTML(c.company || '-')}</b>
      <small>${[
        c.address && kind === 'repair' ? `📍 ${escapeHTML(c.address)}` : '',
        c.phone ? `📞 ${escapeHTML(c.phone)}` : '',
        c.email ? `✉️ ${escapeHTML(c.email)}` : '',
      ].filter(Boolean).join(' · ')}</small>
      ${c.lastRec ? `<small class="suggest-last">${lastDoneText(c.lastRec)}${c.count > 1 ? ` · 총 ${c.count}회` : ''}</small>` : ''}
    </button>`).join('');
  if (suggestions[field].length) box.insertAdjacentHTML('afterbegin', `<span class="suggest-title">선택하면 연락처 · 이메일까지 자동으로 채워져요</span>`);
}
function clearSuggest() {
  siteForm.querySelectorAll('[data-suggest]').forEach((b) => { b.innerHTML = ''; });
  suggestions = {};
}
/** 고른 묶음으로 채움. onlyEmpty 면 빈 칸만 */
function fillContact(c, onlyEmpty) {
  let n = 0;
  Object.entries(formMap(siteDraft.kind)).forEach(([f, key]) => {
    const inp = siteForm[f];
    if (!c[key] || inp.value.trim() === c[key]) return;
    if (onlyEmpty && inp.value.trim()) return;
    inp.value = c[key];
    inp.classList.remove('filled'); void inp.offsetWidth; inp.classList.add('filled');
    n++;
  });
  c.label = c.company || c.manager;
  return n;
}
/** 이름을 다 입력했을 때: 정확히 일치하는 게 하나면 빈 칸 자동 채움 */
function autoFillContact(field) {
  const q = siteForm[field].value.trim().toLowerCase();
  if (!q) return;
  const key = formMap(siteDraft.kind)[field];
  const exact = contactBook(siteDraft.kind, siteDraft.id).filter((c) => c[key].toLowerCase() === q);
  if (exact.length === 1) {
    const n = fillContact(exact[0], true);
    if (n) { toast(`${exact[0].contactId ? '거래처' : '이전 기록'}에서 ${n}개 항목을 불러왔어요`); clearSuggest(); saveRecDraft(); }
  } else if (exact.length > 1) {
    if (!(suggestions[field] || []).length) renderSuggest(field);
    toast(`${field === 'manager' ? '담당 거래처가' : '같은 이름의 담당자가'} ${exact.length}곳이에요. 아래에서 골라주세요`, 2600);
  }
}

/** 기록을 저장할 때: 처음 보는 담당자면 거래처에 추가, 있으면 빈 칸만 보완 */
function upsertContactFromRecord(rec) {
  const company = contactCompanyOf(rec);
  const manager = (rec.manager || '').trim();
  if (!manager && !rec.phone && !rec.email) return null;
  const info = { phone: (rec.phone || '').trim(), email: (rec.email || '').trim(), address: rec.kind === 'repair' ? (rec.address || '').trim() : '' };
  const cur = state.contacts.find((c) => c.kind === rec.kind && contactKey(c.company, c.manager) === contactKey(company, manager));
  if (!cur) {
    state.contacts.push({ id: uid(), kind: rec.kind, company, manager, ...info, memo: '', createdAt: Date.now(), updatedAt: Date.now() });
    saveContacts();
    return 'added';
  }
  let changed = false;
  Object.entries(info).forEach(([f, v]) => { if (v && !cur[f]) { cur[f] = v; changed = true; } });
  if (changed) { cur.updatedAt = Date.now(); saveContacts(); return 'updated'; }
  return null;
}
/** 처음 실행 시 기존 기록으로 거래처 목록을 만듦 */
function migrateContacts() {
  if (Array.isArray(state.contacts)) {
    // 이전 버전: 수리/생산 구분이 없던 거래처 → 관련 기록 종류로 나눔 (둘 다면 양쪽에)
    if (!state.contacts.some((c) => !c.kind)) return;
    state.contacts = state.contacts.flatMap((c) => {
      if (c.kind) return [c];
      const kinds = [...new Set(relatedRecords(c).map((s) => s.kind))];
      if (!kinds.length) kinds.push('repair');
      return kinds.map((kind, i) => ({ ...c, kind, id: i ? uid() : c.id }));
    });
    saveContacts();
    return;
  }
  state.contacts = [];
  [...state.sites].sort((a, b) => b.startDate.localeCompare(a.startDate)).forEach((s) => upsertContactFromRecord(s));
  saveContacts();
}
migrateSites(); migrateContacts();

function readDevicesFromForm() {
  return [...siteForm.querySelectorAll('.device')].map((el, i) => {
    const base = siteDraft.devices[i] || emptyDevice(null, siteDraft.kind);
    const v = { ...base };
    el.querySelectorAll('[data-dev]').forEach((inp) => { v[inp.dataset.dev] = inp.value.trim(); });
    return v;
  });
}
function syncDraftFromForm() {
  const f = siteForm;
  Object.assign(siteDraft, {
    name: f.name.value.trim(), bizName: f.bizName ? f.bizName.value.trim() : (siteDraft.bizName || ''), address: f.address.value.trim(), nvrFen: f.nvrFen ? f.nvrFen.value.trim() : (siteDraft.nvrFen || ''), manager: f.manager.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(),
    startDate: f.startDate.value, endDate: f.endDate.value, memo: f.memo.value.trim(),
    ...(siteDraft.kind === 'production' ? { prodSplit: 1 } : {}),
    ...(f.costFree ? { cost: f.costFree.checked ? '' : costItemsTotal(siteDraft.costItems) || '', costMode: 'excl', costFree: f.costFree.checked, costMemo: f.costMemo.value.trim() } : {}),
  });
  siteDraft.devices = readDevicesFromForm();
  if (siteDraft.kind === 'repair') siteDraft.moreMgrs = readMoreMgrs();
}
function otherDraftsBanner(kind) {
  const n = loadRecDrafts().filter((x) => (x.draft.kind || 'repair') === kind).length;
  return n ? `<div class="restore-banner muted">📝 임시 저장된 ${KIND[kind].label} 글이 ${n}건 있어요 <button type="button" class="link-btn" data-rec-drafts>목록 보기</button></div>` : '';
}
function saveRecDraft() {
  if (!siteEditor.open || !siteDraft || !curDraftId) return;
  syncDraftFromForm();
  if (JSON.stringify(siteDraft) === recOriginal) { removeRecDraft(curDraftId); return; }
  upsertRecDraft(curDraftId, siteDraft);
}
function closeRecordEditor(goDrafts) {
  saveRecDraft();
  const saved = !!recDraftById(curDraftId);
  if (saved) toast('임시 저장했어요 · 🔔 알림에서 이어서 작성', 2600);
  siteEditor.close();
  updateBell();
  if (goDrafts) go('drafts');
  else if (['home', 'drafts'].includes(state.view)) render();
}

function updateCostSum() {
  const f = siteForm;
  const el = document.getElementById('costSum');
  if (!el) return;
  const free = f.costFree.checked;
  f.querySelector('.cost-inputs').hidden = free;
  const c = costBreakdown(costItemsTotal(siteDraft.costItems), 'excl');
  el.innerHTML = c ? `
    <div><span>공급가액</span><b>${won(c.supply)}</b></div>
    <div><span>부가세 (10%)</span><b>${won(c.vat)}</b></div>
    <div class="total"><span>합계 (부가세 포함)</span><b>${won(c.total)}</b></div>` : '<p class="hint" style="margin:0">품목 단가를 넣으면 공급가액·부가세·합계가 계산돼요.</p>';
}
/** 수리비: 무상 대상(수리 보증·제품 보증) 제품이 있으면 알려 주기 */
function updateFreeHint(filled, ref) {
  const el = document.getElementById('freeHint');
  if (!el) return;
  const live = filled.filter((d) => !d.failed);
  const ws = live.map((d) => warrantyInfo(d, ref, siteDraft.id));
  const free = ws.filter((w) => w.state === 'free').length;
  const byRepair = ws.filter((w) => w.state === 'free' && w.why === 'repair').length;
  const checked = siteForm.costFree?.checked;
  if (!free || checked) { el.innerHTML = ''; return; }
  const all = free === live.length;
  el.innerHTML = `<div class="free-hint">🛡️ ${all ? (free === 1 ? '이 제품은' : `제품 ${free}대 모두`) : `${live.length}대 중 <b>${free}대</b>가`} 무상 대상이에요${byRepair ? ` <small>(수리 보증 ${byRepair}대${free - byRepair ? ` · 제품 보증 ${free - byRepair}대` : ''})</small>` : ' <small>(제품 보증)</small>'}.
    ${all ? '<button type="button" class="btn btn-primary mini" data-free-apply>무상 수리로 체크</button>' : '<br><small>유상인 제품 비용만 적어 주세요.</small>'}</div>`;
}
siteForm.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-free-apply]')) return;
  siteForm.costFree.checked = true;
  siteForm.costFree.dispatchEvent(new Event('change', { bubbles: true }));
  siteForm.costFree.dispatchEvent(new Event('input', { bubbles: true }));
  toast('무상 수리로 체크했어요');
});
function updateSiteDuration() {
  const f = siteForm;
  updateTodayBtns();
  const el = document.getElementById('siteDuration');
  const tmp = { kind: siteDraft.kind, startDate: f.startDate.value, endDate: f.endDate.value, repairing: siteDraft.repairing, hold: siteDraft.hold };
  if (!tmp.startDate) el.textContent = '';
  else if (tmp.endDate && tmp.endDate < tmp.startDate) el.textContent = `⚠️ ${KIND[tmp.kind].endLabel}이 ${KIND[tmp.kind].startLabel}보다 빨라요`;
  else el.textContent = siteDurationText(tmp);
  updateCostSum();
  const sb = f.querySelector('[data-stage-toggle]');
  if (sb) {
    const st = tmp.startDate ? siteStatus(tmp) : 'waiting';
    sb.hidden = !['waiting', 'active'].includes(st);
    sb.textContent = st === 'waiting' ? '🔧 수리 시작' : '⏸ 수리 취소';
    const hb = f.querySelector('[data-hold-toggle]');
    hb.hidden = !['waiting', 'active', 'hold'].includes(st);
    hb.textContent = st === 'hold' ? '▶ 보류 해제' : '💤 보류';
    hb.classList.toggle('on', st === 'hold');
    sb.classList.toggle('go', st === 'waiting');
    el.classList.toggle('waiting', st === 'waiting');
    document.getElementById('stageLog').textContent = stageLogText(siteDraft);
  }

  const devs = readDevicesFromForm();
  const filled = devs.filter(deviceFilled);
  document.getElementById('devCount').textContent = `· 총 ${filled.length}대`;
  const ref = warrantyRef(tmp, f.startDate.value);
  const wc = { free: 0, paid: 0, none: 0 };
  filled.forEach((d) => wc[warrantyInfo(d, ref, siteDraft.id).state]++);
  document.getElementById('devBreakdown').innerHTML = filled.length
    ? `${escapeHTML(breakdownText(filled, 'model', 5))} &nbsp; ${warrantyCountsHTML(wc)}${failSummary(filled) ? `<br>${failSummary(filled)}` : ''}` : '';
  updateFreeHint(filled, ref);
  // 제품별 무상/유상 표시 갱신
  siteForm.querySelectorAll('.device').forEach((row, i) => { row.querySelector('.w-slot').innerHTML = warrantyChip(devs[i], ref, siteDraft.id); });
  // 수리 보증 (출고일 기준)
  const rw = document.getElementById('repairWarranty');
  if (rw) rw.innerHTML = repairWarrantyHTML({ kind: siteDraft.kind, endDate: f.endDate.value }, true);
}

function rerenderDevices(focusLast) {
  document.getElementById('deviceList').innerHTML = devicesHTML();
  updateSiteDuration();
  if (focusLast) {
    const last = siteForm.querySelector('.device:last-child');
    (last.querySelector('[data-dev=model]').value ? last.querySelector('[data-dev=camera]') : last.querySelector('[data-dev=model]')).focus();
  }
  saveRecDraft();
}

/** 시리얼을 넣으면 다른 기록(생산 / 이전 수리)에서 정보를 불러와 빈 칸을 채움 */
function autofillFromSerial(row, value) {
  const hits = findSerial(value, siteDraft.id);
  setPrior(row, priorRecordsHTML(readDevicesFromForm()[Number(row.dataset.idx)], siteDraft.id, Number(row.dataset.idx)));
  if (siteDraft.kind !== 'repair') return;
  // 현장에서 직접 등록한 제품 (가장 최근)
  const k = normSerial(value);
  const fe = typeof state.field !== 'undefined' ? state.field.events.filter((e) => e.type === 'add' && e.dev && (normSerial(e.dev.camera) === k || normSerial(e.dev.router) === k)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt)[0] : null;
  if (!hits.length && !fe) return;
  const best = hits.find((h) => !h.old) || hits[0];
  let filled = 0, fromField = 0;
  INFO_FIELDS.forEach((f) => {
    const inp = row.querySelector(`[data-dev=${f}]`); // 수리에는 유심 칸이 없어서 건너뜀
    if (!inp || inp.value) return;
    if (best?.dev[f]) { inp.value = best.dev[f]; filled++; }
    else if (fe?.dev[f]) { inp.value = fe.dev[f]; filled++; fromField++; }
  });
  if (filled) {
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
    toast(best && filled > fromField ? `${K(best.rec).label} 기록 '${best.rec.name}'에서 ${filled}개 항목을 불러왔어요` : `현장 '${fe.site}'에서 적은 정보 ${filled}개를 불러왔어요`, 2600);
  }
  updateSiteDuration();
}

/** 같은 기록 안 중복, 그리고 생산끼리 중복되는 시리얼 찾기. 수리는 이전 기록과 겹치는 게 정상(재입고) */
function findDuplicateSerials(draft) {
  // 결과: [{ serial, part, here: [제품 번호...], others: ['다른 기록 이름 · 제품 N', ...] }]
  const owners = new Map();
  const add = (serial, f, mine, label) => {
    const k = normSerial(serial);
    if (!k) return;
    if (!owners.has(k)) owners.set(k, { serial: k, part: PART_LABEL[f], here: [], others: [] });
    owners.get(k)[mine ? 'here' : 'others'].push(label);
  };
  if (draft.kind === 'production') {
    sitesOfKind('production').filter((s) => s.id !== draft.id).forEach((s) =>
      (s.devices || []).forEach((d, i) => SERIAL_FIELDS.forEach((f) => add(d[f], f, false, `${s.name} · 제품 ${i + 1}`))));
  }
  draft.devices.forEach((d, i) => SERIAL_FIELDS.forEach((f) => add(d[f], f, true, `제품 ${i + 1}`)));
  return [...owners.values()].filter((x) => x.here.length && x.here.length + x.others.length > 1);
}

siteForm.addEventListener('input', (ev) => {
  if (suggestFields(siteDraft.kind).includes(ev.target.name)) {
    clearSuggest();
    renderSuggest(ev.target.name);
  }
  if (['startDate', 'endDate'].includes(ev.target.name) || ev.target.dataset.dev) updateSiteDuration();
  if (!ev.target.dataset.rp) saveRecDraft();
});
/** 내용이 바뀔 때만 다시 그림 (버튼을 누르는 순간 다시 그려져 클릭이 사라지는 것 방지) */
function setPrior(row, html) {
  const el = row.querySelector('[data-prior]');
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
function refreshPriors() {
  const devs = readDevicesFromForm();
  siteForm.querySelectorAll('.device').forEach((row, i) => setPrior(row, priorRecordsHTML(devs[i], siteDraft.id, i)));
}
siteForm.addEventListener('change', (ev) => {
  if (ev.target.dataset?.mx === 'manager') {
    const row = ev.target.closest('[data-mx-row]');
    const nm = ev.target.value.trim().toLowerCase();
    const comp = siteForm.name.value.trim().toLowerCase();
    const book = contactBook('repair', siteDraft.id).filter((c) => c.manager.toLowerCase() === nm);
    const c = book.find((x) => x.company.toLowerCase() === comp) || (book.length === 1 ? book[0] : null);
    if (c) {
      let n = 0;
      ['phone', 'email'].forEach((f) => { const inp = row.querySelector(`[data-mx=${f}]`); if (c[f] && !inp.value.trim()) { inp.value = c[f]; n++; } });
      if (n) toast(`'${c.manager}' 연락처를 채웠어요`);
    }
    saveRecDraft();
  }
  if (ev.target.name === 'name' || ev.target.name === 'address') refreshPriors();
  if (ev.target.name === 'name' && siteForm.bizName && !siteForm.bizName.value.trim()) {
    const b = bizNameForSite(ev.target.value, siteDraft.id);
    if (b) { siteForm.bizName.value = b; toast(`회사명 '${b}'도 채웠어요`); }
  }
  if (ev.target.name === 'costFree') { updateCostSum(); updateSiteDuration(); saveRecDraft(); }
});
siteForm.addEventListener('input', (ev) => {
  const t = ev.target;
  const k = t.dataset?.ci;
  if (!k) return;
  const i = Number(t.closest('.ci-row').dataset.ciI);
  const it = siteDraft.costItems[i];
  if (k === 'price') {
    const n = parseWon(t.value);
    t.value = t.value.trim() === '' ? '' : n.toLocaleString('ko-KR');
    it.price = t.value === '' ? '' : n;
  } else if (k === 'qty') {
    const n = String(t.value).replace(/[^\d.]/g, '');
    t.value = n;
    it.qty = n === '' ? '' : Number(n);
  } else it[k] = t.value;
  if (k === 'price' || k === 'qty') {
    t.closest('.ci-row').querySelector('output').textContent = `${((Number(it.qty) || 0) * (Number(it.price) || 0)).toLocaleString('ko-KR')}원`;
    updateCostSum();
  }
});
siteForm.addEventListener('change', (ev) => {
  if (suggestFields(siteDraft.kind).includes(ev.target.name)) autoFillContact(ev.target.name);
  if (ev.target.name === 'startDate') refreshPriors();
  const f = ev.target.dataset.dev;
  if (SERIAL_FIELDS.includes(f) && ev.target.value.trim()) {
    autofillFromSerial(ev.target.closest('.device'), ev.target.value);
    saveRecDraft();
  }
});
siteForm.addEventListener('keydown', (ev) => {
  // 시리얼 입력 중 Enter(바코드 스캐너 포함) → 다음 칸으로 이동
  if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && ev.target.dataset.dev) {
    ev.preventDefault();
    ev.target.dispatchEvent(new Event('change', { bubbles: true }));
    const all = [...siteForm.querySelectorAll('input[data-dev]:not([type=date])')];
    const next = all[all.indexOf(ev.target) + 1];
    if (next) next.focus();
    else { syncDraftFromForm(); siteDraft.devices.push(emptyDevice(siteDraft.devices.at(-1), siteDraft.kind)); rerenderDevices(true); }
  }
  if (ev.key === 'Enter' && suggestFields(siteDraft.kind).includes(ev.target.name)) {
    ev.preventDefault();
    if ((suggestions[ev.target.name] || []).length === 1) siteForm.querySelector(`[data-fill=${ev.target.name}]`).click();
    else autoFillContact(ev.target.name);
    return;
  }
  if (ev.key === 'Enter' && ev.target.dataset.rp === 'serial') { ev.preventDefault(); ev.target.closest('.device').querySelector('[data-rp-apply]').click(); }
});

// 추천 목록을 누를 때 입력칸 포커스가 빠지지 않게 (목록이 다시 그려져 클릭이 사라지는 것 방지)
siteForm.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.suggest-item, .combo-item, .combo-btn')) ev.preventDefault(); });
siteForm.addEventListener('mousedown', (ev) => { if (ev.target.closest('.suggest-item, .combo-item, .combo-btn')) ev.preventDefault(); });

/* ---------- 제품명 / 카메라 제조사: 전에 등록한 값 드롭다운 ---------- */
const COMBO_FIELDS = ['model', 'maker'];
/** 전에 쓴 값: 최근에 쓴 순서, 같은 값은 몇 대인지 함께 */
function valueStats(field, model) {
  const m = new Map();
  state.sites.forEach((s) => (s.devices || []).forEach((d) => {
    const v = (d[field] || '').trim();
    if (!v) return;
    const key = v.toLowerCase();
    const t = s.updatedAt || s.createdAt || 0;
    const cur = m.get(key) || { v, n: 0, last: 0, withModel: 0 };
    cur.n++; cur.last = Math.max(cur.last, t);
    if (model && (d.model || '').trim().toLowerCase() === model) cur.withModel++;
    m.set(key, cur);
  }));
  return [...m.values()].sort((a, b) => b.withModel - a.withModel || b.last - a.last || b.n - a.n);
}
function closeCombos(except) {
  siteForm.querySelectorAll('.combo-list:not([hidden])').forEach((el) => { if (el !== except) el.hidden = true; });
}
function openCombo(inp, showAll) {
  const field = inp.dataset.dev;
  const list = inp.closest('.field').querySelector('.combo-list');
  const row = inp.closest('.device');
  const model = field === 'maker' ? row.querySelector('[data-dev=model]').value.trim().toLowerCase() : '';
  const q = showAll ? '' : inp.value.trim().toLowerCase();
  let items = valueStats(field, model).filter((x) => !q || x.v.toLowerCase().includes(q));
  if (!showAll && items.length === 1 && items[0].v.toLowerCase() === q) items = []; // 이미 그대로 입력됨
  closeCombos(list);
  list.dataset.all = showAll ? '1' : '';
  if (!items.length) {
    list.innerHTML = showAll ? `<div class="combo-empty">아직 등록한 ${field === 'model' ? '제품명' : '제조사'}이 없어요</div>` : '';
    list.hidden = !showAll;
    return;
  }
  list.innerHTML = `<div class="combo-title">${field === 'model' ? '전에 쓴 제품명' : model ? '전에 쓴 제조사 · ⭐ 이 제품' : '전에 쓴 제조사'}</div>` +
    items.slice(0, 30).map((x) => `<button type="button" class="combo-item ${x.v === inp.value.trim() ? 'on' : ''}" data-v="${escapeHTML(x.v)}">
      <span>${x.withModel ? '⭐ ' : ''}${escapeHTML(x.v)}</span><small>${x.n}대</small></button>`).join('');
  list.hidden = false;
}
siteForm.addEventListener('focusin', (ev) => {
  if (COMBO_FIELDS.includes(ev.target.dataset?.dev)) openCombo(ev.target, !ev.target.value.trim());
});
siteForm.addEventListener('input', (ev) => {
  if (COMBO_FIELDS.includes(ev.target.dataset?.dev)) openCombo(ev.target, false);
});
siteForm.addEventListener('focusout', (ev) => {
  if (COMBO_FIELDS.includes(ev.target.dataset?.dev)) setTimeout(() => { if (!ev.target.closest('.field').contains(document.activeElement)) closeCombos(); }, 120);
});
siteForm.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && siteForm.querySelector('.combo-list:not([hidden])')) { ev.stopPropagation(); ev.preventDefault(); closeCombos(); } }, true);
siteForm.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-combo]');
  if (btn) {
    const inp = btn.parentElement.querySelector('input');
    const list = btn.closest('.field').querySelector('.combo-list');
    if (!list.hidden && list.dataset.all === '1' && document.activeElement === inp) { list.hidden = true; return; }
    inp.focus();
    openCombo(inp, true);
    return;
  }
  const item = ev.target.closest('.combo-item');
  if (!item || item.hasAttribute('data-combo-site')) return;
  const field = item.closest('.field');
  const inp = field.querySelector('input[data-dev]');
  inp.value = item.dataset.v;
  closeCombos();
  // 제품명을 고르면 제조사가 비어 있을 때 그 제품에 쓰던 제조사를 자동으로 채움
  if (inp.dataset.dev === 'model') {
    const mk = inp.closest('.device').querySelector('[data-dev=maker]');
    if (mk && !mk.value.trim()) {
      const best = valueStats('maker', item.dataset.v.toLowerCase()).find((x) => x.withModel);
      if (best) { mk.value = best.v; toast(`제조사 '${best.v}'도 함께 채웠어요`); }
    }
  }
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  closeCombos();
  inp.blur();
});

siteForm.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t.closest('[data-site-close]')) { closeRecordEditor(); return; }
  if (t.closest('[data-mgr-all]')) {
    const box = siteForm.querySelector('[data-suggest=manager]');
    if (box.innerHTML.trim() && box.dataset.all) { clearSuggest(); box.dataset.all = ''; return; }
    renderSuggest('manager', true); box.dataset.all = '1';
    return;
  }
  if (t.closest('[data-mgr-add]')) {
    syncDraftFromForm();
    siteDraft.moreMgrs = [...(siteDraft.moreMgrs || []), { manager: '', phone: '', email: '' }];
    siteForm.querySelector('.more-mgrs').innerHTML = moreMgrsHTML(siteDraft.moreMgrs);
    siteForm.querySelector('.more-mgrs [data-mx-row]:last-of-type [data-mx=manager]')?.focus();
    return;
  }
  const md = t.closest('[data-mgr-del]');
  if (md) {
    syncDraftFromForm();
    siteDraft.moreMgrs.splice(Number(md.dataset.mgrDel), 1);
    siteForm.querySelector('.more-mgrs').innerHTML = moreMgrsHTML(siteDraft.moreMgrs);
    saveRecDraft();
    return;
  }
  const fill = t.closest('[data-fill]');
  if (fill) {
    const c = suggestions[fill.dataset.fill][Number(fill.dataset.idx)];
    const n = fillContact(c, false);
    clearSuggest();
    // 현장명이 채워졌으면 회사명·NVR·출고 현장도 맞춤
    if (siteForm.name.value.trim()) siteForm.name.dispatchEvent(new Event('change', { bubbles: true }));
    saveRecDraft();
    toast(n ? `'${c.label}' 정보를 채웠어요` : '이미 같은 내용이에요');
    if (!siteForm.name.value.trim()) siteForm.name.focus();
    return;
  }
  if (t.closest('[data-rec-discard]')) {
    if (!confirm('임시 저장된 내용을 버리고 원래대로 돌릴까요?')) return;
    removeRecDraft(curDraftId);
    const id = siteById(siteDraft.id) ? siteDraft.id : null, kind = siteDraft.kind;
    siteEditor.close();
    openRecordEditor(id, kind);
    return;
  }
  if (t.closest('[data-rec-temp]')) {
    saveRecDraft();
    if (!recDraftById(curDraftId)) { toast('바뀐 내용이 없어서 임시저장할 게 없어요'); return; }
    closeRecordEditor();
    return;
  }
  if (t.closest('[data-rec-drafts]')) { closeRecordEditor(true); return; }
  if (t.closest('[data-hold-toggle]')) {
    syncDraftFromForm();
    if (siteDraft.hold) setHold(siteDraft, false);
    else {
      const note = prompt('수리를 보류할까요?\n이유를 적어 두면 나중에 보기 편해요 (비워도 돼요)', '');
      if (note == null) return;
      setHold(siteDraft, true, note.trim());
    }
    updateSiteDuration();
    saveRecDraft();
    toast(siteDraft.hold ? '💤 보류 · 저장을 누르면 반영돼요' : '▶ 보류 해제 · 저장을 누르면 반영돼요', 2400);
    return;
  }
  if (t.closest('[data-stage-toggle]')) {
    const on = !siteDraft.repairing;
    if (!on && !confirm('수리를 취소하고 \'입고됨 · 수리 대기\' 상태로 돌릴까요?\n(입력한 내용은 그대로 남아요)')) return;
    syncDraftFromForm();
    setRepairing(siteDraft, on);
    updateSiteDuration();
    saveRecDraft();
    toast(on ? '수리 시작 · 저장을 누르면 반영돼요' : '수리 대기로 바꿨어요 · 저장을 누르면 반영돼요', 2400);
    return;
  }
  const td = t.closest('[data-today]');
  if (td) {
    const f = td.dataset.today, today = todayKey(), mode = td.dataset.mode || 'today';
    if (mode === 'undo') {
      // 오늘 누르기 전 날짜로 (출고일은 비어 있던 상태로)
      const u = todayUndo[f];
      siteForm[f].value = u.value;
      if (u.start != null) siteForm.startDate.value = u.start;
      delete todayUndo[f];
    } else if (mode === 'clear') {
      siteForm.endDate.value = '';
    } else {
      todayUndo[f] = { value: siteForm[f].value, start: f === 'endDate' ? siteForm.startDate.value : null };
      siteForm[f].value = today;
      if (f === 'endDate' && siteForm.startDate.value > today) siteForm.startDate.value = today;
      if (f === 'startDate' && siteForm.endDate.value && siteForm.endDate.value < today) toast(`⚠️ ${K(siteDraft).endLabel}이 오늘보다 빨라요. 확인해 주세요`, 2600);
    }
    updateSiteDuration();
    saveRecDraft();
    return;
  }
  const color = t.closest('[data-color]');
  if (color) {
    siteDraft.color = Number(color.dataset.color);
    siteForm.querySelectorAll('.color-dot').forEach((b) => b.classList.toggle('on', b === color));
    saveRecDraft();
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
    // '여러 대 추가'로 N대를 입력했을 때 첫 줄이 비어 있으면 그 줄을 포함해 N대가 되게 함
    const blankFirst = add.dataset.devAdd === 'ask' && siteDraft.devices.length === 1 && !deviceFilled(prev);
    for (let i = 0; i < n - (blankFirst ? 1 : 0); i++) siteDraft.devices.push(emptyDevice(prev, siteDraft.kind));
    rerenderDevices(true);
    return;
  }
  const rm = t.closest('[data-dev-remove]');
  if (rm) {
    syncDraftFromForm();
    const i = Number(rm.dataset.devRemove);
    if (deviceFilled(siteDraft.devices[i]) && !confirm(`제품 ${i + 1}을(를) 삭제할까요?`)) return;
    siteDraft.devices.splice(i, 1);
    rerenderDevices(false);
    return;
  }
  // 부품 교체
  const rpOpen = t.closest('[data-dev-replace]');
  if (rpOpen) {
    const row = rpOpen.closest('.device');
    const panel = row.querySelector('.replace-panel');
    const part = rpOpen.dataset.part;
    const same = !panel.hidden && panel.querySelector('[data-rp=part]').value === part;
    panel.hidden = same;
    if (!panel.hidden) {
      panel.querySelector('[data-rp=part]').value = part;
      const cur = row.querySelector(`[data-dev=${part}]`).value.trim();
      panel.querySelector('.rp-title').textContent = `🔁 ${PART_LABEL[part]} 교체${cur ? ` · 지금 ${cur}` : ''}`;
      panel.querySelector('[data-rp=serial]').placeholder = `새 ${PART_LABEL[part]} 시리얼`;
      panel.querySelector('[data-rp=serial]').focus();
    }
    return;
  }
  const ciAdd = t.closest('[data-ci-add]');
  if (ciAdd) {
    syncDraftFromForm();
    const pre = { spec: '', price: '' };
    const items = siteDraft.costItems || (siteDraft.costItems = []);
    const model = draftModelGuess();
    const same = pre.spec && items.find((x) => x.spec === pre.spec && (x.name || '') === model);
    if (same) same.qty = (Number(same.qty) || 0) + 1;
    else items.push(blankCostItem({ spec: pre.spec, name: model, qty: pre.spec === '수리비' ? Math.max(1, siteDraft.devices.filter((x) => deviceFilled(x) && !x.failed).length) : 1, price: pre.price ?? '' }));
    rerenderCostItems(); saveRecDraft();
    const row = siteForm.querySelector(same ? `.ci-row[data-ci-i="${items.indexOf(same)}"]` : '.ci-row:last-child');
    if (row) { const f = row.querySelector(pre.spec ? (pre.price === '' ? '[data-ci=price]' : '[data-ci=qty]') : '[data-ci=spec]'); f?.focus(); }
    return;
  }
  const ciPlus = t.closest('[data-ci-plus]');
  if (ciPlus) {
    const row = ciPlus.closest('.ci-row');
    const it = siteDraft.costItems[Number(row.dataset.ciI)];
    const add = Number(ciPlus.dataset.ciPlus);
    it.price = add ? (Number(it.price) || 0) + add : 0;
    row.querySelector('[data-ci=price]').value = it.price.toLocaleString('ko-KR');
    row.querySelector('output').textContent = `${((Number(it.qty) || 0) * it.price).toLocaleString('ko-KR')}원`;
    updateCostSum(); saveRecDraft();
    return;
  }
  const ciDel = t.closest('[data-ci-del]');
  if (ciDel) {
    siteDraft.costItems.splice(Number(ciDel.dataset.ciDel), 1);
    rerenderCostItems(); saveRecDraft();
    return;
  }
  if (t.closest('[data-ci-auto]')) {
    syncDraftFromForm();
    if (siteDraft.costItems?.length && !confirm('지금 적은 품목을 지우고 수리 기록(제품·교체 부품)으로 다시 채울까요?')) return;
    siteDraft.costItems = autoQuoteItems({ ...siteDraft, costFree: false }).map((x) => blankCostItem(x));
    rerenderCostItems(); saveRecDraft();
    toast('품목을 자동으로 채웠어요 · 단가를 확인해 주세요');
    return;
  }
  if (t.closest('[data-cost-quote]')) {
    openQuoteAfterSave = true;
    siteForm.requestSubmit();
    return;
  }
  const mvOpen = t.closest('[data-dev-move]');
  if (mvOpen) {
    const row = mvOpen.closest('.device');
    const panel = row.querySelector('.move-panel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      const dev = readDevicesFromForm()[Number(row.dataset.idx)];
      const prev = previousSiteOf(dev, siteDraft.id);
      const cur = (siteDraft.kind === 'production' ? siteForm.address.value || siteForm.bizName?.value || siteForm.name.value : siteForm.name.value).trim();
      const last = (dev.moves || []).at(-1);
      // 이 제품은 지금 이 현장(또는 마지막 이동지)에 있고, 다른 현장으로 옮기는 기록
      panel.querySelector('[data-mv=from]').value = last?.to || cur || prev?.name || '';
      panel.querySelector('[data-mv=to]').value = '';
      panel.querySelector(panel.querySelector('[data-mv=from]').value ? '[data-mv=to]' : '[data-mv=from]').focus();
    }
    return;
  }
  if (t.closest('[data-mv-cancel]')) { t.closest('.move-panel').hidden = true; return; }
  const mq = t.closest('[data-move-quick]');
  if (mq) {
    syncDraftFromForm();
    const d = siteDraft.devices[Number(mq.dataset.moveQuick)];
    const cur = (siteDraft.kind === 'production' ? prodSite(siteDraft) || siteDraft.name : siteDraft.name).trim();
    d.moves = [...(d.moves || []), { date: siteDraft.startDate || todayKey(), from: mq.dataset.from, to: cur, reason: '' }];
    rerenderDevices(false);
    toast(`🚚 ${mq.dataset.from} → ${cur} 이동 기록`, 2400);
    return;
  }
  if (t.closest('[data-mv-apply]')) {
    const row = t.closest('.device');
    const panel = row.querySelector('.move-panel');
    const v = (f) => panel.querySelector(`[data-mv=${f}]`).value.trim();
    if (!v('from') && !v('to')) { panel.querySelector('[data-mv=from]').focus(); toast('원래 현장이나 옮긴 현장을 적어 주세요'); return; }
    if (v('from') && sameSite(v('from'), v('to'))) { toast('원래 현장과 옮긴 현장이 같아요'); return; }
    syncDraftFromForm();
    const d = siteDraft.devices[Number(row.dataset.idx)];
    d.moves = [...(d.moves || []), { date: v('date') || todayKey(), from: v('from'), to: v('to'), reason: v('reason') }];
    rerenderDevices(false);
    toast(`🚚 ${v('from') || '(모름)'} → ${v('to') || '(모름)'} 이동 기록`, 2400);
    return;
  }
  const mvUndo = t.closest('[data-move-undo]');
  if (mvUndo) {
    syncDraftFromForm();
    const d = siteDraft.devices[Number(mvUndo.dataset.moveUndo)];
    const m = d.moves.at(-1);
    if (!confirm(`이동 기록을 지울까요?\n${m.from || '(모름)'} → ${m.to || '(모름)'}`)) return;
    d.moves = d.moves.slice(0, -1);
    rerenderDevices(false);
    return;
  }
  const tr = t.closest('[data-trace]');
  if (tr) { openTrace(tr.dataset.trace); return; }
  const fail = t.closest('[data-dev-fail]');
  if (fail) {
    syncDraftFromForm();
    const d = siteDraft.devices[Number(fail.dataset.devFail)];
    if (d.failed) {
      if (!confirm('수리 불가 판정을 취소할까요?\n(적어 둔 사유와 처리 내용도 지워져요)')) return;
      Object.assign(d, { failed: false, failDate: '', failReason: '', failDisp: '' });
      rerenderDevices(false);
    } else {
      Object.assign(d, { failed: true, failDate: d.failDate || todayKey(), failDisp: d.failDisp || '' });
      rerenderDevices(false);
      siteForm.querySelector(`.device[data-idx="${fail.dataset.devFail}"] [data-dev=failReason]`)?.focus();
      toast('수리 불가로 표시했어요 · 사유와 제품 처리를 적어 주세요', 2600);
    }
    return;
  }
  const unk = t.closest('[data-open-unknown]');
  if (unk) {
    syncDraftFromForm();
    const d = siteDraft.devices[Number(unk.dataset.openUnknown)];
    d.openUnknown = !d.openUnknown;
    if (d.openUnknown) d.openDate = '';
    rerenderDevices(false);
    return;
  }
  if (t.closest('[data-rp-cancel]')) { t.closest('.replace-panel').hidden = true; return; }
  if (t.closest('[data-rp-apply]')) {
    const row = t.closest('.device');
    const i = Number(row.dataset.idx);
    const part = row.querySelector('[data-rp=part]').value;
    const serial = row.querySelector('[data-rp=serial]').value.trim();
    const date = row.querySelector('[data-rp=date]').value || todayKey();
    const reason = row.querySelector('[data-rp=reason]').value.trim();
    if (!serial) { row.querySelector('[data-rp=serial]').focus(); return; }
    syncDraftFromForm();
    const d = siteDraft.devices[i];
    if (normSerial(d[part]) === normSerial(serial)) { alert('지금 번호와 같아요.'); return; }
    const from = d[part] || '';
    d.history = [...(d.history || []), { date, part, from, to: serial, reason }];
    d[part] = serial;
    rerenderDevices(false);
    toast(`${PART_LABEL[part]} 교체 기록 · ${from || '(없음)'} → ${serial}`, 2600);
    return;
  }
  const undo = t.closest('[data-rp-undo]');
  if (undo) {
    syncDraftFromForm();
    const d = siteDraft.devices[Number(undo.dataset.rpUndo)];
    const h = d.history.at(-1);
    if (!confirm(`${PART_LABEL[h.part]} 교체를 되돌릴까요?\n${h.to} → ${h.from || '(없음)'}`)) return;
    d.history = d.history.slice(0, -1);
    d[h.part] = h.from;
    rerenderDevices(false);
    return;
  }
  if (t.closest('[data-site-delete]')) {
    const k = KIND[siteDraft.kind];
    if (!confirm(`'${siteDraft.name}' ${k.label} 기록을 삭제할까요?\n제품·시리얼 정보도 함께 삭제돼요.`)) return;
    snapBefore(`${k.label} '${siteDraft.name}' 삭제 전`);
    state.sites = state.sites.filter((s) => s.id !== siteDraft.id);
    Object.values(state.entries).forEach((e) => { if (e.siteIds) e.siteIds = e.siteIds.filter((x) => x !== siteDraft.id); });
    saveSites(); saveEntries();
    const delId = siteDraft.id;
    storeRecDrafts(loadRecDrafts().filter((x) => x.did !== curDraftId && x.draft.id !== delId));
    siteEditor.close();
    render();
    toast('삭제했어요');
  }
});

let openQuoteAfterSave = false;
/* ---------- 저장할 때 출고일을 깜빡했으면 물어보기 ---------- */
let endAskPassed = false;
const endAsk = document.createElement('dialog');
endAsk.className = 'sheet field-sheet end-ask';
document.body.appendChild(endAsk);
/** 수리를 시작했고, 끝난 것 같은데(수리비·견적·무상, 또는 모든 제품에 수리 내용/불가 판정) 출고일이 비어 있음 */
function needsEndAsk(d) {
  if (d.kind !== 'repair' || d.endDate || siteStatus(d) !== 'active') return false;
  const devs = (d.devices || []).filter(deviceFilled);
  return !!(d.costFree || Number(d.cost) > 0 || costItemsTotal(d.costItems) > 0 || d.quote
    || (devs.length && devs.every((x) => (x.note || '').trim() || x.failed)));
}
function openEndAsk(wantQuote) {
  const d = siteDraft;
  endAsk.innerHTML = `<form class="sheet-body" method="dialog">
    <div class="sheet-head"><h2>📤 출고일을 안 적었어요</h2><button type="button" class="icon-btn" data-end-close aria-label="닫기">✕</button></div>
    <p class="hint" style="margin:-6px 0 10px"><b>${escapeHTML(d.name)}</b> 수리가 끝났으면 출고일을 넣어 주세요. 아직 수리 중이면 그냥 저장하면 돼요.</p>
    <div class="field"><span class="field-head"><i>출고일</i><button type="button" class="mini-btn" data-end-today>오늘</button></span><input type="date" name="endAskDate" value="${todayKey() < d.startDate ? d.startDate : todayKey()}" min="${d.startDate}" /></div>
    <div class="sheet-actions end-ask-acts">
      <button type="button" class="btn btn-ghost" data-end-skip>아직 수리 중 · 그냥 저장</button>
      <button type="submit" class="btn btn-primary">출고일 넣고 저장</button>
    </div></form>`;
  const resubmit = () => { endAsk.close(); endAskPassed = true; openQuoteAfterSave = wantQuote; siteForm.requestSubmit(); };
  endAsk.querySelector('form').onsubmit = (ev) => {
    ev.preventDefault();
    const v = endAsk.querySelector('[name=endAskDate]').value;
    if (!v) { alert('출고일을 골라 주세요.'); return; }
    siteForm.endDate.value = v;
    updateSiteDuration();
    resubmit();
  };
  endAsk.onclick = (ev) => {
    if (ev.target.closest('[data-end-close]')) { endAsk.close(); return; }
    if (ev.target.closest('[data-end-skip]')) resubmit();
    if (ev.target.closest('[data-end-today]')) endAsk.querySelector('[name=endAskDate]').value = todayKey() < d.startDate ? d.startDate : todayKey();
  };
  endAsk.showModal();
}
siteForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const wantQuote = openQuoteAfterSave; openQuoteAfterSave = false;
  syncDraftFromForm();
  const d = siteDraft;
  const k = KIND[d.kind];
  if (!d.name) { siteForm.name.focus(); return; }
  if (!d.startDate) { siteForm.startDate.focus(); return; }
  if (d.endDate && d.endDate < d.startDate) { alert(`${k.endLabel}이 ${k.startLabel}보다 빨라요.`); return; }
  const askedEnd = endAskPassed; endAskPassed = false;
  if (!askedEnd && needsEndAsk(d)) { openEndAsk(wantQuote); return; }
  if (d.email && !isEmail(d.email) && !confirm(`이메일 형식이 맞지 않아요: ${d.email}\n그래도 저장할까요?`)) { siteForm.email.focus(); return; }

  const devices = d.devices.filter((x) => deviceFilled(x) || (x.history || []).length);
  const dups = findDuplicateSerials({ ...d, devices });
  if (dups.length) {
    const msg = dups.slice(0, 5).map((x) => `• ${x.part} ${x.serial}\n   ${x.here.length > 1 ? `지금 입력한 ${x.here.join(', ')}에 같이 적혀 있어요` : `지금 입력한 ${x.here[0]}`}${x.others.length ? `${x.here.length > 1 ? '\n   ' : ' · '}다른 기록: ${x.others.join(', ')}` : ''}`).join('\n');
    if (!confirm(`같은 시리얼 번호가 두 번 적혀 있어요 (입력 실수일 수 있어요)\n\n${msg}${dups.length > 5 ? `\n…외 ${dups.length - 5}건` : ''}\n\n그래도 저장할까요?`)) return;
  }
  const rc = typeof routerConflicts === 'function' ? routerConflicts(devices, d.id) : [];
  if (rc.length && !confirm(routerConflictText(rc))) return;
  const rec = { ...d, devices };
  if (rec.kind === 'repair' && rec.endDate && rec.endDate <= todayKey()) delete rec.hold; // 출고했으면 보류 끝
  if (rec.kind === 'repair') {
    rec.costItems = (rec.costItems || []).filter((it) => ['spec', 'name', 'price'].some((c) => String(it[c] ?? '').trim() !== ''));
    if (rec.quote) rec.quote = { ...rec.quote, items: rec.costItems.length ? structuredClone(rec.costItems) : rec.quote.items };
  }
  const isNew = !rec.id;
  const justDone = rec.kind === 'repair' && rec.endDate && !siteById(rec.id)?.endDate && !rec.quote;
  const prodDone = rec.kind === 'production' && rec.endDate && rec.endDate <= todayKey() && !(siteById(rec.id)?.endDate && siteById(rec.id).endDate <= todayKey()) && prodSite(rec);
  if (isNew || !siteById(rec.id)) { rec.id = rec.id || uid(); rec.createdAt = Date.now(); state.sites.push(rec); }
  else state.sites = state.sites.map((s) => (s.id === rec.id ? rec : s));
  rec.updatedAt = Date.now();
  saveSites();
  if (rec.kind === 'repair') {
    rec.moreMgrs = (rec.moreMgrs || []).filter((m) => m.manager || m.phone || m.email);
    rec.moreMgrs.forEach((m) => upsertContactFromRecord({ ...rec, manager: m.manager, phone: m.phone, email: m.email, address: '' }));
  }
  const ct = upsertContactFromRecord(rec);
  removeRecDraft(curDraftId);
  siteEditor.close();
  if (state.view === 'calendar') state.month = startOfMonth(fromKey(rec.startDate));
  render();
  const msg = isNew ? `${k.addBtn} 완료 · 제품 ${devices.length}대` : '저장했어요';
  toast(ct === 'added' ? `${msg} · 거래처에 '${rec.manager || contactCompanyOf(rec)}' 추가` : ct === 'updated' ? `${msg} · 거래처 정보 보완` : msg, 2600);
  // 수리 완료(출고일 입력) → 견적서 자동 작성
  if (wantQuote && typeof openQuote === 'function') openQuote(rec.id);
  else if (justDone && typeof openQuote === 'function') { openQuote(rec.id); toast('🧾 수리 완료 · 견적서를 자동으로 채웠어요', 3000); }
  else if (prodDone) toast(`🏭 생산 완료 · 제품 ${devices.filter(deviceFilled).length}대가 '${prodSite(rec)}' 현장으로 들어갔어요`, 3200);
});

siteEditor.addEventListener('cancel', (ev) => { ev.preventDefault(); closeRecordEditor(); });

/* =========================================================
 * 내보내기 / 가져오기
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
/**
 * 파일명용 날짜·시간: 2026-12-11_18-30 (년-월-일_시-분)
 * 일부 브라우저는 한글 파일명을 무시하고 "download"로 저장해서 숫자·영문만 씀
 */
function fileStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}
const FILE_PREFIX = { backup: 'backup', repair: 'repair', production: 'production', log: 'worklog' };
function toCSV(rows) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'); // BOM: 엑셀 한글 깨짐 방지
}
function backupData() {
  return { app: 'worklog', version: 4, exportedAt: new Date().toISOString(), settings: state.settings, entries: state.entries, sites: state.sites, contacts: state.contacts, field: state.field };
}
function backupPayload() {
  return { name: `${FILE_PREFIX.backup}_${fileStamp()}.json`, text: JSON.stringify(backupData(), null, 2) };
}
/** 지우거나 바꾸기 직전 상태를 앱 안 복사본으로 남김 (snap.js) */
function snapBefore(label) { if (typeof snapTake === 'function') snapTake('before', label); }
function markBackedUp() { safeSet(LAST_BACKUP_KEY, String(Date.now())); if (typeof appRescheduleSoon === 'function') appRescheduleSoon(); }
/** 백업 알림 기간 (설정 · 0이면 끔) */
const BACKUP_REMIND_OPTS = [0, 3, 7, 14, 30];
/** 0 = 끔, 1~365일 (직접 입력 포함). 값이 없거나 이상하면 7일 */
function backupRemindDays() { const n = state.settings.backupRemindDays; return Number.isInteger(n) && n >= 0 && n <= 365 ? n : 7; }
/** 백업 알림을 보여 줄 때면 { days }(null = 한 번도 안 함), 아니면 null */
function backupDue() {
  const every = backupRemindDays();
  if (!every || !(state.sites.length || Object.keys(state.entries).length)) return null;
  const last = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  return days === null || days >= every ? { days } : null;
}
function exportJSON() {
  const { name, text } = backupPayload();
  download(name, text, 'application/json');
  markBackedUp();
  toast(`백업 파일을 저장했어요 · ${name}`, 3500);
  if (state.view === 'settings') render();
}
/** 휴대폰 공유 (카카오톡, 메일, 드라이브 등으로 바로 보내기) */
async function shareJSON() {
  const { name, text } = backupPayload();
  const file = new File([text], name, { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: '업무일지 백업' });
    markBackedUp();
    if (state.view === 'settings') render();
  } catch (e) {
    if (e && e.name !== 'AbortError') { exportJSON(); }
  }
}
function canShareFiles() {
  try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] })); }
  catch { return false; }
}
function exportCSV() {
  const rows = [['날짜', '요일', '유형', '출근', '퇴근', '휴게(분)', '근무(분)', '근무시간', '현장/생산', '오늘 한 일', '내일 할 일', '메모']];
  Object.values(state.entries).sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
    const min = workedMinutes(e);
    const sites = (e.siteIds || []).map((id) => siteById(id)?.name).filter(Boolean).join(', ');
    rows.push([e.date, DOW[fromKey(e.date).getDay()], TYPE_LABEL[e.type || 'work'], e.start, e.end, e.breakMin, min, fmtLong(min), sites, e.done, e.plan, e.note]);
  });
  download(`${FILE_PREFIX.log}_${fileStamp()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
}
function exportRecordsCSV(kind) {
  download(`${FILE_PREFIX[kind]}_${fileStamp()}.csv`, toCSV(recordsRows(kind)), 'text/csv;charset=utf-8');
}
/** 수리·생산 기록 → 표 (첫 줄 제목, 제품 한 대가 한 줄) */
function recordsRows(kind) {
  const k = KIND[kind];
  const isRep = kind === 'repair';
  const head = [isRep ? '회사명' : '납품 회사명', k.nameLabel, k.addrLabel, k.mgrLabel, '연락처', '이메일', ...(isRep ? ['NVR FEN'] : []), k.startLabel, k.endLabel, '상태', '기간(일)', '총 대수', '제품번호', '제품명', '카메라 제조사', '카메라 IP', '카메라 S/N', '라우터 S/N'];
  if (!isRep) head.push('유심 번호');
  head.push('라우터 개통일', '무상 종료일', '무상/유상');
  if (isRep) head.push('수리 보증 종료일', '증상/수리 내용', '수리 불가', '불가 판정일', '불가 사유', '불가 제품 처리', '수리비 공급가액', '부가세', '수리비 합계', '비용 메모');
  head.push('부품 교체 이력', '현장 이동 이력', '메모');
  const rows = [head];
  const wLabel = { free: '무상', paid: '유상', none: '개통일 미입력' };
  sitesOfKind(kind).sort((a, b) => a.startDate.localeCompare(b.startDate)).forEach((s) => {
    const devs = siteDevices(s);
    const base = [s.bizName || '', s.name, s.address, s.manager, s.phone, s.email || '', ...(isRep ? [s.nvrFen || ''] : []), s.startDate, s.endDate, k.status[siteStatus(s)], siteDays(s), devs.length];
    if (!devs.length) rows.push([...base, ...Array(head.length - base.length - 1).fill(''), s.memo]);
    devs.forEach((d, i) => {
      const w = warrantyInfo(d, warrantyRef(s), s.id);
      const hist = (d.history || []).map((h) => `${h.date} ${PART_LABEL[h.part]} ${h.from || '(없음)'}→${h.to}${h.reason ? ` (${h.reason})` : ''}`).join(' / ');
      const row = [...base, i + 1, d.model, d.maker, d.cameraIp || '', d.camera, d.router];
      if (!isRep) row.push(d.usim);
      row.push(d.openDate || (d.openUnknown ? '없음' : ''), w.end || '', w.why === 'repair' ? '무상(수리보증)' : wLabel[w.state]);
      if (isRep) {
        const c = costOf(s);
        row.push(s.endDate ? repairWarrantyEnd(s.endDate) : '', d.note, d.failed ? '수리 불가' : '', d.failed ? d.failDate : '', d.failed ? d.failReason : '', d.failed ? FAIL_DISP[d.failDisp || ''] : '',
          i === 0 ? (s.costFree ? '무상' : c ? c.supply : '') : '', i === 0 && c ? c.vat : '', i === 0 && c ? c.total : '', i === 0 ? s.costMemo || '' : '');
      }
      row.push(hist, (d.moves || []).map((m) => `${m.date} ${m.from || '(모름)'}→${m.to || '(모름)'}${m.reason ? ` (${m.reason})` : ''}`).join(' / '), i === 0 ? s.memo : '');
      rows.push(row);
    });
  });
  return rows;
}
/* ---------- 백업 불러오기: 파일 내용 미리보기 → 합치기 / 바꾸기 ---------- */
const backupSheet = document.getElementById('backupSheet');
let pendingBackup = null;

function openBackupPreview(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(reader.result);
      if (!data || typeof data.entries !== 'object') throw new Error('형식 오류');
    } catch {
      alert('업무일지 백업 파일이 아니에요.\n"backup_날짜_시간.json" 파일을 선택해 주세요.');
      return;
    }
    previewBackupData(data, file.name);
  };
  reader.readAsText(file);
}
/** 백업 내용(파일 또는 앱 안 복사본) 미리보기 → 합치기 / 바꾸기 */
function previewBackupData(data, fileName, snap = null) {
  const sites = (Array.isArray(data.sites) ? data.sites : [])
    .filter((s) => s && s.id && s.name && s.startDate)
    .map((s) => ({ ...s, kind: s.kind || 'repair' }));
  const entries = Object.fromEntries(Object.entries(data.entries)
    .filter(([k, e]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && e && typeof e === 'object')
    .map(([k, e]) => [k, { ...e, date: k }]));
  const contacts = (Array.isArray(data.contacts) ? data.contacts : []).filter((c) => c && c.id && (c.company || c.manager));
  const field = data.field && typeof data.field === 'object' ? { meta: data.field.meta || {}, events: Array.isArray(data.field.events) ? data.field.events : [] } : null;
  pendingBackup = { fileName, exportedAt: data.exportedAt, settings: data.settings, entries, sites, contacts, field, snap };
  renderBackupPreview();
  backupSheet.showModal();
}

function fmtDateTime(d) {
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderBackupPreview() {
  const b = pendingBackup;
  const dates = Object.keys(b.entries).sort();
  const byKind = (kind) => b.sites.filter((s) => s.kind === kind).sort((x, y) => y.startDate.localeCompare(x.startDate));
  const devs = (list) => list.reduce((a, s) => a + (s.devices || []).filter(deviceFilled).length, 0);
  const rep = byKind('repair');
  const prod = byKind('production');
  const exp = b.exportedAt ? new Date(b.exportedAt) : null;
  const expText = exp && !isNaN(exp) ? fmtDateTime(exp) : '알 수 없음';
  const recRow = (s) => `
    <div class="bk-row">
      <span>${KIND[s.kind].icon} ${escapeHTML(s.name)}</span>
      <small>${fmtYMD(s.startDate)} ~ ${s.endDate ? fmtYMD(s.endDate) : ''} · ${(s.devices || []).filter(deviceFilled).length}대</small>
    </div>`;
  const entryRow = (e) => `
    <div class="bk-row">
      <span>📒 ${fmtYMD(e.date)} ${e.start ? `${e.start}~${e.end || ''}` : ''}</span>
      <small>${escapeHTML((e.done || e.note || '').split('\n')[0].slice(0, 30))}</small>
    </div>`;
  const section = (title, items, rowFn, open) => items.length
    ? `<details class="bk-sec" ${open ? 'open' : ''}><summary>${title} <b>${items.length}</b></summary>${items.map(rowFn).join('')}</details>` : '';

  document.getElementById('backupBody').innerHTML = `
    <div class="sheet-head">
      <h2>${b.snap ? "🕘 복사본 내용" : "📂 백업 파일 내용"}</h2>
      <button type="button" class="icon-btn" data-bk-close aria-label="닫기">✕</button>
    </div>
    <div class="bk-file"><b>${escapeHTML(b.fileName)}</b><span>${b.snap ? '남긴 때' : '백업한 날짜'}: ${expText}</span></div>
    <div class="summary">
      <div class="stat"><b>${dates.length}개</b><span>업무일지</span></div>
      <div class="stat"><b>${rep.length}건</b><span>수리 · ${devs(rep)}대</span></div>
      <div class="stat"><b>${prod.length}건</b><span>생산 · ${devs(prod)}대</span></div>
    </div>
    ${b.contacts.length ? `<p class="hint" style="margin:8px 0 0">거래처 · 담당자 ${b.contacts.length}곳</p>` : ''}
    ${dates.length ? `<p class="hint">일지 기간: ${fmtYMD(dates[0])} ~ ${fmtYMD(dates.at(-1))}</p>` : ''}
    <p class="hint" style="margin-bottom:6px">아래를 눌러 저장된 내용을 확인하세요.</p>
    ${section('🔧 수리', rep, recRow, true)}
    ${section('🏭 생산', prod, recRow)}
    ${section('📇 거래처 · 담당자', [...b.contacts].sort((x, y) => (x.company || '').localeCompare(y.company || '')), (c) => `
      <div class="bk-row"><span>${c.kind ? KIND[c.kind].icon : '📇'} ${escapeHTML(c.company || '-')} · ${escapeHTML(c.manager || '')}</span><small>${escapeHTML(c.phone || c.email || '')}</small></div>`)}
    ${section('📒 업무일지', dates.slice().reverse().map((k) => b.entries[k]), entryRow)}
    <div class="bk-compare">지금 이 기기: 일지 ${Object.keys(state.entries).length}개 · 수리 ${sitesOfKind('repair').length}건 · 생산 ${sitesOfKind('production').length}건 · 거래처 ${state.contacts.length}곳</div>
    <div class="bk-actions">
      <button type="button" class="btn btn-primary btn-block" data-bk-apply="merge">${b.snap ? '지운 것만 되살리기<small>지금 기록은 그대로 두고, 이 복사본에만 있는 기록을 다시 넣어요</small>' : '합치기<small>지금 기록은 그대로 두고 백업 내용을 더해요</small>'}</button>
      <button type="button" class="btn btn-danger btn-block" data-bk-apply="replace">${b.snap ? '이 때로 통째로 되돌리기<small>지금 기록을 이 복사본 내용으로 바꿔요 · 그 뒤에 쓴 건 빠져요</small>' : '백업으로 바꾸기<small>지금 기록을 지우고 백업 내용만 남겨요</small>'}</button>
      <button type="button" class="btn btn-ghost btn-block" data-bk-close>그냥 보기만 하고 닫기</button>
    </div>`;
}

function applyBackup(mode) {
  const b = pendingBackup;
  if (!b) return;
  if (mode === 'replace') {
    if (!confirm(b.snap ? '지금 기록을 이 복사본 내용으로 바꿀까요?\n바꾸기 직전 상태도 복사본으로 남겨 둬서 다시 되돌릴 수 있어요.' : '지금 이 기기에 있는 기록을 모두 지우고 백업 내용으로 바꿀까요?\n바꾸기 직전 상태는 설정 › 자동 복사본에 남아요.')) return;
  }
  snapBefore(b.snap ? '되돌리기 전' : '백업 불러오기 전');
  if (mode === 'replace') {
    state.entries = { ...b.entries };
    state.sites = [...b.sites]; migrateProdBiz();
    state.contacts = [...b.contacts];
    if (b.settings) state.settings = { ...DEFAULT_SETTINGS, ...b.settings };
    if (b.field) { state.field = b.field; if (typeof migrateSiteKeys === 'function') { state.field.keyVer = 0; migrateSiteKeys(); } }
  } else {
    // 설정 중 회사 목록 · 회사 메모 · 견적 기본값은 합침 (지금 값이 우선)
    const bs = b.settings || {};
    state.settings.bizExtra = [...new Set([...(state.settings.bizExtra || []), ...(bs.bizExtra || [])])];
    state.settings.bizMemo = { ...(bs.bizMemo || {}), ...(state.settings.bizMemo || {}) };
    if (bs.quote) state.settings.quote = { ...bs.quote, ...(state.settings.quote || {}) };
    if (b.field) {
      state.field.meta = { ...b.field.meta, ...state.field.meta };
      const ids = new Set(state.field.events.map((e) => e.id));
      b.field.events.forEach((e) => { if (e && e.id && !ids.has(e.id)) state.field.events.push(e); });
    }
    const hs = new Map(holidayList().map((h) => [`${h.yearly ? 'Y' : ''}${h.yearly ? h.date.slice(5) : h.date}`, h]));
    (b.settings?.holidays || []).forEach((h) => { const key = `${h.yearly ? 'Y' : ''}${h.yearly ? h.date.slice(5) : h.date}`; if (!hs.has(key)) hs.set(key, h); });
    state.settings.holidays = [...hs.values()];
    // 같은 날짜 / 같은 기록이 양쪽에 있으면 더 최근에 고친 쪽을 남김
    for (const [k, e] of Object.entries(b.entries)) {
      const cur = state.entries[k];
      if (!cur || (e.updatedAt || 0) >= (cur.updatedAt || 0)) state.entries[k] = e;
      else if (b.snap && !entryHasText(cur) && entryHasText(e)) {
        // 복사본 되살리기: 출퇴근은 지금 것, 지워진 일지 내용만 다시 넣음
        state.entries[k] = { ...cur, done: e.done || '', plan: e.plan || '', note: e.note || '', siteIds: cur.siteIds?.length ? cur.siteIds : (e.siteIds || []), wip: !!e.wip };
      }
    }
    const byId = new Map(state.sites.map((s) => [s.id, s]));
    b.sites.forEach((s) => {
      const cur = byId.get(s.id);
      if (!cur || (s.updatedAt || 0) >= (cur.updatedAt || 0)) byId.set(s.id, s);
    });
    state.sites = [...byId.values()]; migrateProdBiz();
    const cById = new Map(state.contacts.map((c) => [c.id, c]));
    b.contacts.forEach((c) => {
      const cur = cById.get(c.id);
      if (!cur || (c.updatedAt || 0) >= (cur.updatedAt || 0)) cById.set(c.id, c);
    });
    state.contacts = [...cById.values()];
  }
  migrateSites(); migrateContacts();
  saveEntries(); saveSites(); saveContacts(); saveSettings(); applyCalColors();
  if (typeof saveField === 'function') saveField();
  pendingBackup = null;
  backupSheet.close();
  render();
  toast(b.snap ? (mode === 'replace' ? '복사본 때로 되돌렸어요' : '지운 기록을 되살렸어요') : mode === 'replace' ? '백업 내용으로 바꿨어요' : '백업 내용을 합쳤어요');
}
backupSheet.addEventListener('click', (ev) => {
  if (ev.target === backupSheet || ev.target.closest('[data-bk-close]')) { backupSheet.close(); return; }
  const a = ev.target.closest('[data-bk-apply]');
  if (a) applyBackup(a.dataset.bkApply);
});

/* =========================================================
 * 전역 이벤트
 * ========================================================= */
document.querySelectorAll('.tab[data-view]').forEach((t) => t.addEventListener('click', () => go(t.dataset.view)));

viewEl.addEventListener('click', (ev) => {
  if (ev.target.closest('a.mini-link')) return; // 지도 / 전화 / 메일 링크
  const g = ev.target.closest('[data-go]');
  if (g && g.dataset.go === 'trace') { openTrace(''); return; }
  if (g && g.dataset.go === 'noti') { renderNoti(); notiSheet.showModal(); return; }
  if (g) {
    if (g.dataset.filterGo) state.recFilter[g.dataset.go] = g.dataset.filterGo;
    go(g.dataset.go);
    return;
  }
  const hb = ev.target.closest('[data-hold]');
  if (hb) {
    const s = siteById(hb.dataset.hold);
    if (!s) return;
    if (s.hold) {
      if (!confirm(`'${s.name}' 보류를 풀까요?`)) return;
      setHold(s, false);
    } else {
      const note = prompt(`'${s.name}' 수리를 보류할까요?\n이유를 적어 두면 나중에 보기 편해요 (비워도 돼요)`, '');
      if (note == null) return;
      setHold(s, true, note.trim());
    }
    s.updatedAt = Date.now();
    saveSites(); render();
    toast(s.hold ? `💤 '${s.name}' 보류` : `▶ '${s.name}' 보류 해제`);
    return;
  }
  const stg = ev.target.closest('[data-stage]');
  if (stg) {
    const s = siteById(stg.dataset.stage);
    const on = stg.dataset.on === '1';
    if (!s) return;
    if (!on && !confirm(`'${s.name}' 수리를 취소하고 입고(수리 대기) 상태로 돌릴까요?\n나중에 다시 '수리 시작'을 누르면 돼요.`)) return;
    setRepairing(s, on);
    s.updatedAt = Date.now();
    saveSites();
    render();
    toast(on ? `'${s.name}' 수리 시작` : `'${s.name}' 수리 대기로 바꿨어요`);
    return;
  }
  const av = ev.target.closest('[data-att-view]');
  if (av) { state.settings.attView = av.dataset.attView; saveSettings(); render(); return; }
  const ar = ev.target.closest('[data-att-range]');
  if (ar) { state.settings.attRange = Number(ar.dataset.attRange); saveSettings(); render(); return; }
  const ae = ev.target.closest('[data-att-edit]');
  if (ae) { openAttDay(ae.dataset.attEdit); return; }
  const osc = ev.target.closest('[data-open-site]');
  if (osc && state.view !== 'biz') { openSite(osc.dataset.openSite); return; }
  const co = ev.target.closest('[data-cost-open]');
  if (co) { openCostOf(co.dataset.costOpen); return; }
  const qb = ev.target.closest('[data-quote]');
  if (qb) { openQuote(qb.dataset.quote); return; }
  const sb = ev.target.closest('[data-ship]');
  if (sb) { openShip(sb.dataset.ship); return; }
  const site = ev.target.closest('[data-site]');
  if (site) { openRecordEditor(site.dataset.site); return; }
  const ctc = ev.target.closest('[data-contact]');
  if (ctc) { openContactEditor(ctc.dataset.contact); return; }
  const dop = ev.target.closest('[data-draft-open]');
  if (dop) { const x = recDraftById(dop.dataset.draftOpen); if (x) openRecordEditor(null, null, null, x.did); else render(); return; }
  const cc = ev.target.closest('[data-calcolor]');
  if (cc) { setCalColor(cc.dataset.calcolor, cc.dataset.v); render(); return; }
  const ppk = ev.target.closest('[data-paper-pick]');
  if (ppk) {
    state.settings.diaryPaper = ppk.dataset.paperPick; saveSettings(); render();
    toast(`📔 ${DIARY_PAPERS.find((p) => p.id === diaryPaper()).label}로 바꿨어요`);
    return;
  }
  const cco = ev.target.closest('[data-calcolor-open]');
  if (cco) {
    calColorOpen = calColorOpen === cco.dataset.calcolorOpen ? null : cco.dataset.calcolorOpen;
    render();
    const hi = calColorOpen && viewEl.querySelector(`[data-hex-input="${calColorOpen}"]`);
    if (hi) { hi.focus(); hi.select(); }
    return;
  }
  const hap = ev.target.closest('[data-hex-apply]');
  if (hap) { applyHexInput(hap.dataset.hexApply); return; }
  const hdel = ev.target.closest('[data-hol-del]');
  if (hdel) { if (confirm('이 공휴일을 삭제할까요?')) { removeHoliday(hdel.dataset.holDel); render(); toast('삭제했어요'); } return; }
  const ddel = ev.target.closest('[data-draft-del]');
  if (ddel) {
    const did = ddel.dataset.draftDel;
    const x = recDraftById(did);
    if (!confirm(`'${x?.draft.name || '(이름 없음)'}' 임시저장글을 삭제할까요?`)) return;
    removeRecDraft(did);
    render(); toast('임시저장글을 삭제했어요');
    return;
  }
  const entry = ev.target.closest('[data-entry]');
  if (entry) { openEditor(entry.dataset.entry); return; }
  const day = ev.target.closest('.cal-day[data-date]');
  if (day) { openDaySheet(day.dataset.date); return; }
  const ctk = ev.target.closest('[data-ctkind]');
  if (ctk) { state.contactKind = ctk.dataset.ctkind; render(); return; }
  if (ev.target.closest('[data-rec-more]')) { recLimit += 100; const y = window.scrollY; render(); window.scrollTo({ top: y }); return; }
  const filter = ev.target.closest('[data-filter]');
  if (filter) { state.recFilter[state.view] = filter.dataset.filter; render(); return; }
  const rb = ev.target.closest('[data-recbiz]');
  if (rb) { state.recBiz = rb.dataset.recbiz; render(); return; }
  if (ev.target.closest('[data-biz-group]')) { state.settings.groupByBiz = !state.settings.groupByBiz; saveSettings(); render(); return; }
  const os = ev.target.closest('[data-open-site]');
  if (os) { openSite(os.dataset.openSite); return; }
  const bsa = ev.target.closest('[data-biz-site-add]');
  if (bsa) {
    const n = (prompt(`'${bsa.dataset.bizSiteAdd}'의 새 현장 이름`) || '').trim();
    if (!n) return;
    const c = canonicalSiteName(n);
    const ex = siteInfo(c);
    if (ex && ex.biz && bizKey(ex.biz) !== bizKey(bsa.dataset.bizSiteAdd) && !confirm(`'${ex.name}'은(는) '${ex.biz}' 현장이에요. 회사를 '${bsa.dataset.bizSiteAdd}'(으)로 바꿀까요?`)) return;
    const m = siteMeta(siteKey(c)); m.name = c; m.biz = bsa.dataset.bizSiteAdd; saveField();
    openSite(c); toast(`🏗️ '${c}' 현장 ${ex ? '연결' : '추가'}`);
    return;
  }
  const bo = ev.target.closest('[data-biz-open]');
  if (bo) { state.recBiz = bo.dataset.bizOpen; state.recFilter.repair = 'all'; state.recQuery.repair = ''; go('repair'); return; }
  if (ev.target.closest('[data-biz-add]')) {
    const inp = document.getElementById('bizNew');
    const v = inp.value.trim();
    if (!v) { inp.focus(); return; }
    if (bizNameList().some((x) => bizKey(x) === bizKey(v))) { toast(`'${v}'은(는) 이미 있어요`); return; }
    state.settings.bizExtra = [...(state.settings.bizExtra || []), v]; saveSettings(); render(); toast(`🏢 '${v}' 추가`);
    return;
  }
  const bn = ev.target.closest('[data-biz-new]');
  if (bn) {
    openRecordEditor(null, 'repair', todayKey());
    if (siteForm.bizName) { siteForm.bizName.value = bn.dataset.bizNew; siteForm.name.focus(); }
    return;
  }
  const bm = ev.target.closest('[data-biz-memo]');
  if (bm) {
    const k = bizKey(bm.dataset.bizMemo);
    const memo = state.settings.bizMemo || {};
    const v = prompt(`'${bm.dataset.bizMemo}' 메모 (담당 부서, 결제 조건 등)`, memo[k] || '');
    if (v == null) return;
    if (v.trim()) memo[k] = v.trim(); else delete memo[k];
    state.settings.bizMemo = memo; saveSettings(); render();
    return;
  }
  const br = ev.target.closest('[data-biz-rename]');
  if (br) {
    const old = br.dataset.bizRename;
    const v = (prompt(`'${old}' 새 이름\n(이미 있는 회사 이름을 적으면 하나로 합쳐져요)`, old) || '').trim();
    if (!v || v === old) return;
    const merge = bizNameList().find((x) => bizKey(x) === bizKey(v) && bizKey(x) !== bizKey(old));
    if (merge && !confirm(`'${old}'을(를) '${merge}'에 합칠까요?`)) return;
    const n = renameBiz(old, merge || v);
    render(); toast(`${merge ? '합쳤어요' : '이름을 바꿨어요'} · 수리 기록 ${n}건 반영`);
    return;
  }
  const bd = ev.target.closest('[data-biz-del]');
  if (bd) {
    const name = bd.dataset.bizDel, bk = bizKey(name);
    const recs = sitesOfKind('repair').filter((s) => bizKey(s.bizName) === bk);
    const metas = Object.values(state.field?.meta || {}).filter((m) => bizKey(m.biz) === bk);
    if (!confirm(`'${name}' 회사를 지울까요?${recs.length ? `\n\n수리 기록 ${recs.length}건의 회사명이 비워져요. (수리 기록은 그대로 남아요)` : ''}${metas.length ? `\n현장 ${metas.length}곳은 '회사명 없는 현장'으로 가요.` : ''}`)) return;
    recs.forEach((s) => { s.bizName = ''; s.updatedAt = Date.now(); });
    metas.forEach((m) => { delete m.biz; });
    state.settings.bizExtra = (state.settings.bizExtra || []).filter((x) => bizKey(x) !== bk);
    if (state.settings.bizMemo) delete state.settings.bizMemo[bk];
    if (bizKey(state.recBiz) === bk) state.recBiz = '';
    saveSites(); saveSettings(); if (typeof saveField === 'function') saveField(); render();
    toast(`🗑 '${name}' 회사를 지웠어요`);
    return;
  }
  const cm = ev.target.closest('[data-calmode]');
  if (cm) { state.settings.calMode = cm.dataset.calmode; saveSettings(); render(); return; }

  const a = ev.target.closest('[data-action]');
  if (!a) return;
  ev.preventDefault();
  switch (a.dataset.action) {
    case 'prev-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); state.monthDir = 'prev'; render(); break;
    case 'next-month': state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); state.monthDir = 'next'; render(); break;
    case 'this-month': state.month = startOfMonth(new Date()); render(); break;
    case 'new-repair': openRecordEditor(null, 'repair'); break;
    case 'new-contact': openContactEditor(null); break;
    case 'new-production': openRecordEditor(null, 'production'); break;
    case 'write-today': openEditor(todayKey()); break;
    case 'edit-today': openAttDay(todayKey()); break;
    case 'edit-today-work': openAttDay(todayKey(), 'work'); break;
    case 'edit-yesterday': openAttDay(addDaysKey(todayKey(), -1), 'work'); break;
    case 'calcolor-reset':
      state.settings.calColors = {}; saveSettings(); applyCalColors(); render(); toast('기본 색으로 되돌렸어요');
      break;
    case 'hol-add': {
      const date = document.getElementById('holDate').value;
      const name = document.getElementById('holName').value;
      if (!date) { toast('날짜를 골라 주세요'); break; }
      if (!name.trim()) { document.getElementById('holName').focus(); toast('공휴일 이름을 적어 주세요'); break; }
      addHoliday(date, name, document.getElementById('holYearly').checked);
      render(); toast(`🎌 '${name.trim()}' 공휴일 추가`);
      break;
    }
    case 'drafts-clear':
      if (confirm('수리·생산 임시저장글을 모두 삭제할까요? 되돌릴 수 없어요.')) { storeRecDrafts([]); render(); toast('임시저장글을 모두 삭제했어요'); }
      break;
    case 'clock-in': clockIn(); break;
    case 'clock-out': clockOut(); break;
    case 'export-json': exportJSON(); break;
    case 'share-json': shareJSON(); break;
    case 'go-backup': go('settings'); break;
    case 'export-csv': exportCSV(); break;
    case 'export-xlsx': exportAllXlsx(); break;
    case 'export-records-csv': exportRecordsCSV(a.dataset.kind); break;
    case 'wipe':
      if (confirm('모든 일지, 수리·생산 기록, 거래처를 삭제할까요?\n지우기 직전 상태는 설정 › 자동 복사본에 남아요.')) {
        snapBefore('전체 삭제 전');
        state.entries = {}; state.sites = []; state.contacts = []; saveEntries(); saveSites(); saveContacts();
        if (state.field) { state.field = { meta: {}, events: [] }; saveField(); }
        render(); toast('모두 삭제했어요');
      }
      break;
  }
});

function applyHexInput(key) {
  const inp = viewEl.querySelector(`[data-hex-input="${key}"]`);
  if (!inp) return;
  if (!setCalColor(key, inp.value)) { toast('색 코드를 확인해 주세요 · 예) #FF6B6B'); inp.focus(); return; }
  calColorOpen = null;
  render();
  toast(`${normHex(inp.value).toUpperCase()} 색으로 바꿨어요`);
}
viewEl.addEventListener('input', (ev) => {
  const hk = ev.target.dataset?.hexInput;
  if (hk) {
    const hex = normHex(ev.target.value);
    ev.target.classList.toggle('bad', !!ev.target.value.trim() && !hex);
    const box = ev.target.closest('.color-set');
    if (hex && box) { box.querySelector('.hex-pv').style.background = hex; box.querySelector('.color-preview').style.color = hex; }
  }
});
viewEl.addEventListener('keydown', (ev) => {
  const hk = ev.target.dataset?.hexInput;
  if (hk && ev.key === 'Enter') { ev.preventDefault(); applyHexInput(hk); }
});
viewEl.addEventListener('input', (ev) => {
  const key = ev.target.dataset?.calcolorInput;
  if (!key) return;
  state.settings.calColors = { ...calColors(), [key]: ev.target.value };
  saveSettings(); applyCalColors();
  const pv = ev.target.closest('.color-set')?.querySelector('.color-preview');
  if (pv) pv.style.color = ev.target.value;
});
viewEl.addEventListener('change', (ev) => { const k = ev.target.dataset?.calcolorInput; if (k) { setCalColor(k, ev.target.value); render(); } });
let backupCustomOpen = false;
function setBackupRemind(n) {
  state.settings.backupRemindDays = n;
  const ns = notiState(); delete ns.backupSnooze; saveNotiState(ns);
  saveSettings();
  toast(n ? `백업한 지 ${n}일 지나면 알려 드려요` : '백업 알림을 껐어요');
  render();
}
function saveBackupDays() {
  const inp = viewEl.querySelector('[data-backup-days]');
  const n = Math.round(Number(inp?.value));
  if (!Number.isFinite(n) || n < 1 || n > 365) { toast('1부터 365 사이 숫자를 넣어 주세요'); inp?.focus(); return; }
  backupCustomOpen = !BACKUP_REMIND_OPTS.includes(n);
  setBackupRemind(n);
}
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-backup-remind]')) return;
  ev.stopImmediatePropagation();
  if (ev.target.value === 'custom') {
    backupCustomOpen = true; render();
    const inp = viewEl.querySelector('[data-backup-days]'); if (inp) { inp.focus(); inp.select(); }
    return;
  }
  backupCustomOpen = false;
  setBackupRemind(Number(ev.target.value));
}, true);
viewEl.addEventListener('click', (ev) => { if (ev.target.closest('[data-backup-days-save]')) saveBackupDays(); });
viewEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('[data-backup-days]')) { ev.preventDefault(); saveBackupDays(); } });
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-weekend-log]')) return;
  ev.stopImmediatePropagation();
  state.settings.weekendLogRemind = !ev.target.checked;
  saveSettings(); updateBell();
  toast(ev.target.checked ? '🏖️ 주말·공휴일에는 일지 알림을 안 보여 줘요' : '주말·공휴일에도 일지 알림을 보여 줘요');
}, true);
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-diary-look]')) return;
  ev.stopImmediatePropagation();
  state.settings.diaryLook = ev.target.checked;
  saveSettings(); applyDiaryLook();
  toast(ev.target.checked ? '📔 일지를 다이어리처럼 보여 줘요' : '일지를 기본 모양으로 보여 줘요');
  render();
}, true);
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-plan-checklist]')) return;
  ev.stopImmediatePropagation();
  state.settings.planChecklist = ev.target.checked;
  saveSettings();
  toast(ev.target.checked ? "'내일 할 일'을 체크리스트로 보여 줘요" : "'내일 할 일'을 글로 보여 줘요");
}, true);
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-topclock]')) return;
  ev.stopImmediatePropagation();
  state.settings.showTopClock = ev.target.checked;
  saveSettings(); updateTopClock();
  toast(ev.target.checked ? '상단에 출퇴근 시간을 표시해요' : '상단 출퇴근 시간을 숨겼어요');
}, true);
document.getElementById('topbarDate').addEventListener('click', () => go('attend'));
document.getElementById('searchBtn').addEventListener('click', () => openTrace(''));
viewEl.addEventListener('change', (ev) => {
  if (!ev.target.matches('[data-hire]')) return;
  state.settings.hireDate = ev.target.value || '';
  saveSettings(); render();
  toast(ev.target.value ? `입사일 ${fmtYMD(ev.target.value)} · 연차를 다시 계산했어요` : '입사일을 지웠어요');
});
viewEl.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  if (ev.target.matches('[data-site]')) openRecordEditor(ev.target.dataset.site);
  else if (ev.target.matches('[data-entry]')) openEditor(ev.target.dataset.entry);
});

function keepFocus(id) {
  const el = document.getElementById(id);
  const pos = el.selectionStart;
  render();
  const input = document.getElementById(id);
  input.focus();
  input.setSelectionRange(pos, pos);
}
viewEl.addEventListener('input', (ev) => {
  if (ev.target.id === 'searchInput') { state.query = ev.target.value; keepFocus('searchInput'); }
  if (ev.target.id === 'contactSearch') { state.contactQuery = ev.target.value; keepFocus('contactSearch'); }
  if (ev.target.id === 'bizSearch') { state.bizQuery = ev.target.value; keepFocus('bizSearch'); }
  if (ev.target.id === 'recSearch') {
    const kind = ev.target.dataset.kind;
    state.recQuery[kind] = ev.target.value;
    if (state.recQuery[kind]) state.recFilter[kind] = 'all'; // 검색은 전체에서
    keepFocus('recSearch');
  }
});
viewEl.addEventListener('change', (ev) => {
  if (ev.target.id === 'importFile' && ev.target.files[0]) { openBackupPreview(ev.target.files[0]); ev.target.value = ''; }
});
// 백업 파일 끌어다 놓기
viewEl.addEventListener('dragover', (ev) => { const z = ev.target.closest('.dropzone'); if (z) { ev.preventDefault(); z.classList.add('over'); } });
viewEl.addEventListener('dragleave', (ev) => { const z = ev.target.closest('.dropzone'); if (z) z.classList.remove('over'); });
viewEl.addEventListener('drop', (ev) => {
  const z = ev.target.closest('.dropzone');
  if (!z) return;
  ev.preventDefault();
  z.classList.remove('over');
  if (ev.dataTransfer.files[0]) openBackupPreview(ev.dataTransfer.files[0]);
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
    breakStart: f.breakStart.value,
    dailyTarget: Number(f.dailyTarget.value) || DEFAULT_SETTINGS.dailyTarget,
    hourlyWage: parseWon(f.hourlyWage.value) || 0,
    warrantyMonths: Math.max(1, Number(f.warrantyMonths.value) || DEFAULT_SETTINGS.warrantyMonths),
    repairWarrantyMonths: Math.max(1, Number(f.repairWarrantyMonths.value) || DEFAULT_SETTINGS.repairWarrantyMonths),
  };
  saveSettings();
  toast('설정을 저장했어요');
});

/* =========================================================
 * QR 스캔 (제품에 붙은 시리얼 QR → 입력칸 자동 입력)
 * ========================================================= */
const qrSheet = document.createElement('dialog');
qrSheet.className = 'qr';
qrSheet.innerHTML = `
  <div class="qr-card">
    <div class="qr-head"><b>▦ QR 스캔</b><button type="button" class="icon-btn" data-qr-close aria-label="닫기">✕</button></div>
    <div class="qr-stage"><video playsinline muted></video><span class="qr-frame"></span></div>
    <p class="qr-msg">QR을 네모 안에 맞춰 주세요</p>
    <div class="qr-pick" hidden></div>
    <div class="qr-actions">
      <label class="btn btn-ghost">📸 사진으로 읽기<input type="file" accept="image/*" capture="environment" hidden /></label>
      <button type="button" class="btn btn-ghost" data-qr-close>닫기</button>
    </div>
  </div>`;
document.body.appendChild(qrSheet);
const qrVideo = qrSheet.querySelector('video');
const qrMsg = qrSheet.querySelector('.qr-msg');
const qrPick = qrSheet.querySelector('.qr-pick');
let qrStream = null, qrTimer = null, qrTarget = null, qrBusy = false;
const qrCanvas = document.createElement('canvas');
const qrCtx = qrCanvas.getContext('2d', { willReadFrequently: true });

let jsQRReady = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve();
  if (!jsQRReady) {
    jsQRReady = new Promise((ok, fail) => {
      const sc = document.createElement('script');
      sc.src = 'vendor/jsQR.min.js';
      sc.onload = ok; sc.onerror = () => { jsQRReady = null; fail(new Error('jsQR')); };
      document.head.appendChild(sc);
    });
  }
  return jsQRReady;
}
let qrDetector;
try { if ('BarcodeDetector' in window) qrDetector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { qrDetector = null; }

/** 이미지/영상 한 장에서 QR 글자 읽기 */
async function decodeQR(src, w, h) {
  if (qrDetector) {
    try { const r = await qrDetector.detect(src); if (r[0]?.rawValue) return r[0].rawValue; } catch { /* jsQR로 */ }
  }
  await loadJsQR();
  const scale = Math.min(1, 1000 / Math.max(w, h));
  qrCanvas.width = Math.round(w * scale); qrCanvas.height = Math.round(h * scale);
  qrCtx.drawImage(src, 0, 0, qrCanvas.width, qrCanvas.height);
  const img = qrCtx.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
  const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  return r?.data || '';
}

/** QR 내용에서 시리얼 후보 고르기 (주소·여러 줄·"S/N:" 표기 처리) */
function serialCandidates(raw) {
  const text = String(raw || '').trim();
  const out = [];
  const add = (v) => { v = String(v || '').trim().replace(/^[:=#\s]+/, ''); if (v && v.length <= 64 && !out.includes(v)) out.push(v); };
  if (/^https?:\/\//i.test(text)) try {
    const u = new URL(text);
    for (const [k, v] of u.searchParams) if (/^(sn|s\/n|serial|serialno|serial_no|serialnumber|sno|id)$/i.test(k)) add(v);
    add(u.pathname.split('/').filter(Boolean).pop());
  } catch { /* 주소가 아님 */ }
  const lab = text.match(/(?:S\/?N|SERIAL(?:\s*NO\.?)?|시리얼)\s*[:=#]?\s*([A-Za-z0-9\-_.]+)/i);
  if (lab) add(lab[1]);
  text.split(/[\r\n;,|]+/).map((x) => x.trim()).filter(Boolean).forEach((line) => {
    const m = line.match(/^[^:=]{1,20}[:=]\s*(.+)$/);
    add(m ? m[1] : line);
  });
  text.split(/[\s,;|]+|\s\/\s/).map((x) => x.trim()).filter((x) => cleanSerial(x)).forEach(add);
  if (!out.length) add(text);
  return [...out.filter(cleanSerial), ...out.filter((v) => !cleanSerial(v))].slice(0, 8);
}
function cleanSerial(v) { return /^[A-Za-z0-9][A-Za-z0-9\-_.]{2,40}$/.test(v); }

function qrFill(value) {
  if (!qrTarget || !value) return;
  qrTarget.value = value;
  qrTarget.dispatchEvent(new Event('input', { bubbles: true }));
  qrTarget.dispatchEvent(new Event('change', { bubbles: true }));
  navigator.vibrate?.(60);
  closeQR();
  toast(`QR 입력: ${value}`);
}
function qrHandle(raw) {
  const c = serialCandidates(raw);
  const text = String(raw).trim();
  if (c.length === 1 && cleanSerial(c[0]) && c[0] === text) { qrFill(c[0]); return; }
  // "S/N: ..." 처럼 시리얼이라고 적혀 있으면 바로 입력
  const lab = text.match(/(?:^|[\s,;|?&])(?:S\/?N|SERIAL(?:\s*NO\.?)?|SERIAL_?NUMBER|시리얼)\s*[:=#]\s*([A-Za-z0-9\-_.]+)/i);
  if (lab && cleanSerial(lab[1])) { qrFill(lab[1]); return; }
  // 내용이 길거나 여러 값 → 고르게 하기
  stopQRCamera();
  qrMsg.innerHTML = `읽은 내용: <code>${escapeHTML(String(raw).slice(0, 200))}</code><br>입력할 값을 눌러 주세요`;
  qrPick.hidden = false;
  qrPick.innerHTML = c.map((v) => `<button type="button" class="btn ${cleanSerial(v) ? 'btn-primary' : 'btn-ghost'}" data-qr-use="${escapeHTML(v)}">${escapeHTML(v)}</button>`).join('')
    + '<button type="button" class="btn btn-ghost" data-qr-again>↺ 다시 스캔</button>';
}
function stopQRCamera() {
  clearTimeout(qrTimer); qrTimer = null;
  qrStream?.getTracks().forEach((t) => t.stop());
  qrStream = null; qrVideo.srcObject = null;
  qrSheet.classList.remove('live');
}
function closeQR() { stopQRCamera(); if (qrSheet.open) qrSheet.close(); }
async function startQRCamera() {
  qrPick.hidden = true; qrPick.innerHTML = '';
  qrMsg.textContent = '카메라를 여는 중…';
  if (!navigator.mediaDevices?.getUserMedia) { qrMsg.textContent = '이 브라우저는 카메라를 바로 쓸 수 없어요. 📸 사진으로 읽기를 눌러 주세요.'; return; }
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    qrMsg.textContent = e?.name === 'NotAllowedError' ? '카메라 권한이 꺼져 있어요. 설정에서 허용하거나 📸 사진으로 읽기를 써 주세요.' : '카메라를 열 수 없어요. 📸 사진으로 읽기를 써 주세요.';
    return;
  }
  if (!qrSheet.open) { stopQRCamera(); return; }
  qrVideo.srcObject = qrStream;
  try { await qrVideo.play(); } catch { /* 자동재생 제한 */ }
  qrSheet.classList.add('live');
  qrMsg.textContent = 'QR을 네모 안에 맞춰 주세요';
  loadJsQR().catch(() => {});
  const tick = async () => {
    if (!qrStream) return;
    if (!qrBusy && qrVideo.readyState >= 2 && qrVideo.videoWidth) {
      qrBusy = true;
      let txt = '';
      try { txt = await decodeQR(qrVideo, qrVideo.videoWidth, qrVideo.videoHeight); } catch { /* 다음 프레임 */ }
      qrBusy = false;
      if (txt && qrStream) { qrHandle(txt); return; }
    }
    qrTimer = setTimeout(tick, 180);
  };
  tick();
}
function openQR(input) {
  qrTarget = input;
  qrSheet.showModal();
  startQRCamera();
}
qrSheet.addEventListener('click', async (ev) => {
  const t = ev.target;
  if (t === qrSheet || t.closest('[data-qr-close]')) { closeQR(); return; }
  const use = t.closest('[data-qr-use]');
  if (use) { qrFill(use.dataset.qrUse); return; }
  if (t.closest('[data-qr-again]')) startQRCamera();
});
qrSheet.addEventListener('close', stopQRCamera);
qrSheet.querySelector('input[type=file]').addEventListener('change', async (ev) => {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  stopQRCamera();
  qrMsg.textContent = '사진에서 QR을 찾는 중…';
  try {
    const bmp = await createImageBitmap(file);
    const txt = await decodeQR(bmp, bmp.width, bmp.height);
    if (txt) qrHandle(txt);
    else { qrMsg.textContent = 'QR을 찾지 못했어요. 가까이, 흔들리지 않게 다시 찍어 주세요.'; qrPick.hidden = false; qrPick.innerHTML = '<button type="button" class="btn btn-ghost" data-qr-again>↺ 카메라로 다시 스캔</button>'; }
  } catch { qrMsg.textContent = '사진을 읽지 못했어요.'; }
});
siteForm.addEventListener('click', (ev) => {
  const c = ev.target.closest('[data-usimexp-clear]');
  if (!c) return;
  ev.preventDefault();
  syncDraftFromForm();
  siteDraft.devices[Number(c.dataset.usimexpClear)].usimExp = '';
  rerenderDevices(false);
});
siteForm.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-qr]');
  if (!b) return;
  ev.preventDefault();
  const inp = b.closest('.field').querySelector(`input[data-dev="${b.dataset.qr}"]`);
  if (inp) openQR(inp);
});

function anyDialogOpen() { return !!document.querySelector('dialog[open]'); }

// 근무 중일 때 홈의 경과 시간 갱신
setInterval(() => {
  const e = state.entries[todayKey()];
  if (['home', 'attend'].includes(state.view) && e?.start && !e?.end && !anyDialogOpen()) render();
  else updateTopClock();
}, 60 * 1000);

// 앱을 내리거나 화면이 꺼질 때 작성 중인 내용을 바로 임시 저장
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { saveRecDraft(); saveEntryDraft(); return; }
  if (!anyDialogOpen()) render();
});
window.addEventListener('pagehide', () => { saveRecDraft(); saveEntryDraft(); });

/* =========================================================
 * 입력 도우미: 연락처 하이픈 자동, 날짜 숫자 입력(260101 → 2026.01.01) + 달력
 * ========================================================= */
function formatPhone(v) {
  const d = String(v).replace(/\D/g, '').slice(0, 11);
  if (!d) return '';
  if (/^(15|16|18)\d{2}/.test(d) && d.length <= 8) return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d; // 1588-0000
  if (d.startsWith('02')) {
    if (d.length <= 2) return d;
    if (d.length <= 5) return `${d.slice(0, 2)}-${d.slice(2)}`;
    if (d.length <= 9) return `${d.slice(0, 2)}-${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
    return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`;
  }
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(-4)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (!(el instanceof HTMLInputElement) || el.type !== 'tel' || ev.isComposing) return;
  const atEnd = el.selectionStart === el.value.length;
  const f = formatPhone(el.value);
  if (f !== el.value) {
    el.value = f;
    if (atEnd) el.setSelectionRange(f.length, f.length);
  }
}, true);

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
function dotDate(k) { return k ? k.replaceAll('-', '.') : ''; }
/** 260101 / 20260101 / 2026.1.1 → '2026-01-01' (잘못된 날짜면 null) */
function parseDateText(t) {
  const str = String(t).trim();
  let y, m, d;
  const parts = str.split(/[.\-/\s]+/).filter(Boolean);
  if (parts.length === 3) [y, m, d] = parts.map(Number);
  else {
    const n = str.replace(/\D/g, '');
    if (n.length === 6) { y = +n.slice(0, 2); m = +n.slice(2, 4); d = +n.slice(4, 6); }
    else if (n.length === 8) { y = +n.slice(0, 4); m = +n.slice(4, 6); d = +n.slice(6, 8); }
    else return null;
  }
  if (y < 100) y += 2000;
  const dt = new Date(y, m - 1, d);
  if (!(y >= 1990 && y <= 2100) || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return toKey(dt);
}
function enhanceDate(inp) {
  if (inp.dataset.enh) return;
  inp.dataset.enh = '1';
  const wrap = document.createElement('span');
  wrap.className = 'date-wrap';
  const txt = document.createElement('input');
  Object.assign(txt, { type: 'text', inputMode: 'numeric', className: 'date-text', placeholder: '260101', autocomplete: 'off', enterKeyHint: 'next' });
  txt.required = inp.required;
  inp.required = false;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'date-btn';
  btn.textContent = '📅';
  btn.setAttribute('aria-label', '달력에서 고르기');
  inp.parentNode.insertBefore(wrap, inp);
  wrap.append(txt, btn, inp);
  inp.classList.add('date-native');
  inp.tabIndex = -1;
  Object.defineProperty(inp, 'value', {
    configurable: true,
    get() { return nativeValue.get.call(this); },
    set(v) { nativeValue.set.call(this, v); txt.value = dotDate(nativeValue.get.call(this)); },
  });
  txt.value = dotDate(inp.value);
  const commit = (k) => {
    if (inp.value === k) { txt.value = dotDate(k); return; }
    inp.value = k;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // 누르면 칸을 비워서 바로 숫자 입력 (아무것도 안 쓰고 나가면 원래 날짜로 되돌림)
  let before = '';
  txt.addEventListener('focus', () => {
    before = inp.value;
    txt.placeholder = before ? dotDate(before) : '260101';
    txt.value = '';
  });
  txt.addEventListener('input', () => {
    const n = txt.value.replace(/\D/g, '');
    if ((n.length === 6 && !/[.\-/]/.test(txt.value)) || n.length === 8) {
      const k = parseDateText(txt.value);
      if (k) commit(k);
    }
  });
  txt.addEventListener('blur', () => {
    const v = txt.value.trim();
    txt.placeholder = '260101';
    if (!v) { txt.value = dotDate(inp.value); return; }
    const k = parseDateText(v);
    if (k) commit(k);
    else { txt.value = dotDate(inp.value); toast('날짜는 260101 처럼 6자리 숫자로 입력하세요'); }
  });
  txt.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); txt.blur(); } });
  // 달력 아이콘: 진짜 날짜 칸이 아이콘 위에 투명하게 겹쳐 있어서 누르면 달력이 열림
  // 📅: 주말 색이 구분되는 앱 전용 달력
  btn.addEventListener('click', () => {
    if (txt.disabled) return;
    const fld = inp.closest('.field');
    const label = (fld?.querySelector('.field-head > i') || fld?.querySelector('span'))?.textContent.replace(/[*]/g, '').trim() || '날짜';
    openDatePicker(inp.value, label, (k) => commit(k));
  });
  inp.addEventListener('input', () => { txt.value = dotDate(inp.value); });
  inp.addEventListener('change', () => { txt.value = dotDate(inp.value); });
  if (inp.disabled) txt.disabled = true;
}
/* ---------- 달력 팝업 (토·일 색 구분) ---------- */
const datePicker = document.createElement('dialog');
datePicker.className = 'dp';
document.body.append(datePicker);
let dp = { month: null, value: '', label: '', onPick: null };
function openDatePicker(value, label, onPick) {
  const base = value ? fromKey(value) : new Date();
  dp = { month: new Date(base.getFullYear(), base.getMonth(), 1), value, label, onPick };
  renderDatePicker();
  datePicker.showModal();
}
function renderDatePicker() {
  const m = dp.month;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const tKey = todayKey();
  let cells = DOW.map((d, i) => `<span class="dp-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</span>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = toKey(d);
    const cls = ['dp-day'];
    if (d.getMonth() !== m.getMonth()) cls.push('other');
    if (d.getDay() === 0) cls.push('sun');
    if (d.getDay() === 6) cls.push('sat');
    if (k === tKey) cls.push('today');
    if (k === dp.value) cls.push('sel');
    const hol = holidayOf(k);
    if (hol) cls.push('holiday');
    cells += `<button type="button" class="${cls.join(' ')}" data-dp-pick="${k}" ${hol ? `title="${escapeHTML(hol.name)}"` : ''}>${d.getDate()}${hol ? '<i></i>' : ''}</button>`;
  }
  datePicker.innerHTML = `
    <div class="dp-card">
      <div class="dp-label">${escapeHTML(dp.label)}${dp.value ? ` · <b>${dotDate(dp.value)}</b>` : ''}</div>
      <div class="dp-head">
        <button type="button" class="icon-btn" data-dp-nav="-1" aria-label="이전 달">‹</button>
        <b>${m.getFullYear()}년 ${m.getMonth() + 1}월</b>
        <button type="button" class="icon-btn" data-dp-nav="1" aria-label="다음 달">›</button>
      </div>
      <div class="dp-grid">${cells}</div>
      <div class="dp-foot">
        <button type="button" class="btn btn-ghost" data-dp-clear>지우기</button>
        <button type="button" class="btn btn-ghost" data-dp-pick="${tKey}">오늘</button>
        <button type="button" class="btn btn-primary" data-dp-close>닫기</button>
      </div>
    </div>`;
}
datePicker.addEventListener('click', (ev) => {
  if (ev.target === datePicker) { datePicker.close(); return; }
  const nav = ev.target.closest('[data-dp-nav]');
  if (nav) { dp.month = new Date(dp.month.getFullYear(), dp.month.getMonth() + Number(nav.dataset.dpNav), 1); renderDatePicker(); return; }
  const pick = ev.target.closest('[data-dp-pick]');
  if (pick) { datePicker.close(); dp.onPick?.(pick.dataset.dpPick); return; }
  if (ev.target.closest('[data-dp-clear]')) { datePicker.close(); dp.onPick?.(''); return; }
  if (ev.target.closest('[data-dp-close]')) datePicker.close();
});
// 손가락으로 좌우로 밀어서 달 넘기기
let dpTouchX = null;
datePicker.addEventListener('touchstart', (ev) => { dpTouchX = ev.touches[0].clientX; }, { passive: true });
datePicker.addEventListener('touchend', (ev) => {
  if (dpTouchX == null) return;
  const dx = ev.changedTouches[0].clientX - dpTouchX;
  dpTouchX = null;
  if (Math.abs(dx) > 50) { dp.month = new Date(dp.month.getFullYear(), dp.month.getMonth() + (dx < 0 ? 1 : -1), 1); renderDatePicker(); }
});

function enhanceDates(root = document) { root.querySelectorAll('input[type=date]:not([data-enh])').forEach(enhanceDate); }
new MutationObserver(() => enhanceDates()).observe(document.body, { childList: true, subtree: true });
enhanceDates();

migrateProdBiz();
render();

/* ---------- 안드로이드 뒤로가기: 창 닫기 → 이전 화면 → 홈 → (두 번 누르면) 종료 ---------- */
const dialogOrder = [];
const origShowModal = HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.showModal = function (...a) {
  const i = dialogOrder.indexOf(this); if (i >= 0) dialogOrder.splice(i, 1);
  dialogOrder.push(this);
  return origShowModal.apply(this, a);
};
function topDialog() {
  for (let i = dialogOrder.length - 1; i >= 0; i--) if (dialogOrder[i].open) return dialogOrder[i];
  return [...document.querySelectorAll('dialog[open]')].at(-1) || null;
}
/** 뒤로가기 한 번 처리. 처리했으면 true (false면 홈에서 더 갈 곳 없음) */
function handleBack() {
  const d = topDialog();
  if (d) {
    // 열린 목록(자동완성 등)이 있으면 그것부터
    const combo = d.querySelector('.combo-list:not([hidden])');
    if (combo && typeof closeCombos === 'function') { closeCombos(); return true; }
    const ev = new Event('cancel', { cancelable: true });
    d.dispatchEvent(ev);
    if (!ev.defaultPrevented && d.open) d.close();
    return true;
  }
  if (navStack.length) {
    const p = navStack.pop();
    navPopping = true;
    try { if (p.siteKey !== undefined) state.siteKey = p.siteKey; go(p.view); } finally { navPopping = false; }
    return true;
  }
  if (state.view !== 'home') { go('home'); return true; }
  return false;
}
let backGuardByGesture = false;
/* 종료 확인: <dialog>가 아닌 일반 창 (뒤로가기를 한 번 더 누르면 그대로 종료되게) */
const exitAsk = document.createElement('div');
exitAsk.className = 'exit-ask'; exitAsk.hidden = true;
exitAsk.innerHTML = `<div class="exit-box" role="alertdialog" aria-labelledby="exitTitle">
  <b id="exitTitle">앱을 종료할까요?</b>
  <p>뒤로 버튼을 한 번 더 눌러도 종료돼요.</p>
  <div class="exit-btns"><button type="button" class="btn btn-ghost" data-exit-no>취소</button><button type="button" class="btn btn-primary" data-exit-yes>종료</button></div>
</div>`;
document.body.appendChild(exitAsk);
function hideExitAsk() { exitAsk.hidden = true; }
exitAsk.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-exit-yes]')) {
    window.close(); // 설치된 앱이면 대부분 여기서 닫힘
    setTimeout(() => { hideExitAsk(); toast('뒤로 버튼을 한 번 더 누르면 종료돼요', 2500); }, 300);
    return;
  }
  if (ev.target.closest('[data-exit-no]') || ev.target === exitAsk) { hideExitAsk(); pushBackGuard(true); }
});
let exitJumping = false;
function pushBackGuard(byGesture) {
  history.pushState({ backGuard: Date.now(), depth: (history.state?.depth || 0) + 1 }, '');
  backGuardByGesture = byGesture;
}
window.addEventListener('popstate', () => {
  if (exitJumping) { if (!(history.state?.depth > 0)) exitJumping = false; return; } // 맨 처음 기록으로 이동 중
  if (!exitAsk.hidden) return;
  if (handleBack()) { pushBackGuard(false); return; }
  // 홈: 종료할지 물어봄. 기록을 다시 걸지 않으므로 뒤로가기를 한 번 더 누르면 종료
  exitAsk.hidden = false;
  // 쌓여 있는 기록을 건너뛰어 맨 처음으로 → 뒤로가기를 한 번 더 누르면 바로 종료
  const d = history.state?.depth || 0;
  if (d > 0) { exitJumping = true; history.go(-d); }
});
// 크롬은 사용자가 화면을 누르기 전에 만든 기록은 뒤로가기에서 건너뜀 → 누를 때 다시 걸어 둠
document.addEventListener('pointerdown', (ev) => {
  if (!exitAsk.hidden) return; // 종료 확인 창에서는 버튼이 직접 처리
  if (backGuardByGesture && history.state?.backGuard) return;
  pushBackGuard(true);
}, true);
if (!history.state?.backGuard) pushBackGuard(false);

/* ---------- 앱 아이콘 꾹 누르기 메뉴 (안드로이드 바로가기: manifest shortcuts) ---------- */
/** 자동화 앱이 넘겨준 시각(t) → { t, k(날짜) }.
 *  12시간제로 와도 지금보다 0~12시간 전인 쪽으로 맞춤. 자정을 넘겨 열렸으면 어제 날짜. 이상하면 지금 시각 */
function launchTime(raw) {
  const now = toMin(nowHM());
  const m = /^(\d{1,2})[:.](\d{1,2})$/.exec(String(raw || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return { t: nowHM(), k: todayKey() };
  const t = +m[1] * 60 + +m[2];
  let best = null;
  for (const c of [t, ...(t < 720 ? [t + 720] : [])]) {
    const ago = (now - c + 1440) % 1440; // 몇 분 전인지 (자정 넘김 포함)
    if (ago <= 720 && (!best || ago < best.ago)) best = { c, ago };
  }
  if (!best) return { t: nowHM(), k: todayKey() };
  return { t: fromMin(best.c), k: best.c > now ? addDaysKey(todayKey(), -1) : todayKey() };
}
const AUTO_SRC = { flex: '플렉스' };
function runLaunchAction(q = LAUNCH_QS) {
  if (!(q instanceof URLSearchParams)) q = LAUNCH_QS; // DOMContentLoaded에서 부를 때 (맨 처음에 읽어 둔 주소, 주소창에서는 이미 지움)
  const act = q.get('action');
  if (!act) return;
  const k = todayKey();
  const e = state.entries[k];
  const src = q.get('src');
  if (src && (act === 'clock-in' || act === 'clock-out')) {
    if (!AUTO_SRC[src]) { toast('알 수 없는 자동 출퇴근 주소라서 무시했어요'); return; } // 정해진 값(flex)만 받음
    const lt = launchTime(q.get('t'));
    autoClock(act, lt.t, src, lt.k);
    return;
  }
  if (act === 'clock-in') {
    go('attend');
    if (e?.start) { toast(e.end ? `오늘은 이미 ${e.start} ~ ${e.end} 기록이 있어요` : `이미 ${e.start}에 출근했어요`, 3000); return; }
    clockIn();
    navigator.vibrate?.(60);
  } else if (act === 'clock-out') {
    go('attend');
    if (!e?.start) { toast('오늘 출근 기록이 없어요. 먼저 출근을 눌러 주세요', 3000); return; }
    if (e.end && !confirm(`이미 ${e.end}에 퇴근 기록이 있어요.\n지금 시각(${nowHM()})으로 바꿀까요?`)) return;
    clockOut();
    navigator.vibrate?.(60);
  } else if (act === 'new-repair') openRecordEditor(null, 'repair');
  else if (act === 'write-today') openEditor(k);
  else if (act === 'letter') openLetter();
}
/** 플렉스 알림 → 자동화 앱(MacroDroid)이 열어 줄 때: 묻지 않고 기록 */
function autoClock(act, t, src, k = todayKey(), quiet = false) {
  const e = state.entries[k];
  const name = AUTO_SRC[src];
  if (!quiet) go('attend');
  const log = (result) => {
    state.settings.lastAuto = { act, t, k, src, at: Date.now(), result };
    state.settings.autoLog = [{ act, t, k, at: Date.now(), result }, ...(state.settings.autoLog || [])].slice(0, 10);
    saveSettings();
  };
  if (act === 'clock-in') {
    if (e?.start) { log('이미 출근 기록 있음'); toast(`📲 ${name} 출근 알림 · 이미 ${e.start}에 출근 기록이 있어요`, 3500); return; }
    log('출근 기록');
    clockIn(t, { auto: src, startBy: src }, k);
    toast(`📲 ${name} 알림으로 ${k === todayKey() ? '' : fmtMD(k) + ' '}${t} 출근 기록`, 3500);
  } else {
    // 출근 30분 전 ~ 출근 30분 뒤 사이에 온 퇴근 알림은 잘못 온 것으로 보고 무시 (매크로 문구가 출근 알림에도 걸리는 경우)
    if (e?.start && !e.end && toMin(t) - toMin(e.start) < 30) {
      log('무시: 출근 직후');
      toast(`📲 출근(${e.start}) 직후에 퇴근 알림이 와서 무시했어요 · MacroDroid 퇴근 매크로 문구를 확인해 주세요`, 5000);
      return;
    }
    log('퇴근 기록');
    if (!e?.start) {
      upsertEntry(k, { end: t, auto: src, endBy: src });
      render();
      if (!quiet) openAttDay(k);
      toast(`📲 ${t} 퇴근 기록 · 출근 기록이 없어서 출근 시간을 넣어 주세요`, 4000);
      return;
    }
    const before = e.end;
    clockOut(t, { auto: src, endBy: src }, k);
    toast(before ? `📲 ${name} 알림 · 퇴근 시간을 ${before} → ${t}로 바꿨어요` : `📲 ${name} 알림으로 ${k === todayKey() ? '' : fmtMD(k) + ' '}${t} 퇴근 기록 · 수고했어요!`, 3500);
  }
  if (!quiet) navigator.vibrate?.(60);
}
seedKrHolidays();
// 다른 스크립트(attend.js 등)까지 다 읽은 뒤에 실행
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', runLaunchAction); else runLaunchAction();

/* ---------- service worker ---------- */
// 새 버전이 올라오면 자동으로 받아서 새로고침 (앱을 껐다 켤 필요 없음)
// 안드로이드 앱(IS_APP)은 파일이 앱 안에 들어 있어서 service worker를 쓰지 않음
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !(typeof IS_APP !== 'undefined' && IS_APP)) {
  let swReg = null;
  let reloadPending = false;
  const hadController = !!navigator.serviceWorker.controller;
  const doReload = () => {
    if (anyDialogOpen()) { reloadPending = true; return; } // 작성 중이면 창을 닫은 뒤에
    reloadPending = false;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) doReload(); });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => { swReg = r; r.update().catch(() => {}); }).catch(() => {});
  });
  // 앱으로 돌아올 때마다 새 버전 확인 (안드로이드는 앱을 다시 열어도 새로 불러오지 않는 경우가 많음)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (reloadPending) { doReload(); return; }
    swReg?.update().catch(() => {});
  });
  document.addEventListener('close', () => { if (reloadPending) setTimeout(doReload, 300); }, true);
}
