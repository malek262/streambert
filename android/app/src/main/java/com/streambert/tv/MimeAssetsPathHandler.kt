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
 * text/plain renders as a broken image, and a module script with the wrong
 * type is refused outright.
 */
class MimeAssetsPathHandler(context: Context) : WebViewAssetLoader.PathHandler {
    private val delegate = WebViewAssetLoader.AssetsPathHandler(context)

    override fun handle(path: String): WebResourceResponse? {
        val response = delegate.handle(path) ?: return null
        val mimeType = MIME_TYPES.firstOrNull { path.endsWith(it.first, ignoreCase = true) }?.second
            ?: response.mimeType
            ?: MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(path.substringAfterLast('.', "").lowercase())
            ?: "application/octet-stream"
        return WebResourceResponse(
            mimeType,
            response.encoding,
            response.statusCode,
            response.reasonPhrase,
            response.responseHeaders,
            response.data,
        )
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
