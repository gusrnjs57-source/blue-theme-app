'use strict';
/* =========================================================
 * 전체 엑셀 파일 (.xlsx) — 모든 기록을 시트별로 정리
 * 요약 · 업무일지 · 월별 근무 · 연차 · 수리 · 생산 · 견적서 · 현장 제품 · 현장 기록 · 거래처 · 공휴일
 * JSZip(vendor)으로 엑셀 파일을 직접 만듦 (인터넷 필요 없음)
 * ========================================================= */
const XL_NUM = 3;   // #,##0
const XL_HEAD = 1;  // 제목 줄
const XL_WRAP = 2;  // 줄바꿈 있는 글

function xlEsc(v) {
  return String(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function xlCol(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
/** 화면 폭 기준 글자 길이 (한글은 2칸) */
function xlLen(v) { return [...String(v ?? '').split('\n').reduce((a, l) => (l.length > a.length ? l : a), '')].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0); }
function xlSheetXML(rows, noFilter) {
  const width = rows.reduce((a, r) => Math.max(a, r.length), 0);
  const widths = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(6, ...rows.map((r) => xlLen(r[c]) + 2))));
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v === '' || v == null) return '';
    const ref = `${xlCol(ci)}${ri + 1}`;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${ri && Number.isInteger(v) && Math.abs(v) >= 1000 ? ` s="${XL_NUM}"` : ''}><v>${v}</v></c>`;
    const s = ri === 0 ? XL_HEAD : String(v).includes('\n') ? XL_WRAP : 0;
    return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${xlEsc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const last = `${xlCol(Math.max(0, width - 1))}${Math.max(1, rows.length)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${body}</sheetData>${!noFilter && rows.length > 1 && width > 1 ? `<autoFilter ref="A1:${last}"/>` : ''}</worksheet>`;
}
/** sheets: [{ name, rows }] → Blob(.xlsx) */
async function buildXlsx(sheets) {
  const JSZip = await loadLib('vendor/jszip.min.js', 'JSZip');
  const zip = new JSZip();
  const names = sheets.map((s) => s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  // 제목 줄 필터(▼) 범위
  const filt = sheets.map((s, i) => (!s.noFilter && s.rows.length > 1 && s.rows[0].length > 1
    ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xlEsc(names[i])}'!$A$1:$${xlCol(s.rows[0].length - 1)}$${s.rows.length}</definedName>` : '')).filter(Boolean);
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filt.length ? `<definedNames>${filt.join('')}</definedNames>` : ''}</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><color rgb="FF1D2B4F"/><name val="맑은 고딕"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCEBFF"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9DB8E0"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"><alignment vertical="top"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, xlSheetXML(s.rows.length ? s.rows : [['(내용 없음)']], s.noFilter)));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}

