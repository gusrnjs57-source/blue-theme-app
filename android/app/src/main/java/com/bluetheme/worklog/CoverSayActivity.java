package com.bluetheme.worklog;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Arrays;
import org.json.JSONObject;

/**
 * 커버 화면에서 말로 오늘 일지 쓰기. 커버에는 키보드가 없어서 말한 글을 보고 [저장]을 눌러야 들어감.
 * - 저장한 것은 로비·홈과 같은 길(LobbyInbox, src=cover)로 보관했다가 업무일지를 열 때 그날 일지 밑에 덧붙임
 * - 저장하지 않고 접거나 펴도 그날 안에는 적던 글이 남음
 */
public class CoverSayActivity extends Activity implements RecognitionListener {
    static final String HINT = "‘말하기’를 누르고 말해 주세요.\n예) 카메라 교체했고 내일 서버 점검\n\n‘내일’이라고 하면 그 뒤는 내일 할 일로 들어가요.";
    final ArrayList<String> lines = new ArrayList<>();
    TextView words, note, say, undo, save, close;
    ScrollView scroll;
    private SpeechRecognizer ear;
    boolean listening = false, leaving = false;
    private String half = "";
    private final Handler later = new Handler(Looper.getMainLooper());

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("cover_say", Context.MODE_PRIVATE); }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        build();
        SharedPreferences p = prefs(this);
        if (WorkWidget.today().equals(p.getString("day", "")) && !p.getString("text", "").isEmpty()) lines.addAll(Arrays.asList(p.getString("text", "").split("\n")));
        show();
        if (saved == null && lines.isEmpty()) listen();
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(size); t.setTextColor(color);
        if (bold) t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        return t;
    }

    private TextView button(String name, boolean strong, View.OnClickListener go) {
        TextView t = text(16, strong ? 0xFF134A97 : Color.WHITE, true);
        t.setText(name); t.setGravity(Gravity.CENTER); t.setMinHeight(dp(52)); t.setPadding(dp(6), 0, dp(6), 0);
        GradientDrawable g = new GradientDrawable();
        g.setColor(strong ? Color.WHITE : 0x33FFFFFF); g.setCornerRadius(dp(20));
        t.setBackground(g); t.setOnClickListener(go);
        t.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View v, android.view.accessibility.AccessibilityNodeInfo i) { super.onInitializeAccessibilityNodeInfo(v, i); i.setClassName("android.widget.Button"); }
        });
        return t;
    }

    private void build() {
        LinearLayout all = new LinearLayout(this);
        all.setOrientation(LinearLayout.VERTICAL); all.setPadding(dp(16), dp(12), dp(16), dp(14)); all.setBackgroundResource(R.drawable.cover_work_bg);
        // 상태 줄과 카메라 구멍을 피함
        all.setOnApplyWindowInsetsListener((v, in) -> {
            int l = in.getSystemWindowInsetLeft(), t = in.getSystemWindowInsetTop(), r = in.getSystemWindowInsetRight(), b = in.getSystemWindowInsetBottom();
            if (android.os.Build.VERSION.SDK_INT >= 28 && in.getDisplayCutout() != null) { l = Math.max(l, in.getDisplayCutout().getSafeInsetLeft()); t = Math.max(t, in.getDisplayCutout().getSafeInsetTop()); r = Math.max(r, in.getDisplayCutout().getSafeInsetRight()); b = Math.max(b, in.getDisplayCutout().getSafeInsetBottom()); }
            v.setPadding(dp(16) + l, dp(12) + t, dp(16) + r, dp(14) + b);
            return in;
        });
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = text(17, Color.WHITE, true); title.setText("오늘 일지 · " + WorkWidget.dateKo());
        top.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        close = button("닫기", false, (v) -> leave()); close.setMinHeight(dp(44)); close.setMinWidth(dp(64));
        top.addView(close);
        all.addView(top);

        scroll = new ScrollView(this);
        GradientDrawable card = new GradientDrawable(); card.setColor(0x29FFFFFF); card.setCornerRadius(dp(18)); scroll.setBackground(card);
        words = text(18, Color.WHITE, false); words.setPadding(dp(14), dp(12), dp(14), dp(12)); words.setLineSpacing(dp(3), 1);
        scroll.addView(words);
        LinearLayout.LayoutParams grow = new LinearLayout.LayoutParams(-1, 0, 1); grow.topMargin = dp(8);
        all.addView(scroll, grow);

        note = text(13, 0xE6FFFFFF, false); note.setPadding(dp(4), dp(6), dp(4), dp(6)); note.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        all.addView(note);

        LinearLayout row = new LinearLayout(this);
        say = button("🎤 말하기", false, (v) -> { if (listening) ear.stopListening(); else listen(); });
        undo = button("한 줄 지우기", false, (v) -> { if (!lines.isEmpty()) lines.remove(lines.size() - 1); show(); });
        save = button("저장", true, (v) -> keep());
        float[] weight = { 1.25f, 1.25f, 1 };
        int i = 0;
        for (TextView b : new TextView[] { say, undo, save }) {
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, weight[i]);
            if (i++ > 0) p.leftMargin = dp(8);
            b.setTextSize(15); row.addView(b, p);
        }
        all.addView(row);
        setContentView(all);
    }

    private void show() {
        StringBuilder s = new StringBuilder();
        for (String l : lines) s.append(s.length() == 0 ? "" : "\n").append("- ").append(l);
        if (!half.isEmpty()) s.append(s.length() == 0 ? "" : "\n").append("… ").append(half);
        words.setText(s.length() == 0 ? HINT : s.toString());
        words.setAlpha(s.length() == 0 ? .8f : 1);
        say.setText(listening ? "⏹ 그만" : lines.isEmpty() ? "🎤 말하기" : "🎤 더 말하기");
        undo.setAlpha(lines.isEmpty() ? .4f : 1); undo.setEnabled(!lines.isEmpty());
        save.setAlpha(lines.isEmpty() ? .5f : 1); save.setEnabled(!lines.isEmpty());
        note.setText(listening ? "듣고 있어요…" : lines.isEmpty() ? "" : "맞는지 보고 ‘저장’을 눌러 주세요.");
        scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
        prefs(this).edit().putString("day", WorkWidget.today()).putString("text", String.join("\n", lines)).apply();
    }

    private void listen() {
        leaving = false;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, 1); return; }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { note.setText("이 휴대폰에서 음성 인식을 쓸 수 없어요."); return; }
        if (ear == null) { ear = SpeechRecognizer.createSpeechRecognizer(this); ear.setRecognitionListener(this); }
        listening = true; half = ""; show();
        ear.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR").putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1).putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName())
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500));
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] said) {
        if (said.length > 0 && said[0] == PackageManager.PERMISSION_GRANTED) listen();
        else note.setText("마이크를 허용해야 해요. 휴대폰을 펴서 설정 › 앱 › 업무일지 › 권한에서 마이크를 허용해 주세요.");
    }

    private static String best(Bundle b) {
        ArrayList<String> all = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return all == null || all.isEmpty() || all.get(0) == null ? "" : all.get(0).replaceAll("\\s+", " ").trim();
    }

    @Override public void onPartialResults(Bundle b) { half = best(b); show(); }

    @Override public void onResults(Bundle b) {
        String t = best(b);
        listening = false; half = "";
        if (!t.isEmpty()) lines.add(t.length() > 500 ? t.substring(0, 500) : t);
        show();
        if (t.isEmpty()) note.setText("알아듣지 못했어요. 다시 말해 주세요.");
    }

    @Override public void onError(int e) {
        // 말하던 것이 있으면 버리지 않고 남김
        String kept = half;
        listening = false; half = "";
        if (!kept.isEmpty()) lines.add(kept);
        show();
        if (!kept.isEmpty()) return;
        note.setText(e == SpeechRecognizer.ERROR_NETWORK || e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "인터넷이 연결되지 않아 듣지 못했어요."
            : e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "휴대폰을 펴서 업무일지의 마이크 권한을 허용해 주세요." : "알아듣지 못했어요. 다시 말해 주세요.");
    }

    private void keep() {
        if (lines.isEmpty()) return;
        if (listening) { ear.cancel(); listening = false; half = ""; }
        String day = WorkWidget.today();
        JSONObject ev = LobbyInbox.clean("c" + Long.toString(System.currentTimeMillis(), 36), day, day, String.join("\n", lines), "");
        String result = "bad";
        if (ev != null) {
            try { ev.put("src", "cover"); } catch (Exception ignored) {}
            result = LobbyInbox.add(this, ev);
        }
        if (!"ok".equals(result)) { note.setText("full".equals(result) ? "보관함이 가득 찼어요. 업무일지를 한 번 열어 주세요." : "저장하지 못했어요. 다시 눌러 주세요."); return; }
        lines.clear(); show();
        LobbyPlugin p = LobbyInbox.plugin;
        if (p != null) p.emit();
        words.setText("저장했어요.\n업무일지를 열면 오늘 일지에 들어가 있어요."); words.setAlpha(1);
        for (TextView b : new TextView[] { say, undo, save }) b.setEnabled(false);
        CoverWork.note = "일지를 저장했어요"; CoverWork.refresh(getApplicationContext());
        Context c = getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(() -> { if (CoverWork.note.equals("일지를 저장했어요")) { CoverWork.note = ""; CoverWork.refresh(c); } }, 8000);
        later.postDelayed(this::finish, 1600);
    }

    /** 적은 것이 있으면 한 번 더 눌러야 닫힘. 글은 오늘 안에는 남아 있음 */
    private void leave() {
        if (lines.isEmpty() || leaving) { finish(); return; }
        leaving = true;
        note.setText("아직 저장하지 않았어요. 한 번 더 누르면 닫혀요. 적은 글은 오늘 동안 남아 있어요.");
        later.postDelayed(() -> leaving = false, 5000);
    }

    @Override protected void onStop() { super.onStop(); if (ear != null && listening) { ear.cancel(); listening = false; if (!half.isEmpty()) lines.add(half); half = ""; show(); } }
    @Override protected void onDestroy() { if (ear != null) ear.destroy(); later.removeCallbacksAndMessages(null); super.onDestroy(); }
    @Override public void onReadyForSpeech(Bundle b) {}
    @Override public void onBeginningOfSpeech() {}
    @Override public void onRmsChanged(float v) {}
    @Override public void onBufferReceived(byte[] b) {}
    @Override public void onEndOfSpeech() {}
    @Override public void onEvent(int t, Bundle b) {}
}
