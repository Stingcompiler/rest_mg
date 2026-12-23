/**
 * The manager's API surface, on the shared client.
 *
 * This is the online half of the app, and the opposite of `/pos` in every way:
 * it calls Django directly on the same origin (the monolith). Requests carry
 * `credentials: 'include'` so the httpOnly cookies ride along — the token itself
 * never touches JavaScript.
 *
 * Money stays a string of minor units across the wire, exactly as it is stored
 * and displayed; only the field names are snake_case here, matching Django.
 */

import type { CashMovementKind, PaymentMethod } from '@/domain';
import type { HoursRow } from '@/lib/hours';
import { ApiError, authApi, request, type StaffUser } from '@/lib/http';
import type { Page } from '@/lib/paging';

// Re-exported so manager code keeps importing from one place.
export { ApiError, authApi, request };
export type { Page };
export type ManagerUser = StaffUser;

/** Every paginated list takes the same two parameters. */
export interface PageQuery {
  limit?: number;
  offset?: number;
}

function withPaging(params: URLSearchParams, query: PageQuery = {}) {
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.offset) params.set('offset', String(query.offset));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

// --- reports ----------------------------------------------------------------

export interface RevenueReport {
  order_count: number;
  gross_minor: string;
  collected_minor: string;
  /** Still owed at the end of the period: credit given minus repayments, both up to then. */
  credit_outstanding_minor: string;
  /** Credit given on bills closed in the period. */
  credit_sales_minor: string;
  /** Repaid by customers during the period — received, but not a new sale. */
  settlements_minor: string;
  settlements_by_method: Record<string, string>;
  average_ticket_minor: string;
  by_method: Record<string, string>;
  by_type: Record<string, number>;
  /** The rest of the flow: money still owed, given away, or lost. */
  discount_minor: string;
  /** Inside the gross: charged for delivery, not for food (batch 76). */
  delivery_fees_minor?: string;
  /** Given back during the period; already off what was collected (batch 81). */
  refunds_minor?: string;
  refund_count?: number;
  by_type_minor: Record<string, string>;
  by_channel_minor: Record<string, string>;
  unpaid_order_count: number;
  unpaid_minor: string;
  pending_delivery_count: number;
  void_order_count: number;
  void_minor: string;
}

export interface OrderSummary {
  id: string;
  number: string;
  type: string;
  status: string;
  total_minor: string;
  amount_due_minor: string;
  closed_at: string | null;
  cashier_name: string;
}

export interface RefundRow {
  id: string;
  order_number: string;
  amount_minor: string;
  method: PaymentMethod;
  reference: string;
  reason: string;
  by_name: string;
  lines: { line_id: string; name_ar: string; qty: number }[];
  /** Had the manager's code; null when it needed none. */
  approved: boolean | null;
  taken_at: string;
}

/** The refund that needs the manager's code (batch 85). The code itself never comes back. */
export interface RefundRule {
  limit_minor: string | null;
  has_code: boolean;
}

/** What one dish sold in a period, before any discount on the bill (batch 78). */
export interface ItemSales {
  id: string | null;
  name_ar: string;
  qty: number;
  total_minor: string;
  /** After its cost as estimated today; null where no cost is given. */
  left_minor: string | null;
}

export const reportsApi = {
  revenue: (params?: { from?: string; to?: string }) => {
    const search = new URLSearchParams(params as Record<string, string>).toString();
    return request<RevenueReport>(`reports/revenue${search ? `?${search}` : ''}`);
  },
  items: (params: { from?: string; to?: string } = {}) => {
    const search = new URLSearchParams(params as Record<string, string>).toString();
    return request<{ items: ItemSales[] }>(`reports/items${search ? `?${search}` : ''}`);
  },
  refunds: (query: PageQuery = {}) => request<Page<RefundRow>>(`reports/refunds${withPaging(new URLSearchParams(), query)}`),
  refundRule: () => request<RefundRule>('reports/refunds/rule'),
  setRefundRule: (rule: { limit_minor: string | null; code?: string }) =>
    request<RefundRule>('reports/refunds/rule', { method: 'POST', body: JSON.stringify(rule) }),
  orders: (query: PageQuery = {}) =>
    request<Page<OrderSummary>>(`orders${withPaging(new URLSearchParams(), query)}`),
};

