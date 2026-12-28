package com.bluetheme.worklog;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import androidx.test.core.app.ApplicationProvider;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowPackageManager;
import org.robolectric.shadows.ShadowSigningInfo;

/** 싯딤의 상자(홈 앱)에 근무 상태를 보여 주는 문. 적힌 일은 모두 지어낸 것 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35, application = android.app.Application.class)
public class HomeDoorTest {
    final Context c = ApplicationProvider.getApplicationContext();
    final HomeDoor door = Robolectric.buildContentProvider(HomeDoor.class).create("com.bluetheme.worklog.home").get();

    void home(int seed) {
        PackageInfo p = new PackageInfo(); p.packageName = HomeDoor.HOME; Signature[] s = { new Signature(new byte[] { 1, 2, (byte) seed }) };
        SigningInfo i = Shadow.newInstanceOf(SigningInfo.class); ((ShadowSigningInfo) Shadow.extract(i)).setSignatures(s); p.signingInfo = i; p.signatures = s;
        ((ShadowPackageManager) Shadow.extract(c.getPackageManager())).installPackage(p);
    }
    static String day(long t) { return new SimpleDateFormat("yyyy-MM-dd", Locale.KOREA).format(new Date(t)); }
    final long now = System.currentTimeMillis(); final String today = day(now), before = day(now - 86400000L);
    JSONObject keep(String date, String state) throws Exception {
        JSONObject home = new JSONObject().put("date", date).put("off", "").put("ot", true).put("cap", 420).put("brkAt", 700).put("brk", 30).put("letter", true).put("info", new JSONArray().put("수리 중 1건"))
            .put("missions", new JSONArray().put(new JSONObject().put("text", "카메라 교체").put("done", false)))
            .put("next", new JSONObject().put("missions", new JSONArray().put(new JSONObject().put("text", "서버 점검").put("done", false))).put("off", new JSONObject().put(today, "신정")));
        JSONObject d = new JSONObject().put("date", date).put("state", state).put("start", "working".equals(state) ? "09:00" : "").put("end", "").put("home", home);
        WorkWidget.prefs(c).edit().putString("data", d.toString()).commit();
        return d;
    }

    @Test public void onlyAllowed() {
        assertEquals("refused", door.call("day", null, null).getString("result")); // 누가 불렀는지 모르면 거절
        assertFalse(HomeDoor.allowed(c)); HomeDoor.allow(c, true); assertFalse(HomeDoor.allowed(c)); // 안 깔렸으면 허락도 안 됨
        home(1); assertFalse(HomeDoor.allowed(c)); HomeDoor.allow(c, true); assertTrue(HomeDoor.allowed(c));
        home(2); assertFalse(HomeDoor.allowed(c)); // 서명이 바뀌면 다시 물어봄
        HomeDoor.allow(c, true); HomeDoor.allow(c, false); assertFalse(HomeDoor.allowed(c));
    }

    @Test public void sameDayAndNextDay() throws Exception {
        keep(today, "working"); JSONObject d = HomeDoor.day(c);
        assertEquals("working", d.getString("state")); assertEquals("09:00", d.getString("start")); assertEquals(420, d.getInt("cap")); assertTrue(d.getBoolean("ot")); assertTrue(d.getBoolean("letter"));
        assertEquals("카메라 교체", d.getJSONArray("missions").getJSONObject(0).getString("text"));
        keep(before, "working"); d = HomeDoor.day(c); // 어제 열고 오늘은 안 엶
        assertEquals("none", d.getString("state")); assertEquals("", d.getString("start")); assertEquals("신정", d.getString("off")); assertFalse(d.getBoolean("letter")); assertFalse(d.getBoolean("ot"));
        assertEquals("서버 점검", d.getJSONArray("missions").getJSONObject(0).getString("text")); assertEquals(0, d.getJSONArray("info").length());
        WorkWidget.prefs(c).edit().clear().commit(); assertEquals("none", HomeDoor.day(c).getString("state")); // 한 번도 안 열었어도
    }

    @Test public void clockInAndOut() throws Exception {
        keep(before, "done"); assertEquals("no", WorkWidget.clock(c, "clock-out")); assertEquals("no", WorkWidget.clock(c, "x"));
        assertEquals("ok", WorkWidget.clock(c, "clock-in")); assertEquals("no", WorkWidget.clock(c, "clock-in"));
        JSONObject d = HomeDoor.day(c); assertEquals("working", d.getString("state")); assertFalse(d.getString("start").isEmpty());
        assertEquals("서버 점검", d.getJSONArray("missions").getJSONObject(0).getString("text")); // 출근을 찍어도 할 일은 그대로
        assertEquals("ok", WorkWidget.clock(c, "clock-out")); d = HomeDoor.day(c); assertEquals("done", d.getString("state")); assertFalse(d.getString("end").isEmpty());
        JSONArray q = WorkWidget.queue(c); assertEquals(2, q.length()); assertEquals("clock-in", q.getJSONObject(0).getString("act")); assertEquals("clock-out", q.getJSONObject(1).getString("act"));
    }

    @Test public void flexWaiting() throws Exception {
        keep(before, "none"); FlexStore.add(c, "clock-in", now, "com.flex", "flex", true, "근무 기록을 시작");
        JSONObject d = HomeDoor.day(c); assertEquals("working", d.getString("state")); String start = d.getString("start"); assertEquals(WorkWidget.hm(now), start);
        assertEquals("no", WorkWidget.clock(c, "clock-in")); assertEquals("ok", WorkWidget.clock(c, "clock-out"));
        d = HomeDoor.day(c); assertEquals("done", d.getString("state")); assertEquals(start, d.getString("start")); assertEquals(1, WorkWidget.queue(c).length());
    }

    @Test public void missionWaiting() throws Exception {
        keep(today, "working"); JSONObject ev = LobbyInbox.clean("habcdef", today, today, "카메라 교체", ""); ev.put("src", "home"); LobbyInbox.add(c, ev);
        JSONObject m = HomeDoor.day(c).getJSONArray("missions").getJSONObject(0); assertTrue(m.getBoolean("done")); assertEquals("habcdef", m.getString("id"));
        LobbyInbox.remove(c, new JSONArray().put("habcdef")); assertFalse(HomeDoor.day(c).getJSONArray("missions").getJSONObject(0).getBoolean("done"));
    }
}
