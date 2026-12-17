/* =========================================================
 * 현장 관리: 현장별로 지금 있는 제품 파악
 *  - 수리 입고/출고, 직접 등록, 현장 이동, 폐기를 시리얼 기준으로 모아
 *    제품마다 '지금 위치'를 계산
 *  - 현장 이름은 띄어쓰기만 무시하고 같은 현장으로 봄 (대소문자가 다르면 다른 현장)
 * ========================================================= */
const FIELD_KEY = 'worklog.field.v1';
state.field = (() => { const f = loadJSON(FIELD_KEY, null) || {}; return { meta: f.meta || {}, events: Array.isArray(f.events) ? f.events : [] }; })();
function saveField() { safeSet(FIELD_KEY, JSON.stringify(state.field)); }

/** 시리얼 비교용: 대소문자·공백·하이픈 무시 */
const cmpSerial = (v) => normSerial(v).replace(/[\s\-_.:/]/g, '');
const siteKey = (name) => String(name || '').replace(/\s+/g, '');
const looseKey = (name) => siteKey(name).toLowerCase();
/** 예전(대소문자 무시) 현장 키로 저장된 현장 정보를 새 키로 옮김 */
function migrateSiteKeys() {
  const f = state.field;
  if (f.keyVer === 2) return;
  const names = new Map(); // 예전 키 → 실제 이름들
  const addName = (n) => { if (!n || !String(n).trim()) return; const ok = looseKey(n); if (!names.has(ok)) names.set(ok, []); names.get(ok).push(String(n).trim()); };
  state.sites.forEach((r) => { addName(r.kind === 'production' ? ((r.address || r.bizName) || '') : r.name); (r.devices || []).forEach((d) => { addName(d.shipTo); (d.moves || []).forEach((m) => { addName(m.from); addName(m.to); }); }); });
  f.events.forEach((e) => [e.site, e.from, e.to].forEach(addName));
  const meta = {};
  Object.entries(f.meta || {}).forEach(([k, m]) => {
    const nk = m?.name ? siteKey(m.name) : siteKey((names.get(k) || []).at(-1) || k);
    meta[nk] = meta[nk] ? { ...m, ...meta[nk] } : m;
  });
  f.meta = meta; f.keyVer = 2;
  saveField();
}
migrateSiteKeys();
const LOC = { company: '@company', disposed: '@disposed', failed: '@failed' };
const LOC_LABEL = { '@company': '우리 회사 (수리 중)', '@disposed': '폐기', '@failed': '수리 불가 · 회사 처리' };
const pad15 = (n) => String(n || 0).padStart(15, '0');
const keyDate = (ms) => toKey(new Date(ms || Date.now()));

/* ---------- 현장 목록 ---------- */
/** 모든 현장: key → { key, name, biz, repairs, meta } */
function allSites() {
  const m = new Map();
  const touch = (name, t = 0, biz = '') => {
    const k = siteKey(name);
    if (!k) return null;
    let s = m.get(k);
    if (!s) { s = { key: k, name: name.trim(), nameT: -1, biz: '', bizT: -1, repairs: [], prods: [] }; m.set(k, s); }
    if (t >= s.nameT) { s.name = name.trim(); s.nameT = t; }
    if (biz && biz.trim() && t >= s.bizT) { s.biz = biz.trim(); s.bizT = t; }
    return s;
  };
  state.sites.forEach((r) => {
    const t = r.updatedAt || r.createdAt || 0;
    if (r.kind === 'repair') {
      const s = touch(r.name, t, r.bizName);
      if (s) s.repairs.push(r);
      (r.devices || []).forEach((d) => {
        if (d.shipTo) touch(d.shipTo, -2);
        (d.moves || []).forEach((mv) => { touch(mv.from, -2); touch(mv.to, -2); });
      });
    } else if (prodSite(r)) {
      const s = touch(prodSite(r), -2);
      if (s && r.bizName && !s.biz) s.biz = r.bizName.trim();
      if (s) s.prods.push(r);
    }
  });
  state.field.events.forEach((e) => { [e.site, e.from, e.to].forEach((n) => n && touch(n, -2)); });
  Object.entries(state.field.meta).forEach(([k, meta]) => {
    let s = m.get(k);
    if (!s && meta.name) s = touch(meta.name, -3);
    if (!s) return;
    if (meta.name) s.name = meta.name;
    if (meta.biz) s.biz = meta.biz;
  });
  // 회사명이 없는 현장: 현장명이 아는 회사명으로 시작하면 그 회사로 (가장 긴 이름 우선)
  const bizs = bizNameList().map((b) => ({ b, k: siteKey(b) })).filter((x) => x.k.length >= 2).sort((x, y) => y.k.length - x.k.length);
  for (const s of m.values()) {
    s.meta = state.field.meta[s.key] || {};
    if (!s.biz) { const hit = bizs.find((x) => s.key.startsWith(x.k)); if (hit) s.biz = hit.b; }
    s.bizOnly = !!s.biz && siteKey(s.biz) === s.key; // 납품처에 회사명만 적음 → 현장 미정
  }
  return m;
}
function siteInfo(name) { return allSites().get(siteKey(name)) || null; }
/** 같은 현장(띄어쓰기 무시)이 이미 있으면 그 이름으로 맞춤 */
function canonicalSiteName(name, excludeRecId) {
  const k = siteKey(name);
  if (!k) return (name || '').trim();
  const s = allSites().get(k);
  if (!s) return name.trim();
  // 지금 고치는 기록 하나뿐이면 그대로
  if (excludeRecId && s.repairs.length === 1 && s.repairs[0].id === excludeRecId && !state.field.meta[k]) return name.trim();
  return s.name;
}
function siteMeta(k) { return state.field.meta[k] || (state.field.meta[k] = {}); }
function siteBiz(name) { return siteInfo(name)?.biz || ''; }
function isSiteClosed(k) { return !!state.field.meta[k]?.closed; }

/* ---------- 제품(유닛) 위치 계산 ---------- */
// 제품 키: 시리얼의 공백·하이픈은 무시 (RT-1 = RT1)
const unitKeyOf = (d) => (cmpSerial(d?.camera) ? 'C:' + cmpSerial(d.camera) : cmpSerial(d?.router) ? 'R:' + cmpSerial(d.router) : '');
const normUnitKey = (k) => (k && k[1] === ':' ? k.slice(0, 2) + cmpSerial(k.slice(2)) : k || '');
/** 기록 시점 (같은 제품 찾을 때 '그때 끼워져 있던 카메라'를 고르는 데 씀) */
const recT = (r) => `${r.startDate || ''}|${pad15(r.createdAt)}`;
const evT = (e) => `${e.date || keyDate(e.createdAt)}|${pad15(e.createdAt)}`;
function unitAliases() {
  // 부품 교체: 예전 카메라 시리얼 → 새 시리얼 (같은 제품)
  const a = new Map();
  // 카메라와 라우터가 함께 적힌 적이 있으면 라우터만 적은 기록도 같은 제품.
  // 라우터를 빼서 다른 카메라에 다시 끼운 경우를 위해 시점별 짝을 모두 기억
  const pm = new Map(); // router → [{ t, c }] (시간순)
  const pairs = [];
  state.sites.forEach((r) => (r.devices || []).forEach((d) => pairs.push({ t: recT(r), d })));
  state.field.events.forEach((e) => e.type === 'add' && e.dev && pairs.push({ t: evT(e), d: e.dev }));
  pairs.sort((x, y) => x.t.localeCompare(y.t)).forEach(({ t, d }) => {
    const c = cmpSerial(d.camera), rt = cmpSerial(d.router);
    if (!c || !rt) return;
    const list = pm.get(rt) || [];
    if (list.at(-1)?.c !== c) list.push({ t, c });
    pm.set(rt, list);
  });
  state.sites.forEach((r) => (r.devices || []).forEach((d) => (d.history || []).forEach((h) => {
    if (h.part === 'camera' && h.from && h.to) a.set('C:' + cmpSerial(h.from), 'C:' + cmpSerial(h.to));
    if (h.part === 'router' && h.from && h.to && !cmpSerial(d.camera) && !a.has('R:' + cmpSerial(h.from))) a.set('R:' + cmpSerial(h.from), 'R:' + cmpSerial(h.to));
  })));
  // t(기록 시점)를 주면 그 시점에 짝이던 카메라 (없으면 그 뒤 첫 짝), 안 주면 가장 최근 짝
  return (k, t) => {
    k = normUnitKey(k);
    const seen = new Set();
    while (!seen.has(k)) {
      seen.add(k);
      if (k.startsWith('R:') && pm.has(k.slice(2))) {
        const list = pm.get(k.slice(2));
        let p = list.at(-1);
        if (t) { const before = list.filter((x) => x.t <= t); p = before.length ? before.at(-1) : list[0]; }
        k = 'C:' + p.c; continue;
      }
      if (a.has(k)) { k = a.get(k); continue; }
      break;
    }
    return k;
  };
}
/** 라우터는 생산·수리 통틀어 한 제품에만 있음 → 다른 카메라와 같이 적힌 기록이 있으면 알려줌
 *  (그 라우터를 교체로 뺀 기록이 있으면 다시 쓴 걸로 보고 넘어감) */
