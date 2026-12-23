'use client';

/**
 * Delivery orders — where a manager or cashier processes what customers ordered
 * from the public site.
 *
 * Each card carries the customer's own details (name, phone, address, notes) and
 * the order's items, and advances the fulfilment one step at a time. The steps
 * offered here are only the ones front-of-house can actually vouch for —
 * pending → confirmed → out for delivery → delivered, plus cancel while the
 * order is live. **Preparation is not among them**: "preparing" is the kitchen
 * reporting that it started cooking, so it arrives on its own and is shown here
 * as a read-only badge.
 *
 * Taking the money happens at the till (decision D2): once the floor has
 * confirmed an order, "collect at the till" hands the till a copy and opens its
 * payment screen, so the cash or transfer lands in the shift like any bill. An
 * order delivered but not yet paid stays among the live ones until it is.
 *
 * Arabic-first, RTL, Mobile-first.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BellRing, Banknote, Bike, Clock, Landmark, MapPin, Phone, StickyNote, Truck, X } from 'lucide-react';

import { BrandMark, Button, ConfirmDialog, CountBadge, EmptyState, ErrorState, IconButton, LoadingList, Pager, SettingsMenu, StatusChip } from '@/components';
import { describeError } from '@/lib/describeError';
import { formatTime, useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { ApiError, homeForRole } from '@/lib/http';
import { pageWindow } from '@/lib/paging';
import { AlertBell } from '@/features/alerts/AlertBell';
import { useArrivalAlert } from '@/features/alerts/useArrivalAlert';
import { ARRIVAL_KEYS } from '@/features/alerts/memory';
import { orderRepository, shiftRepository } from '@/db';
import { useDeliveries, useSetDeliveryStatus } from './hooks';
import { isOverdue, isPickup, nextStep, waitingOnKitchen } from './fulfilment';
import { DriverCash, DriverDialog } from './DriverDialog';
import { canCollect, collectableRecord } from './collect';
import type { DeliveryOrder, DeliveryStatus } from './api';

// The refusals this screen can actually receive, each with a sentence in the
// reader's language. Server error codes are an open set, so anything not listed
// is reported generically rather than leaking "error.some_code" onto the card.
const REFUSAL_KEY = {
  kitchen_not_ready: 'error.kitchen_not_ready',
  kitchen_owned_status: 'error.kitchen_owned_status',
  invalid_transition: 'error.invalid_transition',
  paid_order_cancel: 'error.paid_order_cancel',
  reason_required: 'error.reason_required',
} as const;

const STATUS_KEY = {
  pending: 'deliveries.status.pending',
  confirmed: 'deliveries.status.confirmed',
  preparing: 'deliveries.status.preparing',
  out_for_delivery: 'deliveries.status.outForDelivery',
  delivered: 'deliveries.status.delivered',
  ready_for_pickup: 'deliveries.status.readyForPickup',
  collected: 'deliveries.status.collected',
  cancelled: 'deliveries.status.cancelled',
} as const;

// The kitchen's own vocabulary, for the read-only badge.
const KITCHEN_KEY: Record<string, 'kitchen.queued' | 'kitchen.preparing' | 'kitchen.ready' | 'kitchen.served'> = {
  queued: 'kitchen.queued',
  preparing: 'kitchen.preparing',
  ready: 'kitchen.ready',
  served: 'kitchen.served',
};

const TONE: Record<DeliveryStatus, 'neutral' | 'warning' | 'success' | 'danger'> = {
  pending: 'warning',
  confirmed: 'neutral',
  preparing: 'neutral',
  out_for_delivery: 'warning',
  delivered: 'success',
  ready_for_pickup: 'warning',
  collected: 'success',
  cancelled: 'danger',
};

/** A screenful of delivery cards; the rest are one click away. */
const PAGE_SIZE = 20;

