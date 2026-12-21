package com.streambert.tv

import android.content.Context
import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader

/**
 * Assets served with the MIME type they actually are.
 *
 * WebViewAssetLoader guesses the type from the extension through
 * MimeTypeMap, which does not know every web type: an SVG served as
 * text/plain renders as a broken image.
 *
 * Only the known web types are rewritten; anything else is handed back
 * exactly as the loader produced it, and a response that cannot be rebuilt
 * is returned untouched rather than failing the request.
 */
class MimeAssetsPathHandler(context: Context) : WebViewAssetLoader.PathHandler {
    private val delegate = WebViewAssetLoader.AssetsPathHandler(context)

    override fun handle(path: String): WebResourceResponse? {
        val response = delegate.handle(path) ?: return null
        val mimeType = mimeTypeFor(path) ?: return response
        return try {
            WebResourceResponse(
                mimeType,
                response.encoding,
                if (response.statusCode >= 100) response.statusCode else 200,
                response.reasonPhrase?.takeIf { it.isNotEmpty() } ?: "OK",
                response.responseHeaders,
                response.data,
            )
        } catch (_: Exception) {
            response
        }
    }

    private fun mimeTypeFor(path: String): String? {
        val known = MIME_TYPES.firstOrNull { path.endsWith(it.first, ignoreCase = true) }
        if (known != null) return known.second
        val extension = path.substringAfterLast('.', "").lowercase()
        if (extension.isEmpty()) return null
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
    }

    private companion object {
        val MIME_TYPES = listOf(
            ".svg" to "image/svg+xml",
            ".js" to "text/javascript",
            ".mjs" to "text/javascript",
            ".css" to "text/css",
            ".json" to "application/json",
            ".html" to "text/html",
            ".woff2" to "font/woff2",
            ".woff" to "font/woff",
            ".ttf" to "font/ttf",
            ".webp" to "image/webp",
            ".avif" to "image/avif",
        )
    }
}