function routerConflicts(devs, excludeRecId) {
  const removed = new Set();
  const addHist = (d) => (d.history || []).forEach((h) => { if (h.part === 'router' && h.from) removed.add(cmpSerial(h.from)); });
  state.sites.forEach((r) => (r.devices || []).forEach(addHist));
  devs.forEach(addHist);
  const seen = [];
  state.sites.forEach((r) => { if (r.id && r.id === excludeRecId) return; (r.devices || []).forEach((d) => { const rt = cmpSerial(d.router), c = cmpSerial(d.camera); if (rt && c) seen.push({ rt, c, cam: d.camera, where: `${r.kind === 'production' ? '🏭' : '🔧'} ${r.name} (${fmtYMD(r.startDate)})` }); }); });
  state.field.events.forEach((e) => { if (e.type !== 'add' || !e.dev) return; const rt = cmpSerial(e.dev.router), c = cmpSerial(e.dev.camera); if (rt && c) seen.push({ rt, c, cam: e.dev.camera, where: `📌 현장 확인 · ${e.site}` }); });
  const out = [];
  devs.forEach((d, i) => {
    const rt = cmpSerial(d.router), c = cmpSerial(d.camera);
    if (!rt || !c || removed.has(rt)) return;
    const x = seen.find((y) => y.rt === rt && y.c !== c);
    if (x) out.push({ i, router: d.router, camera: d.camera, other: x.cam, where: x.where });
  });
  return out;
}
function routerConflictText(list, withIndex = true) {
  return `⚠️ 라우터는 한 제품에만 있어야 하는데, 다른 카메라와 같이 적힌 기록이 있어요.\n\n${list.slice(0, 4).map((x) => `• ${withIndex ? `제품${x.i + 1} ` : ''}라우터 ${x.router} + 카메라 ${x.camera}\n   → ${x.where}에는 카메라 ${x.other}`).join('\n')}${list.length > 4 ? `\n…외 ${list.length - 4}건` : ''}\n\n번호를 잘못 적었을 수 있어요. 맞으면 '확인'을 눌러 주세요.\n(라우터를 빼서 다른 카메라에 옮긴 거라면 원래 제품에 🔁 라우터 교체를 기록해 두면 다음부터 안 물어봐요)`;
}
/** 아무 시리얼(카메라·라우터·유심·예전 부품)로 그 제품의 키 찾기 */
function unitKeyForSerial(q) {
  const c = cmpSerial(q);
  if (!c) return '';
  const resolve = unitAliases();
  const devMatch = (d) => d && (['camera', 'router', 'usim'].some((f) => cmpSerial(d[f]) === c) || (d.history || []).some((h) => cmpSerial(h.from) === c || cmpSerial(h.to) === c));
  for (const r of state.sites) for (const d of r.devices || []) if (devMatch(d) && unitKeyOf(d)) return resolve(unitKeyOf(d), recT(r));
  for (const e of state.field.events) if (e.type === 'add' && devMatch(e.dev) && unitKeyOf(e.dev)) return resolve(unitKeyOf(e.dev), evT(e));
  return '';
}
/** 검색어가 들어간 시리얼 후보 (일부만 입력했을 때) */
function traceSerialCandidates(q, max = 12) {
  const c = cmpSerial(q);
  if (c.length < 3) return [];
  const m = new Map();
  const add = (v, kind, where) => { const n = normSerial(v); if (n && cmpSerial(n).includes(c) && !m.has(n)) m.set(n, { serial: n, kind, where }); };
  state.sites.forEach((r) => (r.devices || []).forEach((d) => {
    add(d.camera, '📷', r.name); add(d.router, '📶', r.name); add(d.usim, '💳', r.name);
    (d.history || []).forEach((h) => { add(h.from, '🔁', r.name); add(h.to, '🔁', r.name); });
  }));
  state.field.events.forEach((e) => { if (e.type === 'add' && e.dev) { add(e.dev.camera, '📷', e.site); add(e.dev.router, '📶', e.site); } });
  return [...m.values()].sort((a, b) => cmpSerial(a.serial).indexOf(c) - cmpSerial(b.serial).indexOf(c) || a.serial.localeCompare(b.serial)).slice(0, max);
}
/** 제품마다 이벤트를 모아 지금 위치 계산 → Map(unitKey → unit) */
function fieldUnits() {
  const resolve = unitAliases();
  const today = todayKey();
  const units = new Map();
  const push = (key, ev) => {
    if (!key) return;
    key = resolve(key, ev.t);
    let u = units.get(key);
    if (!u) { u = { key, events: [], dev: null, devT: '' }; units.set(key, u); }
    u.events.push(ev);
    if (ev.dev && ev.t >= u.devT) { u.dev = ev.dev; u.devT = ev.t; }
  };
  state.sites.forEach((r) => {
    const c = pad15(r.createdAt);
    (r.devices || []).filter(deviceFilled).forEach((d, i) => {
      const k = unitKeyOf(d);
      if (!k) return;
      if (r.kind === 'production') {
        if (prodSite(r) && r.endDate && r.endDate <= today) push(k, { t: `${r.endDate}|${c}|5`, date: r.endDate, loc: siteKey(prodSite(r)), kind: 'prod', label: `생산 납품 · ${r.name}`, rec: r, dev: d });
        return;
      }
      const from = siteKey(r.name);
      (d.moves || []).forEach((mv) => mv.to && push(k, { t: `${mv.date || r.startDate}|${c}|0`, date: mv.date, loc: siteKey(mv.to), kind: 'move', label: `현장 이동 ${mv.from || '(모름)'} → ${mv.to}`, rec: r }));
      if (r.startDate > today) { push(k, { t: `${r.startDate}|${c}|0`, date: r.startDate, loc: from, kind: 'seen', label: `입고 예정 · ${r.name}`, rec: r, dev: d }); return; }
      push(k, { t: `${r.startDate}|${c}|1`, date: r.startDate, loc: LOC.company, origin: from, kind: 'in', label: `수리 입고 · ${r.name}`, rec: r, dev: d, idx: i });
      if (r.endDate && r.endDate <= today) {
        const failedHere = d.failed && d.failDisp === 'company';
        const to = failedHere ? LOC.failed : siteKey(d.shipTo || r.name);
        push(k, { t: `${r.endDate}|${c}|5`, date: r.endDate, loc: to, kind: 'out', label: failedHere ? '수리 불가 · 회사 처리' : `수리 출고 → ${d.shipTo || r.name}`, rec: r, dev: d, idx: i });
      }
    });
  });
  state.field.events.forEach((e) => {
    const c = pad15(e.createdAt);
    const d0 = e.date || keyDate(e.createdAt);
    if (e.type === 'add') push(unitKeyOf(e.dev), { t: `${d0}|${c}|3`, date: e.date, loc: siteKey(e.site), kind: 'add', label: `현장에서 확인 · ${e.site}`, ev: e, dev: e.dev });
    else if (e.type === 'move') push(e.key, { t: `${d0}|${c}|3`, date: e.date, loc: siteKey(e.to), kind: 'move', label: `현장 이동 ${e.from || '(모름)'} → ${e.to}`, ev: e });
    else if (e.type === 'dispose') push(e.key, { t: `${d0}|${c}|3`, date: e.date, loc: LOC.disposed, kind: 'dispose', label: `폐기 · ${e.site || ''}`, ev: e, from: siteKey(e.site) });
  });
  for (const u of units.values()) {
    u.events.sort((a, b) => a.t.localeCompare(b.t));
    const last = u.events.at(-1);
    u.loc = last.loc;
    u.last = last;
    u.sites = new Set(u.events.flatMap((e) => [e.loc, e.origin, e.from]).filter((x) => x && !x.startsWith('@')));
  }
  return units;
}
function unitLabel(u) {
  const d = u.dev || {};
  return { model: d.model || '제품', camera: d.camera || (u.key.startsWith('C:') ? u.key.slice(2) : ''), router: d.router || (u.key.startsWith('R:') ? u.key.slice(2) : '') };
}
/** 현장 하나의 현황 */
function siteStock(k, units = fieldUnits()) {
  const here = [], atCompany = [], gone = [];
  for (const u of units.values()) {
    if (u.loc === k) here.push(u);
    else if (u.sites.has(k) || u.events.some((e) => e.origin === k || e.from === k)) {
      // 이 현장에서 나간 제품: 마지막으로 이 현장과 관련된 뒤 어디로 갔는지
      const lastHere = [...u.events].reverse().find((e) => e.loc === k || e.origin === k || e.from === k);
      if (!lastHere) continue;
      if (u.loc === LOC.company && u.last.origin === k) atCompany.push(u);
      else gone.push(u);
    }
  }
  const byT = (a, b) => b.last.t.localeCompare(a.last.t);
  return { here: here.sort(byT), atCompany: atCompany.sort(byT), gone: gone.sort(byT) };
}
function siteHereCount(k, units) { let n = 0; for (const u of units.values()) if (u.loc === k) n++; return n; }

/* ---------- 현장 이름 바꾸기 · 합치기 ---------- */
function renameSite(oldKey, newName) {
  newName = newName.trim();
  const nk = siteKey(newName);
  const fix = (v) => (siteKey(v) === oldKey ? newName : v);
  let n = 0;
  state.sites.forEach((r) => {
    let changed = false;
    if (r.kind === 'repair' && siteKey(r.name) === oldKey) { r.name = newName; changed = true; }
    if (r.kind === 'production' && siteKey(prodSite(r)) === oldKey) { if (r.address) r.address = newName; else r.bizName = newName; changed = true; }
    (r.devices || []).forEach((d) => {
      if (d.shipTo && siteKey(d.shipTo) === oldKey) { d.shipTo = newName; changed = true; }
      (d.moves || []).forEach((m) => { if (siteKey(m.from) === oldKey || siteKey(m.to) === oldKey) { m.from = fix(m.from); m.to = fix(m.to); changed = true; } });
    });
    if (r.quote && siteKey(r.quote.to) === oldKey) r.quote.to = newName;
    if (changed) { r.updatedAt = Date.now(); n++; }
  });
  state.field.events.forEach((e) => { ['site', 'from', 'to'].forEach((f) => { if (e[f] && siteKey(e[f]) === oldKey) e[f] = newName; }); });
  (state.contacts || []).forEach((c) => { if (c.kind === 'repair' && siteKey(c.company) === oldKey) c.company = newName; });
  const meta = state.field.meta;
  const om = meta[oldKey] || {};
  if (oldKey !== nk) {
    const nm = meta[nk] || {};
    meta[nk] = { ...om, ...nm, memo: [nm.memo, om.memo].filter(Boolean).join(' / ') || undefined, total: nm.total || om.total };
    delete meta[oldKey];
  }
  meta[nk] = { ...(meta[nk] || {}), name: newName };
  saveSites(); saveContacts(); saveField();
  return n;
}

