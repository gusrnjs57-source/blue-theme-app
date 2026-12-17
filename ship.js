'use strict';
/* =========================================================
 * 출고 한 번에 끝내기 · 고객용 장비 보고서 PDF · 무상기간 끝나는 제품
 * - 출고 안내: 안내 문구 + 견적서 PDF를 휴대폰 공유 창(카톡·메일)으로 한 번에
 * - 장비 보고서: 현장에 있는 제품 · 무상기간 · 수리 이력을 A4 PDF로
 * ========================================================= */

/* ---------- 공통: 시트(아래에서 올라오는 창) ---------- */
const shipSheet = document.createElement('dialog');
shipSheet.className = 'sheet ship-sheet';
shipSheet.innerHTML = '<div class="sheet-body" id="shipBody"></div>';
document.body.appendChild(shipSheet);
let shipRecId = null;
let shipMode = 'ship'; // ship | report | wend
let reportKey = '';

function shipSign() { return state.settings.shipSign || ''; }
function safeFileName(s) { return String(s || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim(); }

/* ---------- 출고 안내 문구 ---------- */
/** 제품의 마지막 정보 + 예전 기록에 남은 개통일·시리얼까지 */
function unitDev(u) {
  const l = unitLabel(u);
  const d = { ...(u.dev || {}), camera: u.dev?.camera || l.camera, router: u.dev?.router || l.router };
  if (!d.openDate) d.openDate = [...u.events].reverse().map((e) => e.dev?.openDate).find(Boolean) || '';
  return { l, d };
}
function koYMD(k) { const d = fromKey(k); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; }
function devLabel(d) { return [d.model || '제품', d.camera || d.router].filter(Boolean).join(' '); }
function shipMessage(rec) {
  const devs = siteDevices(rec);
  const ok = devs.filter((d) => !d.failed);
  const fail = devs.filter((d) => d.failed);
  const d = rec.endDate ? fromKey(rec.endDate) : new Date();
  const who = [rec.bizName, rec.manager ? `${rec.manager}님` : ''].filter(Boolean).join(' ');
  const L = [];
  L.push('[수리 완료 · 출고 안내]');
  L.push(`${who ? `${who}, ` : ''}안녕하세요.`);
  L.push(`맡겨 주신 제품 수리를 마치고 ${d.getMonth() + 1}월 ${d.getDate()}일 출고했습니다.`);
  L.push('');
  L.push(`■ 현장: ${rec.name}`);
  const bd = breakdown(devs).map(([m, n]) => `${m} ${n}대`).join(', ');
  L.push(`■ 제품: ${devs.length}대${bd && devs.length ? ` (${bd})` : ''}`);
  const lines = ok.map((x) => {
    const parts = (x.history || []).map((h) => `${PART_LABEL[h.part] || '부품'} 교체`);
    const what = [x.note, ...parts].filter(Boolean).join(', ');
    return what ? ` - ${devLabel(x)}: ${what}` : '';
  }).filter(Boolean);
  if (lines.length) { L.push('■ 수리 내용'); L.push(...lines.slice(0, 12)); if (lines.length > 12) L.push(` - 외 ${lines.length - 12}대`); }
  if (fail.length) {
    L.push(`■ 수리 불가: ${fail.length}대`);
    fail.slice(0, 8).forEach((x) => L.push(` - ${devLabel(x)}${x.failReason ? `: ${x.failReason}` : ''}${x.failDisp ? ` (${FAIL_DISP[x.failDisp]})` : ''}`));
  }
  const c = costOf(rec);
  if (rec.costFree) L.push('■ 수리비: 무상 (보증기간)');
  else if (c) L.push(`■ 수리비: ${won(c.total)} (공급가 ${won(c.supply)} + 부가세 ${won(c.vat)})`);
  if (rec.endDate) L.push(`■ 수리 보증: ${koYMD(repairWarrantyEnd(rec.endDate))}까지 (기간 안에 다시 고장 나면 무상 수리)`);
  if (rec.quote && !rec.costFree) L.push('', '견적서를 함께 보내 드립니다.');
  L.push('', '감사합니다.');
  if (shipSign()) L.push(shipSign());
  return L.join('\n');
}
function quotePdfName(rec, q) {
  const k = rec.endDate || q.date || todayKey();
  return `견적서 ${safeFileName(rec.name || q.to || '현장')}_${k.slice(2).replace(/-/g, '_')}.pdf`;
}
function openShip(recId) {
  const rec = siteById(recId);
  if (!rec) return;
  shipRecId = recId; shipMode = 'ship';
  renderShip();
  if (!shipSheet.open) shipSheet.showModal();
}
function renderShip() {
  const rec = siteById(shipRecId);
  if (!rec) return;
  const tpl = typeof loadQuoteTpl === 'function' && loadQuoteTpl();
  const canPdf = !!(tpl && rec.quote && !rec.costFree);
  const phone = String(rec.phone || '').replace(/[^0-9+]/g, '');
  const sent = rec.shipNotice?.at;
  document.getElementById('shipBody').innerHTML = `
    <div class="sheet-head"><h2>📤 출고 안내 보내기</h2><button type="button" class="icon-btn" data-ship-close aria-label="닫기">✕</button></div>
    <p class="hint" style="margin:-6px 0 10px">${escapeHTML(rec.name)} · 제품 ${siteDeviceCount(rec)}대${rec.endDate ? ` · ${fmtYMD(rec.endDate)} 출고` : ' · <b>아직 출고일이 없어요</b>'}${sent ? ` · <b>${fmtDateTime(new Date(sent))}에 보냄</b>` : ''}</p>
    <label class="field"><span class="field-head"><i>고객에게 보낼 문구 (고쳐 써도 돼요)</i><button type="button" class="mini-btn" data-ship-regen>↺ 다시 만들기</button></span>
      <textarea id="shipText" rows="12">${escapeHTML(shipMessage(rec))}</textarea></label>
    <label class="field"><span>끝 인사 (이름 · 회사 · 연락처, 한 번 적으면 기억해요)</span><input id="shipSign" value="${escapeHTML(shipSign())}" placeholder="예) OO테크 홍길동 드림" /></label>
    ${rec.costFree ? '<p class="hint">무상 수리라 견적서는 보내지 않아요.</p>'
      : canPdf ? `<label class="check-row switch-row"><input type="checkbox" id="shipPdf" checked /> <span>🧾 견적서 PDF 같이 보내기 <small class="muted">${escapeHTML(rec.quote.no)}</small></span></label>`
      : `<div class="ship-noquote">${tpl ? '견적서를 아직 안 만들었어요.' : '견적서 양식을 등록하면 PDF도 같이 보낼 수 있어요.'} <button type="button" class="link-btn" data-ship-quote>🧾 견적서 ${tpl ? '만들기' : '열기'} ›</button></div>`}
    <div class="ship-actions">
      <button type="button" class="btn btn-primary btn-block" data-ship-send>📤 카톡·메일로 보내기</button>
      <div class="setting-row">
        <button type="button" class="btn btn-ghost" data-ship-copy>📋 문구만 복사</button>
        ${phone ? `<a class="btn btn-ghost" data-ship-sms href="sms:${escapeHTML(phone)}">💬 문자 (${escapeHTML(rec.manager || phone)})</a>` : ''}
      </div>
    </div>
    <p class="hint">보내기를 누르면 휴대폰 공유 창이 떠요. 카톡에서 받는 사람을 고르면 돼요. 문구는 미리 복사돼 있어서 파일만 가는 앱이면 붙여넣기 하면 돼요.</p>`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove(); return ok;
  }
}
function markShipped(rec) {
  rec.shipNotice = { at: Date.now() };
  rec.updatedAt = Date.now();
  saveSites();
}
async function shipSend() {
  const rec = siteById(shipRecId);
  if (!rec) return;
  const text = document.getElementById('shipText').value.trim();
  const withPdf = !!document.getElementById('shipPdf')?.checked;
  const btn = shipSheet.querySelector('[data-ship-send]');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = withPdf ? '견적서 PDF 만드는 중…' : '여는 중…';
  try {
    await copyText(text);
    let files = [];
    if (withPdf) {
      const blob = await buildQuotePdf(rec.quote);
      files = [new File([blob], quotePdfName(rec, rec.quote), { type: 'application/pdf' })];
    }
    const data = files.length ? { files, text, title: `${rec.name} 출고 안내` } : { text, title: `${rec.name} 출고 안내` };
    if (navigator.share && (!files.length || navigator.canShare?.({ files }))) {
      try { await navigator.share(data); } catch (e) { if (e?.name === 'AbortError') return; throw e; }
      markShipped(rec); renderShip(); render();
      toast('📤 보냈어요 · 출고 안내 보냄으로 표시했어요', 2800);
    } else {
      if (files.length) await saveBlob(files[0], files[0].name);
      markShipped(rec); renderShip(); render();
      toast(files.length ? '문구는 복사했고 견적서 PDF는 다운로드에 저장했어요' : '문구를 복사했어요 · 카톡에 붙여넣기 하세요', 3500);
    }
  } catch (e) {
    console.warn(e);
    alert(`보내기를 하지 못했어요.\n${e?.message || e}`);
  } finally { btn.disabled = false; btn.textContent = old; }
}