// --- main materials (batch 79) ------------------------------------------------

export type StockKind = 'received' | 'waste' | 'count';

/** Quantities are decimal text: "2.5". */
export interface Material {
  id: string;
  name: string;
  unit: string;
  cost_minor: string | null;
  last_count: { qty: string; at: string } | null;
  previous_count_at: string | null;
  /** Between the last two counts; below zero when something was not written down. */
  used: string | null;
  used_cost_minor: string | null;
  /** The last count, plus what came in and less what was thrown away since. */
  expected: string | null;
}

export interface StockEntry {
  id: string;
  material_id: string;
  kind: StockKind;
  qty: string;
  note?: string;
  taken_at: string;
}

export interface StockLine {
  id: string;
  kind: StockKind;
  qty: string;
  note: string;
  at: string;
  by: string;
  is_void: boolean;
  used: string | null;
}

export type MaterialBody = { name: string; unit: string; cost_minor: string | null };

export const stockApi = {
  list: () => request<{ materials: Material[] }>('stock'),
  create: (body: MaterialBody) => request<Material>('stock', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: Partial<MaterialBody>) =>
    request<Material>(`stock/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  retire: (id: string) => request<void>(`stock/${id}`, { method: 'DELETE' }),
  record: (entries: StockEntry[]) =>
    request<{ materials: Material[] }>('stock/entries', { method: 'POST', body: JSON.stringify({ entries }) }),
  strike: (id: string) => request<Material>(`stock/entries/${id}/void`, { method: 'POST' }),
  history: (id: string) => request<{ results: StockLine[] }>(`stock/${id}/history`),
};

// --- costs and margins ------------------------------------------------------

export interface CostRow {
  id: string;
  name_ar: string;
  category_ar: string;
  price_minor: string;
  cost_minor: string | null;
  cost_updated_at: string | null;
  /** Whole percent of the price left after the cost; null until a cost is given. */
  margin_percent: number | null;
  low: boolean;
}

export interface CostReport {
  min_margin_percent: number | null;
  low_count: number;
  without_cost: number;
  items: CostRow[];
}

export const costsApi = {
  list: () => request<CostReport>('catalog/costs'),
  set: (id: string, cost: string | null) =>
    request<CostRow>(`catalog/costs/${id}`, { method: 'POST', body: JSON.stringify({ cost_minor: cost }) }),
  limit: (percent: number | null) =>
    request<{ min_margin_percent: number | null }>('catalog/costs/limit', {
      method: 'POST',
      body: JSON.stringify({ min_margin_percent: percent }),
    }),
};

// --- transfers ----------------------------------------------------------------

export type TransferState = 'waiting' | 'received' | 'missing';
export type TransferFilter = TransferState | 'duplicate';

/** A bank or wallet transfer, on a bill or repaying a customer's account. */
export interface Transfer {
  id: string;
  kind: 'payment' | 'settlement';
  method: 'bank' | 'wallet';
  amount_minor: string;
  reference: string;
  taken_at: string;
  /** The cashier had not seen the money arrive. */
  unconfirmed: boolean;
  order_number: string;
  customer_name: string;
  taken_by: string;
  shift_name: string;
  /** The same reference is on another transfer, whenever that was. */
  duplicate: boolean;
  state: TransferState;
  reviewed_by: string;
  reviewed_at: string | null;
}

export interface TransferQuery extends PageQuery {
  state?: TransferFilter;
  shift?: string;
  from?: string;
  to?: string;
}

/** Counts and totals of the whole period, whichever state is being listed. */
export type TransferPage = Page<Transfer> & {
  summary: Record<`${TransferFilter}_count`, number> & Record<`${TransferFilter}_minor`, string>;
};

export interface ShiftSummary {
  id: string;
  name: string;
  cashier_name: string;
  opened_at: string;
  closed_at: string | null;
  opening_float_minor: string;
  expected_cash_minor: string;
  counted_cash_minor: string;
  variance_minor: string;
  variance_reason: string;
  /** Cash in and out of the drawer without a sale, oldest first (batch 74). */
  movements: ShiftMovement[];
}

export interface ShiftMovement {
  id: string;
  kind: CashMovementKind;
  amount_minor: string;
  note: string;
  taken_at: string;
  is_void: boolean;
}

export const transfersApi = {
  list: (query: TransferQuery = {}) => {
    const params = new URLSearchParams();
    if (query.state) params.set('state', query.state);
    if (query.shift) params.set('shift', query.shift);
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    return request<TransferPage>(`transfers${withPaging(params, query)}`);
  },
  review: (ids: string[], state: TransferState) =>
    request<{ reviewed: number }>('transfers/review', { method: 'POST', body: JSON.stringify({ ids, state }) }),
  shifts: (period: { from?: string; to?: string } = {}) =>
    request<ShiftSummary[]>(`shifts?${new URLSearchParams({ limit: '200', ...period })}`),
};

// --- restaurant profile -----------------------------------------------------

export interface RestaurantProfile {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string;
  description_ar: string;
  description_en: string;
  address_ar: string;
  address_en: string;
  phone: string;
  whatsapp: string;
  map_url: string;
  /** Opening hours; `days` since batch 23 (0 = Sunday … 6 = Saturday). */
  hours: HoursRow[];
  photos: unknown[];
  delivery_links: unknown[];
  /** Where the restaurant delivers, and for how much (batch 76). */
  delivery_areas: { name_ar: string; fee_minor: string }[];
  /** Offered by the till for an order eaten in (batch 82). */
  tables: string[];
  /** The account customers send a transfer to; shown on the page. */
  transfer_details: string;
  landing_page_enabled: boolean;
  /** Whether the published page takes delivery orders. Off by default. */
  online_ordering_enabled: boolean;
  prices_updated_at: string | null;
  /** Absolute, or null when the manager has not uploaded one yet. */
  logo_url: string | null;
  hero_image_url: string | null;
}

/** What to change in one branding request. Anything omitted is left alone. */
export interface BrandingChange {
  logo?: File;
  heroImage?: File;
  clearLogo?: boolean;
  clearHeroImage?: boolean;
}

export const profileApi = {
  list: () => request<RestaurantProfile[]>('profile'),
  update: (id: string, patch: Partial<RestaurantProfile>) =>
    request<RestaurantProfile>(`profile/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),
  /**
   * The landing page's logo and hero.
   *
   * Their own request, like a menu item's photo: one image can be replaced
   * without resubmitting the whole profile, and a slot can be emptied rather
   * than only overwritten.
   */
  branding: (id: string, change: BrandingChange) => {
    const form = new FormData();
    if (change.logo) form.append('logo', change.logo);
    if (change.heroImage) form.append('hero_image', change.heroImage);
    if (change.clearLogo) form.append('clear_logo', 'true');
    if (change.clearHeroImage) form.append('clear_hero_image', 'true');
    return request<RestaurantProfile>(`profile/${id}/branding`, { method: 'POST', body: form });
  },
};

