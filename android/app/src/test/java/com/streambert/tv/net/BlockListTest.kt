package com.streambert.tv.net

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BlockListTest {

    @Test
    fun blocksAnAdHost() {
        assertTrue(BlockList.isBlocked("https://www.google-analytics.com/analytics.js"))
        assertTrue(BlockList.isBlocked("http://doubleclick.net/ad.js"))
    }

    @Test
    fun matchesSubdomainsAndTheBareDomain() {
        assertTrue(BlockList.isBlocked("https://stats.g.doubleclick.net/x"))
        assertTrue(BlockList.isBlocked("https://doubleclick.net/x"))
    }

    @Test
    fun keepsAProviderHost() {
        assertFalse(BlockList.isBlocked("https://embedwave.example/player"))
        assertFalse(BlockList.isBlocked("https://frembed.rest/e/abc"))
    }

    @Test
    fun appliesThePathPartOfAPattern() {
        // The YouTube ad endpoints live in the trailer list only, as on desktop.
        assertTrue(BlockList.isBlocked("https://www.youtube.com/youtubei/v1/player/ad_break?x=1", trailer = true))
        assertFalse(BlockList.isBlocked("https://www.youtube.com/embed/abc", trailer = true))
    }

    @Test
    fun refusesAMediaUrlOnlyByItsHost() {
        // A .m3u8 on a listed host is still refused...
        assertTrue(BlockList.isBlocked("https://doubleclick.net/live.m3u8"))
        // ...and a media URL is judged by its host, not by a path pattern.
        assertTrue(BlockList.isBlocked("https://www.youtube.com/embed/abc.m3u8", trailer = true))
        assertFalse(BlockList.isBlocked("https://www.youtube.com/embed/abc", trailer = true))
    }

    @Test
    fun keepsTheTrailerAssetsOpen() {
        assertFalse(BlockList.isBlocked("https://www.gstatic.com/ytimg/x.js", trailer = true))
        assertTrue(BlockList.isBlocked("https://www.gstatic.com/ytimg/x.js"))
        assertTrue(
            BlockList.isBlocked("https://www.youtube.com/api/stats/ads", trailer = true),
        )
    }

    @Test
    fun ignoresOtherSchemes() {
        assertFalse(BlockList.isBlocked("data:text/html,doubleclick.net"))
        assertFalse(BlockList.isBlocked("about:blank"))
    }
}