/* ---------- 이벤트 추가 ---------- */
function addFieldEvent(e) {
  state.field.events.push({ id: uid(), createdAt: Date.now(), ...e });
  saveField();
}

/* ---------- 현장 화면 ---------- */
state.siteKey = state.siteKey || '';
function openSite(name) { state.siteKey = siteKey(name); go('site'); }
function siteOptionsHTML(curKey, bizHint, selected = '') {
  const list = [...allSites().values()].filter((s) => s.key !== curKey);
  const same = list.filter((s) => bizHint && bizKey(s.biz) === bizKey(bizHint)).sort((a, b) => a.name.localeCompare(b.name));
  const other = list.filter((s) => !same.includes(s)).sort((a, b) => a.name.localeCompare(b.name));
  const opt = (s) => `<option value="${escapeHTML(s.name)}" ${siteKey(selected) === s.key ? 'selected' : ''}>${escapeHTML(s.name)}${isSiteClosed(s.key) ? ' (종료)' : ''}</option>`;
  return `${same.length ? `<optgroup label="같은 회사 · ${escapeHTML(bizHint)}">${same.map(opt).join('')}</optgroup>` : ''}${other.length ? `<optgroup label="${same.length ? '다른 회사 / 회사 미입력' : '현장'}">${other.map(opt).join('')}</optgroup>` : ''}`;
}
function unitRowHTML(u, k, mode) {
  const l = unitLabel(u);
  const e = u.last;
  const openDate = u.events.map((x) => x.dev?.openDate).filter(Boolean).at(-1);
  const where = mode === 'gone' ? (u.loc.startsWith('@') ? LOC_LABEL[u.loc] : (allSites().get(u.loc)?.name || u.loc)) : '';
  const how = mode === 'here' ? ({ out: '수리 후 출고', add: '현장에서 확인 (직접 등록)', move: '다른 현장에서 이동해 옴', prod: '생산 납품', seen: '입고 예정' }[e.kind] || '') : mode === 'company' ? (e.rec && siteStatus(e.rec) === 'hold' ? '💤 보류 (회사에 있음)' : '수리 중 (아직 출고 전)') : `→ ${where}`;
  return `<div class="unit-row ${mode}">
    <button type="button" class="unit-main" data-unit-trace="${escapeHTML(l.camera || l.router)}">
      <b>${escapeHTML(l.model)}</b>
      <span class="mono">${l.camera ? `📷 ${escapeHTML(l.camera)}` : ''}${l.router ? ` 📶 ${escapeHTML(l.router)}` : ''}</span>
      <small>${escapeHTML(how)}${e.date ? ` · ${fmtYMD(e.date)}` : ' · 날짜 모름'}${e.ev?.note ? ` · ${escapeHTML(e.ev.note)}` : ''}${openDate ? ` · 개통 ${fmtYMD(openDate)}` : ''}</small>
    </button>
    ${mode === 'here' ? `<div class="unit-acts">
      <button type="button" class="act-btn" data-unit-move="${escapeHTML(u.key)}">🚚 이동</button>
      <button type="button" class="act-btn del" data-unit-dispose="${escapeHTML(u.key)}">폐기</button>
      ${e.kind === 'add' ? `<button type="button" class="act-btn" data-ev-del="${e.ev.id}" title="직접 등록 취소">등록 취소</button>` : ''}
    </div>` : ''}
    ${mode === 'gone' && (e.kind === 'move' || e.kind === 'dispose') && e.ev ? `<div class="unit-acts"><button type="button" class="act-btn" data-ev-del="${e.ev.id}">되돌리기</button></div>` : ''}
  </div>`;
}
function renderSite() {
  const k = state.siteKey;
  const s = allSites().get(k);
  if (!s) { viewEl.innerHTML = '<p class="empty">현장을 찾을 수 없어요.</p>'; return; }
  const units = fieldUnits();
  const st = siteStock(k, units);
  const meta = s.meta || {};
  const total = Number(meta.total) || 0;
  const closed = meta.closed;
  const recs = [...s.repairs, ...s.prods].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '') || (b.createdAt || 0) - (a.createdAt || 0));
  const nRep = s.repairs.length, nProd = s.prods.length;
  viewEl.innerHTML = `
    <div class="sub-head"><button type="button" class="icon-btn" data-go="sites" aria-label="뒤로">‹</button><h2>${s.bizOnly ? '📦' : '🏗️'} ${escapeHTML(s.name)}${s.bizOnly ? ' <small class="muted">(현장 미정)</small>' : ''}</h2></div>
    ${s.bizOnly ? '<p class="hint card-hint">납품처에 <b>회사명만</b> 적은 제품이에요. 실제 현장을 알게 되면 제품의 <b>🚚 이동</b>으로 옮겨 주세요.</p>' : ''}
    <section class="card site-hero ${closed ? 'closed' : ''}">
      <div class="site-hero-top">
        <span class="biz-link">${s.biz ? `🏢 ${escapeHTML(s.biz)}` : '<span class="muted">🏢 회사명 없음</span>'}</span>
        <span class="site-state ${closed ? 'closed' : ''}">${closed ? `🏁 종료${closed !== 'Y' ? ` ${fmtYMD(closed)}` : ''}` : '🟢 운영 중'}</span>
      </div>
      <div class="stock-stats">
        <div><b>${st.here.length}${total ? `<small>/${total}</small>` : ''}</b><span>현장에 있음</span></div>
        <div><b>${st.atCompany.length}</b><span>회사에서 수리 중</span></div>
        <div><b>${st.gone.length}</b><span>나간 제품</span></div>
      </div>
      ${total ? `<div class="stock-bar"><i style="width:${Math.min(100, Math.round((st.here.length / total) * 100))}%"></i></div><p class="hint" style="margin:4px 0 0">전체 ${total}대 중 ${st.here.length}대 확인 · 아직 모르는 제품 ${Math.max(0, total - st.here.length)}대</p>` : ''}
      ${(() => { const nvr = siteNvr(s.name); return nvr ? `<p class="site-memo">🖥️ NVR FEN <span class="mono">${escapeHTML(nvr)}</span></p>` : '<p class="site-memo muted">🖥️ NVR FEN 아직 없음 · 설치 후 <b>🖥️ NVR</b> 버튼으로 적어 주세요</p>'; })()}
      ${meta.memo ? `<p class="site-memo">📝 ${escapeHTML(meta.memo)}</p>` : ''}
      <div class="site-new-btns">
        <button type="button" class="btn btn-primary" data-site-new="repair">🔧 수리 입고</button>
        <button type="button" class="btn btn-primary alt" data-site-new="production">🏭 생산 납품</button>
      </div>
      <div class="device-actions site-acts">
        <button type="button" class="act-btn" data-site-nvr>🖥️ NVR</button>
        <button type="button" class="act-btn" data-site-total>🔢 전체 대수</button>
        <button type="button" class="act-btn" data-site-biz>🏢 회사</button>
        <button type="button" class="act-btn" data-site-memo>📝 메모</button>
        <button type="button" class="act-btn ${state.field.meta[k]?.geo ? 'on' : ''}" data-site-geo>📍 위치${state.field.meta[k]?.geo ? ' ✓' : ''}</button>
        <button type="button" class="act-btn" data-site-report>📄 고객 보고서</button>
        <button type="button" class="act-btn" data-site-rename>✏️ 이름·합치기</button>
        <button type="button" class="act-btn ${closed ? 'on' : 'del'}" data-site-close>${closed ? '↩ 종료 취소' : '🏁 현장 종료'}</button>
        <button type="button" class="act-btn del" data-site-remove>🗑 현장 삭제</button>
      </div>
    </section>
    ${closed && st.here.length ? `<section class="card close-warn">
      <b>🏁 종료된 현장에 남은 제품 ${st.here.length}대</b>
      <p class="hint" style="margin:4px 0 8px">다른 현장으로 옮겼으면 <b>🚚 이동</b>, 그 현장에서 버렸으면 <b>폐기</b>로 정리해 주세요.</p>
      <div class="setting-row"><button type="button" class="btn btn-ghost" data-site-dispose-all>남은 제품 모두 폐기</button><button type="button" class="btn btn-primary" data-site-move-all>모두 다른 현장으로</button></div>
    </section>` : ''}
    <section class="card">
      <h3>🗂️ 이 현장 이력 <small class="muted">${nProd ? `🏭 납품 ${nProd}건` : ''}${nProd && nRep ? ' · ' : ''}${nRep ? `🔧 수리 ${nRep}건` : ''}</small></h3>
      ${recs.length ? `<div class="site-mini-list">${recs.map(siteMiniHTML).join('')}</div>` : '<p class="hint" style="margin:0">아직 이 현장의 생산 납품이나 수리 기록이 없어요. 위의 <b>🔧 수리 입고</b>, <b>🏭 생산 납품</b>으로 바로 적을 수 있어요.</p>'}
    </section>
    ${st.atCompany.length ? `<section class="card"><h3>🔧 우리 회사에 들어와 있음 <small class="muted">${st.atCompany.length}대</small></h3><div class="unit-list">${st.atCompany.map((u) => unitRowHTML(u, k, 'company')).join('')}</div></section>` : ''}
    <section class="card">
      <h3>📍 지금 현장에 있는 제품 <small class="muted">${st.here.length}대</small></h3>
      <button type="button" class="btn btn-primary btn-block site-add-btn" data-site-add>＋ 현장에서 확인한 제품 추가</button>
      ${st.here.length ? `<div class="unit-list">${st.here.map((u) => unitRowHTML(u, k, 'here')).join('')}</div>` : '<p class="hint" style="margin:0">아직 확인된 제품이 없어요. 수리해서 출고하거나, 현장에서 본 제품을 <b>＋ 제품 추가</b>로 적어 주세요.</p>'}
    </section>
    ${st.gone.length ? `<section class="card"><h3>📤 이 현장에서 나간 제품 <small class="muted">${st.gone.length}대</small></h3><div class="unit-list">${st.gone.map((u) => unitRowHTML(u, k, 'gone')).join('')}</div></section>` : ''}
    `;
}