// --- devices ----------------------------------------------------------------

export interface Device {
  id: string;
  label: string;
  branch_id: string;
  enrolled_at: string;
  revoked_at: string | null;
  last_seen_at: string | null;
  /** Present exactly once, in the response to enrolment. */
  token?: string;
}

export const devicesApi = {
  list: () => request<Device[]>('devices'),
  enrol: (label: string, branchId: string) =>
    request<Device>('devices', { method: 'POST', body: JSON.stringify({ label, branch_id: branchId }) }),
  revoke: (id: string) => request<Device>(`devices/${id}/revoke`, { method: 'POST' }),
};

// --- staff accounts ---------------------------------------------------------

export interface StaffAccount {
  id: string;
  username: string;
  display_name: string;
  role: 'manager' | 'cashier' | 'kitchen' | 'owner';
  is_active: boolean;
}

export interface NewStaffAccount {
  username: string;
  display_name: string;
  role: string;
  password: string;
}

/** Every field is optional: an edit sends only what changed. */
export interface StaffEdit {
  username?: string;
  display_name?: string;
  role?: string;
  is_active?: boolean;
  password?: string;
}

export const staffApi = {
  list: () => request<StaffAccount[]>('staff'),
  create: (body: NewStaffAccount) =>
    request<StaffAccount>('staff', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, patch: StaffEdit) =>
    request<StaffAccount>(`staff/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),
  deactivate: (id: string) => request<StaffAccount>(`staff/${id}`, { method: 'DELETE' }),
};

// --- activity log -----------------------------------------------------------

export type AuditAction =
  | 'staff.created'
  | 'staff.updated'
  | 'staff.deactivated'
  | 'staff.reactivated'
  | 'item.created'
  | 'item.updated'
  | 'item.retired'
  | 'item.image'
  | 'category.created'
  | 'category.updated'
  | 'category.deactivated'
  | 'price.bulk'
  | 'delivery.status'
  | 'transfer.reviewed'
  | 'customer.created'
  | 'customer.updated'
  | 'customer.retired'
  | 'customer.settled'
  | 'material.created'
  | 'material.updated'
  | 'material.retired'
  | 'material.struck'
  | 'profile.refunds'
  | 'profile.branding';

/** Who appears in the log — including people who have since left. */
export interface AuditActor {
  id: string;
  name: string;
}

export interface AuditQuery extends PageQuery {
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
}

export interface AuditEntry {
  id: number;
  action: AuditAction;
  actor_id: string | null;
  actor_name: string;
  target_id: string | null;
  target_label: string;
  /** Shape depends on the action: for an edit, { field: [before, after] }. */
  metadata: Record<string, unknown>;
  created_at: string;
}

export const auditApi = {
  list: (query: AuditQuery = {}) => {
    const params = new URLSearchParams();
    if (query.actor) params.set('actor', query.actor);
    if (query.action) params.set('action', query.action);
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    return request<Page<AuditEntry>>(`audit/log${withPaging(params, query)}`);
  },
  actors: () => request<AuditActor[]>('audit/log/actors'),
};

// --- customers and their accounts -------------------------------------------

export interface Customer {
  id: string;
  name: string;
  phone: string;
  note: string;
  is_active: boolean;
  /** Derived on the server: sold on credit, paid back, and the difference. */
  owed_minor: string;
  settled_minor: string;
  balance_minor: string;
  /** The most they may owe; null for no limit (batch 77). */
  credit_limit_minor: string | null;
  over_limit: boolean;
  /** On the list only: what they owe by how long they have owed it. */
  aging?: Aging;
  oldest_days?: number | null;
}

/** Debt by age: up to a week, a month, two months, and older. */
export type Aging = Record<'week' | 'month' | 'two_months' | 'older', string>;

export interface StatementLine {
  kind: 'charge' | 'settlement';
  id: string;
  at: string;
  amount_minor: string;
  order_number: string;
  method: string;
  reference: string;
}

/** A customer's ledger, paged like every other unbounded list. */
export type Statement = Page<StatementLine> & { customer: Customer };

export interface NewSettlement {
  amount_minor: string;
  method?: string;
  reference?: string;
  note?: string;
}

/**
 * The customers page, plus the branch-wide debt.
 *
 * `outstanding_minor` covers every customer the filter matched, not the ones on
 * this page — the screen shows it as a single headline figure, and summing the
 * visible rows would understate it by everything on page 2.
 */
export type CustomerPage = Page<Customer> & { outstanding_minor: string; aging: Aging };

export interface CustomerQuery extends PageQuery {
  q?: string;
  owing?: boolean;
  /** Only those with something unpaid for more than 30 days. */
  late?: boolean;
}

export const customersApi = {
  list: (params: CustomerQuery = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.owing) search.set('owing', 'true');
    if (params.late) search.set('late', 'true');
    return request<CustomerPage>(`customers${withPaging(search, params)}`);
  },
  create: (body: { name: string; phone?: string; note?: string }) =>
    request<Customer>('customers', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: Partial<{ name: string; phone: string; note: string; is_active: boolean; credit_limit_minor: string | null }>) =>
    request<Customer>(`customers/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  retire: (id: string) => request<Customer>(`customers/${id}`, { method: 'DELETE' }),
  statement: (id: string, query: PageQuery = {}) =>
    request<Statement>(`customers/${id}/statement${withPaging(new URLSearchParams(), query)}`),
  /** `attempt` is the Idempotency-Key: the same repayment sent again is recorded once (batch 43). */
  settle: (id: string, body: NewSettlement, attempt: string) =>
    request<Customer>(`customers/${id}/settle`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': attempt },
    }),
};
