package com.bluetheme.worklog;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 현장 도착 알림 (앱이 꺼져 있어도).
 * - 웹 화면이 위치를 저장한 현장 목록을 넘겨주면(fences) 안드로이드 지오펜스로 등록
 * - 현장 반경에 들어가면 FenceReceiver → 방문 대기열(queue)에 넣고 "📍 ○○ 도착" 알림 (방문 기록 버튼)
 * - 앱을 열면 대기열을 가져가서 일지에 방문 기록 / 홈에 "현장에 계시네요" 표시
 */
public final class SiteFence {
    private static final String PREFS = "site_fence";
    private static final String CHANNEL = "site_arrival";
    static final String ACTION_VISIT = "com.bluetheme.worklog.VISIT_CONFIRM";

    private SiteFence() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static JSONArray arr(Context c, String key) {
        try { return new JSONArray(prefs(c).getString(key, "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static boolean hasFine(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean hasBackground(Context c) {
        if (Build.VERSION.SDK_INT < 29) return hasFine(c);
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static PendingIntent fenceIntent(Context c) {
        Intent i = new Intent(c, FenceReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        return PendingIntent.getBroadcast(c, 8001, i, flags);
    }

    /** 현장 목록 저장 + 지오펜스 다시 등록. 등록한 개수 (권한 없으면 -1) */
    static int setFences(Context c, JSONArray fences) {
        prefs(c).edit().putString("fences", fences.toString()).apply();
        return register(c);
    }

    @SuppressLint("MissingPermission")
    static int register(Context c) {
        GeofencingClient client = LocationServices.getGeofencingClient(c);
        PendingIntent pi = fenceIntent(c);
        try { client.removeGeofences(pi); } catch (Exception ignored) {}
        JSONArray fences = arr(c, "fences");
        if (fences.length() == 0) return 0;
        if (!hasFine(c)) return -1;
        List<Geofence> list = new ArrayList<>();
        for (int i = 0; i < fences.length() && list.size() < 90; i++) {
            JSONObject f = fences.optJSONObject(i);
            if (f == null) continue;
            list.add(new Geofence.Builder()
                .setRequestId(f.optString("key"))
                .setCircularRegion(f.optDouble("lat"), f.optDouble("lng"), (float) f.optDouble("r", 200))
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER)
                .setNotificationResponsiveness(120000)
                .build());
        }
        if (list.isEmpty()) return 0;
        GeofencingRequest req = new GeofencingRequest.Builder().setInitialTrigger(0).addGeofences(list).build();
        try {
            client.addGeofences(req, pi);
        } catch (SecurityException e) {
            return -1;
        }
        return list.size();
    }

    static String nameOf(Context c, String key) {
        JSONArray fences = arr(c, "fences");
        for (int i = 0; i < fences.length(); i++) {
            JSONObject f = fences.optJSONObject(i);
            if (f != null && key.equals(f.optString("key"))) return f.optString("name", key);
        }
        return key;
    }

    /** 현장에 들어감 → 하루에 한 현장 한 번만 */
    static synchronized void arrived(Context c, String key) {
        long now = System.currentTimeMillis();
        String day = new SimpleDateFormat("yyyy-MM-dd", Locale.KOREA).format(new Date(now));
        String id = key + "|" + day;
        JSONArray q = arr(c, "queue");
        for (int i = 0; i < q.length(); i++) {
            JSONObject v = q.optJSONObject(i);
            if (v != null && id.equals(v.optString("id"))) return;
        }
        String seen = prefs(c).getString("seen", "");
        if (seen.contains("[" + id + "]")) return;
        String name = nameOf(c, key);
        JSONObject v = new JSONObject();
        try {
            v.put("id", id);
            v.put("key", key);
            v.put("name", name);
            v.put("t", now);
            v.put("confirmed", false);
        } catch (Exception ignored) {}
        q.put(v);
        String seen2 = (seen + "[" + id + "]");
        if (seen2.length() > 4000) seen2 = seen2.substring(seen2.length() - 4000);
        prefs(c).edit().putString("queue", q.toString()).putString("seen", seen2).apply();
        notifyArrived(c, id, name, now);
    }

    /** 알림의 '방문 기록' 버튼 */
    static synchronized void confirm(Context c, String id) {
        JSONArray q = arr(c, "queue");
        for (int i = 0; i < q.length(); i++) {
            JSONObject v = q.optJSONObject(i);
            if (v != null && id.equals(v.optString("id"))) {
                try { v.put("confirmed", true); } catch (Exception ignored) {}
            }
        }
        prefs(c).edit().putString("queue", q.toString()).apply();
        try {
            NotificationManagerCompat.from(c).cancel(id.hashCode());
            android.widget.Toast.makeText(c, "📒 방문 기록했어요 · 업무일지를 열면 들어가요", android.widget.Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {}
    }

    static synchronized void ack(Context c, JSONArray ids) {
        JSONArray q = arr(c, "queue");
        JSONArray rest = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject v = q.optJSONObject(i);
            if (v == null) continue;
            boolean done = false;
            for (int j = 0; j < ids.length(); j++) if (v.optString("id").equals(ids.optString(j))) { done = true; break; }
            if (!done) rest.put(v);
        }
        prefs(c).edit().putString("queue", rest.toString()).apply();
    }

    private static void notifyArrived(Context c, String id, String name, long t) {
        try {
            NotificationManagerCompat nm = NotificationManagerCompat.from(c);
            if (!nm.areNotificationsEnabled()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationManager sys = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
                if (sys != null && sys.getNotificationChannel(CHANNEL) == null) {
                    NotificationChannel ch = new NotificationChannel(CHANNEL, "현장 도착", NotificationManager.IMPORTANCE_DEFAULT);
                    ch.setDescription("위치를 저장한 현장에 들어가면 알려 드려요");
                    sys.createNotificationChannel(ch);
                }
            }
            String hm = new SimpleDateFormat("HH:mm", Locale.KOREA).format(new Date(t));
            Intent open = new Intent(c, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pOpen = PendingIntent.getActivity(c, 8100, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Intent yes = new Intent(c, VisitActionReceiver.class).setAction(ACTION_VISIT).putExtra("id", id);
            PendingIntent pYes = PendingIntent.getBroadcast(c, id.hashCode(), yes, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setColor(0xFF3B9CFF)
                .setContentTitle("📍 " + name + " 도착 (" + hm + ")")
                .setContentText("오늘 일지에 방문 기록할까요?")
                .setContentIntent(pOpen)
                .addAction(0, "✅ 방문 기록", pYes)
                .setAutoCancel(true);
            nm.notify(id.hashCode(), b.build());
        } catch (SecurityException ignored) {}
    }
}
