'use client';

/**
 * The navigation rail, shared by the top-level cashier screens (order entry,
 * open orders, menu, reports, shift close). Extracted so every destination
 * carries the same rail and highlights its own entry.
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  LayoutGrid,
  Banknote,
  ListOrdered,
  Truck,
  Utensils,
  BarChart3,
  Clock,
  CloudUpload,
  LogOut,
  MoreHorizontal,
  X,
} from 'lucide-react';

import { BrandMark, Button, ConfirmDialog, IconButton, NavRail, NavRailItem, RailStatus, Toast } from '@/components';
import { useArrivalAlert } from '@/features/alerts/useArrivalAlert';
import { ARRIVAL_KEYS } from '@/features/alerts/memory';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { useModalDialog } from '@/lib/useModalDialog';
import { usePos } from './PosProvider';
import { RAIL_TARGETS, phoneBar, type RailTarget } from './railItems';

export type { RailTarget } from './railItems';

const ROUTES: Record<RailTarget, string> = {
  order: '/pos',
  orders: '/pos/orders',
  deliveries: '/deliveries',
  menu: '/pos/menu',
  reports: '/pos/report',
  sync: '/pos/sync',
  drawer: '/pos/drawer',
  shift: '/pos/shift-close',
};

export function PosRail({ active }: { active: RailTarget }) {
  const i18n = useI18n();
  const router = useRouter();
  const auth = useAuth();
  // The real connection state. This label used to be the constant string
  // "offline", so a till with a working line was told it was disconnected for
  // as long as it ran — and every sync question started from a false premise.
  const pos = usePos();
  const go = (target: RailTarget) => () => router.push(ROUTES[target]);

  // A customer's order lands on the server without anyone at the till asking,
  // and the cashier is looking at the menu, not at the delivery screen. The
  // count arrives on the sync loop that was already running — `/pos` never
  // fetches anything — and the chime is what actually gets someone's attention.
  const waiting = pos.pendingDeliveries;
  useArrivalAlert({
    ids: waiting ?? [],
    storageKey: ARRIVAL_KEYS.till,
    // Nothing is announced until sync has answered once. Treating "not known
    // yet" as "none waiting" would make the first successful run chime for
    // every order already on the board.
    ready: waiting !== null,
    noticeTitle: i18n.t('alerts.newDeliveryTitle'),
    noticeBody: (count) => i18n.plural('alerts.newDeliveryBody', count),
  });

  // Orders the kitchen has finished. The board knew and the till did not
  // (batch 12): now the open-orders cell carries the count of this till's open
  // bills that are ready, and a note says so as each one becomes ready.
  const ready = pos.kitchenReady ?? [];
  const openIds = new Set(pos.cart.list().map((order) => order.id));
  const readyOpen = ready.filter((order) => openIds.has(order.id)).length;
  const announced = useRef<Set<string> | null>(null);
  const [readyNote, setReadyNote] = useState<string | null>(null);
  useEffect(() => {
    if (pos.kitchenReady === null) return;
    const seen = announced.current ?? new Set<string>();
    const fresh = pos.kitchenReady.filter((order) => !seen.has(order.id));
    for (const order of pos.kitchenReady) seen.add(order.id);
    announced.current = seen;
    if (fresh.length > 0) {
      setReadyNote(i18n.t('pos.orders.readyNotice', { numbers: fresh.map((order) => order.number).join('، ') }));
    }
  }, [pos.kitchenReady, i18n]);

  const items: Record<RailTarget, { icon: React.ReactNode; label: string; badge?: string }> = {
    order: { icon: <LayoutGrid size={24} />, label: i18n.t('pos.title') },
    orders: {
      icon: <ListOrdered size={24} />,
      label: i18n.t('pos.orders.title'),
      badge: readyOpen > 0 ? i18n.int(readyOpen) : undefined,
    },
    // Customer delivery orders are the till's to confirm and send out.
    deliveries: {
      icon: <Truck size={24} />,
      label: i18n.t('deliveries.title'),
      badge: waiting && waiting.length > 0 ? i18n.int(waiting.length) : undefined,
    },
    menu: { icon: <Utensils size={24} />, label: i18n.t('pos.menu.title') },
    reports: { icon: <BarChart3 size={24} />, label: i18n.t('pos.reports.title') },
    // What has not reached the server yet, and the button that sends it.
    sync: { icon: <CloudUpload size={24} />, label: i18n.t('pos.sync.title') },
    drawer: { icon: <Banknote size={24} />, label: i18n.t('pos.drawer.title') },
    shift: { icon: <Clock size={24} />, label: i18n.t('pos.shift.close') },
  };
  const bar = phoneBar(active);
  const [moreOpen, setMoreOpen] = useState(false);
  // Signing back in needs the server. One stray tap on a till with no line
  // used to lock the cashier out mid-service, so it asks first.
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const signOut = {
    icon: <LogOut size={24} />,
    // Shift handover: the day cashier signs out, the night cashier signs in,
    // and from then on the orders carry the right name.
    label: auth.user?.display_name || i18n.t('manager.logout'),
    onClick: () => {
      setMoreOpen(false);
      setConfirmingSignOut(true);
    },
  };

  return (
    <>
      <NavRail
        header={<BrandMark onInk size="sm" align="center" />}
        footer={
          <div className="hidden md:flex md:flex-col md:items-center md:gap-6">
            {/* On the phone the header carries the same chip. */}
            <RailStatus
              label={i18n.t(pos.online ? 'pos.status.online' : 'pos.status.offline')}
              tone={pos.online ? 'success' : 'warning'}
            />
            <NavRailItem {...signOut} />
          </div>
        }
      >
        {RAIL_TARGETS.map((target) => (
          <NavRailItem
            key={target}
            {...items[target]}
            active={active === target}
            onClick={go(target)}
            // Every cell on the rail; on the phone only the bar's own.
            className={bar.primary.includes(target) ? undefined : 'hidden md:flex'}
          />
        ))}
        <NavRailItem
          icon={<MoreHorizontal size={24} />}
          label={i18n.t('pos.nav.more')}
          active={bar.moreActive}
          expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className="md:hidden"
        />
      </NavRail>

      {/* Sales go on and stay on the device; nothing syncs until someone
          signs in again. This used to show as "offline", which it was not. */}
      {pos.sessionExpired ? (
        <div
          role="alert"
          className="fixed inset-x-0 top-8 z-40 mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-12 rounded-lg border border-danger bg-danger-tint px-14 py-8 text-ar-base text-danger-text shadow-overlay"
        >
          <span>{i18n.t('pos.session.expired')}</span>
          <Button
            variant="danger"
            onClick={() =>
              window.location.assign(`/login/?next=${encodeURIComponent(window.location.pathname)}`)
            }
          >
            {i18n.t('pos.session.signIn')}
          </Button>
        </div>
      ) : null}

      {/* At the top: at the bottom it covered the pay button (batch 21). */}
      {readyNote ? <Toast message={readyNote} placement="top" onDismiss={() => setReadyNote(null)} durationMs={10_000} /> : null}

      <ConfirmDialog
        open={confirmingSignOut}
        tone="accent"
        title={i18n.t('pos.signOut.title')}
        body={i18n.t(pos.online ? 'pos.signOut.body' : 'pos.signOut.bodyOffline')}
        confirmLabel={i18n.t('manager.logout')}
        cancelLabel={i18n.t('common.back')}
        onCancel={() => setConfirmingSignOut(false)}
        onConfirm={() => {
          setConfirmingSignOut(false);
          void auth.signOut();
        }}
      />

      {moreOpen ? (
        <MoreSheet
          title={i18n.t('pos.nav.moreTitle')}
          closeLabel={i18n.t('pos.nav.closeMore')}
          dir={i18n.dir}
          onClose={() => setMoreOpen(false)}
        >
          {bar.more.map((target) => (
            <MoreRow
              key={target}
              {...items[target]}
              active={active === target}
              onClick={() => {
                setMoreOpen(false);
                go(target)();
              }}
            />
          ))}
          <MoreRow {...signOut} />
        </MoreSheet>
      ) : null}
    </>
  );
}

/** The phone's "more": the rest of the rail as a bottom sheet. */
function MoreSheet({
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
        className="absolute inset-x-0 bottom-0 flex flex-col gap-4 rounded-t-xl border-t border-line bg-surface px-12 pb-16 pt-8 shadow-overlay"
      >
        <div className="flex items-center justify-between ps-8">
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

function MoreRow({
  icon,
  label,
  badge,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={
        'flex min-h-control-xl items-center gap-14 rounded-md px-12 text-start text-ar-md outline-none ' +
        (active ? 'bg-accent-tint text-accent' : 'text-text hover:bg-surface-2')
      }
    >
      <span className="text-text-muted">{icon}</span>
      <span className="flex-1">{label}</span>
      {badge ? <span className="text-num-sm font-semibold text-danger">{badge}</span> : null}
    </button>
  );
}
