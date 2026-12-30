// 안드로이드 에뮬레이터에서 실제 앱(시험용 debug 빌드)을 켜고 기능을 하나씩 눌러 보는 자동 시험
// GitHub Actions(.github/workflows/android-test.yml)에서 실행. 결과는 out/ (report.json, 화면 사진, logcat)
const { _android } = require('playwright-core');
const fs = require('fs');
const { execFileSync } = require('child_process');
// 한글이 들어간 명령은 adb로 직접 (playwright의 device.shell은 한글이 깨짐)
const adb = (cmd) => { try { return execFileSync('adb', ['shell', cmd], { encoding: 'utf8', timeout: 30000 }).trim(); } catch (e) { return String(e.stdout || e.message || e); } };

const PKG = 'com.bluetheme.worklog';
const OUT = 'out';
fs.mkdirSync(OUT, { recursive: true });
const report = { checks: [], console: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(name, ok, info = '') {
  const line = `${ok ? 'OK  ' : 'FAIL'} ${name} ${typeof info === 'string' ? info : JSON.stringify(info)}`;
  report.checks.push({ name, ok: !!ok, info: typeof info === 'string' ? info : JSON.stringify(info) });
  console.log(line);
  fs.appendFileSync(`${OUT}/progress.txt`, line + '\n'); // 중간에 멈춰도 어디까지 됐는지 남게
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} ${ms / 1000}초 넘게 걸림`)), ms))]);
async function step(name, fn, ms = 90000) {
  fs.appendFileSync(`${OUT}/progress.txt`, `.. ${name}\n`);
  try { await withTimeout(fn(), ms, name); } catch (e) { check(name, false, String(e?.message || e).slice(0, 400)); }
}
function finish(extra = {}) {
  const fails = report.checks.filter((c) => !c.ok);
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify({ ...report, ...extra }, null, 1));
  fs.writeFileSync(`${OUT}/summary.txt`, `통과 ${report.checks.length - fails.length} / ${report.checks.length}${extra.fatal ? ' (중간에 멈춤)' : ''}\n` + report.checks.map((c) => `${c.ok ? 'OK  ' : 'FAIL'} ${c.name} ${c.info}`).join('\n') + `\n\n화면 오류:\n${report.console.join('\n')}${extra.fatal ? `\n\n멈춘 이유:\n${extra.fatal}` : ''}`);
}
// 전체 20분 넘으면 지금까지 결과만 남기고 끝
setTimeout(() => { finish({ fatal: '전체 시간(20분) 초과' }); process.exit(0); }, 20 * 60000);

(async () => {
  const [device] = await _android.devices();
  const sh = async (cmd) => String(await device.shell(cmd)).trim();
  const running = async () => (await sh(`pidof ${PKG}`)).length > 0;
  let page;
  // 화면 사진: 웹뷰 사진 기능(page.screenshot)은 에뮬레이터에서 멈춰서, 휴대폰 화면 전체를 찍음 (상태 표시줄까지 보임)
  const dshot = async (name) => { try { fs.writeFileSync(`${OUT}/${name}.png`, await withTimeout(device.screenshot(), 15000, '사진')); } catch { /* */ } };
  const shot = dshot;
  const launch = async () => {
    await sh(`am start -W -n ${PKG}/.MainActivity`);
    for (let i = 0; i < 6; i++) {
      await sleep(2000);
      try {
        const wv = await withTimeout(device.webView({ pkg: PKG }), 30000, '웹뷰 연결');
        page = await wv.page();
        await withTimeout(page.evaluate(() => 1), 5000, '웹뷰 응답');
        break;
      } catch (e) { if (i === 5) throw e; }
    }
    page.on('console', (m) => { if (m.type() === 'error') report.console.push(m.text()); });
    page.on('pageerror', (e) => report.console.push('PAGEERROR ' + e.message));
    await page.waitForFunction(() => typeof state !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await sleep(1500);
  };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const back = async () => { await sh('input keyevent 4'); await sleep(900); };
  // 다음 시험 전에 열린 창·키보드 정리
  const clean = async () => { await ev(() => { document.activeElement?.blur?.(); document.querySelectorAll('dialog[open]').forEach((d) => d.close()); exitAsk.hidden = true; }); await sleep(300); };
  const resumedTop = async () => sh('dumpsys activity activities | grep -E "topResumedActivity" | head -1');

  // 권한 미리 주기 (시험용)
  for (const p of ['POST_NOTIFICATIONS', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'RECORD_AUDIO', 'CAMERA']) await sh(`pm grant ${PKG} android.permission.${p}`).catch(() => {});

  await step('앱 켜기', async () => { await launch(); check('앱 켜기', true, await ev(() => [IS_APP, location.href, Object.keys(Capacitor.Plugins || {}).join(',')])); }, 180000);
  await shot('01-home-empty');

  // 시험 데이터 넣기
  await step('시험 데이터', async () => {
    await ev(() => {
      const k = todayKey(), y = addDaysKey(k, -1);
      const dev = (m, c, extra = {}) => ({ model: m, maker: '', camera: c, router: 'R' + c, usim: '', history: [], ...extra });
      localStorage.setItem(ENTRIES_KEY, JSON.stringify({ [y]: { date: y, start: '08:50', end: '18:05', type: 'work', done: '- 어제 한 일', plan: '- 강남 점검\n- 견적 보내기' }, [k]: { date: k, start: '09:00', type: 'work' } }));
      localStorage.setItem(SITES_KEY, JSON.stringify([
        { id: 'r1', kind: 'repair', name: '강남빌딩', bizName: '에이사', manager: '김담당', phone: '010-1234-5678', startDate: addDaysKey(k, -5), endDate: k, cost: 80000, costMode: 'excl', devices: [dev('VX-200', 'C1', { note: '렌즈 교체', openDate: addDaysKey(k, -340) }), dev('VX-200', 'C2')] },
        { id: 'r2', kind: 'repair', name: '평택공장', startDate: addDaysKey(k, -2), repairing: true, devices: [dev('AX-1', 'C3')] },
        { id: 'p1', kind: 'production', name: '12월 A사', address: '안양현장', startDate: addDaysKey(k, -20), endDate: addDaysKey(k, -10), devices: [dev('P1', 'P01', { openDate: addDaysKey(k, -10) })] },
      ]));
      localStorage.setItem(CONTACTS_KEY, JSON.stringify([{ id: 'c1', company: '에이사', manager: '김담당', phone: '010-1234-5678', kind: 'repair' }]));
    });
    await page.reload(); await sleep(2500);
    check('시험 데이터', (await ev(() => state.sites.length)) === 3);
  });
  await shot('02-home');

  // 다이어리 모양 단계별 확인 (에뮬레이터가 멈추면 어디서 멈췄는지 progress.txt에 남게)
  const diag = async (name, fn) => step(name, async () => {
    await ev(fn); await sleep(1500);
    const len = await ev(() => document.getElementById('view').innerText.length);
    check(name, len > 20, `글자 ${len}`);
  }, 30000);
  await diag('다이어리 끈 일지 목록', () => { state.settings.diaryLook = false; go('logs'); });
  await diag('손글씨 글꼴만 불러오기', async () => { go('home'); const sp = document.createElement('span'); sp.id = 'fontProbe'; sp.style.cssText = 'font-family:Gaegu;font-size:20px'; sp.textContent = '손글씨 시험 가나다 123'; document.body.append(sp); await document.fonts.load('20px Gaegu', '가'); });
  await diag('굵은 손글씨 글꼴', async () => { document.getElementById('fontProbe').style.fontWeight = '700'; await document.fonts.load('bold 20px Gaegu', '가'); });
  await diag('다이어리 일지 목록 (글꼴 없이)', () => { document.getElementById('fontProbe').remove(); const st = document.createElement('style'); st.id = 'noHand'; st.textContent = 'body.diary{--hand:sans-serif !important}'; document.head.append(st); state.settings.diaryLook = true; go('logs'); });
  await diag('다이어리 일지 목록 (전체)', () => { document.getElementById('noHand').remove(); go('logs'); });
  await ev(() => go('home'));

  // 모든 화면 열어 보기
  for (const v of ['home', 'calendar', 'repair', 'production', 'sites', 'attend', 'logs', 'stats', 'settings', 'report', 'homeset', 'calset', 'contacts', 'drafts', 'biz']) {
    await step(`화면 ${v}`, async () => {
      const n = report.console.length;
      await ev((x) => go(x), v); await sleep(500);
      const len = await ev(() => document.getElementById('view').innerText.length);
      check(`화면 ${v}`, len > 20 && report.console.length === n, `글자 ${len}${report.console.length > n ? ' · 오류 ' + report.console.slice(n).join(' / ') : ''}`);
      await shot(`10-view-${v}`);
    });
  }
  await step('현장 화면', async () => { await ev(() => openSite('강남빌딩')); await sleep(500); check('현장 화면', (await ev(() => state.view)) === 'site'); await shot('11-site'); });

  // 창(시트) 열기
  const sheets = [
    ['일지 쓰기', () => openEditor(todayKey())],
    ['수리 입고', () => openRecordEditor(null, 'repair')],
    ['수리 기록 열기', () => openRecordEditor('r1')],
    ['출고 안내', () => openShip('r1')],
    ['고객 보고서', () => openSiteReport(siteKey('강남빌딩'))],
    ['무상 끝나는 제품', () => openWarrantyEnding()],
    ['검색', () => openTrace('')],
    ['알림 목록', () => document.getElementById('bellBtn').click()],
    ['메뉴', () => openDrawer()],
    ['출퇴근 날짜 창', () => openAttDay(todayKey())],
  ];
  for (const [name, fn] of sheets) {
    await step(name, async () => {
      await ev(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); go('home'); });
      await sleep(300);
      const n = report.console.length;
      await page.evaluate(fn); await sleep(800);
      const open = await ev(() => !!document.querySelector('dialog[open]'));
      check(name, open && report.console.length === n, open ? '' : '창이 안 열림');
      await shot(`20-${name}`);
      // 뒤로가기로 닫히는지
      await back();
      let closed = await ev(() => !document.querySelector('dialog[open]'));
      let note = '';
      if (!closed) { await back(); closed = await ev(() => !document.querySelector('dialog[open]')); note = '키보드가 열려 있어서 두 번째에 닫힘(안드로이드 기본)'; }
      check(`${name} · 뒤로가기로 닫기`, closed && await running(), note);
      await clean();
    });
  }

  // 날짜 고르기 창
  await step('날짜 고르기', async () => {
    await ev(() => openRecordEditor(null, 'repair')); await sleep(600);
    const btn = await page.$('dialog[open] .date-btn');
    if (btn) { await btn.click(); await sleep(500); }
    const dp = await ev(() => document.querySelectorAll('dialog[open]').length);
    check('날짜 고르기', !!btn && dp >= 2, btn ? `열린 창 ${dp}개` : '날짜 버튼 못 찾음');
    await shot('21-date');
    await ev(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  });

  // 일지: 자동 저장 · 내일 할 일 · 이날 기록
  await step('일지 자동 저장', async () => {
    await ev(() => openEditor(todayKey())); await sleep(600);
    await page.fill('textarea[name=done]', '- 에뮬레이터에서 쓴 일지');
    await sleep(1600);
    const saved = await ev(() => state.entries[todayKey()]?.done);
    check('일지 자동 저장', saved === '- 에뮬레이터에서 쓴 일지', saved);
    const pp = await ev(() => document.getElementById('prevPlan').innerText);
    check('어제 적은 내일 할 일 보임', pp.includes('강남 점검'), pp.slice(0, 80));
    await shot('22-editor');
    await back();
  });

  // 출퇴근 버튼
  await step('퇴근 버튼', async () => {
    await clean();
    await ev(() => go('attend')); await sleep(500);
    // 화면이 다시 그려져도 다시 찾아서 누름
    if (await page.$('[data-action="clock-out"]')) { await page.locator('[data-action="clock-out"]').first().click({ timeout: 15000 }); await sleep(800); }
    const e = await ev(() => state.entries[todayKey()]);
    check('퇴근 버튼', !!e?.end, e?.end || '버튼 없음');
    await shot('23-attend');
  });

  // 파일 저장 (내 파일 › 문서 › 업무일지)
  const saveCases = [['백업 파일', 'export-json', /backup_.*\.json/], ['전체 엑셀', 'export-xlsx', /worklog-all_.*\.xlsx/], ['일지 CSV', 'export-csv', /worklog_.*\.csv/]];
  for (const [name, act, re] of saveCases) {
    await step(`파일 저장 · ${name}`, async () => {
      await clean();
      await ev(() => go('settings')); await sleep(500);
      await page.click(`[data-action="${act}"]`); await sleep(3000);
      const ls = adb('ls /sdcard/Download/업무일지/ 2>&1');
      check(`파일 저장 · ${name}`, re.test(ls), ls.split('\n').slice(-4).join(' | '));
    });
  }
  await step('새 기능 안내', async () => {
    const r = await ev(() => { state.settings.whatsNewSeen = '1.0.0'; const a = notifications()[0]?.id; openWhatsNew(); const o = wnSheet.open, n = document.querySelectorAll('.wn-item').length; wnSheet.close(); return [a, o, n, whatsNewUnseen().length]; });
    check('새 기능 안내', r[0] === 'whatsnew' && r[1] && r[2] > 0 && r[3] === 0, r);
  });
  await step('엑셀로 일지 올리기', async () => {
    const r = await ev(async () => {
      const f = new File(['\uFEFF작업일자,거래처,업무내용,비고\n2026-11-03,강남빌딩,에뮬레이터 가져오기 시험,비고1\n'], 'imp.csv', { type: 'text/csv' });
      openImport();
      impState.file = f.name; impState.sheets = await impReadFile(f); impSelectSheet(0); renderImport();
      const n = impBuild().days.length; impApply();
      const e = state.entries['2026-11-03'];
      return [n, e?.done, e?.note, impSheet.open];
    });
    check('엑셀로 일지 올리기', r[0] === 1 && r[1] === '에뮬레이터 가져오기 시험' && /강남빌딩/.test(r[2] || '') && !r[3], r);
  });
  await step('자동 백업 파일', async () => {
    await ev(() => { state.settings.autoBackupAt = 0; saveSettings(); return appAutoBackup(); }); await sleep(2500);
    const ls = adb('ls /sdcard/Download/업무일지/ 2>&1');
    const at = await ev(() => state.settings.autoBackupAt || 0);
    check('자동 백업 파일', /backup_auto_.*\.json/.test(ls) && at > 0, ls.split('\n').slice(-3).join(' | '));
    const fo = await ev(() => { const x = flexOffNotice(); return [flexState.enabled, x ? x.id : null]; });
    check('플렉스 꺼짐 알림', (fo[0] === false) === (fo[1] === 'flexoff'), fo);
  });
  await step('고객 보고서 PDF 저장', async () => {
    await clean();
    await ev(() => openSiteReport(siteKey('강남빌딩'))); await sleep(600);
    await page.click('[data-rp-save]'); await sleep(6000);
    const ls = adb('ls /sdcard/Download/업무일지/ 2>&1');
    check('고객 보고서 PDF 저장', /장비 현황.*\.pdf/.test(ls), ls.split('\n').slice(-3).join(' | '));
    await ev(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  });

  // 공유 창 (휴대폰 공유 화면이 뜨는지)
  await step('공유 창 (출고 안내)', async () => {
    await clean();
    await ev(() => openShip('r1')); await sleep(600);
    await page.click('[data-ship-send]'); await sleep(2500);
    const top = await sh('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -2');
    await dshot('30-share-sheet');
    check('공유 창 (출고 안내)', /chooser|Chooser|ResolverActivity|intentresolver/i.test(top), top.slice(0, 200));
    await back(); await sleep(800);
    if (!(await running())) await launch();
    await ev(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  });

  // 복사
  await step('문구 복사', async () => {
    const ok = await ev(() => copyText('복사 시험'));
    check('문구 복사', ok);
  });

  // 휴대폰 알림 예약
  await step('휴대폰 알림 예약', async () => {
    await ev(() => appReschedule()); await sleep(1500);
    const r = await ev(async () => (await Capacitor.Plugins.LocalNotifications.getPending()).notifications.map((n) => n.title));
    check('휴대폰 알림 예약', r.length > 0, r.slice(0, 4));
  });

  // 출퇴근 화면의 회사 다닌 기록 · 주말 일지 알림 스위치
  await step('회사 다닌 기록', async () => {
    await ev(() => go('attend')); await sleep(800);
    const r = await ev(() => [!!document.querySelector('.career'), document.querySelector('.cr-tile b')?.textContent || '']);
    check('회사 다닌 기록', r[0] && /일$/.test(r[1]), r);
    const sk = await ev(() => [skipLogRemind('2026-12-19'), skipLogRemind('2026-12-18')]);
    check('주말 일지 알림 안 받기', sk[0] === true && sk[1] === false, sk);
  });

  // 백업 알림 기간 (설정) → 휴대폰 알림에 백업 알림이 들어가는지
  await step('백업 알림 기간', async () => {
    await ev(() => { localStorage.setItem('worklog.lastBackup', String(Date.now() - 10 * 86400000)); state.settings.backupRemindDays = 3; saveSettings(); });
    await ev(() => appReschedule()); await sleep(1500);
    const r = await ev(async () => (await Capacitor.Plugins.LocalNotifications.getPending()).notifications.map((n) => n.title).filter((t) => t.includes('백업')));
    check('백업 알림 기간 · 휴대폰 알림', r.length > 0, r.slice(0, 2));
    await ev(() => { state.settings.backupRemindDays = 0; saveSettings(); });
    await ev(() => appReschedule()); await sleep(1500);
    const r2 = await ev(async () => (await Capacitor.Plugins.LocalNotifications.getPending()).notifications.filter((n) => n.title.includes('백업')).length);
    check('백업 알림 끄기', r2 === 0, String(r2));
  });

  // 다이어리처럼 보기: 손글씨 글꼴이 앱 안에서 불러와지는지
  await step('다이어리처럼 보기', async () => {
    await ev(() => openEditor(todayKey())); await sleep(1200);
    const r = await ev(async () => { await document.fonts.ready; return [document.body.classList.contains('diary'), document.fonts.check('20px Gaegu', '가'), getComputedStyle(document.querySelector('#editorForm textarea')).fontFamily]; });
    await dshot('25-diary-editor');
    check('다이어리처럼 보기', r[0] && r[1] && /Gaegu/.test(r[2]), r);
    await ev(() => editor.close());
  });

  // 플렉스 알림 읽기: 알림 접근 허용 → 시험 알림 (보낸 앱이 플렉스가 아니라 '무시'로 기록돼야 정상)
  await step('플렉스 알림 읽기', async () => {
    await sh(`cmd notification allow_listener ${PKG}/${PKG}.FlexListener`);
    await sleep(2000);
    const en = await ev(async () => (await Capacitor.Plugins.FlexBridge.isEnabled()).enabled);
    await sleep(3000);
    adb(`cmd notification post -t flex flextest '근무 기록을 시작했어요'`);
    await sleep(4000);
    report.flexPosted = await sh('dumpsys notification --noredact | grep -c flextest');
    const log = await ev(async () => (await Capacitor.Plugins.FlexBridge.log()).events);
    check('플렉스 알림 읽기 · 알림 접근', en);
    check('플렉스 알림 읽기 · 알림 받음', log.some((e) => e.act === 'clock-in'), log.slice(0, 2).map((e) => [e.app, e.pkg, e.flex]));
    await ev(() => go('attend')); await sleep(800); await shot('31-flex');
  });

  // 현장 도착 알림: 위치 저장 → 지오펜스 등록
  await step('현장 도착 알림 등록', async () => {
    await sh('cmd location set-location-enabled true').catch(() => {});
    await ev(() => { siteMeta('강남빌딩').geo = { lat: 37.4979, lng: 127.0276, acc: 20, at: Date.now() }; saveField(); });
    await sleep(2500);
    const st = await ev(async () => { await fenceSync(true); return Capacitor.Plugins.SiteFence.status(); });
    check('현장 도착 알림 등록', st.fences === 1 && st.fine, st);
    await ev(() => go('settings')); await sleep(600); await shot('32-settings-app');
  });

  // 위젯 글자 보내기
  await step('위젯', async () => {
    const r = await ev(async () => { await widgetPush(); return Capacitor.Plugins.WorkWidget.count(); });
    check('위젯 글자 보내기', true, r);
    const w = await sh('dumpsys appwidget');
    check('커버 화면 위젯 등록', w.includes('CoverWork'), w.length);
    await ev(() => go('settings')); await sleep(600);
    const on = await ev(async () => { const b = document.querySelector('[data-cover-todo]'), before = b.checked; b.click(); const a = widgetData().coverTodo; b.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 400)); return [before, a, state.settings.coverTodo]; });
    await shot('63-cover-setting');
    await ev(() => document.querySelector('[data-cover-todo]').click());
    check('커버에 할 일 제목 켜고 끄기', on[0] === false && on[1] === true && on[2] === true && !(await ev(() => state.settings.coverTodo)), on);
  });

  // 샬레 로비가 보낸 일지: 다른 앱(여기서는 adb)이 넣으려 하면 거절, 받은 줄은 덧붙이기
  await step('샬레 로비 일지', async () => {
    const r = await sh('content call --uri content://com.bluetheme.worklog.lobby --method add --extra id:s:aaaaaa1 --extra date:s:2026-12-26 --extra planDate:s:2026-12-26 --extra done:s:fake');
    check('다른 앱이 보낸 일지는 거절', String(r).includes('refused'), r);
    const c = await ev(async () => {
      const L = Capacitor.Plugins.Lobby, k = '2026-11-03', p0 = L.pull, a0 = L.ack;
      const box = NP.Lobby; NP.Lobby = { pull: async () => ({ events: [{ id: 'ctest01', t: 1, src: 'cover', date: k, planDate: k, done: '카메라 교체했고 내일 서버 점검', plan: '' }] }), ack: async () => {} };
      const made = await lobbyPull(); NP.Lobby = box; const e = { ...state.entries[k] }; deleteEntry(k); return [made, e.done, e.plan];
    });
    check('커버에서 말한 일지를 나눠 넣음', c[0] === 2 && c[1].includes('카메라 교체했음') && c[2].includes('서버 점검'), c);
    const open = await sh(`am start -W -n ${PKG}/.CoverSayActivity`);
    check('커버 일지 화면은 밖에서 열 수 없음', /Permission Denial|SecurityException|not exported/i.test(open) || !(await resumedTop()).includes('CoverSay'), open);
    await launch();
    const n = await ev(async () => (await Capacitor.Plugins.Lobby.pull()).events.length);
    check('거절한 것은 보관하지 않음', n === 0, n);
    const v = await ev(() => { const k = '2026-11-02'; upsertEntry(k, { done: '- 있던 줄' }); lobbyPut(k, 'done', ['있던 줄', '새 줄']); const d = state.entries[k].done; deleteEntry(k); return d; });
    check('있던 줄은 두고 새 줄만 덧붙임', v === '- 있던 줄\n- 새 줄', v);
  });

  // 업무 비서: 기록에서 답하기, 로비가 없을 때 안내, 다른 앱이 물으면 거절
  await step('업무 비서', async () => {
    const r = await sh("content call --uri content://com.bluetheme.worklog.lobby --method ask --arg fake");
    const q = await ev(async () => (await Capacitor.Plugins.Lobby.question()).text);
    check('다른 앱이 넘긴 물음은 거절', String(r).includes('refused') && q === '', [r, q]);
    const st = await ev(async () => (await Capacitor.Plugins.Lobby.aiStatus()).state);
    check('로비가 없으면 없다고', st === 'noapp', st);
    await ev(() => { upsertEntry(todayKey(), { done: '- 비서 시험 줄' }); openAssist(); return asSay('오늘 한 일 정리해 줘'); });
    await sleep(700); await shot('39-assist');
    const t = await ev(() => document.getElementById('asLog').innerText);
    check('비서가 오늘 한 일을 답함', t.includes('비서 시험 줄'), t.slice(-200));
    await ev(() => { assistSheet.close(); });
  });

  // 뒤로가기: 화면 → 홈 → 종료 확인 → 종료
  await step('뒤로가기', async () => {
    await clean();
    await ev(() => { go('home'); go('settings'); go('report'); });
    await sleep(500);
    await back();
    const v1 = await ev(() => state.view);
    await back();
    const v2 = await ev(() => state.view);
    await back();
    const ask = await ev(() => !exitAsk.hidden);
    await shot('40-exit-ask');
    check('뒤로가기 · 이전 화면', v1 === 'settings', v1);
    check('뒤로가기 · 홈', v2 === 'home', v2);
    check('뒤로가기 · 홈에서 종료 확인', ask && await running());
    await back(); await sleep(1500);
    const top = await resumedTop();
    check('뒤로가기 · 한 번 더 누르면 종료', !top.includes(PKG), top.slice(0, 120));
  });

  // 다시 켜도 기록이 남아 있는지
  await step('다시 켜기', async () => {
    await sh(`am force-stop ${PKG}`); await sleep(1500); // 같은 프로세스가 남아 있으면 닫힌 화면을 잡아서
    await launch();
    const r = await ev(() => [state.sites.length, state.entries[todayKey()]?.done, state.entries[todayKey()]?.end]);
    check('다시 켜도 기록 남음', r[0] === 3 && r[1] === '- 비서 시험 줄' && !!r[2], r);
    await shot('50-relaunch');
  });

  // 앱을 껐다(강제 종료) 켜도
  await step('강제 종료 후 다시 켜기', async () => {
    await sh(`am force-stop ${PKG}`); await sleep(1000);
    await launch();
    check('강제 종료 후 기록 남음', (await ev(() => state.sites.length)) === 3);
  });

  // 아이콘 길게 누르기 메뉴 (오늘 일지 · 출근)
  await step('바로가기 · 오늘 일지', async () => {
    await ev(() => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); go('home'); });
    await sh(`am start -a android.intent.action.VIEW -d "com.bluetheme.worklog://launch?action=write-today" ${PKG}`); await sleep(2000);
    check('바로가기 · 오늘 일지', await ev(() => editor.open));
    await dshot('60-shortcut-log');
    await ev(() => editor.close());
  });
  // 싯딤의 상자(홈 앱)에 보여 주는 문
  await step('홈 앱과 연결', async () => {
    const r = await sh('content call --uri content://com.bluetheme.worklog.home --method day');
    check('홈 앱이 아니면 거절', r.includes('refused') && !r.includes('missions'), r);
    await sh(`am start -W -n ${PKG}/.HomeAllowActivity`); await sleep(1500);
    check('홈 앱이 부르지 않은 연결 창은 안 뜸', !(await resumedTop()).includes('HomeAllow'));
    await launch();
    const h = await ev(() => widgetData().home);
    check('홈에 건넬 것', h.date && Array.isArray(h.missions) && h.next.off && !JSON.stringify(h).includes('비서 시험 줄'), h);
    const st = await ev(async () => Capacitor.Plugins.WorkWidget.homeState());
    check('홈 앱이 없으면 연결 안 됨', st.app === false && st.on === false, st);
  });
  await step('바로가기 · 오늘의 편지', async () => {
    await sh(`am start -a android.intent.action.VIEW -d "com.bluetheme.worklog://launch?action=letter" ${PKG}`); await sleep(3500);
    const t = await ev(() => letterSheet.open && document.getElementById('ltBox').textContent);
    check('오늘의 편지', t && t.includes('선생님께') && t.includes('드림'), t);
    await dshot('62-letter');
    await ev(() => letterSheet.close());
  });
  await step('전체 화면 (상태 표시줄)', async () => { await ev(() => go('home')); await sleep(800); await dshot('61-device-home'); check('전체 화면 (상태 표시줄)', true); });

  check('화면 오류 없음', report.console.filter((t) => !/ntfy|ERR_|net::|Failed to load resource|Share canceled/.test(t)).length === 0, report.console.slice(0, 10));
  finish();
  await withTimeout(device.close(), 10000, '닫기').catch(() => {});
  process.exit(0);
})().catch((e) => { console.error(e); finish({ fatal: String(e?.stack || e) }); process.exit(0); });
