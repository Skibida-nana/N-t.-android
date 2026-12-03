package com.losslessplayer.android

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private var webView: WebView? = null
    private lateinit var rootContainer: FrameLayout
    private lateinit var fallbackContainer: LinearLayout
    private lateinit var fallbackMessageView: TextView

    @Volatile
    private var activeReplyProxy: JavaScriptReplyProxy? = null

    @Volatile
    private var currentInsets = BridgeInsets(0, 0, 0, 0)

    @Volatile
    private var canGoBackInWebApp = false

    private val backPressedCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            val proxy = activeReplyProxy
            if (canGoBackInWebApp && proxy != null) {
                proxy.postMessage(BridgeContract.buildBackPressedEventJson())
                return
            }
            val currentWebView = webView
            if (currentWebView != null && currentWebView.canGoBack()) {
                currentWebView.goBack()
                return
            }
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        onBackPressedDispatcher.addCallback(this, backPressedCallback)

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080A0F"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        fallbackContainer = buildFallbackView()
        rootContainer.addView(fallbackContainer)
        setContentView(rootContainer)

        attachWindowInsetsListener()

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            showNativeFallback(getString(R.string.fallback_unsupported_webview))
            return
        }

        val createdWebView = createHardenedWebView()
        webView = createdWebView
        rootContainer.addView(
            createdWebView,
            0,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        createdWebView.loadUrl(BridgeContract.ENTRY_URL)
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
        activeReplyProxy?.postMessage(BridgeContract.buildAppLifecycleEventJson("foreground"))
    }

    override fun onPause() {
        activeReplyProxy?.postMessage(BridgeContract.buildAppLifecycleEventJson("background"))
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        activeReplyProxy = null
        webView?.let { wv ->
            wv.stopLoading()
            (wv.parent as? ViewGroup)?.removeView(wv)
            wv.destroy()
        }
        webView = null
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createHardenedWebView(): WebView {
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(BridgeContract.ASSET_HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val wv = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#080A0F"))
            overScrollMode = View.OVER_SCROLL_NEVER
        }

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }

        val hostContext = BridgeHostContext(
            packageName = packageName,
            versionName = BuildConfig.VERSION_NAME,
            versionCode = BuildConfig.VERSION_CODE,
            debugBuild = BuildConfig.DEBUG,
            webViewVersion = WebViewCompat.getCurrentWebViewPackage(this)?.versionName,
            androidSdkInt = Build.VERSION.SDK_INT,
            deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            insetsProvider = { currentInsets },
            onBackStateChanged = { canGoBack ->
                runOnUiThread {
                    canGoBackInWebApp = canGoBack
                    syncBackCallbackEnabled()
                }
            },
            onPlaybackUnavailableReported = { _ ->
                // No-op in 8.1.2 shell; Media3 service handles playback starting in 8.1.3.
            },
        )

        WebViewCompat.addWebMessageListener(
            wv,
            BridgeContract.BRIDGE_OBJECT_NAME,
            setOf(BridgeContract.TRUSTED_ASSET_ORIGIN),
        ) { _, message, sourceOrigin, isMainFrame, replyProxy ->
            activeReplyProxy = replyProxy
            val responseJson = BridgeContract.handleBridgeMessage(
                rawMessage = message.data,
                sourceOrigin = sourceOrigin.toString(),
                isMainFrame = isMainFrame,
                hostContext = hostContext,
            )
            replyProxy.postMessage(responseJson)
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                val uri = request?.url ?: return forbiddenResponse()
                val urlString = uri.toString()
                if (uri.scheme == "https" && uri.host == BridgeContract.ASSET_HOST) {
                    return assetLoader.shouldInterceptRequest(uri) ?: forbiddenResponse()
                }
                if (BridgeContract.isAllowedWebResourceUrl(urlString, request.isForMainFrame)) {
                    return null
                }
                return forbiddenResponse()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val urlString = request?.url?.toString()
                return !BridgeContract.isAllowedNavigationUrl(urlString)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                activeReplyProxy = null
                canGoBackInWebApp = false
                syncBackCallbackEnabled()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                fallbackContainer.visibility = View.GONE
                syncBackCallbackEnabled()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    showNativeFallback(getString(R.string.fallback_load_error))
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?,
            ): Boolean {
                activeReplyProxy = null
                canGoBackInWebApp = false
                syncBackCallbackEnabled()
                showNativeFallback(getString(R.string.fallback_load_error))
                return true
            }
        }

        return wv
    }

    private fun attachWindowInsetsListener() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, windowInsets ->
            val mask = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            val bars = windowInsets.getInsets(mask)
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val nextInsets = BridgeInsets(
                topDp = (bars.top / density).roundToInt(),
                rightDp = (bars.right / density).roundToInt(),
                bottomDp = (bars.bottom / density).roundToInt(),
                leftDp = (bars.left / density).roundToInt(),
            )
            currentInsets = nextInsets
            activeReplyProxy?.postMessage(BridgeContract.buildInsetsChangedEventJson(nextInsets))
            windowInsets
        }
    }

    private fun syncBackCallbackEnabled() {
        val hasWebViewHistory = webView?.canGoBack() == true
        backPressedCallback.isEnabled = canGoBackInWebApp || hasWebViewHistory
    }

    private fun showNativeFallback(message: String) {
        fallbackMessageView.text = message
        fallbackContainer.visibility = View.VISIBLE
    }

    private fun forbiddenResponse(): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "utf-8",
            403,
            "Forbidden",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0)),
        )

    private fun buildFallbackView(): LinearLayout {
        val density = resources.displayMetrics.density
        val pad = (24 * density).roundToInt()

        val title = TextView(this).apply {
            text = getString(R.string.fallback_title)
            setTextColor(Color.parseColor("#F5F6F8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            gravity = Gravity.CENTER
        }

        fallbackMessageView = TextView(this).apply {
            text = getString(R.string.fallback_load_error)
            setTextColor(Color.parseColor("#C8CDD8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            setPadding(0, (12 * density).roundToInt(), 0, (20 * density).roundToInt())
        }

        val retryButton = Button(this).apply {
            text = getString(R.string.fallback_retry)
            setOnClickListener {
                fallbackContainer.visibility = View.GONE
                webView?.loadUrl(BridgeContract.ENTRY_URL)
            }
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(pad, pad, pad, pad)
            setBackgroundColor(Color.parseColor("#080A0F"))
            visibility = View.GONE
            addView(title)
            addView(fallbackMessageView)
            addView(retryButton)
        }
    }
}
