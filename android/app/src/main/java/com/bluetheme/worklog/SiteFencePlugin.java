package com.bluetheme.worklog;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

/** 웹 화면(native.js)과 현장 도착 알림 연결 */
@CapacitorPlugin(name = "SiteFence")
public class SiteFencePlugin extends Plugin {

    /** { fences: [{ key, name, lat, lng, r }] } → 등록한 개수 */
    @PluginMethod
    public void setFences(PluginCall call) {
        JSArray f = call.getArray("fences", new JSArray());
        int n = SiteFence.setFences(getContext(), f);
        JSObject r = new JSObject();
        r.put("registered", n);
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("fine", SiteFence.hasFine(getContext()));
        r.put("background", SiteFence.hasBackground(getContext()));
        r.put("fences", SiteFence.arr(getContext(), "fences").length());
        call.resolve(r);
    }

    /** 앱 정보 화면 (권한 › 위치 › 항상 허용) */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void pull(PluginCall call) {
        JSONArray q = SiteFence.arr(getContext(), "queue");
        JSArray out = new JSArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o == null) continue;
            try { out.put(JSObject.fromJSONObject(o)); } catch (Exception ignored) {}
        }
        JSObject r = new JSObject();
        r.put("visits", out);
        call.resolve(r);
    }

    @PluginMethod
    public void ack(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids != null) SiteFence.ack(getContext(), ids);
        call.resolve();
    }
}
