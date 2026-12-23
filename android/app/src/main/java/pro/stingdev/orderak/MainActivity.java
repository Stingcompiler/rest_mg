package pro.stingdev.orderak;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * The till, in a window of its own that can reach a printer.
 *
 * The site is the app: a deploy reaches every till without an update here, and
 * the page's own service worker keeps it working with the line down.
 */
public class MainActivity extends Activity {
    static final String ORIGIN = "https://orderak.stingdev.pro";
    private static final String START = ORIGIN + "/pos/";

    WebView web;
    private View offline;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // The kitchen's bell rings without waiting to be touched.
        settings.setMediaPlaybackRequiresUserGesture(false);
        // The system's font size would break a till laid out for its screen.
        settings.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new Pages());

        offline = offlineView();
        FrameLayout frame = new FrameLayout(this);
        frame.addView(web);
        frame.addView(offline);
        setContentView(frame);

        if (!PrinterBridge.attach(web, ORIGIN, PrinterBridge::toNetwork)) {
            Toast.makeText(this, R.string.old_webview, Toast.LENGTH_LONG).show();
        }
        if (state == null || web.restoreState(state) == null) web.loadUrl(START);
    }

    /** Our own pages stay here; WhatsApp, the phone and maps open in their apps. */
    static boolean ours(Uri uri) {
        return "https".equals(uri.getScheme()) && Uri.parse(ORIGIN).getHost().equals(uri.getHost()) && uri.getPort() == -1;
    }

    private final class Pages extends WebViewClient {
        private boolean failed;

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (ours(request.getUrl())) return false;
            // Only from the person's own tap, and never to a scheme that starts anything.
            String scheme = String.valueOf(request.getUrl().getScheme());
            if (request.hasGesture() && (scheme.equals("https") || scheme.equals("tel") || scheme.equals("mailto"))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (ActivityNotFoundException none) {
                    // Nothing on this device opens it.
                }
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            failed = false;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            failed = true;
            offline.setVisibility(View.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!failed) offline.setVisibility(View.GONE);
        }
    }

    private View offlineView() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundResource(R.color.brand);
        int edge = (int) (24 * getResources().getDisplayMetrics().density);
        box.setPadding(edge, edge, edge, edge);
        box.addView(line(R.string.offline_title, 24));
        box.addView(line(R.string.offline_body, 16));
        Button retry = new Button(this);
        retry.setText(R.string.offline_retry);
        retry.setOnClickListener(pressed -> web.reload());
        box.addView(retry, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        box.setClickable(true);
        box.setVisibility(View.GONE);
        return box;
    }

    private TextView line(int text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        view.setPadding(0, 0, 0, size);
        return view;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // The sign-in lives in a cookie, written to disk only now and then.
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