export function DeliveriesScreen() {
  const i18n = useI18n();
  const auth = useAuth();
  // The queue is worked from the top; older orders stay reachable by paging
  // rather than being cut off at a fixed ceiling.
  const [offset, setOffset] = useState(0);
  const deliveries = useDeliveries({ limit: PAGE_SIZE, offset });

  const goHome = () => window.location.assign(homeForRole(auth.user?.role ?? 'cashier'));
  const orders = deliveries.data?.results ?? [];
  const win = pageWindow(deliveries.data?.total ?? 0, PAGE_SIZE, offset);
  // Active orders first, each group newest first. Delivered is not done while
  // the money is still to be collected — it stays in front of the reader.
  const isDone = (o: DeliveryOrder) =>
    o.delivery_status === 'cancelled' ||
    ((o.delivery_status === 'delivered' || o.delivery_status === 'collected') && !canCollect(o));
  const active = orders.filter((o) => !isDone(o));
  const done = orders.filter(isDone);

  // Split the live orders by whose turn it is. Both halves stay visible — front
  // of house still answers the phone about an order that is cooking — but the
  // ones actually waiting on this person come first and are not buried among
  // the ones there is nothing to do about yet.
  const mine = active.filter((o) => !waitingOnKitchen(o));
  const theirs = active.filter((o) => waitingOnKitchen(o));

  // A customer's order lands here without anyone asking for it, so the screen
  // has to speak up. Only orders still awaiting confirmation count as news —
  // one already out with a rider is not something to be called to.
  const alert = useArrivalAlert({
    ids: orders.filter((o) => o.delivery_status === 'pending').map((o) => o.id),
    storageKey: ARRIVAL_KEYS.deliveries,
    ready: !deliveries.isLoading && !deliveries.isError,
    noticeTitle: i18n.t('alerts.newDeliveryTitle'),
    noticeBody: (count) => i18n.plural('alerts.newDeliveryBody', count),
  });

  return (
    <div className="flex h-dvh flex-col bg-bg text-text" dir={i18n.dir}>
      <header className="flex h-header flex-none items-center justify-between gap-12 border-b border-line bg-surface px-16 sm:px-20">
        <div className="flex min-w-0 items-center gap-12">
          <IconButton variant="quiet" label={i18n.t('catalog.back')} onClick={goHome}>
            <ArrowRight size={22} className="rtl:rotate-180" />
          </IconButton>
          <span className="hidden border-e border-line pe-12 sm:flex"><BrandMark inline /></span>
          <h1 className="flex items-center gap-10 truncate text-ar-lg font-semibold sm:text-ar-xl">
            <Truck size={22} className="flex-none text-accent" />
            {i18n.t('deliveries.title')}
          </h1>
        </div>
        <div className="flex items-center gap-8">
          <AlertBell muted={alert.muted} onMutedChange={alert.setMuted} />
          <SettingsMenu />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto p-16">
        {deliveries.isLoading ? (
          <LoadingList rows={4} rowClassName="h-item-card" />
        ) : deliveries.isError ? (
          <ErrorState
                title={i18n.t('common.loadFailed')}
                detail={i18n.t(describeError(deliveries.error))}
                onRetry={() => void deliveries.refetch()}
                retryLabel={i18n.t('common.retry')}
              />
        ) : orders.length === 0 ? (
          <EmptyState title={i18n.t('deliveries.empty')} icon={<Truck size={30} />} />
        ) : (
          <div className="mx-auto flex max-w-5xl flex-col gap-16">
            {alert.unseen > 0 ? (
              <button
                type="button"
                onClick={alert.acknowledge}
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-12 rounded-lg border border-accent bg-accent-tint px-14 py-12 text-ar-base"
              >
                <span className="flex items-center gap-8">
                  <BellRing size={18} className="text-accent" />
                  {i18n.plural('alerts.newBanner', alert.unseen)}
                </span>
                <span className="text-ar-sm text-text-muted">{i18n.t('alerts.dismiss')}</span>
              </button>
            ) : null}

            <DriverCash />

            {mine.length ? (
              <section className="flex flex-col gap-10">
                {/* The count as a badge: «· ٢» read as «٢٠», the dot beside an
                    Arabic-Indic digit looking like its zero (batch 31). */}
                <h2 className="flex items-center gap-8 text-ar-md font-medium">
                  {i18n.t('deliveries.yourTurn')} <CountBadge count={i18n.int(mine.length)} />
                </h2>
                <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
                  {mine.map((order) => (
                    <OrderCard key={order.id} order={order} />
                  ))}
                </div>
              </section>
            ) : null}

            {theirs.length ? (
              <section className="flex flex-col gap-10">
                <h2 className="flex items-center gap-8 text-ar-md font-medium text-text-muted">
                  {i18n.t('deliveries.withKitchen')} <CountBadge count={i18n.int(theirs.length)} />
                </h2>
                <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
                  {theirs.map((order) => (
                    <OrderCard key={order.id} order={order} />
                  ))}
                </div>
              </section>
            ) : null}
            {done.length ? (
              <details className="rounded-lg border border-line bg-surface">
                <summary className="cursor-pointer px-16 py-12 text-ar-base font-medium text-text-muted">
                  {i18n.t('deliveries.completed', { count: i18n.int(done.length) })}
                </summary>
                <div className="grid grid-cols-1 gap-14 p-14 pt-0 lg:grid-cols-2">
                  {done.map((order) => (
                    <OrderCard key={order.id} order={order} />
                  ))}
                </div>
              </details>
            ) : null}
            <Pager window={win} onOffset={setOffset} busy={deliveries.isFetching} />
          </div>
        )}
      </main>
    </div>
  );
}

