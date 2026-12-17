package com.bluetheme.worklog;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import android.widget.Toast;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 홈 화면 위젯: 오늘 출퇴근 + 출근/퇴근 버튼.
 * - 보여 줄 글자는 웹 화면이 넘겨줌(WidgetPlugin.update) → data
 * - 위젯 버튼으로 찍은 출퇴근은 queue에 보관 → 앱을 열면 기록하고 지움
 * - 퇴근은 실수로 눌리지 않게 "한 번 더 눌러 퇴근" (5초 안에 두 번)
 */
public class WorkWidget extends AppWidgetProvider {
    static final String PREFS = "work_widget";
    static final String ACTION_CLOCK = "com.bluetheme.worklog.WIDGET_CLOCK";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static JSONObject data(Context c) {
        try { return new JSONObject(prefs(c).getString("data", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static JSONArray queue(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static String today() { return new SimpleDateFormat("yyyy-MM-dd", Locale.KOREA).format(new Date()); }

    static String hm(long t) { return new SimpleDateFormat("HH:mm", Locale.KOREA).format(new Date(t)); }

    static String dateKo() { return new SimpleDateFormat("M월 d일 (E)", Locale.KOREA).format(new Date()); }

    /** 오늘 기준 상태 (넘겨받은 글자가 어제 것이면 '출근 전') */
    static String stateOf(JSONObject d) {
        if (!today().equals(d.optString("date"))) return "none";
        return d.optString("state", "none");
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, views(context));
    }

    static void refreshAll(Context c) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(c);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(c, WorkWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews v = views(c);
        for (int id : ids) mgr.updateAppWidget(id, v);
    }

    static RemoteViews views(Context c) {
        JSONObject d = data(c);
        String st = stateOf(d);
        boolean fresh = today().equals(d.optString("date"));
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_work);
        v.setTextViewText(R.id.w_title, "오늘 · " + dateKo());
        v.setTextViewText(R.id.w_main, fresh ? d.optString("main", "출근 전") : "출근 전");
        v.setTextViewText(R.id.w_sub, fresh ? d.optString("sub", "") : "");
        v.setTextViewText(R.id.w_week, fresh ? d.optString("week", "") : "앱을 열면 이번 주 근무가 보여요");
        boolean confirming = prefs(c).getLong("confirmUntil", 0) > System.currentTimeMillis();
        String btn;
        if ("working".equals(st)) btn = confirming ? "한 번 더 눌러 퇴근" : "퇴근";
        else if ("none".equals(st) || "leave".equals(st)) btn = "출근";
        else btn = "열기";
        v.setTextViewText(R.id.w_btn, btn);

        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pOpen = PendingIntent.getActivity(c, 9100, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_root, pOpen);
        Intent clock = new Intent(c, WorkWidget.class).setAction(ACTION_CLOCK);
        PendingIntent pClock = PendingIntent.getBroadcast(c, 9101, clock, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_btn, "열기".equals(btn) ? pOpen : pClock);
        return v;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (!ACTION_CLOCK.equals(intent.getAction())) return;
        Context c = context.getApplicationContext();
        JSONObject d = data(c);
        String st = stateOf(d);
        long now = System.currentTimeMillis();
        String t = hm(now);
        try {
            if ("none".equals(st) || "leave".equals(st)) {
                add(c, "clock-in", now);
                JSONObject nd = new JSONObject();
                nd.put("date", today());
                nd.put("state", "working");
                nd.put("main", t + " 출근 · 근무 중");
                nd.put("sub", "앱을 열면 출퇴근에 들어가요");
                nd.put("week", d.optString("week", ""));
                prefs(c).edit().putString("data", nd.toString()).apply();
                Toast.makeText(c, "⏰ " + t + " 출근 기록", Toast.LENGTH_SHORT).show();
            } else if ("working".equals(st)) {
                if (prefs(c).getLong("confirmUntil", 0) < now) {
                    prefs(c).edit().putLong("confirmUntil", now + 5000).apply();
                    Toast.makeText(c, "퇴근하려면 5초 안에 한 번 더 눌러 주세요", Toast.LENGTH_SHORT).show();
                } else {
                    prefs(c).edit().putLong("confirmUntil", 0).apply();
                    add(c, "clock-out", now);
                    d.put("state", "done");
                    d.put("main", (d.optString("start", "").isEmpty() ? "" : d.optString("start") + " ~ ") + t + " 퇴근");
                    d.put("sub", "수고했어요! 앱을 열면 출퇴근에 들어가요");
                    prefs(c).edit().putString("data", d.toString()).apply();
                    Toast.makeText(c, "👏 " + t + " 퇴근 기록 · 수고했어요", Toast.LENGTH_SHORT).show();
                }
            }
        } catch (Exception ignored) {}
        refreshAll(c);
    }

    static synchronized void add(Context c, String act, long t) {
        JSONArray q = queue(c);
        JSONObject ev = new JSONObject();
        try {
            ev.put("id", "w|" + t + "|" + act);
            ev.put("act", act);
            ev.put("t", t);
        } catch (Exception ignored) {}
        q.put(ev);
        prefs(c).edit().putString("queue", q.toString()).apply();
    }

    static synchronized void ack(Context c, JSONArray ids) {
        JSONArray q = queue(c);
        JSONArray rest = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject ev = q.optJSONObject(i);
            if (ev == null) continue;
            boolean done = false;
            for (int j = 0; j < ids.length(); j++) if (ev.optString("id").equals(ids.optString(j))) { done = true; break; }
            if (!done) rest.put(ev);
        }
        prefs(c).edit().putString("queue", rest.toString()).apply();
    }
}
