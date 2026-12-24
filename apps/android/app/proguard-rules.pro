# Web views call these from JavaScript.
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
# The agent browser library reflects over its own classes.
-keep class dev.agentwebview.** { *; }
-dontwarn **
