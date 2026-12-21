package com.streambert.tv.data

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * The durable mirror of the renderer's user state, the same contract the
 * desktop keeps in src/ipc/userState.js: one JSON document, written
 * atomically, never partially.
 */
class StateStore(context: Context) {
    private val file = File(context.filesDir, "user-state.json")

    fun load(): JSONObject? {
        if (!file.exists()) return null
        return try {
            JSONObject(file.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    fun save(data: JSONObject): Boolean {
        val temp = File(file.parentFile, "${file.name}.tmp")
        return try {
            temp.writeText(data.toString(), Charsets.UTF_8)
            if (!temp.renameTo(file)) {
                temp.copyTo(file, overwrite = true)
                temp.delete()
            }
            true
        } catch (_: Exception) {
            temp.delete()
            false
        }
    }

    fun clear() {
        file.delete()
    }
}
