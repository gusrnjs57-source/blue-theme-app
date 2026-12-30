'use strict';
/* =========================================================
 * 안드로이드 앱(Capacitor)에서만 쓰는 연결 — 웹(크롬)에서는 아무것도 안 함
 * 맨 먼저 읽힘 (app.js보다 앞). 앱 함수 바꿔 끼우기는 다른 스크립트를 다 읽은 뒤(DOMContentLoaded)
 *  - 파일 저장: 내 파일 › 다운로드 › 업무일지 폴더
 *  - 공유: 휴대폰 공유 창 (견적서 PDF·출고 안내·보고서·백업)
 *  - 말로 쓰기: 안드로이드 음성 인식
 *  - 휴대폰 알림: 앱이 꺼져 있어도 정해진 시각에 (일지·퇴근·무상기간·연차)
 * ========================================================= */
const IS_APP = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const NP = IS_APP ? (window.Capacitor.Plugins || {}) : {};

/* ---------- 말로 쓰기: 웹 음성 인식과 같은 모양으로 감싸기 (voice.js가 그대로 씀) ---------- */
if (IS_APP && NP.SpeechRecognition) {
  window.SpeechRecognition = class AppSpeech {
    constructor() { this.lang = 'ko-KR'; this._last = ''; this._subs = []; this._ended = false; }
    async start() {
      const SR = NP.SpeechRecognition;
      try {
        const av = await SR.available();
        if (!av?.available) { this.onerror?.({ error: 'service-not-allowed' }); this._end(); return; }
        let p = await SR.checkPermissions();
        if (p.speechRecognition !== 'granted') p = await SR.requestPermissions();
        if (p.speechRecognition !== 'granted') { this.onerror?.({ error: 'not-allowed' }); this._end(); return; }
        this._subs.push(await SR.addListener('partialResults', (d) => {
          const t = (d?.matches || [])[0] || '';
          if (!t) return;
          this._last = t;
          this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: false })] });
        }));
        this._subs.push(await SR.addListener('listeningState', (d) => { if (d?.status === 'stopped') this._finish(); }));
        await SR.start({ language: this.lang, partialResults: true, popup: false, maxResults: 1 });
      } catch (e) {
        console.warn('speech', e);
        this.onerror?.({ error: /permission/i.test(e?.message || '') ? 'not-allowed' : 'aborted' });
        this._finish();
      }
    }
    async stop() { try { await NP.SpeechRecognition.stop(); } catch { /* 이미 멈춤 */ } this._finish(); }
    _finish() {
      if (this._ended) return;
      if (this._last) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: this._last }], { isFinal: true })] });
      this._end();
    }
    _end() {
      if (this._ended) return;
      this._ended = true;
      this._subs.forEach((s) => { try { s.remove(); } catch { /* */ } });
      this.onend?.();
    }
  };
}

