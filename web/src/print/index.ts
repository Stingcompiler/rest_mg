/**
 * Printing: persist-before-print, retry-on-failure, never block the flow.
 *
 * The two entry points the cashier flow calls — `printKitchenTicket` on send,
 * `printReceipt` once the bill is paid — each render a document to ESC/POS bytes
 * and enqueue it durably before any send is attempted. The pump drains the queue
 * in the background.
 */
import type { KitchenSend, Order, Shift } from '@/domain';
import {
  buildKitchenTicket,
  buildPaymentReceipt,
  buildReceipt,
  buildShiftReport,
  renderDocument,
  type PrintContext,
} from './document';
import { drainPrintQueue, enqueuePrintJob } from './queue';
import { printDocumentInBrowser, printTicketsInBrowser } from './html';
import type { PrintService } from './PrintService';
import { FakePrintService, TcpPrintService } from './PrintService';
import type { PrintDestination, PrintKind } from '@/db';
import { nativeLink, printerPort, type PrinterLink, type PrinterPort } from './native';
import { NO_PRINTERS, type PrinterSetup } from './printers';
import { PAPER_DOTS, drawDocument } from './raster';
import type { PrintDocument } from './document';

export {
  renderDocument,
  buildKitchenTicket,
  buildReceipt,
  buildShiftReport,
  buildTestPage,
  type PrintContext,
  buildPaymentReceipt,
} from './document';
export { EscPosBuilder, utf8Encoder } from './escpos';
export { buildPrintContext, setRestaurantIdentity } from './context';
export {
  drainPrintQueue,
  dropPrintJobs,
  enqueuePrintJob,
  pendingPrintJobs,
  startPrintPump,
  stuckPrintJobs,
} from './queue';
export {
  FakePrintService,
  TcpPrintService,
  type PrintService,
} from './PrintService';

export { PRINTER_SETUP_KEY, isPrinterAddress, readPrinterSetup, type PrinterSetup } from './printers';

/** The bytes for one paper: drawn for a real printer, plain for the stand-in. */
function paperBytes(doc: PrintDocument): Promise<Uint8Array> | Uint8Array {
  if (getPrintService().simulated) return renderDocument(doc);
  // Never lose a ticket to a drawing that failed: letters are better than nothing.
  return drawDocument(doc, PAPER_DOTS[printerSetup.paper]).catch((error) => {
    console.error('[print] drawing the paper', error);
    return renderDocument(doc);
  });
}

async function enqueueDocument(orderId: string, destination: PrintDestination, kind: PrintKind, doc: PrintDocument): Promise<void> {
  const service = getPrintService();
  // The app with no such printer: nothing would ever take the job.
  if (!service.simulated && !service.reaches(destination)) return;
  await enqueuePrintJob({ orderId, destination, kind, bytes: await paperBytes(doc) });
}

/** Kitchen ticket — printed on send, before payment. */
export function printKitchenTicket(order: Order, ctx: PrintContext, sent?: KitchenSend): Promise<void> {
  return enqueueDocument(order.id, 'kitchen', 'kitchen', buildKitchenTicket(order, ctx, sent));
}

/** Final receipt — printed only once the amount due reaches zero. */
export function printReceipt(order: Order, ctx: PrintContext): Promise<void> {
  return enqueueDocument(order.id, 'cashier', 'receipt', buildReceipt(order, ctx));
}

let printerSetup: PrinterSetup = NO_PRINTERS;

/** Tell the service which printers this till has; the till reads them from storage. */
export function setPrinterSetup(setup: PrinterSetup): void {
  printerSetup = setup;
}

// One link to the app: its answers arrive at a single handler.
let link: PrinterLink | null = null;
function sharedLink(port: PrinterPort): PrinterLink {
  link ??= nativeLink(port);
  return link;
}

let serviceSingleton: PrintService | null = null;

/**
 * The transport for this environment. Inside the Android app it is a real
 * printer; in a plain browser (dev, preview) it is the fake, so the flow
 * completes and jobs do not pile up against a printer that isn't there.
 */
export function getPrintService(): PrintService {
  if (serviceSingleton) return serviceSingleton;
  const port = printerPort();
  serviceSingleton = port ? new TcpPrintService(() => printerSetup, sharedLink(port)) : new FakePrintService();
  // Dev/preview only: expose the fake transport so its behaviour (what it was
  // asked to print, and forcing a failure) can be inspected from the console.
  // The fake exists only outside the Android app, so this never ships to a
  // real device.
  if (serviceSingleton instanceof FakePrintService && typeof window !== 'undefined') {
    (window as unknown as { __printService?: FakePrintService }).__printService = serviceSingleton;
  }
  return serviceSingleton;
}

/** One line on paper, to see that a printer at this address answers. Rejects if not. */
export async function printTest(host: string, paper: PrinterSetup['paper'], doc: PrintDocument): Promise<void> {
  const port = printerPort();
  if (!port) throw new Error('not in the app');
  const bytes = await drawDocument(doc, PAPER_DOTS[paper]);
  await sharedLink(port).send(host, bytes);
}

/**
 * On paper now, at the cashier's desk: the printer there, or the browser's own
 * print window. The app's page has no print window, so without a printer it
 * says no and the screen tells the cashier.
 */
function printHere(orderId: string, kind: PrintKind, docs: PrintDocument[], inBrowser: () => boolean): boolean {
  const service = getPrintService();
  if (service.simulated) return inBrowser();
  if (docs.length === 0 || !service.reaches('cashier')) return false;
  void (async () => {
    for (const doc of docs) await enqueueDocument(orderId, 'cashier', kind, doc);
    await drainPrintQueue(service);
  })().catch((error) => console.error('[print] at the desk', error));
  return true;
}

/** Kitchen tickets on the cashier's paper, to be carried over. */
export function printTicketsHere(tickets: PrintDocument[]): boolean {
  return printHere('', 'kitchen', tickets, () => printTicketsInBrowser(tickets));
}

export { renderDocumentToHtml } from './html';
export { KITCHEN_PAPER, KITCHEN_PAPER_KEY, autoPrints, readKitchenPaper, type KitchenPaper } from './kitchenPaper';

/**
 * Print a receipt to actual paper via the browser, for a device with no thermal
 * printer on the network. Returns false if the print window was blocked.
 */
export function printReceiptToPaper(order: Order, ctx: PrintContext, title?: string): boolean {
  const doc = buildReceipt(order, ctx);
  return printHere(order.id, 'receipt', [doc], () => printDocumentInBrowser(doc, title));
}

/** One person's payment on paper, before the bill is closed or after. */
export function printPaymentToPaper(order: Order, paymentId: string, ctx: PrintContext, title?: string): boolean {
  const doc = buildPaymentReceipt(order, paymentId, ctx);
  return printHere(order.id, 'receipt', [doc], () => printDocumentInBrowser(doc, title));
}

/**
 * The shift's closing report on paper. Goes through the browser rather than the
 * thermal queue: it is printed once, by somebody standing there handing over,
 * who needs to know immediately whether it came out.
 */
export function printShiftReportToPaper(shift: Shift, ctx: PrintContext, title?: string): boolean {
  const doc = buildShiftReport(shift, ctx);
  return printHere(shift.id, 'receipt', [doc], () => printDocumentInBrowser(doc, title));
}
