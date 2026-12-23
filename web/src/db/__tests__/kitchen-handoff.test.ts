/**
 * What the kitchen has not been told (batch 72).
 *
 * The kitchen screen reads the server. With the line down a sent order reached
 * neither the screen nor paper, and the till said "sent". The till now keeps
 * each ticket until the server has the order or somebody prints it.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { Order } from '@/domain';
import { runSync } from '@/sync';
import { FakeServer } from '@/sync/__tests__/fake-server';
import { KitchenHandoffRepository } from '../repositories/kitchenHandoffRepository';
import { OrderRepository } from '../repositories/orderRepository';
import { hydrateOrder, orderToRecord } from '../mappers';
import { openDatabase, resetConnectionsForTests } from '../open';
import { STORES } from '../schema';
import { freshDbName } from './fixtures';

beforeEach(() => resetConnectionsForTests());

const ticket = { width: 48, dir: 'rtl' as const, blocks: [{ kind: 'text' as const, text: '2× شاورما' }] };

function sentOrder(number = '1001') {
  const order = Order.create({ number });
  order.addLine({ nameAr: 'شاورما', unitPriceMinor: 5_000n, qty: 2 });
  order.send();
  return order;
}

async function send(name: string, order: Order) {
  await new OrderRepository(name).save(orderToRecord(order), { number: order.toSnapshot().number, amendment: false, ticket });
}

describe('a ticket the kitchen may not have', () => {
  it('is kept with the order, in the same write', async () => {
    const name = freshDbName();
    await send(name, sentOrder());
    const waiting = await new KitchenHandoffRepository(name).list();
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ number: '1001', amendment: false, ticket });
  });

  it('goes once the server has the order', async () => {
    const name = freshDbName();
    await send(name, sentOrder());
    const result = await runSync({ dbName: name, transport: new FakeServer() });
    expect(result.online).toBe(true);
    expect(await new KitchenHandoffRepository(name).list()).toHaveLength(0);
  });

  it('stays while the line is down, and a run says when it started', async () => {
    const name = freshDbName();
    await send(name, sentOrder());
    const before = Date.now();
    const down = new FakeServer();
    down.push = async () => {
      throw new TypeError('network');
    };
    const result = await runSync({ dbName: name, transport: down });
    expect(result.online).toBe(false);
    expect(result.startedAt).toBeGreaterThanOrEqual(before);
    expect(await new KitchenHandoffRepository(name).list(result.startedAt)).toHaveLength(1);
  });

  it('does not count a ticket sent after the run began', async () => {
    const name = freshDbName();
    const startedAt = Date.now() - 1_000;
    await send(name, sentOrder());
    expect(await new KitchenHandoffRepository(name).list(startedAt)).toHaveLength(0);
  });

  it('survives closing the bill offline', async () => {
    const name = freshDbName();
    const order = sentOrder();
    await send(name, order);
    order.addPayment({ method: 'cash', amountMinor: 10_000n, tenderedMinor: 10_000n });
    order.close();
    await new OrderRepository(name).save(orderToRecord(order));
    expect(await new KitchenHandoffRepository(name).list()).toHaveLength(1);
  });

  it('goes when printed, and the order says so to the server', async () => {
    const name = freshDbName();
    const order = sentOrder();
    await send(name, order);
    const handoffs = new KitchenHandoffRepository(name);
    const [waiting] = await handoffs.list();
    await handoffs.markPrinted([waiting.id], '2026-12-23T12:00:00.000Z');

    expect(await handoffs.list()).toHaveLength(0);
    const saved = await new OrderRepository(name).get(order.id);
    expect(saved?.kitchenPrintedAt).toBe('2026-12-23T12:00:00.000Z');

    const db = await openDatabase(name);
    const queued = await new Promise<{ payload: { kitchenPrintedAt?: string } }[]>((resolve) => {
      const rows = db.transaction(STORES.outbox).objectStore(STORES.outbox).getAll();
      rows.onsuccess = () => resolve(rows.result);
    });
    expect(queued[0].payload.kitchenPrintedAt).toBe('2026-12-23T12:00:00.000Z');
  });

  it('is remembered by the order itself, so the next save keeps it', () => {
    const order = sentOrder();
    order.markKitchenPrinted('2026-12-23T12:00:00.000Z');
    expect(orderToRecord(hydrateOrder(orderToRecord(order))).kitchenPrintedAt).toBe('2026-12-23T12:00:00.000Z');
  });
});
