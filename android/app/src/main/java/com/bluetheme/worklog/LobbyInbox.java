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
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 샬레 로비 앱이 보낸 일지 줄을 받아 휴대폰에 보관. 업무일지를 열 때 native.js(lobbyPull)가 가져와 일지에 덧붙임.
 * 이름과 서명이 모두 샬레 로비인 앱만 받아 줌. 일지 내용을 밖으로 내보내는 기능은 없음.
 */
public class LobbyInbox extends ContentProvider {

    static final String LOBBY = "com.schale.lobby";
    static final String LOBBY_CERT = "77f495a800444a27e6df0e95c09f9250727ebbba5ebedbbfde4c44583c54e90d";
    static final int MAX = 300;
    static LobbyPlugin plugin;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("lobby", Context.MODE_PRIVATE); }

    static synchronized JSONArray queue(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    /** ids에 든 것을 보관함에서 뺌. 하나라도 뺐으면 true */
    static synchronized boolean remove(Context c, JSONArray ids) {
        JSONArray q = queue(c), rest = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o == null) continue;
            boolean hit = false;
            for (int j = 0; j < ids.length(); j++) if (o.optString("id").equals(ids.optString(j))) { hit = true; break; }
            if (!hit) rest.put(o);
        }
        return prefs(c).edit().putString("queue", rest.toString()).commit() && rest.length() < q.length();
    }

    /** 보관. 이미 있는 id면 그대로 둠. 결과: ok · full · failed */
    static synchronized String add(Context c, JSONObject ev) {
        JSONArray q = queue(c);
        for (int i = 0; i < q.length(); i++) if (q.optJSONObject(i) != null && q.optJSONObject(i).optString("id").equals(ev.optString("id"))) return "ok";
        if (q.length() >= MAX) return "full";
        q.put(ev);
        return prefs(c).edit().putString("queue", q.toString()).commit() ? "ok" : "failed";
    }

    /** 값이 맞는지 보고 정해진 칸만 옮겨 담음. 틀리면 null */
    static JSONObject clean(String id, String date, String planDate, String done, String plan) {
        if (id == null || !id.matches("[a-z0-9]{6,40}") || !day(date) || !day(planDate)) return null;
        done = done == null ? "" : done;
        plan = plan == null ? "" : plan;
        if (done.trim().isEmpty() && plan.trim().isEmpty() || done.length() > 4000 || plan.length() > 4000) return null;
        try {
            return new JSONObject().put("id", id).put("date", date).put("planDate", planDate).put("done", done).put("plan", plan).put("t", System.currentTimeMillis());
        } catch (Exception e) { return null; }
    }

    private static boolean day(String s) { return s != null && s.matches("20\\d\\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])"); }

    private boolean fromLobby() { return LOBBY.equals(getCallingPackage()) && realLobby(getContext()); }

    /** 휴대폰에 깔린 샬레 로비가 진짜인지 서명으로 확인 */
    static boolean realLobby(Context c) {
        try {
            PackageManager pm = c.getPackageManager();
            Signature[] all;
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo p = pm.getPackageInfo(LOBBY, PackageManager.GET_SIGNING_CERTIFICATES);
                if (p.signingInfo == null || p.signingInfo.hasMultipleSigners()) return false;
                all = p.signingInfo.getApkContentsSigners();
            } else {
                all = pm.getPackageInfo(LOBBY, PackageManager.GET_SIGNATURES).signatures;
            }
            if (all == null || all.length != 1) return false;
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(all[0].toByteArray())) s.append(String.format("%02x", b));
            return LOBBY_CERT.contentEquals(s);
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public Bundle call(String method, String arg, Bundle in) {
        Bundle out = new Bundle();
        if (!fromLobby()) { out.putString("result", "refused"); return out; }
        String result = "bad";
        if ("add".equals(method) && in != null) {
            JSONObject ev = clean(in.getString("id"), in.getString("date"), in.getString("planDate"), in.getString("done"), in.getString("plan"));
            if (ev != null) result = add(getContext(), ev);
            LobbyPlugin p = plugin;
            if ("ok".equals(result) && p != null) p.emit();
        } else if ("undo".equals(method) && arg != null) {
            result = remove(getContext(), new JSONArray().put(arg)) ? "ok" : "gone";
        } else if ("ask".equals(method) && arg != null && !arg.trim().isEmpty() && arg.length() <= 300) {
            // 로비에서 업무일지에 대해 물은 말. 답은 로비로 보내지 않고, 업무일지 화면에서 보여 줌
            result = prefs(getContext()).edit().putString("ask", arg).putLong("askAt", System.currentTimeMillis()).commit() ? "ok" : "failed";
            LobbyPlugin p = plugin;
            if ("ok".equals(result) && p != null) p.emit();
        }
        out.putString("result", result);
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
