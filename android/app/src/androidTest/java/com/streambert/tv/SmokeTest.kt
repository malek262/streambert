package com.streambert.tv

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * The first thing a TV build has to prove: the packaged shell loads from the
 * asset loader, the bridge handshake runs, and the React app mounts without a
 * development server. Every assertion carries the page's own diagnosis, so a
 * failure says what the shell saw instead of just "it did not mount".
 */
@RunWith(AndroidJUnit4::class)
class SmokeTest {

    @Test
    fun shellBootsAndMountsTheApp() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val report = evaluate(scenario, STATE_PROBE)
            val state = report?.let { JSONObject(it) } ?: JSONObject()
            val mounted = state.optBoolean("mounted", false)
            assertTrue("the TV shell did not mount the app: $report", mounted)
        }
    }

    @Test
    fun bridgeIsExposed() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val report = evaluate(scenario, STATE_PROBE)
            val state = report?.let { JSONObject(it) } ?: JSONObject()
            assertTrue("the native message listener is not exposed: $report", state.optBoolean("hasNative", false))
        }
    }

    private fun evaluate(scenario: ActivityScenario<MainActivity>, script: String): String? {
        val deadline = System.currentTimeMillis() + 90_000
        var last: String? = null
        while (System.currentTimeMillis() < deadline) {
            val latch = CountDownLatch(1)
            val value = AtomicReference<String?>(null)
            scenario.onActivity { activity ->
                activity.webViewForTest().evaluateJavascript(script) { result ->
                    value.set(result)
                    latch.countDown()
                }
            }
            if (latch.await(10, TimeUnit.SECONDS)) {
                val raw = value.get()
                last = raw?.removeSurrounding("\"")?.replace("\\\"", "\"")?.replace("\\n", "\n")
                if (last != null && JSONObject(last).optBoolean("mounted", false)) return last
            }
            Thread.sleep(1500)
        }
        return last
    }

    private companion object {
        val STATE_PROBE = """
            (function () {
              var host = window.__STREAMBERT_TV__;
              var root = document.getElementById('root');
              var error = document.querySelector('.tv-boot-error');
              return JSON.stringify({
                url: String(location.href),
                hasHost: !!host,
                hasBoot: !!(host && host.boot),
                hasNative: !!window.streambertNative,
                rootChildren: root ? root.children.length : -1,
                error: error ? error.textContent : '',
                mounted: !!(host && host.boot) && !!root && root.children.length > 0 && !error
              });
            })()
        """.trimIndent()
    }
}
