/** Which printers a till has, and reaching them through the Android app (batch 84). */
import { describe, expect, it, vi } from 'vitest';

import { nativeLink, type PrinterPort } from '../native';
import { TcpPrintService } from '../PrintService';
import { isPrinterAddress, readPrinterSetup } from '../printers';

describe('a printer’s address', () => {
  it('is one on the restaurant’s own network', () => {
    for (const good of ['192.168.1.50', '10.0.0.7', '172.16.4.1']) expect(isPrinterAddress(good), good).toBe(true);
    for (const bad of ['', '8.8.8.8', '192.168.1', '192.168.1.300', 'printer.local', '172.32.0.1', '192.168.1.5:9100']) expect(isPrinterAddress(bad), bad).toBe(false);
  });
  it('is read back safely, whatever was stored', () => {
    expect(readPrinterSetup(undefined)).toEqual({ kitchen: '', cashier: '', paper: 80 });
    expect(readPrinterSetup({ kitchen: '192.168.1.5', cashier: 'x', paper: 58 })).toEqual({ kitchen: '192.168.1.5', cashier: '', paper: 58 });
  });
});

function port(answer: (message: { id: string }) => object | null): PrinterPort & { asked: string[] } {
  const it: PrinterPort & { asked: string[] } = {
    asked: [],
    onmessage: null,
    postMessage(message) {
      it.asked.push(message);
      const reply = answer(JSON.parse(message));
      if (reply) queueMicrotask(() => it.onmessage?.({ data: JSON.stringify(reply) }));
    },
  };
  return it;
}

describe('the app’s printer link', () => {
  it('sends the bytes and waits for the printer', async () => {
    const app = port(({ id }) => ({ id, ok: true }));
    await nativeLink(app).send('192.168.1.5', Uint8Array.from([27, 64]));
    expect(JSON.parse(app.asked[0])).toMatchObject({ host: '192.168.1.5', port: 9100, data: 'G0A=' });
  });
  it('fails when the printer does, and when the app never answers', async () => {
    await expect(nativeLink(port(({ id }) => ({ id, ok: false, error: 'unreachable' }))).send('10.0.0.1', new Uint8Array())).rejects.toThrow('unreachable');
    vi.useFakeTimers();
    const silent = nativeLink(port(() => null)).send('10.0.0.1', new Uint8Array());
    const refused = expect(silent).rejects.toThrow('no answer');
    await vi.runAllTimersAsync();
    await refused;
    vi.useRealTimers();
  });
});

describe('the print service', () => {
  it('follows the printers as they are set, and says which it has', async () => {
    const send = vi.fn(async () => undefined);
    let setup = readPrinterSetup({ kitchen: '10.0.0.1' });
    const service = new TcpPrintService(() => setup, { send });
    expect([service.reaches('kitchen'), service.reaches('cashier')]).toEqual([true, false]);
    await expect(service.send('cashier', new Uint8Array())).rejects.toThrow();
    // The kitchen's printer broke: its tickets go to the other one.
    setup = readPrinterSetup({ kitchen: '10.0.0.2' });
    await service.send('kitchen', new Uint8Array());
    expect(send).toHaveBeenCalledWith('10.0.0.2', expect.any(Uint8Array));
  });
});
