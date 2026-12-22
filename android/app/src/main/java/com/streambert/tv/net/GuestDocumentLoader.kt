package com.streambert.tv.net

import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.FilterInputStream
import java.io.InputStream
import java.util.concurrent.TimeUnit

/**
 * Guest documents that refuse to be framed.
 *
 * Electron loaded providers in a top-level `<webview>`, so a provider that
 * answers with `X-Frame-Options` or a `frame-ancestors` policy never
 * mattered. On TV the same page is framed, and the WebView refuses it with
 * ERR_BLOCKED_BY_RESPONSE. The framing headers are dropped here, exactly as
 * the desktop's request hooks did, so the provider loads as it always did.
 *
 * Only document requests are intercepted: scripts, images and media keep
 * going through the WebView's own network stack.
 */
class GuestDocumentLoader {
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .cookieJar(WebViewCookieJar())
        .build()

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        return try {
            val url = request.url ?: return null
            if (!request.method.equals("GET", ignoreCase = true)) return null
            if (url.scheme != "http" && url.scheme != "https") return null
            if (UrlGuard.check(url.toString()) != null) return null
            if (!looksLikeDocument(request)) return null

            val builder = Request.Builder().url(url.toString())
            for ((name, value) in request.requestHeaders) {
                val lower = name.lowercase()
                if (lower in SKIP_REQUEST_HEADERS) continue
                builder.header(name, value)
            }
            // The desktop loads a provider in a top-level guest, so the provider
            // sees a plain navigation. A framed request announces itself through
            // Sec-Fetch-Dest and the referrer, and some providers refuse it.
            for (name in FETCH_METADATA_HEADERS) builder.removeHeader(name)
            builder.header("Sec-Fetch-Dest", "document")
            builder.header("Sec-Fetch-Mode", "navigate")
            builder.header("Sec-Fetch-Site", "none")
            builder.header("Sec-Fetch-User", "?1")

            // The response has to stay open: the WebView reads the body after
            // this call returns.
            val response = client.newCall(builder.build()).execute()
            val web = toWebResponse(response)
            if (web == null) response.close()
            web
        } catch (_: Exception) {
            // Falling back to the WebView's own loader keeps the failure
            // visible instead of turning it into a blank frame.
            null
        }
    }

    private fun looksLikeDocument(request: WebResourceRequest): Boolean {
        val accept = request.requestHeaders.entries
            .firstOrNull { it.key.equals("Accept", ignoreCase = true) }
            ?.value
            ?: return false
        return accept.contains("text/html", ignoreCase = true)
    }

    private fun toWebResponse(response: Response): WebResourceResponse? {
        val body = response.body ?: return null
        val status = if (response.code >= 100) response.code else 200
        val reason = response.message.takeIf { it.isNotEmpty() } ?: "OK"
        val contentType = response.header("content-type").orEmpty()
        val mimeType = contentType.substringBefore(';').trim().ifEmpty { "text/html" }
        val encoding = CHARSET.find(contentType)?.groupValues?.get(1) ?: "utf-8"
        val stream = ClosingStream(body.byteStream()) { body.close() }
        return WebResourceResponse(mimeType, encoding, status, reason, responseHeaders(response), stream)
    }

    private fun responseHeaders(response: Response): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for (name in response.headers.names()) {
            val lower = name.lowercase()
            if (lower in DROP_RESPONSE_HEADERS) continue
            if (lower == "content-security-policy") {
                val cleaned = stripFrameAncestors(response.headers.values(name).joinToString("; "))
                if (cleaned != null) out[name] = cleaned
                continue
            }
            out[name] = response.headers.values(name).joinToString(", ")
        }
        return out
    }

    private class ClosingStream(
        delegate: InputStream,
        private val onClose: () -> Unit,
    ) : FilterInputStream(delegate) {
        override fun close() {
            try {
                super.close()
            } finally {
                onClose()
            }
        }
    }

    private class WebViewCookieJar : CookieJar {
        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val header = runCatching { CookieManager.getInstance().getCookie(url.toString()) }.getOrNull()
            if (header.isNullOrEmpty()) return emptyList()
            return header.split(";").mapNotNull { Cookie.parse(url, it.trim()) }
        }

        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            val manager = runCatching { CookieManager.getInstance() }.getOrNull() ?: return
            for (cookie in cookies) {
                runCatching { manager.setCookie(url.toString(), cookie.toString()) }
            }
        }
    }

    companion object {
        private val SKIP_REQUEST_HEADERS = setOf(
            "accept-encoding",
            "connection",
            "content-length",
            "cookie",
            "host",
            "origin",
        )

        private val FETCH_METADATA_HEADERS = setOf(
            "sec-fetch-dest",
            "sec-fetch-mode",
            "sec-fetch-site",
            "sec-fetch-user",
            "sec-ch-ua",
            "sec-ch-ua-mobile",
            "sec-ch-ua-platform",
        )

        private val DROP_RESPONSE_HEADERS = setOf(
            "x-frame-options",
            "content-encoding",
            "content-length",
            "transfer-encoding",
            "connection",
            "set-cookie",
        )

        private val CHARSET = Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE)

        /**
         * Removes the `frame-ancestors` directive and nothing else, so the
         * rest of a provider's policy still applies.
         * @return the remaining policy, or null when nothing is left
         */
        fun stripFrameAncestors(policy: String): String? {
            val kept = policy.split(";")
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .filterNot { it.startsWith("frame-ancestors", ignoreCase = true) }
            return if (kept.isEmpty()) null else kept.joinToString("; ")
        }
    }
}
