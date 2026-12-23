package pro.stingdev.orderak;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.regex.Pattern;

/** Writes bytes to a network printer. Plain Java, so it is tested without a device. */
final class PrinterJob {
    static final int PORT = 9100;
    private static final Pattern FOUR_NUMBERS = Pattern.compile("(\\d{1,3}\\.){3}\\d{1,3}");
    private static final int CONNECT_MS = 5_000;
    private static final int FINISH_MS = 1_500;

    private PrinterJob() {}

    /**
     * Only a printer on the restaurant's own network. The page asks for an address,
     * and a page that was tampered with must not turn the app into a way out to, or
     * into, anything else.
     */
    static boolean allowed(String host, int port) {
        if (port != PORT || host == null || !FOUR_NUMBERS.matcher(host).matches()) return false;
        try {
            // Four numbers: read as they are, never looked up as a name.
            InetAddress address = InetAddress.getByName(host);
            return address instanceof Inet4Address && address.isSiteLocalAddress();
        } catch (IOException wrong) {
            return false;
        }
    }

    static void send(String host, int port, byte[] bytes) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), CONNECT_MS);
            OutputStream out = socket.getOutputStream();
            out.write(bytes);
            out.flush();
            // Say it is all, and let the printer finish reading: some drop what is
            // still in their buffer when the line closes at once.
            socket.shutdownOutput();
            socket.setSoTimeout(FINISH_MS);
            InputStream in = socket.getInputStream();
            byte[] ignored = new byte[256];
            try {
                while (in.read(ignored) >= 0) {
                    // Status bytes; nothing in them is needed.
                }
            } catch (SocketTimeoutException stillOpen) {
                // Most printers hold the line open. They have the paper.
            }
        }
    }
}
