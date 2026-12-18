package com.bluetheme.worklog;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * 휴대폰에 오는 알림 중 플렉스 출근·퇴근 알림만 골라서 FlexStore에 보관.
 * 앱이 꺼져 있어도 안드로이드가 이 서비스를 켜 둠 (설정 › 알림 접근에서 허용했을 때).
 * 알림 내용은 휴대폰 밖으로 보내지 않음.
 */
public class FlexListener extends NotificationListenerService {
    // 메신저·문자로 같은 문구를 받은 경우는 무시
    private static final String[] SKIP = { "kakao", "messaging", "mms", "sms", "whatsapp", "telegram", "line", "gm", "slack", "teams", "discord" };

    @Override
    public void onListenerConnected() {
        // 서비스가 다시 켜졌을 때(재부팅 등) 아직 남아 있는 알림도 한 번 확인
        try {
            StatusBarNotification[] list = getActiveNotifications();
            if (list != null) for (StatusBarNotification sbn : list) handle(sbn);
        } catch (Exception ignored) {}
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try { handle(sbn); } catch (Exception ignored) {}
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        Bundle ex = n.extras;
        StringBuilder sb = new StringBuilder();
        if (ex != null) {
            for (String k : new String[] { Notification.EXTRA_TITLE, Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT, Notification.EXTRA_SUB_TEXT }) {
                CharSequence v = ex.getCharSequence(k);
                if (v != null) sb.append(v).append(' ');
            }
        }
        if (n.tickerText != null) sb.append(n.tickerText);
        String text = sb.toString().trim();
        String flat = text.replaceAll("\\s+", "");
        String act = null;
        if (flat.contains("근무기록을시작")) act = "clock-in";
        else if (flat.contains("근무를종료")) act = "clock-out";
        // 문구가 안 맞아도 플렉스 앱 알림이면 '기타'로 기록만 해 둠 (퇴근 문구가 달라졌는지 확인용 · 기록은 안 함)
        if (act == null) {
            String pl = pkg.toLowerCase();
            if (!pl.contains("flex") || text.isEmpty()) return;
            act = "other";
        }

        String label = pkg;
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            label = String.valueOf(pm.getApplicationLabel(ai));
        } catch (Exception ignored) {}
        String lp = pkg.toLowerCase();
        String ll = label.toLowerCase();
        boolean skip = false;
        for (String s : SKIP) if (lp.contains(s) && !lp.contains("flex")) { skip = true; break; }
        boolean isFlex = !skip && (lp.contains("flex") || ll.contains("flex") || label.contains("플렉스"));
        FlexStore.add(getApplicationContext(), act, sbn.getPostTime(), pkg, label, isFlex, text);
    }
}
