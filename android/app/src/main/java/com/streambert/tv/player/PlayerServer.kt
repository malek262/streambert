package com.streambert.tv.player

import android.content.res.AssetManager
import com.streambert.tv.net.UrlGuard
import okhttp3.OkHttpClient
import okhttp3.Request
import com.streambert.tv.stringOr
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The loopback player server, the Android equivalent of the desktop's local
 * node server: it serves the app's own player page, proxies the stream with
 * the per-source headers and hands HLS playlists to the shell for rewriting.
 *
 * It binds 127.0.0.1 only and every route requires the token of a stream the
 * app itself started.
 */
class PlayerServer(
    private val assets: AssetManager,
    private val askShell: (String, JSONObject) -> JSONObject?,
) {
    data class Session(
        val referer: String?,
        val userAgent: String?,
        val headers: Map<String, String>,
        val allowPrivate: Boolean,
    )

    private val sessions = ConcurrentHashMap<String, Session>()
    private val workers = Executors.newFixedThreadPool(4)
    private var socket: ServerSocket? = null

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    @Synchronized
    fun start(): Int {
        socket?.let { if (!it.isClosed) return it.localPort }
        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        socket = server
        workers.execute { acceptLoop(server) }
        return server.localPort
    }

    fun register(token: String, session: Session) {
        sessions[token] = session
        while (sessions.size > MAX_SESSIONS) {
            val oldest = sessions.keys.firstOrNull() ?: break
            sessions.remove(oldest)
        }
    }

    fun release(token: String) {
        sessions.remove(token)
    }

    @Synchronized
    fun stop() {
        socket?.close()
        socket = null
        workers.shutdownNow()
    }

    private fun acceptLoop(server: ServerSocket) {
        while (!server.isClosed) {
            val client = try {
                server.accept()
            } catch (_: Exception) {
                return
            }
            workers.execute { handle(client) }
        }
    }

    private fun handle(client: Socket) {
        client.soTimeout = 20000
        try {
            client.use { socket ->
                val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
                val requestLine = reader.readLine() ?: return
                val headers = HashMap<String, String>()
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    val index = line.indexOf(':')
                    if (index > 0) headers[line.substring(0, index).trim().lowercase()] =
                        line.substring(index + 1).trim()
                }
                val parts = requestLine.split(' ')
                if (parts.size < 2 || parts[0] != "GET") {
                    respond(socket.getOutputStream(), 405, "Method Not Allowed", "text/plain", "method not allowed".toByteArray())
                    return
                }
                val target = parts[1]
                val path = target.substringBefore('?')
                val query = parseQuery(target.substringAfter('?', ""))
                val out = socket.getOutputStream()
                when (path) {
                    "/player" -> servePlayer(out, query["t"].orEmpty())
                    "/proxy" -> proxy(out, query["t"].orEmpty(), query["url"].orEmpty(), headers)
                    "/hls.js" -> serveAsset(out, "hls.min.js")
                    else -> respond(out, 404, "Not Found", "text/plain", "not found".toByteArray())
                }
            }
        } catch (_: Exception) {
            // A client that disappears mid-response is normal.
        }
    }

    private fun servePlayer(out: OutputStream, token: String) {
        if (token.isEmpty() || !sessions.containsKey(token)) {
            respond(out, 404, "Not Found", "text/plain", "unknown stream".toByteArray())
            return
        }
        val answer = askShell("player.render", JSONObject().put("token", token))
        val body = answer?.stringOr("body").orEmpty()
        if (answer == null || answer.optInt("status", 0) != 200) {
            respond(out, 404, "Not Found", "text/plain", "player page unavailable".toByteArray())
            return
        }
        respond(out, 200, "OK", "text/html; charset=utf-8", body.toByteArray(Charsets.UTF_8))
    }

    private fun serveAsset(out: OutputStream, name: String) {
        val bytes = try {
            assets.open(name).use { it.readBytes() }
        } catch (_: Exception) {
            respond(out, 404, "Not Found", "text/plain", "asset missing".toByteArray())
            return
        }
        respond(out, 200, "OK", "application/javascript; charset=utf-8", bytes)
    }

    private fun proxy(out: OutputStream, token: String, encodedUrl: String, requestHeaders: Map<String, String>) {
        val session = sessions[token]
        if (session == null || encodedUrl.isEmpty()) {
            respond(out, 404, "Not Found", "text/plain", "unknown stream".toByteArray())
            return
        }
        val target = try {
            URLDecoder.decode(encodedUrl, "UTF-8")
        } catch (_: Exception) {
            respond(out, 400, "Bad Request", "text/plain", "bad url".toByteArray())
            return
        }
        val guardError = UrlGuard.check(target, session.allowPrivate)
        if (guardError != null) {
            respond(out, 403, "Forbidden", "text/plain", guardError.toByteArray())
            return
        }

        val builder = Request.Builder().url(target)
        session.referer?.let { builder.header("Referer", it) }
        session.userAgent?.let { builder.header("User-Agent", it) }
        for ((name, value) in session.headers) {
            if (!name.equals("referer", true) && !name.equals("user-agent", true)) builder.header(name, value)
        }
        requestHeaders["range"]?.let { builder.header("Range", it) }
        requestHeaders["if-range"]?.let { builder.header("If-Range", it) }

        try {
            client.newCall(builder.build()).execute().use { response ->
                val contentType = response.header("content-type").orEmpty()
                val isPlaylist = contentType.contains("mpegurl", true) ||
                    contentType.contains("x-mpegURL", true) ||
                    target.substringBefore('?').endsWith(".m3u8", true)

                if (isPlaylist) {
                    val text = response.body?.string().orEmpty()
                    val rewritten = askShell(
                        "player.rewrite",
                        JSONObject()
                            .put("token", token)
                            .put("text", text)
                            .put("playlistUrl", response.request.url.toString()),
                    )?.stringOr("text") ?: text
                    respond(
                        out,
                        response.code,
                        response.message,
                        "application/vnd.apple.mpegurl",
                        rewritten.toByteArray(Charsets.UTF_8),
                    )
                    return
                }

                val body = response.body
                val length = body?.contentLength() ?: -1L
                val header = StringBuilder()
                header.append("HTTP/1.1 ${response.code} ${response.message}\r\n")
                header.append("Content-Type: ${contentType.ifEmpty { "application/octet-stream" }}\r\n")
                if (length >= 0) header.append("Content-Length: $length\r\n")
                response.header("content-range")?.let { header.append("Content-Range: $it\r\n") }
                response.header("accept-ranges")?.let { header.append("Accept-Ranges: $it\r\n") }
                header.append("Cache-Control: no-store\r\n")
                header.append("Connection: close\r\n\r\n")
                out.write(header.toString().toByteArray(Charsets.UTF_8))
                val source = body?.source()
                if (source != null) {
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = source.read(buffer)
                        if (read == -1) break
                        out.write(buffer, 0, read)
                    }
                }
                out.flush()
            }
        } catch (error: Exception) {
            respond(out, 502, "Bad Gateway", "text/plain", (error.message ?: "upstream error").toByteArray())
        }
    }

    private fun respond(out: OutputStream, status: Int, reason: String, contentType: String, body: ByteArray) {
        val header = StringBuilder()
        header.append("HTTP/1.1 $status $reason\r\n")
        header.append("Content-Type: $contentType\r\n")
        header.append("Content-Length: ${body.size}\r\n")
        header.append("Cache-Control: no-store\r\n")
        header.append("Connection: close\r\n\r\n")
        out.write(header.toString().toByteArray(Charsets.UTF_8))
        out.write(body)
        out.flush()
    }

    private fun parseQuery(query: String): Map<String, String> {
        if (query.isEmpty()) return emptyMap()
        return query.split('&').mapNotNull { pair ->
            val index = pair.indexOf('=')
            if (index <= 0) null
            else pair.substring(0, index) to URLDecoder.decode(pair.substring(index + 1), "UTF-8")
        }.toMap()
    }

    private companion object {
        const val MAX_SESSIONS = 8
    }
}
