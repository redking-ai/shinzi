package com.shinzi.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

public class ShinziBrowserActivity extends Activity {
    private WebView webView;
    private TextView urlTextView;
    private TextView titleTextView;
    private ProgressBar progressBar;
    private String currentUrl = "";

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        );
    }

    private String formatHost(String url) {
        try {
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            if (host != null && !host.isEmpty()) {
                return host.startsWith("www.") ? host.substring(4) : host;
            }
        } catch (Exception ignored) {}
        return url != null ? url : "";
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            Window w = getWindow();
            w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
            w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            w.setStatusBarColor(Color.parseColor("#141517"));
            w.setNavigationBarColor(Color.parseColor("#141517"));
        } catch (Exception ignored) {}

        String initialUrl = getIntent().getStringExtra("url");
        String initialTitle = getIntent().getStringExtra("title");
        if (initialUrl == null || initialUrl.trim().isEmpty()) {
            finish();
            return;
        }
        currentUrl = initialUrl.trim();

        // Root vertical container
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#141517"));
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top Shinzi Browser Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#141517"));
        topBar.setPadding(dp(6), dp(6), dp(6), dp(6));
        topBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(56)
        ));

        // Back button
        TextView backBtn = makeBarButton("\u2190", 20);
        backBtn.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
            } else {
                finish();
            }
        });
        topBar.addView(backBtn);

        // Center domain + title pill
        LinearLayout pill = new LinearLayout(this);
        pill.setOrientation(LinearLayout.VERTICAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setPadding(dp(12), dp(4), dp(12), dp(4));
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.parseColor("#24262c"));
        pillBg.setCornerRadius(dp(20));
        pill.setBackground(pillBg);
        LinearLayout.LayoutParams pillParams = new LinearLayout.LayoutParams(
                0,
                dp(40),
                1f
        );
        pillParams.setMargins(dp(4), 0, dp(4), 0);
        pill.setLayoutParams(pillParams);

        titleTextView = new TextView(this);
        titleTextView.setText(initialTitle != null && !initialTitle.isEmpty() ? initialTitle : formatHost(currentUrl));
        titleTextView.setTextColor(Color.WHITE);
        titleTextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        titleTextView.setTypeface(null, Typeface.BOLD);
        titleTextView.setSingleLine(true);
        titleTextView.setEllipsize(TextUtils.TruncateAt.END);
        pill.addView(titleTextView);

        urlTextView = new TextView(this);
        urlTextView.setText(formatHost(currentUrl));
        urlTextView.setTextColor(Color.parseColor("#9ca3af"));
        urlTextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        urlTextView.setSingleLine(true);
        urlTextView.setEllipsize(TextUtils.TruncateAt.END);
        pill.addView(urlTextView);

        topBar.addView(pill);

        // Reload button
        TextView reloadBtn = makeBarButton("\u21bb", 19);
        reloadBtn.setOnClickListener(v -> {
            if (webView != null) webView.reload();
        });
        topBar.addView(reloadBtn);

        // Share button
        TextView shareBtn = makeBarButton("\u2197", 17);
        shareBtn.setOnClickListener(v -> {
            try {
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_TEXT, currentUrl);
                startActivity(Intent.createChooser(share, "Share link"));
            } catch (Exception ignored) {}
        });
        topBar.addView(shareBtn);

        // Close (X) button — returns right to Shinzi Search!
        TextView closeBtn = makeBarButton("\u2715", 18);
        closeBtn.setOnClickListener(v -> finish());
        topBar.addView(closeBtn);

        root.addView(topBar);

        // Thin loading progress bar
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgress(15);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3)
        ));
        root.addView(progressBar);

        // Full native Android WebView — X-Frame-Options does NOT block top-level WebView pages!
        FrameLayout webContainer = new FrameLayout(this);
        webContainer.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#0e0f11"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    currentUrl = uri.toString();
                    urlTextView.setText(formatHost(currentUrl));
                    return false;
                }
                // Handle mailto:, tel:, intent: etc. gracefully
                try {
                    Intent ext = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(ext);
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null) {
                    currentUrl = url;
                    urlTextView.setText(formatHost(url));
                }
                String pageTitle = view.getTitle();
                if (pageTitle != null && !pageTitle.isEmpty()) {
                    titleTextView.setText(pageTitle);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null && !title.isEmpty()) {
                    titleTextView.setText(title);
                }
            }
        });

        webContainer.addView(webView);
        root.addView(webContainer);
        setContentView(root);

        webView.loadUrl(currentUrl);
    }

    private TextView makeBarButton(String label, int sizeSp) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        btn.setGravity(Gravity.CENTER);
        btn.setLayoutParams(new LinearLayout.LayoutParams(dp(40), dp(42)));
        return btn;
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.destroy();
            } catch (Exception ignored) {}
            webView = null;
        }
        super.onDestroy();
    }
}
