package com.bluetheme.worklog;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;

/**
 * 파일을 휴대폰 '다운로드/업무일지' 폴더에 저장 (내 파일 › 다운로드 › 업무일지).
 * 안드로이드 10 이상의 표준 방식(MediaStore)이라 따로 권한이 필요 없음.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name", "file");
        String data = call.getString("data", "");
        String mime = call.getString("mime", "application/octet-stream");
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("안드로이드 10 미만");
            return;
        }
        Uri uri = null;
        ContentResolver r = getContext().getContentResolver();
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/업무일지");
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new Exception("저장 위치를 만들지 못했어요");
            try (OutputStream os = r.openOutputStream(uri)) {
                if (os == null) throw new Exception("파일을 열지 못했어요");
                os.write(bytes);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            r.update(uri, done, null, null);
            String shown = name;
            try (android.database.Cursor c = r.query(uri, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) shown = c.getString(0);
            }
            JSObject ret = new JSObject();
            ret.put("uri", uri.toString());
            ret.put("name", shown);
            call.resolve(ret);
        } catch (Exception e) {
            if (uri != null) {
                try { r.delete(uri, null, null); } catch (Exception ignored) {}
            }
            call.reject(e.getMessage() == null ? "저장하지 못했어요" : e.getMessage());
        }
    }
}
