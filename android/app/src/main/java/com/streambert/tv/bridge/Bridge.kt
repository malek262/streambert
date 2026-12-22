package com.streambert.tv.bridge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import com.streambert.tv.BuildConfig
import com.streambert.tv.MainActivity
import com.streambert.tv.data.LogStore
import com.streambert.tv.data.SecureStore
import com.streambert.tv.data.StateStore
import com.streambert.tv.net.HttpBridge
import com.streambert.tv.player.PlayerServer
import com.streambert.tv.ui.GuestCursor
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * The native side of the WebView bridge.
 *
 * Only the packaged origin, only the main frame, only known methods, and
 * every payload is size checked before it is parsed. Replies and events are
 * delivered to the page with evaluateJavascript on the main frame.
 */
class Bridge(private val activity: MainActivity, private val webView: WebView) {
    private val main = Handler(Looper.getMainLooper())
    private val workers = Executors.newFixedThreadPool(4)
    private val http = HttpBridge()
    private val secure = SecureStore(activity)
    private val state = StateStore(activity)
    private val logs = LogStore(activity)
    private val pending = ConcurrentHashMap<String, CompletableDeferred<JSONObject>>()
    private val cursor = GuestCursor(activity, webView)
    private val currentMethod = ThreadLocal<String>()

    val player = PlayerServer(activity.assets) { event, data -> askShell(event, data) }

    private var blockedRequests = 0L

    fun capabilities(): JSONObject = JSONObject()
        .put("tv", true)
        .put("downloads", false)
        .put("pip", false)
        .put("updates", false)
        .put("discord", false)
        .put("windowChrome", false)
        .put("localFiles", false)
        .put("externalPlayer", false)
        .put("scheduledBackup", false)
        .put("guestFrames", true)
        .put("mediaProxy", true)

    fun info(): JSONObject = JSONObject()
        .put("protocol", PROTOCOL)
        .put("appVersion", BuildConfig.VERSION_NAME)
        .put("platform", "android-tv")
        .put("userAgent", MainActivity.DESKTOP_USER_AGENT)

    // ── Inbound ──────────────────────────────────────────────────────────────

    fun onMessage(payload: String, sourceOrigin: Uri, isMainFrame: Boolean) {
        if (!isMainFrame) return
        if (sourceOrigin.toString().trimEnd('/') != MainActivity.APP_ORIGIN) return
        if (payload.length > MAX_MESSAGE_CHARS) return
        val message = try {
            JSONObject(payload)
        } catch (_: Exception) {
            return
        }
        if (message.optInt("v", 0) != PROTOCOL) return
        val method = message.optString("method", "")
        val id = message.optString("id", "")
        if (method.isEmpty() || id.isEmpty()) return
        val params = message.optJSONObject("params") ?: JSONObject()
        workers.execute { dispatch(method, params, id) }
    }

