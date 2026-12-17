package com.bluetheme.worklog;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 도착 알림의 '✅ 방문 기록' 버튼 */
public class VisitActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("id");
        if (id != null) SiteFence.confirm(context.getApplicationContext(), id);
    }
}
