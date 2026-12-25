/* ---------- 📥 엑셀·CSV로 일지 한꺼번에 올리기 ----------
 * 회사 엑셀(이카운트 등에서 뽑은 파일 포함)을 올리면
 * 1) 파일을 읽어 제목 줄(날짜·업무 내용·비고…)을 스스로 찾고
 * 2) 어느 칸이 일지의 어느 칸인지 짐작해서 보여 주고 (고칠 수 있음)
 * 3) 미리 보기 → 가져오기 하면 날짜별 일지에 넣음. 가져오기 직전에 복사본(snapBefore)을 남김.
 * 파일은 휴대폰 안에서만 읽고 어디로도 보내지 않음.
 */
const IMP_FIELDS = [
  { id: 'date', label: '📅 날짜', need: true },
  { id: 'done', label: '✅ 오늘 한 일' },
  { id: 'plan', label: '📝 내일 할 일' },
  { id: 'note', label: '💬 메모' },
  { id: 'site', label: '📍 현장·거래처' },
  { id: 'start', label: '⏰ 출근 시각' },
  { id: 'end', label: '🏁 퇴근 시각' },
];
// 제목 글자로 칸 짐작 (앞에 있는 것부터 먼저 봄: '내일 업무'는 계획, '업무 시작'은 출근)
const IMP_KEYS = [
  ['date', /날짜|일자|작업일|근무일|일시|^date$|^일$/i],
  ['plan', /내일|익일|계획|예정|할\s*일|plan/i],
  ['start', /출근|시작\s*시|시작$|start|in\s*time/i],
  ['end', /퇴근|종료|마침|end|out\s*time/i],
  ['note', /메모|비고|특이|참고|기타|note|remark/i],
  ['site', /현장|거래처|고객|장소|프로젝트|업체|site|customer/i],
  ['done', /한\s*일|업무|작업|내용|실적|금일|오늘|적요|work|task|detail/i],
];
const impState = { file: '', sheets: [], sheet: 0, rows: [], head: 0, map: {}, mode: 'append', restNote: false };

const impSheet = document.createElement('dialog');
impSheet.className = 'sheet imp-sheet';
impSheet.innerHTML = '<div class="sheet-body" id="impBody"></div>';
document.body.appendChild(impSheet);

