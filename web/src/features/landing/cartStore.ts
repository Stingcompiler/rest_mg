/**
 * The customer's cart, kept across a reload (batch 14).
 *
 * It was held in memory only, so a reload or a stray back gesture emptied it.
 * Only ids and quantities are stored: on the way back the cart is rebuilt from
 * the menu as it is now, so a changed price is the new price and a dish that
 * has gone or sold out is dropped.
 */
import type { Choice } from '@/domain';
import { chosen, type WireOptions } from './choice';
import { readJson, removeKey, writeJson, type KeyValueStorage } from './browserStorage';

export interface StoredItem {
  id: string;
  name_ar: string;
  price_minor: string;
  image_url: string | null;
  is_available: boolean;
  options?: WireOptions;
  base_id?: string;
  choice?: Choice;
}

export interface StoredLine<T extends StoredItem = StoredItem> {
  item: T;
  qty: number;
}

const key = (slug: string) => `sp-cart:${slug}`;

export function saveCart(storage: KeyValueStorage, slug: string, lines: StoredLine[]): void {
  if (lines.length === 0) {
    removeKey(storage, key(slug));
    return;
  }
  writeJson(storage, key(slug), lines.map((line) => ({ id: line.item.base_id ?? line.item.id, qty: line.qty, ...(line.item.choice ? { choice: line.item.choice } : {}) })));
}

export function loadCart<T extends StoredItem>(storage: KeyValueStorage, slug: string, menu: T[]): StoredLine<T>[] {
  const saved = readJson<{ id?: unknown; qty?: unknown; choice?: Partial<Choice> }[]>(storage, key(slug));
  if (!Array.isArray(saved)) return [];
  const byId = new Map(menu.map((item) => [item.id, item]));
  return saved.flatMap((row) => {
    const dish = typeof row?.id === 'string' ? byId.get(row.id) : undefined;
    const qty = typeof row?.qty === 'number' ? Math.floor(row.qty) : 0;
    const item = dish && dish.is_available && qty > 0 ? asChosen(dish, row.choice) : null;
    return item ? [{ item, qty: Math.min(qty, 99) }] : [];
  });
}

/** The dish as it was chosen, or nothing when it no longer comes that way (batch 80). */
function asChosen<T extends StoredItem>(dish: T, choice: Partial<Choice> | undefined): T | null {
  if (!choice && !dish.options?.sizes?.length) return dish;
  try {
    return chosen(dish, { size: choice?.size ?? null, addons: Array.isArray(choice?.addons) ? choice.addons : [] });
  } catch {
    return null;
  }
}
