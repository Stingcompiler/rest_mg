/** A dish chosen with its size on the website, in the cart and after a reload (batch 80). */
import { describe, expect, it } from 'vitest';

import { loadCart, saveCart } from '../cartStore';
import { chosen, orderLine } from '../choice';

const dish = {
  id: 'i-1', name_ar: 'شاورما', price_minor: '5000', image_url: null, is_available: true,
  options: { sizes: [{ name_ar: 'وسط', extra_minor: '0' }, { name_ar: 'كبير', extra_minor: '2000' }], addons: [{ name_ar: 'جبنة', extra_minor: '500' }] },
};
const store = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};

describe('a chosen dish', () => {
  const large = chosen(dish, { size: 'كبير', addons: ['جبنة'] });
  it('is its own line in the cart', () => {
    expect([large.name_ar, large.price_minor]).toEqual(['شاورما (كبير، جبنة)', '7500']);
    expect(large.id).not.toBe(chosen(dish, { size: 'وسط', addons: [] }).id);
  });
  it('is ordered by the dish and the choice, never by a price', () => {
    expect(orderLine(large, 2)).toEqual({ item_id: 'i-1', qty: 2, size: 'كبير', addons: ['جبنة'] });
    const { options: _, ...plain } = dish;
    expect(orderLine(plain, 1)).toEqual({ item_id: 'i-1', qty: 1 });
  });
  it('comes back after a reload at the price of the day, or not at all', () => {
    const storage = store();
    saveCart(storage, 'r', [{ item: large, qty: 1 }]);
    expect(loadCart(storage, 'r', [{ ...dish, price_minor: '6000' }]).map((l) => [l.item.name_ar, l.item.price_minor])).toEqual([['شاورما (كبير، جبنة)', '8500']]);
    expect(loadCart(storage, 'r', [{ ...dish, options: { sizes: [], addons: [] } }])).toEqual([]);
  });
});
