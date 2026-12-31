package com.bluetheme.player

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.audiofx.LoudnessEnhancer
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/** 화면과 알림이 함께 쓰는 재생기 하나. 모두 메인 스레드에서만 부름 */
@OptIn(UnstableApi::class)
object Playback {
    var player: ExoPlayer? = null
        private set
    var queue: List<Video> = emptyList()
        private set

    /** 살아 있는 화면 수와 서비스. 둘 다 없으면 재생기를 치움 */
    var screens = 0
    var serviceAlive = false

    var loopA by mutableStateOf<Long?>(null)
    var loopB by mutableStateOf<Long?>(null)
    var sleepAt by mutableStateOf<Long?>(null)
    var sleepAtEnd by mutableStateOf(false)

    /** 100을 넘으면 소리 키우기 */
    var boost by mutableStateOf(100)
        private set
    private var enhancer: LoudnessEnhancer? = null

    private val handler = Handler(Looper.getMainLooper())
    private var ticks = 0
    private var index = -1

    val current: Video? get() = player?.let { queue.getOrNull(it.currentMediaItemIndex) }

    private val tick = object : Runnable {
        override fun run() {
            val p = player ?: return
            val a = loopA
            val b = loopB
            if (a != null && b != null && (p.currentPosition >= b || p.currentPosition < a - 1500)) p.seekTo(a)
            sleepAt?.let { if (System.currentTimeMillis() >= it) { sleepAt = null; p.pause() } }
            if (++ticks % 15 == 0 && p.isPlaying) save()
            handler.postDelayed(this, 200)
        }
    }

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) { if (!isPlaying) save() }

        override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) {
            if (old.mediaItemIndex == new.mediaItemIndex) return
            val v = queue.getOrNull(old.mediaItemIndex) ?: return
            // 저절로 넘어갔으면 끝까지 본 것
            val known = Store.progressOf(v.key)?.dur ?: v.duration
            if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) Store.saveProgress(v.key, maxOf(old.positionMs, known), known)
            else if (known > 0) Store.saveProgress(v.key, old.positionMs, known)
        }

        override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
            val p = player ?: return
            val moved = index >= 0 && index != p.currentMediaItemIndex
            index = p.currentMediaItemIndex
            loopA = null; loopB = null
            if (!moved) return
            val at = resumeAt(queue.getOrNull(index) ?: return)
            if (at > 0 && p.currentPosition < 1000) p.seekTo(at)
        }

        override fun onAudioSessionIdChanged(id: Int) {
            enhancer?.release(); enhancer = null
            applyBoost()
        }

        override fun onPlayWhenReadyChanged(play: Boolean, reason: Int) {
            if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) sleepAtEnd = false
            applyEndRule()
        }
    }

    private fun resumeAt(v: Video) = if (Store.resume) Store.progressOf(v.key)?.resumeAt ?: 0 else 0

    fun ensure(c: Context): ExoPlayer = player ?: ExoPlayer.Builder(
        c.applicationContext,
        // 휴대폰이 못 푸는 소리(DTS 등)는 ffmpeg로
        DefaultRenderersFactory(c.applicationContext)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON).setEnableDecoderFallback(true)
    )
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
        .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_LOCAL).build().also {
            player = it
            it.addListener(listener)
            handler.post(tick)
        }

    fun open(c: Context, list: List<Video>, at: Int, fromStart: Boolean = false) {
        save()
        val p = ensure(c)
        index = -1
        queue = list
        loopA = null; loopB = null; sleepAtEnd = false
        boost(100)
        p.setPlaybackSpeed(if (Store.keepSpeed) Store.speed else 1f)
        applyEndRule()
        p.setMediaItems(list.map {
            MediaItem.Builder().setUri(it.uri).setMediaId(it.key)
                .setMediaMetadata(MediaMetadata.Builder().setTitle(it.title).setArtist(it.folder).build()).build()
        }, at, if (fromStart) 0 else resumeAt(list[at]))
        p.prepare()
        p.play()
    }

    fun setSpeed(v: Float) {
        val s = Speed.snap(v)
        player?.setPlaybackSpeed(s)
        Store.speed = s
    }

    fun boost(percent: Int) {
        boost = percent.coerceIn(100, 200)
        applyBoost()
    }

    private fun applyBoost() {
        val id = player?.audioSessionId ?: return
        if (id == C.AUDIO_SESSION_ID_UNSET || (boost == 100 && enhancer == null)) return
        runCatching {
            val e = enhancer ?: LoudnessEnhancer(id).also { enhancer = it }
            e.setTargetGain((boost - 100) * 12) // 200%면 12데시벨
            e.enabled = boost > 100
        }
    }

    /** 자동으로 다음 영상을 틀지, 이 영상까지만 볼지 */
    fun applyEndRule() {
        player?.pauseAtEndOfMediaItems = sleepAtEnd || !Store.autoNext
    }

    fun save() {
        val p = player ?: return
        val v = current ?: return
        val dur = p.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: return
        Store.saveProgress(v.key, p.currentPosition, dur)
    }

    fun releaseIfUnused() {
        if (screens > 0 || serviceAlive) return
        save()
        handler.removeCallbacks(tick)
        enhancer?.release(); enhancer = null
        player?.release(); player = null
        queue = emptyList(); index = -1
        sleepAt = null; sleepAtEnd = false; boost = 100
    }
}

/** 화면이 꺼져도 소리가 이어지게 하고, 알림에 재생 단추를 띄움 */
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        Playback.serviceAlive = true
        val open = PendingIntent.getActivity(this, 0, Intent(this, PlayerActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        session = MediaSession.Builder(this, Playback.ensure(this)).setSessionActivity(open).build()
    }

    override fun onGetSession(info: MediaSession.ControllerInfo) = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        Playback.player?.pause()
        stopSelf()
    }

    override fun onDestroy() {
        session?.release(); session = null
        Playback.serviceAlive = false
        Playback.releaseIfUnused()
        super.onDestroy()
    }
}
