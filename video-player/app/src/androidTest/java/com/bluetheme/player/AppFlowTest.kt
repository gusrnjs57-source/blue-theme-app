package com.bluetheme.player

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestWatcher
import org.junit.runner.Description
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters
import java.io.File
import kotlin.math.abs

/** 에뮬레이터에서 앱을 실제로 눌러 보는 시험. 시험용 영상은 scripts/test-media.sh가 만들어 /sdcard/Movies에 넣음 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class AppFlowTest {
    private val ins = InstrumentationRegistry.getInstrumentation()
    private val d = UiDevice.getInstance(ins)
    private val pkg = "com.bluetheme.player"
    private val shots = File(ins.targetContext.getExternalFilesDir(null), "shots").apply { mkdirs() }

    @get:Rule val watch = object : TestWatcher() {
        override fun failed(e: Throwable?, x: Description) = shot("FAIL-${x.methodName}")
    }

    private fun shot(n: String) { d.takeScreenshot(File(shots, "$n.png")) }
    private fun <T> main(f: () -> T): T { var r: T? = null; ins.runOnMainSync { r = f() }; @Suppress("UNCHECKED_CAST") return r as T }
    private fun find(s: BySelector, ms: Long = 8000) = d.wait(Until.findObject(s), ms).also { assertNotNull("화면에 없음: $s", it) }!!
    private fun tap(s: BySelector) = find(s).click()
    private fun waitFor(what: String, ms: Long = 10000, f: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + ms
        while (SystemClock.uptimeMillis() < end) { if (main(f)) return; SystemClock.sleep(100) }
        throw AssertionError("안 됨: $what")
    }
    private val pos get() = main { Playback.player!!.currentPosition }
    private val speed get() = main { Playback.player!!.playbackParameters.speed }

    /** 단추가 숨어 있으면 가운데를 눌러 띄움 */
    private fun controls() {
        // 화면이 돌아가는 중에 누른 것은 먹지 않을 수 있어 몇 번 해 봄
        repeat(4) {
            if (d.hasObject(By.desc("화면 잠금"))) return
            d.click(d.displayWidth / 2, d.displayHeight / 4)
            if (d.wait(Until.hasObject(By.desc("화면 잠금")), 2500)) return
        }
        throw AssertionError("재생 단추가 안 나타남")
    }

    private fun home() {
        val c = ins.targetContext
        c.startActivity(c.packageManager.getLaunchIntentForPackage(pkg)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        find(By.text("모든 동영상"), 60000)
    }

    private fun play(title: String) {
        home(); tap(By.text("모든 동영상")); tap(By.text(title))
        waitFor("$title 재생", 20000) { Playback.current?.title == title && Playback.player!!.isPlaying }
    }

    @Before fun setUp() {
        // 영상은 화면이 늘 바뀌므로 '화면이 멈출 때까지' 기다리지 않게
        Configurator.getInstance().waitForIdleTimeout = 0
        d.pressHome(); SystemClock.sleep(800)
        d.executeShellCommand("appops set $pkg MANAGE_EXTERNAL_STORAGE allow")
        ins.runOnMainSync { Store.forgetAll(); Store.speed = 1f; Store.holdSpeed = 2f; Store.leave = "pause"; Store.sort = "name"; Store.subOn = true; Store.grid = false }
    }

    @Test fun a_library() {
        home(); shot("01-folders")
        tap(By.text("모든 동영상"))
        val one = find(By.text("여행 1화")).visibleBounds.top
        val ten = find(By.text("여행 10화")).visibleBounds.top
        assertTrue("1화가 10화보다 위", one < ten)
        SystemClock.sleep(1500); shot("02-all")
        tap(By.desc("찾기")); find(By.clazz("android.widget.EditText")).text = "세로"
        find(By.text("세로 영상")); assertTrue(d.wait(Until.gone(By.text("여행 1화")), 3000)); shot("03-search")
    }

    @Test fun b_speedBy005() {
        play("여행 1화"); controls(); tap(By.desc("재생 속도"))
        find(By.desc("속도 늘리기"))
        repeat(3) { tap(By.desc("속도 늘리기")); SystemClock.sleep(150) }
        waitFor("1.15x") { abs(Playback.player!!.playbackParameters.speed - 1.15f) < 0.001f }
        tap(By.desc("속도 줄이기"))
        waitFor("1.10x") { abs(Playback.player!!.playbackParameters.speed - 1.10f) < 0.001f }
        SystemClock.sleep(300); shot("04-speed")
        tap(By.text("1.50x")); waitFor("1.50x") { abs(Playback.player!!.playbackParameters.speed - 1.5f) < 0.001f }
        d.pressBack(); SystemClock.sleep(300)
        // 다음에 열어도 그 속도
        d.pressBack(); play("세로 영상"); assertEquals(1.5f, speed, 0.001f)
    }

    @Test fun c_subtitlesSmi() {
        play("여행 1화")
        val a = waitActivity()
        waitFor("smi 자막 찾기") { a.external.size == 1 && a.externalPick == 0 }
        assertEquals("안녕하세요", main { a.external[0].cues[0].text })
        SystemClock.sleep(1500); shot("05-player")
        controls(); tap(By.desc("자막")); find(By.text("여행 1화.smi"))
        find(By.desc("싱크 늘리기")).click(); waitFor("싱크 0.1초") { a.subOffset == 100L }
        SystemClock.sleep(300); shot("06-subtitles")
    }

    @Test fun d_gestures() {
        play("여행 1화"); SystemClock.sleep(4500)
        val w = d.displayWidth; val h = d.displayHeight
        assertTrue("가로 영상은 가로로 돌아감", w > h)
        val p = pos
        d.click(w * 85 / 100, h / 2); SystemClock.sleep(80); d.click(w * 85 / 100, h / 2)
        waitFor("두 번 눌러 10초 뒤로", 3000) { Playback.player!!.currentPosition >= p + 9500 }
        val b = pos
        d.swipe(w * 3 / 10, h / 2, w * 6 / 10, h / 2, 40)
        waitFor("끌어서 이동", 4000) { Playback.player!!.currentPosition > b + 8000 }
        val v = main { waitActivityNow()!!.brightness() }
        d.swipe(w / 4, h * 7 / 10, w / 4, h * 3 / 10, 30)
        waitFor("밝기 올리기") { waitActivityNow()!!.brightness() > v || v > 0.99f }
        // 길게 누르는 동안 2배속, 떼면 원래대로
        val t = Thread { d.swipe(w / 2, h / 3, w / 2, h / 3, 1200) }.apply { start() }
        waitFor("길게 눌러 2배속", 4000) { Playback.player!!.playbackParameters.speed == 2f }
        SystemClock.sleep(300); shot("07-hold"); t.join()
        waitFor("떼면 1배속") { Playback.player!!.playbackParameters.speed == 1f }
    }

    @Test fun e_resumeAndDtsAudio() {
        play("여행 10화")
        waitFor("DTS 소리") { Playback.player!!.audioFormat != null && Playback.player!!.audioDecoderCounters?.let { it.ensureUpdated(); it.renderedOutputBufferCount > 5 } == true }
        ins.runOnMainSync { Playback.player!!.seekTo(12_000) }
        SystemClock.sleep(1500); val before = pos
        d.pressBack(); find(By.desc("이어보기")); SystemClock.sleep(800); shot("08-resume")
        tap(By.desc("이어보기"))
        waitFor("보던 곳부터") { Playback.current?.title == "여행 10화" && Playback.player!!.isPlaying }
        assertTrue("이어진 곳 $pos / $before", pos in before - 1500..before + 4000)
    }

    @Test fun f_lockLoopNext() {
        play("여행 1화"); controls(); tap(By.desc("화면 잠금"))
        SystemClock.sleep(500); d.pressBack(); SystemClock.sleep(500)
        assertNotNull("잠그면 뒤로가기가 안 먹음", main { waitActivityNow() })
        shot("09-locked"); tap(By.text("잠금 풀기"))
        ins.runOnMainSync { Playback.player!!.seekTo(5000); Playback.loopA = 5000; Playback.loopB = 7000 }
        SystemClock.sleep(5000); assertTrue("구간 반복 $pos", pos in 4500..7600)
        ins.runOnMainSync { Playback.player!!.pause() }; controls(); tap(By.desc("더보기")); SystemClock.sleep(500); shot("10-more"); d.pressBack()
        controls(); tap(By.desc("다음 동영상"))
        waitFor("다음 동영상") { Playback.current?.title == "여행 10화" }
    }

    @Test fun g_capture() {
        play("여행 1화"); SystemClock.sleep(1500)
        ins.runOnMainSync { waitActivityNow()!!.capture() }
        val end = SystemClock.uptimeMillis() + 8000
        var n = 0
        while (n == 0 && SystemClock.uptimeMillis() < end) {
            SystemClock.sleep(300)
            n = File("/sdcard/Pictures/내 플레이어").listFiles()?.count { it.length() > 5000 } ?: 0
        }
        assertTrue("사진 저장", n > 0)
    }

    @Test fun h_backgroundAndPip() {
        ins.runOnMainSync { Store.leave = "audio" }
        play("여행 1화"); SystemClock.sleep(1500); d.pressHome(); SystemClock.sleep(2500)
        assertTrue("소리만 계속", main { Playback.player!!.isPlaying })
        assertTrue("알림이 떠 있음", d.executeShellCommand("dumpsys activity services $pkg").contains("isForeground=true"))
        ins.runOnMainSync { Store.leave = "pip" }
        play("여행 1화"); SystemClock.sleep(1500); d.pressHome(); SystemClock.sleep(2500)
        shot("11-pip")
        assertTrue("작은 창에서 계속", main { waitActivityNow()!!.inPip && Playback.player!!.isPlaying })
        ins.runOnMainSync { waitActivityNow()!!.finish() }
    }

    @Test fun i_openFromOtherApp() {
        val v = main { Library.load(ins.targetContext) }.first { it.title == "세로 영상" }
        ins.targetContext.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(v.uri.toString()), "video/mp4").setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitFor("다른 앱에서 열기", 15000) { Playback.current?.title == "세로 영상" && Playback.player!!.isPlaying }
        SystemClock.sleep(1500); shot("12-portrait")
    }

    @Test fun j_settings() {
        home(); tap(By.desc("설정")); find(By.text("보던 곳부터 이어보기")); SystemClock.sleep(500); shot("13-settings")
    }

    private fun waitActivityNow(): PlayerActivity? = androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry.getInstance().let { m ->
        listOf(androidx.test.runner.lifecycle.Stage.RESUMED, androidx.test.runner.lifecycle.Stage.PAUSED, androidx.test.runner.lifecycle.Stage.STOPPED)
            .firstNotNullOfOrNull { s -> m.getActivitiesInStage(s).filterIsInstance<PlayerActivity>().firstOrNull() }
    }

    private fun waitActivity(): PlayerActivity { waitFor("재생 화면") { waitActivityNow() != null }; return main { waitActivityNow()!! } }
}
