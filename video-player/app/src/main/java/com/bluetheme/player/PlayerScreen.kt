package com.bluetheme.player

import android.graphics.Typeface
import android.text.Html
import android.util.TypedValue
import android.view.Gravity
import android.view.SurfaceView
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.Player
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

private enum class Panel { SPEED, SUBTITLE, AUDIO, MORE, QUEUE }
private enum class Drag { NONE, SEEK, BRIGHT, VOLUME, HOLD, ZOOM }

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(a: PlayerActivity) = AppTheme(dark = true) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    var controls by remember { mutableStateOf(true) }
    var locked by remember { mutableStateOf(false) }
    var panel by remember { mutableStateOf<Panel?>(null) }
    var touched by remember { mutableIntStateOf(0) }       // 만질 때마다 올라가서 숨기는 시간을 다시 셈
    var hint by remember { mutableStateOf<Pair<Int, String>?>(null) }  // 가운데 안내 (그림, 글)
    var scrub by remember { mutableStateOf<Long?>(null) }
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    val flex = a.foldY > 0

    LaunchedEffect(a.itemIndex) { zoom = 1f; pan = Offset.Zero }
    LaunchedEffect(controls, touched, a.playing, panel, flex, scrub) {
        if (controls && a.playing && panel == null && !flex && scrub == null) { delay(3500); controls = false }
    }
    LaunchedEffect(controls, a.inPip) { a.systemBars(false) }
    BackHandler(panel != null) { panel = null }
    BackHandler(locked && panel == null) { controls = true; hint = R.drawable.ic_lock to "잠겨 있어요. 자물쇠를 눌러 풀어 주세요"; scope.launch { delay(1200); hint = null } }

    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val foldDp = with(density) { a.foldY.toDp() }
        val videoArea = if (flex) Modifier.fillMaxWidth().height(foldDp) else Modifier.fillMaxSize()

        VideoSurface(a, videoArea, zoom, pan, controls && !flex)

        if (!a.inPip) {
            // 손짓: 두 번 누르기, 길게 누르기, 좌우·위아래로 끌기, 벌리기
            Box(Modifier.fillMaxSize().pointerInput(locked, flex) {
                var lastTap = 0L
                var lastX = 0f
                var hideHint: Job? = null
                var tapJob: Job? = null
                fun show(icon: Int, text: String, keep: Boolean = false) {
                    hideHint?.cancel(); hint = icon to text
                    if (!keep) hideHint = scope.launch { delay(700); hint = null }
                }
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val w = size.width.toFloat()
                    val h = size.height.toFloat()
                    if (locked) {
                        do { val e = awaitPointerEvent() } while (e.changes.any { it.pressed })
                        controls = !controls
                        return@awaitEachGesture
                    }
                    var mode = Drag.NONE
                    var moved = Offset.Zero
                    var base = 0f
                    var startPos = 0L
                    var target = 0L
                    val edge = 24.dp.toPx()
                    // 가장자리에서 시작한 것은 휴대폰의 뒤로가기·알림창 손짓일 수 있음
                    val atEdge = down.position.x < edge || down.position.x > w - edge || down.position.y < edge || down.position.y > h - edge
                    var normalSpeed = 1f
                    // 화면이 버벅여 늦게 전해져도 짧은 터치를 길게 누른 것으로 보지 않게, 시각은 터치가 일어난 때로 셈
                    val until = down.uptimeMillis + 450
                    var upAt = down.uptimeMillis
                    try {
                        while (true) {
                            val e = if (mode == Drag.NONE) {
                                val left = until - android.os.SystemClock.uptimeMillis()
                                try {
                                    withTimeout(left.coerceAtLeast(80)) { awaitPointerEvent() }
                                } catch (_: PointerEventTimeoutCancellationException) {
                                    if (a.player.isPlaying) {
                                        mode = Drag.HOLD
                                        normalSpeed = a.player.playbackParameters.speed
                                        a.player.setPlaybackSpeed(Store.holdSpeed)
                                        show(R.drawable.ic_fast_forward, "${Speed.label(Store.holdSpeed)}로 보는 중", keep = true)
                                    }
                                    awaitPointerEvent()
                                }
                            } else awaitPointerEvent()
                            val pressed = e.changes.filter { it.pressed }
                            if (pressed.isEmpty()) { upAt = e.changes.first().uptimeMillis; break }
                            if (pressed.size >= 2 && (mode == Drag.NONE || mode == Drag.ZOOM)) {
                                mode = Drag.ZOOM
                                val z = (zoom * e.calculateZoom()).coerceIn(1f, 5f)
                                zoom = z
                                val lim = Offset(w * (z - 1) / 2, h * (z - 1) / 2)
                                val p = pan + e.calculatePan()
                                pan = Offset(p.x.coerceIn(-lim.x, lim.x), p.y.coerceIn(-lim.y, lim.y))
                                show(R.drawable.ic_aspect_ratio, "${(z * 100).toInt()}%")
                                e.changes.forEach { it.consume() }
                                continue
                            }
                            val c = pressed.first()
                            if (c.positionChanged()) moved += c.position - c.previousPosition
                            if (mode == Drag.NONE && !atEdge && moved.getDistance() > viewConfiguration.touchSlop * 1.3f) {
                                if (abs(moved.x) > abs(moved.y)) {
                                    if (a.duration > 0) { mode = Drag.SEEK; startPos = a.player.currentPosition }
                                } else if (down.position.x < w / 2) { mode = Drag.BRIGHT; base = a.brightness() }
                                else { mode = Drag.VOLUME; base = a.volume() }
                                moved = Offset.Zero
                            }
                            when (mode) {
                                Drag.SEEK -> {
                                    // 화면 끝에서 끝까지 끌면 2분 (짧은 영상은 전체 길이)
                                    target = (startPos + moved.x / w * minOf(120_000L, a.duration)).toLong().coerceIn(0, a.duration)
                                    scrub = target
                                    a.seek(target, fast = true)
                                    val d = (target - startPos) / 1000
                                    show(if (d < 0) R.drawable.ic_fast_rewind else R.drawable.ic_fast_forward, "${clock(target)}  (${if (d < 0) "-" else "+"}${clock(abs(d) * 1000)})", keep = true)
                                }
                                Drag.BRIGHT -> {
                                    val v = (base - moved.y / h * 1.3f).coerceIn(0.01f, 1f)
                                    a.setBrightness(v)
                                    show(R.drawable.ic_brightness_6, "밝기 ${(v * 100).toInt()}%", keep = true)
                                }
                                Drag.VOLUME -> {
                                    val v = (base - moved.y / h * 1.3f).coerceIn(0f, 2f)
                                    a.setVolume(v)
                                    show(R.drawable.ic_volume_up, if (v > 1.005f) "소리 키우기 ${(v * 100).toInt()}%" else "소리 ${(v * 100).toInt()}%", keep = true)
                                }
                                else -> {}
                            }
                            if (mode != Drag.NONE) e.changes.forEach { it.consume() }
                        }
                    } finally {
                        // 손을 떼거나 중간에 끊겨도 원래대로
                        if (mode == Drag.HOLD) a.player.setPlaybackSpeed(normalSpeed)
                        if (mode == Drag.SEEK) { a.seek(target); scrub = null }
                        if (mode != Drag.NONE && mode != Drag.ZOOM) { hideHint?.cancel(); hint = null }
                    }
                    val short = upAt - down.uptimeMillis <= 450
                    if ((mode != Drag.NONE && !(mode == Drag.HOLD && short)) || moved.getDistance() > viewConfiguration.touchSlop * 1.3f) return@awaitEachGesture
                    if (!short) return@awaitEachGesture
                    val now = down.uptimeMillis
                    val x = down.position.x
                    val side = if (x < w * 0.35f) -1 else if (x > w * 0.65f) 1 else 0
                    if (now - lastTap < 320 && abs(x - lastX) < w * 0.25f) {
                        tapJob?.cancel()
                        // 이어서 톡톡 누르면 계속 건너뜀
                        lastTap = if (side == 0) 0 else now
                        when (side) {
                            0 -> a.togglePlay()
                            else -> {
                                a.seekBy(side * Store.seekSec * 1000L)
                                show(if (side < 0) R.drawable.ic_fast_rewind else R.drawable.ic_fast_forward, "${Store.seekSec}초")
                            }
                        }
                    } else {
                        lastTap = now
                        tapJob = scope.launch { delay(250); if (flex) controls = true else controls = !controls; touched++ }
                    }
                    lastX = x
                }
            })

            hint?.let { (icon, text) ->
                Box(videoArea) {
                    Row(
                        Modifier.align(Alignment.TopCenter).padding(top = 72.dp).clip(RoundedCornerShape(24.dp)).background(Color(0xCC15181E)).padding(horizontal = 18.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(painterResource(icon), null, tint = Color.White, modifier = Modifier.size(22.dp))
                        Spacer(Modifier.width(10.dp))
                        Text(text, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            a.error?.let {
                Column(videoArea.wrapContentSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(it, color = Color.White, fontSize = 16.sp)
                    if (a.hasNext) TextButton({ a.next(); a.player.prepare(); a.player.play() }) { Text("다음 동영상 보기") }
                }
            }
            if (a.buffering && a.error == null && scrub == null) Box(videoArea) { CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White) }

            AnimatedVisibility(controls || flex, enter = fadeIn(), exit = fadeOut()) {
                if (locked) Box(Modifier.fillMaxSize().safe()) {
                    FilledTonalButton({ locked = false; touched++ }, Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp)) {
                        Icon(painterResource(R.drawable.ic_lock_open), null); Spacer(Modifier.width(8.dp)); Text("잠금 풀기")
                    }
                } else Controls(
                    a, Modifier.fillMaxSize().padding(top = foldDp), flex, scrub,
                    onScrub = { scrub = it; if (it != null) a.seek(it, fast = true) },
                    onScrubEnd = { scrub?.let { a.seek(it) }; scrub = null },
                    onLock = { locked = true; touched++ },
                    onPanel = { panel = it },
                    onTouch = { touched++ },
                )
            }

            panel?.let { p ->
                Box(Modifier.fillMaxSize().background(Color(0x66000000)).clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) { panel = null })
                val wide = maxWidth > maxHeight
                Surface(
                    Modifier
                        .align(if (wide) Alignment.CenterEnd else Alignment.BottomCenter)
                        .then(if (wide) Modifier.width(400.dp).fillMaxHeight() else Modifier.fillMaxWidth().heightIn(max = maxHeight * 0.7f))
                        .safe().padding(12.dp),
                    shape = RoundedCornerShape(24.dp), color = Color(0xF21A1E26)
                ) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp)) {
                        when (p) {
                            Panel.SPEED -> SpeedPanel(a)
                            Panel.SUBTITLE -> SubtitlePanel(a)
                            Panel.AUDIO -> { PanelTitle("소리 고르기"); a.audioRows().ifEmpty { null }?.forEach { PickRow(it) } ?: Text("소리가 없는 영상이에요") }
                            Panel.QUEUE -> QueuePanel(a) { panel = null }
                            Panel.MORE -> MorePanel(a, { panel = it }) { panel = null }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Modifier.safe() = windowInsetsPadding(WindowInsets.displayCutout.union(WindowInsets.systemBars))

/** 영상과 자막을 그리는 곳 */
@OptIn(UnstableApi::class)
@Composable
private fun VideoSurface(a: PlayerActivity, modifier: Modifier, zoom: Float, pan: Offset, controls: Boolean) {
    var frame by remember { mutableStateOf<AspectRatioFrameLayout?>(null) }
    var subs by remember { mutableStateOf<SubtitleView?>(null) }
    val size = a.videoSize
    val fit = Store.fit
    val subSize = Store.subSize
    val box = Store.subBox
    val lift = Store.subLift
    BoxWithConstraints(modifier) {
        val w = constraints.maxWidth
        val h = constraints.maxHeight
        AndroidView({ c ->
            FrameLayout(c).apply {
                clipChildren = true
                val f = AspectRatioFrameLayout(c)
                val s = SurfaceView(c)
                f.addView(s, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                addView(f, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT, Gravity.CENTER))
                val t = SubtitleView(c)
                addView(t, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                a.surface = s
                a.player.setVideoSurfaceView(s)
                a.onEmbeddedCues = { t.setCues(it) }
                t.setCues(a.player.currentCues.cues)
                frame = f; subs = t
            }
        }, Modifier.fillMaxSize(), onRelease = { a.surface?.let { s -> a.player.clearVideoSurfaceView(s) }; a.onEmbeddedCues = {}; a.surface = null }) {
            frame?.apply {
                if (size.width > 0) setAspectRatio(size.width * size.pixelWidthHeightRatio / size.height)
                resizeMode = when (fit) {
                    "fill" -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                    "stretch" -> AspectRatioFrameLayout.RESIZE_MODE_FILL
                    else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                }
                scaleX = zoom; scaleY = zoom; translationX = pan.x; translationY = pan.y
            }
            subs?.apply {
                val dm = resources.displayMetrics
                if (a.inPip) setFractionalTextSize(0.07f) else setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subSize.toFloat())
                setApplyEmbeddedFontSizes(false)
                setStyle(CaptionStyleCompat(
                    android.graphics.Color.WHITE, if (box) 0xB3000000.toInt() else 0, 0,
                    CaptionStyleCompat.EDGE_TYPE_OUTLINE, android.graphics.Color.BLACK, Typeface.DEFAULT_BOLD
                ))
                setBottomPaddingFraction(lift / 100f)
                // 세로로 볼 때는 화면 맨 아래 말고 영상 바로 밑에
                val videoH = if (size.width > 0 && fit == "fit") w * size.height / (size.width * size.pixelWidthHeightRatio) else h.toFloat()
                val gap = ((h - videoH) / 2 - 72 * dm.density).toInt()
                // 단추가 떠 있는 동안은 그 위로
                val floor = if (controls) (112 * dm.density).toInt() else 0
                setPadding(0, 0, 0, maxOf(if (h > w) gap else 0, floor))
            }
        }
    }
    // 자막 파일은 직접 시각을 맞춰 보여 줌 (그래야 싱크를 바로 고칠 수 있음)
    val track = a.external.getOrNull(a.externalPick)
    LaunchedEffect(track, subs) {
        val t = subs ?: return@LaunchedEffect
        if (track == null) return@LaunchedEffect
        var shown: List<SubCue>? = null
        try {
            while (true) {
                val now = track.at(a.player.currentPosition - a.subOffset)
                // 바뀔 때만 다시 그림
                if (now != shown) {
                    shown = now
                    t.setCues(now.map { Cue.Builder().setText(Html.fromHtml(it.text.replace("\n", "<br>"), Html.FROM_HTML_MODE_COMPACT)).build() })
                }
                delay(80)
            }
        } finally { t.setCues(emptyList()) }
    }
}

@Composable
private fun Btn(icon: Int, desc: String, size: Dp = 48.dp, on: Boolean = false, enabled: Boolean = true, click: () -> Unit) {
    IconButton(click, Modifier.size(size), enabled = enabled) {
        Icon(painterResource(icon), desc, Modifier.size(size * 0.54f), tint = if (!enabled) Color(0x55FFFFFF) else if (on) Accent else Color.White)
    }
}

@Composable
private fun Controls(
    a: PlayerActivity, modifier: Modifier, flex: Boolean, scrub: Long?, onScrub: (Long?) -> Unit, onScrubEnd: () -> Unit,
    onLock: () -> Unit, onPanel: (Panel) -> Unit, onTouch: () -> Unit,
) {
    Box(modifier) {
        if (!flex) {
            Box(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(110.dp).background(Brush.verticalGradient(listOf(Color(0xB3000000), Color.Transparent))))
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(170.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000)))))
        }
        Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().safe().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Btn(R.drawable.ic_arrow_back, "뒤로") { a.finish() }
            Text(a.title, Modifier.weight(1f).padding(horizontal = 6.dp).basicMarquee(), color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            Btn(R.drawable.ic_subtitles, "자막") { onPanel(Panel.SUBTITLE) }
            Btn(R.drawable.ic_audiotrack, "소리 고르기") { onPanel(Panel.AUDIO) }
            Btn(R.drawable.ic_more_vert, "더보기") { onPanel(Panel.MORE) }
        }
        Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Btn(R.drawable.ic_skip_previous, "이전 동영상", 52.dp) { a.previous(); onTouch() }
            Btn(R.drawable.ic_fast_rewind, "${Store.seekSec}초 뒤로", 52.dp) { a.seekBy(-Store.seekSec * 1000L); onTouch() }
            Box(Modifier.size(76.dp).clip(CircleShape).background(Color(0x59000000)).clickable { a.togglePlay(); onTouch() }, Alignment.Center) {
                Icon(painterResource(if (a.ended) R.drawable.ic_replay else if (a.playing) R.drawable.ic_pause else R.drawable.ic_play_arrow), if (a.playing) "멈춤" else "재생", Modifier.size(48.dp), tint = Color.White)
            }
            Btn(R.drawable.ic_fast_forward, "${Store.seekSec}초 앞으로", 52.dp) { a.seekBy(Store.seekSec * 1000L); onTouch() }
            Btn(R.drawable.ic_skip_next, "다음 동영상", 52.dp, enabled = a.hasNext) { a.next(); onTouch() }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().safe().padding(horizontal = 16.dp, vertical = 4.dp)) {
            val pos = scrub ?: a.position
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(clock(pos), color = Color.White, fontSize = 13.sp)
                Slider(
                    value = pos.toFloat().coerceIn(0f, maxOf(a.duration, 1L).toFloat()), valueRange = 0f..maxOf(a.duration, 1L).toFloat(),
                    onValueChange = { onScrub(it.toLong()) }, onValueChangeFinished = onScrubEnd,
                    modifier = Modifier.weight(1f).padding(horizontal = 10.dp),
                )
                var left by remember { mutableStateOf(false) }
                Text(if (left) "-" + clock(a.duration - pos) else clock(a.duration), Modifier.clickable { left = !left; onTouch() }, color = Color.White, fontSize = 13.sp)
            }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Btn(R.drawable.ic_lock, "화면 잠금") { onLock() }
                TextButton({ onPanel(Panel.SPEED) }) {
                    Icon(painterResource(R.drawable.ic_speed), "재생 속도", tint = if (a.speed != 1f) Accent else Color.White)
                    Spacer(Modifier.width(6.dp))
                    Text(Speed.label(a.speed), color = if (a.speed != 1f) Accent else Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                if (Playback.loopA != null) TextButton({ Playback.loopA = null; Playback.loopB = null; onTouch() }) { Text(if (Playback.loopB == null) "A부터…" else "A-B 끄기", color = Accent) }
                Btn(R.drawable.ic_aspect_ratio, "화면 비율") {
                    Store.fit = when (Store.fit) { "fit" -> "fill"; "fill" -> "stretch"; else -> "fit" }
                    a.toast(when (Store.fit) { "fit" -> "화면에 맞춤"; "fill" -> "꽉 채우기"; else -> "늘리기" }); onTouch()
                }
                Btn(R.drawable.ic_screen_rotation, "화면 돌리기") { a.rotate(); onTouch() }
                Btn(R.drawable.ic_picture_in_picture_alt, "작은 창으로") { a.enterPip() }
            }
        }
    }
}

