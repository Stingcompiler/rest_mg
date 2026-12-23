/**
 * The transport seam.
 *
 * Browsers cannot open a raw TCP socket, so the real transport is a socket in the
 * Android app (`native.ts`). The till codes against `PrintService`, never against
 * a socket, so the queue and the templates are testable against a fake.
 *
 * `send` rejects on any failure — no printer, refused connection, timeout. The
 * queue treats a rejection as "try again later", never as data loss.
 */
import type { PrintDestination } from '@/db';
import type { PrinterLink } from './native';
import type { PrinterSetup } from './printers';

export interface PrintService {
  /**
   * True when nothing reaches paper: the stand-in used in a plain browser. The
   * till says so, because otherwise a queue that "printed" every kitchen
   * ticket looks exactly like one connected to a printer.
   */
  readonly simulated: boolean;
  /** Is there a printer there at all? One set but switched off still counts. */
  reaches(destination: PrintDestination): boolean;
  /** Write bytes to the named printer. Rejects if the printer cannot be reached. */
  send(destination: PrintDestination, bytes: Uint8Array): Promise<void>;
}

/** Real printers, through the Android app. The setup is read at each send, so a
 *  ticket stuck on a broken printer follows when its address is changed. */
export class TcpPrintService implements PrintService {
  readonly simulated = false;

  constructor(
    private readonly setup: () => PrinterSetup,
    private readonly link: PrinterLink,
  ) {}

  reaches(destination: PrintDestination): boolean {
    return this.setup()[destination] !== '';
  }

  async send(destination: PrintDestination, bytes: Uint8Array): Promise<void> {
    const host = this.setup()[destination];
    if (!host) throw new Error(`no ${destination} printer set`);
    await this.link.send(host, bytes);
  }
}

/**
 * An in-memory transport for tests and the browser preview. Records what it was
 * asked to send, and can be told to fail so the queue's retry path can be
 * exercised.
 */
export class FakePrintService implements PrintService {
  readonly simulated = true;
  readonly sent: { destination: PrintDestination; bytes: Uint8Array }[] = [];
  failing = false;

  reaches(): boolean {
    return false;
  }

  async send(destination: PrintDestination, bytes: Uint8Array): Promise<void> {
    if (this.failing) throw new Error('printer offline');
    this.sent.push({ destination, bytes });
  }
}
