/**
 * Quantities of a material: «٢٫٥» kilos, not money and not whole numbers (batch 79).
 *
 * Kept as decimal text from the field to the server, so 0.1 never becomes 0.1000…01.
 */
import { westernDigits } from '@/lib/digits';

/** «٢٫٥», "2,5" or "2.5" as "2.5"; null when it is not an amount the server takes. */
export function parseQuantity(raw: string): string | null {
  const text = westernDigits(raw).trim().replace(/[٫,،]/g, '.');
  const match = /^(\d{0,7})(?:\.(\d{0,3}))?$/.exec(text);
  if (!match || (!match[1] && !match[2])) return null;
  return match[2] ? `${match[1] || '0'}.${match[2]}` : match[1];
}

/** In the digits of the page: "-2.5" as «−٢٫٥». */
export function showQuantity(qty: string, int: (value: number) => string): string {
  const [whole, fraction = ''] = qty.replace('-', '').split('.');
  const point = int(1) === '1' ? '.' : '٫';
  const digits = [...fraction].map((digit) => int(Number(digit))).join('');
  return `${qty.startsWith('-') ? '−' : ''}${int(Number(whole))}${digits ? point + digits : ''}`;
}
