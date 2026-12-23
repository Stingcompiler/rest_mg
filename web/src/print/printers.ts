/** The printers this till reaches through the Android app (batch 84). */
import type { PrintDestination } from '@/db';

export const PRINTER_SETUP_KEY = 'printerSetup';

/** An address each; empty for none. The same one twice is one printer for both. */
export type PrinterSetup = Record<PrintDestination, string> & { paper: 80 | 58 };

export const NO_PRINTERS: PrinterSetup = { kitchen: '', cashier: '', paper: 80 };

/** A printer stands on the restaurant's own network. The app refuses any other address too. */
export function isPrinterAddress(value: string): boolean {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value)?.slice(1).map(Number);
  if (!parts || parts.some((part) => part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function readPrinterSetup(stored: unknown): PrinterSetup {
  const row = (stored ?? {}) as Partial<Record<keyof PrinterSetup, unknown>>;
  const address = (value: unknown) => (typeof value === 'string' && isPrinterAddress(value) ? value : '');
  return { kitchen: address(row.kitchen), cashier: address(row.cashier), paper: row.paper === 58 ? 58 : 80 };
}
