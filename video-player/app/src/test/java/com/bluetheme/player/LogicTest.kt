package com.bluetheme.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.Charset

class LogicTest {
    @Test fun srt() {
        val s = "1\r\n00:00:01,000 --> 00:00:02,500\r\n안녕\r\n<i>둘째 줄</i>\r\n\r\n2\r\n00:01:03,20 --> 00:01:04,000\r\n100\r\n"
        val c = SubtitleParser.parse(s.toByteArray(), "a.srt").single().cues
        assertEquals(SubCue(1000, 2500, "안녕\n<i>둘째 줄</i>"), c[0])
        assertEquals(SubCue(63200, 64000, "100"), c[1])
    }

    @Test fun srtWithoutBlankLineKeepsText() {
        val s = "1\n00:00:01,000 --> 00:00:02,000\n하나\n둘\n\n00:00:03,000 --> 00:00:04,000\n셋"
        val c = SubtitleParser.parse(s.toByteArray(), "a").single().cues
        assertEquals(listOf("하나\n둘", "셋"), c.map { it.text })
    }

    @Test fun vtt() {
        val s = "WEBVTT\n\nNOTE x\n\nid1\n00:05.000 --> 00:06.000 line:90%\n<v 철수>안녕</v>\n"
        assertEquals(listOf(SubCue(5000, 6000, "안녕")), SubtitleParser.parse(s.toByteArray(), "a").single().cues)
    }

    @Test fun smiCp949TwoLanguages() {
        val s = """<SAMI><HEAD></HEAD><BODY>
<SYNC Start=1000><P Class=ENCC>Hello
<SYNC Start=1000><P Class=KRCC>안녕<br><font color="red">뷁</font>
<SYNC Start=3000><P Class=ENCC>&nbsp;
<SYNC Start=2500><P Class=KRCC>&nbsp;
<SYNC Start=4000><P Class=KRCC>끝
</BODY></SAMI>"""
        val t = SubtitleParser.parse(s.toByteArray(Charset.forName("x-windows-949")), "영화.smi")
        assertEquals(listOf("영화.smi · 한국어", "영화.smi · 영어"), t.map { it.label })
        assertEquals(SubCue(1000, 2500, "안녕\n<font color=\"red\">뷁</font>"), t[0].cues[0])
        assertEquals(SubCue(4000, 9000, "끝"), t[0].cues[1])
        assertEquals(SubCue(1000, 3000, "Hello"), t[1].cues.single())
    }

    @Test fun ass() {
        val s = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" +
            "Dialogue: 0,0:00:01.50,0:00:02.00,D,,0,0,0,,{\\an8}네, 그래요\\N다음\n"
        assertEquals(listOf(SubCue(1500, 2000, "네, 그래요\n다음")), SubtitleParser.parse(s.toByteArray(), "a").single().cues)
    }

    @Test fun utf16() {
        val b = byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + "가나".toByteArray(Charsets.UTF_16LE)
        assertEquals("가나", SubtitleParser.decode(b))
    }

    @Test fun speedStepsBy005() {
        var v = 1.0f
        repeat(7) { v = Speed.step(v, 1) }
        assertEquals("1.35x", Speed.label(v))
        repeat(200) { v = Speed.step(v, 1) }
        assertEquals("4.00x", Speed.label(v))
        repeat(200) { v = Speed.step(v, -1) }
        assertEquals("0.25x", Speed.label(v))
        assertEquals("1.05x", Speed.label(Speed.snap(1.06f)))
    }

    @Test fun progressRules() {
        assertTrue(Progress.of(595_000, 600_000, 0).done)
        assertEquals(0L, Progress.of(595_000, 600_000, 0).resumeAt)
        assertEquals(0L, Progress.of(3_000, 600_000, 0).resumeAt)
        assertEquals(60_000L, Progress.of(60_000, 600_000, 0).resumeAt)
        val p = Progress.of(60_000, 600_000, 77)
        assertEquals(p, Progress.read(p.write()))
    }

    @Test fun clock() {
        assertEquals("0:07", clock(7_900))
        assertEquals("1:02:03", clock(3_723_000))
    }
}
