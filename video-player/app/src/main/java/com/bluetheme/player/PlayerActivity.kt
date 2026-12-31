package com.bluetheme.player

import android.app.PictureInPictureParams
import android.content.ComponentName
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.util.Rational
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

/** 자막·소리 고르기 목록의 한 줄 */
data class TrackRow(val label: String, val selected: Boolean, val pick: () -> Unit)

@OptIn(UnstableApi::class)
class PlayerActivity : ComponentActivity() {
    lateinit var player: ExoPlayer
        private set
    private var controller: ListenableFuture<MediaController>? = null
    val audio by lazy { getSystemService(AudioManager::class.java)!! }

    // 화면에 보이는 상태
    var title by mutableStateOf("")
    var playing by mutableStateOf(false)
    var buffering by mutableStateOf(false)
    var ended by mutableStateOf(false)
    var position by mutableLongStateOf(0L)
    var duration by mutableLongStateOf(0L)
    var speed by mutableFloatStateOf(1f)
    var hasPrev by mutableStateOf(false)
    var hasNext by mutableStateOf(false)
    var videoSize by mutableStateOf(VideoSize.UNKNOWN)
    var error by mutableStateOf<String?>(null)
    var tracks by mutableStateOf(Tracks.EMPTY)
    var repeat by mutableIntStateOf(Player.REPEAT_MODE_OFF)
    var shuffle by mutableStateOf(false)
    var itemIndex by mutableIntStateOf(0)
    var inPip by mutableStateOf(false)
    /** 반쯤 접었을 때 접힌 줄의 위치(px). 0이면 펴진 상태 */
    var foldY by mutableIntStateOf(0)

    // 자막
    var external by mutableStateOf<List<SubTrack>>(emptyList())
    /** -1이면 따로 있는 자막 파일을 쓰지 않음 */
    var externalPick by mutableIntStateOf(-1)
    var subOffset by mutableLongStateOf(0L)
    private var pickedUri: String? = null
    private var subKey: String? = null
    private var needPick = false
    private var externalReady = false
    private var subJob: Job? = null

    var surface: SurfaceView? = null
    /** 영상 안에 든 자막을 화면으로 보냄 */
    var onEmbeddedCues: (List<Cue>) -> Unit = {}

    private val pickSub = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val v = Playback.current ?: return@registerForActivityResult
        if (uri == null) return@registerForActivityResult
        runCatching { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        subOffset = 0
        Store.saveSub(v.key, uri.toString(), 0)
        Store.subOn = true
        loadSubtitles(v, fromPicker = true)
    }

    fun chooseSubtitleFile() = pickSub.launch(arrayOf("*/*"))

    private val listener = object : Player.Listener {
        override fun onEvents(p: Player, events: Player.Events) = refresh()
        override fun onVideoSizeChanged(size: VideoSize) {
            if (size.width == 0) return
            videoSize = size
            if (Store.autoRotate && !manualRotation) fitOrientation()
            updatePip()
        }

        override fun onCues(group: CueGroup) = onEmbeddedCues(group.cues)
        override fun onTracksChanged(t: Tracks) {
            tracks = t
            autoPickSubtitle()
        }

        override fun onMediaItemTransition(item: MediaItem?, reason: Int) = onNewItem()
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            keepScreen(isPlaying)
            updatePip()
        }

