package com.bluetheme.worklog;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;
import java.util.List;

/** 안드로이드가 "현장 반경에 들어감"을 알려 줄 때 */
public class FenceReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            GeofencingEvent ev = GeofencingEvent.fromIntent(intent);
            if (ev == null || ev.hasError() || ev.getGeofenceTransition() != Geofence.GEOFENCE_TRANSITION_ENTER) return;
            List<Geofence> list = ev.getTriggeringGeofences();
            if (list == null) return;
            for (Geofence g : list) SiteFence.arrived(context.getApplicationContext(), g.getRequestId());
        } catch (Exception ignored) {}
    }
}
