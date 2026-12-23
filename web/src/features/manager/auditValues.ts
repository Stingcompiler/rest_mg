/**
 * Before/after values in the activity log, in words.
 *
 * A cancelled delivery read "pending → cancelled" (user-experience review,
 * batch 12). Values the catalogue can name are named; anything else (a
 * display name, a price) is shown as it is.
 */
import type { MessageKey } from '@/i18n';
import type { DeliveryStatus } from '@/features/deliveries/api';

// Every status, by type: a status added later (as pickup was, batch 16) fails
// to compile here instead of reaching the log as a code.
const DELIVERY_STATUS: Record<DeliveryStatus, MessageKey> = {
  pending: 'deliveries.status.pending',
  confirmed: 'deliveries.status.confirmed',
  preparing: 'deliveries.status.preparing',
  out_for_delivery: 'deliveries.status.outForDelivery',
  delivered: 'deliveries.status.delivered',
  ready_for_pickup: 'deliveries.status.readyForPickup',
  collected: 'deliveries.status.collected',
  cancelled: 'deliveries.status.cancelled',
};

const VALUE_KEYS: Record<string, Record<string, MessageKey>> = {
  delivery_status: DELIVERY_STATUS,
  kitchen_status: {
    queued: 'kitchen.queued',
    preparing: 'kitchen.preparing',
    ready: 'kitchen.ready',
    served: 'kitchen.served',
  },
  role: {
    owner: 'role.owner',
    manager: 'role.manager',
    cashier: 'role.cashier',
    kitchen: 'role.kitchen',
  },
};

/** Lists an action carries that are not a before and an after. */
const NOT_CHANGES = new Set(['references', 'changed']);

/**
 * The [before, after] pairs among an entry's details. A reviewed transfer's
 * list of references read as one: "ft-9280108 → undefined" (batch 75).
 */
export function auditChanges(metadata: Record<string, unknown>): [string, [unknown, unknown]][] {
  return Object.entries(metadata).filter(
    (entry): entry is [string, [unknown, unknown]] =>
      Array.isArray(entry[1]) && entry[1].length === 2 && !NOT_CHANGES.has(entry[0]),
  );
}

/** Amounts, which the log stores in minor units. */
export const isAuditMoney = (field: string, value: unknown): value is string =>
  field.endsWith('_minor') && typeof value === 'string' && /^\d+$/.test(value);

export function auditValueKey(field: string, value: unknown): MessageKey | null {
  if (typeof value !== 'string') return null;
  return VALUE_KEYS[field]?.[value] ?? null;
}