@Composable
fun PanelTitle(s: String) = Text(s, Modifier.padding(bottom = 12.dp), fontSize = 19.sp, fontWeight = FontWeight.Bold)

@Composable
private fun PickRow(r: TrackRow) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { r.pick() }.padding(vertical = 12.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(r.label, Modifier.weight(1f), color = if (r.selected) Accent else MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (r.selected) Icon(painterResource(R.drawable.ic_check), "고름", tint = Accent)
    }
}

/** −, 값, + 단추. 길게 누르고 있으면 계속 바뀜 */
@Composable
fun Stepper(label: String, value: String, desc: String, onStep: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (label.isNotEmpty()) Text(label, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
        HoldButton(R.drawable.ic_remove, "$desc 줄이기") { onStep(-1) }
        Text(value, Modifier.widthIn(min = 84.dp).wrapContentWidth(), fontWeight = FontWeight.Bold, fontSize = if (label.isEmpty()) 28.sp else 16.sp)
        HoldButton(R.drawable.ic_add, "$desc 늘리기") { onStep(1) }
        if (label.isEmpty()) Spacer(Modifier.weight(1f))
    }
}

@Composable
private fun HoldButton(icon: Int, desc: String, step: () -> Unit) {
    val now by rememberUpdatedState(step)
    val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    var repeated by remember { mutableStateOf(false) }
    LaunchedEffect(src) {
        var job: Job? = null
        src.interactions.collect {
            job?.cancel()
            if (it is androidx.compose.foundation.interaction.PressInteraction.Press) {
                repeated = false
                job = launch { delay(400); while (true) { repeated = true; now(); delay(90) } }
            }
        }
    }
    FilledTonalIconButton({ if (!repeated) now() }, interactionSource = src) { Icon(painterResource(icon), desc) }
}