    private fun dispatch(method: String, params: JSONObject, id: String) {
        currentMethod.set(method)
        try {
            when (method) {
                "app.info" -> ok(id, info())
                "app.ready" -> ok(id, JSONObject())
                "app.bootFailed" -> {
                    logs.write(JSONArray().put(JSONObject().put("boot", params.optString("reason"))))
                    ok(id, JSONObject())
                }
                "app.exit" -> {
                    main.post { activity.finish() }
                    ok(id, JSONObject())
                }
                "app.reset" -> {
                    state.clear()
                    secure.clear()
                    logs.clear()
                    main.post { webView.clearCache(true) }
                    ok(id, JSONObject().put("ok", true))
                }

                "http.request" -> {
                    val result = http.request(params)
                    if (result.optBoolean("__error", false)) {
                        fail(id, result.optString("code", "NETWORK"), result.optString("message", "request failed"))
                    } else {
                        ok(id, result)
                    }
                }

                "dns.lookup" -> {
                    val host = params.optString("hostname", "")
                    val addresses = JSONArray()
                    try {
                        for (address in InetAddress.getAllByName(host)) {
                            addresses.put(
                                JSONObject()
                                    .put("address", address.hostAddress)
                                    .put("family", if (address.address.size == 4) 4 else 6),
                            )
                        }
                    } catch (_: Exception) {
                        // An unresolvable host is an empty answer, not an error.
                    }
                    ok(id, JSONObject().put("addresses", addresses))
                }

                "secure.get" -> ok(id, JSONObject().put("value", secure.get(params.optString("key", "")) ?: JSONObject.NULL))
                "secure.set" -> {
                    secure.set(params.optString("key", ""), params.optString("value", ""))
                    ok(id, JSONObject().put("ok", true))
                }

                "state.load" -> ok(id, JSONObject().put("data", state.load() ?: JSONObject.NULL))
                "state.save" -> {
                    val data = params.optJSONObject("data")
                    val saved = data != null && state.save(data)
                    ok(id, JSONObject().put("ok", saved))
                }
                "state.clear" -> {
                    state.clear()
                    ok(id, JSONObject().put("ok", true))
                }

                "log.write" -> {
                    logs.write(params.optJSONArray("entries") ?: JSONArray())
                    ok(id, JSONObject())
                }
                "log.read" -> ok(id, JSONObject().put("entries", logs.read(params.optInt("limit", 200))))
                "log.clear" -> {
                    logs.clear()
                    ok(id, JSONObject())
                }

                "storage.size" -> ok(id, JSONObject().put("bytes", directorySize()))
                "storage.clearCache" -> {
                    main.post { webView.clearCache(true) }
                    ok(id, JSONObject().put("ok", true))
                }

                "notify.show" -> {
                    ok(id, JSONObject().put("ok", activity.showNotification(params)))
                }
                "intent.open" -> {
                    ok(id, JSONObject().put("ok", openExternal(params.optString("url", ""))))
                }
                "display.zoom" -> {
                    val factor = params.optDouble("factor", 1.0).coerceIn(0.5, 3.0)
                    main.post {
                        webView.evaluateJavascript(
                            "document.documentElement.style.zoom = '$factor'",
                            null,
                        )
                    }
                    ok(id, JSONObject())
                }
                "media.stopped" -> ok(id, JSONObject())
                "guard.stats" -> ok(
                    id,
                    JSONObject()
                        .put("blocked", blockedRequests)
                        .put("total", blockedRequests),
                )

                "player.server.start" -> ok(id, JSONObject().put("port", player.start()))
                "player.session.register" -> {
                    val headers = params.optJSONObject("headers")
                    val map = HashMap<String, String>()
                    if (headers != null) {
                        val names = headers.keys()
                        while (names.hasNext()) {
                            val name = names.next()
                            map[name] = headers.opt(name)?.toString().orEmpty()
                        }
                    }
                    player.register(
                        params.optString("token", ""),
                        PlayerServer.Session(
                            referer = params.optString("referer", "").ifEmpty { null },
                            userAgent = params.optString("userAgent", "").ifEmpty { null },
                            headers = map,
                            allowPrivate = params.optBoolean("allowPrivate", false),
                        ),
                    )
                    ok(id, JSONObject())
                }
                "player.session.release" -> {
                    player.release(params.optString("token", ""))
                    ok(id, JSONObject())
                }
                "player.render.result", "player.rewrite.result" -> {
                    val requestId = params.optString("requestId", "")
                    pending.remove(requestId)?.complete(params)
                    ok(id, JSONObject())
                }

                "cursor.enable" -> {
                    main.post { cursor.setEnabled(params.optBoolean("enabled", false)) }
                    ok(id, JSONObject())
                }
                "cursor.move" -> {
                    main.post { cursor.move(params.optInt("dx", 0), params.optInt("dy", 0)) }
                    ok(id, JSONObject())
                }
                "cursor.click" -> {
                    main.post { cursor.click() }
                    ok(id, JSONObject())
                }

                else -> fail(id, "UNKNOWN_METHOD", method)
            }
        } catch (error: Exception) {
            fail(id, "NATIVE_ERROR", error.message ?: error.javaClass.simpleName)
        }
    }

    // ── Outbound ─────────────────────────────────────────────────────────────

    fun postEvent(event: String, data: JSONObject) {
        val message = JSONObject()
            .put("v", PROTOCOL)
            .put("event", event)
            .put("data", data)
        deliver(message)
    }

    /** Blocking round trip to the shell, used by the loopback player server. */
    private fun askShell(event: String, data: JSONObject): JSONObject? {
        val requestId = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<JSONObject>()
        pending[requestId] = deferred
        postEvent(event, data.put("requestId", requestId))
        return try {
            runBlocking { withTimeoutOrNull(8_000) { deferred.await() } }
        } catch (_: Exception) {
            null
        } finally {
            pending.remove(requestId)
        }
    }

    private fun ok(id: String, result: JSONObject) {
        deliver(
            JSONObject()
                .put("v", PROTOCOL)
                .put("id", id)
                .put("ok", true)
                .put("result", result),
        )
    }

    private fun fail(id: String, code: String, message: String) {
        // The renderer only sees the resolver's own wording, so the native
        // reason is written to the diagnostics log.
        runCatching {
            logs.write(
                JSONArray().put(
                    JSONObject()
                        .put("level", "error")
                        .put("message", "${currentMethod.get() ?: "?"} failed: $code - $message"),
                ),
            )
        }
        deliver(
            JSONObject()
                .put("v", PROTOCOL)
                .put("id", id)
                .put("ok", false)
                .put("error", JSONObject().put("code", code).put("message", message)),
        )
    }

    private fun deliver(message: JSONObject) {
        val json = message.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        main.post {
            webView.evaluateJavascript(
                "window.__STREAMBERT_TV__ && window.__STREAMBERT_TV__.receive($json)",
                null,
            )
        }
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    fun countBlockedRequest() {
        blockedRequests += 1
    }

    fun cursorView() = cursor.view

    private fun openExternal(url: String): Boolean {
        val parsed = try {
            Uri.parse(url)
        } catch (_: Exception) {
            return false
        }
        if (parsed.scheme != "https") return false
        return try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, parsed).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    private fun directorySize(): Long {
        var total = 0L
        for (root in listOf(activity.filesDir, activity.cacheDir)) {
            root.walkTopDown().forEach { if (it.isFile) total += it.length() }
        }
        return total
    }

    fun shutdown() {
        player.stop()
        workers.shutdownNow()
    }

    private companion object {
        const val PROTOCOL = 1
        const val MAX_MESSAGE_CHARS = 256 * 1024
    }
}