/* ---------- 파일 읽기 ---------- */
async function impReadXlsx(buf) {
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(buf);
  const ssXml = (await zip.file('xl/sharedStrings.xml')?.async('string')) || '';
  const tText = (s) => xmlUnesc([...s.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
  const shared = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => tText(m[1]));
  // 날짜 서식(style) 찾기: 숫자로 저장된 날짜를 알아보려고
  const stXml = (await zip.file('xl/styles.xml')?.async('string')) || '';
  const fmts = {};
  for (const m of stXml.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)) fmts[m[1]] = xmlUnesc(m[2]);
  const xfs = (stXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '').match(/<xf [^>]*>/g) || [];
  const isDateFmt = (id) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (fmts[id] && /[ymd]/i.test(fmts[id].replace(/"[^"]*"|\[[^\]]*\]/g, '')));
  const dateStyle = xfs.map((x) => isDateFmt(Number(x.match(/numFmtId="(\d+)"/)?.[1] || 0)));
  // 시트 목록
  const wb = (await zip.file('xl/workbook.xml')?.async('string')) || '';
  const rels = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) || '';
  const list = [...wb.matchAll(/<sheet [^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)].map(([, name, rid]) => {
    const tg = rels.match(new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`))?.[1] || '';
    return { name: xmlUnesc(name), path: tg.startsWith('/') ? tg.slice(1) : 'xl/' + tg.replace(/^\.\//, '') };
  });
  if (!list.length) list.push({ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' });
  const sheets = [];
  for (const sh of list) {
    const xml = await zip.file(sh.path)?.async('string');
    if (!xml) continue;
    const rows = [];
    for (const rm of xml.matchAll(/<row [^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number(rm[1]) - 1, row = [];
      for (const m of (rm[2] || '').matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const [, col, attrs, inner = ''] = m;
        const ci = [...col].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        const isT = inner.match(/<is>([\s\S]*?)<\/is>/)?.[1];
        let val = '';
        if (/t="s"/.test(attrs) && v != null) val = shared[Number(v)] ?? '';
        else if (isT != null) val = tText(isT);
        else if (v != null && /t="(str|e)"/.test(attrs)) val = xmlUnesc(v);
        else if (v != null && /t="b"/.test(attrs)) val = v === '1' ? 'TRUE' : 'FALSE';
        else if (v != null) {
          const n = Number(v), s = Number(attrs.match(/s="(\d+)"/)?.[1] || -1);
          val = s >= 0 && dateStyle[s] ? { serial: n } : n;
        }
        row[ci] = val;
      }
      rows[r] = row;
    }
    sheets.push({ name: sh.name, rows: [...rows].map((x) => x || []) });
  }
  return sheets;
}
function impReadCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split('\n', 1)[0];
  const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return [{ name: 'CSV', rows }];
}
async function impReadFile(file) {
  const name = file.name || '';
  if (/\.xls$/i.test(name)) throw new Error('예전 엑셀(.xls) 파일은 못 읽어요. 엑셀에서 "다른 이름으로 저장 › .xlsx"로 바꿔서 올려 주세요.');
  const buf = await file.arrayBuffer();
  const u = new Uint8Array(buf.slice(0, 4));
  if (u[0] === 0x50 && u[1] === 0x4b) return impReadXlsx(buf); // zip = xlsx
  if (u[0] === 0xd0 && u[1] === 0xcf) throw new Error('예전 엑셀(.xls) 파일은 못 읽어요. 엑셀에서 "다른 이름으로 저장 › .xlsx"로 바꿔서 올려 주세요.');
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('\uFFFD')) { try { text = new TextDecoder('euc-kr').decode(buf); } catch { /* 그대로 */ } }
  return impReadCSV(text);
}

/* ---------- 값 바꾸기 ---------- */
function impText(v) {
  if (v == null) return '';
  if (typeof v === 'object' && 'serial' in v) { const k = impSerialKey(v.serial); return k || String(v.serial); }
  return String(v).trim();
}
function impSerialKey(n) {
  if (!(n > 20000 && n < 80000)) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
/** 여러 모양의 날짜 → 'YYYY-MM-DD' (못 읽으면 '') */
function impDate(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object' && 'serial' in v) return impSerialKey(v.serial);
  if (typeof v === 'number') return impSerialKey(v);
  const s = String(v).trim();
  let m = s.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (m) return impYMD(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})(?!\d)/); // 26.12.19
  if (m) return impYMD(2000 + +m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/); // 20261219
  if (m) return impYMD(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?(?!\d)/); // 12/19 · 12월 19일 (연도 없음)
  if (m) {
    const t = todayKey(), y = +t.slice(0, 4);
    const k = impYMD(y, +m[1], +m[2]);
    return k && k > addDaysKey(t, 31) ? impYMD(y - 1, +m[1], +m[2]) : k;
  }
  return '';
}
function impYMD(y, mo, d) {
  if (!(y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return '';
  const dt = new Date(y, mo - 1, d);
  return dt.getMonth() === mo - 1 ? `${y}-${pad(mo)}-${pad(d)}` : '';
}
/** 시각 → 'HH:MM' (못 읽으면 '') */
function impTime(v) {
  if (v == null || v === '') return '';
  let n = typeof v === 'object' && 'serial' in v ? v.serial : typeof v === 'number' ? v : null;
  if (n != null) { const f = n - Math.floor(n); return f > 0 || n === 0 ? fromMin(Math.round(f * 1440)) : ''; }
  const s = String(v).trim();
  let m = s.match(/(오전|오후|AM|PM)?\s*(\d{1,2})\s*[:시]\s*(\d{1,2})?/i);
  if (!m) return '';
  let h = +m[2]; const mi = +(m[3] || 0);
  if (/오후|PM/i.test(m[1] || '') && h < 12) h += 12;
  if (/오전|AM/i.test(m[1] || '') && h === 12) h = 0;
  return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : '';
}

/* ---------- 제목 줄 · 칸 짐작 ---------- */
function impGuessField(title) {
  const t = String(title || '').trim();
  if (!t || t.length > 30) return '';
  for (const [id, re] of IMP_KEYS) if (re.test(t)) return id;
  return '';
}
function impHeadScore(rows) {
  let best = -1;
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const ids = (rows[r] || []).map((c) => impGuessField(impText(c))).filter(Boolean);
    best = Math.max(best, new Set(ids).size + (ids.includes('date') ? 2 : 0));
  }
  return best;
}
function impFindHead(rows) {
  let best = 0, bestScore = -1;
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const ids = (rows[r] || []).map((c) => impGuessField(impText(c))).filter(Boolean);
    const score = new Set(ids).size + (ids.includes('date') ? 2 : 0);
    if (score > bestScore) { bestScore = score; best = r; }
  }
  return best;
}
function impGuessMap(head) {
  const map = {};
  (head || []).forEach((c, i) => { const id = impGuessField(impText(c)); if (id && map[id] == null) map[id] = i; });
  // 날짜 칸을 못 찾으면: 아래 줄에서 날짜처럼 보이는 첫 칸
  if (map.date == null) {
    const body = impState.rows.slice(impState.head + 1, impState.head + 8);
    for (let i = 0; i < 40 && map.date == null; i++) if (body.filter((r) => impDate(r?.[i])).length >= Math.min(2, body.length)) map.date = i;
  }
  return map;
}
function impSelectSheet(i) {
  impState.sheet = i;
  impState.rows = impState.sheets[i]?.rows || [];
  impState.head = impFindHead(impState.rows);
  impState.map = impGuessMap(impState.rows[impState.head]);
}
function impColName(i) { let s = '', n = i + 1; while (n) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; }

/** 가져올 내용 만들기: 날짜별로 모음 (같은 날 여러 줄이면 합침) */
function impBuild() {
  const { rows, head, map, restNote } = impState;
  const heads = rows[head] || [];
  const used = new Set(Object.values(map).filter((v) => v != null));
  const out = new Map(); let skipped = 0;
  for (let r = head + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!row.some((c) => impText(c))) continue;
    const k = map.date != null ? impDate(row[map.date]) : '';
    if (!k) { skipped++; continue; }
    const g = out.get(k) || { done: [], plan: [], note: [], start: '', end: '' };
    const get = (id) => (map[id] != null ? impText(row[map[id]]) : '');
    if (get('done')) g.done.push(get('done'));
    if (get('plan')) g.plan.push(get('plan'));
    const notes = [];
    if (get('site')) notes.push(`📍 ${get('site')}`);
    if (get('note')) notes.push(get('note'));
    if (restNote) heads.forEach((h, i) => { const v = impText(row[i]); if (!used.has(i) && v) notes.push(`${impText(h) || impColName(i)}: ${v}`); });
    if (notes.length) g.note.push(notes.join(' · '));
    const st = map.start != null ? impTime(row[map.start]) : '', en = map.end != null ? impTime(row[map.end]) : '';
    if (st && (!g.start || st < g.start)) g.start = st;
    if (en && (!g.end || en > g.end)) g.end = en;
    out.set(k, g);
  }
  const days = [...out.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, g]) => ({ k, done: g.done.join('\n'), plan: g.plan.join('\n'), note: g.note.join('\n'), start: g.start, end: g.end }));
  return { days, skipped };
}
/** 있던 글에 새 줄 붙이기 (이미 같은 줄이 있으면 빼고) */
function impMerge(cur, add, mode) {
  if (!add) return cur || '';
  if (mode === 'replace' || !cur) return add;
  const lines = add.split('\n').filter((l) => l.trim() && !doneHasLine(cur, l.replace(/^\s*(?:[-•*·▪︎]|\d+[.)])\s*/, '')));
  return lines.length ? `${cur.trimEnd()}\n${lines.join('\n')}` : cur;
}

/* ---------- 화면 ---------- */
function openImport() {
  Object.assign(impState, { file: '', sheets: [], sheet: 0, rows: [], head: 0, map: {}, mode: 'append', restNote: false });
  renderImport();
  impSheet.showModal();
}
function renderImport() {
  const body = document.getElementById('impBody');
  const head = `<div class="sheet-head"><h2>📥 엑셀로 일지 올리기</h2><button type="button" class="icon-btn" data-imp-close aria-label="닫기">✕</button></div>`;
  if (!impState.sheets.length) {
    body.innerHTML = `${head}
      <p class="hint" style="margin:0 0 12px">회사 엑셀이나 이카운트에서 뽑은 파일을 올리면 <b>날짜별로 일지에 한꺼번에</b> 넣어요. 파일은 휴대폰 안에서만 읽어요.</p>
      <label class="dropzone" for="impFile"><span class="dz-icon">📗</span><b>엑셀·CSV 파일 고르기</b><small>.xlsx · .csv 파일 (예전 .xls는 .xlsx로 저장해서 올려 주세요)</small></label>
      <input type="file" id="impFile" accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden />
      <ol class="imp-how"><li>파일을 고르면 앱이 <b>제목 줄</b>(날짜, 업무 내용, 비고…)을 찾아요</li><li>어느 칸이 일지의 어느 칸인지 맞는지 확인해요</li><li>미리 보고 <b>가져오기</b>를 누르면 끝이에요</li></ol>`;
    return;
  }
  const { rows, head: h, map, sheets } = impState;
  const heads = rows[h] || [];
  const ncol = Math.max(heads.length, ...rows.slice(h + 1, h + 30).map((r) => r.length), 1);
  const colOpt = (sel) => `<option value="">— 안 씀 —</option>` + Array.from({ length: ncol }, (_, i) => `<option value="${i}" ${sel === i ? 'selected' : ''}>${impColName(i)}${impText(heads[i]) ? ' · ' + escapeHTML(impText(heads[i]).slice(0, 18)) : ''}</option>`).join('');
  const { days, skipped } = impBuild();
  const exist = days.filter((d) => entryHasText(state.entries[d.k])).length;
  const range = days.length ? `${fmtYMD(days[0].k)} ~ ${fmtYMD(days[days.length - 1].k)}` : '';
  body.innerHTML = `${head}
    <p class="imp-file">📄 <b>${escapeHTML(impState.file)}</b> <button type="button" class="link-btn" data-imp-again>다른 파일</button></p>
    ${sheets.length > 1 ? `<label class="field"><span>시트</span><select data-imp-sheet>${sheets.map((s, i) => `<option value="${i}" ${i === impState.sheet ? 'selected' : ''}>${escapeHTML(s.name)} (${s.rows.length}줄)</option>`).join('')}</select></label>` : ''}
    <label class="field"><span>제목 줄 <small class="muted">(칸 이름이 적힌 줄)</small></span><select data-imp-head>${rows.slice(0, 30).map((r, i) => `<option value="${i}" ${i === h ? 'selected' : ''}>${i + 1}번째 줄 · ${escapeHTML((r || []).map(impText).filter(Boolean).slice(0, 4).join(' | ').slice(0, 40) || '(빈 줄)')}</option>`).join('')}</select></label>
    <div class="imp-map">
      <b class="imp-sub">칸 맞추기 <small class="muted">앱이 짐작했어요 · 틀리면 고쳐 주세요</small></b>
      ${IMP_FIELDS.map((f) => `<label class="imp-row"><span>${f.label}${f.need ? ' <i class="neg">*</i>' : ''}</span><select data-imp-map="${f.id}">${colOpt(map[f.id])}</select></label>`).join('')}
      <p class="hint" style="margin:2px 0 0">현장·거래처는 메모 맨 앞에 📍로 적어요.</p>
      <label class="check-row" style="margin-top:6px"><input type="checkbox" data-imp-rest ${impState.restNote ? 'checked' : ''} /> <span>나머지 칸도 메모에 같이 넣기 <small class="muted">(칸 이름: 값)</small></span></label>
    </div>
    <div class="imp-mode">
      <b class="imp-sub">이미 일지가 있는 날 ${exist ? `<small class="neg">${exist}일</small>` : ''}</b>
      ${[['append', '뒤에 덧붙이기 (같은 줄은 빼고)'], ['skip', '그날은 건너뛰기'], ['replace', '새 내용으로 바꾸기']].map(([v, l]) => `<label class="check-row"><input type="radio" name="impMode" value="${v}" data-imp-mode ${impState.mode === v ? 'checked' : ''} /> <span>${l}</span></label>`).join('')}
      <p class="hint" style="margin:4px 0 0">출퇴근 시각은 비어 있는 날에만 넣어요 (바꾸기를 고르면 바꿔요).</p>
    </div>
    <div class="imp-preview">
      <b class="imp-sub">미리 보기 · <span class="${days.length ? '' : 'neg'}">${days.length}일</span>${range ? ` <small class="muted">${range}</small>` : ''}${skipped ? ` <small class="muted">· 날짜를 못 읽은 줄 ${skipped}개는 빼요</small>` : ''}</b>
      ${map.date == null ? '<p class="neg">📅 날짜 칸을 골라 주세요</p>' : ''}
      ${days.slice(0, 5).map((d) => `<div class="imp-day"><b>${fmtDateKo(d.k)}${entryHasText(state.entries[d.k]) ? ' <small class="pill wip">일지 있음</small>' : ''}${d.start || d.end ? ` <small class="muted">⏰ ${d.start || '?'}~${d.end || '?'}</small>` : ''}</b>
        ${d.done ? `<span>✅ ${escapeHTML(d.done.slice(0, 80))}</span>` : ''}${d.plan ? `<span>📝 ${escapeHTML(d.plan.slice(0, 60))}</span>` : ''}${d.note ? `<span>💬 ${escapeHTML(d.note.slice(0, 60))}</span>` : ''}</div>`).join('')}
      ${days.length > 5 ? `<p class="hint">… 그 밖에 ${days.length - 5}일</p>` : ''}
    </div>
    <div class="sheet-actions"><button type="button" class="btn btn-ghost" data-imp-close>취소</button><button type="button" class="btn btn-primary" data-imp-go ${days.length ? '' : 'disabled'}>📥 ${days.length}일 가져오기</button></div>`;
}
function impApply() {
  const { days } = impBuild();
  if (!days.length) return;
  const mode = impState.mode;
  snapBefore('엑셀 일지 가져오기 전');
  let added = 0, merged = 0, skipped = 0;
  for (const d of days) {
    const e = state.entries[d.k];
    const has = entryHasText(e);
    if (has && mode === 'skip') { skipped++; continue; }
    const patch = {
      done: impMerge(e?.done, d.done, mode), plan: impMerge(e?.plan, d.plan, mode), note: impMerge(e?.note, d.note, mode), wip: false,
    };
    if (d.start && (!e?.start || mode === 'replace')) patch.start = d.start;
    if (d.end && (!e?.end || mode === 'replace')) patch.end = d.end;
    upsertEntry(d.k, patch);
    cleanupEntry(d.k);
    if (has) merged++; else added++;
  }
  impSheet.close();
  render();
  toast(`📥 일지 ${added + merged}일 가져왔어요${merged ? ` (있던 일지 ${merged}일에 ${mode === 'replace' ? '바꿔' : '덧붙여'} 넣음)` : ''}${skipped ? ` · ${skipped}일 건너뜀` : ''}`, 4500);
}

impSheet.addEventListener('click', (ev) => {
  const t = ev.target;
  if (t === impSheet || t.closest('[data-imp-close]')) { impSheet.close(); return; }
  if (t.closest('[data-imp-again]')) { impState.sheets = []; renderImport(); return; }
  if (t.closest('[data-imp-go]')) { impApply(); }
});
impSheet.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.id === 'impFile') {
    const f = t.files?.[0];
    if (!f) return;
    try {
      const sheets = (await impReadFile(f)).filter((s) => s.rows.some((r) => r.length));
      if (!sheets.length) throw new Error('파일에 내용이 없어요');
      impState.file = f.name; impState.sheets = sheets;
      // 일지처럼 보이는(제목 칸을 가장 많이 알아본) 시트를 먼저
      const scores = sheets.map((sh) => impHeadScore(sh.rows) * 1000 + Math.min(sh.rows.length, 999));
      impSelectSheet(scores.indexOf(Math.max(...scores)));
      renderImport();
    } catch (e) { toast(e?.message || '파일을 읽지 못했어요', 5000); t.value = ''; }
    return;
  }
  if (t.matches('[data-imp-sheet]')) { impSelectSheet(Number(t.value)); renderImport(); return; }
  if (t.matches('[data-imp-head]')) { impState.head = Number(t.value); impState.map = impGuessMap(impState.rows[impState.head]); renderImport(); return; }
  if (t.matches('[data-imp-map]')) {
    const id = t.dataset.impMap, v = t.value === '' ? null : Number(t.value);
    // 한 칸은 한 곳에만
    if (v != null) Object.keys(impState.map).forEach((k) => { if (impState.map[k] === v) impState.map[k] = null; });
    impState.map[id] = v;
    renderImport(); return;
  }
  if (t.matches('[data-imp-rest]')) { impState.restNote = t.checked; renderImport(); return; }
  if (t.matches('[data-imp-mode]')) { impState.mode = t.value; renderImport(); }
});
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-imp-open]')) openImport(); });
