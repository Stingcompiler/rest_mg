package pro.stingdev.orderak;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

public class PrinterJobTest {
    @Test
    public void onlyAPrinterOnThisNetwork() {
        for (String good : new String[] {"192.168.1.50", "10.0.0.7", "172.16.4.1"}) assertTrue(good, PrinterJob.allowed(good, 9100));
        for (String bad : new String[] {null, "", "8.8.8.8", "127.0.0.1", "169.254.1.1", "localhost", "printer.lan", "192.168.1.300", "192.168.1"}) {
            assertFalse(String.valueOf(bad), PrinterJob.allowed(bad, 9100));
        }
        assertFalse(PrinterJob.allowed("192.168.1.1", 80));
    }

    @Test
    public void everyByteArrivesAndThePrinterMayKeepTheLineOpen() throws Exception {
        byte[] paper = new byte[200_000];
        for (int at = 0; at < paper.length; at += 1) paper[at] = (byte) at;
        try (ServerSocket printer = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            CompletableFuture<byte[]> got = CompletableFuture.supplyAsync(() -> {
                try {
                    Socket line = printer.accept(); // Left open, as printers do.
                    return line.getInputStream().readAllBytes();
                } catch (IOException broken) {
                    throw new IllegalStateException(broken);
                }
            });
            PrinterJob.send("127.0.0.1", printer.getLocalPort(), paper);
            assertArrayEquals(paper, got.get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    public void aPrinterThatIsOffIsAnError() throws Exception {
        int closed;
        try (ServerSocket gone = new ServerSocket(0)) {
            closed = gone.getLocalPort();
        }
        assertThrows(IOException.class, () -> PrinterJob.send("127.0.0.1", closed, new byte[] {1}));
    }
}
