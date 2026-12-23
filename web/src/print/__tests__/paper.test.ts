/** Paper from a real printer (batch 84): drawn, so any printer can print Arabic. */
import { describe, expect, it } from 'vitest';

import type { PrintDocument } from '../document';
import { layout, rasterBytes } from '../raster';

const doc = (blocks: PrintDocument['blocks']): PrintDocument => ({ width: 48, dir: 'rtl', blocks });
// Ten dots a letter, whatever the size.
const measure = (text: string) => text.length * 10;

describe('the layout', () => {
  it('puts a row’s name and amount on one line, each at its own edge', () => {
    const { marks } = layout(doc([{ kind: 'row', primary: 'كباب', secondary: '25' }]), 200, measure);
    expect(marks).toMatchObject([
      { text: 'كباب', x: 200, align: 'right' },
      { text: '25', x: 0, align: 'left' },
    ]);
    expect(marks[0]).toHaveProperty('y', (marks[1] as { y: number }).y);
  });
  it('wraps a long name instead of running into the amount or off the paper', () => {
    const { marks } = layout(doc([{ kind: 'row', primary: 'شاورما لحم حجم كبير', secondary: '14000' }]), 200, measure);
    const names = marks.filter((mark) => 'text' in mark && mark.align === 'right') as { text: string }[];
    expect(names.length).toBeGreaterThan(1);
    expect(names.map((mark) => mark.text).join(' ')).toBe('شاورما لحم حجم كبير');
    for (const mark of names) expect(measure(mark.text)).toBeLessThanOrEqual(200 - 50);
  });
  it('breaks a word longer than the paper', () => {
    const { marks } = layout(doc([{ kind: 'text', text: 'x'.repeat(45) }]), 200, measure);
    expect(marks.map((mark) => ('text' in mark ? mark.text.length : 0))).toEqual([20, 20, 5]);
  });
});

describe('the dots', () => {
  it('sends an image in bands, eight dots a byte, dark as one', () => {
    // 16 wide, 3 high: the first row black, the others white.
    const pixels = new Uint8ClampedArray(16 * 3 * 4).fill(255);
    for (let at = 0; at < 16 * 4; at += 1) if (at % 4 !== 3) pixels[at] = 0;
    expect([...rasterBytes(pixels, 16, 3, 2)]).toEqual([
      0x1d, 0x76, 0x30, 0, 2, 0, 2, 0, 0xff, 0xff, 0, 0,
      0x1d, 0x76, 0x30, 0, 2, 0, 1, 0, 0, 0,
    ]);
  });
});
