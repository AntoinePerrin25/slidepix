package com.slidepix.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DocumentBridgeTest {
    @Test
    fun sha256MatchesNodeRevision() {
        assertEquals("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824", DocumentBridge.sha256("hello"))
        assertEquals("5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03", DocumentBridge.sha256("hello\n"))
        assertEquals(
            "d7d76b0dc6b0d7526163a1f42c0cb65614f6bea99da47c0160617f3e3a78b1fa",
            DocumentBridge.sha256("{\n  \"title\": \"Edit\"\n}\n")
        )
    }

    @Test
    fun replaceAppliesTheExactTextAndRefusesANewerRevision() {
        var text = "hello\n"
        val bridge = DocumentBridge({ text }, { text = it })
        val applied = bridge.replace("saved\n", DocumentBridge.sha256("hello\n"))
        assertTrue(applied.applied)
        assertEquals("saved\n", text)
        val stale = bridge.replace("lost\n", DocumentBridge.sha256("hello\n"))
        assertFalse(stale.applied)
        assertEquals("saved\n", text)
        assertEquals("saved\n", stale.text)
    }
}
