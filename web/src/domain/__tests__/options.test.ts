/** Sizes and add-ons with a price (batch 80). The server shares these cases. */
import { describe, expect, it } from 'vitest';

import { MenuItem, hasOptions, withChoice, type MenuOptions } from '..';

const options: MenuOptions = {
  sizes: [{ nameAr: 'وسط', extraMinor: 0n }, { nameAr: 'كبير', extraMinor: 2_000n }],
  addons: [{ nameAr: 'جبنة', extraMinor: 500n }, { nameAr: 'بطاطس', extraMinor: 1_000n }],
};
const dish = { nameAr: 'شاورما لحم', priceMinor: 5_000n };
const item = (own?: MenuOptions) =>
  MenuItem.fromSnapshot({ id: 'i', categoryId: 'c', nameAr: dish.nameAr, nameEn: 'Shawarma', descriptionAr: '', descriptionEn: '', priceMinor: 5_000n, isAvailable: true, isActive: true, options: own });

describe('a choice', () => {
  it('goes into the name and the price, add-ons in the order of the menu', () => {
    expect(withChoice(dish, options, { size: 'كبير', addons: ['بطاطس', 'جبنة'] })).toEqual({ nameAr: 'شاورما لحم (كبير، جبنة، بطاطس)', priceMinor: 8_500n });
    expect(withChoice(dish, options, { size: 'وسط', addons: [] })).toEqual({ nameAr: 'شاورما لحم (وسط)', priceMinor: 5_000n });
    expect(withChoice(dish, { sizes: [], addons: options.addons }, { size: null, addons: [] })).toEqual(dish);
  });
  it('needs a size when there are sizes, and one that exists', () => {
    expect(() => withChoice(dish, options, { size: null, addons: [] })).toThrow(expect.objectContaining({ code: 'option_required' }));
    expect(() => withChoice(dish, options, { size: 'عملاق', addons: [] })).toThrow(expect.objectContaining({ code: 'option_unavailable' }));
    expect(() => withChoice(dish, options, { size: 'كبير', addons: ['كافيار'] })).toThrow(expect.objectContaining({ code: 'option_unavailable' }));
  });
  it('keeps to the length the server stores', () => {
    expect(withChoice({ nameAr: 'ش'.repeat(158), priceMinor: 1n }, options, { size: 'كبير', addons: [] }).nameAr).toHaveLength(160);
  });
});

describe('a dish with options', () => {
  it('is rung up as chosen, and the bill keeps it after the menu changes', () => {
    const shawarma = item(options);
    const line = shawarma.toLine(1, '', { size: 'كبير', addons: ['جبنة'] });
    shawarma.raisePrice(20, 100n);
    expect([line.nameAr, line.unitPriceMinor]).toEqual(['شاورما لحم (كبير، جبنة)', 7_500n]);
  });
  it('raises its options with its price', () => {
    const shawarma = item(options);
    shawarma.raisePrice(20, 100n);
    const after = shawarma.toSnapshot();
    expect(after.priceMinor).toBe(6_000n);
    expect([...after.options!.sizes, ...after.options!.addons].map((row) => row.extraMinor)).toEqual([0n, 2_400n, 600n, 1_200n]);
  });
  it('is asked about only when it has some', () => {
    expect([hasOptions(item(options).options), hasOptions(item().options)]).toEqual([true, false]);
  });
});
