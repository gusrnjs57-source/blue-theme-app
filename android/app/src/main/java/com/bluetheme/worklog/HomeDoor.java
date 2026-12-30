package com.bluetheme.worklog;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * '싯딤의 상자' 홈 앱에 오늘의 근무 상태와 할 일 제목만 보여 주는 문. 휴대폰 안에서만 오감.
 * - 사용자가 HomeAllowActivity에서 [보여 주기]를 누른 앱(이름 + 서명)만 받아 줌. 서명이 바뀌면 다시 물어봄
 * - 일지 내용, 현장, 거래처, 위치는 건네지 않음
 * - 홈에서 찍은 출퇴근은 위젯과 같은 길(WorkWidget)로, 끝낸 할 일은 로비와 같은 길(LobbyInbox)로 들어감
 */
public class HomeDoor extends ContentProvider {

    static final String HOME = "com.schale.mobile";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("home_door", Context.MODE_PRIVATE); }

    /** 휴대폰에 깔린 홈 앱의 서명. 없으면 빈 글자 */
    static String certOf(Context c) {
        try {
            PackageManager pm = c.getPackageManager();
            Signature[] all;
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo p = pm.getPackageInfo(HOME, PackageManager.GET_SIGNING_CERTIFICATES);
                if (p.signingInfo == null || p.signingInfo.hasMultipleSigners()) return "";
                all = p.signingInfo.getApkContentsSigners();
            } else {
                all = pm.getPackageInfo(HOME, PackageManager.GET_SIGNATURES).signatures;
            }
            if (all == null || all.length != 1) return "";
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(all[0].toByteArray())) s.append(String.format("%02x", b));
            return s.toString();
        } catch (Exception e) {
            return "";
        }
    }

    static boolean allowed(Context c) {
        String cert = certOf(c);
        return !cert.isEmpty() && cert.equals(prefs(c).getString("cert", ""));
    }

    static void allow(Context c, boolean yes) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (yes) e.putString("cert", certOf(c)); else e.remove("cert");
        e.commit();
        changed(c);
    }

    /** 홈에 '바뀌었어요'라고만 알림. 내용은 홈이 다시 물어볼 때 확인하고 건넴 */
    static void changed(Context c) {
        try { CoverWork.refresh(c); } catch (Exception ignored) {} // 커버 화면 위젯도 같은 내용을 보여 줌
        try { c.getContentResolver().notifyChange(Uri.parse("content://" + c.getPackageName() + ".home/day"), null); } catch (Exception ignored) {}
    }

    @Override
    public Bundle call(String method, String arg, Bundle in) {
        Bundle out = new Bundle();
        Context c = getContext();
        if (!HOME.equals(getCallingPackage())) { out.putString("result", "refused"); return out; }
        if (!allowed(c)) { out.putString("result", "ask"); return out; }
        String result = "bad";
        if ("day".equals(method)) {
            result = "ok";
        } else if ("clock".equals(method)) {
            result = WorkWidget.clock(c, arg);
        } else if ("done".equals(method) && in != null) {
            String id = in.getString("id"), text = in.getString("text"), day = WorkWidget.today();
            // 오늘 할 일에 있는 줄만 받음
            JSONObject ev = has(day(c), text) ? LobbyInbox.clean(id, day, day, text, "") : null;
            if (ev != null) {
                try { ev.put("src", "home"); } catch (Exception ignored) {}
                result = LobbyInbox.add(c, ev);
                if ("ok".equals(result)) told(c);
            }
        } else if ("undo".equals(method) && arg != null) {
            result = LobbyInbox.remove(c, new JSONArray().put(arg)) ? "ok" : "gone";
            told(c);
        } else if ("ask".equals(method) && arg != null && !arg.trim().isEmpty() && arg.length() <= 300) {
            // 홈에서 말한 것. 답과 [적기]는 업무일지 화면에서
            result = LobbyInbox.prefs(c).edit().putString("ask", arg).putLong("askAt", System.currentTimeMillis()).commit() ? "ok" : "failed";
            LobbyPlugin p = LobbyInbox.plugin;
            if ("ok".equals(result) && p != null) p.emit();
        }
        out.putString("result", result);
        if ("ok".equals(result)) out.putString("day", day(c).toString());
        return out;
    }

    private static void told(Context c) {
        LobbyPlugin p = LobbyInbox.plugin;
        if (p != null) p.emit();
        changed(c);
    }

    private static boolean has(JSONObject day, String text) {
        JSONArray all = day.optJSONArray("missions");
        for (int i = 0; text != null && all != null && i < all.length(); i++) if (text.equals(all.optJSONObject(i).optString("text"))) return true;
        return false;
    }

    /**
     * 오늘의 모습. 업무일지를 마지막으로 연 뒤에 날이 바뀌었으면 그때 받아 둔 앞날(next)로 만듦.
     * { date, state, start, end, off, ot, cap, brkAt, brk, missions: [{ text, done, id }], info: [], letter }
     */
    static JSONObject day(Context c) {
        JSONObject d = WorkWidget.data(c), h = d.optJSONObject("home"), out = new JSONObject();
        String today = WorkWidget.today();
        try {
            out.put("date", today).put("state", "none").put("start", "").put("end", "").put("off", "").put("ot", false)
                .put("cap", 480).put("brkAt", 720).put("brk", 60).put("missions", new JSONArray()).put("info", new JSONArray()).put("letter", false);
            if (h != null) {
                boolean same = today.equals(h.optString("date"));
                for (String k : new String[] { "cap", "brkAt", "brk" }) out.put(k, h.optInt(k, out.optInt(k)));
                if (same) for (String k : new String[] { "off", "ot", "missions", "info", "letter" }) { if (h.has(k)) out.put(k, h.get(k)); }
                else {
                    JSONObject next = h.optJSONObject("next");
                    if (next != null) {
                        out.put("missions", next.optJSONArray("missions") == null ? new JSONArray() : next.getJSONArray("missions"));
                        JSONObject off = next.optJSONObject("off");
                        if (off != null) out.put("off", off.optString(today, ""));
                    }
                }
            }
            if ("".equals(out.optString("off")) && (h == null || !today.equals(h.optString("date")))) {
                int w = Calendar.getInstance().get(Calendar.DAY_OF_WEEK);
                if (w == Calendar.SATURDAY || w == Calendar.SUNDAY) out.put("off", "주말");
            }
            if (today.equals(d.optString("date"))) out.put("state", d.optString("state", "none")).put("start", d.optString("start", "")).put("end", d.optString("end", ""));
            // 아직 업무일지에 들어가지 않은 플렉스 출퇴근
            JSONArray flex = FlexStore.queue(c);
            for (int i = 0; i < flex.length(); i++) {
                JSONObject ev = flex.optJSONObject(i);
                if (ev == null || !today.equals(new SimpleDateFormat("yyyy-MM-dd", Locale.KOREA).format(new Date(ev.optLong("t"))))) continue;
                String hm = WorkWidget.hm(ev.optLong("t"));
                if ("clock-in".equals(ev.optString("act"))) { if (out.optString("start").isEmpty()) out.put("start", hm).put("state", "working"); }
                else if ("clock-out".equals(ev.optString("act")) && !out.optString("start").isEmpty() && "working".equals(out.optString("state"))) out.put("end", hm).put("state", "done");
            }
            // 홈에서 끝냈지만 아직 일지에 들어가지 않은 할 일
            JSONArray wait = LobbyInbox.queue(c), all = new JSONArray(out.optJSONArray("missions").toString());
            for (int i = 0; i < all.length(); i++) for (int j = 0; j < wait.length(); j++) {
                JSONObject w = wait.optJSONObject(j);
                if (w != null && today.equals(w.optString("date")) && "home".equals(w.optString("src")) && w.optString("done").equals(all.getJSONObject(i).optString("text"))) all.getJSONObject(i).put("done", true).put("id", w.optString("id"));
            }
            out.put("missions", all);
        } catch (Exception ignored) {}
        return out;
    }

    // 나머지 통로는 모두 막아 둠
    @Override public boolean onCreate() { return true; }
    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri u) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
