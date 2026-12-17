'use strict';
/* =========================================================
 * 말로 일지 쓰기 (크롬 음성 인식)
 * "강남빌딩 카메라 두 대 교체했고 내일 평택 간다"
 *   → 오늘 한 일: - 강남빌딩 카메라 두 대 교체했음 / 내일 할 일: - 평택 간다
 * 말한 소리는 크롬(구글) 음성 인식으로 글자가 돼요.
 * ========================================================= */
const VoiceRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let voiceRec = null, voiceFinal = '', voiceOn = false;

/** 말한 문장 → { done: [줄], plan: [줄] } */
function splitVoice(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return { done: [], plan: [] };
  const m = t.match(/(?:^|\s|,|\.)(?:그리고\s*)?(내일\s?할\s?일은?|내일은?|다음\s?날은?)\s*/);
  const donePart = m ? t.slice(0, m.index) : t;
  const planPart = m ? t.slice(m.index + m[0].length) : '';
  // '~했고 ', '~하고 ' 에서 줄을 나눔 (교체했고 라우터… → 교체했음, 라우터…)
  const lines = (s) => s.replace(/(았|었|였|했)고(?=\s)/g, '$1음,').replace(/하고(?=\s)/g, '함,').split(/\s*(?:[,.!?]|\s그리고\s|\s다음에\s|\s또\s)\s*/)
    .map((l) => l.trim()
      .replace(/^(그리고|또|그다음|다음에)\s*/, '')
      .replace(/(았|었|였|했)고$/, '$1음').replace(/하고$/, '함').replace(/(했|했었)구요$/, '했음').replace(/고요$/, '음').replace(/\s*(그리고|또)$/, ''))
    .filter((l) => l.length > 1);
  return { done: lines(donePart), plan: lines(planPart) };
}
function renderVoiceBox(interim = '') {
  const box = document.getElementById('voiceBox');
  if (!box) return;
  box.innerHTML = `<div class="voice-row ${voiceOn ? 'on' : ''}">
    <button type="button" class="voice-btn" data-voice>${voiceOn ? '⏹ 그만 듣기' : '🎤 말로 쓰기'}</button>
    <span class="voice-hint">${voiceOn ? escapeHTML(interim || voiceFinal || '듣고 있어요… 예) "강남빌딩 카메라 교체했고 내일 평택 간다"') : '"내일"이라고 말하면 그 뒤는 <b>내일 할 일</b>로 들어가요'}</span>
  </div>`;
}
function applyVoice(text) {
  const { done, plan } = splitVoice(text);
  if (!done.length && !plan.length) { toast('알아듣지 못했어요 · 다시 말해 주세요'); return; }
  if (done.length) appendLines(form.done, done);
  if (plan.length) appendLines(form.plan, plan);
  renderPrevPlan();
  autoSaveEntry();
  toast(`🎤 ${done.length ? `오늘 한 일 ${done.length}줄` : ''}${done.length && plan.length ? ' · ' : ''}${plan.length ? `내일 할 일 ${plan.length}줄` : ''} 넣었어요`, 2600);
}
function stopVoice() { try { voiceRec?.stop(); } catch { /* 이미 멈춤 */ } }
function startVoice() {
  if (!VoiceRec) { alert('이 브라우저는 음성 인식을 쓸 수 없어요.\n키보드의 🎤 마이크 버튼으로 말해서 써 주세요.'); return; }
  voiceFinal = '';
  voiceRec = new VoiceRec();
  voiceRec.lang = 'ko-KR';
  voiceRec.interimResults = true;
  voiceRec.continuous = true;
  voiceRec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) voiceFinal += `${r[0].transcript} `;
      else interim += r[0].transcript;
    }
    renderVoiceBox((voiceFinal + interim).trim());
  };
  voiceRec.onerror = (ev) => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') alert('마이크 권한이 꺼져 있어요.\n크롬 › 사이트 설정 › 마이크에서 이 앱을 허용해 주세요.');
    else if (ev.error === 'network') toast('음성 인식은 인터넷이 필요해요');
    else if (ev.error !== 'no-speech' && ev.error !== 'aborted') toast('음성 인식이 멈췄어요 · 다시 눌러 주세요');
  };
  voiceRec.onend = () => {
    voiceOn = false;
    const text = voiceFinal.trim();
    voiceRec = null;
    renderVoiceBox();
    if (text && editor.open) applyVoice(text);
  };
  try { voiceRec.start(); voiceOn = true; renderVoiceBox(); } catch { voiceOn = false; renderVoiceBox(); }
}
form.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-voice]')) return;
  if (voiceOn) stopVoice(); else startVoice();
});
editor.addEventListener('close', () => { if (voiceOn) { voiceFinal = ''; stopVoice(); } });
renderVoiceBox();
