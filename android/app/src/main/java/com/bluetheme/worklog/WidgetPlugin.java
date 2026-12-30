package com.bluetheme.worklog;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

/** 웹 화면(native.js)과 홈 화면 위젯 연결 */
@CapacitorPlugin(name = "WorkWidget")
public class WidgetPlugin extends Plugin {

    static volatile WidgetPlugin now;

    @Override
    public void load() { now = this; }

    @Override
    protected void handleOnDestroy() { if (now == this) now = null; }

    void emit() { notifyListeners("widgetClock", new JSObject()); }

    /** { data: { date, state, main, sub, week, start } } → 위젯 글자 바꾸기 */
    @PluginMethod
    public void update(PluginCall call) {
        JSObject d = call.getObject("data", new JSObject());
        WorkWidget.prefs(getContext()).edit().putString("data", d.toString()).putBoolean("coverTodo", d.optBoolean("coverTodo")).apply();
        WorkWidget.refreshAll(getContext());
        HomeDoor.changed(getContext());
        call.resolve();
    }

    /** 싯딤의 상자(홈 앱): { app: 깔려 있음, on: 연결됨 } */
    @PluginMethod
    public void homeState(PluginCall call) {
        call.resolve(new JSObject().put("app", !HomeDoor.certOf(getContext()).isEmpty()).put("on", HomeDoor.allowed(getContext())));
    }

    @PluginMethod
    public void homeCut(PluginCall call) { HomeDoor.allow(getContext(), false); call.resolve(); }

    /** 위젯 버튼으로 찍은 출퇴근 */
    @PluginMethod
    public void pull(PluginCall call) {
        JSONArray q = WorkWidget.queue(getContext());
        JSArray out = new JSArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o == null) continue;
            try { out.put(JSObject.fromJSONObject(o)); } catch (Exception ignored) {}
        }
        JSObject r = new JSObject();
        r.put("events", out);
        call.resolve(r);
    }

    @PluginMethod
    public void ack(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids != null) WorkWidget.ack(getContext(), ids);
        call.resolve();
    }

    /** 홈 화면에 위젯 추가 (지원하는 런처면 바로 추가 창이 뜸) */
    @PluginMethod
    public void pin(PluginCall call) {
        boolean ok = false;
        if (Build.VERSION.SDK_INT >= 26) {
            AppWidgetManager mgr = getContext().getSystemService(AppWidgetManager.class);
            if (mgr != null && mgr.isRequestPinAppWidgetSupported()) {
                ok = mgr.requestPinAppWidget(new ComponentName(getContext(), WorkWidget.class), null, null);
            }
        }
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }

    @PluginMethod
    public void count(PluginCall call) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(getContext());
        int[] ids = mgr.getAppWidgetIds(new ComponentName(getContext(), WorkWidget.class));
        JSObject r = new JSObject();
        r.put("count", ids == null ? 0 : ids.length);
        call.resolve(r);
    }
}
