'use strict';
/* =========================================================
 * 싯딤의 상자(홈 앱)와 연결 + 하루 끝 편지
 *  - homeData: 홈 앱에 보여 줄 오늘의 모습(출퇴근 시각, 할 일 제목). 위젯 글자와 함께 넘기고, HomeDoor(자바)가
 *    사용자가 연결한 홈 앱에만 건넴. 일지 내용·현장·거래처는 넣지 않음
 *  - 편지: 퇴근한 뒤 사용자가 열 때만 씀. 샬레 로비의 AI가 있으면 AI가, 없으면 기록으로 바로 씀. 오늘 것 하나만 보관
 * ========================================================= */
const HOME_KEEP = 7; // 이보다 오래된 '내일 할 일'은 홈에 보여 주지 않음
function homeMissions(k) {
  const p = prevPlanOf(k);
  if (!p || p.date < addDaysKey(k, -HOME_KEEP)) return [];
  const done = state.entries[k]?.done || '';
  return [...new Set(planLines(p.plan))].slice(0, 20).map((text) => ({ text: text.slice(0, 500), done: doneHasLine(done, text) }));
}
/** 그날이 쉬는 날이면 이름, 아니면 '' */
function homeOff(k) {
  const e = state.entries[k];
  if (isLeave(e) && leaveMinutes(e) >= dayTargetMin()) return TYPE_LABEL[e.type] || '휴가';
  const h = holidayOf(k), w = fromKey(k).getDay();
  return h ? h.name : w === 0 || w === 6 ? '주말' : '';
}
function homeInfo() {
  const act = sitesOfKind('repair').filter((r) => siteStatus(r) === 'active').length;
  const ship = sitesOfKind('production').filter((r) => r.endDate === todayKey()).length;
  const end = typeof warrantyEnding === 'function' ? warrantyEnding().length : 0;
  return [ship && `오늘 생산 완료 ${ship}건`, act && `수리 중 ${act}건`, end && `곧 무상기간 끝 ${end}대`].filter(Boolean);
}
function homeData(k = todayKey()) {
  const e = state.entries[k] || { type: 'work', breakMin: state.settings.breakMin, breakStart: state.settings.breakStart }, off = {};
  for (let i = 1; i <= 14; i++) { const d = addDaysKey(k, i), o = homeOff(d); if (o) off[d] = o; }
  return {
    date: k, off: homeOff(k), ot: !!e.ot, cap: workCap(e), brkAt: toMin(e.breakStart) ?? -1, brk: Number(e.breakMin) || 0,
    missions: homeMissions(k), info: homeInfo(), letter: state.settings.letter?.k === k,
    next: { missions: homeMissions(addDaysKey(k, 1)).map((m) => ({ ...m, done: false })), off },
  };
}

/* ---------- 설정 카드 ---------- */
let homeLink = { app: false, on: false };
async function homeRefresh() {
  if (!NP.WorkWidget?.homeState) return;
  try {
    const was = JSON.stringify(homeLink); homeLink = await NP.WorkWidget.homeState();
    if (was !== JSON.stringify(homeLink) && state.view === 'settings' && !document.querySelector('dialog[open]')) render();
  } catch (e) { console.warn('home', e); }
}
function homeCardHTML() {
  if (!IS_APP || !NP.WorkWidget?.homeState) return '';
  return `<section class="card" id="homeCard">
    <h3>🏠 싯딤의 상자 홈 <small class="muted">${homeLink.on ? '연결됨' : homeLink.app ? '연결 안 됨' : '앱 없음'}</small></h3>
    <p class="hint" style="margin:0 0 8px">홈 화면에 근무 시간과 오늘 할 일의 <b>제목</b>이 보여요. 일지의 나머지 내용, 현장, 거래처는 보내지 않고, 휴대폰 밖으로도 나가지 않아요.</p>
    ${homeLink.on ? '<button type="button" class="btn btn-ghost btn-block" data-home-cut>연결 끊기</button>' : `<p class="hint">${homeLink.app ? '홈 화면의 <b>업무일지 연결하기</b>를 누르면 이어져요.' : '싯딤의 상자 앱을 설치하면 연결할 수 있어요.'}</p>`}
    <button type="button" class="btn btn-ghost btn-block" data-letter-open style="margin-top:8px">💌 오늘의 편지 열기</button>
  </section>`;
}
viewEl.addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-letter-open]')) { openLetter(); return; }
  if (!ev.target.closest('[data-home-cut]')) return;
  try { await NP.WorkWidget.homeCut(); toast('홈과의 연결을 끊었어요'); } catch { toast('연결을 끊지 못했어요'); }
  homeRefresh();
});

