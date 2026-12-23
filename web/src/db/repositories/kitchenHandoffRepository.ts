/**
 * Kitchen tickets the server has not confirmed (batch 72). `OrderRepository.save`
 * writes them and the outbox's `acknowledge` removes them; this reads them, and
 * removes the ones somebody printed.
 */
import { STORES } from '../schema';
import type { KitchenHandoffRecord, OrderRecord, OutboxRecord } from '../records';
import { getAll, request, txDone } from '../idb';
import { enqueue, outboxId } from '../outbox';
import { openDatabase } from '../open';

export class KitchenHandoffRepository {
  constructor(private readonly dbName?: string) {}

  /** Oldest first. With `sentBy`, only tickets that a run begun then could have carried. */
  async list(sentBy = Number.POSITIVE_INFINITY): Promise<KitchenHandoffRecord[]> {
    const db = await openDatabase(this.dbName);
    const tx = db.transaction(STORES.kitchenHandoffs, 'readonly');
    const all = await getAll<KitchenHandoffRecord>(tx.objectStore(STORES.kitchenHandoffs));
    return all.filter((row) => row.createdAt <= sentBy).sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * These tickets are on paper. The order carries the time to the server, so the
   * board can say "printed" when it arrives and the food is not cooked twice.
   */
  async markPrinted(ids: string[], at: string = new Date().toISOString()): Promise<void> {
    const db = await openDatabase(this.dbName);
    const tx = db.transaction([STORES.kitchenHandoffs, STORES.orders, STORES.outbox], 'readwrite');
    const handoffs = tx.objectStore(STORES.kitchenHandoffs);
    const orders = tx.objectStore(STORES.orders);
    const outbox = tx.objectStore(STORES.outbox);
    for (const id of ids) {
      const row = (await request(handoffs.get(id))) as KitchenHandoffRecord | undefined;
      if (!row) continue;
      handoffs.delete(id);
      const order = (await request(orders.get(row.orderId))) as OrderRecord | undefined;
      if (!order) continue;
      const printed = { ...order, kitchenPrintedAt: at };
      orders.put(printed);
      // Only a bill still queued can carry it; one the server has is not re-sent for this.
      const queued = (await request(outbox.get(outboxId('order', order.id)))) as OutboxRecord | undefined;
      if (queued) enqueue(tx, 'order', printed);
    }
    await txDone(tx);
  }
}

export const kitchenHandoffRepository = new KitchenHandoffRepository();