/* ---------- 작은 입력 창 (제품 추가 · 이동 · 폐기 · 종료) ---------- */
const fieldSheet = document.createElement('dialog');
fieldSheet.className = 'sheet field-sheet';
fieldSheet.innerHTML = '<form class="sheet-body" id="fieldForm" method="dialog" autocomplete="off"></form>';
document.body.appendChild(fieldSheet);
const fieldForm = fieldSheet.querySelector('form');
let fieldAction = null;
function openFieldSheet(title, bodyHTML, onSubmit, submitLabel = '저장') {
  fieldAction = onSubmit;
  fieldForm.innerHTML = `
    <div class="sheet-head"><h2>${title}</h2><button type="button" class="icon-btn" data-field-close aria-label="닫기">✕</button></div>
    ${bodyHTML}
    <div class="sheet-actions"><button type="button" class="btn btn-ghost" data-field-close>취소</button><button type="submit" class="btn btn-primary">${submitLabel}</button></div>`;
  fieldSheet.showModal();
}
const dateFieldHTML = (label = '날짜') => `<label class="field"><span>${label} <small class="muted">(모르면 비워 두세요)</small></span><input type="date" name="date" /></label>`;
function siteSelectHTML(curKey, bizHint, label = '옮긴 현장') {
  return `<label class="field"><span>${label}</span>
    <select name="toSel"><option value="">현장 선택</option>${siteOptionsHTML(curKey, bizHint)}<option value="__new">＋ 새 현장 직접 입력</option></select></label>
    <label class="field" data-newsite hidden><span>새 현장 이름</span><input name="toNew" placeholder="예) 대한건설 평택 현장" /></label>`;
}
function pickedSite(f) { return f.toSel.value === '__new' ? canonicalSiteName(f.toNew.value) : f.toSel.value; }
fieldSheet.addEventListener('change', (ev) => {
  if (ev.target.name === 'toSel') { const box = fieldForm.querySelector('[data-newsite]'); box.hidden = ev.target.value !== '__new'; if (!box.hidden) fieldForm.toNew.focus(); }
});
fieldSheet.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-field-close]')) { fieldSheet.close(); return; }
  const qr = ev.target.closest('[data-field-qr]');
  if (qr) openQR(fieldForm.querySelector(`[name=${qr.dataset.fieldQr}]`));
});
fieldForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  if (fieldAction && fieldAction(fieldForm) !== false) { fieldSheet.close(); render(); }
});

function openAddUnit(site) {
  const models = [...new Set(state.sites.flatMap((r) => (r.devices || []).map((d) => (d.model || '').trim())).filter(Boolean))];
  const makers = [...new Set(state.sites.flatMap((r) => (r.devices || []).map((d) => (d.maker || '').trim())).filter(Boolean))];
  openFieldSheet(`＋ 현장 제품 추가`, `
    <p class="hint" style="margin:-6px 0 10px"><b>${escapeHTML(site.name)}</b>에서 확인한 제품을 적어요. 수리하지 않은 제품도 적어 두면 현장 대수에 들어가요.</p>
    <label class="field"><span>제품명(모델)</span><input name="model" list="dl-field-models" placeholder="예) C72" /></label>
    <datalist id="dl-field-models">${models.map((m) => `<option value="${escapeHTML(m)}">`).join('')}</datalist>
    <div class="setting-row">
      <label class="field"><span>🏭 카메라 제조사</span><input name="maker" list="dl-field-makers" placeholder="제조사" autocomplete="off" /></label>
      <label class="field"><span>🌐 카메라 IP</span><input name="cameraIp" class="mono" inputmode="decimal" spellcheck="false" autocomplete="off" placeholder="192.168.0.10" /></label>
    </div>
    <datalist id="dl-field-makers">${makers.map((m) => `<option value="${escapeHTML(m)}">`).join('')}</datalist>
    <label class="field"><span class="field-head"><i>📷 카메라 S/N</i><button type="button" class="mini-btn qr-btn" data-field-qr="camera">▦ QR</button></span><input name="camera" class="mono" autocapitalize="characters" spellcheck="false" /></label>
    <label class="field"><span>📶 라우터 S/N</span><input name="router" class="mono" autocapitalize="characters" spellcheck="false" /></label>
    <label class="field"><span>📅 라우터 개통일 (모르면 비워 두세요)</span><input type="date" name="openDate" /></label>
    ${dateFieldHTML('확인한 날짜')}
    <label class="field"><span>메모 (선택)</span><input name="note" placeholder="예) 3층 복도, 점검 때 확인" /></label>`, (f) => {
    const dev = { model: f.model.value.trim(), camera: normSerial(f.camera.value), router: normSerial(f.router.value), ...(f.maker.value.trim() ? { maker: f.maker.value.trim() } : {}), ...(f.cameraIp.value.trim() ? { cameraIp: f.cameraIp.value.trim() } : {}), ...(f.openDate.value ? { openDate: f.openDate.value } : {}) };
    if (!dev.camera && !dev.router) { alert('카메라나 라우터 시리얼 중 하나는 적어 주세요.'); f.camera.focus(); return false; }
    const rc = routerConflicts([dev], null);
    if (rc.length && !confirm(routerConflictText(rc, false))) return false;
    const units = fieldUnits();
    const u = units.get(unitAliases()(unitKeyOf(dev)));
    if (u && u.loc === site.key) { alert('이 제품은 이미 이 현장에 있는 걸로 기록돼 있어요.'); return false; }
    if (u && !confirm(`이 제품은 지금 '${u.loc.startsWith('@') ? LOC_LABEL[u.loc] : allSites().get(u.loc)?.name}'에 있는 걸로 기록돼 있어요.\n'${site.name}'에서 확인한 걸로 적을까요? (위치가 이 현장으로 바뀌어요)`)) return false;
    addFieldEvent({ type: 'add', site: site.name, dev, date: f.date.value, note: f.note.value.trim() });
    toast(`📍 ${site.name}에 제품을 추가했어요`);
  }, '추가');
}
function openMoveUnits(site, keys) {
  openFieldSheet(`🚚 다른 현장으로 이동 ${keys.length > 1 ? `(${keys.length}대)` : ''}`, `
    <p class="hint" style="margin:-6px 0 10px"><b>${escapeHTML(site.name)}</b>에서 다른 현장으로 바로 옮긴 걸 기록해요. 같은 회사 현장이 먼저 보여요.</p>
    ${siteSelectHTML(site.key, site.biz)}
    ${dateFieldHTML('옮긴 날짜')}
    <label class="field"><span>메모 (선택)</span><input name="note" placeholder="예) 현장 종료로 이동, 담당자에게 들음" /></label>`, (f) => {
    const to = pickedSite(f);
    if (!to) { alert('옮긴 현장을 골라 주세요.'); return false; }
    if (siteKey(to) === site.key) { alert('지금 현장과 같은 현장이에요. 다른 현장을 골라 주세요.'); return false; }
    keys.forEach((key) => addFieldEvent({ type: 'move', key, from: site.name, to, date: f.date.value, note: f.note.value.trim() }));
    if (!siteInfo(to)?.biz && site.biz) siteMeta(siteKey(to)).biz = site.biz, saveField();
    toast(`🚚 ${keys.length}대 → ${to}`);
  }, '이동 기록');
}
function openDisposeUnits(site, keys) {
  openFieldSheet(`폐기 ${keys.length > 1 ? `(${keys.length}대)` : ''}`, `
    <p class="hint" style="margin:-6px 0 10px"><b>${escapeHTML(site.name)}</b>에서 버린 제품으로 기록해요. 현장 대수에서 빠져요.</p>
    ${dateFieldHTML('폐기한 날짜')}
    <label class="field"><span>메모 (선택)</span><input name="note" placeholder="예) 현장 종료 후 철거·폐기" /></label>`, (f) => {
    keys.forEach((key) => addFieldEvent({ type: 'dispose', key, site: site.name, date: f.date.value, note: f.note.value.trim() }));
    toast(`폐기로 기록했어요 · ${keys.length}대`);
  }, '폐기로 기록');
}

