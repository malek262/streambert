package com.streambert.tv

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * The first thing a TV build has to prove: the packaged shell loads from the
 * asset loader, the bridge handshake runs, and the React app mounts without a
 * development server.
 */
@RunWith(AndroidJUnit4::class)
class SmokeTest {

    @Test
    fun shellBootsAndMountsTheApp() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val booted = poll(scenario) {
                """
                (function () {
                  var host = window.__STREAMBERT_TV__;
                  if (!host || !host.boot) return false;
                  var root = document.getElementById('root');
                  if (!root || root.children.length === 0) return false;
                  return !document.querySelector('.tv-boot-error');
                })()
                """.trimIndent()
            }
            assertTrue("the TV shell did not mount the app within the timeout", booted)
        }
    }

    @Test
    fun bridgeHandshakeAnswers() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val answered = poll(scenario) {
                """
                (function () {
                  return !!(window.streambertNative && typeof window.streambertNative.postMessage === 'function');
                })()
                """.trimIndent()
            }
            assertTrue("the native message listener is not exposed", answered)
        }
    }

    private fun poll(scenario: ActivityScenario<MainActivity>, script: () -> String): Boolean {
        val deadline = System.currentTimeMillis() + 90_000
        while (System.currentTimeMillis() < deadline) {
            val latch = CountDownLatch(1)
            val value = AtomicReference<String?>(null)
            val source = script()
            scenario.onActivity { activity ->
                activity.webViewForTest().evaluateJavascript(source) { result ->
                    value.set(result)
                    latch.countDown()
                }
            }
            if (latch.await(10, TimeUnit.SECONDS) && value.get() == "true") return true
            Thread.sleep(1500)
        }
        return false
    }
}