/* ---------- 시트 내용 ---------- */
const BY_LABEL = { button: '버튼', flex: '플렉스 자동' };
function xlHours(min) { return min ? round3(min / 60) : ''; }
function xlEntryRows() {
  const rows = [['날짜', '요일', '공휴일', '유형', '출근', '퇴근', '출근 기록', '퇴근 기록', '휴게(분)', '근무(시간)', '근무', '잔업 체크', '하루 기준 넘은 시간', '연차 사용(일)', '현장/생산', '오늘 한 일', '내일 할 일', '메모', '일지 상태']];
  Object.values(state.entries).sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
    const k = e.date;
    const min = liveWorked(e, k), over = liveOver(e, k);
    const sites = (e.siteIds || []).map((id) => siteById(id)?.name).filter(Boolean).join(', ');
    const leave = isLeave(e) ? `${TYPE_LABEL[e.type]}${e.leaveStart && e.leaveEnd ? ` ${e.leaveStart}~${e.leaveEnd}` : ''}` : TYPE_LABEL[e.type || 'work'];
    rows.push([k, DOW[fromKey(k).getDay()], holidayOf(k)?.name || '', leave, e.start || '', e.end || '', BY_LABEL[e.startBy] || '', BY_LABEL[e.endBy] || '', e.start ? Number(e.breakMin) || 0 : '',
      xlHours(min), min ? fmtLong(min) : '', e.ot ? 'O' : '', over ? fmtLong(over) : '', leaveDayValue(e) || '', sites,
      e.done || '', e.plan || '', e.note || '', entryHasText(e) ? (e.wip ? '작성 중' : '작성 완료') : '']);
  });
  return rows;
}
function xlMonthRows() {
  const rows = [['월', '근무일', '근무(시간)', '근무', '잔업 체크한 날 잔업', '예상 잔업수당(원)', '연차 사용(일)', '일지 쓴 날']];
  const months = [...new Set(Object.keys(state.entries).map((k) => k.slice(0, 7)))].sort();
  months.forEach((m) => {
    const keys = Object.keys(state.entries).filter((k) => k.startsWith(m));
    const days = keys.filter((k) => state.entries[k].start).length;
    const min = keys.reduce((a, k) => a + liveWorked(state.entries[k], k), 0);
    const ot = otMinutesOf(keys);
    rows.push([m, days, xlHours(min), min ? fmtLong(min) : '', ot ? fmtLong(ot) : '', otPay(ot) || '', round3(keys.reduce((a, k) => a + leaveDayValue(state.entries[k]), 0)) || '', keys.filter((k) => entryHasText(state.entries[k])).length]);
  });
  return rows;
}
function xlLeaveRows() {
  const rows = [['날짜', '요일', '종류', '시간', '사용(일)', '메모']];
  Object.values(state.entries).filter(isLeave).sort((a, b) => a.date.localeCompare(b.date))
    .forEach((e) => rows.push([e.date, DOW[fromKey(e.date).getDay()], TYPE_LABEL[e.type], e.leaveStart && e.leaveEnd ? `${e.leaveStart}~${e.leaveEnd}` : '', leaveDayValue(e) || '', e.note || '']));
  return rows;
}
function xlQuoteRows() {
  const rows = [['견적번호', '견적일', '현장명', '회사명', '품목 수', '공급가액', '부가세', '합계', '품목']];
  state.sites.filter((s) => s.quote).sort((a, b) => (a.quote.date || '').localeCompare(b.quote.date || '') || String(a.quote.no).localeCompare(String(b.quote.no))).forEach((s) => {
    const q = s.quote;
    const items = (q.items || []).filter((it) => it.name || it.price);
    const sup = typeof quoteTotal === 'function' ? quoteTotal(q) : 0;
    const vat = Math.round(sup * VAT_RATE);
    rows.push([q.no || '', q.date || '', s.name || '', s.bizName || '', items.length, sup, vat, sup + vat,
      items.map((it) => `${it.name || ''}${it.qty ? ` ×${it.qty}` : ''}${it.price ? ` @${Number(it.price).toLocaleString('ko-KR')}` : ''}`).join('\n')]);
  });
  return rows;
}
function xlFieldRows() {
  const rows = [['현재 위치', '회사명', '제품명', '카메라 S/N', '라우터 S/N', '마지막 기록', '마지막 날짜', '거쳐 간 현장']];
  if (typeof fieldUnits !== 'function') return rows;
  const sites = allSites();
  const locName = (loc) => LOC_LABEL[loc] || sites.get(loc)?.name || loc;
  [...fieldUnits().values()].map((u) => ({ u, l: unitLabel(u), where: locName(u.loc) }))
    .sort((a, b) => a.where.localeCompare(b.where, 'ko') || a.l.model.localeCompare(b.l.model, 'ko'))
    .forEach(({ u, l, where }) => rows.push([where, u.loc.startsWith('@') ? '' : sites.get(u.loc)?.biz || '', l.model, l.camera, l.router, u.last?.label || '', u.last?.date || '',
      [...u.sites].map((k) => sites.get(k)?.name || k).join(', ')]));
  return rows;
}
function xlFieldEventRows() {
  const rows = [['날짜', '종류', '현장 / 출발', '도착', '제품', '메모', '적은 날']];
  (state.field?.events || []).slice().sort((a, b) => (a.date || keyDate(a.createdAt)).localeCompare(b.date || keyDate(b.createdAt))).forEach((e) => {
    const dev = e.dev ? [e.dev.model, e.dev.camera, e.dev.router].filter(Boolean).join(' · ') : String(e.key || '').replace(/^[CR]:/, '');
    rows.push([e.date || '', { add: '현장에서 확인·등록', move: '현장 이동', dispose: '폐기' }[e.type] || e.type, e.type === 'move' ? e.from || '(모름)' : e.site || '', e.type === 'move' ? e.to || '' : '', dev, e.note || '', keyDate(e.createdAt)]);
  });
  return rows;
}
function xlContactRows() {
  const rows = [['구분', '회사명', '담당자', '연락처', '이메일', '주소', '메모']];
  (state.contacts || []).slice().sort((a, b) => (a.company || '').localeCompare(b.company || '', 'ko'))
    .forEach((c) => rows.push([c.kind ? KIND[c.kind]?.label || '' : '', c.company || '', c.manager || '', c.phone || '', c.email || '', c.address || '', c.memo || '']));
  return rows;
}
function xlHolidayRows() {
  return [['날짜', '이름', '매년 반복'], ...holidayList().slice().sort((a, b) => a.date.localeCompare(b.date)).map((h) => [h.date, h.name || '', h.yearly ? 'O' : ''])];
}
function xlSummaryRows() {
  const li = leaveInfo();
  const keys = Object.keys(state.entries).sort();
  const devs = (kind) => sitesOfKind(kind).reduce((a, s) => a + siteDeviceCount(s), 0);
  const rows = [['항목', '내용'],
    ['만든 날', fmtDateTime(new Date())],
    ['일지 기간', keys.length ? `${keys[0]} ~ ${keys.at(-1)}` : ''],
    ['일지 쓴 날', Object.values(state.entries).filter(entryHasText).length],
    ['출근한 날', Object.values(state.entries).filter((e) => e.start).length],
    ['수리', `${sitesOfKind('repair').length}건 · 제품 ${devs('repair')}대`],
    ['생산', `${sitesOfKind('production').length}건 · 제품 ${devs('production')}대`],
    ['견적서', state.sites.filter((s) => s.quote).length],
    ['거래처', (state.contacts || []).length],
    ['이번 주 근무', fmtLong(weekMinutes())],
    ['이번 달 잔업 (잔업 체크한 날)', fmtLong(otMinutesOf(monthKeys()))]];
  if (li) rows.push(['입사일', state.settings.hireDate], ['이번 연차 기간', `${li.start} ~ ${li.end}`], ['연차', `발생 ${li.total}일 · 사용 ${li.used}일 · 남은 ${li.left}일`]);
  rows.push(['', ''], ['시트 안내', '업무일지: 날짜별 출퇴근·일지 / 월별 근무 / 연차 / 수리·생산: 제품 한 대가 한 줄 / 견적서 / 현장 제품: 지금 있는 곳 / 현장 기록 / 거래처 / 공휴일']);
  return rows;
}
async function exportAllXlsx() {
  try {
    toast('엑셀 파일을 만드는 중…');
    const blob = await buildXlsx([
      { name: '요약', rows: xlSummaryRows(), noFilter: true },
      { name: '업무일지', rows: xlEntryRows() },
      { name: '월별 근무', rows: xlMonthRows() },
      { name: '연차', rows: xlLeaveRows() },
      { name: '수리', rows: recordsRows('repair') },
      { name: '생산', rows: recordsRows('production') },
      { name: '견적서', rows: xlQuoteRows() },
      { name: '현장 제품', rows: xlFieldRows() },
      { name: '현장 기록', rows: xlFieldEventRows() },
      { name: '거래처', rows: xlContactRows() },
      { name: '공휴일', rows: xlHolidayRows() },
    ]);
    const name = `worklog-all_${fileStamp()}.xlsx`;
    download(name, blob, blob.type);
    toast(`엑셀 파일을 저장했어요 · ${name}`, 3500);
  } catch (e) {
    alert(`엑셀 파일을 만들지 못했어요.\n${e?.message || e}`);
  }
}
