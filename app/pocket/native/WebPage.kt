package dev.peterpeng.vimcanvas.pocket

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.net.Uri
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentDialog
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

// This WebView is independent of Wry. No Tauri bridge, app commands, file
// access, downloads, intents, location requests or navigation in the main UI.
private fun webPage(uri: Uri): Boolean =
    uri.scheme in setOf("https", "http") && !uri.host.isNullOrEmpty() && uri.userInfo == null &&
        uri.host?.lowercase() !in setOf("tauri.localhost", "ipc.localhost")

@SuppressLint("SetJavaScriptEnabled")
fun showWebPage(owner: Activity, url: String, language: String) {
    fun label(en: String, zh: String) = if (language == "zh-CN") zh else en
    require(webPage(Uri.parse(url)) && !owner.isFinishing && !owner.isDestroyed)
    val dialog = ComponentDialog(owner, R.style.Theme_canvas_pocket)
    val ctx = dialog.context
    val scale = ctx.resources.displayMetrics.density
    fun dp(n: Int) = (n * scale).toInt()
    val layout = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
    val bar = LinearLayout(ctx).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(6), dp(2), dp(6), dp(2))
    }
    val domain = TextView(ctx).apply {
        gravity = Gravity.CENTER
        textSize = 15f
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.MIDDLE
        textDirection = View.TEXT_DIRECTION_LTR
    }
    val progress = ProgressBar(ctx, null, android.R.attr.progressBarStyleHorizontal)
    val error = TextView(ctx).apply {
        setPadding(dp(20), dp(20), dp(20), dp(20))
        gravity = Gravity.CENTER
        visibility = View.GONE
    }
    val page = WebView(ctx)
    var current = url
    fun address(value: String) {
        val uri = Uri.parse(value)
        if (!webPage(uri)) return
        current = value
        domain.text = (if (uri.scheme == "http") "HTTP · " else "") + uri.host
        domain.contentDescription = value
    }
    address(url)
    fun action(label: String, click: () -> Unit) {
        bar.addView(Button(ctx, null, android.R.attr.borderlessButtonStyle).apply {
            text = label
            textSize = 14f
            isAllCaps = false
            minimumWidth = 0
            minWidth = 0
            setPadding(dp(10), 0, dp(10), 0)
            setOnClickListener { click() }
        }, WRAP_CONTENT, dp(48))
    }
    action(label("Close", "关闭")) { dialog.dismiss() }
    bar.addView(domain, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    action(label("Copy", "复制")) {
        val clipboard = ctx.getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText(label("URL", "网址"), current))
        Toast.makeText(ctx, label("URL copied", "已复制网址"), Toast.LENGTH_SHORT).show()
    }
    action(label("Reload", "刷新")) { page.loadUrl(current) }
    layout.addView(bar, MATCH_PARENT, WRAP_CONTENT)
    layout.addView(progress, MATCH_PARENT, dp(3))
    layout.addView(error, MATCH_PARENT, WRAP_CONTENT)
    layout.addView(page, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
    page.settings.apply {
        allowFileAccess = false
        allowContentAccess = false
        javaScriptEnabled = true
        domStorageEnabled = true
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        setGeolocationEnabled(false)
        setSupportZoom(true)
        builtInZoomControls = true
        displayZoomControls = false
    }
    page.webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !webPage(request.url)
        override fun onPageStarted(view: WebView, value: String, icon: Bitmap?) {
            address(value)
            error.visibility = View.GONE
            view.visibility = View.VISIBLE
        }
        override fun doUpdateVisitedHistory(view: WebView, value: String, reload: Boolean) = address(value)
        override fun onReceivedError(view: WebView, request: WebResourceRequest, problem: WebResourceError) {
            if (!request.isForMainFrame) return
            error.text = if (request.url.scheme == "http")
                label("This page uses an unencrypted connection. Tap here to try HTTPS or copy the URL.", "此网页未使用加密连接。轻点这里尝试 HTTPS，或复制网址。")
            else label("Can’t load this page. Reload or copy the URL.", "网页暂时无法加载，请刷新重试或复制网址。")
            error.setOnClickListener {
                page.loadUrl(request.url.buildUpon().scheme("https").build().toString())
            }
            error.visibility = View.VISIBLE
            view.visibility = View.GONE
        }
    }
    page.webChromeClient = object : WebChromeClient() {
        override fun onProgressChanged(view: WebView, percent: Int) {
            progress.progress = percent
            progress.visibility = if (percent < 100) View.VISIBLE else View.INVISIBLE
        }
    }
    page.setDownloadListener { _, _, _, _, _ ->
        Toast.makeText(ctx, label("To download, copy the URL and open it in your browser.", "如需下载，请复制网址后在浏览器中打开"), Toast.LENGTH_LONG).show()
    }
    dialog.onBackPressedDispatcher.addCallback(dialog) {
        if (page.canGoBack()) page.goBack() else dialog.dismiss()
    }
    dialog.setContentView(layout)
    dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    ViewCompat.setOnApplyWindowInsetsListener(layout) { view, insets ->
        val edges = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
            WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
        view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
        WindowInsetsCompat.CONSUMED
    }
    dialog.setOnDismissListener {
        page.stopLoading()
        layout.removeView(page)
        page.destroy()
    }
    dialog.show()
    dialog.window?.setLayout(MATCH_PARENT, MATCH_PARENT)
    page.loadUrl(url)
}
