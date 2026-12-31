package com.bluetheme.player

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import kotlin.math.roundToInt
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this)
    }
}

/** 속도는 0.05 단위. 소수 계산으로 어긋나지 않게 칸 수(정수)로 셈 */
object Speed {
    const val MIN = 5   // 0.25x
    const val MAX = 80  // 4.00x
    fun toUnits(v: Float) = (v * 20).roundToInt().coerceIn(MIN, MAX)
    fun fromUnits(u: Int) = u.coerceIn(MIN, MAX) * 5 / 100f
    fun step(v: Float, n: Int) = fromUnits(toUnits(v) + n)
    fun snap(v: Float) = fromUnits(toUnits(v))
    fun label(v: Float): String {
        val h = toUnits(v) * 5
        return "${h / 100}.${(h % 100).toString().padStart(2, '0')}x"
    }
}

/** 어디까지 봤는지 */
data class Progress(val pos: Long, val dur: Long, val at: Long, val done: Boolean) {
    val resumeAt get() = if (done || pos < 5_000) 0L else pos
    val fraction get() = if (done) 1f else if (dur > 0) (pos.toFloat() / dur).coerceIn(0f, 1f) else 0f
    fun write() = "$pos,$dur,$at,$done"

    companion object {
        /** 끝에서 3%(길어도 60초, 짧아도 1초) 안이면 다 본 것으로 침 */
        fun of(pos: Long, dur: Long, now: Long) =
            Progress(pos, dur, now, dur > 0 && pos >= dur - (dur * 3 / 100).coerceIn(1_000, 60_000))

        fun read(s: String?): Progress? {
            val p = s?.split(',') ?: return null
            if (p.size != 4) return null
            return Progress(p[0].toLongOrNull() ?: return null, p[1].toLongOrNull() ?: return null, p[2].toLongOrNull() ?: return null, p[3] == "true")
        }
    }
}

fun clock(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    val mm = (s % 3600) / 60
    val ss = (s % 60).toString().padStart(2, '0')
    return if (s >= 3600) "${s / 3600}:${mm.toString().padStart(2, '0')}:$ss" else "$mm:$ss"
}

private class Pref<T>(val key: String, val def: T) : ReadWriteProperty<Any?, T> {
    private val state by lazy {
        @Suppress("UNCHECKED_CAST")
        mutableStateOf((Store.settings.all[key] ?: def) as T)
    }

    override fun getValue(thisRef: Any?, property: KProperty<*>): T = state.value
    override fun setValue(thisRef: Any?, property: KProperty<*>, value: T) {
        state.value = value
        Store.settings.edit().apply {
            when (value) {
                is Boolean -> putBoolean(key, value)
                is Int -> putInt(key, value)
                is Float -> putFloat(key, value)
                else -> putString(key, value.toString())
            }
        }.apply()
    }
}

object Store {
    lateinit var settings: SharedPreferences
    private lateinit var progress: SharedPreferences
    private lateinit var subs: SharedPreferences

    fun init(c: Context) {
        settings = c.getSharedPreferences("settings", Context.MODE_PRIVATE)
        progress = c.getSharedPreferences("progress", Context.MODE_PRIVATE)
        subs = c.getSharedPreferences("subs", Context.MODE_PRIVATE)
    }

    // 목록
    var sort by Pref("sort", "new")
    var grid by Pref("grid", false)
    var subtitleHintClosed by Pref("subtitleHintClosed", false)

    // 재생
    var speed by Pref("speed", 1f)
    var keepSpeed by Pref("keepSpeed", true)
    var holdSpeed by Pref("holdSpeed", 2f)
    var seekSec by Pref("seekSec", 10)
    var resume by Pref("resume", true)
    var autoNext by Pref("autoNext", true)
    var leave by Pref("leave", "pip") // pip: 작은 창, audio: 소리만 계속, pause: 멈춤
    var autoRotate by Pref("autoRotate", true)
    var fit by Pref("fit", "fit") // fit: 맞춤, fill: 꽉 채우기, stretch: 늘리기

    // 자막
    var subOn by Pref("subOn", true)
    var subSize by Pref("subSize", 20)
    var subLift by Pref("subLift", 4)
    var subBox by Pref("subBox", false)

    /** 기록이 바뀔 때마다 하나씩 올라감 (목록을 다시 그리게) */
    val version = mutableIntStateOf(0)

    fun progressOf(key: String) = Progress.read(progress.getString(key, null))
    fun saveProgress(key: String, pos: Long, dur: Long) {
        progress.edit().putString(key, Progress.of(pos, dur, System.currentTimeMillis()).write()).apply()
        version.intValue++
    }

    fun forget(key: String) {
        progress.edit().remove(key).apply(); subs.edit().remove(key).apply()
        version.intValue++
    }

    fun forgetAll() {
        progress.edit().clear().apply()
        version.intValue++
    }

    fun rename(from: String, to: String) {
        progress.getString(from, null)?.let { progress.edit().remove(from).putString(to, it).apply() }
        subs.getString(from, null)?.let { subs.edit().remove(from).putString(to, it).apply() }
        version.intValue++
    }

    /** 사용자가 직접 고른 자막 파일과 싱크 */
    fun subUri(key: String) = subs.getString(key, null)?.substringAfter('|')?.ifEmpty { null }
    fun subOffset(key: String) = subs.getString(key, null)?.substringBefore('|')?.toLongOrNull() ?: 0L
    fun saveSub(key: String, uri: String?, offset: Long) = subs.edit().putString(key, "$offset|${uri ?: ""}").apply()
}
