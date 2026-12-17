package com.bluetheme.worklog;

import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

/** 웹 화면(native.js)과 플렉스 알림 읽기 연결 */
@CapacitorPlugin(name = "FlexBridge")
public class FlexBridgePlugin extends Plugin {

    @Override
    public void load() {
        FlexStore.plugin = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (FlexStore.plugin == this) FlexStore.plugin = null;
    }

    void emit(JSONObject ev) {
        try { notifyListeners("flexEvent", JSObject.fromJSONObject(ev)); } catch (Exception ignored) {}
    }

    /** 알림 접근이 켜져 있는지 */
    @PluginMethod
    public void isEnabled(PluginCall call) {
        boolean on = NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("enabled", on);
        call.resolve(r);
    }

    /** 알림 접근 설정 화면 열기 (안드로이드 11 이상은 이 앱 항목으로 바로) */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i;
        if (Build.VERSION.SDK_INT >= 30) {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            i.putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, new ComponentName(getContext(), FlexListener.class).flattenToString());
        } else {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
        } catch (Exception e) {
            Intent all = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            all.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(all);
        }
        call.resolve();
    }

    /** 앱 정보 화면 ('제한된 설정 허용', 배터리 '제한 없음') */
    @PluginMethod
    public void openAppInfo(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** 아직 업무일지에 반영 안 된 출퇴근 */
    @PluginMethod
    public void pull(PluginCall call) {
        JSObject r = new JSObject();
        r.put("events", toJS(FlexStore.queue(getContext())));
        call.resolve(r);
    }

    /** 반영한 것 지우기 { ids: [...] } */
    @PluginMethod
    public void ack(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids != null) FlexStore.ack(getContext(), ids);
        call.resolve();
    }

    /** 최근 읽은 알림 (설정 화면 확인용) */
    @PluginMethod
    public void log(PluginCall call) {
        JSObject r = new JSObject();
        r.put("events", toJS(FlexStore.log(getContext())));
        call.resolve(r);
    }

    private static JSArray toJS(JSONArray a) {
        JSArray out = new JSArray();
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            try { out.put(JSObject.fromJSONObject(o)); } catch (Exception ignored) {}
        }
        return out;
    }
}
