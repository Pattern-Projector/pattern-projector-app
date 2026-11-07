package com.patternprojector.app

import android.annotation.SuppressLint
import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.Display
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.Bridge

/**
 * Android Presentation used to project an extended instance of index.html
 * with ?display=extended directly onto an external projector/display.
 */
class ExtendedDisplayPresentation(
    outerContext: Context,
    val targetDisplay: Display,
    private val bridge: Bridge?
) : Presentation(outerContext, targetDisplay, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {

    private var webView: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        Log.i(TAG, "Creating ExtendedDisplayPresentation on display: ${targetDisplay.name} (id=${targetDisplay.displayId})")

        window?.apply {
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundDrawable(ColorDrawable(Color.BLACK))
            clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN)
            addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                attributes.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        applyFullscreen()

        val wv = WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.BLACK)
        }
        webView = wv
        setContentView(wv)

        applyFullscreen()
        window?.decorView?.post {
            applyFullscreen()
        }

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                if (consoleMessage != null) {
                    Log.i("MewExtendedConsole", "${consoleMessage.sourceId()}:${consoleMessage.lineNumber()} - ${consoleMessage.message()}")
                }
                return super.onConsoleMessage(consoleMessage)
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                if (bridge?.localServer != null && request != null) {
                    val response = bridge.localServer.shouldInterceptRequest(request)
                    if (response != null) {
                        return response
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                super.onReceivedError(view, request, error)
                Log.e(TAG, "WebView error loading ${request?.url}: ${error?.description}")
            }
        }

        val baseUrl = bridge?.localUrl ?: "https://localhost"
        val targetUrl = "$baseUrl/index.html?display=extended"
        Log.i(TAG, "Loading extended display URL: $targetUrl")
        wv.loadUrl(targetUrl)
    }

    private fun applyFullscreen() {
        try {
            window?.let { win ->
                WindowCompat.setDecorFitsSystemWindows(win, false)
                val windowInsetsController = WindowCompat.getInsetsController(win, win.decorView)
                windowInsetsController.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                windowInsetsController.hide(
                    WindowInsetsCompat.Type.systemBars() or
                            WindowInsetsCompat.Type.captionBar() or
                            WindowInsetsCompat.Type.statusBars() or
                            WindowInsetsCompat.Type.navigationBars()
                )
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to apply fullscreen", e)
        }
    }

    override fun onStart() {
        super.onStart()
        window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        applyFullscreen()
        window?.decorView?.post { applyFullscreen() }
    }

    override fun onDetachedFromWindow() {
        Log.i(TAG, "Detaching ExtendedDisplayPresentation on display ${targetDisplay.displayId}")
        webView?.apply {
            stopLoading()
            loadUrl("about:blank")
            destroy()
        }
        webView = null
        super.onDetachedFromWindow()
    }

    companion object {
        private const val TAG = "ExtendedPresentation"
    }
}
