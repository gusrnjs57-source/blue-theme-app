'use strict';
/* =========================================================
 * 현장 도착 인식 (GPS)
 * - 현장 화면 › 📍 위치: 지금 있는 곳을 그 현장 위치로 저장 (state.field.meta[현장].geo)
 * - 앱을 열 때·다시 볼 때·켜 둔 동안 3분마다, 저장된 현장 근처인지 확인 (위치 권한을 이미 허락했을 때만)
 * - 근처면 홈 맨 위에 "○○현장에 계시네요" → 방문 기록: 오늘 일지(visits + 오늘 한 일 한 줄)
 * - 위치는 이 휴대폰에만 저장. 앱이 꺼져 있을 때는 확인하지 않음
 * ========================================================= */
const GEO_RADIUS = 250;      // 이 거리(m) 안이면 그 현장
const GEO_MAX_RADIUS = 500;  // GPS가 부정확해도 이보다 멀면 아님
const GEO_EVERY = 3 * 60000;
const GEO_NO_KEY = 'worklog.geoNo.v1'; // { date, keys: [] } 오늘 "아니요" 누른 현장
let geoBusy = false, geoLast = 0;
state.nearSite = null;

function geoDistance(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
function getPos(opt = {}) {
  return new Promise((ok, fail) => {
    if (!navigator.geolocation) { fail(new Error('이 휴대폰(브라우저)은 위치를 쓸 수 없어요')); return; }
    navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0, ...opt });
  });
}
function geoErrText(e) {
  if (e?.code === 1) return '위치 권한이 꺼져 있어요. 크롬 › 사이트 설정 › 위치에서 이 앱을 허용해 주세요.';
  if (e?.code === 3) return '위치를 찾는 데 시간이 너무 걸렸어요. 밖이나 창가에서 다시 해 보세요.';
  return e?.message || '위치를 가져오지 못했어요.';
}
async function geoPermission() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'prompt'; }
}
function geoSites() {
  const sites = typeof allSites === 'function' ? allSites() : new Map();
  return Object.entries(state.field?.meta || {}).filter(([k, m]) => m?.geo && sites.has(k) && !m.closed)
    .map(([k, m]) => ({ k, name: sites.get(k).name, geo: m.geo }));
}
function todayVisits(k = todayKey()) { return state.entries[k]?.visits || []; }
function geoDismissed(key) {
  const g = loadJSON(GEO_NO_KEY, {});
  return g.date === todayKey() && (g.keys || []).includes(key);
}

/* ---------- 근처 현장 확인 ---------- */
async function checkNearSite(force = false) {
  if (geoBusy || document.visibilityState !== 'visible') return;
  if (!force && Date.now() - geoLast < GEO_EVERY - 5000) return;
  const list = geoSites();
  if (!list.length) return;
  if (!force && await geoPermission() !== 'granted') return; // 묻는 창을 갑자기 띄우지 않음
  geoBusy = true; geoLast = Date.now();
  try {
    const pos = await getPos({ maximumAge: force ? 0 : 60000, timeout: 15000 });
    const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const acc = Math.round(pos.coords.accuracy || 0);
    const best = list.map((s) => ({ ...s, dist: geoDistance(here, s.geo) })).sort((a, b) => a.dist - b.dist)[0];
    const radius = Math.min(GEO_MAX_RADIUS, Math.max(GEO_RADIUS, acc * 1.5));
    const prev = state.nearSite;
    let next = null;
    if (best && best.dist <= radius && !todayVisits().some((v) => v.key === best.k) && !geoDismissed(best.k)) {
      next = { key: best.k, name: best.name, dist: best.dist, at: prev?.key === best.k ? prev.at : nowHM() };
    }
    state.nearSite = next;
    if (JSON.stringify(prev) !== JSON.stringify(next) && state.view === 'home' && !anyDialogOpen()) render();
    return { best, acc, radius };
  } catch (e) {
    if (force) throw e;
  } finally { geoBusy = false; }
}
function nearSiteHTML() {
  const n = state.nearSite;
  if (!n || todayVisits().some((v) => v.key === n.key)) return '';
  return `<section class="card near-site">
    <div class="ns-top"><span class="ns-pin">📍</span><div><b>${escapeHTML(n.name)}</b>에 계시네요<small>${n.dist == null ? `${n.at} 도착 알림` : `${n.dist}m 거리 · ${n.at} 확인`}</small></div></div>
    <div class="ns-btns"><button type="button" class="btn btn-primary" data-near-yes>✅ 방문 기록 (${n.at} 도착)</button><button type="button" class="btn btn-ghost" data-near-no>아니요</button></div>
  </section>`;
}
/** 오늘 일지에 방문 기록 + '오늘 한 일'에 한 줄 */
function recordVisit(key, name, at) {
  const k = todayKey();
  const e = state.entries[k];
  const visits = [...(e?.visits || []).filter((v) => v.key !== key), { key, site: name, at }];
  const line = visitLine({ site: name, at });
  const patch = { visits };
  if (!doneHasLine(e?.done || '', line)) {
    patch.done = e?.done?.trim() ? `${e.done.trimEnd()}\n- ${line}` : `- ${line}`;
    if (!entryHasText(e)) patch.wip = true; // 내용은 아직 안 쓴 것 → 작성 중
  }
  upsertEntry(k, patch);
}
function visitLine(v) { return `${v.site} 현장 방문 (${v.at} 도착)`; }

