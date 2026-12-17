package com.bluetheme.worklog;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FlexBridgePlugin.class); // 플렉스 알림 읽기
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
