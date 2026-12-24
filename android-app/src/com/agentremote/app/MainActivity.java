package com.agentremote.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;

public class MainActivity extends Activity {

    private static final String DEFAULT_URL = "http://192.0.2.10:8787/";
    private static final String PREFS = "agent_remote";

    private WebView web;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        applySystemBars();

        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(Color.parseColor("#EDEDED"));

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " AgentRemoteApp/1.0");
        web.setBackgroundColor(Color.parseColor("#EDEDED"));
        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !(url.startsWith("http://") || url.startsWith("https://"));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showOffline();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient());

        container.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));

        // 键盘弹出时按输入法高度缩小 WebView，网页视口随之变矮，输入栏自然上移
        container.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                android.graphics.Insets ime = insets.getInsets(android.view.WindowInsets.Type.ime());
                int top = bars.top;
                int bottom = Math.max(bars.bottom, ime.bottom);
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) web.getLayoutParams();
                if (lp.topMargin != top || lp.bottomMargin != bottom) {
                    lp.topMargin = top;
                    lp.bottomMargin = bottom;
                    web.setLayoutParams(lp);
                }
            }
            return insets;
        });

        setContentView(container);
        web.loadUrl(currentUrl());
    }

    private void applySystemBars() {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("#EDEDED"));
        window.setNavigationBarColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }
    }

    private String currentUrl() {
        String url = prefs.getString("url", DEFAULT_URL);
        return url == null || url.trim().isEmpty() ? DEFAULT_URL : url;
    }

    private void showOffline() {
        String html = "<!doctype html><html><head><meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<style>body{margin:0;background:#ededed;font-family:system-ui,-apple-system,sans-serif;display:flex;"
                + "height:100vh;align-items:center;justify-content:center}.box{text-align:center;padding:24px}"
                + ".t{font-size:16px;font-weight:600;color:#191919}p{color:#7a7a7a;font-size:13px;margin:8px 0 18px;line-height:1.5}"
                + "button{border:0;background:#07c160;color:#fff;font-size:14px;padding:9px 22px;border-radius:6px;margin:0 4px}"
                + "button.ghost{background:#fff;color:#191919;border:1px solid #e0e0e0}"
                + ".u{color:#b2b2b2;font-size:12px;margin-top:16px;word-break:break-all}</style></head><body>"
                + "<div class=box><div class=t>连不上电脑</div>"
                + "<p>确认手机和电脑在同一网络，电脑上的网关已启动</p>"
                + "<div><button onclick='Android.retry()'>重试</button>"
                + "<button class=ghost onclick='Android.configure()'>服务器地址</button></div>"
                + "<div class=u>" + currentUrl() + "</div></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void promptUrl() {
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(currentUrl());
        input.setSelection(input.getText().length());
        new AlertDialog.Builder(this)
                .setTitle("服务器地址")
                .setMessage("例如 192.0.2.10:8787")
                .setView(input)
                .setPositiveButton("保存", (dialog, which) -> {
                    String url = normalize(input.getText().toString());
                    prefs.edit().putString("url", url).apply();
                    web.loadUrl(url);
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private String normalize(String raw) {
        String url = raw == null ? "" : raw.trim();
        if (url.isEmpty()) {
            return DEFAULT_URL;
        }
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "http://" + url;
        }
        return url;
    }

    private class Bridge {
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> web.loadUrl(currentUrl()));
        }

        @JavascriptInterface
        public void configure() {
            runOnUiThread(MainActivity.this::promptUrl);
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && event.getRepeatCount() == 0) {
            event.startTracking();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyLongPress(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            promptUrl();
            return true;
        }
        return super.onKeyLongPress(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (web != null && web.canGoBack()) {
                web.goBack();
            } else {
                finish();
            }
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
