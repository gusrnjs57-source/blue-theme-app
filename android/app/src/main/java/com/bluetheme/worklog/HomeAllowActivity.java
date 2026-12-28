package com.bluetheme.worklog;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;

/** 싯딤의 상자(홈 앱)가 연결을 부탁했을 때 사용자에게 묻는 창. 홈 앱이 직접 연 것만 받음 */
public class HomeAllowActivity extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setResult(RESULT_CANCELED);
        final String cert = HomeDoor.certOf(this);
        if (!HomeDoor.HOME.equals(getCallingPackage()) || cert.isEmpty()) { finish(); return; }
        if (HomeDoor.allowed(this)) { setResult(RESULT_OK); finish(); return; }
        AlertDialog box = new AlertDialog.Builder(this)
            .setTitle("홈 화면과 연결할까요?")
            .setMessage("‘싯딤의 상자’ 홈에서 출퇴근 시간과 오늘 할 일의 제목을 볼 수 있어요. 홈에서 출근·퇴근을 누르고, 끝낸 일을 오늘 일지에 적을 수도 있어요.\n\n"
                + "일지의 나머지 내용, 현장, 거래처는 보여 주지 않아요. 휴대폰 밖으로도 나가지 않아요. 설정에서 언제든 끊을 수 있어요.")
            .setPositiveButton("연결", (d, w) -> {
                // 물어보는 사이에 앱이 바뀌었으면 연결하지 않음
                if (cert.equals(HomeDoor.certOf(this))) { HomeDoor.allow(this, true); setResult(RESULT_OK); }
                finish();
            })
            .setNegativeButton("안 함", (d, w) -> finish())
            .setOnCancelListener((d) -> finish())
            .create();
        box.show();
        // 다른 창이 위를 가린 채 누르게 하는 것을 막음
        box.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
    }
}