        override fun onPlayerError(e: PlaybackException) {
            error = when (e.errorCode) {
                PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND, PlaybackException.ERROR_CODE_IO_NO_PERMISSION -> "파일을 열 수 없어요. 지워졌거나 옮겨진 것 같아요."
                PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED -> "이 파일 형식은 재생할 수 없어요."
                PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED -> "파일이 깨졌거나 덜 받아진 것 같아요."
                PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
                PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES -> "이 휴대폰이 풀 수 없는 영상 방식이에요."
                else -> "재생하지 못했어요. (${e.errorCodeName})"
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        Playback.screens++
        player = Playback.ensure(this)
        // 서비스와 이어 두면 알림과 화면 끄고 듣기를 media3가 맡음
        controller = MediaController.Builder(this, SessionToken(this, ComponentName(this, PlaybackService::class.java))).buildAsync()
        player.addListener(listener)
        if (!openFrom(intent)) { finish(); return }
        onNewItem()
        refresh()
        setContent { PlayerScreen(this) }
        lifecycleScope.launch {
            while (true) {
                position = player.currentPosition
                delay(200)
            }
        }
        lifecycleScope.launch {
            WindowInfoTracker.getOrCreate(this@PlayerActivity).windowLayoutInfo(this@PlayerActivity).collect { info ->
                val f = info.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
                val half = f?.state == FoldingFeature.State.HALF_OPENED
                if (half != halfFolded) { halfFolded = half; if (half || Store.autoRotate) fitOrientation() }
                foldY = if (f != null && half && f.orientation == FoldingFeature.Orientation.HORIZONTAL) f.bounds.top else 0
            }
        }
    }

    /** 다른 앱에서 연 파일이면 그것을, 아니면 이미 틀어 둔 것을 */
    private fun openFrom(i: Intent): Boolean {
        val uri = i.data
        if (i.action == Intent.ACTION_VIEW && uri != null) {
            Playback.open(this, listOf(Library.fromUri(this, uri)), 0)
            i.data = null
        }
        return Playback.queue.isNotEmpty()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openFrom(intent)
        onNewItem()
    }

    private fun onNewItem() {
        val v = Playback.current ?: return
        if (subKey != v.key) manualRotation = false
        title = v.title
        error = null
        // 화면 크기가 같은 영상으로 넘어가면 크기를 다시 알려 주지 않으므로 지우지 않고 지금 값을 씀
        player.videoSize.let { if (it.width > 0) videoSize = it }
        if (Store.autoRotate && !manualRotation) fitOrientation()
        tracks = player.currentTracks
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().clearOverrides()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        subKey = v.key
        subOffset = Store.subOffset(v.key)
        onEmbeddedCues(emptyList())
        loadSubtitles(v)
        refresh()
    }

    private fun refresh() {
        playing = player.isPlaying || (player.playWhenReady && player.playbackState == Player.STATE_BUFFERING)
        buffering = player.playbackState == Player.STATE_BUFFERING
        ended = player.playbackState == Player.STATE_ENDED
        duration = player.duration.takeIf { it != C.TIME_UNSET } ?: Playback.current?.duration ?: 0
        position = player.currentPosition
        speed = player.playbackParameters.speed
        hasPrev = player.hasPreviousMediaItem()
        hasNext = player.hasNextMediaItem()
        repeat = player.repeatMode
        shuffle = player.shuffleModeEnabled
        itemIndex = player.currentMediaItemIndex
    }

    // ---- 조작

    fun togglePlay() {
        when {
            error != null -> { error = null; player.prepare(); player.play() }
            ended -> { player.seekTo(0); player.play() }
            player.playWhenReady -> player.pause()
            else -> player.play()
        }
    }

    fun seekBy(ms: Long) = seek(player.currentPosition + ms)

    /** 막대를 끄는 동안(fast)은 가까운 장면으로 빨리, 놓으면 정확히 */
    fun seek(ms: Long, fast: Boolean = false) {
        player.setSeekParameters(if (fast) SeekParameters.CLOSEST_SYNC else SeekParameters.EXACT)
        player.seekTo(ms.coerceIn(0, maxOf(duration, 0)))
        position = player.currentPosition
    }

    fun frameStep(n: Int) {
        player.pause()
        val fps = player.videoFormat?.frameRate?.takeIf { it > 1 } ?: 30f
        seekBy((n * 1000 / fps).toLong())
    }

    fun previous() {
        if (player.currentPosition > 5000 || !player.hasPreviousMediaItem()) seek(0) else player.seekToPreviousMediaItem()
    }

    fun next() = player.seekToNextMediaItem()

    fun setPickedSpeed(v: Float) = Playback.setSpeed(v)

    // ---- 밝기와 소리 (0~1, 소리는 1을 넘으면 키우기)

    fun brightness(): Float = window.attributes.screenBrightness.takeIf { it >= 0 }
        ?: (runCatching { android.provider.Settings.System.getInt(contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f }.getOrDefault(0.5f)).coerceIn(0f, 1f)

    fun setBrightness(v: Float) {
        window.attributes = window.attributes.apply { screenBrightness = v.coerceIn(0.01f, 1f) }
    }

    fun volume(): Float {
        val v = audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        return if (v >= 1f) Playback.boost / 100f else v
    }

    fun setVolume(v: Float) {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val want = Math.round(v.coerceIn(0f, 1f) * max)
        // 방해 금지 등으로 막혀 있으면 그냥 둠
        runCatching { if (want != audio.getStreamVolume(AudioManager.STREAM_MUSIC)) audio.setStreamVolume(AudioManager.STREAM_MUSIC, want, 0) }
        Playback.boost((v * 100).toInt())
    }

    // ---- 자막과 소리 고르기

    private fun loadSubtitles(v: Video, fromPicker: Boolean = false) {
        subJob?.cancel()
        external = emptyList(); externalPick = -1; externalReady = false; needPick = true
        pickedUri = Store.subUri(v.key)
        val picked = pickedUri
        subJob = lifecycleScope.launch {
            val found = withContext(Dispatchers.IO) {
                val list = mutableListOf<SubTrack>()
                if (picked != null) runCatching {
                    val u = Uri.parse(picked)
                    val name = contentResolver.query(u, arrayOf("_display_name"), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "고른 자막"
                    contentResolver.openInputStream(u)!!.use { s -> list += SubtitleParser.parse(readLimited(s), name) }
                }
                Library.subtitlesFor(v).forEach { f -> runCatching { f.inputStream().use { list += SubtitleParser.parse(readLimited(it), f.name) } } }
                list.distinctBy { it.label }
            }
            external = found
            externalReady = true
            autoPickSubtitle()
            if (fromPicker && found.isEmpty()) toast("자막을 읽지 못했어요. srt·smi·ass·vtt 파일인지 확인해 주세요")
        }
    }

    /** 실수로 영상 파일을 골라도 멈추지 않게 20MB까지만 */
    private fun readLimited(s: java.io.InputStream): ByteArray {
        val b = s.readNBytes(20 shl 20)
        require(b.size < (20 shl 20))
        return b
    }

    private fun textGroups() = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT && it.isSupported }

    /** 자막 파일 → 한국어 자막 → 첫 자막 순서로 저절로 고름 */
    private fun autoPickSubtitle() {
        if (!needPick || !externalReady) return
        if (!Store.subOn) { needPick = false; return }
        if (external.isNotEmpty()) { needPick = false; useExternal(0); return }
        val g = textGroups()
        if (tracks.isEmpty) return
        needPick = false
        (g.firstOrNull { it.getTrackFormat(0).language?.startsWith("ko") == true } ?: g.firstOrNull())?.let { useEmbedded(it) }
    }

    private fun useExternal(i: Int) {
        externalPick = i
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        onEmbeddedCues(emptyList())
    }

    private fun useEmbedded(g: Tracks.Group) {
        externalPick = -1
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
    }

    fun subtitleRows(): List<TrackRow> {
        val none = externalPick < 0 && textGroups().none { it.isSelected }
        return listOf(TrackRow("끄기", none) {
            needPick = false; Store.subOn = false; externalPick = -1
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
            onEmbeddedCues(emptyList())
        }) + external.mapIndexed { i, t ->
            TrackRow(t.label, i == externalPick) { needPick = false; Store.subOn = true; useExternal(i) }
        } + textGroups().mapIndexed { i, g ->
            val f = g.getTrackFormat(0)
            TrackRow("영상 안 자막 · " + trackName(f.label, f.language, i), g.isSelected && externalPick < 0) { needPick = false; Store.subOn = true; useEmbedded(g) }
        }
    }

    fun audioRows(): List<TrackRow> = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }.mapIndexed { i, g ->
        val f = g.getTrackFormat(0)
        val ch = when (f.channelCount) { 1 -> "모노"; 2 -> "스테레오"; 6 -> "5.1채널"; 8 -> "7.1채널"; else -> "" }
        val name = listOf(trackName(f.label, f.language, i), ch, f.sampleMimeType?.substringAfter('/')?.uppercase() ?: "").filter { it.isNotEmpty() }.joinToString(" · ")
        TrackRow(if (g.isSupported) name else "$name (재생 못 함)", g.isSelected) {
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
        }
    }

    private fun trackName(label: String?, lang: String?, i: Int): String {
        val l = lang?.takeIf { it != "und" }?.let { Locale.forLanguageTag(it).getDisplayLanguage(Locale.KOREAN) }
        return listOfNotNull(l, label).distinct().joinToString(" ").ifEmpty { "${i + 1}번" }
    }

    fun changeSubOffset(ms: Long) {
        subOffset = ms
        subKey?.let { Store.saveSub(it, pickedUri, ms) }
    }

    // ---- 화면

    private var manualRotation = false

    private var halfFolded = false

    private fun fitOrientation() {
        // 반쯤 접어 세워 두면 위쪽엔 영상, 아래쪽엔 단추가 오게 세로로
        if (halfFolded) { requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT; return }
        val s = videoSize
        if (s.width == 0) return
        val wide = s.width * s.pixelWidthHeightRatio >= s.height
        requestedOrientation = if (wide) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
    }

    fun rotate() {
        manualRotation = true
        val wide = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        requestedOrientation = if (wide) ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    }

    fun systemBars(show: Boolean) {
        WindowInsetsControllerCompat(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (show) show(WindowInsetsCompat.Type.systemBars()) else hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun keepScreen(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    fun capture() {
        val sv = surface ?: return
        val s = videoSize
        if (s.width == 0 || !sv.holder.surface.isValid) return
        val bmp = Bitmap.createBitmap(Math.round(s.width * s.pixelWidthHeightRatio), s.height, Bitmap.Config.ARGB_8888)
        val name = "${title}_${clock(player.currentPosition).replace(':', '-')}"
        PixelCopy.request(sv, bmp, { r ->
            if (r != PixelCopy.SUCCESS) { Log.w("Player", "PixelCopy $r"); toast("장면을 저장하지 못했어요"); return@request }
            lifecycleScope.launch {
                val ok = withContext(Dispatchers.IO) { runCatching { savePicture(bmp, name) }.onFailure { Log.w("Player", "장면 저장", it) }.isSuccess }
                toast(if (ok) "갤러리의 '내 플레이어' 앨범에 저장했어요" else "장면을 저장하지 못했어요")
            }
        }, Handler(Looper.getMainLooper()))
    }

    private fun savePicture(b: Bitmap, name: String) {
        val u = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "$name.jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/내 플레이어")
        })!!
        contentResolver.openOutputStream(u)!!.use { check(b.compress(Bitmap.CompressFormat.JPEG, 95, it)) }
    }

    fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    // ---- 작은 창(PIP), 나갈 때

    private fun pipParams(): PictureInPictureParams {
        val s = videoSize
        val w = if (s.width > 0) s.width * s.pixelWidthHeightRatio / s.height else 16f / 9
        val b = PictureInPictureParams.Builder().setAspectRatio(Rational((w.coerceIn(0.42f, 2.38f) * 1000).toInt(), 1000))
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(Store.leave == "pip" && player.playWhenReady && error == null)
        return b.build()
    }

    fun updatePip() {
        runCatching { setPictureInPictureParams(pipParams()) }
    }

    fun enterPip() {
        if (runCatching { enterPictureInPictureMode(pipParams()) }.getOrDefault(false).not()) toast("작은 창을 쓸 수 없어요. 휴대폰 설정에서 PIP를 허용해 주세요")
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < 31 && Store.leave == "pip" && player.isPlaying) enterPip()
    }

    override fun onPictureInPictureModeChanged(isIn: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isIn, newConfig)
        inPip = isIn
        // 작은 창을 X로 닫으면 여기로 옴
        if (!isIn && lifecycle.currentState == Lifecycle.State.CREATED) { player.pause(); finish() }
    }

    override fun onStop() {
        super.onStop()
        if (Store.leave != "audio") player.pause()
        Playback.save()
    }

    override fun onDestroy() {
        player.removeListener(listener)
        if (isFinishing) { player.pause(); Playback.save() }
        controller?.let { MediaController.releaseFuture(it) }
        Playback.screens--
        Playback.releaseIfUnused()
        super.onDestroy()
    }
}
