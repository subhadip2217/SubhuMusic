package com.subhadip.subhumusic.data.innertube

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Covers the parsing that lets video mode start without a second full extraction, and the ranking
 * the instant-playback path depends on.
 */
class VideoStreamOptionsParsingTest {

    private fun playerResponse(formats: String, adaptiveFormats: String) = JsonParser.parseString(
        """
        {
          "playabilityStatus": { "status": "OK" },
          "videoDetails": {
            "videoId": "dQw4w9WgXcQ",
            "title": "Never Gonna Give You Up",
            "author": "Rick Astley",
            "lengthSeconds": "213",
            "shortDescription": "Official video",
            "viewCount": "1500000000",
            "thumbnail": { "thumbnails": [ { "url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" } ] }
          },
          "streamingData": {
            "formats": [ $formats ],
            "adaptiveFormats": [ $adaptiveFormats ]
          }
        }
        """.trimIndent()
    ).asJsonObject

    private val audioOnlyFormats = """
        {
          "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
          "url": "https://rr1.googlevideo.com/videoplayback?itag=140",
          "bitrate": 129000,
          "contentLength": "3500000",
          "audioQuality": "AUDIO_QUALITY_MEDIUM"
        }
    """.trimIndent()

    @Test
    fun `video qualities are parsed from the audio player payload`() {
        val options = InnerTubeParser.parseVideoStreamOptions(
            playerResponse(
                formats = """
                    {
                      "mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"",
                      "url": "https://rr1.googlevideo.com/videoplayback?itag=18",
                      "bitrate": 600000,
                      "height": 360,
                      "width": 640,
                      "audioQuality": "AUDIO_QUALITY_MEDIUM",
                      "audioSampleRate": "44100"
                    }
                """.trimIndent(),
                adaptiveFormats = """
                    $audioOnlyFormats,
                    {
                      "mimeType": "video/mp4; codecs=\"avc1.640028\"",
                      "url": "https://rr1.googlevideo.com/videoplayback?itag=137",
                      "bitrate": 2500000,
                      "height": 1080,
                      "width": 1920
                    },
                    {
                      "mimeType": "video/webm; codecs=\"vp9\"",
                      "url": "https://rr1.googlevideo.com/videoplayback?itag=243",
                      "bitrate": 900000,
                      "height": 360,
                      "width": 640
                    }
                """.trimIndent()
            )
        )

        // One entry per height, highest resolution first to match the NewPipe ordering.
        assertEquals(listOf(1080, 360), options.map { it.height })
        assertEquals("1080p", options.first().resolution)
        assertEquals("Never Gonna Give You Up", options.first().videoTitle)
        assertEquals("Rick Astley", options.first().videoUploader)
        assertEquals(213_000L, options.first().durationMs)
        assertEquals("Official video", options.first().videoDescription)
        assertEquals(1_500_000_000L, options.first().videoViewCount)

        // 1080p only exists as a DASH video-only stream, so it must carry the audio pairing.
        val fullHd = options.first()
        assertTrue(fullHd.usesSeparateAudio)
        assertNotNull(fullHd.audioUrl)

        // At 360p the progressive MP4 stream wins over the WebM DASH stream: one HTTP stream.
        val sd = options.last()
        assertEquals("https://rr1.googlevideo.com/videoplayback?itag=18", sd.url)
        assertTrue(!sd.usesSeparateAudio)
        assertEquals("video/mp4", sd.mimeType)
    }

    @Test
    fun `audio-only uploads report no video qualities`() {
        val options = InnerTubeParser.parseVideoStreamOptions(
            playerResponse(formats = "", adaptiveFormats = audioOnlyFormats)
        )
        assertTrue(options.isEmpty())
    }

    @Test
    fun `audio parsing still ranks matching formats first`() {
        val parsed = InnerTubeParser.parsePlayerResponse(
            playerResponse(formats = "", adaptiveFormats = """
                $audioOnlyFormats,
                {
                  "mimeType": "audio/webm; codecs=\"opus\"",
                  "url": "https://rr1.googlevideo.com/videoplayback?itag=251",
                  "bitrate": 160000,
                  "contentLength": "4200000",
                  "audioQuality": "AUDIO_QUALITY_HIGH"
                }
            """.trimIndent())
        )

        assertNotNull(parsed)
        val streams = parsed!!.streams
        // Default preference is "auto", which keeps the MP4/AAC candidates in front.
        assertTrue(streams.isNotEmpty())
        assertTrue(streams.all { it.mimeType.contains("audio/mp4") })
        assertTrue(streams.none { it.url.isBlank() })
    }
}
