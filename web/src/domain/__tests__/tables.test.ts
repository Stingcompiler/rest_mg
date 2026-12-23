/** Which table an order is for (batch 82). */
import { describe, expect, it } from 'vitest';

import { Order } from '..';

describe('the table of an order', () => {
  it('is for eating in, and goes when the order leaves', () => {
    const order = Order.create({ number: '1' });
    order.setTable('4');
    expect([order.tableName, Order.fromSnapshot(order.toSnapshot()).tableName]).toEqual(['4', '4']);
    order.setType('takeaway');
    expect(order.tableName).toBe('');
    expect(() => order.setTable('4')).toThrow(expect.objectContaining({ code: 'table_dine_in_only' }));
  });
  it('can change while the bill is open, and never after', () => {
    const order = Order.create({ number: '1' });
    order.setTable('4');
    order.setTable('');
    expect(order.tableName).toBe('');
    order.void('خطأ');
    expect(() => order.setTable('5')).toThrow(expect.objectContaining({ code: 'order_immutable' }));
  });
});
