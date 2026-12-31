package com.bluetheme.player

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.LruCache
import android.util.Size
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

val Accent = Color(0xFF6FA8FF)

@Composable
fun AppTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val scheme = if (dark) darkColorScheme(
        primary = Accent, onPrimary = Color(0xFF06224F), primaryContainer = Color(0xFF1F4FA8), onPrimaryContainer = Color(0xFFE3EDFF), secondaryContainer = Color(0xFF26364F), onSecondaryContainer = Color(0xFFD6E5FF),
        background = Color(0xFF0E1116), surface = Color(0xFF0E1116), onSurface = Color(0xFFE8EBF0), onSurfaceVariant = Color(0xFF9BA5B4),
    ) else lightColorScheme(
        primary = Color(0xFF2B62D9), primaryContainer = Color(0xFF2B62D9), onPrimaryContainer = Color.White, secondaryContainer = Color(0xFFDDE8FF), onSecondaryContainer = Color(0xFF12336F),
        background = Color(0xFFF7F8FB), surface = Color(0xFFF7F8FB), onSurface = Color(0xFF14181F), onSurfaceVariant = Color(0xFF5C6675),
    )
    MaterialTheme(scheme) { CompositionLocalProvider(LocalContentColor provides scheme.onSurface, content = content) }
}

class MainActivity : ComponentActivity() {
    var videos by mutableStateOf<List<Video>?>(null)
    /** all: 모두 허용, some: 고른 것만, none */
    var access by mutableStateOf("none")
    var allFiles by mutableStateOf(false)
    private var afterOk: (() -> Unit)? = null

