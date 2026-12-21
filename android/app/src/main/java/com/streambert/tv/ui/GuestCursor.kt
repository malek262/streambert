package com.streambert.tv.ui

import android.app.Activity
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout

/**
 * A remote-controlled pointer for guest pages.
 *
 * Provider players are built for a mouse: some need a click before they
 * start, and their own menus are not reachable with a D-pad. When the shell
 * reports that the focus is on a guest frame, the remote moves this cursor
 * and OK injects a real touch at that position, so the WebView routes it into
 * the right frame exactly like a finger would.
 */
class GuestCursor(private val activity: Activity, private val webView: WebView) {
    private var enabled = false
    private var x = 0f
    private var y = 0f

    val view: View = CursorView(activity).apply {
        visibility = View.GONE
        isClickable = false
        isFocusable = false
    }

    fun setEnabled(on: Boolean) {
        if (on && !enabled) {
            x = webView.width / 2f
            y = webView.height / 2f
        }
        enabled = on
        view.visibility = if (on) View.VISIBLE else View.GONE
        view.invalidate()
    }

    fun move(dx: Int, dy: Int) {
        if (!enabled) return
        val step = (webView.resources.displayMetrics.density * 28f)
        x = (x + dx * step).coerceIn(8f, (webView.width - 8).toFloat().coerceAtLeast(8f))
        y = (y + dy * step).coerceIn(8f, (webView.height - 8).toFloat().coerceAtLeast(8f))
        view.invalidate()
    }

    fun click() {
        if (!enabled) return
        val now = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0)
        val up = MotionEvent.obtain(now, now + 40, MotionEvent.ACTION_UP, x, y, 0)
        try {
            webView.dispatchTouchEvent(down)
            webView.dispatchTouchEvent(up)
        } finally {
            down.recycle()
            up.recycle()
        }
    }

    private inner class CursorView(context: android.content.Context) : View(context) {
        private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = android.graphics.Color.WHITE
            style = android.graphics.Paint.Style.FILL
        }
        private val ring = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = android.graphics.Color.argb(200, 229, 9, 20)
            style = android.graphics.Paint.Style.STROKE
            strokeWidth = 4f
        }

        override fun onDraw(canvas: android.graphics.Canvas) {
            super.onDraw(canvas)
            canvas.drawCircle(x, y, 9f, paint)
            canvas.drawCircle(x, y, 16f, ring)
        }
    }

    fun attachTo(parent: FrameLayout) {
        parent.addView(
            view,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
    }
}
