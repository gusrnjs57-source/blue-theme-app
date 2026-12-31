package com.bluetheme.player

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.io.File

data class Video(
    val uri: Uri, val name: String, val path: String?, val folderId: Long, val folder: String,
    val duration: Long, val size: Long, val width: Int, val height: Int, val added: Long,
) {
    /** 옮겨도 이어볼 수 있게 이름과 크기로 기억 */
    val key get() = "$name|$size"
    val title get() = name.substringBeforeLast('.', name)
    val quality
        get() = when (minOf(width, height)) {
            0 -> ""
            in 1..479 -> "${minOf(width, height)}p"
            in 480..719 -> "480p"
            in 720..1079 -> "720p"
            in 1080..1439 -> "1080p"
            in 1440..2159 -> "1440p"
            else -> "4K"
        }
}

data class Folder(val id: Long, val name: String, val videos: List<Video>)

fun sizeText(b: Long) = when {
    b >= 1L shl 30 -> "%.1fGB".format(b / 1073741824.0)
    b >= 1L shl 20 -> "${b shr 20}MB"
    else -> "${(b shr 10).coerceAtLeast(1)}KB"
}

object Library {
    fun load(c: Context): List<Video> {
        val m = MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        val cols = arrayOf(
            MediaStore.Video.Media._ID, MediaStore.Video.Media.DISPLAY_NAME, MediaStore.Video.Media.DATA,
            MediaStore.Video.Media.BUCKET_ID, MediaStore.Video.Media.BUCKET_DISPLAY_NAME, MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE, MediaStore.Video.Media.WIDTH, MediaStore.Video.Media.HEIGHT, MediaStore.Video.Media.DATE_ADDED,
        )
        val out = mutableListOf<Video>()
        c.contentResolver.query(m, cols, null, null, null)?.use { q ->
            while (q.moveToNext()) {
                val path = q.getString(2)
                out += Video(
                    ContentUris.withAppendedId(m, q.getLong(0)), q.getString(1) ?: path?.substringAfterLast('/') ?: "이름 없음", path,
                    q.getLong(3), q.getString(4) ?: "내장 저장 공간", q.getLong(5), q.getLong(6), q.getInt(7), q.getInt(8), q.getLong(9),
                )
            }
        }
        return out
    }

    fun sorted(list: List<Video>, by: String): List<Video> = when (by) {
        "old" -> list.sortedBy { it.added }
        "name" -> list.sortedWith { a, b -> naturalCompare(a.name, b.name) }
        "size" -> list.sortedByDescending { it.size }
        "long" -> list.sortedByDescending { it.duration }
        else -> list.sortedByDescending { it.added }
    }

    /** 2화가 10화보다 앞에 오게 */
    fun naturalCompare(a: String, b: String): Int {
        var i = 0
        var j = 0
        while (i < a.length && j < b.length) {
            if (a[i].isDigit() && b[j].isDigit()) {
                val x = a.substring(i).takeWhile { it.isDigit() }
                val y = b.substring(j).takeWhile { it.isDigit() }
                val nx = x.trimStart('0')
                val ny = y.trimStart('0')
                val r = if (nx.length != ny.length) nx.length - ny.length else nx.compareTo(ny)
                if (r != 0) return r
                i += x.length; j += y.length
            } else {
                val r = a[i].lowercaseChar().compareTo(b[j].lowercaseChar())
                if (r != 0) return r
                i++; j++
            }
        }
        return (a.length - i) - (b.length - j)
    }

    /** 다른 앱(파일 앱 등)에서 연 동영상 */
    fun fromUri(c: Context, uri: Uri): Video {
        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "동영상"
        var size = 0L
        if (uri.scheme == "file") size = uri.path?.let { File(it).length() } ?: 0
        else runCatching {
            c.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) { it.getString(0)?.let { n -> name = n }; size = it.getLong(1) }
            }
        }
        // 목록에 있는 파일이면 경로까지 알 수 있어 자막도 찾을 수 있음
        val known = runCatching { load(c) }.getOrDefault(emptyList()).firstOrNull { it.name == name && it.size == size }
        return known?.copy(uri = uri) ?: Video(uri, name, if (uri.scheme == "file") uri.path else null, 0, "", 0, size, 0, 0, 0)
    }

    /** 이름이 같은 자막 찾기: 영화.mp4 → 영화.srt, 영화.ko.srt, Subs/영화.smi */
    fun subtitlesFor(v: Video): List<File> {
        val f = File(v.path ?: return emptyList())
        val dir = f.parentFile ?: return emptyList()
        val base = f.nameWithoutExtension.lowercase()
        val dirs = listOf(dir) + (dir.listFiles { d -> d.isDirectory && d.name.lowercase() in setOf("sub", "subs", "subtitles", "자막") } ?: emptyArray())
        return dirs.flatMap { d ->
            d.listFiles { s ->
                val n = s.nameWithoutExtension.lowercase()
                s.isFile && s.extension.lowercase() in SubtitleParser.EXTENSIONS && (n == base || n.startsWith("$base."))
            }?.toList() ?: emptyList()
        }.sortedBy { it.name.length }
    }
}
