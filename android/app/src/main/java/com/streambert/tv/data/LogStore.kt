package com.streambert.tv.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Local diagnostics log; it never leaves the device. */
class LogStore(context: Context) {
    private val file = File(context.filesDir, "streambert.log")
    private val maxBytes = 512 * 1024

    fun write(entries: JSONArray) {
        try {
            val builder = StringBuilder()
            for (index in 0 until entries.length()) {
                val entry = entries.opt(index)
                builder.append(entry?.toString() ?: "").append('\n')
            }
            file.appendText(builder.toString(), Charsets.UTF_8)
            trim()
        } catch (_: Exception) {
            // Logging must never break the app.
        }
    }

    fun read(limit: Int): JSONArray {
        val out = JSONArray()
        if (!file.exists()) return out
        return try {
            val lines = file.readLines(Charsets.UTF_8)
            val from = (lines.size - limit).coerceAtLeast(0)
            for (index in from until lines.size) out.put(lines[index])
            out
        } catch (_: Exception) {
            out
        }
    }

    fun clear() {
        file.delete()
    }

    private fun trim() {
        if (!file.exists() || file.length() <= maxBytes) return
        val lines = file.readLines(Charsets.UTF_8)
        val keep = lines.takeLast(lines.size / 2)
        file.writeText(keep.joinToString("\n"), Charsets.UTF_8)
    }

    fun sizeBytes(): Long = if (file.exists()) file.length() else 0L

    fun snapshot(): JSONObject = JSONObject().put("bytes", sizeBytes())
}