    private val ask = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        reload()
        // 두 번 거절하면 창이 안 뜨므로 설정으로 보냄
        if (access == "none" && r.isNotEmpty() && permissions().none { shouldShowRequestPermissionRationale(it) }) openAppSettings()
    }
    private val confirm = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        val f = afterOk
        afterOk = null
        if (it.resultCode == Activity.RESULT_OK) f?.invoke()
    }

    private fun permissions() = when {
        Build.VERSION.SDK_INT >= 34 -> arrayOf(Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_VIDEO)
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    fun requestAccess() = ask.launch(permissions())

    private fun openAppSettings() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))

    fun requestAllFiles() {
        runCatching { startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName"))) }
            .onFailure { startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent { AppTheme { Home(this) } }
    }

    override fun onResume() {
        super.onResume()
        reload()
    }

    fun reload() {
        fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
        allFiles = Environment.isExternalStorageManager()
        access = when {
            allFiles || has(permissions()[0]) -> "all"
            Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) -> "some"
            else -> "none"
        }
        if (access == "none") { videos = null; return }
        lifecycleScope.launch { videos = withContext(Dispatchers.IO) { runCatching { Library.load(this@MainActivity) }.getOrDefault(emptyList()) } }
    }

    fun play(list: List<Video>, at: Int, fromStart: Boolean = false) {
        Playback.open(this, list, at, fromStart)
        startActivity(Intent(this, PlayerActivity::class.java))
    }

    fun share(list: List<Video>) {
        val i = if (list.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, list[0].uri)
        else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(list.map { it.uri }))
        startActivity(Intent.createChooser(i.setType("video/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
    }

    /** 지울지는 안드로이드가 확인 창으로 한 번 더 물어봄 */
    fun delete(list: List<Video>, done: () -> Unit) {
        afterOk = { list.forEach { Store.forget(it.key) }; done(); reload() }
        confirm.launch(IntentSenderRequest.Builder(MediaStore.createDeleteRequest(contentResolver, list.map { it.uri }).intentSender).build())
    }

    fun rename(v: Video, title: String) {
        val name = title.trim().replace(Regex("[\\\\/:*?\"<>|\n]"), "_") + v.name.removePrefix(v.title)
        if (title.isBlank() || name == v.name) return
        afterOk = {
            val ok = runCatching { contentResolver.update(v.uri, ContentValues().apply { put(MediaStore.Video.Media.DISPLAY_NAME, name) }, null, null) > 0 }.getOrDefault(false)
            if (ok) Store.rename(v.key, v.copy(name = name).key)
            else Toast.makeText(this, "이름을 바꾸지 못했어요. 같은 이름이 있는지 확인해 주세요", Toast.LENGTH_SHORT).show()
            reload()
        }
        confirm.launch(IntentSenderRequest.Builder(MediaStore.createWriteRequest(contentResolver, listOf(v.uri)).intentSender).build())
    }
}

private object Thumbs {
    private val cache = object : LruCache<String, Bitmap>(48 shl 20) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private val gate = Semaphore(4)
    fun cached(v: Video): Bitmap? = cache.get(v.key)
    suspend fun load(c: Context, v: Video): Bitmap? = cached(v) ?: gate.withPermit {
        withContext(Dispatchers.IO) { runCatching { c.contentResolver.loadThumbnail(v.uri, Size(480, 270), null) }.getOrNull() }?.also { cache.put(v.key, it) }
    }
}

@Composable
private fun Thumb(v: Video, modifier: Modifier) {
    val c = LocalContext.current
    val bmp by produceState(Thumbs.cached(v), v.key) { value = Thumbs.load(c, v) }
    val p = remember(v.key, Store.version.intValue) { Store.progressOf(v.key) }
    Box(modifier.aspectRatio(16f / 9).clip(RoundedCornerShape(12.dp)).background(Color(0xFF232936))) {
        bmp?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            ?: Icon(painterResource(R.drawable.ic_movie), null, Modifier.align(Alignment.Center), tint = Color(0xFF6B7688))
        if (v.duration > 0) Tag(clock(v.duration), Modifier.align(Alignment.BottomEnd).padding(6.dp))
        if (p?.done == true) Tag("다 봤어요", Modifier.align(Alignment.TopStart).padding(6.dp))
        if (p != null && p.fraction > 0.01f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color(0x66000000))) {
            Box(Modifier.fillMaxWidth(p.fraction).fillMaxHeight().background(Accent))
        }
    }
}

@Composable
private fun Tag(s: String, m: Modifier) = Text(s, m.clip(RoundedCornerShape(6.dp)).background(Color(0xB3000000)).padding(horizontal = 6.dp, vertical = 2.dp), color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)

private val SORTS = listOf("new" to "최근에 받은 순", "old" to "오래된 순", "name" to "이름 순", "size" to "큰 파일 순", "long" to "긴 영상 순")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
private fun Home(a: MainActivity) {
    var tab by remember { mutableIntStateOf(0) }
    var folder by remember { mutableStateOf<Long?>(null) }
    var query by remember { mutableStateOf<String?>(null) }
    var picked by remember { mutableStateOf<Set<Uri>>(emptySet()) }
    var menuFor by remember { mutableStateOf<Video?>(null) }
    var infoFor by remember { mutableStateOf<Video?>(null) }
    var renameFor by remember { mutableStateOf<Video?>(null) }
    var settings by remember { mutableStateOf(false) }
    val ver = Store.version.intValue

    if (settings) { BackHandler { settings = false }; SettingsPage(a) { settings = false }; return }

    val all = remember(a.videos, Store.sort) { Library.sorted(a.videos ?: emptyList(), Store.sort) }
    val folders = remember(all) { all.groupBy { it.folderId }.map { (id, l) -> Folder(id, l[0].folder, l) }.sortedBy { it.name.lowercase() } }
    val recent = remember(all, ver) { all.mapNotNull { v -> Store.progressOf(v.key)?.let { v to it } }.sortedByDescending { it.second.at } }
    val q = query?.trim()
    val list = when {
        !q.isNullOrEmpty() -> all.filter { it.name.contains(q, true) || it.folder.contains(q, true) }
        folder != null -> folders.firstOrNull { it.id == folder }?.videos ?: emptyList()
        tab == 2 -> recent.map { it.first }
        else -> all
    }
    val showFolders = tab == 0 && folder == null && q.isNullOrEmpty()
    val selected = all.filter { it.uri in picked }

    BackHandler(folder != null) { folder = null }
    BackHandler(query != null) { query = null }
    BackHandler(picked.isNotEmpty()) { picked = emptySet() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    val sq = query
                    when {
                        picked.isNotEmpty() -> Text("${picked.size}개 골랐어요")
                        sq != null -> OutlinedTextField(sq, { query = it }, Modifier.fillMaxWidth().padding(end = 8.dp), placeholder = { Text("동영상 이름 찾기") }, singleLine = true, shape = RoundedCornerShape(16.dp))
                        folder != null -> Text(folders.firstOrNull { it.id == folder }?.name ?: "", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        else -> Text("내 플레이어", fontWeight = FontWeight.Bold)
                    }
                },
                navigationIcon = {
                    if (picked.isNotEmpty() || query != null || folder != null) IconButton({
                        if (picked.isNotEmpty()) picked = emptySet() else if (query != null) query = null else folder = null
                    }) { Icon(painterResource(if (picked.isNotEmpty()) R.drawable.ic_close else R.drawable.ic_arrow_back), "뒤로") }
                },
                actions = {
                    if (picked.isNotEmpty()) {
                        IconButton({ picked = list.map { it.uri }.toSet() }) { Icon(painterResource(R.drawable.ic_select_all), "모두 고르기") }
                        IconButton({ a.share(selected) }) { Icon(painterResource(R.drawable.ic_share), "공유") }
                        IconButton({ a.delete(selected) { picked = emptySet() } }) { Icon(painterResource(R.drawable.ic_delete), "지우기") }
                    } else if (query == null) {
                        var open by remember { mutableStateOf(false) }
                        IconButton({ query = "" }) { Icon(painterResource(R.drawable.ic_search), "찾기") }
                        IconButton({ open = true }) { Icon(painterResource(R.drawable.ic_sort), "정렬") }
                        DropdownMenu(open, { open = false }) {
                            SORTS.forEach { (k, t) ->
                                DropdownMenuItem({ Text(t) }, { Store.sort = k; open = false }, trailingIcon = { if (Store.sort == k) Icon(painterResource(R.drawable.ic_check), null) })
                            }
                            HorizontalDivider()
                            DropdownMenuItem({ Text(if (Store.grid) "목록으로 보기" else "바둑판으로 보기") }, { Store.grid = !Store.grid; open = false },
                                leadingIcon = { Icon(painterResource(if (Store.grid) R.drawable.ic_view_list else R.drawable.ic_grid_view), null) })
                        }
                        IconButton({ settings = true }) { Icon(painterResource(R.drawable.ic_settings), "설정") }
                    }
                },
            )
        },
        floatingActionButton = {
            val last = recent.firstOrNull { it.second.resumeAt > 0 }
            if (last != null && picked.isEmpty() && query == null && folder == null && tab != 2) ExtendedFloatingActionButton(
                onClick = { val l = all.filter { it.folderId == last.first.folderId }; a.play(l, l.indexOf(last.first)) },
                icon = { Icon(painterResource(R.drawable.ic_play_arrow), "이어보기") }, text = { Text("이어보기") },
            )
        },
    ) { pad ->
        Column(Modifier.padding(top = pad.calculateTopPadding()).fillMaxSize()) {
            if (a.access == "none") { Welcome(a); return@Column }
            if (folder == null && q.isNullOrEmpty() && picked.isEmpty()) PrimaryTabRow(tab, containerColor = Color.Transparent) {
                listOf("폴더", "모든 동영상", "최근에 본 것").forEachIndexed { i, t -> Tab(tab == i, { tab = i }, text = { Text(t) }) }
            }
            if (a.access == "some") Notice("고른 동영상만 보이고 있어요.", "모두 허용") { a.requestAccess() }
            else if (!a.allFiles && !Store.subtitleHintClosed && q == null && picked.isEmpty())
                Notice("영상 옆에 있는 자막 파일을 저절로 띄우려면 '모든 파일 접근'을 켜 주세요.", "켜기", { Store.subtitleHintClosed = true }) { a.requestAllFiles() }

            val bottom = pad.calculateBottomPadding() + 96.dp
            if (a.videos == null) Box(Modifier.fillMaxSize()) { CircularProgressIndicator(Modifier.align(Alignment.Center)) }
            else if (if (showFolders) folders.isEmpty() else list.isEmpty()) Box(Modifier.fillMaxSize()) {
                Text(if (!q.isNullOrEmpty()) "찾는 동영상이 없어요" else if (tab == 2) "아직 본 동영상이 없어요" else "휴대폰에 동영상이 없어요", Modifier.align(Alignment.Center), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else if (showFolders) LazyVerticalGrid(GridCells.Adaptive(160.dp), contentPadding = PaddingValues(12.dp, 12.dp, 12.dp, bottom), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                items(folders, key = { it.id }) { f ->
                    Column(Modifier.clip(RoundedCornerShape(12.dp)).combinedClickable { folder = f.id }) {
                        Thumb(f.videos[0].copy(duration = 0), Modifier.fillMaxWidth())
                        Row(Modifier.padding(top = 6.dp, start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(painterResource(R.drawable.ic_folder), null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                            Text(f.name, Modifier.padding(start = 6.dp), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Text("${f.videos.size}개 · ${sizeText(f.videos.sumOf { it.size })}", Modifier.padding(start = 4.dp), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            else LazyVerticalGrid(if (Store.grid) GridCells.Adaptive(160.dp) else GridCells.Adaptive(340.dp), contentPadding = PaddingValues(12.dp, 8.dp, 12.dp, bottom), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                itemsIndexed(list, key = { _, v -> v.uri.toString() }) { i, v ->
                    fun toggle() { picked = if (v.uri in picked) picked - v.uri else picked + v.uri }
                    val m = Modifier.clip(RoundedCornerShape(14.dp))
                        .background(if (v.uri in picked) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
                        .combinedClickable(onLongClick = { toggle() }) { if (picked.isNotEmpty()) toggle() else a.play(list, i) }.padding(4.dp)
                    val sub = listOf(v.quality, sizeText(v.size), SimpleDateFormat("M월 d일", Locale.KOREAN).format(Date(v.added * 1000))).filter { it.isNotEmpty() }.joinToString(" · ")
                    if (Store.grid) Column(m) {
                        Thumb(v, Modifier.fillMaxWidth())
                        Texts(v, sub, Modifier.padding(top = 6.dp)) { menuFor = v }
                    } else Row(m, verticalAlignment = Alignment.CenterVertically) {
                        Thumb(v, Modifier.width(140.dp))
                        Texts(v, sub, Modifier.weight(1f).padding(start = 12.dp)) { menuFor = v }
                    }
                }
            }
        }
    }

    menuFor?.let { v ->
        ModalBottomSheet({ menuFor = null }) {
            Text(v.title, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            @Composable fun item(icon: Int, t: String, f: () -> Unit) = Row(Modifier.fillMaxWidth().combinedClickable { menuFor = null; f() }.padding(horizontal = 24.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(icon), null); Text(t, Modifier.padding(start = 18.dp))
            }
            item(R.drawable.ic_replay, "처음부터 보기") { a.play(list, list.indexOf(v).coerceAtLeast(0), fromStart = true) }
            if (Store.progressOf(v.key) != null) item(R.drawable.ic_close, "본 기록 지우기") { Store.forget(v.key) }
            item(R.drawable.ic_edit, "이름 바꾸기") { renameFor = v }
            item(R.drawable.ic_share, "공유") { a.share(listOf(v)) }
            item(R.drawable.ic_info, "자세한 정보") { infoFor = v }
            item(R.drawable.ic_delete, "지우기") { a.delete(listOf(v)) {} }
            Spacer(Modifier.height(16.dp))
        }
    }
    infoFor?.let { v ->
        AlertDialog({ infoFor = null }, { TextButton({ infoFor = null }) { Text("닫기") } }, title = { Text("자세한 정보") }, text = {
            Text(listOf("이름: ${v.name}", "길이: ${clock(v.duration)}", "화면: ${v.width} × ${v.height}", "크기: ${sizeText(v.size)}",
                "받은 날: " + SimpleDateFormat("yyyy년 M월 d일 HH:mm", Locale.KOREAN).format(Date(v.added * 1000)), "위치: ${v.path ?: v.folder}").joinToString("\n\n"))
        })
    }
    renameFor?.let { v ->
        var t by remember { mutableStateOf(v.title) }
        AlertDialog({ renameFor = null }, { TextButton({ renameFor = null; a.rename(v, t) }) { Text("바꾸기") } }, dismissButton = { TextButton({ renameFor = null }) { Text("취소") } },
            title = { Text("이름 바꾸기") }, text = { OutlinedTextField(t, { t = it }) })
    }
}

@Composable
private fun Texts(v: Video, sub: String, m: Modifier, menu: () -> Unit) {
    Row(m, verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(v.title, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 20.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(sub, Modifier.padding(top = 2.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        IconButton(menu, Modifier.size(40.dp)) { Icon(painterResource(R.drawable.ic_more_vert), "${v.title} 메뉴", tint = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun Notice(text: String, action: String, close: (() -> Unit)? = null, click: () -> Unit) {
    Row(Modifier.padding(12.dp, 10.dp, 12.dp, 0.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.secondaryContainer).padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).padding(vertical = 12.dp), fontSize = 14.sp, color = MaterialTheme.colorScheme.onSecondaryContainer)
        TextButton(click) { Text(action) }
        if (close != null) IconButton(close) { Icon(painterResource(R.drawable.ic_close), "안내 닫기") }
    }
}

@Composable
private fun Welcome(a: MainActivity) {
    Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Icon(painterResource(R.drawable.ic_movie), null, Modifier.size(72.dp), tint = MaterialTheme.colorScheme.primary)
        Text("휴대폰에 있는 동영상을 보여 드릴게요", Modifier.padding(top = 20.dp), fontSize = 19.sp, fontWeight = FontWeight.Bold)
        Text("광고가 없고, 인터넷도 쓰지 않아요.", Modifier.padding(top = 8.dp, bottom = 24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Button({ a.requestAccess() }) { Text("동영상 접근 허용하기") }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SettingsPage(a: MainActivity, back: () -> Unit) {
    Scaffold(topBar = { TopAppBar({ Text("설정") }, navigationIcon = { IconButton(back) { Icon(painterResource(R.drawable.ic_arrow_back), "뒤로") } }) }) { pad ->
        Column(Modifier.padding(pad).verticalScroll(rememberScrollState()).padding(20.dp)) {
            PanelTitle("재생")
            SwitchRow("보던 곳부터 이어보기", null, Store.resume) { Store.resume = it }
            SwitchRow("다음 동영상 저절로 틀기", "같은 목록의 다음 영상으로 넘어가요", Store.autoNext) { Store.autoNext = it }
            SwitchRow("영상에 맞춰 화면 돌리기", "가로 영상은 가로로, 세로 영상은 세로로", Store.autoRotate) { Store.autoRotate = it }
            SwitchRow("재생 속도 기억하기", "지금 기억한 속도 ${Speed.label(Store.speed)}", Store.keepSpeed) { Store.keepSpeed = it }
            Stepper("길게 누를 때 속도", Speed.label(Store.holdSpeed), "길게 누를 때 속도") { Store.holdSpeed = Speed.step(Store.holdSpeed, it) }
            Text("두 번 눌러 건너뛰기", Modifier.padding(top = 10.dp))
            val secs = listOf(5, 10, 15, 30)
            Chips(secs.map { "${it}초" to (Store.seekSec == it) }) { Store.seekSec = secs[it] }
            LeaveChoice()
            HorizontalDivider(Modifier.padding(vertical = 18.dp))
            PanelTitle("자막")
            SwitchRow("자막 저절로 띄우기", null, Store.subOn) { Store.subOn = it }
            SwitchRow("자막 파일 저절로 찾기", "'모든 파일 접근'을 켜면, 영상과 이름이 같은 자막(srt·smi·ass·vtt)을 찾아요", a.allFiles) { a.requestAllFiles() }
            Stepper("글자 크기", "${Store.subSize}", "글자 크기") { Store.subSize = (Store.subSize + it).coerceIn(10, 60) }
            HorizontalDivider(Modifier.padding(vertical = 18.dp))
            var ask by remember { mutableStateOf(false) }
            OutlinedButton({ ask = true }) { Text("본 기록 모두 지우기") }
            if (ask) AlertDialog({ ask = false }, { TextButton({ Store.forgetAll(); ask = false }) { Text("지우기") } }, dismissButton = { TextButton({ ask = false }) { Text("취소") } },
                title = { Text("본 기록을 모두 지울까요?") }, text = { Text("어디까지 봤는지가 지워져요. 동영상은 그대로 있어요.") })
            Text("화면 손짓", Modifier.padding(top = 24.dp, bottom = 6.dp), fontWeight = FontWeight.Bold)
            Text("왼쪽 위아래: 밝기\n오른쪽 위아래: 소리 (100%를 넘기면 더 크게)\n좌우로 끌기: 앞뒤로 이동\n양옆 두 번 누르기: 건너뛰기\n가운데 두 번 누르기: 멈춤·재생\n길게 누르기: 누르는 동안 빠르게\n두 손가락: 크게 보기", color = MaterialTheme.colorScheme.onSurfaceVariant, lineHeight = 24.sp)
        }
    }
}
