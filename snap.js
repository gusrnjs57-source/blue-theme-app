'use strict';
/* =========================================================
 * 자동 복사본 — 실수로 지운 기록 되살리기
 * - 하루 한 번(그날 처음 앱을 열 때) 전체 기록을 앱 안(IndexedDB)에 복사해 둠 · 7일치
 * - 지우기·백업 불러오기·전체 삭제 직전에도 한 번 (최근 10개)
 * - 휴대폰 안에만 있어서 휴대폰을 잃어버리면 같이 없어짐 → 그건 백업 파일로
 * ========================================================= */
const SNAP_DB = 'worklog-snap';
const SNAP_DAILY_KEEP = 7;
const SNAP_BEFORE_KEEP = 10;
let snapDbP = null;
function snapDb() {
  if (!snapDbP) {
    snapDbP = new Promise((res, rej) => {
      if (!window.indexedDB) { rej(new Error('no idb')); return; }
      const r = indexedDB.open(SNAP_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('snaps', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    snapDbP.catch(() => { snapDbP = null; });
  }
  return snapDbP;
}
function snapReq(mode, fn) {
  return snapDb().then((db) => new Promise((res, rej) => {
    const tx = db.transaction('snaps', mode);
    const out = fn(tx.objectStore('snaps'));
    tx.oncomplete = () => res(out?.result);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  }));
}
function snapCounts(d) {
  return {
    entries: Object.values(d.entries || {}).filter((e) => e.start || e.end || e.done || e.plan || e.note || e.type).length,
    repair: (d.sites || []).filter((s) => (s.kind || 'repair') === 'repair').length,
    production: (d.sites || []).filter((s) => s.kind === 'production').length,
    contacts: (d.contacts || []).length,
    field: (d.field?.events || []).length,
  };
}
/** 복사본 목록 (최근 것 먼저, 내용 빼고) */
function snapList() {
  return snapReq('readonly', (st) => st.getAll())
    .then((all) => (all || []).map(({ data, ...rest }) => rest).sort((a, b) => b.at - a.at))
    .catch(() => []);
}
function snapGet(id) { return snapReq('readonly', (st) => st.get(id)); }
let snapDailyBusy = false;
/**
 * kind 'daily': 오늘 복사본이 없을 때만 / 'before': 지우기 직전 (label에 무엇을 하기 전인지)
 * 지금 상태는 부르는 순간 바로 글자로 떠 둠 (뒤에서 기록이 바뀌어도 그 전 상태가 남게)
 */
function snapTake(kind = 'daily', label = '') {
  const has = state.sites.length || Object.keys(state.entries).length || state.contacts.length;
  if (!has) return Promise.resolve(false);
  const text = JSON.stringify(backupData());
  const day = todayKey();
  const go = () => snapList().then((list) => {
    if (kind === 'daily' && list.some((x) => x.kind === 'daily' && x.day === day)) return false;
    const data = JSON.parse(text);
    const rec = { id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, label, day, at: Date.now(), counts: snapCounts(data), data };
    const same = list.filter((x) => x.kind === kind);
    const keep = kind === 'daily' ? SNAP_DAILY_KEEP : SNAP_BEFORE_KEEP;
    const drop = kind === 'daily'
      ? [...new Set(same.map((x) => x.day))].slice(keep - 1).flatMap((d) => same.filter((x) => x.day === d))
      : same.slice(keep - 1);
    return snapReq('readwrite', (st) => { st.put(rec); drop.forEach((x) => st.delete(x.id)); }).then(() => true);
  }).catch(() => false);
  if (kind !== 'daily') return go().then((ok) => { if (ok && state.view === 'settings') fillSnapCard(); return ok; });
  if (snapDailyBusy) return Promise.resolve(false);
  snapDailyBusy = true;
  return go().finally(() => { snapDailyBusy = false; });
}
function snapWhen(x) {
  const d = new Date(x.at);
  return `${fmtDateKo(toKey(d))} ${nowHM(d)}`;
}
function snapRowHTML(x) {
  const c = x.counts || {};
  const what = [c.entries && `일지 ${c.entries}`, c.repair && `수리 ${c.repair}`, c.production && `생산 ${c.production}`, c.contacts && `거래처 ${c.contacts}`].filter(Boolean).join(' · ');
  return `<div class="snap-row">
    <span><b>${x.kind === 'daily' ? '🌅 그날 처음 열었을 때' : `✂️ ${escapeHTML(x.label || '지우기 전')}`}</b><small>${snapWhen(x)}${what ? ` · ${what}` : ''}</small></span>
    <button type="button" class="btn btn-ghost" data-snap-open="${escapeHTML(x.id)}">보기</button>
  </div>`;
}
function snapCardHTML() {
  setTimeout(fillSnapCard, 0);
  return `<h3>🕘 자동 복사본 (실수 되돌리기)</h3><div class="snap-list"><p class="hint" style="margin:0">불러오는 중…</p></div>`;
}
function fillSnapCard() {
  const card = document.getElementById('snapCard');
  if (!card) return;
  snapList().then((list) => {
    const box = card.querySelector('.snap-list');
    if (!box) return;
    box.innerHTML = `<p class="hint" style="margin:0 0 8px">매일 처음 앱을 열 때, 그리고 무언가를 지우기 직전에 전체 기록을 이 휴대폰 안에 자동으로 복사해 둬요. 실수로 지운 게 있으면 <b>보기</b>를 눌러 되살리세요.</p>
      ${list.length ? list.map(snapRowHTML).join('') : '<p class="hint" style="margin:0">아직 복사본이 없어요. 내일 앱을 열면 첫 복사본이 생겨요.</p>'}
      <p class="hint" style="margin:8px 0 0">하루 복사본 ${SNAP_DAILY_KEEP}일치 · 지우기 전 복사본 최근 ${SNAP_BEFORE_KEEP}개까지 남겨요. 휴대폰 안에만 있어서, 휴대폰을 바꿀 때는 위의 백업 파일을 써 주세요.</p>`;
  });
}
viewEl.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-snap-open]');
  if (!b) return;
  snapGet(b.dataset.snapOpen).then((x) => {
    if (!x) { toast('복사본을 찾지 못했어요'); fillSnapCard(); return; }
    previewBackupData({ ...x.data, exportedAt: new Date(x.at).toISOString() }, x.kind === 'daily' ? `🌅 ${fmtDateKo(x.day)} 처음 열었을 때` : `✂️ ${x.label || '지우기 전'}`, x.id);
  }).catch(() => toast('복사본을 열지 못했어요'));
});
/* 그날 처음 열 때 (켜 둔 채 날짜가 바뀌어도 다시 볼 때) 한 번 */
setTimeout(() => snapTake('daily'), 1500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') snapTake('daily'); });
