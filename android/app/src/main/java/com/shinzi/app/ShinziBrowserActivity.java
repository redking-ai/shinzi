package com.shinzi.app;

import android.app.Activity;
import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Environment;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.net.URLEncoder;

public class ShinziBrowserActivity extends Activity {
    private WebView webView;
    private TextView urlTextView;
    private ImageView securityIcon;
    private ProgressBar progressBar;
    private String currentUrl = "";
    private String currentTitle = "";
    private String tabId = "";
    private int tabCount = 1;
    private boolean desktopMode = false;
    private boolean hasSslWarning = false;
    private String mobileUserAgent = "";
    private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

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

    private void updateSecurityUi(String url) {
        boolean isHttps = url != null && url.toLowerCase().startsWith("https://");
        if (hasSslWarning || !isHttps) {
            securityIcon.setImageResource(R.drawable.ic_br_warning);
            urlTextView.setTextColor(Color.parseColor("#FDE68A"));
        } else {
            securityIcon.setImageResource(R.drawable.ic_br_lock);
            urlTextView.setTextColor(Color.parseColor("#F3F4F6"));
        }
        urlTextView.setText(formatHost(url));
    }

    private String captureSnapshotBase64() {
        if (webView == null || webView.getWidth() <= 0 || webView.getHeight() <= 0) return "";
        try {
            int targetW = 360;
            float scale = (float) targetW / (float) webView.getWidth();
            int targetH = Math.min(480, Math.max(220, (int) (webView.getHeight() * scale)));
            Bitmap bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.RGB_565);
            Canvas canvas = new Canvas(bmp);
            canvas.scale(scale, scale);
            webView.draw(canvas);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 62, out);
            bmp.recycle();
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static final String MEMORY_PREFS = "shinzi_browser_memory";
    private static final String MEMORY_KEY = "entries";

