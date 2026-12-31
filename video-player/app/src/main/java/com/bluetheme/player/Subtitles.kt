package com.bluetheme.player

import java.nio.ByteBuffer
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/** 자막 한 줄. 글자에는 <b> <i> <u> <font color> 만 남아 있음 */
data class SubCue(val start: Long, val end: Long, val text: String)

/** 파일 하나에 말이 여러 개(한국어·영어) 들어 있으면 여러 개로 나뉨 */
data class SubTrack(val label: String, val cues: List<SubCue>) {
    fun at(ms: Long): List<SubCue> = cues.filter { ms >= it.start && ms < it.end }
}

object SubtitleParser {
    val EXTENSIONS = listOf("srt", "smi", "sami", "ass", "ssa", "vtt")

    fun parse(bytes: ByteArray, name: String): List<SubTrack> {
        val text = decode(bytes).replace("\r\n", "\n").replace('\r', '\n')
        val tracks = when {
            Regex("<SYNC\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> smi(text)
            Regex("(?m)^Dialogue:").containsMatchIn(text) -> listOf(SubTrack("", ass(text)))
            else -> listOf(SubTrack("", srt(text)))
        }
        return tracks.filter { it.cues.isNotEmpty() }
            .map { if (it.label.isEmpty()) it.copy(label = name) else it.copy(label = "$name · ${it.label}") }
    }

    /** 한글 자막은 UTF-8 말고 예전 방식(CP949)도 많음 */
    fun decode(b: ByteArray): String {
        fun u(i: Int) = if (i < b.size) b[i].toInt() and 0xFF else -1
        if (u(0) == 0xEF && u(1) == 0xBB && u(2) == 0xBF) return String(b, 3, b.size - 3, Charsets.UTF_8)
        if (u(0) == 0xFF && u(1) == 0xFE) return String(b, 2, b.size - 2, Charsets.UTF_16LE)
        if (u(0) == 0xFE && u(1) == 0xFF) return String(b, 2, b.size - 2, Charsets.UTF_16BE)
        try {
            return Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(b)).toString()
        } catch (_: java.nio.charset.CharacterCodingException) {
        }
        val korean = listOf("x-windows-949", "windows-949", "MS949", "EUC-KR")
            .firstOrNull { runCatching { Charset.isSupported(it) }.getOrDefault(false) }
        return String(b, if (korean != null) Charset.forName(korean) else Charsets.UTF_8)
    }

    private val TIME = Regex("(?:(\\d+):)?(\\d{1,2}):(\\d{1,2})[,.](\\d{1,3})\\s*-->\\s*(?:(\\d+):)?(\\d{1,2}):(\\d{1,2})[,.](\\d{1,3}).*")

    private fun ms(h: String, m: String, s: String, f: String) =
        ((h.toLongOrNull() ?: 0) * 3600 + m.toLong() * 60 + s.toLong()) * 1000 + f.padEnd(3, '0').take(3).toLong()

    /** srt와 vtt */
    private fun srt(text: String): List<SubCue> {
        val lines = text.split('\n')
        val times = lines.indices.mapNotNull { i -> TIME.matchEntire(lines[i].trim())?.let { i to it.groupValues } }
        return times.mapIndexedNotNull { n, (i, g) ->
            var end = if (n + 1 < times.size) times[n + 1].first else lines.size
            // 다음 자막의 번호 줄은 빼기 (앞이 빈 줄일 때만 번호로 봄)
            if (n + 1 < times.size && end - 1 > i && lines[end - 1].trim().isNotEmpty() &&
                (end - 2 == i || lines[end - 2].isBlank())
            ) end--
            val body = clean(lines.subList(i + 1, end).joinToString("\n"))
            if (body.isEmpty()) null
            else SubCue(ms(g[1], g[2], g[3], g[4]), ms(g[5], g[6], g[7], g[8]), body)
        }.sortedBy { it.start }
    }

