package com.slidepix.bridge

import java.security.MessageDigest

data class ReplaceResult(val applied: Boolean, val text: String)

/**
 * Applies a deck replacement only when the editor text is still the revision the
 * engine read. The digest is SHA-256 over the UTF-8 bytes, matching Node's
 * `revisionForText`.
 */
class DocumentBridge(
    private val currentText: () -> String,
    private val replaceText: (String) -> Unit
) {
    fun revision(): String = sha256(currentText())

    fun replace(text: String, baseRevision: String): ReplaceResult {
        val current = currentText()
        if (sha256(current) != baseRevision) return ReplaceResult(applied = false, text = current)
        replaceText(text)
        return ReplaceResult(applied = true, text = text)
    }

    companion object {
        fun sha256(text: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            return digest.joinToString("") { byte -> "%02x".format(byte) }
        }
    }
}