/* ---------- 현장 위치 저장 ---------- */
async function saveSiteGeo(key) {
  const s = allSites().get(key);
  if (!s) return;
  toast('📍 위치 찾는 중… (최대 20초)', 4000);
  try {
    const pos = await getPos();
    const acc = Math.round(pos.coords.accuracy || 0);
    siteMeta(key).geo = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), acc, at: Date.now() };
    saveField();
    render();
    toast(acc > 100 ? `📍 저장했어요 · 정확도가 낮아요(±${acc}m). 밖이나 창가에서 다시 저장하면 더 좋아요` : `📍 '${s.name}' 위치를 저장했어요 (±${acc}m)`, 3800);
    geoLast = 0;
  } catch (e) { alert(geoErrText(e)); }
}
function openSiteGeo(key) {
  const s = allSites().get(key);
  if (!s) return;
  const g = siteMeta(key).geo;
  if (!g) {
    if (confirm(`지금 있는 곳을 '${s.name}' 현장 위치로 저장할까요?\n\n현장에 와 있을 때 눌러 주세요. 다음부터 이 근처에서 앱을 열면 "현장에 계시네요"라고 알려 드려요.\n(위치는 이 휴대폰에만 저장돼요)`)) saveSiteGeo(key);
    return;
  }
  openFieldSheet(`📍 ${escapeHTML(s.name)} 위치`, `
    <p class="hint" style="margin:0 0 8px">저장한 날: <b>${fmtDateTime(new Date(g.at))}</b> · 정확도 ±${g.acc}m</p>
    <p class="hint" style="margin:0 0 12px">이 위치에서 ${GEO_RADIUS}m 안에서 앱을 열면 "현장에 계시네요"라고 알려 드려요. 앱이 열려 있을 때만 확인해요.</p>
    <div class="setting-row">
      <a class="btn btn-ghost" href="geo:${g.lat},${g.lng}?q=${g.lat},${g.lng}(${encodeURIComponent(s.name)})">🗺️ 지도에서 보기</a>
      <button type="button" class="btn btn-ghost" data-geo-test>🔎 지금 거리 확인</button>
      <button type="button" class="btn btn-danger" data-geo-del>위치 지우기</button>
    </div>
    <p class="hint geo-test-out"></p>`, () => { fieldSheet.close(); saveSiteGeo(key); return false; }, '📍 지금 위치로 다시 저장');
  fieldForm.dataset.geoKey = key;
}
fieldForm.addEventListener('click', async (ev) => {
  const key = fieldForm.dataset.geoKey;
  if (!key) return;
  if (ev.target.closest('[data-geo-del]')) {
    if (!confirm('저장한 현장 위치를 지울까요?')) return;
    snapBefore('현장 위치 지우기 전');
    delete siteMeta(key).geo; saveField();
    fieldSheet.close(); render(); toast('위치를 지웠어요');
    return;
  }
  if (ev.target.closest('[data-geo-test]')) {
    const out = fieldForm.querySelector('.geo-test-out');
    out.textContent = '확인 중…';
    try {
      const pos = await getPos();
      const g = siteMeta(key).geo;
      out.textContent = `지금 여기서 ${geoDistance({ lat: pos.coords.latitude, lng: pos.coords.longitude }, g)}m 떨어져 있어요 (정확도 ±${Math.round(pos.coords.accuracy)}m)`;
    } catch (e) { out.textContent = geoErrText(e); }
  }
});
fieldSheet.addEventListener('close', () => { delete fieldForm.dataset.geoKey; });

/* ---------- 버튼 ---------- */
viewEl.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-site-geo]')) { openSiteGeo(state.siteKey); return; }
  if (ev.target.closest('[data-near-yes]')) {
    const n = state.nearSite;
    if (!n) return;
    recordVisit(n.key, n.name, n.at);
    state.nearSite = null;
    render();
    toast(`📒 오늘 일지에 '${visitLine({ site: n.name, at: n.at })}'을 적었어요`, 3200);
    return;
  }
  if (ev.target.closest('[data-near-no]')) {
    const n = state.nearSite;
    if (!n) return;
    const g = loadJSON(GEO_NO_KEY, {});
    const keys = g.date === todayKey() ? g.keys || [] : [];
    safeSet(GEO_NO_KEY, JSON.stringify({ date: todayKey(), keys: [...new Set([...keys, n.key])] }));
    state.nearSite = null;
    render();
    toast('오늘은 이 현장을 다시 묻지 않을게요');
  }
});
setTimeout(() => checkNearSite(), 2500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { geoLast = 0; checkNearSite(); } });
setInterval(() => checkNearSite(), GEO_EVERY);
