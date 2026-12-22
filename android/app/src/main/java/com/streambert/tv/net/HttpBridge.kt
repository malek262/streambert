package com.streambert.tv.net

import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import com.streambert.tv.stringOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

/**
 * The HTTP transport behind the `http.request` bridge method. It replaces
 * node's http/https and Electron's net for the ported main-process modules:
 * arbitrary headers, no CORS, bounded responses.
 */
class HttpBridge {
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val noRedirectClient = client.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    fun request(params: JSONObject): JSONObject {
        val url = params.stringOrNull("url") ?: return failure("URL_REJECTED", "missing url")
        val method = (params.stringOrNull("method") ?: "GET").uppercase()
        val followRedirects = params.optBoolean("followRedirects", false)
        val maxBytes = params.optLong("maxBytes", DEFAULT_MAX_BYTES).coerceIn(1024, HARD_MAX_BYTES)
        val timeoutMs = params.optLong("timeoutMs", 30000).coerceIn(1000, 120000)
        val allowPrivate = params.optBoolean("allowPrivate", false)

        val guardError = UrlGuard.check(url, allowPrivate)
        if (guardError != null) return failure("URL_REJECTED", guardError)

        val headers = params.optJSONObject("headers")
        val builder = Request.Builder().url(url)
        if (headers != null) {
            val names = headers.keys()
            while (names.hasNext()) {
                val name = names.next()
                if (headers.isNull(name)) continue
                val value = headers.opt(name)?.toString() ?: continue
                if (name.equals("content-length", true)) continue
                builder.header(name, value)
            }
        }

        // A JSON null is not an empty string: optString would turn it into the
        // literal "null" and every body-less request would carry a body, which
        // OkHttp refuses on GET.
        val bodyBase64 = params.stringOrNull("bodyBase64")
        val body = if (bodyBase64.isNullOrEmpty()) {
            null
        } else {
            // OkHttp replaces the Content-Type header with the body's media
            // type, so the type the caller asked for has to be the body's own.
            val declared = headers?.let { sent ->
                sent.keys().asSequence()
                    .firstOrNull { it.equals("content-type", ignoreCase = true) }
                    ?.let { sent.stringOrNull(it) }
            }
            android.util.Base64.decode(bodyBase64, android.util.Base64.DEFAULT)
                .toRequestBody((declared?.takeIf { it.isNotBlank() } ?: "application/octet-stream").toMediaTypeOrNull())
        }
        // OkHttp rejects a body on GET/HEAD; node allows one, but nothing in
        // the ported modules sends it.
        val sendable = if (method == "GET" || method == "HEAD") null else body
        builder.method(method, sendable)

        val active = (if (followRedirects) client else noRedirectClient)
            .newBuilder()
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .build()

        return try {
            active.newCall(builder.build()).execute().use { response ->
                val payload = readBounded(response, maxBytes)
                JSONObject()
                    .put("status", response.code)
                    .put("statusText", response.message)
                    .put("headers", headersOf(response))
                    .put("bodyBase64", android.util.Base64.encodeToString(payload, android.util.Base64.NO_WRAP))
                    .put("url", response.request.url.toString())
            }
        } catch (error: Exception) {
            failure("NETWORK", error.message ?: error.javaClass.simpleName)
        }
    }

    private fun readBounded(response: Response, maxBytes: Long): ByteArray {
        val source = response.body?.source() ?: return ByteArray(0)
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val read = source.read(buffer)
            if (read == -1) break
            total += read
            if (total > maxBytes) throw IllegalStateException("response larger than $maxBytes bytes")
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }

    private fun headersOf(response: Response): JSONObject {
        val out = JSONObject()
        val headers = response.headers
        for (index in 0 until headers.size) {
            val name = headers.name(index).lowercase()
            val existing = out.opt(name)
            if (name == "set-cookie") {
                // node hands the cookie jar an array; joining them breaks it.
                val list = out.optJSONArray(name) ?: JSONArray()
                list.put(headers.value(index))
                out.put(name, list)
            } else if (existing == null) {
                out.put(name, headers.value(index))
            } else {
                out.put(name, "$existing, ${headers.value(index)}")
            }
        }
        return out
    }

    private fun failure(code: String, message: String) = JSONObject()
        .put("__error", true)
        .put("code", code)
        .put("message", message)

    private companion object {
        const val DEFAULT_MAX_BYTES = 32L * 1024 * 1024
        const val HARD_MAX_BYTES = 64L * 1024 * 1024
    }
}
