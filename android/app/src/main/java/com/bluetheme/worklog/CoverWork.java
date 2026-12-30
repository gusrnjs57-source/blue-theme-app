package com.bluetheme.worklog;

import android.app.ActivityOptions;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 갤럭시 Z 플립 커버 화면의 위젯: 오늘 근무와 할 일 + 출근/퇴근, 말로 일지 쓰기(CoverSayActivity) 버튼.
 * - 커버는 잠긴 채로도 보이므로 할 일은 몇 개인지만. 제목은 설정에서 켠 사람만 (coverTodo)
 * - 출퇴근은 잠금이 풀렸을 때만. 퇴근은 5초 안에 두 번
 */
public class CoverWork extends AppWidgetProvider {
    static final String ACTION = "com.bluetheme.worklog.COVER_CLOCK";
    /** 삼성이 정한 커버 화면 번호 */
    private static final int COVER = 1;
    private static final int[] TODO = { R.id.c_todo1, R.id.c_todo2 };
    /** 잠깐 보여 줄 말 */
    static volatile String note = "";
    private static volatile long asked = -9999;

    /** 화면에 넣을 글자. 단추가 필요 없으면 btn이 빈 글자, 근무 중이 아니면 since가 0 */
    static class Look { String state = "", sub = "", btn = "", act = "", todo = "", week = ""; long since = 0; String[] titles = {}; }

    static Look look(Context c) {
        JSONObject day = HomeDoor.day(c), d = WorkWidget.data(c);
        boolean fresh = WorkWidget.today().equals(d.optString("date"));
        String st = day.optString("state"), start = day.optString("start"), end = day.optString("end"), off = day.optString("off");
        Look v = new Look();
        if ("working".equals(st)) {
            v.state = "근무 중"; v.btn = "퇴근"; v.act = "clock-out";
            v.sub = start + " 출근";
            // 몇 시에 퇴근하면 되는지는 업무일지가 계산해 둔 것을 씀
            if (fresh && start.equals(d.optString("start")) && d.optString("sub").contains("🏁")) v.sub += " · " + d.optString("sub");
            try { v.since = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.KOREA).parse(WorkWidget.today() + " " + start).getTime(); } catch (Exception ignored) {}
        } else if ("done".equals(st)) { v.state = "퇴근했어요"; v.sub = start + " ~ " + end; }
        else if ("endOnly".equals(st)) { v.state = "퇴근했어요"; v.sub = "출근 시간이 없어요"; }
        else if ("leave".equals(st)) { v.state = "휴가"; v.btn = "출근"; v.act = "clock-in"; }
        else { v.state = off.isEmpty() ? "출근 전" : off; v.btn = "출근"; v.act = "clock-in"; }
        v.week = fresh ? d.optString("week") : "";
        JSONArray all = day.optJSONArray("missions");
        int n = all == null ? 0 : all.length(), left = 0;
        java.util.List<String> names = new java.util.ArrayList<>();
        for (int i = 0; i < n; i++) if (!all.optJSONObject(i).optBoolean("done")) { left++; names.add(all.optJSONObject(i).optString("text")); }
        v.todo = n == 0 ? "오늘 할 일 없음" : left == 0 ? "할 일을 다 했어요" : "남은 할 일 " + left + "개";
        if (WorkWidget.prefs(c).getBoolean("coverTodo", false)) v.titles = names.subList(0, Math.min(names.size(), TODO.length)).toArray(new String[0]);
        return v;
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager mgr, int[] ids) { refresh(c); }

    static int[] ids(Context c) {
        try { int[] ids = AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, CoverWork.class)); return ids == null ? new int[0] : ids; } catch (Exception e) { return new int[0]; }
    }

    static void refresh(Context c) {
        int[] ids = ids(c);
        if (ids.length > 0) AppWidgetManager.getInstance(c).updateAppWidget(ids, views(c));
    }

    static RemoteViews views(Context c) {
        Look k = look(c);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.cover_work);
        v.setTextViewText(R.id.c_date, WorkWidget.dateKo());
        v.setTextViewText(R.id.c_state, k.state);
        long gone = System.currentTimeMillis() - k.since;
        boolean run = k.since > 0 && gone >= 0;
        v.setViewVisibility(R.id.c_time, run ? View.VISIBLE : View.GONE);
        v.setChronometer(R.id.c_time, SystemClock.elapsedRealtime() - (run ? gone : 0), null, run);
        v.setTextViewText(R.id.c_sub, note.isEmpty() ? k.sub : note);
        v.setViewVisibility(R.id.c_sub, note.isEmpty() && k.sub.isEmpty() ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.c_left, k.todo);
        v.setTextViewText(R.id.c_week, k.week);
        // 할 일 제목을 보일 때는 자리가 모자라 뺌
        v.setViewVisibility(R.id.c_week, k.week.isEmpty() || k.titles.length > 0 ? View.GONE : View.VISIBLE);
        for (int i = 0; i < TODO.length; i++) {
            v.setViewVisibility(TODO[i], i < k.titles.length ? View.VISIBLE : View.GONE);
            v.setTextViewText(TODO[i], i < k.titles.length ? "○  " + k.titles[i] : "");
        }
        v.setViewVisibility(R.id.c_btn, k.btn.isEmpty() ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.c_btn, k.btn);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        v.setOnClickPendingIntent(R.id.c_btn, PendingIntent.getBroadcast(c, 9201, new Intent(c, CoverWork.class).setAction(ACTION).putExtra("act", k.act), flags));
        Bundle here = ActivityOptions.makeBasic().setLaunchDisplayId(COVER).toBundle(); // 접은 채로 커버에서 바로 열리게
        v.setOnClickPendingIntent(R.id.c_say, PendingIntent.getActivity(c, 9203, new Intent(c, CoverSayActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags, here));
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.c_root, PendingIntent.getActivity(c, 9202, open, flags, here));
        return v;
    }

    /** 단추를 눌렀을 때 보여 줄 말. 찍었으면 빈 글자 */
    static String press(Context c, String act, boolean locked, long now) {
        if (locked) return "잠금을 풀고 눌러 주세요";
        if ("clock-out".equals(act) && now - asked >= 5000) { asked = now; return "한 번 더 누르면 퇴근해요"; }
        asked = -9999;
        return "ok".equals(WorkWidget.clock(c, act)) ? "" : "업무일지를 열어 주세요";
    }

    @Override
    public void onReceive(Context context, Intent in) {
        super.onReceive(context, in);
        if (!ACTION.equals(in.getAction())) return;
        Context c = context.getApplicationContext();
        String said = press(c, in.getStringExtra("act"), c.getSystemService(KeyguardManager.class).isDeviceLocked(), SystemClock.elapsedRealtime());
        note = said;
        refresh(c);
        if (said.isEmpty()) return;
        PendingResult wait = goAsync();
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (note.equals(said)) { note = ""; refresh(c); }
            if (wait != null) wait.finish();
        }, 5000);
    }
}
