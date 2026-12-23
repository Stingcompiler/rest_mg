/** A paper for one payment on a bill several people pay (batch 87). */
import { describe, expect, it } from 'vitest';

import { Order } from '@/domain';
import { buildPrintContext, buildPaymentReceipt } from '../index';

const ctx = buildPrintContext('ar', 'western');
const read = (order: Order, id: string) => {
  const { blocks } = buildPaymentReceipt(order, id, ctx);
  return {
    text: blocks.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
    rows: Object.fromEntries(blocks.flatMap((block) => (block.kind === 'row' ? [[block.primary, block.secondary]] : []))),
    cuts: blocks.at(-1)?.kind,
  };
};
const table = (discountMinor = 0n) => {
  const order = Order.create({ number: 'K7-1048' });
  const fish = order.addLine({ nameAr: 'سمك', unitPriceMinor: 25_000n, qty: 2 });
  const tea = order.addLine({ nameAr: 'شاي', unitPriceMinor: 2_000n, qty: 1 });
  if (discountMinor > 0n) order.applyDiscount(discountMinor);
  return { order, fish, tea };
};

describe('one payment on paper', () => {
  it('names what this person ate, what they paid, and what the table still owes', () => {
    const { order, fish, tea } = table();
    const covers = [{ lineId: fish.id, qty: 1 }, { lineId: tea.id, qty: 1 }];
    const mine = order.addPayment({ method: 'cash', amountMinor: 27_000n, tenderedMinor: 30_000n, covers, changeGiven: true });
    order.addPayment({ method: 'bank', amountMinor: 25_000n, reference: '778899' });
    const { text, rows, cuts } = read(order, mine.id);
    expect(text).toContain('إيصال دفعة');
    expect(rows).toMatchObject({ '1× سمك': '25,000', '1× شاي': '2,000', 'نقدًا': '27,000', 'الباقي للعميل': '3,000', 'إجمالي الفاتورة': '52,000' });
    // As it stood after this payment, though the other has been taken since.
    expect(rows['بقي على الفاتورة']).toBe('25,000');
    expect(cuts).toBe('cut');
  });

  it('gives dishes without prices when they do not add up to what was paid', () => {
    const { order, fish } = table(5_200n);
    const mine = order.addPayment({ method: 'cash', amountMinor: 22_500n, tenderedMinor: 22_500n, covers: [{ lineId: fish.id, qty: 1 }] });
    const { text, rows } = read(order, mine.id);
    expect(text).toContain('1× سمك');
    expect(rows['1× سمك']).toBeUndefined();
  });

  it('carries the reference of a transfer, and nothing about dishes for an even part', () => {
    const { order } = table();
    const mine = order.addPayment({ method: 'bank', amountMinor: 26_000n, reference: '778899' });
    const { text, rows } = read(order, mine.id);
    expect(Object.values(rows)).toContain('778899');
    expect(text.join()).not.toContain('سمك');
  });
});