    private val SYNC = Regex("<SYNC\\s+Start\\s*=\\s*[\"']?(-?\\d+)[^>]*>", RegexOption.IGNORE_CASE)
    private val P_CLASS = Regex("<P\\b(?:[^>]*?Class\\s*=\\s*[\"']?([\\w-]+))?[^>]*>", RegexOption.IGNORE_CASE)

    private fun smi(text: String): List<SubTrack> {
        val syncs = SYNC.findAll(text).toList()
        val byClass = LinkedHashMap<String, MutableList<Pair<Long, String>>>()
        syncs.forEachIndexed { n, m ->
            val start = m.groupValues[1].toLong()
            val block = text.substring(m.range.last + 1, if (n + 1 < syncs.size) syncs[n + 1].range.first else text.length)
            val ps = P_CLASS.findAll(block).toList()
            if (ps.isEmpty()) byClass.getOrPut("") { mutableListOf() }.add(start to clean(block.replace("\n", " ")))
            ps.forEachIndexed { k, p ->
                val body = block.substring(p.range.last + 1, if (k + 1 < ps.size) ps[k + 1].range.first else block.length)
                byClass.getOrPut(p.groupValues[1].uppercase()) { mutableListOf() }.add(start to clean(body.replace("\n", " ")))
            }
        }
        return byClass.map { (cls, raw) ->
            val list = raw.sortedBy { it.first }
            val cues = list.mapIndexedNotNull { i, (start, body) ->
                val end = list.drop(i + 1).firstOrNull { it.first > start }?.first ?: (start + 5000)
                if (body.isEmpty()) null else SubCue(start, end, body)
            }
            SubTrack(
                when {
                    byClass.size == 1 -> ""
                    cls.startsWith("KR") || cls.startsWith("KO") -> "한국어"
                    cls.startsWith("EN") -> "영어"
                    cls.startsWith("JP") || cls.startsWith("JA") -> "일본어"
                    else -> cls.ifEmpty { "기타" }
                }, cues
            )
        }.filter { it.cues.isNotEmpty() }
            .sortedBy { if (it.label == "한국어") 0 else 1 }
    }

    private fun ass(text: String): List<SubCue> {
        var format = listOf("layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text")
        var events = false
        val out = mutableListOf<SubCue>()
        fun t(s: String): Long? {
            val g = Regex("(\\d+):(\\d+):(\\d+)[.:](\\d+)").matchEntire(s.trim())?.groupValues ?: return null
            return ms(g[1], g[2], g[3], g[4])
        }
        for (line in text.split('\n')) {
            if (line.startsWith("[")) events = line.trim().equals("[Events]", true)
            if (events && line.startsWith("Format:")) format = line.substringAfter(':').split(',').map { it.trim().lowercase() }
            if (!line.startsWith("Dialogue:")) continue
            val f = line.substringAfter(':').split(',', limit = format.size)
            val start = t(f.getOrElse(format.indexOf("start")) { "" }) ?: continue
            val end = t(f.getOrElse(format.indexOf("end")) { "" }) ?: continue
            val raw = f.getOrElse(format.indexOf("text")) { "" }
            if (Regex("\\{[^}]*\\\\p[1-9]").containsMatchIn(raw)) continue // 그림 그리기 명령
            val body = raw.replace(Regex("\\{[^}]*\\}"), "").replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
                .replace("<", "&lt;").trim()
            if (body.isNotEmpty()) out += SubCue(start, end, body)
        }
        return out.sortedBy { it.start }.distinct()
    }

    private fun clean(s: String): String = s
        .replace(Regex("<!--.*?-->", RegexOption.DOT_MATCHES_ALL), "")
        .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
        .replace(Regex("\\{\\\\[^}]*\\}"), "")
        .replace(Regex("<(?!/?(?:b|i|u|font)\\b)/?[a-zA-Z][^>]*>", RegexOption.IGNORE_CASE), "")
        .replace("&nbsp;", " ", true)
        .split('\n').joinToString("\n") { it.trim() }.trim()
        .let { if (it.replace(Regex("<[^>]+>"), "").isBlank()) "" else it }
}
