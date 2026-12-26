package com.bluetheme.worklog;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

/** 웹 화면(native.js)과 샬레 로비가 보낸 일지 보관함(LobbyInbox) 연결 */
@CapacitorPlugin(name = "Lobby")
public class LobbyPlugin extends Plugin {

    @Override
    public void load() { LobbyInbox.plugin = this; }

    @Override
    protected void handleOnDestroy() { if (LobbyInbox.plugin == this) LobbyInbox.plugin = null; }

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
}
