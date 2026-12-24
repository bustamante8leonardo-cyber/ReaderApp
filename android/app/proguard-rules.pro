# Mantener interfaz JS del puente AndroidBridge
-keepclassmembers class ar.lector.simple.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
