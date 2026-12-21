package com.streambert.tv.net

import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URL

/**
 * The same SSRF guard the desktop resolvers apply: only public http(s)
 * targets may reach the proxy or the native HTTP bridge, unless the caller
 * owns the target (a playlist the viewer imported, which may point at their
 * own network).
 */
object UrlGuard {
    fun check(rawUrl: String, allowPrivate: Boolean = false): String? {
        val url = try {
            URL(rawUrl)
        } catch (_: Exception) {
            return "invalid url"
        }
        if (url.protocol != "http" && url.protocol != "https") return "unsupported protocol"
        if (url.host.isNullOrBlank()) return "missing host"
        if (allowPrivate) return null
        val addresses = try {
            InetAddress.getAllByName(url.host)
        } catch (_: Exception) {
            return "host does not resolve"
        }
        for (address in addresses) {
            if (isPrivate(address)) return "private address"
        }
        return null
    }

    fun isPrivate(address: InetAddress): Boolean {
        if (address.isLoopbackAddress || address.isAnyLocalAddress || address.isLinkLocalAddress ||
            address.isSiteLocalAddress || address.isMulticastAddress
        ) {
            return true
        }
        return when (address) {
            is Inet4Address -> {
                val bytes = address.address
                val first = bytes[0].toInt() and 0xFF
                val second = bytes[1].toInt() and 0xFF
                first == 0 ||
                    first == 10 ||
                    (first == 100 && second in 64..127) ||
                    (first == 169 && second == 254) ||
                    (first == 172 && second in 16..31) ||
                    (first == 192 && second == 168) ||
                    first >= 224
            }
            is Inet6Address -> {
                val text = address.hostAddress?.lowercase().orEmpty()
                text.startsWith("fc") || text.startsWith("fd") || text.startsWith("fe8") ||
                    text.startsWith("fe9") || text.startsWith("fea") || text.startsWith("feb")
            }
            else -> true
        }
    }
}
