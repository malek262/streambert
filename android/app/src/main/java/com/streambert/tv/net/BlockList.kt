package com.streambert.tv.net

/**
 * The desktop's ad/tracker blocking for the player session, applied to the
 * TV guest frames.
 *
 * On the desktop this is `playerSession.webRequest.onBeforeRequest` with
 * BLOCKED_HOSTS: the request is cancelled, except for a media URL (.m3u8 /
 * .vtt), which is only refused when its host is on the list. The trailer
 * session uses the same list without TRAILER_KEEP_OPEN plus the YouTube ad
 * patterns, so a YouTube embed keeps the assets it needs to play.
 *
 * The patterns are Chrome match patterns: `*://` covers http(s) and ws(s),
 * a leading `*.` covers the domain and its subdomains, and `*` in the path
 * matches any run of characters.
 */
object BlockList {

    private class Rule(val host: String, val path: Regex?)

    private val playerRules = BlockedHosts.all.map(::compile)

    private val trailerRules = (
        BlockedHosts.all.filterNot { BlockedHosts.trailerKeepOpen.contains(it) } +
            BlockedHosts.youtubeAdPatterns
        ).map(::compile)

    private fun compile(pattern: String): Rule {
        val rest = pattern.substringAfter("://", pattern)
        val slash = rest.indexOf('/')
        val host = (if (slash >= 0) rest.substring(0, slash) else rest).lowercase()
        val path = if (slash >= 0) rest.substring(slash) else ""
        return Rule(host, if (path.isEmpty()) null else wildcard(path))
    }

    private fun wildcard(pattern: String): Regex =
        Regex("^" + pattern.split("*").joinToString(".*") { Regex.escape(it) })

    private fun hostMatches(pattern: String, host: String): Boolean = when {
        pattern == "*" -> true
        pattern.startsWith("*.") -> {
            val bare = pattern.substring(2)
            host == bare || host.endsWith(".$bare")
        }
        else -> host == pattern
    }

    /**
     * @param trailer true for a YouTube guest, which keeps the assets the
     *   desktop's trailer session leaves open.
     */
    fun isBlocked(rawUrl: String, trailer: Boolean = false): Boolean {
        val schemeEnd = rawUrl.indexOf("://")
        if (schemeEnd <= 0) return false
        val scheme = rawUrl.substring(0, schemeEnd).lowercase()
        if (scheme != "http" && scheme != "https" && scheme != "ws" && scheme != "wss") return false

        val rest = rawUrl.substring(schemeEnd + 3)
        val cut = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
        val authority = if (cut >= 0) rest.substring(0, cut) else rest
        val host = authority.substringAfterLast('@').let { part ->
            if (part.startsWith("[")) part.substringAfter('[').substringBefore(']') else part.substringBefore(':')
        }.lowercase()
        if (host.isEmpty()) return false

        // A provider URL is not always encoded, so the path and query are read
        // as they are; the fragment never takes part in a match.
        val path = (if (cut >= 0) rest.substring(cut) else "/").substringBefore('#')

        // A media URL is only refused by its host, exactly like the desktop.
        val media = rawUrl.contains(".m3u8") || rawUrl.contains(".vtt")
        val rules = if (trailer) trailerRules else playerRules
        return rules.any { rule ->
            hostMatches(rule.host, host) && (media || rule.path == null || rule.path.containsMatchIn(path))
        }
    }
}
