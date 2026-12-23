'use client';

/**
 * Which table the order is for (batch 82). A free table takes the order; a table
 * with a bill opens it, so a second round lands on the same bill. A table whose
 * bill is on another till says so (batch 86): that bill can only be added to
 * there, and a second bill here is a choice, not an accident.
 */
import { useRef, useState } from 'react';

import { Button, Numeric } from '@/components';
import type { Order } from '@/domain';
import { useI18n } from '@/i18n';
import type { BusyTable } from '@/sync';
import { useModalDialog } from '@/lib/useModalDialog';

export function TableDialog({
  tables,
  current,
  orders,
  elsewhere,
  online,
  onPick,
  onOpen,
  onClose,
}: {
  tables: string[];
  current: Order;
  orders: Order[];
  elsewhere: BusyTable[];
  online: boolean;
  onPick(table: string): void;
  onOpen(orderId: string): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);
  const [asked, setAsked] = useState<BusyTable | null>(null);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.table.pick')}
        className="relative flex max-h-[90vh] w-full max-w-2xl flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{i18n.t('pos.table.pick')}</h2>
        <div className="grid grid-cols-3 gap-8 sm:grid-cols-5">
          {tables.map((table) => {
            const bills = orders.filter((order) => order.id !== current.id && order.tableName === table);
            const other = bills.length === 0 ? elsewhere.find((row) => row.table === table) : undefined;
            const mine = current.tableName === table;
            return (
              <button
                key={table}
                type="button"
                aria-pressed={mine}
                onClick={() => {
                  if (other && !mine) {
                    setAsked(other);
                    return;
                  }
                  if (bills.length > 0 && !mine) onOpen(bills[bills.length - 1].id);
                  else onPick(table);
                  onClose();
                }}
                className={
                  mine
                    ? 'flex min-h-control-2xl flex-col items-center justify-center rounded-md border border-accent bg-accent px-8 text-text-on-accent'
                    : bills.length > 0 || other
                      ? 'flex min-h-control-2xl flex-col items-center justify-center rounded-md border border-warning bg-warning-tint px-8 text-warning'
                      : 'flex min-h-control-2xl flex-col items-center justify-center rounded-md border border-line bg-surface-2 px-8 text-text'
                }
              >
                <span className="max-w-full break-words text-ar-lg font-semibold">{table}</span>
                {bills.length > 0 ? (
                  <span className="text-ar-xs">
                    {i18n.t('pos.table.openBill')} <Numeric>{i18n.money(bills.reduce((sum, order) => sum + order.total(), 0n))}</Numeric>
                  </span>
                ) : other && !mine ? (
                  <span className="text-ar-xs">{i18n.t('pos.table.elsewhere')}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {online ? null : <p className="text-ar-sm text-text-muted">{i18n.t('pos.table.offline')}</p>}
        {asked ? (
          <div role="alert" className="flex flex-wrap items-center gap-12 rounded-md border border-warning bg-warning-tint p-12">
            <p className="min-w-0 flex-1 basis-field-min text-ar-base text-warning">
              {asked.cashier
                ? i18n.t('pos.table.elsewhereBy', { name: asked.table, number: asked.number, cashier: asked.cashier })
                : i18n.t('pos.table.elsewhereAsk', { name: asked.table, number: asked.number })}
            </p>
            <Button variant="secondary" onClick={() => { onPick(asked.table); onClose(); }}>{i18n.t('pos.table.second')}</Button>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" disabled={!current.tableName} onClick={() => { onPick(''); onClose(); }}>
            {i18n.t('pos.table.none')}
          </Button>
          <Button variant="secondary" size="lg" onClick={onClose}>{i18n.t('common.back')}</Button>
        </div>
      </div>
    </div>
  );
}
