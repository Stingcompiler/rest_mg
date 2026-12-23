package pro.stingdev.orderak;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * `OrderakPrinter` in the page: web/src/print/native.ts is the other side.
 * Asks {id, host, port, data}; answers {id, ok, error}.
 */
final class PrinterBridge implements WebViewCompat.WebMessageListener {
    interface Printer {
        void send(String host, int port, byte[] bytes) throws Exception;
    }

    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Printer printer;

    PrinterBridge(Printer printer) {
        this.printer = printer;
    }

    /** False when this device's WebView is too old to hold a page to its address. */
    static boolean attach(WebView web, String origin, Printer printer) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false;
        WebViewCompat.addWebMessageListener(web, "OrderakPrinter", Set.of(origin), new PrinterBridge(printer));
        return true;
    }

    @Override
    public void onPostMessage(WebView view, WebMessageCompat message, Uri origin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        if (!isMainFrame) return;
        String text = message.getData();
        work.execute(() -> {
            String id = "";
            String error = null;
            try {
                JSONObject ask = new JSONObject(text == null ? "" : text);
                id = ask.getString("id");
                printer.send(ask.getString("host"), ask.getInt("port"), Base64.decode(ask.getString("data"), Base64.DEFAULT));
            } catch (Exception failed) {
                Log.w("Orderak", "print", failed);
                error = String.valueOf(failed.getMessage());
            }
            String answer = answer(id, error);
            main.post(() -> reply.postMessage(answer));
        });
    }

    private static String answer(String id, String error) {
        try {
            return new JSONObject().put("id", id).put("ok", error == null).put("error", error).toString();
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
    }

    /** What the app itself uses: the address is checked here, not only in the page. */
    static void toNetwork(String host, int port, byte[] bytes) throws Exception {
        if (!PrinterJob.allowed(host, port)) throw new SecurityException("not a printer on this network");
        PrinterJob.send(host, port, bytes);
    }
}
