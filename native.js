'use strict';
/* =========================================================
 * 안드로이드 앱(Capacitor)에서만 쓰는 연결 — 웹(크롬)에서는 아무것도 안 함
 * 맨 먼저 읽힘 (app.js보다 앞). 앱 함수 바꿔 끼우기는 다른 스크립트를 다 읽은 뒤(DOMContentLoaded)
 *  - 파일 저장: 내 파일 › 문서(Documents) › 업무일지 폴더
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
    await NP.Filesystem.writeFile({ path: `업무일지/${file}`, data: await blobToB64(blob), directory: 'DOCUMENTS', recursive: true });
    toast(`📥 저장했어요 · 내 파일 › 문서 › 업무일지 › ${file}`, 4000);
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
  { id: 'nolog', label: '📒 일지 안 쓴 날', sub: '평일 18:30 · 그날 일지가 비어 있으면' },
  { id: 'noEnd', label: '⏰ 퇴근 기록 없음', sub: '21:00 · 출근만 있고 퇴근이 없으면' },
  { id: 'wend', label: '🛡️ 무상기간 끝나는 제품', sub: '09:00 · 제품 30일 · 수리 보증 7일 전' },
  { id: 'leave', label: '🌴 연차 없어지는 날', sub: '09:00 · 60일 · 30일 · 7일 전' },
];
let appNotiPerm = null; // granted | denied | prompt
function appNotiOpt() { return { nolog: true, noEnd: true, wend: true, leave: true, ...(state.settings.appNoti || {}) }; }
function appNotiCardHTML() {
  if (!IS_APP || !NP.LocalNotifications) return '';
  const o = appNotiOpt();
  return `<section class="card" id="appNotiCard">
    <h3>📱 휴대폰 알림</h3>
    <p class="hint" style="margin:0 0 10px">앱이 꺼져 있어도 정해진 시각에 휴대폰 알림으로 알려 드려요. 앱을 열 때마다 알림 시각을 다시 맞춰요.</p>
    ${appNotiPerm === 'granted' ? '' : `<button type="button" class="btn btn-primary btn-block" data-app-noti-perm>🔔 알림 허용하기</button><p class="hint">${appNotiPerm === 'denied' ? '알림이 꺼져 있어요. 휴대폰 설정 › 애플리케이션 › 업무일지 › 알림에서 켜 주세요.' : '처음 한 번 허용해 주세요.'}</p>`}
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
      if (w === 0 || w === 6 || holidayOf(k) || isLeave(e) || entryHasText(e)) continue;
      add(atTime(k, '18:30'), '📒 오늘 일지를 아직 안 썼어요', i === 0 && e?.start ? `${fmtDateKo(k)} · 출근 ${e.start} · 한 일을 적어 두세요` : `${fmtDateKo(k)} · 한 일을 적어 두세요`, `entry:${k}`);
    }
  }
  if (o.noEnd) {
    const e = state.entries[today];
    if (e?.start && !e.end) add(atTime(today, '21:00'), '⏰ 퇴근 기록이 없어요', `오늘 ${e.start} 출근 · 퇴근 시간을 넣어 주세요`, 'attend');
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
  return out.sort((a, b) => a.at - b.at).slice(0, 48);
}
let appNotiTimer = null, appNotiBusy = false;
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
        id: 1000 + i, title: n.title, body: n.body, schedule: { at: n.at, allowWhileIdle: true },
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

/* ---------- 다른 스크립트를 다 읽은 뒤: 앱용으로 바꿔 끼우기 ---------- */
if (IS_APP) {
  document.documentElement.classList.add('is-app');
  window.addEventListener('DOMContentLoaded', () => {
    if (NP.Filesystem) {
      window.download = (name, content, type) => appSaveFile(content instanceof Blob ? content : new Blob([content], { type: type || 'application/octet-stream' }), name);
      window.saveBlob = (blob, name) => appSaveFile(blob, name);
    }
    if (!NP.LocalNotifications) return;
    // 화면이 바뀔 때(= 기록이 바뀌었을 수 있을 때)마다 알림 시각 다시 맞춤
    const r0 = window.render;
    window.render = function (...a) { const out = r0.apply(this, a); appRescheduleSoon(); return out; };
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
