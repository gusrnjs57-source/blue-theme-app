package com.bluetheme.worklog;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FlexBridgePlugin.class); // 플렉스 알림 읽기
        registerPlugin(SiteFencePlugin.class); // 현장 도착 알림
        registerPlugin(WidgetPlugin.class); // 홈 화면 위젯
        registerPlugin(SaveFilePlugin.class); // 다운로드 폴더에 파일 저장
        registerPlugin(LobbyPlugin.class); // 샬레 로비에서 말로 적은 일지
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
