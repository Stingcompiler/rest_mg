package pro.stingdev.orderak;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.net.Uri;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** The page, the bridge and a socket, in a real WebView. No page of the live site is opened. */
@RunWith(AndroidJUnit4.class)
public class BridgeTest {
    private final BlockingQueue<String> titles = new LinkedBlockingQueue<>();

    /** Runs a page as if it came from `origin`; what it sets as its title comes back. */
    private String run(String origin, String script, PrinterBridge.Printer printer) throws Exception {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            WebView web = new WebView(InstrumentationRegistry.getInstrumentation().getTargetContext());
            web.getSettings().setJavaScriptEnabled(true);
            web.setWebViewClient(new WebViewClient());
            web.setWebChromeClient(new android.webkit.WebChromeClient() {
                @Override
                public void onReceivedTitle(WebView view, String title) {
                    if (title.startsWith("=")) titles.add(title);
                }
            });
            assertTrue(PrinterBridge.attach(web, MainActivity.ORIGIN, printer));
            web.loadDataWithBaseURL(origin + "/pos/", "<body><script>" + script + "</script></body>", "text/html", "utf-8", null);
        });
        return titles.poll(30, TimeUnit.SECONDS);
    }

    private static String ask(String host, int port) {
        return "OrderakPrinter.onmessage = (e) => { const r = JSON.parse(e.data); document.title = '=' + r.id + r.ok; };"
                + "OrderakPrinter.postMessage(JSON.stringify({id: '7', host: '" + host + "', port: " + port + ", data: btoa('\\x1b@hi')}));";
    }

    @Test
    public void aPageOfOursPrints() throws Exception {
        try (ServerSocket printer = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            BlockingQueue<byte[]> got = new LinkedBlockingQueue<>();
            new Thread(() -> {
                try {
                    java.io.InputStream in = printer.accept().getInputStream();
                    java.io.ByteArrayOutputStream all = new java.io.ByteArrayOutputStream();
                    for (int next = in.read(); next >= 0; next = in.read()) all.write(next);
                    got.add(all.toByteArray());
                } catch (Exception broken) {
                    got.add(new byte[0]);
                }
            }).start();
            assertEquals("=7true", run(MainActivity.ORIGIN, ask("127.0.0.1", printer.getLocalPort()), PrinterJob::send));
            assertArrayEquals(new byte[] {0x1b, '@', 'h', 'i'}, got.poll(5, TimeUnit.SECONDS));
        }
    }

    @Test
    public void anAddressThatIsNotAPrinterIsRefused() throws Exception {
        assertEquals("=7false", run(MainActivity.ORIGIN, ask("127.0.0.1", 9100), PrinterBridge::toNetwork));
    }

    @Test
    public void anotherSiteHasNoPrinter() throws Exception {
        assertEquals("=undefined", run("https://example.com", "document.title = '=' + typeof OrderakPrinter;", PrinterBridge::toNetwork));
    }

    @Test
    public void onlyOurOwnPagesStayInTheApp() {
        assertTrue(MainActivity.ours(Uri.parse("https://orderak.stingdev.pro/pos/")));
        for (String other : new String[] {"http://orderak.stingdev.pro/", "https://orderak.stingdev.pro.example.com/", "https://orderak.stingdev.pro:8443/", "intent://x", "https://wa.me/1"}) {
            assertFalse(other, MainActivity.ours(Uri.parse(other)));
        }
    }
}