/* ---------- 고객용 장비 보고서 (현장 하나) ---------- */
function openSiteReport(key) {
  reportKey = key; shipMode = 'report';
  const s = allSites().get(key);
  if (!s) return;
  const o = state.settings.reportOpt || {};
  document.getElementById('shipBody').innerHTML = `
    <div class="sheet-head"><h2>📄 고객용 장비 보고서</h2><button type="button" class="icon-btn" data-ship-close aria-label="닫기">✕</button></div>
    <p class="hint" style="margin:-6px 0 10px">${escapeHTML(s.name)}${s.biz ? ` · ${escapeHTML(s.biz)}` : ''} · 현장에 있는 제품, 무상기간, 수리 이력을 A4 PDF로 만들어요.</p>
    <label class="check-row switch-row"><input type="checkbox" data-rp-opt="units" ${o.units !== false ? 'checked' : ''} /> <span>설치 제품 · 무상기간</span></label>
    <label class="check-row switch-row"><input type="checkbox" data-rp-opt="repairs" ${o.repairs !== false ? 'checked' : ''} /> <span>수리 이력</span></label>
    <label class="check-row switch-row"><input type="checkbox" data-rp-opt="cost" ${o.cost ? 'checked' : ''} /> <span>수리비 보이기</span></label>
    <label class="field"><span>보내는 사람 (보고서 아래에 들어가요)</span><input id="shipSign" value="${escapeHTML(shipSign())}" placeholder="예) OO테크 홍길동" /></label>
    <div class="ship-actions">
      <button type="button" class="btn btn-primary btn-block" data-rp-send>📤 카톡·메일로 보내기</button>
      <div class="setting-row">
        <button type="button" class="btn btn-ghost" data-rp-save>📥 PDF 저장</button>
        <button type="button" class="btn btn-ghost" data-rp-preview>👁 미리보기</button>
      </div>
    </div>
    <div class="rp-preview" hidden></div>`;
  if (!shipSheet.open) shipSheet.showModal();
}
function siteReportData(key) {
  const s = allSites().get(key);
  const today = todayKey();
  const units = (typeof siteStock === 'function' ? siteStock(key).here : []).map((u) => {
    const { l, d } = unitDev(u);
    const w = warrantyInfo(d, today);
    return { ...l, openDate: d.openDate || '', w, dleft: w.end ? daysBetween(today, w.end) : null };
  }).sort((a, b) => a.model.localeCompare(b.model, 'ko') || String(a.camera).localeCompare(String(b.camera)));
  const repairs = [...s.repairs].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  return { s, units, repairs };
}
function warrantyText(w, dleft) {
  if (w.state === 'none') return '개통일 미입력';
  if (w.state === 'paid') return `유상 (${fmtYMD(w.end)} 만료)`;
  return `무상 ~${fmtYMD(w.end)}${w.why === 'repair' ? ' (수리 보증)' : ''}${dleft != null && dleft <= 30 ? ` · D-${dleft}` : ''}`;
}
function siteReportHTML(key, o) {
  const { s, units, repairs } = siteReportData(key);
  const c = { free: 0, paid: 0, none: 0 };
  units.forEach((u) => c[u.w.state]++);
  const d = new Date();
  const repRows = repairs.map((r) => {
    const devs = siteDevices(r);
    const what = devs.map((x) => [x.note, ...(x.history || []).map((h) => `${PART_LABEL[h.part]} 교체`), x.failed ? `수리 불가${x.failReason ? `(${x.failReason})` : ''}` : ''].filter(Boolean).join(', ')).filter(Boolean);
    const cost = r.costFree ? '무상' : costOf(r) ? won(costOf(r).total) : '';
    return `<tr><td>${fmtYMD(r.startDate)}</td><td>${r.endDate ? fmtYMD(r.endDate) : '수리 중'}</td><td class="c">${devs.length}</td><td>${escapeHTML([...new Set(what)].join(' / ') || '-')}</td>${o.cost ? `<td class="r">${escapeHTML(cost)}</td>` : ''}</tr>`;
  });
  return `<div class="rpdf">
    <div class="rpdf-title">장비 현황 보고서</div>
    <table class="rpdf-info">
      <tr><th>현장</th><td>${escapeHTML(s.name)}</td><th>작성일</th><td>${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}</td></tr>
      <tr><th>회사</th><td>${escapeHTML(s.biz || '')}</td><th>작성</th><td>${escapeHTML(shipSign())}</td></tr>
    </table>
    <div class="rpdf-sum">
      <div><b>${units.length}</b><span>설치 제품</span></div>
      <div class="free"><b>${c.free}</b><span>무상</span></div>
      <div class="paid"><b>${c.paid}</b><span>유상</span></div>
      <div><b>${repairs.length}</b><span>수리 이력</span></div>
    </div>
    ${o.units !== false ? `<h3>■ 설치 제품 · 무상기간</h3>
    <table class="rpdf-t"><tr><th>No</th><th>제품명</th><th>카메라 S/N</th><th>라우터 S/N</th><th>개통일</th><th>무상기간</th></tr>
      ${units.length ? units.map((u, i) => `<tr class="${u.w.state}"><td class="c">${i + 1}</td><td>${escapeHTML(u.model)}</td><td class="m">${escapeHTML(u.camera || '')}</td><td class="m">${escapeHTML(u.router || '')}</td><td>${u.openDate ? fmtYMD(u.openDate) : ''}</td><td>${escapeHTML(warrantyText(u.w, u.dleft))}</td></tr>`).join('') : '<tr><td colspan="6" class="c">확인된 제품이 없어요</td></tr>'}
    </table>
    <p class="rpdf-note">* 무상기간: 라우터 개통일로부터 ${state.settings.warrantyMonths}개월 · 수리 후 출고일로부터 ${state.settings.repairWarrantyMonths}개월 (수리 보증)</p>` : ''}
    ${o.repairs !== false ? `<h3>■ 수리 이력</h3>
    <table class="rpdf-t"><tr><th>입고일</th><th>출고일</th><th>대수</th><th>수리 내용</th>${o.cost ? '<th>수리비</th>' : ''}</tr>
      ${repRows.length ? repRows.join('') : `<tr><td colspan="${o.cost ? 5 : 4}" class="c">수리 이력이 없어요</td></tr>`}
    </table>` : ''}
  </div>`;
}
/** JPEG 여러 장 → A4 여러 쪽 PDF */
function jpegsToPdf(pages) {
  const enc = new TextEncoder();
  const parts = []; const offsets = []; let len = 0;
  const push = (p) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const PW = 595.28, PH = 841.89;
  const n = pages.length;
  const pageId = (i) => 3 + i * 3;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const id = pageId(i);
    const h = PW * (p.h / p.w); // 위에서부터 그대로 (짧은 마지막 쪽은 아래가 빈칸)
    const content = `q ${PW} 0 0 ${h.toFixed(2)} 0 ${(PH - h).toFixed(2)} cm /Im0 Do Q`;
    obj(id, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`));
    obj(id + 1, () => { push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`); push(p.bytes); push('\nendstream'); });
    obj(id + 2, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  });
  const total = 3 + n * 3;
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n${Array.from({ length: total - 1 }, (_, i) => `${String(offsets[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0;
  parts.forEach((p) => { out.set(p, o); o += p.length; });
  return new Blob([out], { type: 'application/pdf' });
}
async function buildSiteReportPdf(key, o) {
  const h2c = await loadH2C();
  const host = document.createElement('div');
  host.className = 'qs-host';
  host.innerHTML = siteReportHTML(key, o);
  document.body.appendChild(host);
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const page = host.firstElementChild;
    const W = page.offsetWidth, PAGE_H = Math.round(W * 841.89 / 595.28);
    // 표의 줄이 쪽 사이에서 잘리지 않게: 줄·제목 아래쪽 위치에서만 자름
    const top0 = page.getBoundingClientRect().top;
    const marks = [...page.querySelectorAll('tr, .rpdf-sum, .rpdf-note, .rpdf-info')].map((el) => Math.ceil(el.getBoundingClientRect().bottom - top0)).sort((a, b) => a - b);
    const total = page.scrollHeight;
    const cuts = [0];
    while (total - cuts.at(-1) > PAGE_H) {
      const start = cuts.at(-1);
      const fit = marks.filter((m) => m > start + 40 && m <= start + PAGE_H - 30);
      cuts.push(fit.length ? fit.at(-1) : start + PAGE_H - 30);
    }
    cuts.push(total);
    const scale = 2;
    const canvas = await h2c(page, { scale, backgroundColor: '#ffffff', logging: false, width: W, height: total });
    const pages = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const y = cuts[i] * scale, h = (cuts[i + 1] - cuts[i]) * scale;
      const c = document.createElement('canvas');
      c.width = canvas.width; c.height = PAGE_H * scale;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(canvas, 0, y, canvas.width, h, 0, i ? 30 * scale : 0, canvas.width, h); // 둘째 쪽부터 위 여백
      if (cuts.length > 2) { g.fillStyle = '#888'; g.font = `${10 * scale}px sans-serif`; g.textAlign = 'center'; g.fillText(`${i + 1} / ${cuts.length - 1}`, c.width / 2, c.height - 14 * scale); }
      pages.push({ w: c.width, h: c.height, bytes: bufFromB64(c.toDataURL('image/jpeg', 0.9).split(',')[1]) });
    }
    return jpegsToPdf(pages);
  } finally { host.remove(); }
}
function reportOpt() { return { units: true, repairs: true, cost: false, ...(state.settings.reportOpt || {}) }; }
function reportFileName(key) {
  const s = allSites().get(key);
  return `장비 현황 ${safeFileName(s?.name || '현장')}_${todayKey().slice(2).replace(/-/g, '_')}.pdf`;
}
async function reportExport(how) {
  const btn = shipSheet.querySelector(how === 'send' ? '[data-rp-send]' : '[data-rp-save]');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'PDF 만드는 중…';
  try {
    const blob = await buildSiteReportPdf(reportKey, reportOpt());
    const name = reportFileName(reportKey);
    const file = new File([blob], name, { type: 'application/pdf' });
    if (how === 'send' && navigator.share && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name.replace(/\.pdf$/, '') }); } catch (e) { if (e?.name !== 'AbortError') throw e; }
    } else await saveBlob(blob, name);
  } catch (e) {
    console.warn(e);
    alert(`보고서를 만들지 못했어요.\n${e?.message || e}`);
  } finally { btn.disabled = false; btn.textContent = old; }
}

/* ---------- 무상기간 끝나는 제품 (현장에 나가 있는 제품) ---------- */
const WEND_PRODUCT_DAYS = 30; // 제품 무상: 30일 전부터
const WEND_REPAIR_DAYS = 7;   // 수리 보증: 7일 전부터
/** 현장에 나가 있는 제품 중 오늘 무상인 것 전부 (끝나는 날 포함) */
function warrantyFreeUnits(today = todayKey()) {
  if (typeof fieldUnits !== 'function') return [];
  const sites = allSites();
  const out = [];
  for (const u of fieldUnits().values()) {
    if (!u.loc || u.loc.startsWith('@') || !u.dev) continue;
    const { l, d: dv } = unitDev(u);
    const w = warrantyInfo(dv, today);
    if (w.state !== 'free' || !w.end) continue;
    out.push({ key: u.key, site: sites.get(u.loc)?.name || u.loc, siteKey: u.loc, l, w, d: daysBetween(today, w.end), notifyFrom: addDaysKey(w.end, -(w.why === 'repair' ? WEND_REPAIR_DAYS : WEND_PRODUCT_DAYS)) });
  }
  return out;
}
function warrantyEnding(today = todayKey()) {
  return warrantyFreeUnits(today).filter((x) => x.d >= 0 && x.notifyFrom <= today)
    .sort((a, b) => a.d - b.d || a.site.localeCompare(b.site, 'ko'));
}
function openWarrantyEnding() {
  shipMode = 'wend';
  const list = warrantyEnding();
  const bySite = new Map();
  list.forEach((x) => bySite.set(x.siteKey, [...(bySite.get(x.siteKey) || []), x]));
  document.getElementById('shipBody').innerHTML = `
    <div class="sheet-head"><h2>🛡️ 무상기간 끝나는 제품</h2><button type="button" class="icon-btn" data-ship-close aria-label="닫기">✕</button></div>
    <p class="hint" style="margin:-6px 0 10px">현장에 나가 있는 제품 중 무상기간이 곧 끝나는 것이에요. 제품 무상은 ${WEND_PRODUCT_DAYS}일 전부터, 수리 보증은 ${WEND_REPAIR_DAYS}일 전부터 보여요.</p>
    ${list.length ? [...bySite.entries()].map(([k, xs]) => `
      <section class="wend-site">
        <div class="wend-head"><b>🏗️ ${escapeHTML(xs[0].site)}</b> <span class="muted">${xs.length}대</span>
          <button type="button" class="link-btn" data-wend-site="${escapeHTML(xs[0].site)}">현장 보기 ›</button>
          <button type="button" class="link-btn" data-wend-report="${escapeHTML(k)}">📄 보고서</button></div>
        ${xs.map((x) => `<div class="wend-row"><span>${escapeHTML(x.l.model)} <small class="mono muted">${escapeHTML(x.l.camera || x.l.router || '')}</small></span>
          <span class="w-chip ${x.d <= 7 ? 'paid' : 'free'}">${x.w.why === 'repair' ? '수리 보증' : '무상'} ~${fmtYMD(x.w.end)} · ${x.d === 0 ? '오늘까지' : `D-${x.d}`}</span></div>`).join('')}
      </section>`).join('') : '<p class="hint">지금은 곧 끝나는 제품이 없어요.</p>'}`;
  if (!shipSheet.open) shipSheet.showModal();
}

/* ---------- 이벤트 ---------- */
shipSheet.addEventListener('click', async (ev) => {
  const t = ev.target;
  if (t === shipSheet || t.closest('[data-ship-close]')) { shipSheet.close(); return; }
  if (t.closest('[data-ship-regen]')) { const rec = siteById(shipRecId); if (rec) document.getElementById('shipText').value = shipMessage(rec); return; }
  if (t.closest('[data-ship-copy]')) { toast(await copyText(document.getElementById('shipText').value.trim()) ? '문구를 복사했어요' : '복사하지 못했어요 · 길게 눌러 복사해 주세요'); return; }
  if (t.closest('[data-ship-send]')) { shipSend(); return; }
  const sms = t.closest('[data-ship-sms]');
  if (sms) { sms.href = `${sms.href.split('?')[0]}?body=${encodeURIComponent(document.getElementById('shipText').value.trim())}`; const rec = siteById(shipRecId); if (rec) { markShipped(rec); render(); } return; }
  if (t.closest('[data-ship-quote]')) { shipSheet.close(); openQuote(shipRecId); return; }
  if (t.closest('[data-rp-send]')) { reportExport('send'); return; }
  if (t.closest('[data-rp-save]')) { reportExport('save'); return; }
  if (t.closest('[data-rp-preview]')) {
    const box = shipSheet.querySelector('.rp-preview');
    box.hidden = !box.hidden;
    if (!box.hidden) box.innerHTML = `<div class="rp-scale">${siteReportHTML(reportKey, reportOpt())}</div>`;
    return;
  }
  const ws = t.closest('[data-wend-site]');
  if (ws) { shipSheet.close(); openSite(ws.dataset.wendSite); return; }
  const wr = t.closest('[data-wend-report]');
  if (wr) { openSiteReport(wr.dataset.wendReport); }
});
shipSheet.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.id === 'shipSign') { state.settings.shipSign = t.value.trim(); saveSettings(); if (shipMode === 'ship') { const rec = siteById(shipRecId); if (rec) document.getElementById('shipText').value = shipMessage(rec); } return; }
  if (t.dataset.rpOpt) {
    state.settings.reportOpt = { ...reportOpt(), [t.dataset.rpOpt]: t.checked };
    saveSettings();
    const box = shipSheet.querySelector('.rp-preview');
    if (box && !box.hidden) box.innerHTML = `<div class="rp-scale">${siteReportHTML(reportKey, reportOpt())}</div>`;
  }
});
viewEl.addEventListener('click', (ev) => {
  const r = ev.target.closest('[data-site-report]');
  if (r) { openSiteReport(state.siteKey); }
});