    private void saveToMemory(String url, String title) {
        if (url == null || url.trim().isEmpty()) return;
        String cleanUrl = url.trim();
        if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) return;
        try {
            SharedPreferences prefs = getSharedPreferences(MEMORY_PREFS, MODE_PRIVATE);
            JSONArray existing = new JSONArray(prefs.getString(MEMORY_KEY, "[]"));
            JSONArray next = new JSONArray();
            JSONObject entry = new JSONObject();
            entry.put("url", cleanUrl);
            entry.put("title", (title != null && !title.trim().isEmpty()) ? title.trim() : formatHost(cleanUrl));
            entry.put("at", System.currentTimeMillis());
            next.put(entry);
            for (int i = 0; i < existing.length() && next.length() < 60; i++) {
                JSONObject item = existing.optJSONObject(i);
                if (item != null && !cleanUrl.equals(item.optString("url"))) {
                    next.put(item);
                }
            }
            prefs.edit().putString(MEMORY_KEY, next.toString()).apply();
        } catch (Exception ignored) {}
    }

    private JSONArray loadMemory() {
        try {
            SharedPreferences prefs = getSharedPreferences(MEMORY_PREFS, MODE_PRIVATE);
            return new JSONArray(prefs.getString(MEMORY_KEY, "[]"));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private void clearMemory() {
        try {
            getSharedPreferences(MEMORY_PREFS, MODE_PRIVATE).edit().remove(MEMORY_KEY).apply();
        } catch (Exception ignored) {}
    }

    private boolean isLikelyUrl(String input) {
        String q = input == null ? "" : input.trim();
        if (q.isEmpty()) return false;
        if (q.startsWith("http://") || q.startsWith("https://")) return true;
        return !q.contains(" ") && q.contains(".");
    }

    private String normalizeUrlOrSearch(String input) {
        String q = input == null ? "" : input.trim();
        if (q.isEmpty()) return "";
        if (q.startsWith("http://") || q.startsWith("https://")) return q;
        if (!q.contains(" ") && q.contains(".")) return "https://" + q;
        try {
            return "https://www.google.com/search?q=" + URLEncoder.encode(q, "UTF-8");
        } catch (Exception e) {
            return "https://www.google.com/search?q=" + q;
        }
    }

    private void copyCurrentUrl() {
        try {
            ClipboardManager cb = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cb != null) {
                cb.setPrimaryClip(ClipData.newPlainText("URL", currentUrl));
                Toast.makeText(this, "Link copied", Toast.LENGTH_SHORT).show();
            }
        } catch (Exception ignored) {}
    }

    private void showUrlEditorDialog() {
        Dialog dialog = new Dialog(this, android.R.style.Theme_Black_NoTitleBar);
        Window w = dialog.getWindow();
        if (w != null) {
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            w.setBackgroundDrawable(new ColorDrawable(Color.parseColor("#141517")));
            w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        }

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(Color.parseColor("#141517"));
        container.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top search/edit bar
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#1C1E24"));
        bar.setPadding(dp(6), dp(8), dp(10), dp(8));

        ImageButton closeBtn = makeIconBtn(R.drawable.ic_br_back, 42);
        closeBtn.setOnClickListener(v -> dialog.dismiss());
        bar.addView(closeBtn);

        EditText input = new EditText(this);
        input.setHint("Search or type URL");
        input.setHintTextColor(Color.parseColor("#9CA3AF"));
        input.setTextColor(Color.WHITE);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        input.setSingleLine(true);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setPadding(dp(14), dp(8), dp(14), dp(8));
        GradientDrawable inBg = new GradientDrawable();
        inBg.setColor(Color.parseColor("#2A2D35"));
        inBg.setCornerRadius(dp(22));
        input.setBackground(inBg);
        LinearLayout.LayoutParams inLp = new LinearLayout.LayoutParams(0, dp(42), 1f);
        inLp.setMargins(dp(4), 0, dp(6), 0);
        input.setLayoutParams(inLp);

        Runnable submit = () -> {
            String raw = input.getText().toString().trim();
            if (raw.isEmpty()) return;
            if (isLikelyUrl(raw)) {
                String target = normalizeUrlOrSearch(raw);
                if (!target.isEmpty() && webView != null) {
                    currentUrl = target;
                    updateSecurityUi(currentUrl);
                    webView.loadUrl(target);
                    dialog.dismiss();
                }
            } else {
                // Open search queries inside Shinzi Search instead of Google!
                dialog.dismiss();
                ShinziNotificationPlugin.sendBrowserEvent("search", tabId, raw, raw, "");
                finish();
                overridePendingTransition(android.R.anim.fade_in, android.R.anim.slide_out_right);
            }
        };

        input.setOnEditorActionListener((tv, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_SEARCH
                    || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                submit.run();
                return true;
            }
            return false;
        });
        bar.addView(input);

        TextView goBtn = new TextView(this);
        goBtn.setText("Go");
        goBtn.setTextColor(Color.parseColor("#818CF8"));
        goBtn.setTypeface(null, Typeface.BOLD);
        goBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        goBtn.setPadding(dp(8), dp(8), dp(8), dp(8));
        goBtn.setOnClickListener(v -> submit.run());
        bar.addView(goBtn);

        container.addView(bar);

        // Current page card with Share, Copy, and Pencil (Edit URL)
        LinearLayout pageCard = new LinearLayout(this);
        pageCard.setOrientation(LinearLayout.HORIZONTAL);
        pageCard.setGravity(Gravity.CENTER_VERTICAL);
        pageCard.setPadding(dp(14), dp(12), dp(10), dp(12));
        GradientDrawable pcBg = new GradientDrawable();
        pcBg.setColor(Color.parseColor("#202229"));
        pcBg.setCornerRadius(dp(16));
        pageCard.setBackground(pcBg);
        LinearLayout.LayoutParams pcLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        pcLp.setMargins(dp(12), dp(12), dp(12), dp(8));
        pageCard.setLayoutParams(pcLp);

        LinearLayout infoCol = new LinearLayout(this);
        infoCol.setOrientation(LinearLayout.VERTICAL);
        infoCol.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView pTitle = new TextView(this);
        pTitle.setText(currentTitle != null && !currentTitle.isEmpty() ? currentTitle : formatHost(currentUrl));
        pTitle.setTextColor(Color.WHITE);
        pTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        pTitle.setTypeface(null, Typeface.BOLD);
        pTitle.setSingleLine(true);
        pTitle.setEllipsize(TextUtils.TruncateAt.END);
        infoCol.addView(pTitle);

        TextView pUrl = new TextView(this);
        pUrl.setText(currentUrl);
        pUrl.setTextColor(Color.parseColor("#9CA3AF"));
        pUrl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        pUrl.setSingleLine(true);
        pUrl.setEllipsize(TextUtils.TruncateAt.END);
        infoCol.addView(pUrl);
        pageCard.addView(infoCol);

        ImageButton shareAction = makeIconBtn(R.drawable.ic_br_share, 38);
        shareAction.setOnClickListener(v -> { dialog.dismiss(); openNativeShare(); });
        pageCard.addView(shareAction);

        TextView copyAction = makeQuickActionChip("\u2398", "Copy");
        copyAction.setOnClickListener(v -> copyCurrentUrl());
        pageCard.addView(copyAction);

        TextView editAction = makeQuickActionChip("\u270e", "Edit URL");
        editAction.setOnClickListener(v -> {
            input.setText(currentUrl);
            input.setSelection(currentUrl.length());
            input.requestFocus();
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
        });
        pageCard.addView(editAction);

        container.addView(pageCard);

        // Memory header (persistent closed tabs & visited pages)
        LinearLayout memHeader = new LinearLayout(this);
        memHeader.setOrientation(LinearLayout.HORIZONTAL);
        memHeader.setGravity(Gravity.CENTER_VERTICAL);
        memHeader.setPadding(dp(16), dp(12), dp(16), dp(6));

        TextView memTitle = new TextView(this);
        memTitle.setText("Memory (visited & closed tabs)");
        memTitle.setTextColor(Color.parseColor("#9CA3AF"));
        memTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        memTitle.setTypeface(null, Typeface.BOLD);
        memTitle.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        memHeader.addView(memTitle);

        TextView clearBtn = new TextView(this);
        clearBtn.setText("Clear");
        clearBtn.setTextColor(Color.parseColor("#F87171"));
        clearBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        clearBtn.setPadding(dp(8), dp(4), dp(4), dp(4));
        memHeader.addView(clearBtn);
        container.addView(memHeader);

        ScrollView scroll = new ScrollView(this);
        scroll.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));
        LinearLayout memList = new LinearLayout(this);
        memList.setOrientation(LinearLayout.VERTICAL);
        memList.setPadding(dp(12), 0, dp(12), dp(16));

        JSONArray mem = loadMemory();
        if (mem.length() == 0) {
            TextView empty = new TextView(this);
            empty.setText("No saved pages in Memory yet.");
            empty.setTextColor(Color.parseColor("#6B7280"));
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setPadding(dp(8), dp(14), dp(8), dp(14));
            memList.addView(empty);
        } else {
            for (int i = 0; i < mem.length(); i++) {
                JSONObject item = mem.optJSONObject(i);
                if (item == null) continue;
                String mUrl = item.optString("url", "");
                String mTitle = item.optString("title", formatHost(mUrl));
                if (mUrl.isEmpty()) continue;

                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.VERTICAL);
                row.setPadding(dp(12), dp(10), dp(12), dp(10));
                GradientDrawable rBg = new GradientDrawable();
                rBg.setColor(Color.parseColor("#1C1E24"));
                rBg.setCornerRadius(dp(12));
                row.setBackground(rBg);
                LinearLayout.LayoutParams rLp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                );
                rLp.setMargins(0, dp(4), 0, dp(4));
                row.setLayoutParams(rLp);

                TextView t1 = new TextView(this);
                t1.setText(mTitle);
                t1.setTextColor(Color.parseColor("#F3F4F6"));
                t1.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
                t1.setSingleLine(true);
                t1.setEllipsize(TextUtils.TruncateAt.END);
                row.addView(t1);

                TextView t2 = new TextView(this);
                t2.setText(mUrl);
                t2.setTextColor(Color.parseColor("#9CA3AF"));
                t2.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
                t2.setSingleLine(true);
                t2.setEllipsize(TextUtils.TruncateAt.END);
                row.addView(t2);

                row.setOnClickListener(v -> {
                    if (webView != null) {
                        currentUrl = mUrl;
                        updateSecurityUi(currentUrl);
                        webView.loadUrl(mUrl);
                    }
                    dialog.dismiss();
                });
                memList.addView(row);
            }
        }

        clearBtn.setOnClickListener(v -> {
            clearMemory();
            memList.removeAllViews();
            TextView empty = new TextView(this);
            empty.setText("Memory cleared.");
            empty.setTextColor(Color.parseColor("#6B7280"));
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setPadding(dp(8), dp(14), dp(8), dp(14));
            memList.addView(empty);
        });

        scroll.addView(memList);
        container.addView(scroll);

        dialog.setContentView(container);
        dialog.show();
    }

    private TextView makeQuickActionChip(String icon, String contentDesc) {
        TextView tv = new TextView(this);
        tv.setText(icon);
        tv.setContentDescription(contentDesc);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        tv.setGravity(Gravity.CENTER);
        tv.setLayoutParams(new LinearLayout.LayoutParams(dp(38), dp(38)));
        return tv;
    }

    private String getLiveUrl() {
        if (webView != null) {
            try {
                String u = webView.getUrl();
                if (u != null && !u.trim().isEmpty()) {
                    currentUrl = u.trim();
                }
            } catch (Exception ignored) {}
        }
        return currentUrl;
    }

    private void sendActionAndFinish(String action) {
        getLiveUrl();
        saveToMemory(currentUrl, currentTitle);
        String snap = captureSnapshotBase64();
        ShinziNotificationPlugin.sendBrowserEvent(action, tabId, currentUrl, currentTitle, snap);
        finish();
        overridePendingTransition(android.R.anim.fade_in, android.R.anim.slide_out_right);
    }

    private void sendSnapshotOnly() {
        getLiveUrl();
        saveToMemory(currentUrl, currentTitle);
        String snap = captureSnapshotBase64();
        ShinziNotificationPlugin.sendBrowserEvent("update", tabId, currentUrl, currentTitle, snap);
    }

    private void openNativeShare() {
        try {
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("text/plain");
            share.putExtra(Intent.EXTRA_SUBJECT, currentTitle);
            share.putExtra(Intent.EXTRA_TEXT, currentUrl);
            startActivity(Intent.createChooser(share, "Share page"));
        } catch (Exception ignored) {}
    }

    private void openDownloadsManager() {
        try {
            Intent intent = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "No downloads viewer found", Toast.LENGTH_SHORT).show();
        }
    }

    private void translateCurrentToEnglish() {
        if (currentUrl == null || currentUrl.isEmpty() || webView == null) return;
        try {
            String target = "https://translate.google.com/translate?sl=auto&tl=en&u=" + URLEncoder.encode(currentUrl, "UTF-8");
            webView.loadUrl(target);
            Toast.makeText(this, "Translating to English…", Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {}
    }

    private String toDesktopUrl(String url) {
        if (url == null) return "";
        try {
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            if (host == null) return url;
            String lower = host.toLowerCase();
            if (lower.equals("m.youtube.com")) {
                return url.replaceFirst("(?i)://m\\.youtube\\.com", "://www.youtube.com")
                        + (url.contains("app=desktop") ? "" : (url.contains("?") ? "&app=desktop" : "?app=desktop"));
            }
            if (lower.equals("m.facebook.com")) {
                return url.replaceFirst("(?i)://m\\.facebook\\.com", "://www.facebook.com");
            }
            if (lower.endsWith(".m.wikipedia.org")) {
                return url.replaceFirst("(?i)\\.m\\.wikipedia\\.org", ".wikipedia.org");
            }
            if (lower.startsWith("m.")) {
                return url.replaceFirst("(?i)://m\\.", "://www.");
            }
        } catch (Exception ignored) {}
        return url;
    }

    private void applyDesktopViewportIfNeeded(WebView view) {
        if (!desktopMode || view == null) return;
        try {
            int widthDp = Math.max(320, getResources().getConfiguration().screenWidthDp);
            float scale = Math.max(0.25f, Math.min(1.0f, (float) widthDp / 1280f));
            String js = "(function(){"
                    + "var meta = document.querySelector('meta[name=\"viewport\"]');"
                    + "if (!meta) { meta = document.createElement('meta'); meta.name = 'viewport'; document.head.appendChild(meta); }"
                    + "meta.setAttribute('content', 'width=1280, initial-scale=" + String.format(java.util.Locale.US, "%.2f", scale) + ", minimum-scale=0.2, maximum-scale=5.0, user-scalable=yes');"
                    + "document.documentElement.style.minWidth = '1280px';"
                    + "if (document.body) document.body.style.minWidth = '1280px';"
                    + "})();";
            view.evaluateJavascript(js, null);
        } catch (Throwable ignored) {}
    }

    private void toggleDesktopMode() {
        if (webView == null) return;
        desktopMode = !desktopMode;
        WebSettings s = webView.getSettings();
        s.setUserAgentString(desktopMode ? DESKTOP_UA : mobileUserAgent);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(true);
        s.setTextZoom(100);
        if (desktopMode) {
            int widthDp = Math.max(320, getResources().getConfiguration().screenWidthDp);
            int initScale = Math.max(25, Math.min(100, Math.round(((float) widthDp / 1280f) * 100f)));
            webView.setInitialScale(initScale);
            String desktopUrl = toDesktopUrl(currentUrl);
            currentUrl = desktopUrl;
            updateSecurityUi(currentUrl);
            webView.loadUrl(desktopUrl);
        } else {
            webView.setInitialScale(0);
            String mobileUrl = currentUrl.replace("?app=desktop", "").replace("&app=desktop", "");
            currentUrl = mobileUrl;
            updateSecurityUi(currentUrl);
            webView.loadUrl(mobileUrl);
        }
        Toast.makeText(this, desktopMode ? "Desktop site ON (1280px)" : "Desktop site OFF", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        overridePendingTransition(android.R.anim.slide_in_left, android.R.anim.fade_out);

        try {
            Window w = getWindow();
            w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
            w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            w.setStatusBarColor(Color.parseColor("#181A1F"));
            w.setNavigationBarColor(Color.parseColor("#181A1F"));
        } catch (Exception ignored) {}

        String initialUrl = getIntent().getStringExtra("url");
        String initialTitle = getIntent().getStringExtra("title");
        tabId = getIntent().getStringExtra("tabId");
        if (tabId == null) tabId = "";
        tabCount = Math.max(1, getIntent().getIntExtra("tabCount", 1));

        if (initialUrl == null || initialUrl.trim().isEmpty()) {
            finish();
            return;
        }
        currentUrl = initialUrl.trim();
        currentTitle = initialTitle != null ? initialTitle : formatHost(currentUrl);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#141517"));
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // ===== CLEAN TOP BAR (exact IMG-20261223-WA0005) =====
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#181A1F"));
        topBar.setPadding(dp(4), dp(6), dp(6), dp(6));
        topBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(54)
        ));

        ImageButton backBtn = makeIconBtn(R.drawable.ic_br_back, 42);
        backBtn.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
            } else {
                sendActionAndFinish("close");
            }
        });
        topBar.addView(backBtn);

        // Long sleek pill URL bar with HTTPS lock / warning icon (no ugly inner black box!)
        LinearLayout urlPill = new LinearLayout(this);
        urlPill.setOrientation(LinearLayout.HORIZONTAL);
        urlPill.setGravity(Gravity.CENTER_VERTICAL);
        urlPill.setPadding(dp(12), 0, dp(12), 0);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.parseColor("#26282E"));
        pillBg.setCornerRadius(dp(22));
        urlPill.setBackground(pillBg);
        LinearLayout.LayoutParams pillLp = new LinearLayout.LayoutParams(0, dp(38), 1f);
        pillLp.setMargins(dp(4), 0, dp(4), 0);
        urlPill.setLayoutParams(pillLp);

        securityIcon = new ImageView(this);
        securityIcon.setBackgroundColor(Color.TRANSPARENT);
        securityIcon.setImageResource(R.drawable.ic_br_lock);
        LinearLayout.LayoutParams secLp = new LinearLayout.LayoutParams(dp(16), dp(16));
        secLp.setMargins(0, 0, dp(8), 0);
        securityIcon.setLayoutParams(secLp);
        urlPill.addView(securityIcon);

        urlTextView = new TextView(this);
        urlTextView.setBackgroundColor(Color.TRANSPARENT);
        urlTextView.setTextColor(Color.parseColor("#F3F4F6"));
        urlTextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        urlTextView.setSingleLine(true);
        urlTextView.setEllipsize(TextUtils.TruncateAt.END);
        urlTextView.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        urlPill.addView(urlTextView);

        urlPill.setOnClickListener(v -> showUrlEditorDialog());
        urlPill.setOnLongClickListener(v -> {
            showAddressBarHoldMenu(urlPill);
            return true;
        });
        topBar.addView(urlPill);

        ImageButton shareBtn = makeIconBtn(R.drawable.ic_br_share, 40);
        shareBtn.setOnClickListener(v -> openNativeShare());
        topBar.addView(shareBtn);

        root.addView(topBar);

        // Thin clean progress bar
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgress(12);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(2)
        ));
        root.addView(progressBar);

        // ===== NATIVE WEBVIEW =====
        FrameLayout webWrap = new FrameLayout(this);
        webWrap.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0e0f11"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        mobileUserAgent = s.getUserAgentString();

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                req.setMimeType(mimetype);
                req.addRequestHeader("User-Agent", userAgent);
                req.setTitle(fileName);
                req.setDescription("Downloading with Shinzi…");
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) dm.enqueue(req);
                Toast.makeText(this, "Downloading " + fileName, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "Download failed", Toast.LENGTH_SHORT).show();
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    hasSslWarning = false;
                    currentUrl = uri.toString();
                    updateSecurityUi(currentUrl);
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                hasSslWarning = true;
                updateSecurityUi(currentUrl);
                // Safe default: cancel untrusted SSL connections
                handler.cancel();
                Toast.makeText(ShinziBrowserActivity.this, "Warning: unsafe SSL certificate blocked", Toast.LENGTH_LONG).show();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                super.doUpdateVisitedHistory(view, url, isReload);
                if (url != null && !url.trim().isEmpty() && (url.startsWith("http://") || url.startsWith("https://"))) {
                    currentUrl = url.trim();
                    updateSecurityUi(currentUrl);
                    String t = view != null ? view.getTitle() : "";
                    if (t != null && !t.isEmpty()) currentTitle = t;
                    saveToMemory(currentUrl, currentTitle);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null) {
                    currentUrl = url;
                    updateSecurityUi(url);
                }
                applyDesktopViewportIfNeeded(view);
                String t = view.getTitle();
                if (t != null && !t.isEmpty()) currentTitle = t;
                saveToMemory(currentUrl, currentTitle);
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
                if (title != null && !title.isEmpty()) currentTitle = title;
            }
        });

        webWrap.addView(webView);
        root.addView(webWrap);

        // ===== RESTORED BOTTOM NAV BAR (exact IMG-20261223-WA0005) =====
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.HORIZONTAL);
        bottomBar.setGravity(Gravity.CENTER_VERTICAL);
        bottomBar.setBackgroundColor(Color.parseColor("#181A1F"));
        bottomBar.setPadding(dp(8), dp(4), dp(8), dp(4));
        bottomBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(58)
        ));

        ImageButton homeBtn = makeIconBtn(R.drawable.ic_br_home, 0);
        homeBtn.setLayoutParams(new LinearLayout.LayoutParams(0, dp(48), 1f));
        homeBtn.setOnClickListener(v -> sendActionAndFinish("home"));
        bottomBar.addView(homeBtn);

        ImageButton historyBtn = makeIconBtn(R.drawable.ic_br_clock, 0);
        historyBtn.setLayoutParams(new LinearLayout.LayoutParams(0, dp(48), 1f));
        historyBtn.setOnClickListener(v -> sendActionAndFinish("history"));
        bottomBar.addView(historyBtn);

        // Center rounded + button
        FrameLayout plusWrap = new FrameLayout(this);
        plusWrap.setBackgroundColor(Color.TRANSPARENT);
        plusWrap.setLayoutParams(new LinearLayout.LayoutParams(0, dp(48), 1f));
        ImageButton plusBtn = new ImageButton(this);
        plusBtn.setImageResource(R.drawable.ic_br_plus);
        plusBtn.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        plusBtn.setPadding(dp(9), dp(9), dp(9), dp(9));
        GradientDrawable plusBg = new GradientDrawable();
        plusBg.setColor(Color.parseColor("#2B2D33"));
        plusBg.setCornerRadius(dp(12));
        plusBtn.setBackground(plusBg);
        FrameLayout.LayoutParams plusLp = new FrameLayout.LayoutParams(dp(46), dp(38));
        plusLp.gravity = Gravity.CENTER;
        plusBtn.setLayoutParams(plusLp);
        plusBtn.setOnClickListener(v -> sendActionAndFinish("newTab"));
        plusWrap.addView(plusBtn);
        bottomBar.addView(plusWrap);

        // Tab count box button
        FrameLayout tabsWrap = new FrameLayout(this);
        tabsWrap.setBackgroundColor(Color.TRANSPARENT);
        tabsWrap.setLayoutParams(new LinearLayout.LayoutParams(0, dp(48), 1f));
        TextView tabBadge = new TextView(this);
        tabBadge.setText(String.valueOf(tabCount));
        tabBadge.setTextColor(Color.parseColor("#E5E7EB"));
        tabBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        tabBadge.setTypeface(null, Typeface.BOLD);
        tabBadge.setGravity(Gravity.CENTER);
        GradientDrawable boxBg = new GradientDrawable();
        boxBg.setColor(Color.TRANSPARENT);
        boxBg.setStroke(dp(2), Color.parseColor("#E5E7EB"));
        boxBg.setCornerRadius(dp(6));
        tabBadge.setBackground(boxBg);
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(dp(23), dp(23));
        badgeLp.gravity = Gravity.CENTER;
        tabBadge.setLayoutParams(badgeLp);
        tabsWrap.setOnClickListener(v -> sendActionAndFinish("tabs"));
        tabsWrap.addView(tabBadge);
        bottomBar.addView(tabsWrap);

        // Three-dot menu button
        ImageButton moreBtn = makeIconBtn(R.drawable.ic_br_more, 0);
        moreBtn.setLayoutParams(new LinearLayout.LayoutParams(0, dp(48), 1f));
        moreBtn.setOnClickListener(this::showOverflowMenu);
        bottomBar.addView(moreBtn);

        root.addView(bottomBar);
        setContentView(root);

        updateSecurityUi(currentUrl);
        webView.loadUrl(currentUrl);
    }

    private ImageButton makeIconBtn(int drawableRes, int sizeDp) {
        ImageButton btn = new ImageButton(this);
        btn.setImageResource(drawableRes);
        btn.setBackgroundColor(Color.TRANSPARENT);
        btn.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        btn.setPadding(dp(10), dp(10), dp(10), dp(10));
        if (sizeDp > 0) {
            btn.setLayoutParams(new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)));
        }
        return btn;
    }

    private void showOverflowMenu(View anchor) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#242529"));
        cardBg.setCornerRadius(dp(20));
        cardBg.setStroke(dp(1), Color.parseColor("#26FFFFFF"));
        card.setBackground(cardBg);
        card.setPadding(0, dp(6), 0, dp(6));

        PopupWindow popup = new PopupWindow(card, dp(248), ViewGroup.LayoutParams.WRAP_CONTENT, true);
        popup.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        popup.setElevation(dp(16));

        // Top quick row (Back, Forward, Bookmark, Reload)
        LinearLayout quick = new LinearLayout(this);
        quick.setOrientation(LinearLayout.HORIZONTAL);
        quick.setGravity(Gravity.CENTER_VERTICAL);
        quick.setPadding(dp(8), dp(6), dp(8), dp(8));

        TextView qBack = makeMenuQuick("\u2190");
        qBack.setOnClickListener(v -> { popup.dismiss(); if (webView != null && webView.canGoBack()) webView.goBack(); });
        TextView qFwd = makeMenuQuick("\u2192");
        qFwd.setOnClickListener(v -> { popup.dismiss(); if (webView != null && webView.canGoForward()) webView.goForward(); });
        TextView qStar = makeMenuQuick("\u2606");
        qStar.setOnClickListener(v -> {
            popup.dismiss();
            ShinziNotificationPlugin.sendBrowserEvent("bookmark", tabId, currentUrl, currentTitle, "");
            Toast.makeText(this, "Saved to bookmarks", Toast.LENGTH_SHORT).show();
        });
        TextView qReload = makeMenuQuick("\u21bb");
        qReload.setOnClickListener(v -> { popup.dismiss(); if (webView != null) webView.reload(); });
        quick.addView(qBack);
        quick.addView(qFwd);
        quick.addView(qStar);
        quick.addView(qReload);
        card.addView(quick);

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#1FFFFFFF"));
        divider.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));
        card.addView(divider);

        card.addView(makeMenuItem("New tab", () -> { popup.dismiss(); sendActionAndFinish("newTab"); }));
        card.addView(makeMenuItem("History", () -> { popup.dismiss(); sendActionAndFinish("history"); }));
        card.addView(makeMenuItem("Downloads", () -> { popup.dismiss(); openDownloadsManager(); }));
        card.addView(makeMenuItem("Translate to English", () -> { popup.dismiss(); translateCurrentToEnglish(); }));

        // Desktop site row with checkbox (exact IMG-20261223-WA0006!)
        LinearLayout deskRow = new LinearLayout(this);
        deskRow.setOrientation(LinearLayout.HORIZONTAL);
        deskRow.setGravity(Gravity.CENTER_VERTICAL);
        deskRow.setPadding(dp(18), dp(8), dp(14), dp(8));
        TextView deskLabel = new TextView(this);
        deskLabel.setText("Desktop site");
        deskLabel.setTextColor(Color.parseColor("#F3F4F6"));
        deskLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        deskLabel.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        CheckBox deskCheck = new CheckBox(this);
        deskCheck.setChecked(desktopMode);
        deskCheck.setClickable(false);
        deskRow.addView(deskLabel);
        deskRow.addView(deskCheck);
        deskRow.setOnClickListener(v -> {
            popup.dismiss();
            toggleDesktopMode();
        });
        card.addView(deskRow);

        card.addView(makeMenuItem("Share…", () -> { popup.dismiss(); openNativeShare(); }));
        card.addView(makeMenuItem("Close page", () -> { popup.dismiss(); sendActionAndFinish("close"); }));

        popup.showAtLocation(anchor, Gravity.BOTTOM | Gravity.END, dp(10), dp(66));
    }

    private TextView makeMenuQuick(String symbol) {
        TextView tv = new TextView(this);
        tv.setBackgroundColor(Color.TRANSPARENT);
        tv.setText(symbol);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        tv.setGravity(Gravity.CENTER);
        tv.setLayoutParams(new LinearLayout.LayoutParams(0, dp(38), 1f));
        return tv;
    }

    private TextView makeMenuItem(String label, Runnable action) {
        TextView tv = new TextView(this);
        tv.setBackgroundColor(Color.TRANSPARENT);
        tv.setText(label);
        tv.setTextColor(Color.parseColor("#F3F4F6"));
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        tv.setPadding(dp(18), dp(12), dp(18), dp(12));
        tv.setOnClickListener(v -> action.run());
        return tv;
    }

    private void showAddressBarHoldMenu(View anchor) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#242529"));
        cardBg.setCornerRadius(dp(18));
        cardBg.setStroke(dp(1), Color.parseColor("#26FFFFFF"));
        card.setBackground(cardBg);
        card.setPadding(0, dp(6), 0, dp(6));

        PopupWindow popup = new PopupWindow(card, dp(220), ViewGroup.LayoutParams.WRAP_CONTENT, true);
        popup.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        popup.setElevation(dp(18));

        card.addView(makeMenuItem("Copy address link", () -> {
            popup.dismiss();
            getLiveUrl();
            copyCurrentUrl();
        }));

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#18FFFFFF"));
        divider.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));
        card.addView(divider);

        card.addView(makeMenuItem("Share", () -> {
            popup.dismiss();
            getLiveUrl();
            openNativeShare();
        }));

        popup.showAsDropDown(anchor, 0, dp(6));
    }

    @Override
    protected void onResume() {
        super.onResume();
        try {
            getWindow().getDecorView().setBackgroundColor(Color.parseColor("#141517"));
        } catch (Exception ignored) {}
        if (webView != null) {
            try {
                webView.onResume();
                webView.resumeTimers();
                webView.postInvalidate();
                webView.requestLayout();
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        sendSnapshotOnly();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            sendActionAndFinish("close");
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
