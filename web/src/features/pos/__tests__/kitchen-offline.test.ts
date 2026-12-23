/** The till tells the cashier the kitchen has not got an order (batch 72). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PRODUCT_CONTENT } from '@/features/product/content';

const SRC = resolve(__dirname, '../../..');
const read = (path: string) => readFileSync(resolve(SRC, path), 'utf-8');

describe('the till', () => {
  it('shows the tickets the kitchen has not got, on the order and open-orders screens', () => {
    for (const screen of ['OrderEntryScreen', 'OpenOrdersScreen']) {
      expect(read(`features/pos/${screen}.tsx`)).toMatch(/<KitchenHandoffBanner/);
    }
  });
  it('asks the browser to keep its storage', () => {
    expect(read('features/pos/PosProvider.tsx')).toMatch(/keepStorage\(\)/);
    expect(read('lib/keepStorage.ts')).toMatch(/storage\.persist\(\)/);
  });
});

describe('the kitchen board', () => {
  it('marks a ticket that was already printed, so it is not cooked twice', () => {
    expect(read('features/kitchen/KitchenScreen.tsx')).toMatch(/kitchen_printed_at[\s\S]{0,200}kitchen\.printed/);
  });
});

describe('the product page', () => {
  it('promises offline for the till, not for the kitchen screen', () => {
    expect(PRODUCT_CONTENT.ar.hero.headline).not.toMatch(/ومطبخ لمطعمك، يعمل حتى بلا إنترنت/);
    expect(PRODUCT_CONTENT.en.hero.headline).not.toMatch(/kitchen for your restaurant, even offline/);
    const ar = PRODUCT_CONTENT.ar.faq.find((entry) => entry.q.includes('بلا إنترنت'));
    expect(ar?.a).toContain('شاشة المطبخ');
    const en = PRODUCT_CONTENT.en.faq.find((entry) => /internet|offline/i.test(entry.q));
    expect(en?.a).toMatch(/kitchen screen/i);
  });
});
