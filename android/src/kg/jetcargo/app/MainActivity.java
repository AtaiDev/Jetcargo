package kg.jetcargo.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Jetcargo для телефона: открывает рабочую панель (https://ataidev.github.io/Jetcargo/) как приложение.
 * Панель живёт на сайте, поэтому обновления приходят сами — APK пересобирать не нужно.
 * Ссылки на WhatsApp, звонки и чужие сайты открываются во внешних приложениях.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://ataidev.github.io/Jetcargo/";
    private static final String HOST = "ataidev.github.io";
    private static final String PATH = "/Jetcargo";
    private static final int PICK_FILE = 1;

    private WebView web;
    private View offline;
    private ValueCallback<Uri[]> fileCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " JetcargoApp/1.0");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return openOutside(req.getUrl());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline(true);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        offline = buildOffline();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(offline, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (state != null) web.restoreState(state);
        else web.loadUrl(HOME);
    }

    /** Свой сайт — внутри приложения; всё остальное (WhatsApp, tel:, чужие сайты) — снаружи. */
    private boolean openOutside(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        String path = uri.getPath() == null ? "" : uri.getPath();
        if (scheme.equals("https") && host.equals(HOST) && path.startsWith(PATH)) return false;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            // whatsapp://, если WhatsApp не установлен, — пробуем через wa.me в браузере.
            if (scheme.equals("whatsapp")) {
                String phone = uri.getQueryParameter("phone");
                String text = uri.getQueryParameter("text");
                Uri wa = Uri.parse("https://wa.me/" + (phone == null ? "" : phone) + (text == null ? "" : "?text=" + Uri.encode(text)));
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, wa));
                } catch (ActivityNotFoundException ignored) {
                }
            }
        }
        return true;
    }

    private View buildOffline() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER);
        box.setBackgroundColor(Color.WHITE);
        int pad = (int) (32 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Нет соединения");
        title.setTextSize(20);
        title.setTextColor(0xFF141414);
        title.setGravity(android.view.Gravity.CENTER);
        box.addView(title);

        TextView text = new TextView(this);
        text.setText("Проверьте интернет и попробуйте ещё раз");
        text.setTextSize(14);
        text.setTextColor(0xFF77766F);
        text.setGravity(android.view.Gravity.CENTER);
        text.setPadding(0, pad / 4, 0, pad / 2);
        box.addView(text);

        Button retry = new Button(this);
        retry.setText("Повторить");
        retry.setOnClickListener(v -> {
            showOffline(false);
            web.reload();
        });
        box.addView(retry);
        box.setVisibility(View.GONE);
        return box;
    }

    private void showOffline(boolean on) {
        offline.setVisibility(on ? View.VISIBLE : View.GONE);
        web.setVisibility(on ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(request, result, data);
    }

    @Override
    public void onBackPressed() {
        if (offline.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
        } else if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
