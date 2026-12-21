# The bridge parses JSON with org.json, which is part of the platform.
-dontwarn org.json.**

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**

# Keep the bridge entry points that are only reached from JavaScript.
-keepclassmembers class com.streambert.tv.bridge.** { *; }