viewEl.addEventListener('click', (ev) => {
  if (state.view !== 'site') return;
  const t = ev.target;
  const s = allSites().get(state.siteKey);
  if (!s) return;
  const meta = () => siteMeta(s.key);
  const done = () => { saveField(); render(); };
  if (t.closest('[data-site-add]')) { openAddUnit(s); return; }
  if (t.closest('[data-site-nvr]')) {
    const cur = siteNvr(s.name);
    const v = prompt(`'${s.name}' NVR FEN 번호\n(설치 후 알게 되면 적어 주세요. 비우면 지워요)`, cur);
    if (v === null) return;
    const m = meta(); const nv = normSerial(v);
    if (nv) { m.nvr = nv; m.nvrDate = todayKey(); m.nvrT = Date.now(); toast(`🖥️ NVR FEN '${nv}' 저장`); }
    else { delete m.nvr; delete m.nvrDate; delete m.nvrT; toast(siteNvr(s.name) ? '현장에 적은 NVR을 지웠어요 (수리·생산 기록에 적힌 번호는 남아 있어요)' : 'NVR FEN을 지웠어요'); }
    done(); return;
  }
  const sn = t.closest('[data-site-new]');
  if (sn) { openRecordForSite(s, sn.dataset.siteNew); return; }
  const mv = t.closest('[data-unit-move]');
  if (mv) { openMoveUnits(s, [mv.dataset.unitMove]); return; }
  const dp = t.closest('[data-unit-dispose]');
  if (dp) { openDisposeUnits(s, [dp.dataset.unitDispose]); return; }
  const here = () => siteStock(s.key).here.map((u) => u.key);
  if (t.closest('[data-site-move-all]')) { openMoveUnits(s, here()); return; }
  if (t.closest('[data-site-dispose-all]')) { openDisposeUnits(s, here()); return; }
  const ed = t.closest('[data-ev-del]');
  if (ed) {
    const e = state.field.events.find((x) => x.id === ed.dataset.evDel);
    if (!e || !confirm(e.type === 'add' ? '직접 등록한 이 제품을 지울까요?' : '이 기록을 지우고 되돌릴까요?')) return;
    snapBefore('현장 기록 지우기 전');
    state.field.events = state.field.events.filter((x) => x !== e);
    done(); return;
  }
  if (t.closest('[data-site-remove]')) { removeSiteFlow(s); return; }
  const tr = t.closest('[data-unit-trace]');
  if (tr) { openTrace(tr.dataset.unitTrace); return; }
  if (t.closest('[data-site-total]')) {
    const v = prompt(`'${s.name}' 현장 전체 제품 대수 (알면 적어 주세요, 모르면 비워 두세요)`, meta().total || '');
    if (v == null) return;
    const n = parseInt(String(v).replace(/[^\d]/g, ''), 10);
    if (n > 0) meta().total = n; else delete meta().total;
    done(); return;
  }
  if (t.closest('[data-site-memo]')) {
    const v = prompt(`'${s.name}' 메모`, meta().memo || '');
    if (v == null) return;
    if (v.trim()) meta().memo = v.trim(); else delete meta().memo;
    done(); return;
  }
  if (t.closest('[data-site-biz]')) {
    openFieldSheet('🏢 현장 회사', `<label class="field"><span>회사명</span><input name="biz" list="dl-biz2" value="${escapeHTML(s.biz)}" placeholder="예) 대한건설" /></label>
      <datalist id="dl-biz2">${bizNameList().map((v) => `<option value="${escapeHTML(v)}">`).join('')}</datalist>
      <label class="check-row"><input type="checkbox" name="all" checked /> <span>이 현장의 수리 기록 회사명도 같이 바꾸기</span></label>`, (f) => {
      const v = canonicalBizName(f.biz.value);
      meta().biz = v;
      if (f.all.checked) state.sites.forEach((r) => { if (r.kind === 'repair' && siteKey(r.name) === s.key) { r.bizName = v; r.updatedAt = Date.now(); } });
      saveSites(); saveField();
    });
    return;
  }
  if (t.closest('[data-site-rename]')) {
    openFieldSheet('✏️ 현장 이름 · 합치기', `
      <p class="hint" style="margin:-6px 0 10px">이름을 바꾸면 이 현장의 수리 기록·이동 기록에 모두 반영돼요. <b>다른 현장을 고르면 하나로 합쳐져요.</b> (같은 현장을 다르게 적었을 때)</p>
      <label class="field"><span>새 이름</span><input name="name" value="${escapeHTML(s.name)}" /></label>
      <label class="field"><span>또는 이 현장과 합치기</span><select name="merge"><option value="">합치지 않음</option>${siteOptionsHTML(s.key, s.biz)}</select></label>`, (f) => {
      const target = f.merge.value || f.name.value.trim();
      if (!target) return false;
      const tk = siteKey(target);
      const exists = allSites().get(tk);
      if (tk === s.key && target === s.name) return;
      if (exists && tk !== s.key && !confirm(`'${s.name}'을(를) '${exists.name}'에 합칠까요?\n두 현장의 기록이 하나로 모여요.`)) return false;
      const n = renameSite(s.key, exists && tk !== s.key ? exists.name : target);
      state.siteKey = tk;
      toast(`${exists && tk !== s.key ? '합쳤어요' : '이름을 바꿨어요'} · 기록 ${n}건 반영`, 2600);
    });
    return;
  }
  if (t.closest('[data-site-close]')) {
    if (meta().closed) {
      if (!confirm('현장 종료를 취소할까요?')) return;
      delete meta().closed; delete meta().closeNote; done(); return;
    }
    openFieldSheet('🏁 현장 종료', `
      <p class="hint" style="margin:-6px 0 10px">현장이 끝났으면 종료로 표시해요. 남아 있는 제품은 나중에 <b>이동</b>이나 <b>폐기</b>로 정리할 수 있어요.</p>
      ${dateFieldHTML('종료일')}
      <label class="field"><span>메모 (선택)</span><input name="note" placeholder="예) 준공 완료" /></label>`, (f) => {
      meta().closed = f.date.value || 'Y';
      if (f.note.value.trim()) meta().closeNote = f.note.value.trim();
      saveField();
    }, '종료로 표시');
  }
});

/** 현장을 쓰는 곳 세기 */
function siteRefs(k) {
  const r = { recs: 0, prods: 0, ship: 0, moves: 0, events: [] };
  state.sites.forEach((x) => {
    if (x.kind === 'repair' && siteKey(x.name) === k) r.recs++;
    if (x.kind === 'production' && siteKey(prodSite(x)) === k) r.prods++;
    (x.devices || []).forEach((d) => {
      if (d.shipTo && siteKey(d.shipTo) === k) r.ship++;
      (d.moves || []).forEach((m) => { if (siteKey(m.from) === k || siteKey(m.to) === k) r.moves++; });
    });
  });
  r.events = state.field.events.filter((e) => [e.site, e.from, e.to].some((v) => v && siteKey(v) === k));
  return r;
}
function removeSiteFlow(s) {
  const r = siteRefs(s.key);
  const block = [r.recs && `수리 기록 ${r.recs}건`, r.prods && `생산 기록(납품처) ${r.prods}건`, r.ship && `이 현장으로 출고한 제품 ${r.ship}대`, r.moves && `수리 기록 안의 현장 이동 ${r.moves}건`].filter(Boolean);
  if (block.length) {
    alert(`이 현장을 쓰는 기록이 있어서 바로 지울 수 없어요.\n\n• ${block.join('\n• ')}\n\n같은 현장을 다르게 적은 거라면 ✏️ 이름·합치기로 합쳐 주세요.\n아니면 그 기록을 먼저 고치거나 지워 주세요.`);
    return;
  }
  const n = r.events.length;
  const mv = r.events.filter((e) => e.type === 'move' && siteKey(e.to) === s.key).length;
  if (!confirm(`'${s.name}' 현장을 지울까요?${n ? `\n\n현장에서 적은 기록 ${n}건(직접 등록·이동·폐기)도 같이 지워져요.` : ''}${mv ? `\n이 현장으로 옮긴 기록 ${mv}건이 지워지면 그 제품은 원래 현장에 있는 걸로 돌아가요.` : ''}`)) return;
  snapBefore(`현장 '${s.name}' 삭제 전`);
  const ids = new Set(r.events.map((e) => e.id));
  state.field.events = state.field.events.filter((e) => !ids.has(e.id));
  delete state.field.meta[s.key];
  saveField();
  toast(`🗑 '${s.name}' 현장을 지웠어요`);
  go('biz');
}
/** 회사명도 띄어쓰기 무시하고 기존 이름으로 맞춤 */
function canonicalBizName(v) {
  v = (v || '').trim();
  const hit = bizNameList().find((x) => siteKey(x) === siteKey(v));
  return hit || v;
}

