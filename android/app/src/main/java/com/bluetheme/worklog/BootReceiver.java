package com.bluetheme.worklog;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 휴대폰을 껐다 켜면 지오펜스가 지워져서 다시 등록 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try { SiteFence.register(context.getApplicationContext()); } catch (Exception ignored) {}
        try { WorkWidget.refreshAll(context.getApplicationContext()); } catch (Exception ignored) {}
    }
}