function OrderCard({ order }: { order: DeliveryOrder }) {
  const i18n = useI18n();
  const auth = useAuth();
  const router = useRouter();
  const setStatus = useSetDeliveryStatus();
  const [collecting, setCollecting] = useState(false);
  const [collectFailed, setCollectFailed] = useState(false);
  // Cancelling a customer's order took one tap and recorded no reason; a
  // mis-tap dropped the order for good (user-experience review, batch 11).
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [choosingDriver, setChoosingDriver] = useState(false);

  // Hand the till a copy of the order and open its payment screen there.
  const collect = async () => {
    setCollecting(true);
    setCollectFailed(false);
    try {
      const shift = await shiftRepository.activeShift();
      await orderRepository.adopt(
        collectableRecord(order, {
          shiftRef: shift?.id ?? null,
          cashierId: auth.user?.id ?? null,
          cashierName: auth.user?.display_name ?? '',
        }),
      );
      router.push(`/pos/payment/?order=${order.id}`);
    } catch (error) {
      console.error('[deliveries] collect', error);
      setCollectFailed(true);
      setCollecting(false);
    }
  };
  // Money and counts follow the viewer's numeral setting like everywhere else;
  // this screen used to force Arabic-Indic and ignore the toggle.
  const money = (minor: string) => i18n.money(BigInt(minor));
  const ds = (order.delivery_status || 'pending') as DeliveryStatus;
  const next = nextStep(order);
  const terminal = ds === 'delivered' || ds === 'collected' || ds === 'cancelled';
  // Pickup (batch 16): no address to show, and an hour at the counter is flagged.
  const pickup = isPickup(order);
  const overdue = isOverdue(order);
  // The only step that waits on somebody else.
  const waiting = waitingOnKitchen(order);
  const refusal = !setStatus.error
    ? null
    : i18n.t(
        (setStatus.error instanceof ApiError
          ? (REFUSAL_KEY[setStatus.error.code as keyof typeof REFUSAL_KEY] ?? 'error.unknown')
          : 'error.unknown') as Parameters<typeof i18n.t>[0],
      );

  return (
    <article className="flex flex-col gap-12 rounded-lg border border-line bg-surface p-16">
      <div className="flex items-center justify-between gap-8">
        <span className="numeric text-num-lg font-semibold" dir="ltr">#{order.number}</span>
        <div className="flex items-center gap-6">
          {/* What the kitchen reports, shown but never editable here. */}
          {/* Not before confirmation: the kitchen has not got the order, and
              «المطبخ: بالانتظار» beside «قيد الانتظار» read as two waits (batch 31). */}
          {order.kitchen_status && !terminal && ds !== 'pending' ? (
            <span className="rounded-full bg-surface-2 px-8 py-2 text-ar-xs text-text-muted">
              {i18n.t('deliveries.kitchen')}: {i18n.t(KITCHEN_KEY[order.kitchen_status] ?? 'deliveries.kitchen')}
            </span>
          ) : null}
          {order.status === 'closed' ? <StatusChip label={i18n.t('deliveries.paid')} tone="success" /> : null}
          {/* Only a pickup is named: on a page of deliveries «توصيل» said nothing (batch 55). */}
          {pickup ? <StatusChip label={i18n.t('deliveries.kind.pickup')} tone="neutral" /> : null}
          <StatusChip label={i18n.t(STATUS_KEY[ds])} tone={TONE[ds]} dot />
        </div>
      </div>

      {/* Customer details — the point of a delivery order — as an open section
          under a rule, not a tinted box inside the card (batch 55). */}
      <div className="flex flex-col gap-6 border-t border-line pt-12 text-ar-sm">
        <span className="text-ar-base font-semibold">{order.customer_name}</span>
        <a href={`tel:${order.customer_phone}`} className="flex min-h-control-stepper items-center gap-6 text-accent">
          <Phone size={14} />
          <span className="numeric" dir="ltr">{order.customer_phone}</span>
        </a>
        {pickup ? null : (
          <span className="flex items-start gap-6 text-text-muted">
            <MapPin size={14} className="mt-2 flex-none" />
            <span>
              {order.customer_address}
              {order.customer_area ? ` · ${order.customer_area}` : ''}
            </span>
          </span>
        )}
        {order.driver_name ? (
          <span className="flex items-center gap-6 text-text-muted">
            <Bike size={14} className="flex-none" />
            {i18n.t('deliveries.driver.with', { name: order.driver_name })}
          </span>
        ) : null}
        {order.payment_choice === 'transfer' && canCollect(order) ? (
          <span className="flex items-center gap-6 font-medium text-credit">
            <Landmark size={14} className="flex-none" />
            {i18n.t('deliveries.willTransfer')}
          </span>
        ) : null}
        {overdue ? (
          <span role="status" className="flex items-center gap-6 font-semibold text-danger">
            <Clock size={14} />
            {i18n.t('deliveries.overdue')}
          </span>
        ) : null}
        {order.customer_notes ? (
          <span className="flex items-start gap-6 text-warning">
            <StickyNote size={14} className="mt-2 flex-none" />
            {order.customer_notes}
          </span>
        ) : null}
      </div>

      {/* Items */}
      <ul className="flex flex-col gap-4 border-t border-line pt-12 text-ar-base">
        {order.lines.map((line) => (
          <li key={line.id} className="flex justify-between">
            <span>
              <span className="numeric">{i18n.int(line.qty)}</span> × {line.name_ar}
            </span>
            <span className="numeric text-text-muted">{money(line.line_total_minor)}</span>
          </li>
        ))}
        {BigInt(order.delivery_fee_minor ?? '0') > 0n ? (
          <li className="flex justify-between text-text-muted">
            <span>{i18n.t('pos.fee.label')}</span>
            <span className="numeric">{money(order.delivery_fee_minor!)}</span>
          </li>
        ) : null}
      </ul>

      <div className="flex items-center justify-between border-t border-line pt-10">
        <span className="text-ar-sm text-text-muted">
          <span className="numeric" dir="ltr">{formatTime(new Date(order.created_at))}</span>
        </span>
        <span className="numeric text-num-base font-semibold text-accent">{money(order.total_minor)}</span>
      </div>

      {canCollect(order) ? (
        <Button variant={terminal ? 'primary' : 'secondary'} onClick={() => void collect()} disabled={collecting}>
          <span className="flex items-center gap-6">
            <Banknote size={16} />
            {i18n.t('deliveries.collect')}
          </span>
        </Button>
      ) : null}

      {!terminal ? (
        <div className="flex flex-wrap items-center gap-8">
          {next && !waiting ? (
            <Button
              variant="primary"
              onClick={() =>
                next === 'out_for_delivery' ? setChoosingDriver(true) : setStatus.mutate({ id: order.id, status: next })
              }
              disabled={setStatus.isPending}
            >
              {i18n.t(`deliveries.advance.${next}` as never)}
            </Button>
          ) : null}
          {waiting ? (
            /* Not an error and not a disabled button — simply not this role's
               turn, said plainly so nobody stands there clicking. */
            <span className="flex items-center gap-6 text-ar-sm text-text-muted">
              <Clock size={16} />
              {i18n.t(pickup ? 'deliveries.awaitingKitchenPickup' : 'deliveries.awaitingKitchen')}
            </span>
          ) : null}
          <Button variant="quietDanger" onClick={() => setConfirmingCancel(true)} disabled={setStatus.isPending}>
            <span className="flex items-center gap-6">
              <X size={16} />
              {i18n.t('deliveries.cancel')}
            </span>
          </Button>
          {refusal && !confirmingCancel && !choosingDriver ? (
            <span role="status" aria-live="polite" className="w-full text-ar-sm text-danger">
              {refusal}
            </span>
          ) : null}
          {collectFailed ? (
            <span role="alert" className="w-full text-ar-sm text-danger">
              {i18n.t('deliveries.collectFailed')}
            </span>
          ) : null}
          {choosingDriver ? (
            <DriverDialog
              number={order.number}
              pending={setStatus.isPending}
              error={refusal}
              onClose={() => {
                setChoosingDriver(false);
                setStatus.reset();
              }}
              onConfirm={(driver) =>
                setStatus.mutate(
                  { id: order.id, status: 'out_for_delivery', driver },
                  { onSuccess: () => setChoosingDriver(false) },
                )
              }
            />
          ) : null}
          <ConfirmDialog
            open={confirmingCancel}
            title={i18n.t('deliveries.cancelTitle', { number: order.number })}
            body={i18n.t('deliveries.cancelBody')}
            confirmLabel={i18n.t('deliveries.cancel')}
            cancelLabel={i18n.t('common.back')}
            reasons={[
              ...(pickup ? [i18n.t('deliveries.reason.noShow')] : []),
              i18n.t('deliveries.reason.noAnswer'),
              i18n.t('deliveries.reason.customerCancelled'),
              i18n.t('deliveries.reason.outOfArea'),
              i18n.t('deliveries.reason.unavailable'),
            ]}
            otherReason={{ label: i18n.t('pos.void.otherReason'), placeholder: i18n.t('pos.void.otherPlaceholder') }}
            pending={setStatus.isPending}
            error={confirmingCancel ? refusal : null}
            onCancel={() => {
              setConfirmingCancel(false);
              setStatus.reset();
            }}
            onConfirm={(reason) =>
              setStatus.mutate(
                { id: order.id, status: 'cancelled', reason },
                { onSuccess: () => setConfirmingCancel(false) },
              )
            }
          />
        </div>
      ) : null}
    </article>
  );
}
