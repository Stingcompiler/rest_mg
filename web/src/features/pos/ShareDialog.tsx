'use client';

/**
 * Splitting a bill between the people at the table (batch 83): one pays for
 * their dishes, or everyone pays the same. It stays one bill, so the kitchen
 * sees one ticket and the shift one sale; each part is a payment on it.
 */
import { useRef, useState } from 'react';

import { Button, Numeric, QtyStepper, SegmentedControl } from '@/components';
import type { Order } from '@/domain';
import { useI18n } from '@/i18n';
import { useModalDialog } from '@/lib/useModalDialog';
import type { Share } from './share';

const MOST_PEOPLE = 50;

export function ShareDialog({
  order,
  people,
  onPeople,
  onPick,
  onClose,
}: {
  order: Order;
  people: number;
  onPeople(people: number): void;
  onPick(share: Share): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);
  const lines = order.toSnapshot().lines.filter((line) => !line.isVoid && line.qty > order.paidQty(line.id));
  const [way, setWay] = useState<'dishes' | 'even'>(lines.length > 0 ? 'dishes' : 'even');
  const [mine, setMine] = useState<Record<string, number>>({});

  const covers = Object.entries(mine).filter(([, qty]) => qty > 0).map(([lineId, qty]) => ({ lineId, qty }));
  const amount = way === 'even' ? order.evenShare(people) : order.shareValue(covers);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.share.title')}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{i18n.t('pos.share.title')}</h2>
        <SegmentedControl<'dishes' | 'even'>
          ariaLabel={i18n.t('pos.share.title')}
          value={way}
          onChange={setWay}
          options={[
            { value: 'dishes', label: i18n.t('pos.share.byDish') },
            { value: 'even', label: i18n.t('pos.share.evenly') },
          ]}
        />
        {way === 'even' ? (
          <div className="flex items-center justify-between gap-12 py-row">
            <span className="text-ar-base">{i18n.t('pos.share.people')}</span>
            <QtyStepper
              qty={i18n.int(people)}
              decrementLabel={i18n.t('pos.share.fewer')}
              incrementLabel={i18n.t('pos.share.additional')}
              onDecrement={() => onPeople(Math.max(people - 1, 1))}
              onIncrement={() => onPeople(Math.min(people + 1, MOST_PEOPLE))}
            />
          </div>
        ) : lines.length === 0 ? (
          <p className="text-ar-base text-text-muted">{i18n.t('pos.share.allPaid')}</p>
        ) : (
          <ul className="flex flex-col">
            {lines.map((line) => {
              const left = line.qty - order.paidQty(line.id);
              const qty = mine[line.id] ?? 0;
              const count = (next: number) => setMine((current) => ({ ...current, [line.id]: next }));
              return (
                <li key={line.id} className="flex items-center gap-12 border-b border-line py-row">
                  <span className="min-w-0 flex-1 break-words text-ar-base">{line.nameAr}</span>
                  <Numeric className="text-num-sm text-text-muted">{`×${i18n.int(left)}`}</Numeric>
                  <QtyStepper
                    qty={i18n.int(qty)}
                    decrementLabel={i18n.t('pos.cart.qtyLess', { name: line.nameAr })}
                    incrementLabel={i18n.t('pos.cart.qtyMore', { name: line.nameAr })}
                    onDecrement={() => count(Math.max(qty - 1, 0))}
                    onIncrement={() => count(Math.min(qty + 1, left))}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-baseline justify-between gap-12">
          <span className="text-ar-base font-medium">{i18n.t('pos.share.amount')}</span>
          <Numeric className="text-num-3xl font-semibold text-accent">{i18n.money(amount)}</Numeric>
        </div>
        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" onClick={onClose}>{i18n.t('common.back')}</Button>
          <Button
            variant="primary"
            size="lg"
            disabled={amount <= 0n}
            onClick={() => onPick({ amountMinor: amount, covers: way === 'even' ? [] : covers })}
          >
            {i18n.t('pos.share.take')}
          </Button>
        </div>
      </div>
    </div>
  );
}
