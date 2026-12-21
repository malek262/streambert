package com.streambert.tv.net

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class UrlGuardTest {

    @Test
    fun rejectsLoopbackAndLinkLocal() {
        assertNotNull(UrlGuard.check("http://127.0.0.1:8080/player"))
        assertNotNull(UrlGuard.check("http://169.254.10.10/x"))
    }

    @Test
    fun rejectsPrivateRanges() {
        assertNotNull(UrlGuard.check("http://10.0.0.5/x"))
        assertNotNull(UrlGuard.check("http://192.168.1.10/x"))
        assertNotNull(UrlGuard.check("http://172.16.4.4/x"))
    }

    @Test
    fun rejectsOtherSchemesAndGarbage() {
        assertNotNull(UrlGuard.check("file:///etc/passwd"))
        assertNotNull(UrlGuard.check("not a url"))
    }

    @Test
    fun allowsPrivateTargetsTheViewerOwns() {
        assertNull(UrlGuard.check("http://192.168.1.10/stream.m3u8", allowPrivate = true))
    }

    @Test
    fun acceptsPublicAddresses() {
        assertNull(UrlGuard.check("https://8.8.8.8/x"))
    }
}
