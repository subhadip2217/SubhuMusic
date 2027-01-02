package com.subhadip.subhumusic

import com.subhadip.subhumusic.data.innertube.InnerTubeParser
import com.subhadip.subhumusic.data.innertube.SearchItem
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InnerTubeSearchTest {

    @Test
    fun parsesSongResultsFromAFixedInnerTubeResponse() {
        // Keep this a deterministic parser unit test. Making a live YouTube request here
        // caused CI to fail whenever the external service throttled or returned a different
        // result set, even though the response parser itself was working correctly.
        val response = JsonParser.parseString(
            """
            {
              "contents": {
                "sectionListRenderer": {
                  "contents": [
                    {
                      "musicShelfRenderer": {
                        "contents": [
                          {
                            "musicResponsiveListItemRenderer": {
                              "flexColumns": [
                                {
                                  "musicResponsiveListItemFlexColumnRenderer": {
                                    "text": {
                                      "runs": [
                                        {
                                          "text": "Anti-Hero",
                                          "navigationEndpoint": {
                                            "watchEndpoint": {
                                              "videoId": "fixture-anti-hero"
                                            }
                                          }
                                        }
                                      ]
                                    }
                                  }
                                },
                                {
                                  "musicResponsiveListItemFlexColumnRenderer": {
                                    "text": {
                                      "runs": [
                                        {
                                          "text": "Taylor Swift",
                                          "navigationEndpoint": {
                                            "browseEndpoint": {
                                              "browseId": "UC-fixture-artist",
                                              "browseEndpointContextSupportedConfigs": {
                                                "browseEndpointContextMusicConfig": {
                                                  "pageType": "MUSIC_PAGE_TYPE_ARTIST"
                                                }
                                              }
                                            }
                                          }
                                        },
                                        { "text": " • " },
                                        { "text": "3:20" }
                                      ]
                                    }
                                  }
                                }
                              ]
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
            """.trimIndent()
        ).asJsonObject

        val parsed = InnerTubeParser.parseSearchResponse(response)

        assertEquals(1, parsed.items.size)
        val song = parsed.items.single() as SearchItem.Song
        assertEquals("fixture-anti-hero", song.song.videoId)
        assertEquals("Anti-Hero", song.song.title)
        assertEquals("Taylor Swift", song.song.artist)
        assertEquals(200_000L, song.song.durationMs)
    }

    @Test
    fun parsesStandardYouTubeVideoSearchResults() {
        val response = JsonParser.parseString(
            """
            {
              "contents": {
                "sectionListRenderer": {
                  "contents": [
                    {
                      "itemSectionRenderer": {
                        "contents": [
                          {
                            "videoRenderer": {
                              "videoId": "fixture-video-123",
                              "title": { "runs": [{ "text": "A test video" }] },
                              "ownerText": { "runs": [{ "text": "Test channel" }] },
                              "lengthText": { "simpleText": "4:32" },
                              "thumbnail": {
                                "thumbnails": [
                                  { "url": "https://i.ytimg.com/vi/fixture-video-123/hqdefault.jpg" }
                                ]
                              }
                            }
                          }
                        ]
                      }
                    },
                    {
                      "continuationItemRenderer": {
                        "continuationEndpoint": {
                          "continuationCommand": { "token": "video-next-page-token" }
                        }
                      }
                    }
                  ]
                }
              }
            }
            """.trimIndent()
        ).asJsonObject

        val parsed = InnerTubeParser.parseVideosSearchResponse(response)

        assertEquals(1, parsed.items.size)
        val video = parsed.items.single() as SearchItem.Song
        assertEquals("fixture-video-123", video.song.videoId)
        assertEquals("A test video", video.song.title)
        assertEquals("Test channel", video.song.artist)
        assertEquals(272_000L, video.song.durationMs)
        assertTrue(video.song.isVideo)
        assertEquals("video-next-page-token", parsed.continuation)
    }

}
