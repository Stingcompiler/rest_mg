/**
 * Orders — the device's working set and its most important write path.
 *
 * `save` is the invariant that matters: an order and, when it reaches a terminal
 * state, its outbox entry are written in one transaction. Either both land or
 * neither does. A closed order that was never queued for sync cannot exist.
 */
import { STORES } from '../schema';
import { newId, referenceKey } from '@/domain';
import type { KitchenHandoffRecord, NewKitchenHandoff, OrderRecord, OrderStatus, RefundRecord, ShiftRecord } from '../records';
import { getAll, request, txDone } from '../idb';
import { enqueue } from '../outbox';
import { openDatabase } from '../open';

/**
 * Which orders travel to the server. `sent` is here because the kitchen display
 * runs on its own device and can only show a ticket the server knows about; the
 * order is pushed again when it closes, and the server lets a live order
 * progress. Orders still on the cashier's screen (open, parked) stay local.
 */
const PUSHABLE: ReadonlySet<OrderStatus> = new Set(['sent', 'closed', 'void']);
const WORKING: readonly OrderStatus[] = ['open', 'parked', 'sent'];

function withItemCount(order: OrderRecord): OrderRecord {
  const itemCount = order.lines
    .filter((line) => !line.isVoid)
    .reduce((sum, line) => sum + line.qty, 0);
  return { ...order, itemCount };
}

/** An earlier transfer with the same reference: which bill, how much, when. */
export interface ReferenceUse {
  orderNumber: string;
  amountMinor: string;
  takenAt: string;
}

export class OrderRepository {
  constructor(private readonly dbName?: string) {}

  private db(): Promise<IDBDatabase> {
    return openDatabase(this.dbName);
  }

  /**
   * Persist an order. When it is bound for the server (sent, closed, void), the
   * same transaction queues it for upload — the atomic write the whole offline
   * contract rests on. A kitchen ticket sent with it is kept in that write too,
   * so a sent order without its ticket cannot exist either.
   */
  async save(order: OrderRecord, handoff?: NewKitchenHandoff): Promise<void> {
    const db = await this.db();
    const record = withItemCount(order);
    const tx = db.transaction([STORES.orders, STORES.outbox, STORES.kitchenHandoffs], 'readwrite');
    const store = tx.objectStore(STORES.orders);
    // The till's copy in memory may be older than a refund given since.
    const held = (await request(store.get(record.id))) as OrderRecord | undefined;
    if (held?.refunds && !record.refunds) record.refunds = held.refunds;
    store.put(record);
    if (handoff) {
      const row: KitchenHandoffRecord = { id: newId(), orderId: record.id, createdAt: Date.now(), ...handoff };
      tx.objectStore(STORES.kitchenHandoffs).put(row);
    }
    if (PUSHABLE.has(record.status)) {
      enqueue(tx, 'order', record);
    }
    await txDone(tx);
  }

  /**
   * Money given back: on its bill, out of the shift's drawer and into the queue,
   * in one write (batch 81). The bill is not queued again; it did not change.
   */
  async saveRefund(refund: RefundRecord, shift: ShiftRecord): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([STORES.orders, STORES.shifts, STORES.outbox], 'readwrite');
    const store = tx.objectStore(STORES.orders);
    const order = (await request(store.get(refund.orderId))) as OrderRecord;
    store.put({ ...order, refunds: [...(order.refunds ?? []), refund] });
    tx.objectStore(STORES.shifts).put(shift);
    enqueue(tx, 'refund', refund);
    await txDone(tx);
  }

  /**
   * Take a copy of an order the server already has — a website order brought to
   * the till to be paid. Not queued for sync: the server hears back only when the
   * bill closes, through `save`. A copy the till already holds is left alone, so
   * taking it twice never discards a payment in progress.
   */
  async adopt(order: OrderRecord): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORES.orders, 'readwrite');
    const store = tx.objectStore(STORES.orders);
    const held = (await request(store.get(order.id))) as OrderRecord | undefined;
    if (!held) store.put(withItemCount(order));
    await txDone(tx);
  }

  async get(id: string): Promise<OrderRecord | undefined> {
    const db = await this.db();
    const tx = db.transaction(STORES.orders, 'readonly');
    return request(tx.objectStore(STORES.orders).get(id) as IDBRequest<OrderRecord | undefined>);
  }

  async listByStatus(status: OrderStatus): Promise<OrderRecord[]> {
    const db = await this.db();
    const tx = db.transaction(STORES.orders, 'readonly');
    const index = tx.objectStore(STORES.orders).index('status');
    return getAll<OrderRecord>(index, status);
  }

  /** Everything still on the floor: the open-orders screen. */
  async listOpen(): Promise<OrderRecord[]> {
    const byStatus = await Promise.all(WORKING.map((status) => this.listByStatus(status)));
    return byStatus.flat().sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  }

  /**
   * The last transfer on this device with the same reference, or null. Read bill
   * by bill, so the till never holds its whole history in memory for one check.
   * Another till's transfers are not here: the server flags those to the manager.
   */
  async findReference(reference: string): Promise<ReferenceUse | null> {
    const key = referenceKey(reference);
    if (!key) return null;
    const db = await this.db();
    const tx = db.transaction(STORES.orders, 'readonly');
    return new Promise((resolve, reject) => {
      let found: ReferenceUse | null = null;
      const cursor = tx.objectStore(STORES.orders).openCursor();
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) {
          resolve(found);
          return;
        }
        const order = row.value as OrderRecord;
        if (order.status !== 'void') {
          for (const payment of order.payments) {
            if (!payment.reference || referenceKey(payment.reference) !== key) continue;
            if (!found || payment.takenAt > found.takenAt) {
              found = { orderNumber: order.number, amountMinor: payment.amountMinor, takenAt: payment.takenAt };
            }
          }
        }
        row.continue();
      };
    });
  }

  // `syncedAt` is written by the outbox's `acknowledge`, in the same transaction
  // that removes the queue row and only for the snapshot the server answered.
}

export const orderRepository = new OrderRepository();
