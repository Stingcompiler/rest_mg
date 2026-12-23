/**
 * The Android app's side of printing (batch 84). A page cannot open a socket, so
 * the app (android/ in this repository) puts `OrderakPrinter` in pages of our own
 * address only, and writes to the printer what it is handed.
 */
export interface PrinterPort {
  postMessage(message: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}

export interface PrinterLink {
  /** Rejects when the printer did not take the bytes. */
  send(host: string, bytes: Uint8Array): Promise<void>;
}

const PRINTER_PORT = 9100;
/** Longer than the app's own wait, so its reason arrives first. */
const PATIENCE_MS = 30_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function nativeLink(port: PrinterPort): PrinterLink {
  const waiting = new Map<string, (error?: string) => void>();
  let count = 0;
  port.onmessage = (event) => {
    const reply = JSON.parse(event.data) as { id: string; ok: boolean; error?: string };
    waiting.get(reply.id)?.(reply.ok ? undefined : reply.error || 'printer failed');
  };
  return {
    send: (host, bytes) =>
      new Promise((resolve, reject) => {
        const id = String((count += 1));
        const settle = (error?: string) => {
          clearTimeout(timer);
          waiting.delete(id);
          if (error) reject(new Error(error));
          else resolve();
        };
        const timer = setTimeout(() => settle('no answer from the app'), PATIENCE_MS);
        waiting.set(id, settle);
        port.postMessage(JSON.stringify({ id, host, port: PRINTER_PORT, data: toBase64(bytes) }));
      }),
  };
}

/** The app's port, or null in a browser. */
export function printerPort(): PrinterPort | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { OrderakPrinter?: PrinterPort }).OrderakPrinter ?? null;
}
