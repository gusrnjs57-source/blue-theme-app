package com.bluetheme.worklog;

import static org.junit.Assert.*;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.speech.SpeechRecognizer;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/** 커버 화면 위젯. 적힌 일은 모두 지어낸 것 */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = 35, application = android.app.Application.class, qualifiers = "ko-w360dp-h360dp-420dpi")
public class CoverWorkTest {
    final Context c = ApplicationProvider.getApplicationContext();
    @After public void clean() { CoverWork.note = ""; }

    void keep(String state, String start, String end, String sub, boolean titles) throws Exception {
        JSONArray m = new JSONArray();
        for (String t : new String[] { "카메라 교체", "서버 점검", "아주 길어서 한 줄에 다 들어가지 않는 할 일 제목을 적어 본 것", "자재 정리" }) m.put(new JSONObject().put("text", t).put("done", t.equals("서버 점검")));
        JSONObject home = new JSONObject().put("date", WorkWidget.today()).put("off", "").put("missions", m);
        JSONObject d = new JSONObject().put("date", WorkWidget.today()).put("state", state).put("start", start).put("end", end).put("sub", sub).put("week", "이번 주 16h / 40h").put("home", home);
        WorkWidget.prefs(c).edit().clear().putString("data", d.toString()).putBoolean("coverTodo", titles).commit();
    }

    View draw(String name) throws Exception {
        View v = CoverWork.views(c).apply(c, new FrameLayout(c));
        float p = c.getResources().getDisplayMetrics().density;
        v.measure(View.MeasureSpec.makeMeasureSpec((int) (339 * p), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec((int) (339 * p), View.MeasureSpec.EXACTLY));
        v.layout(0, 0, v.getMeasuredWidth(), v.getMeasuredHeight());
        Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(b));
        File f = new File("build/cover/" + name + ".png"); f.getParentFile().mkdirs();
        try (FileOutputStream o = new FileOutputStream(f)) { b.compress(Bitmap.CompressFormat.PNG, 100, o); }
        // 아래가 잘리지 않아야 함
        View card = v.findViewById(R.id.c_say);
        assertTrue(name, card.getBottom() <= v.getHeight() - v.getPaddingBottom() && ((View) v.findViewById(R.id.c_date).getParent()).getTop() >= v.getPaddingTop());
        return v;
    }
    static String text(View v, int id) { TextView t = v.findViewById(id); return t.getVisibility() == View.VISIBLE ? t.getText().toString() : null; }

    @Test public void titlesOnlyWhenTurnedOn() throws Exception {
        keep("working", "00:00", "", "🏁 09:00에 퇴근하면 8시간", false); View v = draw("working");
        assertEquals("근무 중", text(v, R.id.c_state)); assertEquals("퇴근", text(v, R.id.c_btn)); assertEquals("남은 할 일 3개", text(v, R.id.c_left)); assertNotNull(text(v, R.id.c_time));
        assertTrue(text(v, R.id.c_sub).startsWith("00:00 출근 · 🏁")); assertNull(text(v, R.id.c_todo1));
        keep("working", "00:00", "", "🏁 09:00에 퇴근하면 8시간", true); v = draw("titles");
        assertTrue(text(v, R.id.c_todo1).endsWith("카메라 교체")); assertTrue(text(v, R.id.c_todo2).contains("아주 길어서"));
    }

    @Test public void otherDays() throws Exception {
        keep("none", "", "", "", false); View v = draw("before"); assertEquals("출근 전", text(v, R.id.c_state)); assertEquals("출근", text(v, R.id.c_btn)); assertNull(text(v, R.id.c_time)); assertNull(text(v, R.id.c_sub));
        keep("done", "09:00", "18:00", "", false); v = draw("done"); assertEquals("09:00 ~ 18:00", text(v, R.id.c_sub)); assertNull(text(v, R.id.c_btn));
        keep("leave", "", "", "", false); assertEquals("휴가", text(draw("leave"), R.id.c_state));
        keep("endOnly", "", "18:00", "", false); assertNull(text(draw("endOnly"), R.id.c_btn));
        WorkWidget.prefs(c).edit().clear().commit(); assertEquals("오늘 할 일 없음", text(draw("empty"), R.id.c_left)); // 한 번도 안 열었어도
    }

