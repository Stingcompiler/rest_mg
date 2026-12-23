/** Which busy tables are another till's (batch 86). */
import type { OrderRepository } from '@/db';
import type { BusyTable } from '@/sync';

/** This device knows its own bills better: it may have closed one the server still calls open. */
export async function onOtherTills(rows: BusyTable[], orders: Pick<OrderRepository, 'get'>): Promise<BusyTable[]> {
  const held = await Promise.all(rows.map((row) => orders.get(row.id)));
  return rows.filter((_, index) => !held[index]);
}
