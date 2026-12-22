package com.streambert.tv

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.streambert.tv.bridge.Bridge
import com.streambert.tv.net.BlockList
import com.streambert.tv.stringOr
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * The TV host: one WebView, the packaged React app, and the native services
 * behind the bridge. Everything the viewer sees is the existing web UI; the
 * native side owns the things a web page cannot do on a television.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var bridge: Bridge
    private val guestDocuments = com.streambert.tv.net.GuestDocumentLoader()
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)
        webView = WebView(this)
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        setContentView(root)

        bridge = Bridge(this, webView)
        bridge.cursorView().let { view ->
            root.addView(
                view,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }

        configureWebView()
        installBridge()
        loadShell()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            // The packaged app is served over https and the app's own player
            // page and media proxy live on the loopback server, so the only
            // cleartext frame the app embeds is its own. The network security
            // config keeps cleartext limited to 127.0.0.1 and localhost.
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = false
            userAgentString = DESKTOP_USER_AGENT
            cacheMode = WebSettings.LOAD_DEFAULT
            setGeolocationEnabled(false)
        }
        webView.setBackgroundColor(Color.BLACK)
        webView.isFocusable = true
        webView.isFocusableInTouchMode = true
        webView.requestFocus()
        // Provider pages embed their player in third-party frames and those
        // frames need their cookies; the WebView blocks them by default,
        // while the desktop's persist:player session did not.
        android.webkit.CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    }

    private fun installBridge() {
        val supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        if (supported) {
            WebViewCompat.addWebMessageListener(
                webView,
                "streambertNative",
                setOf(APP_ORIGIN),
            ) { _, message, sourceOrigin, isMainFrame, _ ->
                val data = message.data
                if (data is String) bridge.onMessage(data, sourceOrigin, isMainFrame)
            }
        }

        val bootScript = bootScript()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, bootScript, setOf("*"))
            WebViewCompat.addDocumentStartJavaScript(webView, guestAgent(), setOf("*"))
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", MimeAssetsPathHandler(this))
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                val scheme = url.scheme?.lowercase()
                if (scheme != "http" && scheme != "https" && scheme != "data" && scheme != "blob") {
                    bridge.countBlockedRequest()
                    return emptyResponse()
                }
                if (url.host == ASSET_HOST) {
                    val response = assetLoader.shouldInterceptRequest(url)
                    // A packaged path that does not exist must not fall back to
                    // the network.
                    if (response == null && url.path?.startsWith("/assets/") == true) return emptyResponse()
                    return response
                }
                // The app's own page is never filtered: the desktop blocks ads
                // in the player session only.
                if (isGuestRequest(request) && BlockList.isBlocked(url.toString(), isTrailerGuest(request))) {
                    bridge.countBlockedRequest()
                    return emptyResponse()
                }
                // Guest documents: the providers that refuse to be framed are
                // loaded with the framing headers removed, as on desktop.
                if (url.host != "127.0.0.1" && url.host != "localhost") {
                    return guestDocuments.intercept(request)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url
                val allowed = url.host == ASSET_HOST || url.toString() == "about:blank"
                return !allowed
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                val url = request.url
                if (url.host == ASSET_HOST) return
                bridge.postEvent(
                    "guest.error",
                    JSONObject()
                        .put("url", url.toString())
                        .put("isMainFrame", request.isForMainFrame)
                        .put("errorCode", error.errorCode)
                        .put("errorDescription", error.description?.toString() ?: "ERR_FAILED"),
                )
            }

            override fun onReceivedSslError(view: WebView, handler: android.webkit.SslErrorHandler, error: android.net.http.SslError) {
                handler.cancel()
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    view.evaluateJavascript(bootScript, null)
                    view.evaluateJavascript(guestAgent(), null)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                request.deny()
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean = true

            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (customView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                webView.visibility = View.GONE
                (window.decorView as ViewGroup).addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    ),
                )
            }

            override fun onHideCustomView() {
                val view = customView ?: return
                (window.decorView as ViewGroup).removeView(view)
                customView = null
                webView.visibility = View.VISIBLE
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
            }
        }
    }

    private fun bootScript(): String {
        val boot = JSONObject()
            .put("protocol", 1)
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("platform", "android-tv")
            .put("userAgent", DESKTOP_USER_AGENT)
            .put("capabilities", bridge.capabilities())
        val json = boot.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        return """
            (function () {
              if (window.__STREAMBERT_TV__) return;
              window.__STREAMBERT_TV__ = {
                boot: $json,
                queue: [],
                receive: function (message) { this.queue.push(message); }
              };
            })();
        """.trimIndent()
    }

    private fun guestAgent(): String = try {
        assets.open("guest-agent.js").use { it.readBytes().toString(Charsets.UTF_8) }
    } catch (_: Exception) {
        "/* guest agent missing */"
    }

    private fun loadShell() {
        webView.loadUrl("$APP_ORIGIN/assets/www/index.html")
    }

    private fun emptyResponse() = WebResourceResponse(
        "text/plain",
        "utf-8",
        204,
        "No Content",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0)),
    )

    private fun headerOf(request: WebResourceRequest, name: String): String? =
        request.requestHeaders.entries
            .firstOrNull { it.key.equals(name, ignoreCase = true) }
            ?.value

    /**
     * A request made by a guest frame. The app's own document is the only
     * main frame, and its sub-resources carry the packaged origin as referrer;
     * a guest document announces itself with Sec-Fetch-Dest: iframe.
     */
    private fun isGuestRequest(request: WebResourceRequest): Boolean {
        if (request.isForMainFrame) return false
        if (request.url.host == ASSET_HOST) return false
        val dest = headerOf(request, "Sec-Fetch-Dest")?.lowercase()
        if (dest == "iframe" || dest == "frame") return true
        val referer = headerOf(request, "Referer") ?: return true
        return !referer.startsWith(APP_ORIGIN)
    }

    /** The desktop's trailer session keeps a few YouTube assets open. */
    private fun isTrailerGuest(request: WebResourceRequest): Boolean {
        val hosts = listOfNotNull(request.url.host, runCatching { Uri.parse(headerOf(request, "Referer") ?: "").host }.getOrNull())
        return hosts.any { host ->
            host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")
        }
    }

    // ── Lifecycle and input ──────────────────────────────────────────────────

    override fun onPause() {
        // Leaving the app must silence playback immediately.
        webView.evaluateJavascript(
            "document.querySelectorAll('video').forEach(function (v) { try { v.pause(); } catch (e) {} });",
            null,
        )
        webView.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        webView.requestFocus()
    }

    override fun onDestroy() {
        bridge.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // The page decides first: it closes the innermost overlay, then
        // navigates back, and only at the root does the app leave.
        webView.evaluateJavascript(
            "(function(){try{return !!(window.__STREAMBERT_TV__ && window.__STREAMBERT_TV__.onBackKey && window.__STREAMBERT_TV__.onBackKey());}catch(e){return false;}})()",
        ) { value ->
            if (value != "true") {
                if (customView != null) {
                    webView.webChromeClient?.onHideCustomView()
                } else {
                    finish()
                }
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (!webView.hasFocus()) webView.requestFocus()
        return super.dispatchKeyEvent(event)
    }

    /** Instrumentation reaches the shell through this; production code does not. */
    fun webViewForTest(): WebView = webView

    fun showNotification(params: JSONObject): Boolean {        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        val channelId = "streambert"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(channelId, "Streambert", NotificationManager.IMPORTANCE_LOW),
            )
        }
        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(params.stringOr("title", "Streambert"))
            .setContentText(params.stringOr("body"))
            .setSilent(params.optBoolean("silent", false))
            .build()
        return try {
            manager.notify(1, notification)
            true
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        const val ASSET_HOST = "appassets.androidplatform.net"
        const val APP_ORIGIN = "https://$ASSET_HOST"

        /**
         * Provider pages are written for desktop browsers; a WebView user
         * agent ("wv") gets several of them rejected outright.
         */
        const val DESKTOP_USER_AGENT =
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
                "Chrome/131.0.0.0 Safari/537.36"
    }
}
