package com.qntmecos.entomate;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/** One window onto the web app (mobile/capacitor.config.json says which address). */
public class MainActivity extends BridgeActivity {

    private static final long SPLASH_LIMIT_MS = 6000;

    private boolean pageShown = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        long openedAt = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !pageShown && SystemClock.uptimeMillis() - openedAt < SPLASH_LIMIT_MS);

        registerPlugin(ShellPlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) return; // No web view on this phone: Capacitor shows its own message.

        WebView webView = bridge.getWebView();
        // The page keeps recording off screen, so Android must not reclaim its process first.
        webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        webView.setDownloadListener((url, userAgent, disposition, mimeType, length) -> openInBrowser(url));

        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    pageShown = true;
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // The page's process died. Start over instead of taking the app down with it.
                    recreate();
                    return true;
                }
            }
        );

        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (webView.canGoBack()) webView.goBack();
                    else moveTaskToBack(true); // Finishing would end a recording.
                }
            }
        );
    }

    private void openInBrowser(String url) {
        Uri uri = Uri.parse(url);
        if (!"https".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (android.content.ActivityNotFoundException ignored) {
            // No browser to download with.
        }
    }
}
