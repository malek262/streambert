package com.streambert.tv.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GuestDocumentLoaderTest {

    @Test
    fun removesOnlyFrameAncestors() {
        val policy = "default-src 'self'; frame-ancestors 'none'; img-src https:"
        assertEquals(
            "default-src 'self'; img-src https:",
            GuestDocumentLoader.stripFrameAncestors(policy),
        )
    }

    @Test
    fun dropsTheHeaderWhenNothingIsLeft() {
        assertNull(GuestDocumentLoader.stripFrameAncestors("frame-ancestors 'self'"))
        assertNull(GuestDocumentLoader.stripFrameAncestors("FRAME-ANCESTORS *"))
    }

    @Test
    fun keepsAPolicyWithoutTheDirective() {
        assertEquals(
            "default-src 'self'",
            GuestDocumentLoader.stripFrameAncestors("default-src 'self'"),
        )
    }
}
