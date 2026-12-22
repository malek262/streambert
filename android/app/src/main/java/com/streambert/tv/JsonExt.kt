package com.streambert.tv

import org.json.JSONObject

/**
 * org.json reads a JSON null through optString as the string "null". That is
 * how a request without a body once reached OkHttp with one and every
 * body-less call from the ported main process failed. These helpers keep the
 * difference between an absent value and a null one visible.
 */
fun JSONObject.stringOrNull(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key, "")

fun JSONObject.stringOr(key: String, fallback: String = ""): String = stringOrNull(key) ?: fallback
