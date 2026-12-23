/**
 * Delivery orders — the fulfilment side of a public order.
 *
 * Reads the online orders the public site created and advances their
 * `delivery_status`. The financial record stays read-only; only that one
 * lifecycle field moves, through the server's transition guard. Shared by the
 * manager and the cashier (the server's IsOrderProcessor gates both).
 */
import { request } from '@/lib/http';
import type { Page } from '@/lib/paging';

export type DeliveryStatus =
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'out_for_delivery'
  | 'delivered'
  // Pickup from the restaurant (batch 16).
  | 'ready_for_pickup'
  | 'collected'
  | 'cancelled';

export interface DeliveryLine {
  id: string;
  item_id?: string | null;
  name_ar: string;
  name_en?: string;
  unit_price_minor: string;
  qty: number;
  line_total_minor: string;
}

export interface DeliveryOrder {
  id: string;
  number: string;
  type: string;
  status: string;
  channel: string;
  delivery_status: DeliveryStatus | '';
  /** The kitchen's own progress, shown read-only on the delivery board. */
  kitchen_status: string;
  /** When the kitchen last moved the ticket: how long a pickup has waited. */
  kitchen_updated_at?: string | null;
  total_minor: string;
  /** What is still to be collected; zero once a till has settled it. */
  amount_due_minor?: string;
  created_at: string;
  opened_at?: string;
  sent_at?: string | null;
  customer_name: string;
  customer_phone: string;
  customer_address: string;
  customer_area: string;
  customer_notes: string;
  /** Absent on an answer from before batch 76. */
  delivery_fee_minor?: string;
  /** What the customer chose on the page: a promise, not a payment. */
  payment_choice?: '' | 'cash' | 'transfer';
  driver_name?: string;
  lines: DeliveryLine[];
}

export interface DriverCash {
  drivers: { name: string; order_count: number; cash_minor: string; since: string | null }[];
  /** Everyone who took an order out lately, to tap instead of typing. */
  names: string[];
}

export const deliveriesApi = {
  drivers: () => request<DriverCash>('orders/drivers'),
  // A delivery-only view (owner/manager/cashier), never the full order list.
  list: (query: { limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.offset) params.set('offset', String(query.offset));
    const qs = params.toString();
    return request<Page<DeliveryOrder>>(`orders/deliveries${qs ? `?${qs}` : ''}`);
  },
  /** `reason` is required by the server when cancelling. */
  setStatus: (id: string, delivery_status: DeliveryStatus, extra: { reason?: string; driver_name?: string } = {}) =>
    request<DeliveryOrder>(`orders/${id}/delivery-status`, {
      method: 'POST',
      body: JSON.stringify({ delivery_status, ...extra }),
    }),
};