/* ---------- 수리 기록 폼: 현장명·회사명 자동 맞춤 ---------- */
siteForm.addEventListener('change', (ev) => {
  if (!siteDraft) return;
  if (ev.target.name === 'name' && siteDraft.kind === 'repair') {
    const v = ev.target.value.trim();
    const c = canonicalSiteName(v, siteDraft.id);
    if (c && c !== v) { ev.target.value = c; toast(`기존 현장 '${c}'(으)로 맞췄어요`, 2400); }
    const s = siteInfo(c);
    if (s?.biz && siteForm.bizName && !siteForm.bizName.value.trim()) { siteForm.bizName.value = s.biz; }
    if (s && isSiteClosed(s.key)) toast('🏁 종료로 표시된 현장이에요', 2400);
    // NVR FEN은 현장당 하나 → 비어 있으면 그 현장 기록에서 가져옴
    const nvr = siteNvr(c, siteDraft.id);
    // 자동으로 넣었던 NVR(다른 현장 것)이면 새 현장 것으로 바꿈
    if (siteForm.nvrFen && lastAutoNvr && siteForm.nvrFen.value.trim() === lastAutoNvr && lastAutoNvr !== nvr) { siteForm.nvrFen.value = ''; lastAutoNvr = ''; }
    if (nvr && siteForm.nvrFen && !siteForm.nvrFen.value.trim()) {
      lastAutoNvr = nvr; siteForm.nvrFen.value = nvr; siteForm.nvrFen.classList.remove('filled'); void siteForm.nvrFen.offsetWidth; siteForm.nvrFen.classList.add('filled'); toast(`🖥️ 이 현장 NVR FEN '${nvr}'을(를) 넣었어요`, 2400); }
    refreshShipTo();
  }
  if (ev.target.name === 'address' && siteDraft.kind === 'production') {
    const v = ev.target.value.trim();
    const c = canonicalSiteName(v, siteDraft.id);
    if (c && c !== v) { ev.target.value = c; toast(`기존 현장 '${c}'(으)로 맞췄어요`, 2400); }
    const s = siteInfo(c);
    if (s?.biz && !s.bizOnly && siteForm.bizName && !siteForm.bizName.value.trim()) siteForm.bizName.value = s.biz;
    if (s && isSiteClosed(s.key)) toast('🏁 종료로 표시된 현장이에요', 2400);
    updateSiteMatch();
  }
  if (ev.target.name === 'name' && siteDraft.kind === 'repair') updateSiteMatch();
  if (ev.target.name === 'bizName') {
    const v = ev.target.value.trim();
    const c = canonicalBizName(v);
    if (c && c !== v) { ev.target.value = c; toast(`기존 회사 '${c}'(으)로 맞췄어요`); }
    refreshShipTo();
  }
  if (ev.target.dataset?.dev === 'shipTo' && ev.target.value === '__new') {
    const n = (prompt('출고할 새 현장 이름') || '').trim();
    const sel = ev.target;
    if (!n) { sel.value = ''; return; }
    const c = canonicalSiteName(n);
    if (siteKey(c) === siteKey(siteForm.name.value)) { sel.value = ''; toast('지금 현장이라 \'이 현장으로\'로 둘게요'); return; }
    if (![...sel.options].some((o) => o.value === c)) sel.insertAdjacentHTML('afterbegin', `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`);
    sel.value = c;
  }
});
let lastAutoNvr = '';
function resetAutoNvr() { lastAutoNvr = ''; }
/** 현장의 NVR FEN (가장 최근 기록 기준) */
function siteNvr(name, excludeId) {
  const k = siteKey(name);
  if (!k) return '';
  const list = state.sites.filter((r) => r.id !== excludeId && (r.nvrFen || '').trim() && siteKey(r.kind === 'production' ? prodSite(r) : r.name) === k)
    .map((r) => ({ v: r.nvrFen.trim(), d: r.kind === 'production' ? (r.endDate || r.startDate || '') : (r.startDate || ''), t: r.updatedAt || r.createdAt || 0 }));
  const m = state.field.meta[k];
  if (m?.nvr) list.push({ v: m.nvr, d: m.nvrDate || '', t: m.nvrT || 0 });
  list.sort((a, b) => b.d.localeCompare(a.d) || b.t - a.t);
  return list[0]?.v || '';
}
/** 적은 현장명이 기존 현장인지 알려 주는 한 줄 */
function siteMatchText(name, excludeId, kind) {
  const v = (name || '').trim();
  if (!v) return kind === 'production' ? '현장명을 비우면 회사명 아래 <b>현장 미정</b>으로 들어가요.' : '';
  const s = allSites().get(siteKey(v));
  const reps = s ? s.repairs.filter((r) => r.id !== excludeId).length : 0;
  const prods = s ? s.prods.filter((r) => r.id !== excludeId).length : 0;
  const tail = kind === 'production' ? ' · <b>생산 완료일</b>을 적으면 제품이 이 현장으로 들어가요' : '';
  if (s && (reps || prods || state.field.meta[s.key] || siteHereCount(s.key, fieldUnits())))
    return `✓ 기존 현장 <b>${escapeHTML(s.name)}</b>${s.biz && !s.bizOnly ? ` (${escapeHTML(s.biz)})` : ''}에 들어가요${reps || prods ? ` · ${[prods ? `납품 ${prods}건` : '', reps ? `수리 ${reps}건` : ''].filter(Boolean).join(' · ')}` : ''}${tail}`;
  return `🆕 새 현장으로 만들어져요. 이미 있는 현장이면 <b>▾ 기존 현장</b>에서 골라 주세요.`;
}
function updateSiteMatch() {
  if (!siteDraft) return;
  const el = siteForm.querySelector('.site-match');
  if (!el) return;
  const prod = siteDraft.kind === 'production';
  const v = prod ? siteForm.address.value : siteForm.name.value;
  el.innerHTML = siteMatchText(v, siteDraft.id, siteDraft.kind);
  el.classList.toggle('new', el.textContent.startsWith('🆕'));
}
siteForm.addEventListener('input', (ev) => { if (ev.target.name === 'address' || ev.target.name === 'name') updateSiteMatch(); });
/** 현장명 칸 드롭다운: 띄어쓰기·대소문자 무시로 비슷한 기존 현장 */
function siteComboItems(q, excludeId) {
  const lq = looseKey(q);
  const biz = siteForm.bizName ? bizKey(siteForm.bizName.value) : '';
  const out = [];
  for (const s of allSites().values()) {
    if (s.bizOnly) continue;
    const reps = s.repairs.filter((r) => r.id !== excludeId).length, prods = s.prods.filter((r) => r.id !== excludeId).length;
    if (!reps && !prods && !state.field.meta[s.key]) continue;
    const lk = looseKey(s.name);
    const score = !lq ? 1 : lk === lq ? 4 : lk.startsWith(lq) ? 3 : lk.includes(lq) ? 2 : 0;
    if (!score) continue;
    out.push({ s, reps, prods, score: score + (biz && bizKey(s.biz) === biz ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name, 'ko')).slice(0, 12);
}
function openSiteCombo(inp) {
  const box = inp.closest('.field').querySelector('.site-combo');
  if (!box || !siteDraft) return;
  const v = inp.value.trim();
  const items = siteComboItems(v, siteDraft.id);
  // 이미 기존 현장 이름 그대로면 닫기
  if (!items.length || (items.length === 1 && items[0].s.name === v)) { box.hidden = true; return; }
  const caseOnly = v && items.some((x) => looseKey(x.s.name) === looseKey(v) && siteKey(x.s.name) !== siteKey(v));
  box.innerHTML = `<div class="combo-title">${v ? '비슷한 기존 현장 · 같은 현장이면 골라 주세요' : '기존 현장'}</div>${caseOnly ? '<div class="combo-warn">⚠️ 대소문자만 다른 현장이 있어요. 같은 현장이면 골라 주세요</div>' : ''}` +
    items.map((x) => `<button type="button" class="combo-item site-combo-item ${x.s.name === v ? 'on' : ''}" data-combo-site="${escapeHTML(x.s.name)}"><span>${x.s.meta.closed ? '🏁' : '🏗️'} ${escapeHTML(x.s.name)}${x.s.biz ? ` <small>${escapeHTML(x.s.biz)}</small>` : ''}</span><small>${[x.prods ? `납품 ${x.prods}` : '', x.reps ? `수리 ${x.reps}` : ''].filter(Boolean).join(' · ')}</small></button>`).join('');
  box.style.top = `${inp.offsetTop + inp.offsetHeight + 4}px`;
  box.hidden = false;
}
const SITE_COMBO_INPUT = (t) => siteDraft && ((t.name === 'name' && siteDraft.kind === 'repair') || (t.name === 'address' && siteDraft.kind === 'production'));
siteForm.addEventListener('focusin', (ev) => { if (SITE_COMBO_INPUT(ev.target)) openSiteCombo(ev.target); });
siteForm.addEventListener('input', (ev) => { if (SITE_COMBO_INPUT(ev.target)) openSiteCombo(ev.target); });
siteForm.addEventListener('focusout', (ev) => {
  if (!SITE_COMBO_INPUT(ev.target)) return;
  const field = ev.target.closest('.field');
  setTimeout(() => { if (!field.contains(document.activeElement)) { const b = field.querySelector('.site-combo'); if (b) b.hidden = true; } }, 150);
});
siteForm.addEventListener('pointerdown', (ev) => { if (ev.target.closest('[data-combo-site]')) ev.preventDefault(); }); // 고르기 전에 칸이 닫히지 않게
siteForm.addEventListener('click', (ev) => {
  const it = ev.target.closest('[data-combo-site]');
  if (!it) return;
  const field = it.closest('.field');
  const inp = field.querySelector('input');
  inp.value = it.dataset.comboSite;
  field.querySelector('.site-combo').hidden = true;
  const s = siteInfo(inp.value);
  if (s?.biz && !s.bizOnly && siteForm.bizName && bizKey(siteForm.bizName.value) !== bizKey(s.biz)) siteForm.bizName.value = s.biz;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  updateSiteMatch();
});
/* ---------- 수리 기록 폼: ▾ 기존 현장 고르기 ---------- */
siteForm.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-site-pick]');
  if (btn) {
    const box = btn.closest('.field').querySelector('.site-pick');
    if (!box.hidden) { box.hidden = true; return; }
    const biz = canonicalBizName(siteForm.bizName?.value || '');
    const list = [...allSites().values()].filter((x) => !x.bizOnly);
    const same = list.filter((x) => biz && bizKey(x.biz) === bizKey(biz)).sort((a, b) => a.name.localeCompare(b.name));
    const other = list.filter((x) => !same.includes(x)).sort((a, b) => (a.biz || '\uffff').localeCompare(b.biz || '\uffff') || a.name.localeCompare(b.name));
    const item = (x) => `<button type="button" class="site-pick-item ${x.meta.closed ? 'closed' : ''}" data-pick-site="${escapeHTML(x.name)}"><span>${x.meta.closed ? '🏁' : '🏗️'} ${escapeHTML(x.name)}</span><small>${escapeHTML(x.biz || '회사 미입력')}</small></button>`;
    box.innerHTML = list.length
      ? `<p class="hint" style="margin:0 0 6px">${siteDraft.kind === 'production' ? '고르면 생산 완료 때 제품이 그 현장으로 들어가요. 회사명도 같이 맞춰요.' : '고르면 이 수리 기록(제품 포함)이 그 현장 기록이 돼요. 회사명·NVR도 같이 맞춰요.'}</p>${same.length ? `<div class="pick-group">같은 회사 · ${escapeHTML(biz)}</div>${same.map(item).join('')}` : ''}${other.length ? `<div class="pick-group">${same.length ? '다른 현장' : '현장 목록'}</div>${other.map(item).join('')}` : ''}`
      : '<p class="hint" style="margin:0">아직 등록된 현장이 없어요.</p>';
    box.hidden = false;
    return;
  }
  const pk = ev.target.closest('[data-pick-site]');
  if (pk && siteDraft.kind === 'production') {
    siteForm.address.value = pk.dataset.pickSite;
    pk.closest('.site-pick').hidden = true;
    const s = siteInfo(pk.dataset.pickSite);
    if (s?.biz && siteForm.bizName && bizKey(siteForm.bizName.value) !== bizKey(s.biz)) siteForm.bizName.value = s.biz;
    siteForm.address.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (pk) {
    const inp = siteForm.name;
    const before = inp.value.trim();
    // 원래 현장의 NVR이 들어 있으면 비우고 새 현장 것으로
    if (before && siteForm.nvrFen && siteForm.nvrFen.value.trim() && siteForm.nvrFen.value.trim() === siteNvr(before, siteDraft.id)) lastAutoNvr = siteForm.nvrFen.value.trim();
    inp.value = pk.dataset.pickSite;
    siteForm.querySelector('.site-pick').hidden = true;
    const s = siteInfo(inp.value);
    // 다른 회사 현장으로 바꾸면 회사명도 그 현장 것으로
    if (s?.biz && siteForm.bizName && bizKey(siteForm.bizName.value) !== bizKey(s.biz)) siteForm.bizName.value = s.biz;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    if (before && siteKey(before) !== siteKey(inp.value)) toast(`현장을 '${inp.value}'(으)로 바꿨어요 · 저장하면 반영돼요`, 2600);
  }
});
/** 현장명·회사명을 바꾸면 제품마다 '출고할 현장' 목록을 다시 만듦 */
function refreshShipTo() {
  if (!siteDraft || siteDraft.kind !== 'repair') return;
  siteDraft.name = siteForm.name.value.trim();
  if (siteForm.bizName) siteDraft.bizName = siteForm.bizName.value.trim();
  siteForm.querySelectorAll('.device').forEach((row, i) => {
    const box = row.querySelector('.ship-to');
    if (!box) return;
    const v = box.querySelector('select').value;
    box.outerHTML = shipToHTML({ shipTo: v === '__new' || siteKey(v) === siteKey(siteDraft.name) ? '' : v }, i);
  });
}
/** 제품 카드: 출고할 현장 (기본: 이 현장, 같은 회사 현장 먼저) */
function shipToHTML(d, i) {
  const cur = (siteDraft.name || '').trim();
  const opts = siteOptionsHTML(siteKey(cur), siteDraft.bizName || siteBiz(cur), d.shipTo || '');
  const sel = d.shipTo && siteKey(d.shipTo) !== siteKey(cur);
  const known = sel && [...allSites().keys()].includes(siteKey(d.shipTo));
  return `<label class="field ship-to ${sel ? 'other' : ''}"><span>📤 출고할 현장</span>
    <select data-dev="shipTo">
      <option value="">이 현장으로 (${escapeHTML(cur || '현장명')})</option>
      ${sel && !known ? `<option value="${escapeHTML(d.shipTo)}" selected>${escapeHTML(d.shipTo)}</option>` : ''}
      ${opts}
      <option value="__new">＋ 새 현장 직접 입력</option>
    </select></label>`;
}

