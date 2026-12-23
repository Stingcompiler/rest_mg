/** The table on paper (batch 82): the cook and the waiter both read it. */
import { describe, expect, it } from 'vitest';

import { Order, OrderLine } from '@/domain';
import { buildPrintContext } from '../context';
import { buildKitchenTicket, buildReceipt } from '../document';

const text = (table: string) => {
  const order = Order.create({ number: '7' });
  order.addLine(OrderLine.create({ itemId: null, nameAr: 'كباب', nameEn: '', unitPriceMinor: 1n, qty: 1 }).toSnapshot());
  if (table) order.setTable(table);
  const ctx = buildPrintContext('ar', 'western');
  return [buildKitchenTicket(order, ctx), buildReceipt(order, ctx)].map((doc) => JSON.stringify(doc.blocks));
};

describe('a printed order', () => {
  it('names its table when it has one', () => {
    for (const paper of text('العائلات')) expect(paper).toContain('العائلات');
    for (const paper of text('')) expect(paper).not.toContain('طاولة');
  });
});