/* ---------- 하루 끝 편지 ---------- */
const LETTER_WHO = {
  arona: { name: '아로나', tone: '밝고 다정한 소녀 비서. "~했어요!", "선생님!"처럼 말한다.' },
  prana: { name: '프라나', tone: '차분하고 짧게 말하는 비서. "~입니다", "~하셨습니다"처럼 말한다. 다정함이 은근히 드러난다.' },
  mari: { name: '마리', tone: '상냥하고 조심스러운 수녀. "~하셨어요", "~하시길 바라요"처럼 말한다.' },
};
/** 편지에 쓸 오늘의 기록 */
function letterFacts(k = todayKey()) {
  const e = state.entries[k], st = attStatus(e, k), done = planLines(e?.done), plan = planLines(e?.plan), m = homeMissions(k);
  return { k, st, done, plan, all: m.length, left: m.filter((x) => !x.done).length, work: liveWorked(e, k), over: e?.ot ? liveOver(e, k) : 0 };
}
/** AI 없이 기록만으로 쓰는 편지 */
function letterPlain(f, who) {
  const p = who === 'prana', m = who === 'mari', n = f.done.length, first = f.done[0] ? asCut(f.done[0], 40) : '';
  const day = f.st.kind === 'leave' ? 'leave' : f.st.kind === 'done' ? 'done' : f.st.kind === 'working' ? 'working' : 'none';
  const hello = p ? '선생님께.' : m ? '선생님께 드려요.' : '선생님께!';
  const open = {
    done: p ? `오늘 ${f.st.start}부터 ${f.st.end}까지, ${fmtLong(f.work)} 동안 일하셨습니다. 수고하셨습니다.` : m ? `오늘도 ${fmtLong(f.work)} 동안 애쓰셨어요. 정말 수고 많으셨어요.` : `오늘 ${f.st.start}부터 ${f.st.end}까지, ${fmtLong(f.work)}이나 일하셨어요! 정말 수고하셨어요!`,
    working: p ? '아직 근무 중이십니다. 조금만 더 힘내십시오.' : m ? '아직 일하고 계시네요. 무리하지는 마세요.' : '아직 일하고 계시네요! 조금만 더 힘내세요!',
    leave: p ? '오늘은 쉬는 날입니다. 충분히 쉬십시오.' : m ? '오늘은 쉬는 날이에요. 편안한 하루가 되셨길 바라요.' : '오늘은 쉬는 날이에요! 푹 쉬셨나요?',
    none: p ? '오늘은 출근 기록이 없습니다.' : m ? '오늘은 출근 기록이 없네요. 편히 쉬셨길 바라요.' : '오늘은 출근 기록이 없어요. 푹 쉬셨으면 좋겠어요!',
  }[day];
  const did = !n ? '' : n === 1 ? (p ? `오늘 하신 일은 ‘${first}’입니다. 기록해 두었습니다.` : `‘${first}’, 오늘 일지에서 보았어요.`) : (p ? `‘${first}’ 등 ${n}가지 일을 하셨습니다.` : `‘${first}’부터 시작해서 ${n}가지나 하셨네요${m ? '.' : '!'}`);
  const mis = !f.all ? '' : f.left ? (p ? `할 일이 ${f.left}개 남았습니다. 내일 하셔도 됩니다.` : `남은 할 일 ${f.left}개는 내일 천천히 해요.`) : (p ? '할 일을 모두 마치셨습니다. 훌륭합니다.' : m ? '할 일도 모두 마치셨어요. 대단하세요.' : '할 일도 전부 끝내셨어요. 역시 선생님이에요!');
  const over = f.over ? (p ? `잔업이 ${fmtLong(f.over)}입니다. 오늘은 일찍 주무십시오.` : `잔업도 ${fmtLong(f.over)} 하셨으니, 오늘은 꼭 일찍 쉬세요.`) : '';
  const next = f.plan.length ? (p ? `내일 할 일은 ${f.plan.length}가지입니다. 제가 기억하고 있겠습니다.` : `내일 할 일 ${f.plan.length}가지는 잊지 않게 적어 두었으니, 지금은 잊어버리셔도 괜찮아요.`) : '';
  const bye = p ? '내일 뵙겠습니다.' : m ? '선생님의 밤이 평안하시길 바라요.' : '내일도 여기서 기다리고 있을게요!';
  return [hello, open, [did, mis].filter(Boolean).join(' '), [over, next].filter(Boolean).join(' '), bye].filter(Boolean).join('\n\n');
}
const letterSheet = document.createElement('dialog');
letterSheet.id = 'letterSheet'; letterSheet.className = 'sheet letter-sheet';
letterSheet.innerHTML = '<div class="sheet-body lt-body"><div class="sheet-head"><h2>💌 오늘의 편지</h2><button type="button" class="icon-btn" data-lt-close aria-label="닫기">✕</button></div><div id="ltBox"></div></div>';
document.body.appendChild(letterSheet);
let ltRun = 0, ltWriting = false;
function letterDraw(l, busy = '') {
  document.getElementById('ltBox').innerHTML = `<article class="lt-paper"><small>${fmtDateKo(l.k)}</small><div class="lt-text" aria-live="polite">${escapeHTML(l.text)}</div>${busy ? `<div class="as-wait">${escapeHTML(busy)}</div>` : `<div class="lt-from">${LETTER_WHO[l.who].name} 드림</div>`}</article>
    ${busy ? '' : `<div class="as-acts"><button type="button" class="btn btn-ghost" data-lt-again>다시 써 달라고 하기</button><button type="button" class="btn btn-ghost" data-lt-log>오늘 일지 보기</button></div>${l.ai ? '<small class="as-note">샬레 로비의 AI가 쓴 글이라 틀릴 수 있어요.</small>' : ''}`}`;
}
async function letterWrite() {
  if (ltWriting || asBusy) { toast('비서가 다른 답을 쓰고 있어요. 잠시 뒤 다시 눌러 주세요'); return; }
  ltWriting = true;
  const run = ++ltRun, f = letterFacts(), l = { k: f.k, who: 'arona', text: '', ai: false }; let sub = null;
  letterDraw(l, '편지를 쓰고 있어요…');
  try {
    let st = null;
    if (IS_APP && NP.Lobby?.aiStatus) st = await NP.Lobby.aiStatus().catch(() => null);
    if (LETTER_WHO[st?.who]) l.who = st.who;
    if (st?.state === 'ready' && f.done.length) {
      const w = LETTER_WHO[l.who], sys = `너는 '${w.name}'. ${w.tone} 하루 일을 마친 '선생님'에게 짧은 편지를 쓴다. 한국어로 네 문장에서 여섯 문장. [기록]에 있는 일만 말하고 없는 일은 지어내지 않는다. 이름과 숫자는 바꾸지 않는다. 제목, 목록, 기호, 끝인사 이름은 쓰지 않는다.`;
      const facts = [f.work ? `근무 ${fmtLong(f.work)}${f.over ? `, 잔업 ${fmtLong(f.over)}` : ''}` : '', ...f.done.slice(0, 12).map((x) => `한 일: ${asCut(x, 120)}`), f.all ? `할 일 ${f.all}개 중 ${f.all - f.left}개 끝냄` : '', ...f.plan.slice(0, 5).map((x) => `내일 할 일: ${asCut(x, 80)}`)].filter(Boolean).join('\n');
      sub = await NP.Lobby.addListener('lobbyAi', (e) => { if (run !== ltRun) return; l.text = asClean(e.text); letterDraw(l, l.text ? '쓰는 중…' : `${w.name}가 펜을 들었어요…`); });
      const r = await NP.Lobby.aiAsk({ system: sys, text: `[기록]\n${facts}\n\n[부탁] 선생님께 편지를 써 줘.`, max: 350 });
      const t = asClean(r.text).trim();
      if (r.state === 'done' && t.length >= 20) { l.text = t; l.ai = true; }
    }
  } catch (e) { console.warn('letter', e); } finally { try { sub?.remove(); } catch { /* */ } ltWriting = false; }
  if (run !== ltRun) return; // 쓰는 중에 닫음
  if (!l.ai) l.text = letterPlain(f, l.who);
  state.settings.letter = l; saveSettings();
  letterDraw(l);
  if (typeof widgetPush === 'function' && IS_APP) widgetPush();
}
async function openLetter() {
  if (!letterSheet.open) letterSheet.showModal();
  // 닫았던 편지나 비서의 답이 아직 멈추는 중이면 잠깐 기다림
  for (let i = 0; (ltWriting || asBusy) && i < 100; i++) { if (!i) document.getElementById('ltBox').innerHTML = '<div class="as-wait">봉투를 여는 중이에요…</div>'; await new Promise((r) => setTimeout(r, 200)); if (!letterSheet.open) return; }
  // 홈이나 플렉스로 찍은 퇴근, 홈에서 끝낸 일이 아직 안 들어왔으면 먼저 넣고 씀
  if (IS_APP) { await flexPull(); await widgetPull(); await lobbyPull(); if (!letterSheet.open) return; }
  const l = state.settings.letter;
  if (l?.k === todayKey() && LETTER_WHO[l.who]) letterDraw(l); else letterWrite();
}
letterSheet.addEventListener('click', (ev) => {
  if (ev.target === letterSheet || ev.target.closest('[data-lt-close]')) letterSheet.close();
  else if (ev.target.closest('[data-lt-again]')) letterWrite();
  else if (ev.target.closest('[data-lt-log]')) { letterSheet.close(); openEditor(todayKey()); }
});
letterSheet.addEventListener('close', () => { if (ltWriting) { ltRun++; NP.Lobby?.aiStop?.(); } });