/* ---------- 알림: 종료 현장에 남은 제품 ---------- */
function closedSitesWithStock() {
  const units = fieldUnits();
  return [...allSites().values()].filter((s) => s.meta.closed).map((s) => ({ s, n: siteHereCount(s.key, units) })).filter((x) => x.n);
}

/* ---------- 현장 목록 (생산 납품 + 수리를 현장 하나로) ---------- */
/** 이 현장으로 새 수리 입고 / 생산 납품 쓰기 */
function openRecordForSite(s, kind) {
  const biz = s.biz || '';
  const pre = kind === 'production'
    ? { bizName: biz || s.name, address: s.bizOnly ? '' : s.name }
    : { name: s.name, bizName: biz };
  openRecordEditor(null, kind, todayKey(), null, pre);
}
const SITES_SORTS = [['recent', '최근 활동순'], ['name', '가나다순'], ['units', '제품 많은순'], ['repairs', '수리 많은순']];
const SITES_FILTERS = [['all', '전체'], ['repair', '🔧 수리 중'], ['open', '🟢 운영 중'], ['closed', '🏁 종료']];
function sitesListData(q, filter, sort) {
  const units = fieldUnits();
  const list = siteSearch(q, 'name').map((x) => {
    const s = x.s;
    const open = s.repairs.filter((r) => siteStatus(r) !== 'done').length;
    const dates = [...s.repairs.flatMap((r) => [r.startDate, r.endDate]), ...s.prods.flatMap((r) => [r.startDate, r.endDate])].filter((d) => d && d <= todayKey()).sort();
    const doneP = s.prods.filter((r) => siteStatus(r) === 'done'), pendP = s.prods.filter((r) => siteStatus(r) !== 'done');
    const cntU = (rs) => rs.reduce((a, r) => a + (r.devices || []).filter(deviceFilled).length, 0);
    const prodUnits = cntU(doneP), pendUnits = cntU(pendP);
    const lastProd = doneP.map((r) => r.endDate).filter(Boolean).sort().at(-1) || '';
    return { ...x, open, pendUnits, nPend: pendP.length, last: dates.at(-1) || '', here: siteHereCount(s.key, units), prodUnits, lastProd, nRep: s.repairs.length, nProd: s.prods.length };
  }).filter((x) => filter === 'repair' ? x.open : filter === 'open' ? !x.s.meta.closed : filter === 'closed' ? !!x.s.meta.closed : true);
  const byName = (a, b) => a.s.name.localeCompare(b.s.name, 'ko');
  const cmp = {
    recent: (a, b) => (b.last || '').localeCompare(a.last || '') || byName(a, b),
    name: byName,
    units: (a, b) => b.here - a.here || byName(a, b),
    repairs: (a, b) => b.nRep - a.nRep || byName(a, b),
  }[sort] || byName;
  return list.sort(cmp);
}
let sitesLimit = 60;
function sitesListHTML() {
  const q = state.sitesQuery || '';
  const filter = state.sitesFilter || 'all';
  const sort = state.settings.sitesSort || 'recent';
  const list = sitesListData(q, filter, sort);
  if (!list.length) return `<p class="empty">${q ? '찾는 현장이 없어요' : filter !== 'all' ? '해당하는 현장이 없어요' : '아직 현장이 없어요. 생산 납품이나 수리 입고를 적으면 현장이 자동으로 생겨요.'}</p>`;
  const rows = list.slice(0, sitesLimit).map((x) => {
    const s = x.s;
    const shown = x.hitPeople.slice(0, 2);
    return `<button type="button" class="ss-row site-row ${s.meta.closed ? 'closed' : ''}" data-open-site="${escapeHTML(s.name)}">
      <div class="ss-top"><b>${s.meta.closed ? '🏁' : s.bizOnly ? '📦' : '🏗️'} ${s.bizOnly ? `${escapeHTML(s.name)} <small>(현장 미정)</small>` : escapeHTML(s.name)}</b>${x.open ? `<span class="days-badge active">수리 중 ${x.open}</span>` : ''}</div>
      <div class="ss-sub">${s.biz && !s.bizOnly ? `<span>🏢 ${escapeHTML(s.biz)}</span>` : ''}<span>📍 현장에 <b>${x.here}${s.meta.total ? `/${s.meta.total}` : ''}대</b></span></div>
      <div class="ss-sub">${x.prodUnits ? `<span>🏭 납품 ${x.prodUnits}대${x.lastProd ? ` · ${fmtYMD(x.lastProd)}` : ''}</span>` : ''}${x.nPend ? `<span>🏭 생산 중 ${x.pendUnits}대</span>` : ''}${x.nRep ? `<span>🔧 수리 ${x.nRep}건</span>` : ''}${!x.nProd && !x.nRep ? '<span>기록 없음</span>' : ''}${x.last ? `<span>최근 ${fmtYMD(x.last)}</span>` : ''}</div>
      ${shown.length ? `<div class="ss-people hit">${shown.map((p) => `<span>👤 ${escapeHTML(p.manager || '(이름 없음)')}${p.phone ? ` <small>${escapeHTML(p.phone)}</small>` : ''}</span>`).join('')}</div>` : ''}
    </button>`;
  }).join('');
  return `<div class="ss-list">${rows}</div>${list.length > sitesLimit ? `<button type="button" class="btn btn-ghost btn-block" data-sites-more>${Math.min(100, list.length - sitesLimit)}곳 더 보기 (${sitesLimit}/${list.length})</button>` : ''}`;
}
function renderSites() {
  const all = allSites();
  const filter = state.sitesFilter || 'all';
  const sort = state.settings.sitesSort || 'recent';
  const nRepair = [...all.values()].filter((s) => s.repairs.some((r) => siteStatus(r) !== 'done')).length;
  viewEl.innerHTML = `
    <section class="card sites-top">
      <div class="sites-title"><h3>🏗️ 현장 <small class="muted">${all.size}곳</small></h3><button type="button" class="link-btn" data-go="biz">🏢 회사 관리 ›</button></div>
      <p class="hint" style="margin:0 0 10px">생산 납품과 수리를 <b>현장 하나로</b> 모았어요. 현장을 누르면 납품·수리 이력과 지금 있는 제품을 한 번에 봐요.</p>
      <input class="search" type="search" id="sitesQ" placeholder="현장·회사·담당자·전화번호" value="${escapeHTML(state.sitesQuery || '')}" autocomplete="off" />
      <div class="sites-filter">${SITES_FILTERS.map(([v, l]) => `<button type="button" class="chip ${filter === v ? 'on' : ''}" data-sites-filter="${v}">${l}${v === 'repair' && nRepair ? ` <small>${nRepair}</small>` : ''}</button>`).join('')}</div>
      <div class="sites-bar">
        <label class="gs-sortbar"><span>정렬</span><select id="sitesSort">${SITES_SORTS.map(([v, l]) => `<option value="${v}" ${sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <button type="button" class="btn btn-primary" data-sites-add>＋ 새 현장</button>
      </div>
    </section>
    <div id="sitesList">${sitesListHTML()}</div>`;
}
function openNewSite() {
  openFieldSheet('＋ 새 현장', `
    <p class="hint" style="margin:-6px 0 10px">아직 납품이나 수리 기록이 없는 현장을 미리 만들어요. 기록을 적으면 현장은 자동으로도 생겨요.</p>
    <label class="field"><span>현장명 *</span><input name="sname" required placeholder="예) 안양 OO청사" /></label>
    <label class="field"><span>🏢 회사명</span><input name="sbiz" list="dl-new-site-biz" placeholder="모르면 비워 두세요" /></label>
    <datalist id="dl-new-site-biz">${bizNameList().map((b) => `<option value="${escapeHTML(b)}">`).join('')}</datalist>`, (f) => {
    const n = f.sname.value.trim();
    if (!n) { f.sname.focus(); return false; }
    const c = canonicalSiteName(n);
    const ex = siteInfo(c);
    const biz = f.sbiz.value.trim();
    const m = siteMeta(siteKey(c)); m.name = c;
    if (biz) m.biz = canonicalBizName(biz);
    saveField();
    setTimeout(() => openSite(c));
    toast(ex ? `이미 있는 현장 '${c}'(으)로 갔어요` : `🏗️ '${c}' 현장을 만들었어요`);
  }, '만들기');
}
viewEl.addEventListener('click', (ev) => {
  if (state.view !== 'sites') return;
  const t = ev.target;
  const f = t.closest('[data-sites-filter]');
  if (f) { state.sitesFilter = f.dataset.sitesFilter; sitesLimit = 60; render(); return; }
  if (t.closest('[data-sites-add]')) { openNewSite(); return; }
  if (t.closest('[data-sites-more]')) { sitesLimit += 100; document.getElementById('sitesList').innerHTML = sitesListHTML(); }
});
viewEl.addEventListener('input', (ev) => {
  if (state.view !== 'sites' || ev.target.id !== 'sitesQ') return;
  state.sitesQuery = ev.target.value; sitesLimit = 60;
  document.getElementById('sitesList').innerHTML = sitesListHTML();
});
viewEl.addEventListener('change', (ev) => {
  if (state.view !== 'sites' || ev.target.id !== 'sitesSort') return;
  state.settings.sitesSort = ev.target.value; saveSettings();
  document.getElementById('sitesList').innerHTML = sitesListHTML();
});

/* ---------- 이력 검색: 현장 · 회사 · 담당자 · 연락처로 현장 찾기 ---------- */
const SITE_SORTS = [['recent', '최근 수리순'], ['reg', '최근 등록순'], ['old', '오래된 수리순'], ['name', '가나다순'], ['nameDesc', '가나다 역순'], ['count', '수리 많은순']];
/** 현장마다 담당자(이름·연락처·이메일) 모으기: 수리 기록 + 추가 담당자 + 거래처 */
function sitePeople(s) {
  const list = [], seen = new Map();
  const add = (m) => {
    const p = { manager: (m.manager || '').trim(), phone: (m.phone || '').trim(), email: (m.email || '').trim() };
    if (!p.manager && !p.phone && !p.email) return;
    const key = `${p.manager.replace(/\s+/g, '')}|${p.phone.replace(/\D/g, '')}`;
    const old = seen.get(key);
    if (old) { if (!old.email) old.email = p.email; return; }
    seen.set(key, p); list.push(p);
  };
  [...s.repairs, ...(s.prods || [])].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')).forEach((r) => { add(r); (r.moreMgrs || []).forEach(add); });
  (state.contacts || []).forEach((c) => { if (c.kind === 'repair' && siteKey(c.company) === s.key) add(c); });
  return list;
}
/** 검색어로 현장 찾기 + 정렬. 검색어가 없으면 전체 */
function siteSearch(q, sort = 'recent') {
  const raw = String(q || '').trim();
  const ql = raw.toLowerCase(), qk = siteKey(raw), qd = raw.replace(/\D/g, '');
  const phoneQ = qd.length >= 3 && /^[\d\s\-+().]+$/.test(raw);
  const units = fieldUnits();
  const out = [];
  for (const s of allSites().values()) {
    const people = sitePeople(s);
    const nvr = siteNvr(s.name);
    const why = [];
    let hitPeople = [];
    if (raw) {
      if (phoneQ) hitPeople = people.filter((p) => p.phone.replace(/\D/g, '').includes(qd));
      else {
        if (siteKey(s.name).includes(qk)) why.push('현장');
        if (s.biz && siteKey(s.biz).includes(qk)) why.push('회사');
        hitPeople = people.filter((p) => siteKey(p.manager).includes(qk) || p.email.toLowerCase().includes(ql));
        if (nvr && cmpSerial(nvr).includes(cmpSerial(raw)) && cmpSerial(raw).length >= 3) why.push('NVR');
      }
      if (hitPeople.length) why.push(phoneQ ? '연락처' : '담당자');
      if (!why.length) continue;
    }
    const dates = s.repairs.map((r) => r.startDate || '').filter(Boolean).sort();
    out.push({ s, people, hitPeople, why, nvr, count: s.repairs.length, last: dates.at(-1) || '', first: dates[0] || '', reg: Math.max(0, ...s.repairs.map((r) => r.createdAt || 0)), here: siteHereCount(s.key, units) });
  }
  const byName = (a, b) => a.s.name.localeCompare(b.s.name, 'ko');
  const cmp = {
    recent: (a, b) => (b.last || '').localeCompare(a.last || '') || byName(a, b),
    reg: (a, b) => b.reg - a.reg || (b.last || '').localeCompare(a.last || '') || byName(a, b),
    old: (a, b) => (!a.last) - (!b.last) || (a.last || '').localeCompare(b.last || '') || byName(a, b),
    name: byName,
    nameDesc: (a, b) => byName(b, a),
    count: (a, b) => b.count - a.count || (b.last || '').localeCompare(a.last || '') || byName(a, b),
  }[sort] || ((a, b) => 0);
  return out.sort(cmp);
}
function siteSearchHTML(q, sort, limit = 60) {
  const list = siteSearch(q, sort);
  if (!list.length) return '';
  const rows = list.slice(0, limit).map((x) => {
    const shown = (x.hitPeople.length ? x.hitPeople : x.people).slice(0, 3);
    const more = (x.hitPeople.length ? x.hitPeople : x.people).length - shown.length;
    return `<button type="button" class="ss-row ${x.s.meta.closed ? 'closed' : ''}" data-trace-site="${escapeHTML(x.s.name)}">
      <div class="ss-top"><b>${x.s.meta.closed ? '🏁' : x.s.bizOnly ? '🏢' : '🏗️'} ${escapeHTML(x.s.name)}${x.s.bizOnly ? ' <small>(현장 미정)</small>' : ''}</b><span class="ss-cnt">수리 ${x.count}건</span></div>
      <div class="ss-sub">${x.s.biz && !x.s.bizOnly ? `<span>🏢 ${escapeHTML(x.s.biz)}</span>` : ''}${x.last ? `<span>🔧 최근 입고 ${fmtYMD(x.last)}</span>` : '<span>수리 기록 없음</span>'}${x.here ? `<span>📍 현장에 ${x.here}대</span>` : ''}${x.nvr ? `<span class="mono">NVR ${escapeHTML(x.nvr)}</span>` : ''}</div>
      ${shown.length ? `<div class="ss-people ${x.hitPeople.length ? 'hit' : ''}">${shown.map((p) => `<span>👤 ${escapeHTML(p.manager || '(이름 없음)')}${p.phone ? ` <small>${escapeHTML(p.phone)}</small>` : ''}</span>`).join('')}${more > 0 ? `<span><small>외 ${more}명</small></span>` : ''}</div>` : ''}
      ${q && x.why.length ? `<div class="ss-why">${x.why.map((w) => `<i>${w}</i>`).join('')} 일치</div>` : ''}
    </button>`;
  }).join('');
  return `<div class="ss-head"><b>${q ? `🏗️ 찾은 현장 ${list.length}곳` : `🏗️ 전체 현장 ${list.length}곳`}</b></div><div class="ss-list">${rows}</div>${list.length > limit ? `<p class="hint">${limit}곳까지만 보여드려요. 검색어를 더 적어 주세요.</p>` : ''}`;
}
