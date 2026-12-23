'use client';

/**
 * Order entry. Rail · item area · cart panel, exactly the v2 geometry.
 *
 * Everything on screen is read from the in-memory domain entities the provider
 * holds; nothing is fetched, and every tap mutates an entity and repaints before
 * the background write to IndexedDB has even resolved.
 *
 * Two geometries, one screen. On a tablet at the till (md and up) the cart is a
 * fixed panel on the end edge, always in view. On a phone there is no room for
 * three columns, so the cart collapses to a **summary bar** above the bottom
 * nav — item count and total, with the two things a cashier reaches for, send
 * and pay — and expands to a **full sheet** for line-by-line work. The bar keeps
 * the running total visible the whole time, which is the one thing the cashier
 * must never lose on a small screen.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Wallet, Search, ShoppingCart, X } from 'lucide-react';

import {
  AppHeader,
  Button,
  CartAction,
  CartActionBar,
  CartLine,
  CartTabs,
  CategoryTab,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconButton,
  KeyHint,
  LoadingList,
  MenuItemCard,
  Numeric,
  QtyStepper,
  SearchField,
  SegmentedControl,
  SettingsMenu,
  StatusChip,
  TextField,
  Toast,
  TotalsBlock,
} from '@/components';
import { useModalDialog } from '@/lib/useModalDialog';
import { formatTime, useI18n } from '@/i18n';
import { getPrintService } from '@/print';
import { DomainError, type MenuItem, type OrderType } from '@/domain';
import { takeFlash } from '@/lib/flash';
import { KitchenHandoffBanner, KitchenPaperDialog } from './KitchenHandoffBanner';
import { PrinterStuckBanner, PrintersDialog } from './PrintersDialog';
import { OpeningFloatDialog } from './OpeningFloatDialog';
import { DeliveryFeeDialog } from './DeliveryFeeDialog';
import { TableDialog } from './TableDialog';
import { OptionsDialog } from '@/features/catalog/OptionsDialog';
import { usePos } from './PosProvider';
import { PosRail } from './PosRail';
import { focusSearch, useShortcuts } from './useShortcuts';

export function OrderEntryScreen() {
  const pos = usePos();
  const i18n = useI18n();
  const router = useRouter();
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [cartOpen, setCartOpen] = useState(false); // the mobile cart sheet

  const currentCategoryId = activeCategoryId ?? pos.categories[0]?.id ?? null;

  const visibleItems = useMemo(() => {
    const term = query.trim();
    if (term) {
      return pos.categories.flatMap((category) =>
        category.items.filter((item) => item.toSnapshot().nameAr.includes(term)),
      );
    }
    return pos.categories.find((category) => category.id === currentCategoryId)?.items ?? [];
  }, [pos.categories, currentCategoryId, query]);

  const order = pos.activeOrder;
  const orderSnapshot = order?.toSnapshot();
  const liveLines = orderSnapshot?.lines.filter((line) => !line.isVoid) ?? [];
  const hasLines = liveLines.length > 0;
  const [discountOpen, setDiscountOpen] = useState(false);
  // The dish whose size or add-ons are being asked for (batch 80).
  const [choosing, setChoosing] = useState<MenuItem | null>(null);
  const [feeOpen, setFeeOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [printersOpen, setPrintersOpen] = useState(false);
  // A line the kitchen has, waiting for the reason it is being taken off.
  const [voiding, setVoiding] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // "Bill closed", carried over from the payment screen that just closed it.
  useEffect(() => {
    const message = takeFlash();
    if (message) setToast(message);
  }, []);

  // The send button says where the order stands: not sent, sent with changes
  // since, or already in the kitchen. It used to look the same after a send,
  // so a second tap printed the whole ticket again.
  const kitchenChanges = order?.kitchenChanges().length ?? 0;
  const sentBefore = Boolean(orderSnapshot?.sentAt);
  const sendLabel = !sentBefore
    ? i18n.t('pos.cart.sendToKitchen')
    : kitchenChanges > 0
      ? i18n.t('pos.cart.sendChanges')
      : pos.kitchenUnreached.some((row) => row.orderId === order?.id)
        ? i18n.t('pos.cart.notInKitchen')
        : i18n.t('pos.cart.inKitchen');
  const send = () => {
    const sent = pos.sendToKitchen();
    if (!sent) return;
    setCartOpen(false);
    // Offline nothing has gone anywhere yet; the banner takes it from here.
    // A printer in the kitchen has it on paper; if not, the banner says so.
    if (!pos.online && !pos.printers.kitchen) setToast(i18n.t('pos.cart.savedNotSent'));
    else setToast(i18n.t(sent.amendment ? 'pos.cart.sentChangesToast' : 'pos.cart.sentToast'));
  };
  // The keys of a till with a keyboard (batch 64): each does only what its
  // button does, and only when that button is available.
  useShortcuts({
    F2: focusSearch,
    F3: () => {
      if (hasLines && kitchenChanges > 0) send();
    },
    F6: () => {
      if (hasLines) setDiscountOpen(true);
    },
    F7: () => {
      if (hasLines) setNoteOpen(true);
    },
    F8: () => {
      if (hasLines) pos.parkActive();
    },
    F9: () => router.push('/pos/orders'),
    Enter: () => {
      if (hasLines) router.push('/pos/payment');
    },
  });
  const orderTypes: { value: OrderType; label: string }[] = [
    { value: 'dine_in', label: i18n.t('pos.orderType.dineIn') },
    { value: 'takeaway', label: i18n.t('pos.orderType.takeaway') },
    { value: 'delivery', label: i18n.t('pos.orderType.delivery') },
  ];

  const cartTabs = pos.cart.list().map((cartOrder) => ({
    id: cartOrder.id,
    // Whoever carries the plate thinks of the table, not of the bill's number.
    label: cartOrder.tableName ? i18n.t('pos.table.named', { name: cartOrder.tableName }) : cartOrder.toSnapshot().number,
    total: i18n.money(cartOrder.total()),
  }));


  // The cart's contents, shared verbatim by the desktop panel and the mobile
  // sheet — one source of truth so the two geometries never drift apart.
  const cartContents = (
    <>
      <div className="flex-none p-14 pb-0">
        <CartTabs
          tabs={cartTabs}
          activeId={order?.id ?? ''}
          onSelect={pos.switchCart}
          onAdd={() => void pos.newCart()}
          addLabel={i18n.t('pos.cart.newOrder')}
        />
      </div>

      {order ? (
        /* Every bill used to go down as dine-in; the kitchen and the reports
           need to know a takeaway from a table. */
        <div className="flex-none px-14 pt-10">
          <SegmentedControl
            options={orderTypes}
            value={order.type}
            onChange={pos.setOrderType}
            ariaLabel={i18n.t('pos.orderType.label')}
          />
          {order.type === 'dine_in' && (pos.tables.length > 0 || order.tableName) ? (
            <button
              type="button"
              onClick={() => setTableOpen(true)}
              className="mt-8 flex min-h-control-md w-full items-center justify-between rounded-md border border-line px-12 text-ar-base text-accent"
            >
              {i18n.t(order.tableName ? 'pos.table.label' : 'pos.table.pick')}
              {order.tableName ? <span className="font-semibold">{order.tableName}</span> : null}
            </button>
          ) : null}
          {order.type === 'delivery' ? (
            <button
              type="button"
              onClick={() => setFeeOpen(true)}
              className="mt-8 flex min-h-control-md w-full items-center justify-between rounded-md border border-line px-12 text-ar-base text-accent"
            >
              {i18n.t(order.deliveryFee() > 0n ? 'pos.fee.label' : 'pos.fee.add')}
              {order.deliveryFee() > 0n ? <Numeric className="font-semibold">{i18n.money(order.deliveryFee())}</Numeric> : null}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-14">
        {liveLines.length === 0 ? (
          <EmptyState title={i18n.t('pos.cart.empty')} icon={<Wallet size={30} />} />
        ) : (
          <div className="flex flex-col gap-8">
            {liveLines.map((line) => (
              <CartLine
                key={line.id}
                name={line.nameAr}
                modifiers={line.modifiersText || undefined}
                total={i18n.money(line.unitPriceMinor * BigInt(line.qty))}
                stepper={
                  <QtyStepper
                    qty={i18n.int(line.qty)}
                    decrementLabel={i18n.t('pos.cart.qtyLess', { name: line.nameAr })}
                    incrementLabel={i18n.t('pos.cart.qtyMore', { name: line.nameAr })}
                    onDecrement={() =>
                      line.qty === 1 && order?.lineSentToKitchen(line.id)
                        ? setVoiding({ id: line.id, name: line.nameAr })
                        : pos.changeQty(line.id, -1)
                    }
                    onIncrement={() => pos.changeQty(line.id, +1)}
                  />
                }
              />
            ))}
          </div>
        )}
      </div>

      {order && hasLines ? (
        <div className="flex flex-none flex-col gap-12 border-t border-line bg-surface-2 p-14">
          <CartActionBar>
            <CartAction label={i18n.t('pos.actions.discount')} shortcut="F6" onClick={() => setDiscountOpen(true)} />
            <CartAction label={i18n.t('pos.actions.note')} shortcut="F7" onClick={() => setNoteOpen(true)} />
            <CartAction label={i18n.t('pos.actions.split')} onClick={() => router.push('/pos/payment?split=1')} />
            <CartAction label={i18n.t('pos.actions.hold')} shortcut="F8" onClick={pos.parkActive} />
          </CartActionBar>
          <TotalsBlock
            rows={[
              { label: i18n.t('pos.cart.subtotal'), value: i18n.money(order.subtotal()) },
              // Only when there is one — an applied discount that never appears
              // on the bill is how a total stops being explainable.
              ...(orderSnapshot && orderSnapshot.discountMinor > 0n
                ? [
                    {
                      label: i18n.t('pos.cart.discount'),
                      value: `-${i18n.money(orderSnapshot.discountMinor)}`,
                      tone: 'success' as const,
                    },
                  ]
                : []),
              ...(order.deliveryFee() > 0n
                ? [{ label: i18n.t('pos.fee.label'), value: i18n.money(order.deliveryFee()) }]
                : []),
            ]}
            totalLabel={i18n.t('pos.cart.total')}
            totalValue={i18n.money(order.total())}
          />
          <div className="grid grid-cols-[1fr_1.25fr] gap-10">
            {/* The entity refuses to send an empty order, so the button says so
                first rather than letting the press fail silently. Both of these
                had no hover or pressed state at all: on a touch screen that is
                the difference between a tap that registered and one that missed. */}
            <button
              type="button"
              disabled={!hasLines || kitchenChanges === 0}
              title={hasLines ? undefined : i18n.t('pos.cart.nothingToSend')}
              onClick={send}
              className="inline-flex min-h-control-2xl items-center justify-center rounded-lg border border-line-strong text-ar-lg font-medium text-text outline-none transition-colors hover:bg-surface-2 active:bg-surface-3 disabled:cursor-not-allowed disabled:border-line disabled:text-text-disabled disabled:hover:bg-transparent"
            >
              {sendLabel}
              <KeyHint keys="F3" />
            </button>
            <button
              type="button"
              disabled={!hasLines}
              onClick={() => router.push('/pos/payment')}
              className="inline-flex min-h-control-2xl flex-col items-center justify-center rounded-lg bg-accent text-text-on-accent outline-none transition-colors hover:bg-accent-hover active:bg-accent-pressed disabled:bg-surface-3 disabled:text-text-disabled"
            >
              <span className="text-ar-lg font-semibold">
                {i18n.t('pos.cart.pay')}
                <KeyHint keys="Enter" />
              </span>
              <Numeric className="text-num-base">{i18n.money(order.total())}</Numeric>
            </button>
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="flex h-dvh bg-bg text-text" dir={i18n.dir}>
      <PosRail active="order" />

      <div className="flex min-w-0 flex-1 flex-col pb-mobile-nav md:pb-0">
        <AppHeader
          title={<SearchField data-shortcut="search" icon={<Search size={20} />} placeholder={i18n.t('pos.search.placeholder')} value={query} onChange={(event) => setQuery(event.target.value)} />}
          trailing={
            <>
              <StatusChip
                label={pos.online ? i18n.t('pos.status.online') : i18n.t('pos.status.offline')}
                tone={pos.online ? 'success' : 'warning'}
                dot
              />
              {pos.pendingCount > 0 ? (
                <button type="button" onClick={pos.syncNow} className="outline-none">
                  <StatusChip
                    label={i18n.t('pos.status.pendingCount', { count: i18n.int(pos.pendingCount) })}
                    tone="neutral"
                  />
                </button>
              ) : null}
              {/* In a browser there is no thermal printer: kitchen tickets and
                  receipts go nowhere, and the queue would still report them
                  done. Said plainly, so the kitchen screen and the browser's
                  print button are known to be the way. */}
              {getPrintService().simulated ? (
                <button
                  type="button"
                  onClick={() => setPaperOpen(true)}
                  title={i18n.t('pos.printer.simulatedHint')}
                  className="hidden outline-none md:inline"
                >
                  <StatusChip label={i18n.t('pos.printer.simulated')} tone="neutral" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPrintersOpen(true)}
                  className={pos.printers.cashier || pos.printers.kitchen ? 'hidden outline-none md:inline' : 'outline-none'}
                >
                  <StatusChip
                    label={i18n.t(pos.printers.cashier || pos.printers.kitchen ? 'pos.printers.title' : 'pos.printers.setUp')}
                    tone={pos.printers.cashier || pos.printers.kitchen ? 'neutral' : 'warning'}
                  />
                </button>
              )}
              <Numeric className="hidden text-num-base sm:inline">{formatTime(new Date())}</Numeric>
              <SettingsMenu />
            </>
          }
        />

        <KitchenHandoffBanner />
        <PrinterStuckBanner />

        {pos.saveFailed ? (
          <div
            role="alert"
            className="mx-16 mt-14 flex items-center justify-between gap-12 rounded-lg border border-danger bg-danger-tint px-14 py-10 text-ar-base text-danger sm:mx-18"
          >
            <span>{i18n.t('pos.saveFailed')}</span>
            <button type="button" onClick={pos.dismissSaveFailure} className="flex-none text-ar-sm font-medium underline">
              {i18n.t('pos.saveFailedDismiss')}
            </button>
          </div>
        ) : null}

        {pos.loadFailed ? (
          <div className="p-18">
            <ErrorState
              title={i18n.t('pos.loadFailed.title')}
              detail={i18n.t('pos.loadFailed.detail')}
              retryLabel={i18n.t('common.retry')}
              onRetry={() => window.location.reload()}
            />
          </div>
        ) : !pos.ready ? (
          <div className="p-18">
            <LoadingList rows={6} rowClassName="h-item-card" />
          </div>
        ) : pos.categories.length === 0 ? (
          /* A fresh till has no menu until the first sync brings the server's.
             It used to fill the gap with a demo menu nobody could sell from,
             and then said only "waiting" with a button that gave no answer. */
          <div className="flex flex-1 flex-col items-center justify-center gap-12 p-24 text-center">
            <span className="text-ar-lg text-text-muted">{i18n.t('pos.menu.waiting')}</span>
            <span className="max-w-md text-ar-base text-text-muted">
              {i18n.t(pos.online ? 'pos.menu.waitingHintOnline' : 'pos.menu.waitingHintOffline')}
            </span>
            <button
              type="button"
              onClick={() => {
                pos.syncNow();
                setToast(i18n.t('pos.menu.syncing'));
              }}
              className="min-h-control-md rounded-md border border-line bg-surface-2 px-16 text-ar-base"
            >
              {i18n.t('pos.menu.syncNow')}
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-none gap-8 overflow-x-auto px-16 pt-14 sm:px-18">
              {pos.categories.map((category) => (
                <CategoryTab
                  key={category.id}
                  label={category.nameAr}
                  count={i18n.int(category.items.length)}
                  active={category.id === currentCategoryId && !query}
                  onClick={() => {
                    setQuery('');
                    setActiveCategoryId(category.id);
                  }}
                />
              ))}
            </div>

            {/* Extra bottom room on mobile so the last items clear the summary bar. */}
            <div className={`min-h-0 flex-1 overflow-y-auto p-16 sm:p-18 ${hasLines ? 'pb-mobile-cart-clear md:pb-18' : ''}`}>
              <div className="grid grid-cols-menu gap-12">
                {visibleItems.map((item) => {
                  const snapshot = item.toSnapshot();
                  const inCart = liveLines
                    .filter((line) => line.itemId === item.id)
                    .reduce((sum, line) => sum + line.qty, 0);
                  return (
                    <MenuItemCard
                      key={item.id}
                      name={snapshot.nameAr}
                      sub={snapshot.descriptionAr}
                      price={i18n.money(snapshot.priceMinor)}
                      available={item.isAvailable()}
                      flag={item.isAvailable() ? undefined : i18n.t('pos.menu.unavailable')}
                      inCart={inCart > 0 ? i18n.int(inCart) : undefined}
                      onClick={() => (item.options ? setChoosing(item) : pos.addItem(item.id))}
                    />
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Desktop cart — the fixed end panel, tablet and up. */}
      <aside className="hidden w-cart-compact flex-none flex-col border-s border-line bg-surface md:flex lg:w-cart">
        {cartContents}
      </aside>

      {/* Mobile cart summary bar — fixed just above the bottom nav, only with
          items in the cart. Tapping it opens the full sheet. */}
      {hasLines && order ? (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="fixed inset-x-0 bottom-mobile-nav z-30 flex h-control-2xl items-center justify-between gap-12 border-t border-line bg-surface px-16 text-start md:hidden"
        >
          <span className="flex items-center gap-8 text-ar-base font-medium">
            <span className="relative">
              <ShoppingCart size={22} />
              <span className="absolute -end-2 -top-2 flex min-w-badge items-center justify-center rounded-full bg-accent px-4 text-num-xs text-text-on-accent">
                {i18n.int(liveLines.reduce((sum, line) => sum + line.qty, 0))}
              </span>
            </span>
            {i18n.t('pos.cart.review')}
          </span>
          <Numeric className="text-num-lg font-semibold">{i18n.money(order.total())}</Numeric>
        </button>
      ) : null}

      {/* Mobile cart sheet — the full cart as a bottom overlay. */}
      {cartOpen ? (
        <CartSheet
          title={i18n.t('pos.cart.review')}
          closeLabel={i18n.t('pos.cart.close')}
          dir={i18n.dir}
          onClose={() => setCartOpen(false)}
        >
          {cartContents}
        </CartSheet>
      ) : null}

      {noteOpen && order ? (
        <NoteSheet
          lines={liveLines.map((line) => ({ id: line.id, name: line.nameAr, note: line.modifiersText }))}
          onSave={pos.noteLine}
          onClose={() => setNoteOpen(false)}
        />
      ) : null}

      {choosing?.options ? (
        <OptionsDialog
          name={choosing.toSnapshot().nameAr}
          priceMinor={choosing.priceMinor}
          options={choosing.options}
          money={i18n.money}
          text={{ size: i18n.t('options.size'), addons: i18n.t('options.addons'), add: i18n.t('options.add'), close: i18n.t('common.back') }}
          onChoose={(choice) => {
            pos.addItem(choosing.id, choice);
            setChoosing(null);
          }}
          onClose={() => setChoosing(null)}
        />
      ) : null}

      <ConfirmDialog
        open={voiding !== null}
        title={i18n.t('pos.void.title', { name: voiding?.name ?? '' })}
        body={i18n.t('pos.void.body')}
        confirmLabel={i18n.t('pos.void.confirm')}
        cancelLabel={i18n.t('common.back')}
        reasons={[i18n.t('pos.void.customer'), i18n.t('pos.void.mistake'), i18n.t('pos.void.unavailable')]}
        otherReason={{ label: i18n.t('pos.void.otherReason'), placeholder: i18n.t('pos.void.otherPlaceholder') }}
        onCancel={() => setVoiding(null)}
        onConfirm={(reason) => {
          if (voiding && reason) pos.voidLine(voiding.id, reason);
          setVoiding(null);
        }}
      />

      {printersOpen ? <PrintersDialog onClose={() => setPrintersOpen(false)} /> : null}
      {paperOpen ? <KitchenPaperDialog onClose={() => setPaperOpen(false)} /> : null}

      {pos.ready && pos.shift.needsOpeningFloat() ? <OpeningFloatDialog onConfirm={pos.setOpeningFloat} /> : null}

      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      {tableOpen && order ? (
        <TableDialog
          tables={pos.tables}
          current={order}
          orders={pos.cart.list()}
          elsewhere={pos.busyTables}
          online={pos.online}
          onPick={pos.setTable}
          onOpen={pos.switchCart}
          onClose={() => setTableOpen(false)}
        />
      ) : null}

      {feeOpen && order ? (
        <DeliveryFeeDialog
          areas={pos.deliveryAreas}
          currentMinor={order.deliveryFee()}
          onApply={pos.setDeliveryFee}
          onClose={() => setFeeOpen(false)}
        />
      ) : null}

      {discountOpen && order ? (
        <DiscountSheet
          currentMinor={order.toSnapshot().discountMinor}
          subtotalMinor={order.subtotal()}
          onApply={pos.applyDiscount}
          onClose={() => setDiscountOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The discount sheet.
 *
 * The entity has enforced the two rules all along — not negative, not more than
 * the bill — and refused with a code. Nothing ever called it, so the button sat
 * there doing nothing. Here the refusal is shown in the cashier's language
 * instead of being thrown into the console.
 */
function DiscountSheet({
  currentMinor,
  subtotalMinor,
  onApply,
  onClose,
}: {
  currentMinor: bigint;
  subtotalMinor: bigint;
  onApply: (amountMinor: bigint) => void;
  onClose: () => void;
}) {
  const i18n = useI18n();
  const [raw, setRaw] = useState(currentMinor > 0n ? currentMinor.toString() : '');
  const [error, setError] = useState<string | null>(null);

  const submit = (amountMinor: bigint) => {
    setError(null);
    try {
      onApply(amountMinor);
      onClose();
    } catch (caught) {
      const code = caught instanceof DomainError ? `error.${caught.code}` : 'error.unknown';
      setError(i18n.t(code as Parameters<typeof i18n.t>[0]));
    }
  };

  // Focus in, Tab kept inside, Escape out (batch 15).
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.discount.title')}
        className="relative flex w-full max-w-md flex-col gap-14 rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <span className="text-ar-lg font-semibold">{i18n.t('pos.discount.title')}</span>

        <label className="flex flex-col gap-6 text-ar-sm text-text-muted">
          {i18n.t('pos.discount.amount')}
          <TextField
            value={raw}
            onChange={(event) => setRaw(event.target.value.replace(/[^\d]/g, ''))}
            inputMode="numeric"
            dir="ltr"
            autoFocus
          />
        </label>

        <div className="flex items-baseline justify-between text-ar-sm text-text-muted">
          <span>{i18n.t('pos.cart.subtotal')}</span>
          <Numeric className="text-num-base">{i18n.money(subtotalMinor)}</Numeric>
        </div>

        {error ? (
          <span role="status" aria-live="polite" className="text-ar-sm text-danger">
            {error}
          </span>
        ) : null}

        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" onClick={() => submit(0n)} disabled={currentMinor === 0n}>
            {i18n.t('pos.discount.clear')}
          </Button>
          <Button variant="primary" size="lg" onClick={() => submit(BigInt(raw || '0'))}>
            {i18n.t('pos.discount.apply')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A cook's note on one line — "بدون شطة", "نص استواء". The last line rung up is
 * picked by default, because that is almost always the one being described.
 * Refused, with the reason shown, once the kitchen already has the ticket.
 */
function NoteSheet({
  lines,
  onSave,
  onClose,
}: {
  lines: { id: string; name: string; note: string }[];
  onSave: (lineId: string, note: string) => void;
  onClose: () => void;
}) {
  const i18n = useI18n();
  const [lineId, setLineId] = useState(lines[lines.length - 1]?.id ?? '');
  const [note, setNote] = useState(lines[lines.length - 1]?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const pick = (id: string) => {
    setLineId(id);
    setNote(lines.find((line) => line.id === id)?.note ?? '');
    setError(null);
  };

  const save = () => {
    try {
      onSave(lineId, note);
      onClose();
    } catch (caught) {
      const code = caught instanceof DomainError ? `error.${caught.code}` : 'error.unknown';
      setError(i18n.t(code as Parameters<typeof i18n.t>[0]));
    }
  };

  // Focus in, Tab kept inside, Escape out (batch 15).
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.note.title')}
        className="relative flex max-h-[85vh] w-full max-w-md flex-col gap-14 rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <span className="text-ar-lg font-semibold">{i18n.t('pos.note.title')}</span>
        <div role="radiogroup" aria-label={i18n.t('pos.note.line')} className="flex min-h-0 flex-col gap-6 overflow-y-auto">
          {lines.map((line) => (
            <button
              key={line.id}
              type="button"
              role="radio"
              aria-checked={line.id === lineId}
              onClick={() => pick(line.id)}
              className={
                line.id === lineId
                  ? 'flex min-h-control-lg items-center justify-between gap-10 rounded-md border-strong border-accent bg-accent-tint px-14 text-start text-ar-base font-medium'
                  : 'flex min-h-control-lg items-center justify-between gap-10 rounded-md border border-line bg-surface-2 px-14 text-start text-ar-base'
              }
            >
              <span className="truncate">{line.name}</span>
              {line.note ? <span className="truncate text-ar-sm text-text-muted">{line.note}</span> : null}
            </button>
          ))}
        </div>
        <TextField
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={i18n.t('pos.note.placeholder')}
          aria-label={i18n.t('pos.note.title')}
          maxLength={240}
          autoFocus
        />
        {error ? (
          <span role="status" aria-live="polite" className="text-ar-sm text-danger">
            {error}
          </span>
        ) : null}
        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" onClick={onClose}>
            {i18n.t('common.cancel')}
          </Button>
          <Button variant="primary" size="lg" onClick={save} disabled={!lineId}>
            {i18n.t('pos.note.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The phone's cart: the full cart as a bottom sheet. A modal while open:
 * focus moves in, Tab stays inside, Escape closes it (batch 15).
 */
function CartSheet({
  title,
  closeLabel,
  dir,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  dir: 'rtl' | 'ltr';
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);
  return (
    <div className="fixed inset-0 z-40 md:hidden" dir={dir}>
      <button type="button" tabIndex={-1} aria-label={closeLabel} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="absolute inset-x-0 bottom-0 flex max-h-[88vh] flex-col rounded-t-xl border-t border-line bg-surface"
      >
        <div className="flex flex-none items-center justify-between px-14 pt-12">
          <span className="text-ar-lg font-semibold">{title}</span>
          <IconButton variant="quiet" label={closeLabel} onClick={onClose}>
            <X size={24} />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}
