/** A delivery's fee is part of its bill (batch 76). */
import { describe, expect, it } from 'vitest';

import { Order } from '..';

function anOrder(type: 'delivery' | 'takeaway' = 'delivery') {
  const order = Order.create({ number: '7', type });
  order.addLine({ itemId: null, nameAr: 'كباب', nameEn: '', unitPriceMinor: 10_000n, qty: 2 });
  return order;
}

describe('the delivery fee', () => {
  it('is on top of the food, and outside the discount', () => {
    const order = anOrder();
    order.applyDiscount(20_000n);
    order.setDeliveryFee(3_000n);
    expect(order.subtotal()).toBe(20_000n);
    expect(order.total()).toBe(3_000n);
    expect(order.canClose()).toBe(false);
  });

  it('belongs to a delivery only, and goes when the order stops being one', () => {
    expect(() => anOrder('takeaway').setDeliveryFee(1n)).toThrow();
    expect(() => anOrder().setDeliveryFee(-1n)).toThrow();
    const order = anOrder();
    order.setDeliveryFee(3_000n);
    order.setType('takeaway');
    expect(order.total()).toBe(20_000n);
  });

  it('is nothing on an order saved before there were fees', () => {
    const { deliveryFeeMinor: _gone, ...old } = anOrder().toSnapshot();
    expect(Order.fromSnapshot(old).total()).toBe(20_000n);
  });
});