@Composable
fun Chips(options: List<Pair<String, Boolean>>, onPick: (Int) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEachIndexed { i, (t, on) -> FilterChip(on, { onPick(i) }, { Text(t) }) }
    }
}

@Composable
fun SwitchRow(label: String, sub: String?, on: Boolean, set: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { set(!on) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(label)
            if (sub != null) Text(sub, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(on, set)
    }
}

@Composable
private fun SpeedPanel(a: PlayerActivity) {
    PanelTitle("재생 속도")
    Stepper("", Speed.label(a.speed), "속도") { a.setPickedSpeed(Speed.step(a.player.playbackParameters.speed, it)) }
    Slider(
        Speed.toUnits(a.speed).toFloat(), { a.setPickedSpeed(Speed.fromUnits(Math.round(it))) }, Modifier.padding(vertical = 4.dp),
        valueRange = Speed.MIN.toFloat()..Speed.MAX.toFloat(),
    )
    val list = listOf(0.5f, 0.75f, 1f, 1.1f, 1.25f, 1.5f, 1.75f, 2f, 3f)
    Chips(list.map { Speed.label(it) to (Speed.toUnits(it) == Speed.toUnits(a.speed)) }) { a.setPickedSpeed(list[it]) }
    Text("+ − 는 0.05씩 바뀌고, 누르고 있으면 계속 바뀌어요.", Modifier.padding(top = 8.dp), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Spacer(Modifier.height(12.dp))
    SwitchRow("속도 기억하기", "다음 동영상도 이 속도로 틀어요", Store.keepSpeed) { Store.keepSpeed = it }
    Stepper("길게 누를 때 속도", Speed.label(Store.holdSpeed), "길게 누를 때 속도") { Store.holdSpeed = Speed.step(Store.holdSpeed, it) }
}

@Composable
private fun SubtitlePanel(a: PlayerActivity) {
    PanelTitle("자막")
    a.subtitleRows().forEach { PickRow(it) }
    OutlinedButton({ a.chooseSubtitleFile() }, Modifier.fillMaxWidth().padding(vertical = 8.dp)) { Text("자막 파일 고르기 (srt·smi·ass·vtt)") }
    if (a.externalPick >= 0) {
        val s = a.subOffset / 1000.0
        Stepper("싱크", if (a.subOffset == 0L) "0.0초" else "%+.1f초".format(s), "싱크") { a.changeSubOffset(a.subOffset + it * 100) }
        Text("자막이 말보다 빠르면 +, 늦으면 − 를 눌러 주세요.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Stepper("글자 크기", "${Store.subSize}", "글자 크기") { Store.subSize = (Store.subSize + it).coerceIn(10, 60) }
    Stepper("위치 올리기", "${Store.subLift}%", "위치") { Store.subLift = (Store.subLift + it).coerceIn(0, 80) }
    SwitchRow("글자 뒤에 검은 바탕", null, Store.subBox) { Store.subBox = it }
}

@Composable
private fun QueuePanel(a: PlayerActivity, close: () -> Unit) {
    PanelTitle("재생 목록 (${Playback.queue.size}개)")
    // 많을 때는 지금 것 앞뒤만
    val from = maxOf(0, a.itemIndex - 20)
    Playback.queue.drop(from).take(80).forEachIndexed { n, v ->
        PickRow(TrackRow(v.title, from + n == a.itemIndex) { a.player.seekToDefaultPosition(from + n); a.player.play(); close() })
    }
}

@Composable
private fun MoreRow(icon: Int, label: String, value: String = "", on: Boolean = false, click: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = click).padding(vertical = 13.dp, horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(icon), null, tint = if (on) Accent else MaterialTheme.colorScheme.onSurface)
        Spacer(Modifier.width(14.dp))
        Text(label, Modifier.weight(1f))
        Text(value, color = if (on) Accent else MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp)
    }
}

@Composable
private fun MorePanel(a: PlayerActivity, go: (Panel) -> Unit, close: () -> Unit) {
    PanelTitle("더보기")
    MoreRow(R.drawable.ic_playlist_play, "재생 목록", "${a.itemIndex + 1} / ${Playback.queue.size}") { go(Panel.QUEUE) }
    MoreRow(R.drawable.ic_repeat, "반복", when (a.repeat) { Player.REPEAT_MODE_ONE -> "이 영상만"; Player.REPEAT_MODE_ALL -> "목록 전체"; else -> "끔" }, a.repeat != Player.REPEAT_MODE_OFF) {
        a.player.repeatMode = when (a.repeat) { Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ONE; Player.REPEAT_MODE_ONE -> Player.REPEAT_MODE_ALL; else -> Player.REPEAT_MODE_OFF }
    }
    MoreRow(R.drawable.ic_shuffle, "섞어 재생", if (a.shuffle) "켬" else "끔", a.shuffle) { a.player.shuffleModeEnabled = !a.shuffle }
    val la = Playback.loopA
    val lb = Playback.loopB
    MoreRow(R.drawable.ic_repeat, "구간 반복 (A-B)", if (la == null) "여기를 시작으로" else if (lb == null) "${clock(la)}부터 · 여기를 끝으로" else "${clock(la)}~${clock(lb)} · 끄기", la != null) {
        val p = a.player.currentPosition
        when {
            la == null -> { Playback.loopA = p; a.toast("시작을 정했어요. 끝낼 곳에서 다시 눌러 주세요"); close() }
            lb == null -> if (p > la + 500) { Playback.loopB = p; close() } else a.toast("시작보다 뒤에서 눌러 주세요")
            else -> { Playback.loopA = null; Playback.loopB = null }
        }
    }
    MoreRow(R.drawable.ic_photo_camera, "이 장면 사진으로 저장") { a.capture(); close() }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("한 장면씩 보기", Modifier.weight(1f).padding(start = 4.dp))
        FilledTonalIconButton({ a.frameStep(-1) }) { Icon(painterResource(R.drawable.ic_skip_previous), "한 장면 뒤로") }
        FilledTonalIconButton({ a.frameStep(1) }) { Icon(painterResource(R.drawable.ic_skip_next), "한 장면 앞으로") }
    }
    HorizontalDivider(Modifier.padding(vertical = 10.dp))
    val at = Playback.sleepAt
    Text("잠자기 예약" + if (at != null) " · ${(at - System.currentTimeMillis()) / 60000 + 1}분 남음" else if (Playback.sleepAtEnd) " · 이 영상까지만" else "")
    val mins = listOf(15, 30, 60, 90)
    Chips(listOf("끔" to (at == null && !Playback.sleepAtEnd), "이 영상까지" to Playback.sleepAtEnd) + mins.map { "${it}분" to false }) { i ->
        Playback.sleepAtEnd = i == 1
        Playback.sleepAt = if (i >= 2) System.currentTimeMillis() + mins[i - 2] * 60_000L else null
        Playback.applyEndRule()
        if (i >= 2) a.toast("${mins[i - 2]}분 뒤에 멈출게요")
    }
    LeaveChoice { a.updatePip() }
    SwitchRow("다음 동영상 저절로 틀기", null, Store.autoNext) { Store.autoNext = it; Playback.applyEndRule() }
}

@Composable
fun LeaveChoice(changed: () -> Unit = {}) {
    Text("화면을 끄거나 다른 앱으로 가면", Modifier.padding(top = 10.dp))
    val keys = listOf("pip", "audio", "pause")
    Chips(listOf("작은 창", "소리만 계속", "멈춤").mapIndexed { i, t -> t to (Store.leave == keys[i]) }) { Store.leave = keys[it]; changed() }
}
