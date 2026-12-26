package ar.lector.simple

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.content.ContentValues
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: SharedPreferences
    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var setupOverlay: LinearLayout
    private lateinit var setupUrlInput: EditText
    private lateinit var setupCancelBtn: Button
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorDetailText: TextView

    @Volatile
    private var readerActive: Boolean = false
    private var currentAppUrl: String = ""
    private var currentAppHost: String? = null
    private var mainFrameFailed: Boolean = false
    private var setupOpenedFromApp: Boolean = false

    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null

        if (result.resultCode != RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun setReaderActive(active: Boolean) {
            readerActive = active
        }

        @JavascriptInterface
        fun openUrlConfig() {
            runOnUiThread {
                showSetupOverlay(fromApp = true)
            }
        }

        @JavascriptInterface
        fun saveBase64File(filename: String, mimeType: String, base64Data: String): Boolean {
            return try {
                val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, mimeType)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val resolver = applicationContext.contentResolver
                    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: return false
                    resolver.openOutputStream(uri)?.use { it.write(bytes) }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                } else {
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
                    val outFile = File(dir, safeName)
                    FileOutputStream(outFile).use { it.write(bytes) }
                }
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Guardado en Descargas: $safeName", Toast.LENGTH_LONG).show()
                }
                true
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Error al guardar archivo", Toast.LENGTH_SHORT).show()
                }
                false
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)

        // Barra superior/inferior oscura y cómoda para leer sin encandilar
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0B1120"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Respetar cámara frontal y barra de navegación en Android 12–15
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#0B1120"))
        }

        setupOverlay = buildSetupOverlay()
        errorOverlay = buildErrorOverlay()

        rootContainer.addView(webView)
        rootContainer.addView(errorOverlay)
        rootContainer.addView(setupOverlay)
        setContentView(rootContainer)

        configureWebView()
        setupBackNavigation()

        val initialUrl = resolveInitialUrl()
        if (isValidConfiguredUrl(initialUrl)) {
            loadAppUrl(initialUrl)
        } else {
            showSetupOverlay(fromApp = false)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return false
                if (scheme == "blob" || scheme == "data" || scheme == "about") return false

                val targetHost = uri.host?.lowercase()
                val appHost = currentAppHost?.lowercase()
                if (appHost != null && targetHost == appHost) {
                    return false
                }

                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (_: ActivityNotFoundException) {
                    true
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                mainFrameFailed = false
                readerActive = false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!mainFrameFailed) {
                    errorOverlay.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    injectFallbackBridgeIfNeeded()
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    mainFrameFailed = true
                    readerActive = false
                    val desc = error?.description?.toString() ?: "Sin conexión o enlace incorrecto."
                    showErrorOverlay(desc)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback

                val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                // Usar */* evita que Android grisear archivos .epub o .json por MIME desconocido
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    if (allowMultiple) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }

                return try {
                    fileChooserLauncher.launch(Intent.createChooser(intent, "Seleccionar archivo"))
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = null
                    Toast.makeText(this@MainActivity, "No se pudo abrir el selector de archivos.", Toast.LENGTH_SHORT).show()
                    false
                }
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message ?: "")
                    .setPositiveButton("Aceptar") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message ?: "")
                    .setPositiveButton("Aceptar") { _, _ -> result?.confirm() }
                    .setNegativeButton("Cancelar") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
        }
    }

    /**
     * Si el sitio cargado es V1.0.0 (sin window.LectorNative.__v110), instala un observador
     * para que los botones de volumen y el botón Atrás funcionen igual.
     */
    private fun injectFallbackBridgeIfNeeded() {
        val js = """
            (function() {
              if (window.LectorNative && window.LectorNative.__v110) {
                window.LectorNative.syncReaderState();
                return;
              }
              function sync() {
                var er = document.getElementById('epub-reader');
                var pr = document.getElementById('pdf-reader');
                var active = (er && !er.classList.contains('hidden')) || (pr && !pr.classList.contains('hidden'));
                if (window.AndroidBridge) window.AndroidBridge.setReaderActive(Boolean(active));
              }
              window.LectorNative = {
                __fallback: true,
                syncReaderState: sync,
                onHardwarePageTurn: function(dir) {
                  var er = document.getElementById('epub-reader');
                  var pr = document.getElementById('pdf-reader');
                  var btn = null;
                  if (er && !er.classList.contains('hidden')) {
                    btn = document.getElementById(dir === 'next' ? 'epub-next-btn' : 'epub-prev-btn');
                  } else if (pr && !pr.classList.contains('hidden')) {
                    btn = document.getElementById(dir === 'next' ? 'pdf-next-btn' : 'pdf-prev-btn');
                  }
                  if (btn && !btn.disabled) { btn.click(); return true; }
                  return false;
                },
                handleBack: function() {
                  var sp = document.getElementById('epub-settings-panel');
                  var er = document.getElementById('epub-reader');
                  var pr = document.getElementById('pdf-reader');
                  var qm = document.getElementById('quiz-modal');
                  if (er && !er.classList.contains('hidden')) {
                    if (sp && !sp.classList.contains('hidden')) { sp.classList.add('hidden'); return true; }
                    var b1 = document.getElementById('epub-back-btn');
                    if (b1) { b1.click(); return true; }
                  }
                  if (pr && !pr.classList.contains('hidden')) {
                    var b2 = document.getElementById('pdf-back-btn');
                    if (b2) { b2.click(); return true; }
                  }
                  if (qm && !qm.classList.contains('hidden')) {
                    var bs = document.getElementById('btn-quiz-skip');
                    if (bs) { bs.click(); return true; }
                  }
                  return false;
                }
              };
              var obs = new MutationObserver(sync);
              ['epub-reader', 'pdf-reader'].forEach(function(id) {
                var el = document.getElementById(id);
                if (el) obs.observe(el, { attributes: true, attributeFilter: ['class'] });
              });
              sync();
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val isVolumeKey = code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP

        val canIntercept = isVolumeKey &&
            readerActive &&
            webView.visibility == View.VISIBLE &&
            setupOverlay.visibility != View.VISIBLE &&
            errorOverlay.visibility != View.VISIBLE

        if (canIntercept) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                val direction = if (code == KeyEvent.KEYCODE_VOLUME_DOWN) "next" else "prev"
                webView.evaluateJavascript(
                    "window.LectorNative && window.LectorNative.onHardwarePageTurn('$direction')",
                    null
                )
            }
            // Consumir ACTION_DOWN y ACTION_UP evita que cambie el volumen y que salga la barra lateral
            return true
        }

        return super.dispatchKeyEvent(event)
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (setupOverlay.visibility == View.VISIBLE) {
                    if (setupOpenedFromApp && currentAppUrl.isNotEmpty()) {
                        setupOverlay.visibility = View.GONE
                    } else {
                        finish()
                    }
                    return
                }
                if (errorOverlay.visibility == View.VISIBLE) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "window.LectorNative ? Boolean(window.LectorNative.handleBack()) : false"
                ) { result ->
                    if (result != "true") {
                        finish()
                    }
                }
            }
        })
    }

    private fun resolveInitialUrl(): String {
        val saved = prefs.getString(KEY_APP_URL, "")?.trim().orEmpty()
        if (saved.isNotEmpty()) return saved
        return getString(R.string.app_url).trim()
    }

    private fun isValidConfiguredUrl(url: String): Boolean {
        if (url.isEmpty()) return false
        if (url.contains("TU-USUARIO", ignoreCase = true)) return false
        return url.startsWith("https://", ignoreCase = true) ||
            url.startsWith("http://", ignoreCase = true)
    }

    private fun normalizeUrl(raw: String): String {
        var u = raw.trim()
        if (u.isEmpty()) return ""
        if (!u.startsWith("http://", ignoreCase = true) && !u.startsWith("https://", ignoreCase = true)) {
            u = "https://$u"
        }
        return u
    }

    private fun loadAppUrl(url: String) {
        currentAppUrl = url
        currentAppHost = Uri.parse(url).host
        setupOverlay.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.loadUrl(url)
    }

    private fun showSetupOverlay(fromApp: Boolean) {
        setupOpenedFromApp = fromApp
        val existing = prefs.getString(KEY_APP_URL, "")?.trim().orEmpty()
        val prefill = when {
            existing.isNotEmpty() -> existing
            isValidConfiguredUrl(currentAppUrl) -> currentAppUrl
            else -> "https://"
        }
        setupUrlInput.setText(prefill)
        setupUrlInput.setSelection(setupUrlInput.text.length)
        setupCancelBtn.visibility = if (fromApp) View.VISIBLE else View.GONE
        errorOverlay.visibility = View.GONE
        setupOverlay.visibility = View.VISIBLE
        readerActive = false
    }

    private fun showErrorOverlay(detail: String) {
        errorDetailText.text = "No se pudo cargar tu biblioteca.\nEnlace: $currentAppUrl\nDetalle: $detail"
        webView.visibility = View.INVISIBLE
        errorOverlay.visibility = View.VISIBLE
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun roundedBg(colorHex: String, radiusDp: Int, strokeHex: String? = null): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(colorHex))
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex != null) setStroke(dp(1), Color.parseColor(strokeHex))
        }
    }

    private fun buildSetupOverlay(): LinearLayout {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0B1120"))
            setPadding(dp(24), dp(24), dp(24), dp(24))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val title = TextView(this).apply {
            text = "Conectá tu Lector Simple"
            textSize = 22f
            setTextColor(Color.parseColor("#E2E8F0"))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        }

        val subtitle = TextView(this).apply {
            text = "Pegá el enlace de tu GitHub Pages (por ejemplo:\nhttps://tu-usuario.github.io/lector-simple/)"
            textSize = 14f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, dp(8), 0, dp(18))
        }

        setupUrlInput = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            hint = "https://tu-usuario.github.io/lector-simple/"
            textSize = 15f
            setTextColor(Color.parseColor("#E2E8F0"))
            setHintTextColor(Color.parseColor("#64748B"))
            background = roundedBg("#131C31", 10, "#24324D")
            setPadding(dp(14), dp(12), dp(14), dp(12))
            isSingleLine = true
        }

        val saveBtn = Button(this).apply {
            text = "Guardar y abrir"
            isAllCaps = false
            textSize = 15f
            setTextColor(Color.WHITE)
            background = roundedBg("#F97316", 10)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(16) }
            setOnClickListener {
                val url = normalizeUrl(setupUrlInput.text.toString())
                if (!isValidConfiguredUrl(url)) {
                    Toast.makeText(
                        this@MainActivity,
                        "Ingresá un enlace válido que empiece con https://",
                        Toast.LENGTH_SHORT
                    ).show()
                    return@setOnClickListener
                }
                prefs.edit().putString(KEY_APP_URL, url).apply()
                loadAppUrl(url)
            }
        }

        setupCancelBtn = Button(this).apply {
            text = "Cancelar"
            isAllCaps = false
            textSize = 14f
            setTextColor(Color.parseColor("#94A3B8"))
            background = roundedBg("#EFECE6", 10)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
            setOnClickListener {
                setupOverlay.visibility = View.GONE
            }
        }

        container.addView(title)
        container.addView(subtitle)
        container.addView(setupUrlInput)
        container.addView(saveBtn)
        container.addView(setupCancelBtn)
        return container
    }

    private fun buildErrorOverlay(): LinearLayout {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1120"))
            setPadding(dp(24), dp(24), dp(24), dp(24))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val title = TextView(this).apply {
            text = "Sin conexión con GitHub Pages"
            textSize = 20f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#E2E8F0"))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        }

        errorDetailText = TextView(this).apply {
            text = ""
            textSize = 14f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, dp(10), 0, dp(20))
        }

        val retryBtn = Button(this).apply {
            text = "Reintentar"
            isAllCaps = false
            textSize = 15f
            setTextColor(Color.WHITE)
            background = roundedBg("#F97316", 10)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                if (currentAppUrl.isNotEmpty()) loadAppUrl(currentAppUrl)
            }
        }

        val changeBtn = Button(this).apply {
            text = "Cambiar enlace"
            isAllCaps = false
            textSize = 14f
            setTextColor(Color.parseColor("#E2E8F0"))
            background = roundedBg("#EFECE6", 10)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
            setOnClickListener { showSetupOverlay(fromApp = false) }
        }

        container.addView(title)
        container.addView(errorDetailText)
        container.addView(retryBtn)
        container.addView(changeBtn)
        return container
    }

    override fun onDestroy() {
        webView.removeJavascriptInterface("AndroidBridge")
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val PREFS_NAME = "lector_simple_prefs"
        private const val KEY_APP_URL = "app_url"
    }
}
