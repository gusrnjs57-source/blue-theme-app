/* =========================================================
 * 견적서 (수리 내역 → 회사 견적서 양식 엑셀 / PDF)
 *
 * - 회사 견적서 양식(.xlsx)은 이 기기에만 저장돼요 (깃허브에 올리지 않음: 도장·연락처 보호).
 * - 엑셀: 양식 파일의 칸에 값만 채워 넣어 서식·도장·로고·체크박스를 그대로 유지.
 * - PDF: 양식 내용을 읽어 A4 화면으로 다시 그린 뒤 이미지 PDF로 저장.
 * ========================================================= */
const QUOTE_TPL_KEY = 'worklog.quoteTpl.v1';
const QUOTE_FIRST_ROW = 19;
const QUOTE_LAST_ROW = 35;
const QUOTE_MAX_ITEMS = QUOTE_LAST_ROW - QUOTE_FIRST_ROW + 1; // 17줄
const QUOTE_COLS = ['cat', 'name', 'perf', 'spec', 'period', 'qty', 'price', 'etc'];
const QUOTE_COL_LETTER = { no: 'A', cat: 'B', name: 'C', perf: 'D', spec: 'E', period: 'F', qty: 'G', price: 'H', sum: 'I', etc: 'J' };
const VAT_NOTE = '* 부가세 미 포함 금액입니다.';

/* ---------- 설정 ---------- */
function quoteSettings() {
  return { prefix: 'STQ-', startSeq: 20, repairPrice: 40000, partPrice: {}, ...(state.settings.quote || {}) };
}
function saveQuoteSettings(patch) {
  state.settings.quote = { ...quoteSettings(), ...patch };
  saveSettings();
}

/* ---------- 양식 파일 (이 기기에만 저장) ---------- */
function loadQuoteTpl() { try { return JSON.parse(localStorage.getItem(QUOTE_TPL_KEY) || 'null'); } catch { return null; } }
function b64FromBuf(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function bufFromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let libPromises = {};
function loadLib(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!libPromises[src]) {
    libPromises[src] = new Promise((ok, fail) => {
      const sc = document.createElement('script');
      sc.src = src;
      sc.onload = () => ok(window[globalName]);
      sc.onerror = () => { delete libPromises[src]; fail(new Error(src)); };
      document.head.appendChild(sc);
    });
  }
  return libPromises[src];
}
const loadJSZip = () => loadLib('vendor/jszip.min.js', 'JSZip');
const loadH2C = () => loadLib('vendor/html2canvas.min.js', 'html2canvas');

const xmlUnesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 양식 파일을 읽어 칸 값·그림을 꺼냄 */
async function parseQuoteTpl(buf) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buf);
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const sheet = await zip.file(sheetPath)?.async('string');
  if (!sheet) throw new Error('엑셀 시트를 찾지 못했어요');
  const ssXml = (await zip.file('xl/sharedStrings.xml')?.async('string')) || '';
  const shared = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlUnesc([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const cells = {};
  for (const m of sheet.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, ref, attrs, inner = ''] = m;
    const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    const isT = inner.match(/<is>([\s\S]*?)<\/is>/)?.[1];
    if (/t="s"/.test(attrs) && v != null) cells[ref] = shared[Number(v)] ?? '';
    else if (isT != null) cells[ref] = xmlUnesc([...isT.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
    else if (v != null) cells[ref] = /t="str"/.test(attrs) ? xmlUnesc(v) : Number(v);
  }
  // 그림 (도장 · 로고): 어느 행에 붙어 있는지 함께
  const images = [];
  const drawRels = (await zip.file('xl/drawings/_rels/drawing1.xml.rels')?.async('string')) || '';
  const drawing = (await zip.file('xl/drawings/drawing1.xml')?.async('string')) || '';
  for (const m of drawing.matchAll(/<xdr:twoCellAnchor[^>]*>([\s\S]*?)<\/xdr:twoCellAnchor>/g)) {
    const body = m[1];
    const emb = body.match(/<xdr:pic>[\s\S]*?r:embed="([^"]+)"/)?.[1];
    if (!emb) continue;
    const target = drawRels.match(new RegExp(`Id="${emb}"[^>]*Target="([^"]+)"`))?.[1] || drawRels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${emb}"`))?.[1];
    if (!target) continue;
    const path = 'xl/' + target.replace(/^\.\.\//, '');
    const f = zip.file(path);
    if (!f) continue;
    const ext = path.split('.').pop().toLowerCase();
    const num = (re) => Number(body.match(re)?.[1] || 0);
    images.push({
      fromCol: num(/<xdr:from><xdr:col>(\d+)/), fromRow: num(/<xdr:from><xdr:col>\d+<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>(\d+)/),
      cx: num(/<a:ext cx="(\d+)"/), cy: num(/<a:ext cx="\d+" cy="(\d+)"/),
      src: `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${await f.async('base64')}`,
    });
  }
  // 결제 조건 체크박스 (Terms of Payment)
  const terms = [];
  const grp = drawing.match(/<xdr:grpSp>([\s\S]*?)<\/xdr:grpSp>/)?.[1] || drawing;
  for (const m of grp.matchAll(/name="Check Box \d+"[\s\S]*?<\/xdr:sp>/g)) {
    const txt = [...m[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => xmlUnesc(t[1])).join('').trim();
    if (txt && !terms.some((t) => t.label === txt)) terms.push({ label: txt, checked: false });
  }
  const ctrl = Object.keys(zip.files).filter((p) => /^xl\/ctrlProps\/ctrlProp\d+\.xml$/.test(p)).sort((a, b) => Number(a.match(/(\d+)\.xml/)[1]) - Number(b.match(/(\d+)\.xml/)[1]));
  for (let i = 0; i < ctrl.length && i < terms.length; i++) terms[i].checked = /checked="Checked"/.test(await zip.file(ctrl[i]).async('string'));
  const ok = /No/i.test(String(cells.A18 || '')) && /합계/.test(String(cells.I18 || '')) && cells.A12 != null;
  return { cells, images, terms, ok };
}

async function registerQuoteTpl(file) {
  const buf = await file.arrayBuffer();
  const info = await parseQuoteTpl(buf);
  if (!info.ok && !confirm('견적서 양식과 칸 위치가 조금 달라 보여요.\n(18행에 No.~합계 제목, 19~35행 품목, 36행 Total)\n그래도 이 파일을 양식으로 쓸까요?')) return false;
  safeSet(QUOTE_TPL_KEY, JSON.stringify({ name: file.name, savedAt: Date.now(), b64: b64FromBuf(buf) }));
  tplInfoCache = null;
  // 처음 등록할 때: 양식에 적힌 견적번호·수리비 단가를 기본값으로
  const c = info.cells;
  const had = state.settings.quote || {};
  const patch = {};
  if (typeof c.H20 === 'number' && had.repairPrice == null) patch.repairPrice = c.H20;
  const m = String(c.H12 || '').match(/^([A-Za-z]+-?)\d*?(\d{4})$/);
  if (m && had.prefix == null) { patch.prefix = m[1]; if (had.startSeq == null) patch.startSeq = Number(m[2]) || 0; }
  if (Object.keys(patch).length) saveQuoteSettings(patch);
  return true;
}
let tplInfoCache = null;
async function quoteTplInfo() {
  const t = loadQuoteTpl();
  if (!t) return null;
  if (tplInfoCache?.savedAt === t.savedAt) return tplInfoCache.info;
  const info = await parseQuoteTpl(bufFromB64(t.b64));
  tplInfoCache = { savedAt: t.savedAt, info };
  return info;
}

/* ---------- 수리 기록 → 견적 내용 ---------- */
function yymmdd(k) { return k ? k.slice(2).replace(/-/g, '') : ''; }
/** 견적번호: 앞글자 + 날짜 + 순번. 날짜가 바뀌면 시작 번호(예: 0020)부터, 같은 날짜면 +1 */
function nextQuoteNo(dateKey, excludeId = null) {
  const qs = quoteSettings();
  const head = `${qs.prefix}${yymmdd(dateKey)}`;
  const used = state.sites
    .filter((r) => r.id !== excludeId && r.quote?.no?.startsWith(head))
    .map((r) => Number(r.quote.no.slice(head.length)))
    .filter((n) => Number.isFinite(n));
  const seq = used.length ? Math.max(...used) + 1 : (Number(qs.startSeq) || 0);
  return { no: `${head}${String(seq).padStart(4, '0')}`, seq };
}
/** 수리 기록에서 품목 자동 작성: 제품명별 부품 교체 + 수리비 */
function autoQuoteItems(rec) {
  const qs = quoteSettings();
  const devs = (rec.devices || []).filter((d) => deviceFilled(d) || (d.history || []).length);
  const ok = devs.filter((d) => !d.failed);
  const groups = new Map();
  ok.forEach((d) => {
    const key = (d.model || '').trim() || '-';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  });
  const items = [];
  for (const [model, list] of groups) {
    const parts = {};
    list.forEach((d) => (d.history || []).filter((h) => !rec.startDate || !h.date || h.date >= rec.startDate).forEach((h) => { parts[h.part] = (parts[h.part] || 0) + 1; }));
    Object.entries(parts).forEach(([part, n]) => items.push({ cat: '', name: model === '-' ? '' : model, perf: '', spec: `${PART_LABEL[part] || part} 교체`, period: '', qty: n, price: rec.costFree ? 0 : (qs.partPrice[part] ?? ''), etc: '' }));
    items.push({ cat: '', name: model === '-' ? '' : model, perf: '', spec: '수리비', period: '', qty: list.length, price: rec.costFree ? 0 : qs.repairPrice, etc: rec.costFree ? '무상' : '' });
  }
  if (!items.length) items.push({ cat: '', name: '', perf: '', spec: '수리비', period: '', qty: 1, price: qs.repairPrice, etc: '' });
  return items;
}
function newQuote(rec) {
  const date = rec.endDate || todayKey();
  const { no, seq } = nextQuoteNo(date);
  return {
    no, seq, date,
    to: rec.name || '', toManager: rec.manager || '',
    validity: '', delivery: '',
    items: autoQuoteItems(rec),
    createdAt: Date.now(),
  };
}
function quoteTotal(q) { return (q.items || []).reduce((a, it) => a + (Number(it.qty) || 0) * (Number(it.price) || 0), 0); }

/* ---------- 엑셀 만들기 (양식 칸에 값 채우기) ---------- */
function setCellXml(xml, ref, value, { formula } = {}) {
  const row = Number(ref.match(/\d+/)[0]);
  const cellRe = new RegExp(`<c r="${ref}"((?:\\s[^>]*?)?)(?:\\/>|>[\\s\\S]*?<\\/c>)`);
  const build = (attrs) => {
    const a = attrs.replace(/\st="[^"]*"/, '');
    if (formula) return `<c r="${ref}"${a}><f>${xmlEsc(formula)}</f><v>${Number(value) || 0}</v></c>`;
    if (value === '' || value == null) return `<c r="${ref}"${a}/>`;
    if (typeof value === 'number') return `<c r="${ref}"${a}><v>${value}</v></c>`;
    return `<c r="${ref}"${a} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(value)}</t></is></c>`;
  };
  if (cellRe.test(xml)) return xml.replace(cellRe, (_, attrs) => build(attrs || ''));
  // 칸이 없으면 해당 행에 순서대로 끼워 넣기
  const rowRe = new RegExp(`(<row r="${row}"[^>]*?)(\\/>|>([\\s\\S]*?)<\\/row>)`);
  const colNum = (r) => r.match(/[A-Z]+/)[0].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  if (!rowRe.test(xml)) return xml;
  return xml.replace(rowRe, (all, open, _end, inner = '') => {
    const cells = [...inner.matchAll(/<c r="([A-Z]+\d+)"[\s\S]*?(?:\/>|<\/c>)/g)];
    const after = cells.find((m) => colNum(m[1]) > colNum(ref));
    const nc = build('');
    const newInner = after ? inner.slice(0, after.index) + nc + inner.slice(after.index) : inner + nc;
    return `${open.replace(/\/$/, '')}>${newInner}</row>`;
  });
}
function excelSerial(k) { const d = fromKey(k); return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000); }

async function buildQuoteXlsx(q) {
  const t = loadQuoteTpl();
  if (!t) throw new Error('no-template');
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(bufFromB64(t.b64));
  const path = 'xl/worksheets/sheet1.xml';
  let x = await zip.file(path).async('string');
  const info = await quoteTplInfo();
  x = setCellXml(x, 'C12', q.to);
  x = setCellXml(x, 'C13', q.toManager);
  x = setCellXml(x, 'C14', excelSerial(q.date));
  if (q.validity) x = setCellXml(x, 'C15', q.validity);
  x = setCellXml(x, 'H12', q.no);
  // 품목 줄 비우고 다시 쓰기 (부가세 안내 문구는 품목 바로 아래)
  const total = quoteTotal(q);
  for (let r = QUOTE_FIRST_ROW; r <= QUOTE_LAST_ROW; r++) {
    const it = q.items[r - QUOTE_FIRST_ROW];
    const L = QUOTE_COL_LETTER;
    if (it) {
      x = setCellXml(x, `${L.no}${r}`, r - QUOTE_FIRST_ROW + 1);
      QUOTE_COLS.forEach((c) => {
        const v = it[c];
        const num = ['qty', 'price'].includes(c) && v !== '' && v != null && !Number.isNaN(Number(v));
        x = setCellXml(x, `${L[c]}${r}`, num ? Number(v) : (v ?? ''));
      });
      x = setCellXml(x, `${L.sum}${r}`, (Number(it.qty) || 0) * (Number(it.price) || 0), { formula: `H${r}*G${r}` });
    } else {
      ['no', ...QUOTE_COLS, 'sum'].forEach((c) => { x = setCellXml(x, `${L[c]}${r}`, r === QUOTE_FIRST_ROW + q.items.length && c === 'spec' ? VAT_NOTE : ''); });
    }
  }
  x = setCellXml(x, 'I36', total, { formula: `SUM(I${QUOTE_FIRST_ROW}:I${QUOTE_LAST_ROW})` });
  x = setCellXml(x, 'C16', total, { formula: 'I36' });
  if (q.delivery != null) x = setCellXml(x, 'E39', q.delivery);
  zip.file(path, x);
  // 결제 조건 체크박스
  if (info?.terms?.length && q.term != null) {
    const ctrl = Object.keys(zip.files).filter((p) => /^xl\/ctrlProps\/ctrlProp\d+\.xml$/.test(p)).sort((a, b) => Number(a.match(/(\d+)\.xml/)[1]) - Number(b.match(/(\d+)\.xml/)[1]));
    for (let i = 0; i < ctrl.length; i++) {
      let s = await zip.file(ctrl[i]).async('string');
      s = s.replace(/\schecked="Checked"/, '');
      if (i === Number(q.term)) s = s.replace('objectType="CheckBox"', 'objectType="CheckBox" checked="Checked"');
      zip.file(ctrl[i], s);
    }
  }
  // 계산 순서 파일 제거 + 열 때 다시 계산
  if (zip.file('xl/calcChain.xml')) {
    zip.remove('xl/calcChain.xml');
    const ct = await zip.file('[Content_Types].xml').async('string');
    zip.file('[Content_Types].xml', ct.replace(/<Override[^>]*calcChain[^>]*\/>/, ''));
    const rel = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    zip.file('xl/_rels/workbook.xml.rels', rel.replace(/<Relationship[^>]*calcChain[^>]*\/>/, ''));
  }
  let wb = await zip.file('xl/workbook.xml').async('string');
  wb = /<calcPr[^>]*fullCalcOnLoad/.test(wb) ? wb : wb.replace(/<calcPr([^>]*?)\s*\/>/, '<calcPr$1 fullCalcOnLoad="1"/>');
  zip.file('xl/workbook.xml', wb);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}

/* ---------- PDF 만들기 (A4 화면 → 이미지 PDF) ---------- */
const COL_W = [4.69, 14.68, 15.58, 18.76, 18.76, 6.66, 10.74, 12.71, 10.74, 13.77];
function quoteSheetHTML(q, info) {
  const c = info?.cells || {};
  const s = (ref, d = '') => escapeHTML(c[ref] ?? d).replace(/\n/g, '<br>');
  const sum = COL_W.reduce((a, b) => a + b, 0);
  const cols = COL_W.map((w) => `<col style="width:${((w / sum) * 100).toFixed(2)}%">`).join('');
  const total = quoteTotal(q);
  const head = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((L) => `<th>${s(L + '18')}</th>`).join('');
  const rows = [];
  for (let i = 0; i < QUOTE_MAX_ITEMS; i++) {
    const it = q.items[i];
    if (it) {
      const amt = (Number(it.qty) || 0) * (Number(it.price) || 0);
      rows.push(`<tr><td class="c">${i + 1}</td><td class="c">${escapeHTML(it.cat)}</td><td class="c">${escapeHTML(it.name)}</td><td class="c">${escapeHTML(it.perf)}</td><td class="c">${escapeHTML(it.spec)}</td><td class="c">${escapeHTML(it.period)}</td><td class="c">${it.qty === '' ? '' : Number(it.qty).toLocaleString('ko-KR')}</td><td class="r">${it.price === '' ? '' : Number(it.price).toLocaleString('ko-KR')}</td><td class="r">${amt.toLocaleString('ko-KR')}</td><td class="c">${escapeHTML(it.etc)}</td></tr>`);
    } else rows.push(`<tr><td></td><td></td><td></td><td></td><td class="c note">${i === q.items.length ? escapeHTML(VAT_NOTE) : ''}</td><td></td><td></td><td></td><td></td><td></td></tr>`);
  }
  const imgs = info?.images || [];
  const seal = imgs.find((m) => m.fromRow < 12);
  const logo = imgs.find((m) => m.fromRow > 36);
  const px = (emu) => Math.round(emu / 9525);
  const terms = (info?.terms || []).map((t, i) => `<span class="term">${(q.term != null ? Number(q.term) === i : t.checked) ? '☑' : '☐'} ${escapeHTML(t.label)}</span>`).join('');
  const d = fromKey(q.date);
  return `
  <div class="qs">
    <div class="qs-title">${s('A1', '견    적    서\n(QUOTATION)').replace(/<br>/, '<small>').replace(/$/, '</small>').replace(/<small><\/small>$/, '')}</div>
    <div class="qs-top">
      <div class="qs-addr">${s('A6')}</div>
      <div class="qs-biz"><div>${s('H6')}</div><div>${s('H7')}</div><div>${s('H8')}</div>
        ${seal ? `<img class="qs-seal" src="${seal.src}" style="width:${px(seal.cx)}px;height:${px(seal.cy)}px" alt="">` : ''}</div>
    </div>
    <table class="qs-t">${cols}
      <tr><th colspan="2">${s('A12')}</th><td colspan="3">${escapeHTML(q.to)}</td><th colspan="2">${s('F12')}</th><td colspan="3">${escapeHTML(q.no)}</td></tr>
      <tr><th colspan="2">${s('A13')}</th><td colspan="3">${escapeHTML(q.toManager)}</td><th colspan="2">${s('F13')}</th><td colspan="3">${s('H13')}</td></tr>
      <tr><th colspan="2">${s('A14')}</th><td colspan="3">${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}</td><th colspan="2">${s('F14')}</th><td colspan="3">${s('H14')}</td></tr>
      <tr><th colspan="2">${s('A15')}</th><td colspan="3">${escapeHTML(q.validity || c.C15 || '')}</td><th colspan="2" rowspan="2">${s('F15')}</th><td colspan="3">${s('H15')}</td></tr>
      <tr><th colspan="2">${s('A16')}</th><td colspan="3"><b>₩${total.toLocaleString('ko-KR')}</b></td><td colspan="3" class="u">${s('H16')}</td></tr>
    </table>
    <table class="qs-t qs-items">${cols}
      <tr class="h">${head}</tr>
      ${rows.join('')}
      <tr><th colspan="8">${s('A36', 'Total (VAT not included)')}</th><td colspan="2" class="r"><b>₩ ${total.toLocaleString('ko-KR')}</b></td></tr>
    </table>
    <table class="qs-t">${cols}
      <tr><th colspan="4">${s('A38', 'Terms of Payment')}</th><td colspan="6">${terms}</td></tr>
      <tr><th colspan="4">${s('A39', '* Remark 납기')}</th><td colspan="6">${escapeHTML(q.delivery || '')}</td></tr>
    </table>
    <div class="qs-remark">${s('A40').replace(/^(<br>)+/, '')}${logo ? `<img class="qs-logo" src="${logo.src}" style="width:${px(logo.cx)}px;height:${px(logo.cy)}px" alt="">` : ''}</div>
  </div>`;
}

/** JPEG 한 장짜리 A4 PDF 만들기 */
function jpegToPdf(jpegBytes, w, h) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let len = 0;
  const push = (p) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const PW = 595.28, PH = 841.89;
  const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`); push(jpegBytes); push('\nendstream'); });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len);
  let o = 0;
  parts.forEach((p) => { out.set(p, o); o += p.length; });
  return new Blob([out], { type: 'application/pdf' });
}
async function buildQuotePdf(q) {
  const [h2c, info] = await Promise.all([loadH2C(), quoteTplInfo()]);
  const host = document.createElement('div');
  host.className = 'qs-host';
  host.innerHTML = quoteSheetHTML(q, info);
  document.body.appendChild(host);
  try {
    await Promise.all([...host.querySelectorAll('img')].map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))));
    if (document.fonts?.ready) await document.fonts.ready;
    const page = host.firstElementChild;
    const canvas = await h2c(page, { scale: 2.5, backgroundColor: '#ffffff', logging: false, width: page.offsetWidth, height: page.offsetHeight });
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    return jpegToPdf(bufFromB64(dataUrl.split(',')[1]), canvas.width, canvas.height);
  } finally { host.remove(); }
}

/* ---------- 저장 / 공유 ---------- */
/** 파일 이름: 견적서 현장명_26_01_01 (날짜 = 출고일, 없으면 견적일자) */
function quoteFileBase(q) {
  const rec = siteById(quoteRecId);
  const site = String(rec?.name || q.to || '현장').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const k = rec?.endDate || q.date || todayKey();
  return `견적서 ${site}_${k.slice(2).replace(/-/g, '_')}`;
}
async function saveBlob(blob, name) {
  // 공유 창 없이 바로 파일로 저장 (안드로이드: 내 파일 › 다운로드)
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`📥 ${name} 저장 · 내 파일 › 다운로드`, 3200);
}

/* ---------- 견적서 화면 ---------- */
const quoteSheet = document.createElement('dialog');
quoteSheet.className = 'sheet quote';
quoteSheet.innerHTML = '<div class="sheet-body" id="quoteBody"></div>';
document.body.appendChild(quoteSheet);
let quoteRecId = null;
let quoteDraft = null;

function openQuote(recId, { fresh = false } = {}) {
  const rec = siteById(recId);
  if (!rec) return;
  quoteRecId = recId;
  quoteDraft = rec.quote && !fresh ? structuredClone(rec.quote) : newQuote(rec);
  // 수리 기록의 수리비 품목이 기준 → 견적서 품목과 항상 같게
  if (rec.costItems?.length && !rec.costFree) quoteDraft.items = structuredClone(rec.costItems);
  if (!quoteDraft.items?.length) quoteDraft.items = autoQuoteItems(rec);
  renderQuote();
  if (!quoteSheet.open) quoteSheet.showModal();
}
function renderQuote() {
  const q = quoteDraft;
  const rec = siteById(quoteRecId);
  const tpl = loadQuoteTpl();
  const total = quoteTotal(q);
  const vat = Math.round(total * 0.1);
  const f = (name, label, val, extra = '') => `<label class="field"><span>${label}</span><input data-q="${name}" value="${escapeHTML(val ?? '')}" ${extra} /></label>`;
  document.getElementById('quoteBody').innerHTML = `
    <div class="sheet-head"><h2>🧾 견적서</h2><button type="button" class="icon-btn" data-q-close aria-label="닫기">✕</button></div>
    <p class="hint" style="margin:-6px 0 12px">${escapeHTML(rec?.name || '')} · 제품 ${siteDeviceCount(rec)}대${rec?.endDate ? ` · ${fmtYMD(rec.endDate)} 출고` : ''}</p>
    ${tpl ? `<div class="q-tpl ok">📄 양식: <b>${escapeHTML(tpl.name)}</b> <label class="link-btn">바꾸기<input type="file" accept=".xlsx" data-q-tpl hidden /></label></div>`
      : `<div class="q-tpl"><b>회사 견적서 양식(엑셀)을 먼저 등록해 주세요</b><br><small>한 번만 등록하면 돼요. 파일은 이 휴대폰에만 저장돼요.</small><label class="btn btn-primary">📄 양식 파일 선택<input type="file" accept=".xlsx" data-q-tpl hidden /></label></div>`}
    <div class="q-grid">
      ${f('no', '견적 번호', q.no, 'class="mono" autocapitalize="characters"')}
      ${f('date', '견적 일자', q.date, 'type="date"')}
      ${f('to', '수신처', q.to).replace('class="field"', 'class="field wide"')}
      ${f('toManager', '담당자', q.toManager)}
      ${f('validity', '견적 유효', q.validity, 'placeholder="양식 그대로"')}
      ${f('delivery', '납기 (Remark)', q.delivery, 'placeholder="비워두면 빈칸"')}
    </div>
    <div class="q-items-head"><h3>품목 <small>${q.items.length}/${QUOTE_MAX_ITEMS}</small></h3>
      <button type="button" class="link-btn" data-q-auto>↺ 수리 기록으로 다시 채우기</button></div>
    <div class="q-items">
      ${q.items.map((it, i) => `
        <div class="q-item" data-i="${i}">
          <div class="q-item-top"><b>${i + 1}</b>
            <input data-qi="spec" value="${escapeHTML(it.spec)}" placeholder="사양 (예: 수리비, 카메라 교체)" />
            <button type="button" class="icon-btn sm" data-q-del="${i}" aria-label="삭제">✕</button></div>
          <div class="q-item-grid">
            <label><span>제품명</span><input data-qi="name" value="${escapeHTML(it.name)}" /></label>
            <label><span>수량</span><input data-qi="qty" inputmode="numeric" value="${escapeHTML(it.qty)}" /></label>
            <label><span>단가</span><input data-qi="price" inputmode="numeric" value="${it.price === '' ? '' : Number(it.price).toLocaleString('ko-KR')}" /></label>
            <label class="q-sum"><span>합계</span><output>${((Number(it.qty) || 0) * (Number(it.price) || 0)).toLocaleString('ko-KR')}</output></label>
          </div>
          <details ${it.cat || it.perf || it.period || it.etc ? 'open' : ''}><summary>구분 · 성능 · 기간 · 기타</summary>
            <div class="q-item-grid">
              <label><span>구분</span><input data-qi="cat" value="${escapeHTML(it.cat)}" /></label>
              <label><span>성능</span><input data-qi="perf" value="${escapeHTML(it.perf)}" /></label>
              <label><span>기간</span><input data-qi="period" value="${escapeHTML(it.period)}" /></label>
              <label><span>기타</span><input data-qi="etc" value="${escapeHTML(it.etc)}" /></label>
            </div></details>
        </div>`).join('')}
    </div>
    <button type="button" class="btn btn-ghost btn-block" data-q-add ${q.items.length >= QUOTE_MAX_ITEMS ? 'disabled' : ''}>＋ 품목 추가</button>
    <div class="q-total">
      <div><span>공급가액 (VAT 별도)</span><b id="qTotal">${won(total)}</b></div>
      <div class="muted"><span>부가세 10%</span><span id="qVat">${won(vat)}</span></div>
      <div class="muted"><span>합계 (VAT 포함)</span><span id="qAll">${won(total + vat)}</span></div>
    </div>
    <div class="q-actions">
      <button type="button" class="btn btn-primary" data-q-save>💾 저장</button>
      <button type="button" class="btn btn-primary alt" data-q-xlsx ${tpl ? '' : 'disabled'}>📊 엑셀 저장</button>
      <button type="button" class="btn btn-primary pdf" data-q-pdf ${tpl ? '' : 'disabled'}>📄 PDF 저장</button>
      <button type="button" class="btn btn-ghost" data-q-preview ${tpl ? '' : 'disabled'}>👁 미리보기</button>
    </div>
    ${rec?.endDate && typeof openShip === 'function' ? '<button type="button" class="btn btn-primary btn-block q-ship" data-q-ship>📤 고객에게 보내기 <small>안내 문구 + 견적서 PDF</small></button>' : ''}
    ${rec?.quote ? '<button type="button" class="link-btn danger q-remove" data-q-remove>🗑 이 견적서 삭제 (수리비 품목은 남아요)</button>' : ''}
    <p class="hint">품목은 수리 기록의 수리비 품목과 같아요. 여기서 고쳐도 수리비에 그대로 반영돼요. 수리비·부품 단가는 다음 견적에 기본값으로 쓰여요.</p>
    <div class="q-preview" hidden></div>`;
}
function updateQuoteTotals() {
  const total = quoteTotal(quoteDraft);
  const vat = Math.round(total * 0.1);
  document.getElementById('qTotal').textContent = won(total);
  document.getElementById('qVat').textContent = won(vat);
  document.getElementById('qAll').textContent = won(total + vat);
}
function commitQuote({ silent = false } = {}) {
  const rec = siteById(quoteRecId);
  if (!rec) return;
  const q = quoteDraft;
  q.items = q.items.filter((it) => ['cat', 'name', 'perf', 'spec', 'period', 'price', 'etc'].some((c) => String(it[c] ?? '').trim() !== ''));
  if (!q.items.length) q.items = [{ cat: '', name: '', perf: '', spec: '', period: '', qty: 1, price: '', etc: '' }];
  q.updatedAt = Date.now();
  const firstSave = !rec.quote;
  rec.quote = structuredClone(q);
  if (!rec.costFree) { rec.cost = quoteTotal(q) || ''; rec.costMode = 'excl'; rec.costItems = structuredClone(q.items); }
  rec.updatedAt = Date.now();
  saveSites();
  // 번호 · 단가 기억
  const qs = quoteSettings();
  const patch = {};
  const pre = String(q.no).match(/^([A-Za-z]+-?)/)?.[1];
  if (pre) patch.prefix = pre;
  const rp = q.items.find((it) => it.spec === '수리비' && Number(it.price) > 0);
  if (rp) patch.repairPrice = Number(rp.price);
  const pp = { ...qs.partPrice };
  Object.entries(PART_LABEL).forEach(([k, lab]) => { const it = q.items.find((x) => x.spec === `${lab} 교체` && x.price !== ''); if (it) pp[k] = Number(it.price) || 0; });
  patch.partPrice = pp;
  saveQuoteSettings(patch);
  if (['repair', 'home'].includes(state.view)) render();
  if (!silent) toast('견적서를 저장했어요');
}
async function quoteExport(kind) {
  if (!loadQuoteTpl()) { alert('먼저 회사 견적서 양식(엑셀)을 등록해 주세요.'); return; }
  commitQuote({ silent: true });
  const btn = quoteSheet.querySelector(kind === 'xlsx' ? '[data-q-xlsx]' : '[data-q-pdf]');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '만드는 중…';
  try {
    const blob = kind === 'xlsx' ? await buildQuoteXlsx(quoteDraft) : await buildQuotePdf(quoteDraft);
    await saveBlob(blob, `${quoteFileBase(quoteDraft)}.${kind}`);
  } catch (e) {
    console.warn(e);
    alert(`${kind === 'xlsx' ? '엑셀' : 'PDF'} 파일을 만들지 못했어요.\n${e?.message || e}`);
  } finally { btn.disabled = false; btn.textContent = old; }
}

quoteSheet.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.dataset.q) { quoteDraft[t.dataset.q] = t.value; if (t.dataset.q === 'date') syncQuoteNoDate(); return; }
  const k = t.dataset.qi;
  if (!k) return;
  const i = Number(t.closest('.q-item').dataset.i);
  if (k === 'price') {
    const n = parseWon(t.value);
    t.value = t.value.trim() === '' ? '' : n.toLocaleString('ko-KR');
    quoteDraft.items[i].price = t.value === '' ? '' : n;
  } else if (k === 'qty') {
    const n = String(t.value).replace(/[^\d.]/g, '');
    t.value = n;
    quoteDraft.items[i].qty = n === '' ? '' : Number(n);
  } else quoteDraft.items[i][k] = t.value;
  if (k === 'price' || k === 'qty') {
    const it = quoteDraft.items[i];
    t.closest('.q-item').querySelector('output').textContent = ((Number(it.qty) || 0) * (Number(it.price) || 0)).toLocaleString('ko-KR');
    updateQuoteTotals();
  }
});
/** 견적 일자를 바꾸면 견적번호 가운데 날짜(YYMMDD)도 같이 바꿈: STQ-261127 0020 */
function syncQuoteNoDate() {
  const m = String(quoteDraft.no || '').match(/^(.*?)(\d{6})(\d{4})$/);
  if (!m || !quoteDraft.date || m[2] === yymmdd(quoteDraft.date)) return;
  quoteDraft.no = nextQuoteNo(quoteDraft.date, quoteRecId).no;
  const inp = quoteSheet.querySelector('[data-q=no]');
  if (inp) inp.value = quoteDraft.no;
}
quoteSheet.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.dataset.q === 'date') { quoteDraft.date = t.value; syncQuoteNoDate(); return; }
  if (t.matches('[data-q-tpl]')) {
    const file = t.files?.[0];
    if (!file) return;
    try {
      if (await registerQuoteTpl(file)) {
        const rec = siteById(quoteRecId);
        if (rec && !rec.quote) { quoteDraft.no = nextQuoteNo(quoteDraft.date, quoteRecId).no; }
        renderQuote();
        toast('견적서 양식을 등록했어요');
      }
    } catch (e) { alert(`양식 파일을 읽지 못했어요.\n${e?.message || e}`); }
  }
});
quoteSheet.addEventListener('click', async (ev) => {
  const t = ev.target;
  if (t === quoteSheet || t.closest('[data-q-close]')) { quoteSheet.close(); return; }
  if (t.closest('[data-q-add]')) {
    const last = quoteDraft.items.at(-1);
    quoteDraft.items.push({ cat: '', name: last?.name || '', perf: '', spec: '', period: '', qty: 1, price: '', etc: '' });
    renderQuote();
    quoteSheet.querySelector('.q-item:last-child [data-qi=spec]')?.focus();
    return;
  }
  const del = t.closest('[data-q-del]');
  if (del) { quoteDraft.items.splice(Number(del.dataset.qDel), 1); renderQuote(); updateQuoteTotals(); return; }
  if (t.closest('[data-q-auto]')) {
    if (!confirm('품목을 수리 기록(제품명·부품 교체·대수) 기준으로 다시 채울까요?\n지금 품목은 지워져요.')) return;
    quoteDraft.items = autoQuoteItems(siteById(quoteRecId));
    renderQuote();
    return;
  }
  if (t.closest('[data-q-save]')) { commitQuote(); quoteSheet.close(); return; }
  if (t.closest('[data-q-remove]')) {
    const rec = siteById(quoteRecId);
    if (!rec?.quote || !confirm(`'${rec.name}' 견적서를 지울까요?\n견적번호 ${rec.quote.no} · 수리비 품목은 그대로 남아요.`)) return;
    delete rec.quote; rec.updatedAt = Date.now(); saveSites();
    quoteSheet.close(); render(); toast('견적서를 지웠어요');
    return;
  }
  if (t.closest('[data-q-xlsx]')) { quoteExport('xlsx'); return; }
  if (t.closest('[data-q-pdf]')) { quoteExport('pdf'); return; }
  if (t.closest('[data-q-ship]')) { commitQuote({ silent: true }); const id = quoteRecId; quoteSheet.close(); openShip(id); return; }
  if (t.closest('[data-q-preview]')) {
    const box = quoteSheet.querySelector('.q-preview');
    if (!box.hidden) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '<p class="hint">불러오는 중…</p>';
    const info = await quoteTplInfo();
    box.innerHTML = `<div class="q-scale">${quoteSheetHTML(quoteDraft, info)}</div>`;
    const sc = box.clientWidth / 794;
    const inner = box.firstElementChild;
    inner.style.transform = `scale(${sc})`;
    box.style.height = `${inner.firstElementChild.offsetHeight * sc}px`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});
quoteSheet.addEventListener('cancel', () => { /* 닫기 */ });

/* ---------- 설정 화면: 견적서 양식 카드 ---------- */
function quoteSettingsCardHTML() {
  const t = loadQuoteTpl();
  const qs = quoteSettings();
  return `
    <section class="card">
      <h3>🧾 견적서 양식</h3>
      <p class="hint" style="margin:0 0 10px">회사 견적서 엑셀 파일을 등록하면, 수리 기록에서 견적서를 엑셀·PDF로 바로 만들 수 있어요. 양식 파일(도장 포함)은 <b>이 휴대폰에만</b> 저장돼요.</p>
      ${t ? `<div class="q-tpl ok">📄 <b>${escapeHTML(t.name)}</b> <small class="muted">${fmtDateTime(new Date(t.savedAt))} 등록</small></div>` : ''}
      <div class="setting-row">
        <label class="btn btn-primary">${t ? '📄 양식 바꾸기' : '📄 양식 파일 등록'}<input type="file" accept=".xlsx" data-q-tpl-set hidden /></label>
        ${t ? '<button type="button" class="btn btn-ghost" data-q-tpl-del>양식 삭제</button>' : ''}
      </div>
      <div class="setting-row" style="margin-top:10px">
        <label class="field"><span>견적번호 앞글자</span><input data-qset="prefix" value="${escapeHTML(qs.prefix)}" autocapitalize="characters" /></label>
        <label class="field"><span>날짜별 시작 번호</span><input data-qset="startSeq" inputmode="numeric" value="${escapeHTML(qs.startSeq)}" /></label>
        <label class="field"><span>기본 수리비 (1대)</span><input data-qset="repairPrice" inputmode="numeric" value="${Number(qs.repairPrice || 0).toLocaleString('ko-KR')}" /></label>
      </div>
      <p class="hint">오늘 날짜 다음 번호: <b>${escapeHTML(nextQuoteNo(todayKey()).no)}</b><br>앞글자 + 출고일 + 순번. 날짜가 바뀌면 ${String(Number(qs.startSeq) || 0).padStart(4, '0')}부터 다시 시작하고, 같은 날짜에 또 쓰면 +1</p>
    </section>`;
}
viewEl.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.matches('[data-q-tpl-set]')) {
    const file = t.files?.[0];
    if (!file) return;
    try { if (await registerQuoteTpl(file)) { render(); toast('견적서 양식을 등록했어요'); } } catch (e) { alert(`양식 파일을 읽지 못했어요.\n${e?.message || e}`); }
    return;
  }
  if (t.dataset.qset) {
    const k = t.dataset.qset;
    saveQuoteSettings({ [k]: k === 'prefix' ? t.value.trim() : parseWon(t.value) });
    render();
  }
});
viewEl.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-q-tpl-del]') && confirm('등록한 견적서 양식을 이 휴대폰에서 지울까요?\n(이미 작성한 견적 내용은 남아 있어요)')) {
    localStorage.removeItem(QUOTE_TPL_KEY); tplInfoCache = null; render(); toast('양식을 지웠어요');
  }
});