/* ---------- 파일 저장 · 공유 ---------- */
function blobToB64(blob) {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
}
function appFileName(name) { return String(name || 'file').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').trim(); }
async function appShareFiles(files = [], { text, title } = {}) {
  const uris = [];
  for (const f of files) {
    const r = await NP.Filesystem.writeFile({ path: `share/${appFileName(f.name)}`, data: await blobToB64(f), directory: 'CACHE', recursive: true });
    uris.push(r.uri);
  }
  try {
    await NP.Share.share({ title: title || '', text: text || undefined, files: uris.length ? uris : undefined, dialogTitle: title || '보내기' });
  } catch (e) {
    if (/cancel/i.test(e?.message || '')) { const er = new Error('취소'); er.name = 'AbortError'; throw er; }
    throw e;
  }
}
async function appSaveFile(blob, name) {
  const file = appFileName(name);
  try {
    // 내 파일 › 다운로드 › 업무일지 (SaveFilePlugin, 안드로이드 표준 저장 방식)
    const r = await NP.SaveFile.save({ name: file, data: await blobToB64(blob), mime: blob.type || 'application/octet-stream' });
    toast(`📥 저장했어요 · 내 파일 › 다운로드 › 업무일지 › ${r?.name || file}`, 4000);
  } catch (e) {
    console.warn('save', e);
    // 저장이 안 되면 공유 창으로 (드라이브·내 파일에 저장 고르기)
    try { await appShareFiles([new File([blob], file, { type: blob.type || 'application/octet-stream' })], { title: file }); } catch (e2) { if (e2?.name !== 'AbortError') alert(`파일을 저장하지 못했어요.\n${e2?.message || e2}`); }
  }
}
if (IS_APP && NP.Share && NP.Filesystem) {
  Object.defineProperty(navigator, 'share', { configurable: true, value: (d = {}) => appShareFiles(d.files || [], d) });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
}

/* ---------- 휴대폰 알림 (앱이 꺼져 있어도) ---------- */
const APP_NOTI = [
  { id: 'nolog', label: '📒 일지 안 쓴 날', sub: '18:30 · 그날 일지가 비어 있으면 (주말·공휴일은 설정 › 업무일지에서)' },
  { id: 'noEnd', label: '⏰ 퇴근 기록 없음', sub: '21:00 · 출근만 있고 퇴근이 없으면' },
  { id: 'wend', label: '🛡️ 무상기간 끝나는 제품', sub: '09:00 · 제품 30일 · 수리 보증 7일 전' },
  { id: 'leave', label: '🌴 연차 없어지는 날', sub: '09:00 · 60일 · 30일 · 7일 전' },
  { id: 'backup', label: '💾 백업 안 한 지 오래됨', sub: '12:30 · 아래 백업 칸에서 고른 기간이 지나면' },
];
let appNotiPerm = null; // granted | denied | prompt
function appNotiOpt() { return { nolog: true, noEnd: true, wend: true, leave: true, backup: true, ...(state.settings.appNoti || {}) }; }
let appVersion = '';
function appNotiCardHTML() {
  if (!IS_APP) return '';
  return appNotiCardHTMLInner() + fenceCardHTML() + widgetCardHTML() + (typeof homeCardHTML === 'function' ? homeCardHTML() : '') + `<p class="hint app-ver">📱 업무일지 앱 ${escapeHTML(appVersion || '')} · 새 버전은 깃허브 Releases에서 받아요</p>`;
}
function appNotiCardHTMLInner() {
  if (!NP.LocalNotifications) return '';
  const o = appNotiOpt();
  return `<section class="card" id="appNotiCard">
    <h3>📱 휴대폰 알림</h3>
    <p class="hint" style="margin:0 0 10px">앱이 꺼져 있어도 정해진 시각에 휴대폰 알림으로 알려 드려요. 앱을 열 때마다 알림 시각을 다시 맞춰요.</p>
    ${appNotiPerm === 'granted' ? '' : `<button type="button" class="btn btn-primary btn-block" data-app-noti-perm>🔔 알림 허용하기</button><p class="hint">${appNotiPerm === 'denied' ? '알림이 꺼져 있어요. 휴대폰 설정 › 애플리케이션 › 업무일지 › 알림에서 켜 주세요.' : '처음 한 번 허용해 주세요.'}</p>`}
    ${NP.FlexBridge ? `<button type="button" class="card setting-link" data-go="attend" style="margin:0 0 10px"><span><b>📲 플렉스 자동 출퇴근</b><small>${flexState.enabled ? '✅ 앱이 플렉스 알림을 직접 읽고 있어요' : '앱이 플렉스 알림을 직접 읽게 하기 (MacroDroid 필요 없음)'}</small></span><i>›</i></button>` : ''}
    ${APP_NOTI.map((n) => `<label class="check-row switch-row"><input type="checkbox" data-app-noti="${n.id}" ${o[n.id] ? 'checked' : ''} /> <span>${n.label} <small class="muted">${n.sub}</small></span></label>`).join('')}
  </section>`;
}
function atTime(k, hm) { const d = fromKey(k); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); return d; }
/** 앞으로 보낼 알림 목록 (지금 기록 기준) */
function appNotiPlan(now = new Date()) {
  const o = appNotiOpt();
  const today = toKey(now);
  const out = [];
  const add = (at, title, body, action) => { if (at > now) out.push({ at, title, body, action }); };
  if (o.nolog) {
    for (let i = 0; i < 14; i++) {
      const k = addDaysKey(today, i), w = fromKey(k).getDay(), e = state.entries[k];
      if (skipLogRemind(k) || isLeave(e) || entryHasText(e)) continue;
      if ((w === 0 || w === 6 || holidayOf(k)) && !e?.start) continue; // 쉬는 날은 출근했을 때만
      add(atTime(k, '18:30'), '📒 오늘 일지를 아직 안 썼어요', i === 0 && e?.start ? `${fmtDateKo(k)} · 출근 ${e.start} · 한 일을 적어 두세요` : `${fmtDateKo(k)} · 한 일을 적어 두세요`, `entry:${k}`);
    }
  }
  if (o.noEnd) {
    const e = state.entries[today];
    if (e?.start && !e.end && !(flexState.enabled && e.startBy === 'flex')) add(atTime(today, '21:00'), '⏰ 퇴근 기록이 없어요', `오늘 ${e.start} 출근 · 퇴근 시간을 넣어 주세요`, 'attend');
  }
  if (o.wend && typeof warrantyFreeUnits === 'function') {
    const byDay = new Map();
    warrantyFreeUnits(today).filter((x) => x.notifyFrom > today && x.notifyFrom <= addDaysKey(today, 120))
      .forEach((x) => byDay.set(x.notifyFrom, [...(byDay.get(x.notifyFrom) || []), x]));
    byDay.forEach((xs, k) => {
      const sites = [...new Set(xs.map((x) => x.site))];
      add(atTime(k, '09:00'), `🛡️ 무상기간 끝나는 제품 ${xs.length}대`, `${sites.slice(0, 3).join(', ')}${sites.length > 3 ? ` 외 ${sites.length - 3}곳` : ''} · 유상 전환 안내해 보세요`, 'wend');
    });
  }
  if (o.leave) {
    const li = leaveInfo();
    if (li && li.years >= 1 && li.left > 0) [60, 30, 7].forEach((n) => add(atTime(addDaysKey(li.end, -n), '09:00'), `🌴 연차 ${li.left}일이 ${n}일 뒤에 없어져요`, `${fmtYMD(li.end)}까지 써 주세요`, 'calset'));
  }
  if (o.backup && typeof backupRemindDays === 'function' && backupRemindDays() && (state.sites.length || Object.keys(state.entries).length)) {
    // 기간이 지나는 날부터 하루 한 번 (백업하면 앱이 알림을 다시 맞춰서 멈춤) · 알림창에서 숨기면 그 뒤부터
    const every = backupRemindDays();
    const last = Number(localStorage.getItem(LAST_BACKUP_KEY) || 0);
    const snooze = Number(notiState().backupSnooze || 0);
    let from = last ? addDaysKey(toKey(new Date(last)), every) : today;
    if (snooze > now.getTime() && toKey(new Date(snooze)) > from) from = toKey(new Date(snooze));
    if (from < today) from = today;
    for (let i = 0; i < 7; i++) {
      const k = addDaysKey(from, i);
      const d = last ? daysBetween(toKey(new Date(last)), k) : null;
      add(atTime(k, '12:30'), d === null ? '💾 아직 백업한 적이 없어요' : `💾 백업한 지 ${d}일 지났어요`, '설정 › 백업 파일 저장에서 한 번 저장해 두세요', 'settings');
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 48);
}
let appNotiTimer = null, appNotiBusy = false, widgetTimer = null;
async function appReschedule() {
  if (!IS_APP || !NP.LocalNotifications || appNotiBusy) return;
  appNotiBusy = true;
  try {
    const LN = NP.LocalNotifications;
    appNotiPerm = (await LN.checkPermissions()).display;
    if (appNotiPerm !== 'granted') return;
    const pend = await LN.getPending();
    if (pend?.notifications?.length) await LN.cancel({ notifications: pend.notifications.map((n) => ({ id: n.id })) });
    const plan = appNotiPlan();
    if (plan.length) {
      await LN.schedule({ notifications: plan.map((n, i) => ({
        // isExactNotification:false → '알람 및 리마인더' 권한 화면이 갑자기 뜨지 않게 (몇 분 늦어도 괜찮은 알림)
        id: 1000 + i, title: n.title, body: n.body, schedule: { at: n.at, allowWhileIdle: true }, isExactNotification: false,
        smallIcon: 'ic_stat_notify', iconColor: '#3B9CFF', extra: { action: n.action },
      })) });
    }
  } catch (e) { console.warn('noti', e); } finally { appNotiBusy = false; }
}
function appRescheduleSoon(ms = 2000) { clearTimeout(appNotiTimer); appNotiTimer = setTimeout(appReschedule, ms); }
function runAppAction(a) {
  if (!a) return;
  if (a.startsWith('entry:')) openEditor(a.slice(6));
  else if (a === 'wend' && typeof openWarrantyEnding === 'function') openWarrantyEnding();
  else go(a);
}

/* ---------- 플렉스 알림 직접 읽기 (앱 2단계) ----------
 * 안드로이드가 플렉스 출근·퇴근 알림을 받으면 FlexListener(자바)가 휴대폰에 보관하고 "✅ 출근 기록했어요" 알림을 띄움.
 * 앱을 열 때(또는 켜 둔 동안 바로) 여기서 가져와 그 알림 시각으로 기록 → 다 반영하면 보관함에서 지움.
 */
let flexState = { enabled: null, log: [] };
let flexBusy = false;
async function flexRefresh() {
  if (!NP.FlexBridge) return;
  try {
    const was = flexState.enabled;
    flexState.enabled = !!(await NP.FlexBridge.isEnabled()).enabled;
    flexState.log = (await NP.FlexBridge.log()).events || [];
    if (was !== flexState.enabled) { if (state.view === 'attend') render(); else if (typeof updateBell === 'function') updateBell(); }
  } catch (e) { console.warn('flex', e); }
}
async function flexPull() {
  if (!NP.FlexBridge || flexBusy) return 0;
  flexBusy = true;
  try {
    const events = ((await NP.FlexBridge.pull()).events || []).sort((a, b) => a.t - b.t);
    if (!events.length) return 0;
    const seen = new Set(state.settings.flexSeen || []);
    let n = 0;
    for (const ev of events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      if (ev.act !== 'clock-in' && ev.act !== 'clock-out') continue;
      const d = new Date(Number(ev.t));
      autoClock(ev.act, nowHM(d), 'flex', toKey(d), true);
      n++;
    }
    state.settings.flexSeen = [...seen].slice(-80);
    saveSettings();
    await NP.FlexBridge.ack({ ids: events.map((e) => e.id) });
    if (n && !document.querySelector('dialog[open]')) render();
    return n;
  } catch (e) { console.warn('flex pull', e); return -1; } finally { flexBusy = false; }
}
/** 🔔 알림: 앱이 플렉스 알림을 못 읽는 상태면 알려 줌 (숨기면 그달에는 다시 안 뜸) */
function flexOffNotice() {
  if (!IS_APP || !NP.FlexBridge || flexState.enabled !== false) return null;
  return { id: 'flexoff', icon: '📲', title: '플렉스 자동 출퇴근이 꺼져 있어요', sub: '알림 접근을 허용해야 출근·퇴근이 저절로 기록돼요', go: 'attend', btn: '켜기', dismiss: 'flexoff', sig: todayKey().slice(0, 7) };
}

/* ---------- 자동 백업 파일 (앱) ----------
 * 일주일마다 앱을 열 때 다운로드 › 업무일지에 백업 파일을 조용히 저장. 앱을 지워도 파일은 남음.
 */
let autoBackupBusy = false;
async function appAutoBackup(force = false) {
  if (!IS_APP || !NP.SaveFile || autoBackupBusy || state.settings.autoBackup === false) return;
  if (!(state.sites.length || Object.keys(state.entries).length)) return;
  const last = Number(state.settings.autoBackupAt || 0);
  if (!force && Date.now() - last < 7 * 86400000) return;
  autoBackupBusy = true;
  try {
    const { text } = backupPayload();
    const name = `backup_auto_${fileStamp()}.json`;
    const r = await NP.SaveFile.save({ name, data: await blobToB64(new Blob([text], { type: 'application/json' })), mime: 'application/json' });
    state.settings.autoBackupAt = Date.now();
    saveSettings(); markBackedUp();
    toast(`💾 자동 백업 파일을 저장했어요 · 다운로드 › 업무일지 › ${r?.name || name}`, 4000);
    if (state.view === 'settings') render(); else if (typeof updateBell === 'function') updateBell();
  } catch (e) { console.warn('auto backup', e); } finally { autoBackupBusy = false; }
}
function autoBackupRowHTML() {
  if (!IS_APP || !NP.SaveFile) return '';
  const on = state.settings.autoBackup !== false, at = Number(state.settings.autoBackupAt || 0);
  return `<label class="check-row switch-row" style="margin-top:10px"><input type="checkbox" data-auto-backup ${on ? 'checked' : ''} /> <span>📱 일주일마다 백업 파일 자동 저장</span></label>
    <p class="hint" style="margin:6px 0 0">앱을 열 때 일주일이 지났으면 <b>내 파일 › 다운로드 › 업무일지</b>에 백업 파일(backup_auto_…)을 저장해요. 앱을 지워도 파일은 남아요.${at ? ` · 마지막 자동 저장 ${fmtDateTime(new Date(at))}` : ''}</p>`;
}

/** 출퇴근 화면의 '플렉스 자동 출퇴근' 칸 맨 위 (앱에서만) */
function flexCardHTML() {
  if (!IS_APP || !NP.FlexBridge) return '';
  const on = flexState.enabled;
  const fmt = (ev) => {
    const d = new Date(Number(ev.t)), when = `${fmtMD(toKey(d))} ${nowHM(d)}`;
    if (ev.act === 'other') return `${when} 기타 알림 · ${escapeHTML(ev.app || ev.pkg || '')} <small class="muted">“${escapeHTML(ev.text || '')}” (출퇴근 문구가 아니라서 기록 안 함)</small>`;
    return `${when} ${ev.act === 'clock-in' ? '출근' : '퇴근'} 알림 · ${escapeHTML(ev.app || ev.pkg || '')}${ev.flex ? '' : ' <b class="neg">(플렉스가 아니라서 무시)</b>'}`;
  };
  return `<div class="flex-direct ${on ? 'on' : ''}">
    <div class="fd-head"><b>📲 앱이 플렉스 알림을 직접 읽기</b><span class="fd-state">${on == null ? '확인 중…' : on ? '✅ 켜짐' : '⚪ 꺼짐'}</span></div>
    ${on ? `<p class="hint" style="margin:6px 0">플렉스 출근·퇴근 알림이 오면 앱이 <b>꺼져 있어도</b> 휴대폰이 바로 받아 두고 "⏰ 09:02 출근 기록했어요" 알림을 띄워요. 업무일지를 열면 그 시각으로 들어가요.<br>이제 <b>MacroDroid 매크로는 꺼도 돼요</b> (켜 둬도 두 번 찍히지는 않아요).</p>
      <div class="setting-row"><button type="button" class="btn btn-ghost" data-flex-pull>🔄 지금 가져오기</button><button type="button" class="btn btn-ghost" data-flex-appinfo>🔋 배터리 설정</button></div>`
    : `<p class="hint" style="margin:6px 0">한 번만 허용하면 MacroDroid 없이 앱이 플렉스 알림을 직접 읽어요. 알림 내용은 휴대폰 밖으로 나가지 않아요.</p>
      <ol class="ac-steps">
        <li><b>1</b><div><button type="button" class="btn btn-primary" data-flex-settings>알림 접근 허용하러 가기</button><br>열린 화면에서 <b>업무일지</b>를 켜고 <b>허용</b>을 누른 뒤 뒤로 오세요.</div></li>
        <li><b>2</b><div>스위치가 회색이라 안 켜지면 (직접 설치한 앱이라 막혀 있어요)<br><button type="button" class="btn btn-ghost" data-flex-appinfo>앱 정보 열기</button> → 오른쪽 위 <b>⋮</b> → <b>제한된 설정 허용</b> → 다시 1번</div></li>
        <li><b>3</b><div>앱 정보 › <b>배터리</b> › <b>제한 없음</b> (삼성 휴대폰이 앱을 재워서 알림을 놓치지 않게)</div></li>
      </ol>`}
    ${flexState.log.length ? `<div class="ac-log"><b>최근 읽은 출퇴근 알림</b>${flexState.log.slice(0, 10).map((ev) => `<span>${fmt(ev)}</span>`).join('')}</div>` : on ? '<p class="hint" style="margin:6px 0 0">아직 읽은 플렉스 알림이 없어요. 다음 출근 때 확인해 보세요.</p>' : ''}
  </div>`;
}

/* ---------- 현장 도착 알림 (앱 3단계) ----------
 * 위치를 저장한 현장을 안드로이드 지오펜스로 등록 → 앱이 꺼져 있어도 반경에 들어가면 "📍 ○○ 도착" 알림.
 * 알림에서 '방문 기록'을 누른 건 앱을 열 때 일지에 넣고, 안 누른 오늘 도착은 홈에 "현장에 계시네요"로 보여 줌.
 */
let fenceState = { fine: null, background: null, fences: 0 };
let fenceSig = '';
async function fenceSync(force = false) {
  if (!NP.SiteFence || typeof geoSites !== 'function') return;
  const list = geoSites().map((x) => ({ key: x.k, name: x.name, lat: x.geo.lat, lng: x.geo.lng, r: Math.max(150, Math.min(300, (x.geo.acc || 0) + 150)) }));
  const sig = JSON.stringify(list);
  try {
    if (force || sig !== fenceSig) { await NP.SiteFence.setFences({ fences: list }); fenceSig = sig; }
    fenceState = await NP.SiteFence.status();
  } catch (e) { console.warn('fence', e); }
}
async function fencePull() {
  if (!NP.SiteFence) return;
  try {
    const visits = (await NP.SiteFence.pull()).visits || [];
    if (!visits.length) return;
    const today = todayKey();
    let changed = false;
    for (const v of visits) {
      const d = new Date(Number(v.t));
      if (v.confirmed && typeof recordVisit === 'function') { recordVisitOn(toKey(d), v.key, v.name, nowHM(d)); changed = true; }
      else if (toKey(d) === today && !todayVisits().some((x) => x.key === v.key) && !geoDismissed(v.key)) { state.nearSite = { key: v.key, name: v.name, dist: null, at: nowHM(d) }; changed = true; }
    }
    await NP.SiteFence.ack({ ids: visits.map((v) => v.id) });
    if (changed && !document.querySelector('dialog[open]')) render();
  } catch (e) { console.warn('fence pull', e); }
}
/** 그날 일지에 방문 기록 (알림에서 누른 날이 오늘이 아닐 수도 있어서 날짜 지정) */
function recordVisitOn(k, key, name, at) {
  if (k === todayKey()) { recordVisit(key, name, at); return; }
  const e = state.entries[k];
  if ((e?.visits || []).some((v) => v.key === key)) return;
  const line = visitLine({ site: name, at });
  upsertEntry(k, { visits: [...(e?.visits || []), { key, site: name, at }], ...(doneHasLine(e?.done || '', line) ? {} : { done: e?.done?.trim() ? `${e.done.trimEnd()}\n- ${line}` : `- ${line}`, ...(entryHasText(e) ? {} : { wip: true }) }) });
}
function fenceCardHTML() {
  if (!IS_APP || !NP.SiteFence) return '';
  const n = typeof geoSites === 'function' ? geoSites().length : 0;
  const bg = fenceState.background;
  return `<section class="card" id="fenceCard">
    <h3>📍 현장 도착 알림 <small class="muted">위치 저장한 현장 ${n}곳</small></h3>
    <p class="hint" style="margin:0 0 8px">위치를 저장한 현장에 들어가면 앱이 꺼져 있어도 "📍 ○○ 도착" 알림이 와요. 알림의 <b>✅ 방문 기록</b>을 누르면 그날 일지에 들어가요. 현장 위치는 <b>현장 화면 › 📍 위치</b>에서 저장해요.</p>
    ${bg ? '<p class="hint ok-line">✅ 위치 \'항상 허용\'이 켜져 있어요</p>'
      : `<p class="hint">${fenceState.fine ? '지금은 앱을 열었을 때만 확인해요.' : '위치 권한이 아직 없어요.'} 앱이 꺼져 있어도 알려면 위치를 <b>항상 허용</b>으로 바꿔 주세요.</p>
      <button type="button" class="btn btn-primary btn-block" data-fence-perm>위치 권한 설정 열기</button>
      <p class="hint">열린 화면에서 <b>권한 › 위치 › 항상 허용</b>을 고르고 돌아오세요.</p>`}
  </section>`;
}

/* ---------- 홈 화면 위젯 (앱 4단계) ----------
 * 위젯 글자는 여기서 만들어 넘김. 위젯 버튼으로 찍은 출퇴근은 앱을 열 때 가져와서 기록.
 */
let widgetCount = 0;
function widgetData() {
  const k = todayKey(), e = state.entries[k], st = attStatus(e, k);
  const d = { date: k, state: st.kind, start: e?.start || '', main: '출근 전', sub: '', week: '' };
  if (st.kind === 'working') { const at = fullDayEndHM(e); d.main = `${e.start} 출근 · 근무 중`; d.sub = at ? `🏁 ${at}에 퇴근하면 ${fmtLong(workCap(e))}` : ''; }
  else if (st.kind === 'done') { d.main = `${e.start} ~ ${e.end}`; d.sub = `${fmtLong(liveWorked(e, k))} 근무${e.ot ? ` · 잔업 ${fmtLong(liveOver(e, k))}` : ''}`; }
  else if (st.kind === 'endOnly') { d.main = `${e.end} 퇴근`; d.sub = '출근 시간이 없어요 · 눌러서 넣기'; }
  else if (st.kind === 'leave') { d.main = TYPE_LABEL[e.type] || '휴가'; d.sub = '출근하면 버튼을 눌러요'; }
  else { const h = holidayOf(k); d.sub = h ? `🎌 ${h.name}` : ''; }
  if (st.extra && st.kind !== 'leave') d.sub = [st.extra, d.sub].filter(Boolean).join(' · ');
  const wk = weekCredit(k);
  d.week = `이번 주 ${fmtShort(wk) || '0h'} / 40h`;
  d.end = e?.end || '';
  d.coverTodo = !!state.settings.coverTodo; // 커버 화면 위젯에 할 일 제목도 보일지
  if (typeof homeData === 'function') d.home = homeData(k); // 싯딤의 상자(홈 앱)에 보여 줄 것
  return d;
}
/* ---------- 샬레 로비에서 말로 적은 일지 ----------
 * 로비 앱에서 "업무일지에 적어 줘"라고 하면 LobbyInbox(자바)가 휴대폰에 보관하고, 앱을 열 때 여기서 가져와 그날 일지 밑에 덧붙임.
 * 이미 있는 줄은 건너뛰고, 원래 적혀 있던 내용은 바꾸지 않음.
 */
let lobbyBusy = false;
function lobbyLines(text) { return String(text || '').split('\n').map((l) => l.replace(/^\s*[-•]\s*/, '').trim().slice(0, 500)).filter(Boolean).slice(0, 40); }
function lobbyPut(k, part, lines) {
  const open = editor.open && (form.date.value || editingKey) === k; // 그날 일지를 적는 중이면 적던 칸에 이어서 넣음
  const cur = open ? form[part].value : state.entries[k]?.[part] || '';
  const add = lines.filter((l) => !doneHasLine(cur, l));
  if (!add.length) return 0;
  if (open) { appendLines(form[part], add); renderPrevPlan(); clearTimeout(entryAutoTimer); saveEntryDraft(); }
  else { const box = { value: cur }; appendLines(box, add); upsertEntry(k, { [part]: box.value }); }
  return add.length;
}
async function lobbyPull() {
  if (!NP.Lobby || lobbyBusy) return 0;
  lobbyBusy = true;
  try {
    const events = ((await NP.Lobby.pull()).events || []).sort((a, b) => a.t - b.t);
    if (!events.length) return 0;
    const seen = new Set(state.settings.lobbySeen || []), days = new Set();
    let n = 0, home = 0, cover = 0;
    for (const ev of events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      if (ev.src === 'home') home++;
      if (ev.src === 'cover') { // 커버에서 말한 것. '내일' 뒤는 내일 할 일로
        cover++;
        const v = String(ev.done || '').split('\n').map(splitVoice);
        ev.done = v.flatMap((x) => x.done).join('\n'); ev.plan = v.flatMap((x) => x.plan).join('\n');
      }
      for (const [k, part] of [[ev.date, 'done'], [ev.planDate, 'plan']]) {
        const lines = lobbyLines(ev[part]);
        if (!lines.length || !/^\d{4}-\d{2}-\d{2}$/.test(k || '') || toKey(fromKey(k)) !== k) continue;
        const c = lobbyPut(k, part, lines);
        if (c) { n += c; days.add(k); }
      }
    }
    state.settings.lobbySeen = [...seen].slice(-300);
    saveSettings();
    await NP.Lobby.ack({ ids: events.map((e) => e.id) });
    if (n) {
      if (!document.querySelector('dialog[open]')) render();
      toast(`${cover === events.length ? '🎤 커버에서 말한' : cover ? '밖에서 적은' : home === 0 ? '🌸 샬레 로비에서 적은' : home === events.length ? '🏠 홈에서 끝낸' : '🌸 홈과 로비에서 온'} ${n}줄을 ${days.size === 1 && days.has(todayKey()) ? '오늘' : [...days].map((k) => `${+k.slice(5, 7)}/${+k.slice(8)}`).join(', ')} 일지에 넣었어요`, 3500);
    }
    return n;
  } catch (e) { console.warn('lobby pull', e); return -1; } finally { lobbyBusy = false; }
}
let widgetSig = '';
async function widgetPush() {
  if (!NP.WorkWidget) return;
  try {
    const d = widgetData();
    const sig = JSON.stringify(d);
    if (sig !== widgetSig) { await NP.WorkWidget.update({ data: d }); widgetSig = sig; }
  } catch (e) { console.warn('widget', e); }
}
async function widgetPull() {
  if (!NP.WorkWidget) return;
  try {
    const events = ((await NP.WorkWidget.pull()).events || []).sort((a, b) => a.t - b.t);
    if (!events.length) return;
    // 플렉스로 출근하고 홈에서 퇴근을 눌렀을 수 있으니 출근부터 넣음
    while (flexBusy) await new Promise((r) => setTimeout(r, 40));
    await flexPull();
    const seen = new Set(state.settings.widgetSeen || []);
    for (const ev of events) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      const d = new Date(Number(ev.t)), k = toKey(d), t = nowHM(d), e = state.entries[k];
      if (ev.act === 'clock-in' && !e?.start) clockIn(t, {}, k);
      else if (ev.act === 'clock-out' && e?.start) clockOut(t, {}, k);
    }
    state.settings.widgetSeen = [...seen].slice(-40);
    saveSettings();
    await NP.WorkWidget.ack({ ids: events.map((e) => e.id) });
    widgetSig = '';
    widgetPush();
  } catch (e) { console.warn('widget pull', e); }
}
function widgetCardHTML() {
  if (!IS_APP || !NP.WorkWidget) return '';
  return `<section class="card" id="widgetCard">
    <h3>🧩 홈 화면 위젯 <small class="muted">${widgetCount ? `${widgetCount}개 있음` : '아직 없음'}</small></h3>
    <p class="hint" style="margin:0 0 8px">홈 화면에 오늘 출퇴근 시간과 이번 주 근무를 보여 주고, <b>출근·퇴근 버튼</b>으로 앱을 안 열고 바로 찍어요. 퇴근은 실수로 눌리지 않게 <b>두 번</b> 눌러요.</p>
    <button type="button" class="btn btn-primary btn-block" data-widget-pin>🧩 홈 화면에 위젯 추가</button>
    <p class="hint">안 되면 홈 화면 빈 곳을 길게 누름 › <b>위젯</b> › <b>업무일지</b>를 끌어다 놓아요.</p>
  </section>
  <section class="card" id="coverCard">
    <h3>📱 커버 화면 위젯 <small class="muted">갤럭시 Z 플립</small></h3>
    <p class="hint" style="margin:0 0 8px">휴대폰을 접은 채로 근무 시간과 남은 할 일을 보고, 출근·퇴근을 눌러요. <b>🎤 말로 일지 쓰기</b>를 누르면 말한 글을 보고 저장할 수 있어요. 잠금이 풀려 있을 때만 찍히고 퇴근은 <b>두 번</b> 눌러요.</p>
    <p class="hint">휴대폰 설정 › <b>커버 화면</b> › <b>위젯</b>에서 <b>업무일지 오늘</b>을 켜 주세요.</p>
    <label class="check-row switch-row" style="margin-top:10px"><input type="checkbox" data-cover-todo ${state.settings.coverTodo ? 'checked' : ''} /> <span>커버에 할 일 제목도 보이기</span></label>
    <p class="hint">켜면 휴대폰이 잠겨 있어도 다른 사람이 할 일 제목을 볼 수 있어요.</p>
  </section>`;
}

