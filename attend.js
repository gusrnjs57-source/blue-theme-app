'use strict';

/* =========================================================
 * 출퇴근 달력 (출첵)
 *  - 날짜마다 근무(출근~퇴근) · 연차/반차 · 휴게 시간을 한눈에
 *  - entries[k] 에 그대로 저장: start/end/breakMin/breakStart/type + leaveStart/leaveEnd
 * ========================================================= */
let attMonth = startOfMonth(new Date());
const WORK_TYPES = ['work', 'remote', 'trip'];
const WORK_LABEL = { work: '출근', remote: '재택', trip: '출장' };

function isLeave(e) { return !!(e && e.type && !WORK_TYPES.includes(e.type)); }
function spanMin(a, b) { const x = toMin(a), y = toMin(b); if (x == null || y == null) return 0; let d = y - x; if (d < 0) d += 1440; return d; }
/** 연차·반차로 인정되는 분 */
function leaveMinutes(e) {
  if (!isLeave(e)) return 0;
  if (e.leaveStart && e.leaveEnd) return spanMin(e.leaveStart, e.leaveEnd);
  const full = Math.round((Number(state.settings.dailyTarget) || 8) * 60);
  return LEAVE_DAYS[e.type] === 0.5 ? Math.round(full / 2) : full;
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

function byLabel(by) { return by === 'button' ? '버튼' : by ? `📲${AUTO_SRC[by] || by}` : '직접 입력'; }
function koDur(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return m ? `${m}분` : '0시간';
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}
function cellDur(min) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h}h${pad(m)}` : `${h}시간`; }
function ampm(hm) { const t = toMin(hm); const h = Math.floor(t / 60) % 24, m = t % 60; return { ap: h < 12 ? '오전' : '오후', t: `${h % 12 || 12}:${pad(m)}` }; }
function rangeKo(a, b) {
  if (!a) return '';
  const x = ampm(a);
  if (!b) return `${x.ap} ${x.t}`;
  const y = ampm(b);
  return x.ap === y.ap ? `${x.ap} ${x.t} - ${y.t}` : `${x.ap} ${x.t} - ${y.ap} ${y.t}`;
}
function addMinHM(hm, n) { const t = ((toMin(hm) + n) % 1440 + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; }

const ICON = {
  work: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M9 3h6a2 2 0 0 1 2 2v1h3a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a2 2 0 0 1 2-2h3V5a2 2 0 0 1 2-2zm0 3h6V5H9zm1 8v2h4v-2z"/></svg>',
  leave: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 0 1 18 0z" fill="currentColor" fill-opacity=".25"/><path d="M12 12v8M8 20h9"/></svg>',
  brk: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 11h2a2 2 0 0 1 0 4h-2M7 3v3M10 3v3M13 3v3"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11.5A8.5 8.5 0 1 0 12 20.5"/><path d="M12 7v5l3 2M18 15v6M15 18h6"/></svg>',
};

/* ---------- 달력 ---------- */
function renderAttendCal() {
  const m = attMonth;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const gridStart = new Date(first);
  gridStart.setDate(1 - first.getDay());
  const weeks = Math.ceil((first.getDay() + new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()) / 7);
  const tKey = todayKey();
  let total = 0, work = 0, leave = 0, days = 0;
  let cells = '';
  for (let w = 0; w < weeks; w++) {
    let row = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + w * 7 + i);
      const k = toKey(d);
      const e = state.entries[k];
      const wk = liveWorked(e, k), lv = leaveMinutes(e), cr = wk + lv;
      const inMonth = d.getMonth() === m.getMonth();
      if (inMonth && cr) { total += cr; work += wk; leave += lv; days++; }
      const cls = ['ac-day'];
      if (!inMonth) cls.push('other');
      if (k === tKey) cls.push('today');
      if (i === 0 || holidayOf(k)) cls.push('sun'); else if (i === 6) cls.push('sat');
      const open = e?.start && !e?.end;
      const dots = (e?.start ? `<i class="dot w${open ? ' open' : ''}"></i>` : '') + (isLeave(e) ? '<i class="dot l"></i>' : '');
      const label = open && k === tKey ? '근무중' : cr ? cellDur(cr) : open ? '퇴근?' : '';
      const ot = e?.ot && liveOver(e, k) ? `<span class="otm">잔업 +${cellDur(liveOver(e, k)).replace('시간', 'h')}</span>` : '';
      row += `<button type="button" class="${cls.join(' ')}" data-ac-day="${k}" aria-label="${fmtDateKo(k)}${cr ? ' ' + koDur(cr) : ''}">
        <span class="n">${d.getDate()}</span><span class="dots">${dots}</span><span class="h${open && k !== tKey ? ' warn' : ''}">${label}</span>${ot}</button>`;
    }
    cells += `<div class="ac-week">${row}</div>`;
  }
  const isThis = m.getFullYear() === new Date().getFullYear() && m.getMonth() === new Date().getMonth();
  viewEl.innerHTML = `
    ${todayCardHTML()}
    ${attViewSeg('cal')}
    <section class="card att-cal">
      <div class="ac-top">
        <button type="button" class="icon-btn" data-ac-month="-1" aria-label="이전 달">‹</button>
        <button type="button" class="ac-title" data-ac-month="0">${m.getFullYear()}. ${m.getMonth() + 1}${isThis ? '' : ' <small>오늘로</small>'}</button>
        <button type="button" class="icon-btn" data-ac-month="1" aria-label="다음 달">›</button>
      </div>
      <button type="button" class="ac-total" data-go="stats">
        <span><b>${koDur(total)}</b><small>🕒 ${m.getMonth() + 1}월 근무 시간${leave ? ` · 연차 ${koDur(leave)} 포함` : ''}</small>
        <small class="muted">근무 ${days}일${isThis ? ` · 이번 주 ${koDur(weekMinutes())} / 40시간` : ''}</small></span><i>›</i>
      </button>
      <div class="ac-dow">${DOW.map((d, i) => `<span class="${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</span>`).join('')}</div>
      <div class="ac-grid">${cells}</div>
      <p class="hint ac-legend"><i class="dot w"></i> 근무 <i class="dot l"></i> 연차·휴가 · 날짜를 누르면 시간을 넣고 고칠 수 있어요</p>
    </section>
    ${autoClockHTML()}
    <section class="card">${topClockToggleHTML()}</section>`;
}

/* ---------- 날짜 시트 ---------- */
const attSheet = document.createElement('dialog');
attSheet.className = 'sheet att-sheet';
attSheet.innerHTML = '<div class="sheet-body" id="attBody"></div>';
document.body.appendChild(attSheet);
let attKey = null, attEdit = '';

function openAttDay(k, edit = '') {
  attKey = k; attEdit = edit;
  const e = state.entries[k];
  const d = fromKey(k);
  const cr = dayCredit(e, k);
  const tKey = todayKey();
  const hol = holidayOf(k);
  let rows = '';
  if (e?.start) {
    const wk = liveWorked(e, k);
    const end = e.end || (k === tKey ? '' : '');
    rows += `<button type="button" class="ac-seg" data-ac-edit="work"><span class="ic w">${ICON.work}</span>
      <span><b>${e.end ? rangeKo(e.start, end || e.end) : `${rangeKo(e.start)} - ${k === tKey ? '근무 중' : '퇴근 기록 없음'}`}</b>
      <small>${e.end ? koDur(spanMin(e.start, e.end)) : koDur(wk)} ${e.startBy || e.endBy ? `${WORK_TYPES.includes(e.type) && e.type !== 'work' ? ' · ' + WORK_LABEL[e.type] : ''} · 출근: ${byLabel(e.startBy)}${e.end ? ` · 퇴근: ${byLabel(e.endBy)}` : ''}` : ` · ${WORK_LABEL[e.type] || '출근'}`}${e.startBy || e.endBy ? '' : e.auto ? ` · 📲 ${AUTO_SRC[e.auto] || e.auto} 자동` : ''}</small></span></button>`;
  }
  if (isLeave(e)) {
    rows += `<button type="button" class="ac-seg" data-ac-edit="leave"><span class="ic l">${ICON.leave}</span>
      <span><b>${e.leaveStart && e.leaveEnd ? rangeKo(e.leaveStart, e.leaveEnd) : '하루 종일'}</b>
      <small>${koDur(leaveMinutes(e))} · ${TYPE_LABEL[e.type]}</small></span></button>`;
  }
  if (e?.start) {
    const over = liveOver(e, k);
    rows += `<button type="button" class="ac-ot ${e.ot ? 'on' : ''}" data-ac-ot><span class="box">${e.ot ? '✓' : ''}</span>
      <span><b>🌙 잔업${e.ot ? '했어요' : ''}</b><small>${e.ot ? (over ? `잔업 ${koDur(over)} · 근무에 포함돼요` : '아직 8시간을 안 넘었어요') : over ? `8시간 넘게 일했어요 · 체크하면 +${koDur(over)}` : '체크 안 하면 8시간까지만 근무로 쳐요'}</small></span></button>`;
  }
  const brkMin = Number(e?.breakMin) || 0;
  const brkTxt = e?.start ? (e.breakStart && brkMin ? rangeKo(e.breakStart, addMinHM(e.breakStart, brkMin)) : brkMin ? `휴게 ${koDur(brkMin)}` : '휴게 없음') : '';
  const foot = `<div class="ac-brk">${e?.start ? `<button type="button" class="ac-brk-btn" data-ac-edit="brk">${ICON.brk}<span>${brkTxt}</span></button>` : '<span class="muted">기록이 없어요</span>'}
    <button type="button" class="ac-plus" data-ac-edit="add" aria-label="추가">＋</button></div>`;
  const leaveChip = isLeave(e) ? `<div class="ac-chips"><span class="ac-chip">✅ ${TYPE_LABEL[e.type]} ${koDur(leaveMinutes(e))}</span>${leaveInfo() ? `<span class="muted">남은 연차 ${leaveInfo().left}일</span>` : ''}</div>` : '';
  let now = '';
  if (k === tKey) {
    if (!e?.start) now = '<button type="button" class="btn btn-primary btn-block" data-ac-now="in">⏰ 지금 출근</button>';
    else if (!e.end) now = '<button type="button" class="btn btn-primary btn-block" data-ac-now="out">🏁 지금 퇴근</button>';
  }
  document.getElementById('attBody').innerHTML = `
    <div class="ac-head">
      <h2>${d.getMonth() + 1}. ${d.getDate()} (${DOW[d.getDay()]})</h2>
      ${cr ? `<span class="ac-badge">${koDur(cr)}</span>` : ''}
      <span class="sp"></span>
      <button type="button" class="ac-round" data-ac-edit="work" aria-label="근무 시간 넣기">${ICON.clock}</button>
      <button type="button" class="ac-round x" data-ac-close aria-label="닫기">✕</button>
    </div>
    ${hol ? `<p class="ac-hol">🎌 ${escapeHTML(hol.name)}</p>` : ''}
    ${now}
    ${edit ? attEditHTML(edit, e, k) : `<div class="ac-card">${rows}${foot}</div>${leaveChip}`}
    <div class="ac-links">
      <button type="button" class="link-btn" data-ac-log>📒 ${e?.done || e?.plan ? '일지 보기·수정' : '일지 쓰기'}</button>
      <button type="button" class="link-btn" data-ac-daysheet>📅 이 날 입고·출고 · 공휴일</button>
    </div>`;
  if (!attSheet.open) attSheet.showModal();
}

function attEditHTML(kind, e, k) {
  const s = state.settings;
  const btns = (del) => `<div class="ac-edit-btns">${del ? `<button type="button" class="btn btn-danger" data-ac-del="${kind}">${del}</button>` : ''}<span class="sp"></span>
    <button type="button" class="btn btn-ghost" data-ac-cancel>취소</button><button type="button" class="btn btn-primary" data-ac-save="${kind}">저장</button></div>`;
  if (kind === 'add') {
    return `<div class="ac-card ac-edit"><h4>무엇을 넣을까요?</h4><div class="ac-add">
      <button type="button" class="ac-seg" data-ac-edit="work"><span class="ic w">${ICON.work}</span><span><b>근무</b><small>${e?.start ? '출근·퇴근 시간 고치기' : '출근·퇴근 시간 넣기'}</small></span></button>
      <button type="button" class="ac-seg" data-ac-edit="leave"><span class="ic l">${ICON.leave}</span><span><b>연차 · 반차 · 휴가</b><small>${isLeave(e) ? TYPE_LABEL[e.type] + ' 고치기' : '하루 또는 시간 지정'}</small></span></button>
      ${e?.start ? `<button type="button" class="ac-seg" data-ac-edit="brk"><span class="ic b">${ICON.brk}</span><span><b>휴게 시간</b><small>점심·쉬는 시간</small></span></button>` : ''}
    </div><div class="ac-edit-btns"><span class="sp"></span><button type="button" class="btn btn-ghost" data-ac-cancel>닫기</button></div></div>`;
  }
  if (kind === 'work') {
    const type = WORK_TYPES.includes(e?.type) ? e.type : 'work';
    let st = e?.start || s.start, en = e?.end ?? (k === todayKey() ? '' : s.end);
    if (!e?.start && isLeave(e) && e.leaveStart && e.leaveEnd) {
      // 반차: 연차 시간 앞이나 뒤로 근무 시간을 제안
      if (toMin(e.leaveStart) <= toMin(s.start) + 30) { st = e.leaveEnd; en = k === todayKey() ? '' : s.end; } else { st = s.start; en = e.leaveStart; }
    }
    return `<div class="ac-card ac-edit"><h4>${ICON.work} 근무</h4>
      ${isLeave(e) ? '' : `<div class="chip-row">${WORK_TYPES.map((t) => `<button type="button" class="chip ${t === type ? 'on' : ''}" data-ac-wtype="${t}">${WORK_LABEL[t]}</button>`).join('')}</div>`}
      <div class="setting-row">
        <label class="field"><span>출근</span><input type="time" id="acStart" value="${st}" /></label>
        <label class="field"><span>퇴근 ${k === todayKey() ? '<small class="muted">(근무 중이면 비워 두기)</small>' : ''}</span><input type="time" id="acEnd" value="${en}" /></label>
      </div>
      <p class="hint" id="acPrev"></p>
      ${btns(e?.start ? '근무 기록 지우기' : '')}</div>`;
  }
  if (kind === 'leave') {
    const t = isLeave(e) ? e.type : 'annual';
    return `<div class="ac-card ac-edit"><h4>${ICON.leave} 연차 · 휴가</h4>
      <div class="chip-row">${LEAVE_TYPES.map((x) => `<button type="button" class="chip ${x === t ? 'on' : ''}" data-ac-ltype="${x}">${TYPE_LABEL[x]}</button>`).join('')}</div>
      <div class="setting-row">
        <label class="field"><span>시작</span><input type="time" id="acLStart" value="${isLeave(e) ? e.leaveStart || '' : ''}" /></label>
        <label class="field"><span>끝</span><input type="time" id="acLEnd" value="${isLeave(e) ? e.leaveEnd || '' : ''}" /></label>
      </div>
      <p class="hint" id="acPrev"></p>
      <p class="hint" style="margin-top:0">시간을 비우면 연차는 하루(${s.dailyTarget}시간), 반차는 ${s.dailyTarget / 2}시간으로 계산해요.</p>
      ${btns(isLeave(e) ? '연차 지우기' : '')}</div>`;
  }
  // 휴게
  const bs = e?.breakStart || s.breakStart || '12:00';
  const bm = e ? Number(e.breakMin) || 0 : s.breakMin;
  return `<div class="ac-card ac-edit"><h4>${ICON.brk} 휴게 시간</h4>
    <div class="setting-row">
      <label class="field"><span>시작</span><input type="time" id="acBStart" value="${bm ? bs : ''}" /></label>
      <label class="field"><span>끝</span><input type="time" id="acBEnd" value="${bm ? addMinHM(bs, bm) : ''}" /></label>
    </div>
    <p class="hint" id="acPrev"></p>
    ${btns(bm ? '휴게 없음' : '')}</div>`;
}

/** 연차 종류를 고르면 시간 기본값 채워 줌 */
function leaveDefault(t) {
  const s = state.settings;
  const half = Math.round((Number(s.dailyTarget) || 8) * 30);
  if (t === 'am') return [s.start, addMinHM(s.start, half)];
  if (t === 'pm') return [addMinHM(s.end, -half), s.end];
  return ['', ''];
}
function updateAttPrev() {
  const p = document.getElementById('acPrev');
  if (!p) return;
  const v = (id) => document.getElementById(id)?.value || '';
  if (attEdit === 'work') {
    const e = state.entries[attKey];
    const st = v('acStart'), en = v('acEnd');
    p.textContent = st && en ? `${koDur(spanMin(st, en))} · 휴게 빼면 ${koDur(workedMinutes({ start: st, end: en, breakMin: e ? e.breakMin : state.settings.breakMin, breakStart: e ? e.breakStart : state.settings.breakStart }))}` : st ? '퇴근 시간을 비우면 근무 중으로 남아요' : '';
  } else if (attEdit === 'leave') {
    const a = v('acLStart'), b = v('acLEnd');
    p.textContent = a && b ? `${rangeKo(a, b)} · ${koDur(spanMin(a, b))}` : '';
  } else if (attEdit === 'brk') {
    const a = v('acBStart'), b = v('acBEnd');
    p.textContent = a && b ? `휴게 ${koDur(spanMin(a, b))}` : '비우면 휴게 없음';
  }
}
function entryEmpty(e) {
  return !e.start && !e.end && !isLeave(e) && !e.done && !e.plan && !e.note && !(e.siteIds || []).length;
}
function cleanupEntry(k) { const e = state.entries[k]; if (e && entryEmpty(e)) deleteEntry(k); }
function afterAttChange(k, msg) {
  cleanupEntry(k);
  openAttDay(k);
  render();
  if (msg) toast(msg);
}

attSheet.addEventListener('click', (ev) => {
  const k = attKey;
  if (ev.target === attSheet || ev.target.closest('[data-ac-close]')) { attSheet.close(); return; }
  const ed = ev.target.closest('[data-ac-edit]');
  if (ed) { openAttDay(k, ed.dataset.acEdit); updateAttPrev(); return; }
  if (ev.target.closest('[data-ac-cancel]')) { openAttDay(k); return; }
  const wt = ev.target.closest('[data-ac-wtype]');
  if (wt) { attSheet.querySelectorAll('[data-ac-wtype]').forEach((b) => b.classList.toggle('on', b === wt)); return; }
  const lt = ev.target.closest('[data-ac-ltype]');
  if (lt) {
    attSheet.querySelectorAll('[data-ac-ltype]').forEach((b) => b.classList.toggle('on', b === lt));
    const [a, b] = leaveDefault(lt.dataset.acLtype);
    document.getElementById('acLStart').value = a; document.getElementById('acLEnd').value = b;
    updateAttPrev();
    return;
  }
  if (ev.target.closest('[data-ac-ot]')) {
    const on = !state.entries[k]?.ot;
    upsertEntry(k, { ot: on });
    afterAttChange(k, on ? '🌙 잔업 체크 · 실제 일한 시간으로 계산해요' : '잔업 해제 · 8시간까지만 근무로 쳐요');
    return;
  }
  const nw = ev.target.closest('[data-ac-now]');
  if (nw) {
    if (nw.dataset.acNow === 'in') clockIn(); else clockOut();
    openAttDay(k);
    return;
  }
  const sv = ev.target.closest('[data-ac-save]');
  if (sv) {
    const kind = sv.dataset.acSave;
    const v = (id) => document.getElementById(id)?.value || '';
    const e = state.entries[k];
    if (kind === 'work') {
      const st = v('acStart'), en = v('acEnd');
      if (!st) { toast('출근 시간을 넣어 주세요'); return; }
      if (!en && k !== todayKey()) { toast('퇴근 시간을 넣어 주세요'); return; }
      const t = attSheet.querySelector('[data-ac-wtype].on')?.dataset.acWtype;
      upsertEntry(k, { start: st, end: en, ...(t && !isLeave(e) ? { type: t } : {}) });
      afterAttChange(k, `${fmtMD(k)} 근무 ${en ? koDur(workedMinutes(state.entries[k])) : '시작'} 저장`);
    } else if (kind === 'leave') {
      const t = attSheet.querySelector('[data-ac-ltype].on')?.dataset.acLtype || 'annual';
      const a = v('acLStart'), b = v('acLEnd');
      if (!!a !== !!b) { toast('시작과 끝을 둘 다 넣거나 둘 다 비워 주세요'); return; }
      upsertEntry(k, { type: t, leaveStart: a, leaveEnd: b });
      afterAttChange(k, `${fmtMD(k)} ${TYPE_LABEL[t]} 등록`);
    } else if (kind === 'brk') {
      const a = v('acBStart'), b = v('acBEnd');
      if (!!a !== !!b) { toast('시작과 끝을 둘 다 넣어 주세요'); return; }
      upsertEntry(k, a ? { breakStart: a, breakMin: spanMin(a, b) } : { breakMin: 0 });
      afterAttChange(k, a ? `휴게 ${rangeKo(a, b)} 저장` : '휴게 없음으로 저장');
    }
    return;
  }
  const dl = ev.target.closest('[data-ac-del]');
  if (dl) {
    const kind = dl.dataset.acDel;
    if (kind === 'work') {
      if (!confirm('이 날 출근·퇴근 기록을 지울까요?')) return;
      upsertEntry(k, { start: '', end: '', ...(isLeave(state.entries[k]) ? {} : { type: 'work' }) });
      afterAttChange(k, '근무 기록을 지웠어요');
    } else if (kind === 'leave') {
      upsertEntry(k, { type: 'work', leaveStart: '', leaveEnd: '' });
      afterAttChange(k, '연차를 지웠어요');
    } else {
      upsertEntry(k, { breakMin: 0 });
      afterAttChange(k, '휴게 없음으로 저장');
    }
    return;
  }
  if (ev.target.closest('[data-ac-log]')) { attSheet.close(); openEditor(k); return; }
  if (ev.target.closest('[data-ac-daysheet]')) { attSheet.close(); openDaySheet(k); }
});
attSheet.addEventListener('input', updateAttPrev);

viewEl.addEventListener('click', (ev) => {
  if (state.view !== 'attend') return;
  const mo = ev.target.closest('[data-ac-month]');
  if (mo) {
    const n = Number(mo.dataset.acMonth);
    attMonth = n ? new Date(attMonth.getFullYear(), attMonth.getMonth() + n, 1) : startOfMonth(new Date());
    render();
    return;
  }
  const d = ev.target.closest('[data-ac-day]');
  if (d) openAttDay(d.dataset.acDay);
});
/* 달력 좌우로 밀어서 달 넘기기 */
let acTouch = null;
viewEl.addEventListener('touchstart', (ev) => {
  acTouch = state.view === 'attend' && ev.target.closest('.ac-grid') ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
}, { passive: true });
viewEl.addEventListener('touchend', (ev) => {
  if (!acTouch) return;
  const dx = ev.changedTouches[0].clientX - acTouch.x, dy = ev.changedTouches[0].clientY - acTouch.y;
  acTouch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    attMonth = new Date(attMonth.getFullYear(), attMonth.getMonth() + (dx < 0 ? 1 : -1), 1);
    render();
  }
}, { passive: true });

/* ---------- 플렉스 알림 → 자동 출퇴근 안내 ---------- */
function autoClockURL(act) {
  return `${location.origin}${location.pathname}?action=${act}&src=flex&t=[hour]:[minute]`;
}
function autoClockHTML() {
  const la = state.settings.lastAuto;
  const last = la ? `마지막 자동 기록: ${fmtMD(la.k)} ${la.t} ${la.act === 'clock-in' ? '출근' : '퇴근'} 알림${la.result ? ' → ' + la.result : ''}` : '아직 자동으로 기록된 적이 없어요';
  const step = (n, html) => `<li><b>${n}</b><div>${html}</div></li>`;
  const url = (act, label) => `<div class="ac-url"><code>${escapeHTML(autoClockURL(act))}</code><button type="button" class="btn btn-ghost" data-ac-copy="${act}">${label} 주소 복사</button></div>`;
  return `<section class="card ac-auto">
    <details ${state.settings.autoGuideOpen ? 'open' : ''} data-ac-guide>
      <summary><span>📲 플렉스 알림으로 자동 출퇴근</span><small class="${la ? 'ok' : 'muted'}">${last}</small></summary>
      ${(state.settings.autoLog || []).length ? `<div class="ac-log"><b>최근 자동 기록</b>${state.settings.autoLog.slice(0, 6).map((x) => `<span>${fmtMD(x.k)} ${x.t} ${x.act === 'clock-in' ? '출근' : '퇴근'} 알림 → ${escapeHTML(x.result || '')}</span>`).join('')}</div>` : ''}
      <p class="hint">휴대폰 알림창에 플렉스 출근·퇴근 알림이 오면 <b>MacroDroid</b>(무료 앱)가 업무일지를 열어서 그 시각으로 바로 기록해요. 처음에 한 번만 설정하면 돼요.</p>
      <ol class="ac-steps">
        ${step(1, '플레이스토어에서 <b>MacroDroid</b> 설치 → 처음 열 때 <b>알림 접근 권한</b> 허용')}
        ${step(2, '<b>＋ 매크로 추가</b> → 이름: <b>출근</b><br>트리거 <b>＋</b> → 장치 이벤트 › <b>알림</b> › <b>알림 수신</b> → 앱 고르기: <b>flex</b> → 텍스트 일치: <b>포함</b> · <code>근무 기록을 시작했어요</code>')}
        ${step(3, `액션 <b>＋</b> → 애플리케이션 › <b>웹사이트 열기</b> → 아래 출근 주소를 붙여넣기 → 열 앱: <b>업무일지</b> (물어보면 '항상')${url('clock-in', '출근')}`)}
        ${step(4, '저장(✓). 같은 방법으로 매크로 하나 더 → 이름: <b>퇴근</b> · 텍스트: <code>근무를 종료했어요</code>')}
        ${step(5, `액션에 퇴근 주소 붙여넣기${url('clock-out', '퇴근')}`)}
        ${step(6, '휴대폰 설정 › 애플리케이션 › MacroDroid › 배터리 › <b>제한 없음</b> (안 하면 가끔 안 돌아가요)')}
      </ol>
      <p class="hint">• 주소 끝 <code>[hour]:[minute]</code>는 MacroDroid가 알림 온 시각으로 바꿔 줘요. 폰이 잠겨 있어 앱이 늦게 열려도 알림 시각으로 기록돼요.<br>
      • 이미 출근 기록이 있으면 다시 찍지 않아요. 퇴근 알림이 또 오면 마지막 시각으로 바꿔요.<br>
      • 자동으로 찍힌 날은 날짜를 눌렀을 때 <b>📲 플렉스 자동</b>이라고 보여요. 잘못 찍히면 그 자리에서 고치면 돼요.<br>
      • MacroDroid에서 매크로를 눌러 <b>테스트 실행</b>을 하면 실제로 기록돼요. 시험한 뒤 달력에서 지워 주세요.</p>
    </details>
  </section>`;
}
viewEl.addEventListener('click', async (ev) => {
  const c = ev.target.closest('[data-ac-copy]');
  if (!c) return;
  const u = autoClockURL(c.dataset.acCopy);
  try { await navigator.clipboard.writeText(u); toast('주소를 복사했어요 · MacroDroid에 붙여넣기'); }
  catch { prompt('이 주소를 길게 눌러 복사해 주세요', u); }
});
viewEl.addEventListener('toggle', (ev) => {
  if (!ev.target.matches?.('[data-ac-guide]')) return;
  state.settings.autoGuideOpen = ev.target.open; saveSettings();
}, true);