    static Bundle heard(String s) { Bundle b = new Bundle(); b.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, new ArrayList<>(Arrays.asList(s))); return b; }

    void draw(CoverSayActivity a, String name) throws Exception {
        View v = ((ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0);
        float p = c.getResources().getDisplayMetrics().density;
        v.measure(View.MeasureSpec.makeMeasureSpec((int) (390 * p), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec((int) (340 * p), View.MeasureSpec.EXACTLY));
        v.layout(0, 0, v.getMeasuredWidth(), v.getMeasuredHeight());
        Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888); v.draw(new Canvas(b));
        try (FileOutputStream o = new FileOutputStream("build/cover/" + name + ".png")) { b.compress(Bitmap.CompressFormat.PNG, 100, o); }
    }

    @Test public void sayAndSave() throws Exception {
        new File("build/cover").mkdirs();
        try (ActivityController<CoverSayActivity> k = Robolectric.buildActivity(CoverSayActivity.class).setup()) {
            CoverSayActivity a = k.get(); draw(a, "say_empty"); assertFalse(a.save.isEnabled());
            a.onRequestPermissionsResult(1, new String[0], new int[] { -1 }); assertTrue(a.note.getText().toString().contains("마이크"));
            a.onPartialResults(heard("카메라 교")); assertTrue(a.words.getText().toString().contains("카메라 교"));
            a.onResults(heard("카메라 교체했고 내일 서버 점검")); a.onResults(heard("잘못 말한 것")); a.undo.performClick();
            a.onPartialResults(heard("자재 정리")); a.onError(SpeechRecognizer.ERROR_NO_MATCH); // 끊겨도 들은 데까지 남음
            assertEquals(Arrays.asList("카메라 교체했고 내일 서버 점검", "자재 정리"), a.lines); draw(a, "say_text");
            a.close.performClick(); assertFalse(a.isFinishing()); assertEquals(0, LobbyInbox.queue(c).length()); // 저장 전에는 한 번 더 물어봄
        }
        try (ActivityController<CoverSayActivity> k = Robolectric.buildActivity(CoverSayActivity.class).setup()) {
            CoverSayActivity a = k.get(); assertEquals(2, a.lines.size()); // 닫았다 열어도 적던 글이 남음
            a.save.performClick(); JSONArray q = LobbyInbox.queue(c); assertEquals(1, q.length()); JSONObject ev = q.getJSONObject(0);
            assertEquals("cover", ev.getString("src")); assertEquals(WorkWidget.today(), ev.getString("date")); assertEquals("카메라 교체했고 내일 서버 점검\n자재 정리", ev.getString("done"));
            assertFalse(a.save.isEnabled()); draw(a, "say_saved"); assertTrue(a.lines.isEmpty());
        }
    }

    @Test public void pressing() throws Exception {
        keep("none", "", "", "", false);
        assertFalse(CoverWork.press(c, "clock-in", true, 100_000).isEmpty()); assertEquals(0, WorkWidget.queue(c).length()); // 잠겨 있으면 찍지 않음
        assertEquals("", CoverWork.press(c, "clock-in", false, 100_000)); assertEquals("working", HomeDoor.day(c).getString("state"));
        assertFalse(CoverWork.press(c, "clock-out", false, 200_000).isEmpty()); assertFalse(CoverWork.press(c, "clock-out", false, 206_000).isEmpty()); // 5초가 지나면 처음부터
        assertEquals(1, WorkWidget.queue(c).length());
        assertEquals("", CoverWork.press(c, "clock-out", false, 208_000)); assertEquals("done", HomeDoor.day(c).getString("state")); assertEquals(2, WorkWidget.queue(c).length());
        assertFalse(CoverWork.press(c, "clock-in", false, 300_000).isEmpty()); // 이미 퇴근
        CoverWork.note = "한 번 더 누르면 퇴근해요"; assertEquals(CoverWork.note, text(draw("note"), R.id.c_sub));
    }
}