/* ---------- 다른 스크립트를 다 읽은 뒤: 앱용으로 바꿔 끼우기 ---------- */
if (IS_APP) {
  document.documentElement.classList.add('is-app');
  window.addEventListener('DOMContentLoaded', () => {
    NP.App?.getInfo?.().then((i) => { appVersion = i?.version || ''; }).catch(() => {});
    // 아이콘 길게 누르기 메뉴 (com.bluetheme.worklog://launch?action=…) — 정해진 동작만, 다른 값(src 등)은 버림
    const runShortcut = (url) => {
      try {
        const act = new URL(url).searchParams.get('action');
        if (['clock-in', 'clock-out', 'write-today', 'new-repair', 'letter'].includes(act)) runLaunchAction(new URLSearchParams({ action: act }));
      } catch { /* 잘못된 주소 */ }
    };
    NP.App?.getLaunchUrl?.().then((r) => { if (r?.url) setTimeout(() => runShortcut(r.url), 300); }).catch(() => {});
    NP.App?.addListener?.('appUrlOpen', (ev) => runShortcut(ev?.url));
    // 안드로이드 뒤로가기: 웹과 똑같이 (창 닫기 → 이전 화면 → 홈에서 "종료할까요?" → 한 번 더 누르면 종료)
    if (NP.App) {
      NP.App.addListener('backButton', () => {
        if (!exitAsk.hidden) { NP.App.exitApp(); return; }
        if (handleBack()) return;
        exitAsk.hidden = false;
      });
      // 종료 확인 창의 '종료' 버튼 (앱에서는 window.close가 안 돼서)
      exitAsk.addEventListener('click', (ev) => {
        if (!ev.target.closest('[data-exit-yes]')) return;
        ev.stopImmediatePropagation();
        hideExitAsk();
        NP.App.exitApp();
      }, true);
    }
    if (NP.Filesystem) {
      window.download = (name, content, type) => appSaveFile(content instanceof Blob ? content : new Blob([content], { type: type || 'application/octet-stream' }), name);
      window.saveBlob = (blob, name) => appSaveFile(blob, name);
    }
    // 자동 백업 파일 (일주일마다)
    setTimeout(() => appAutoBackup(), 6000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => appAutoBackup(), 3000); });
    viewEl.addEventListener('change', (ev) => {
      if (ev.target.matches('[data-cover-todo]')) {
        state.settings.coverTodo = ev.target.checked; saveSettings(); widgetPush();
        toast(ev.target.checked ? '커버 화면에 할 일 제목이 보여요' : '커버 화면에는 할 일 개수만 보여요');
        return;
      }
      if (!ev.target.matches('[data-auto-backup]')) return;
      state.settings.autoBackup = ev.target.checked; saveSettings();
      toast(ev.target.checked ? '💾 일주일마다 백업 파일을 자동으로 저장해요' : '자동 백업 파일 저장을 껐어요');
      if (ev.target.checked) appAutoBackup();
    });
    // 현장 도착 · 위젯
    const syncAll = () => { fenceSync(); fencePull(); lobbyPull().then(asFromLobby); widgetPull().then(widgetPush); NP.WorkWidget?.count().then((r) => { widgetCount = r.count; }).catch(() => {}); };
    setTimeout(syncAll, 1200);
    homeRefresh();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') homeRefresh(); });
    NP.WorkWidget?.addListener?.('widgetClock', () => { if (document.visibilityState === 'visible') widgetPull(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAll(); else widgetPush(); });
    NP.Lobby?.addListener('lobbyAdd', () => { if (document.visibilityState === 'visible') lobbyPull().then(asFromLobby); });
    if (typeof saveField === 'function') { const sf = window.saveField; window.saveField = function (...a) { const out = sf.apply(this, a); setTimeout(() => fenceSync(), 300); return out; }; }
    viewEl.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-fence-perm]')) { await NP.SiteFence.openSettings(); return; }
      if (ev.target.closest('[data-widget-pin]')) {
        const r = await NP.WorkWidget.pin().catch(() => ({ ok: false }));
        toast(r.ok ? '홈 화면에 놓을 자리를 고르세요' : '홈 화면 빈 곳을 길게 누름 › 위젯 › 업무일지를 끌어다 놓아 주세요', 4000);
      }
    });
    if (NP.FlexBridge) {
      NP.FlexBridge.addListener('flexEvent', () => flexPull().then(flexRefresh));
      flexRefresh().then(flexPull);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flexRefresh().then(flexPull); });
      viewEl.addEventListener('click', async (ev) => {
        if (ev.target.closest('[data-flex-settings]')) { await NP.FlexBridge.openSettings(); return; }
        if (ev.target.closest('[data-flex-appinfo]')) { await NP.FlexBridge.openAppInfo(); return; }
        if (ev.target.closest('[data-flex-pull]')) {
          const n = await flexPull(); await flexRefresh();
          toast(n < 0 ? '가져오지 못했어요' : n ? `${n}건 기록했어요` : '새로 받은 플렉스 알림이 없어요');
          render();
        }
      });
    }
    if (!NP.LocalNotifications) return;
    // 화면이 바뀔 때(= 기록이 바뀌었을 수 있을 때)마다 알림 시각 다시 맞춤
    const r0 = window.render;
    window.render = function (...a) { const out = r0.apply(this, a); appRescheduleSoon(); clearTimeout(widgetTimer); widgetTimer = setTimeout(widgetPush, 800); return out; };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') appReschedule(); else appRescheduleSoon(500); });
    NP.LocalNotifications.addListener('localNotificationActionPerformed', (ev) => runAppAction(ev?.notification?.extra?.action));
    NP.LocalNotifications.checkPermissions().then((p) => { appNotiPerm = p.display; if (state.view === 'settings') render(); }).catch(() => {});
    appRescheduleSoon(1500);
    viewEl.addEventListener('click', async (ev) => {
      if (!ev.target.closest('[data-app-noti-perm]')) return;
      try { appNotiPerm = (await NP.LocalNotifications.requestPermissions()).display; } catch { appNotiPerm = 'denied'; }
      render(); appReschedule();
      toast(appNotiPerm === 'granted' ? '🔔 휴대폰 알림을 켰어요' : '알림이 꺼져 있어요 · 휴대폰 설정에서 켜 주세요', 3000);
    });
    viewEl.addEventListener('change', (ev) => {
      const id = ev.target.dataset?.appNoti;
      if (!id) return;
      state.settings.appNoti = { ...appNotiOpt(), [id]: ev.target.checked };
      saveSettings(); appReschedule();
      toast(ev.target.checked ? '알림을 켰어요' : '알림을 껐어요');
    });
  });
}
