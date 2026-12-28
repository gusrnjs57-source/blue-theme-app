package com.bluetheme.worklog;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 플렉스 출퇴근 알림을 읽은 기록을 휴대폰에 보관.
 * - queue: 아직 업무일지(웹 화면)에 반영 안 된 출퇴근 (앱을 열면 가져가서 기록하고 지움)
 * - log: 최근 읽은 알림 15개 (플렉스가 아니라서 무시한 것도 같이, 설정 화면 확인용)
 */
public final class FlexStore {
    private static final String PREFS = "flex_events";
    private static final String CHANNEL = "flex_clock";
    static FlexBridgePlugin plugin; // 앱이 켜져 있으면 바로 알려 줌

    private FlexStore() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONArray arr(SharedPreferences p, String key) {
        try { return new JSONArray(p.getString(key, "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    /** 알림 하나 기록. 같은 알림(앱·시각·종류)을 두 번 받으면 무시 */
    static synchronized void add(Context c, String act, long t, String pkg, String label, boolean isFlex, String text) {
        SharedPreferences p = prefs(c);
        String id = pkg + "|" + t + "|" + act;
        JSONArray seen = arr(p, "seen");
        for (int i = 0; i < seen.length(); i++) if (id.equals(seen.optString(i))) return;
        JSONArray seen2 = new JSONArray();
        for (int i = Math.max(0, seen.length() - 99); i < seen.length(); i++) seen2.put(seen.optString(i));
        seen2.put(id);

        JSONObject ev = new JSONObject();
        try {
            ev.put("id", id);
            ev.put("act", act);
            ev.put("t", t);
            ev.put("pkg", pkg);
            ev.put("app", label);
            ev.put("flex", isFlex);
            ev.put("text", text.length() > 80 ? text.substring(0, 80) : text);
            ev.put("at", System.currentTimeMillis());
        } catch (Exception ignored) {}

        JSONArray log = arr(p, "log");
        JSONArray log2 = new JSONArray();
        log2.put(ev);
        for (int i = 0; i < log.length() && i < 14; i++) log2.put(log.opt(i));

        SharedPreferences.Editor ed = p.edit().putString("seen", seen2.toString()).putString("log", log2.toString());
        boolean other = "other".equals(act);
        if (isFlex && !other) {
            JSONArray q = arr(p, "queue");
            q.put(ev);
            ed.putString("queue", q.toString());
        }
        ed.apply();

        if (isFlex && !other) {
            notifyDone(c, act, t);
            HomeDoor.changed(c);
            FlexBridgePlugin pl = plugin;
            if (pl != null) pl.emit(ev);
        }
    }

    static synchronized JSONArray queue(Context c) { return arr(prefs(c), "queue"); }

    static synchronized JSONArray log(Context c) { return arr(prefs(c), "log"); }

    /** 업무일지에 반영한 것들을 지움 */
    static synchronized void ack(Context c, JSONArray ids) {
        SharedPreferences p = prefs(c);
        JSONArray q = arr(p, "queue");
        JSONArray rest = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject ev = q.optJSONObject(i);
            if (ev == null) continue;
            boolean done = false;
            for (int j = 0; j < ids.length(); j++) if (ev.optString("id").equals(ids.optString(j))) { done = true; break; }
            if (!done) rest.put(ev);
        }
        p.edit().putString("queue", rest.toString()).apply();
    }

    /** "✅ 09:02 출근 기록했어요" 휴대폰 알림 */
    private static void notifyDone(Context c, String act, long t) {
        try {
            NotificationManagerCompat nm = NotificationManagerCompat.from(c);
            if (!nm.areNotificationsEnabled()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationManager sys = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
                if (sys != null && sys.getNotificationChannel(CHANNEL) == null) {
                    NotificationChannel ch = new NotificationChannel(CHANNEL, "플렉스 자동 출퇴근", NotificationManager.IMPORTANCE_DEFAULT);
                    ch.setDescription("플렉스 알림을 읽어 출퇴근을 기록했을 때 알려 드려요");
                    sys.createNotificationChannel(ch);
                }
            }
            String hm = new SimpleDateFormat("HH:mm", Locale.KOREA).format(new Date(t));
            boolean in = "clock-in".equals(act);
            Intent open = new Intent(c, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(c, 7001, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setColor(0xFF3B9CFF)
                .setContentTitle(in ? "⏰ " + hm + " 출근 기록했어요" : "👏 " + hm + " 퇴근 기록했어요")
                .setContentText("플렉스 알림을 읽었어요 · 업무일지를 열면 반영돼요")
                .setContentIntent(pi)
                .setAutoCancel(true);
            nm.notify(in ? 7101 : 7102, b.build());
        } catch (SecurityException ignored) {
            // 알림 권한이 없으면 조용히 넘어감 (기록은 그대로 보관)
        }
    }
}
