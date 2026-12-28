package com.bluetheme.worklog;

import android.content.ContentProviderClient;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ProviderInfo;
import android.os.Bundle;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** 웹 화면(native.js)과 샬레 로비가 보낸 일지 보관함(LobbyInbox) 연결 */
@CapacitorPlugin(name = "Lobby")
public class LobbyPlugin extends Plugin {

    private static final String BRAIN = LobbyInbox.LOBBY + ".brain";
    private final ExecutorService work = Executors.newCachedThreadPool();
    private volatile int asking = -1;

    @Override
    public void load() { LobbyInbox.plugin = this; }

    @Override
    protected void handleOnDestroy() { if (LobbyInbox.plugin == this) LobbyInbox.plugin = null; aiHalt(); work.shutdown(); }

    void emit() { notifyListeners("lobbyAdd", new JSObject()); }

    @PluginMethod
    public void pull(PluginCall call) {
        JSONArray q = LobbyInbox.queue(getContext());
        JSArray out = new JSArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o == null) continue;
            try { out.put(JSObject.fromJSONObject(o)); } catch (Exception ignored) {}
        }
        call.resolve(new JSObject().put("events", out));
    }

    /** { ids: [...] } 일지에 넣은 것은 보관함에서 지움 */
    @PluginMethod
    public void ack(PluginCall call) {
        LobbyInbox.remove(getContext(), call.getArray("ids", new JSArray()));
        call.resolve();
    }

    /** 로비에서 물은 말을 한 번만 꺼냄. 5분이 지난 것은 버림 */
    @PluginMethod
    public void question(PluginCall call) {
        SharedPreferences p = LobbyInbox.prefs(getContext());
        String q = p.getString("ask", "");
        boolean fresh = Math.abs(System.currentTimeMillis() - p.getLong("askAt", 0)) < 5 * 60 * 1000L;
        if (!q.isEmpty()) p.edit().remove("ask").remove("askAt").commit();
        call.resolve(new JSObject().put("text", fresh ? q : ""));
    }

    /* ---------- 샬레 로비의 AI에게 묻기 (BrainDoor). 휴대폰 안에서만 오감 ---------- */

    /** 진짜 샬레 로비일 때만 연결. 이 연결을 쥐고 있는 동안 로비가 꺼지지 않음 */
    private ContentProviderClient brain() {
        Context c = getContext();
        ProviderInfo i = c.getPackageManager().resolveContentProvider(BRAIN, 0);
        if (i == null || !LobbyInbox.LOBBY.equals(i.packageName) || !LobbyInbox.realLobby(c)) return null;
        return c.getContentResolver().acquireContentProviderClient(BRAIN);
    }

    /** → { state: ready · none(AI를 안 받음) · old(예전 로비) · noapp · refused · failed, on } */
    @PluginMethod
    public void aiStatus(PluginCall call) {
        work.execute(() -> {
            JSObject o = new JSObject();
            boolean has = getContext().getPackageManager().getLaunchIntentForPackage(LobbyInbox.LOBBY) != null;
            try (ContentProviderClient b = has ? brain() : null) {
                Bundle r = b == null ? null : b.call("status", null, null);
                o.put("state", !has ? "noapp" : b == null ? "old" : r == null ? "failed" : r.getString("state", "failed")).put("on", r != null && r.getBoolean("on")).put("who", r == null ? "" : r.getString("who", ""));
            } catch (Exception e) { o.put("state", "failed"); }
            call.resolve(o);
        });
    }

    /** { system, text, max } → 'lobbyAi' 이벤트로 지금까지의 글을 보내고, 끝나면 { state: done · stopped · failed …, text } */
    @PluginMethod
    public void aiAsk(PluginCall call) {
        work.execute(() -> {
            String state = "failed", text = "";
            try (ContentProviderClient b = brain()) {
                if (b == null) { call.resolve(new JSObject().put("state", "old").put("text", "")); return; }
                Bundle in = new Bundle();
                in.putString("system", call.getString("system", ""));
                in.putString("text", call.getString("text", ""));
                in.putInt("max", call.getInt("max", 400));
                Bundle r = b.call("ask", null, in);
                int id = r == null ? 0 : r.getInt("id", 0);
                if (id == 0) state = r == null ? "failed" : r.getString("state", "failed");
                else {
                    asking = id;
                    String was = "";
                    long since = System.currentTimeMillis(); // 5분 동안 아무 변화가 없으면 그만둠
                    while (true) {
                        r = b.call("read", String.valueOf(id), null);
                        if (r == null) break;
                        state = r.getString("state", "failed");
                        text = r.getString("text", "");
                        if (!was.equals(state + text)) { was = state + text; since = System.currentTimeMillis(); notifyListeners("lobbyAi", new JSObject().put("state", state).put("text", text)); }
                        if (!state.equals("wait") && !state.equals("open") && !state.equals("say")) break;
                        if (System.currentTimeMillis() - since > 300000L) { b.call("stop", String.valueOf(id), null); state = "failed"; break; }
                        Thread.sleep(150);
                    }
                }
            } catch (Exception e) { state = "failed"; } finally { asking = -1; }
            call.resolve(new JSObject().put("state", state).put("text", text));
        });
    }

    private void aiHalt() {
        int id = asking;
        if (id < 0) return;
        work.execute(() -> { try (ContentProviderClient b = brain()) { if (b != null) b.call("stop", String.valueOf(id), null); } catch (Exception ignored) { } });
    }

    @PluginMethod
    public void aiStop(PluginCall call) { aiHalt(); call.resolve(); }

    /** 로비 앱 열기 (AI를 받으러 갈 때) */
    @PluginMethod
    public void openLobby(PluginCall call) {
        android.content.Intent i = getContext().getPackageManager().getLaunchIntentForPackage(LobbyInbox.LOBBY);
        if (i == null) { call.reject("no app"); return; }
        getContext().startActivity(i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }
}
