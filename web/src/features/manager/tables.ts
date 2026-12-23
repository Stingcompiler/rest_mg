/**
 * The restaurant's tables, typed in one line (batch 82): «1-12، العائلات».
 * Most number their tables, so a range saves twelve fields; the rest have names.
 */
import { westernDigits } from '@/lib/digits';

/** What the server keeps. */
const MOST = 100;
const NAME_LENGTH = 20;

export function parseTables(raw: string): string[] {
  const names = westernDigits(raw)
    .split(/[,،\n]/)
    .flatMap((part) => {
      const name = part.trim();
      const range = /^(\d{1,3})\s*[-–]\s*(\d{1,3})$/.exec(name);
      const [first, last] = range ? [Number(range[1]), Number(range[2])] : [1, 0];
      if (first > last) return name ? [name.slice(0, NAME_LENGTH)] : [];
      return Array.from({ length: Math.min(last - first + 1, MOST) }, (_, index) => String(first + index));
    });
  return [...new Set(names)].slice(0, MOST);
}

/** The same line back, with three numbers in a row or more as a range. */
export function showTables(tables: readonly string[]): string {
  const parts: string[] = [];
  for (let at = 0; at < tables.length; ) {
    let end = at;
    while (/^\d+$/.test(tables[at]) && tables[end + 1] === String(Number(tables[end]) + 1)) end += 1;
    if (end - at >= 2) {
      parts.push(`${tables[at]}-${tables[end]}`);
      at = end + 1;
    } else {
      parts.push(tables[at]);
      at += 1;
    }
  }
  return parts.join('، ');
}
