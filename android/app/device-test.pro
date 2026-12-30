# Only for device tests (-PtvTest). The tests call the app and these libraries directly, from an APK that R8
# processes separately. Everything else stays shrunk as in a real release. Never add a library here to
# make a test pass: ship the missing rule with the module that uses the library.
-keep class fyi.kuijper.throwback.** { *; }
-keep class androidx.** { *; }
-keep class kotlin.** { *; }
-keep class kotlinx.** { *; }
-keep class coil3.** { *; }
-keep class okhttp3.** { *; }
-keep class okio.** { *; }
