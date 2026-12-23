import { request } from '@/lib/http';

/** What the kitchen is shown: food and timing, never money. */
export interface KitchenTicketLine {
  id: string;
  name_ar: string;
  name_en: string;
  qty: number;
  modifiers_text: string;
}

export type KitchenStatus = 'queued' | 'preparing' | 'ready' | 'served';

export interface KitchenTicket {
  id: string;
  number: string;
  type: string;
  status: string;
  kitchen_status: KitchenStatus;
  table_id: string | null;
  table_name?: string;
  cashier_name: string;
  sent_at: string;
  /** The till printed this ticket while the line was down. */
  kitchen_printed_at?: string | null;
  lines: KitchenTicketLine[];
}

export const kitchenApi = {
  /** The oldest tickets on the pass (at most 100) and how many there are in all. */
  tickets: () => request<{ tickets: KitchenTicket[]; total?: number }>('kitchen/tickets'),
  setStatus: (id: string, kitchen_status: KitchenStatus) =>
    request<KitchenTicket>(`kitchen/tickets/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ kitchen_status }),
    }),
};
