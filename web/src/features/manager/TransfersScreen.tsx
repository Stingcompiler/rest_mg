'use client';

/**
 * Bank and wallet transfers, checked by hand against the account (batch 73).
 *
 * Orderak does not talk to the bank, and the page says so: the manager opens the
 * bank's own app, finds each transfer by reference and amount, and marks it here.
 * What the page adds is that nothing is missed and a reference used twice stands
 * out.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Landmark, Undo2, X } from 'lucide-react';

import { Badge, Button, EmptyState, ErrorState, LoadingList, Numeric, Pager, SegmentedControl } from '@/components';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { describeError } from '@/lib/describeError';
import { pageWindow } from '@/lib/paging';
import { ManagerShell } from './ManagerShell';
import { useReviewTransfer, useShifts, useTransfers } from './hooks';
import { PERIOD_KEYS, periodRange, type PeriodKey } from './period';
import type { Transfer, TransferFilter } from './api';

const PAGE_SIZE = 25;
const FILTERS: TransferFilter[] = ['waiting', 'missing', 'duplicate', 'received'];

const inputClass =
  'min-h-control-lg rounded-md border border-line bg-surface px-12 text-ar-base text-text outline-none focus-visible:border-accent';

export function TransfersScreen() {
  const i18n = useI18n();
  const [period, setPeriod] = useState<PeriodKey>('week');
  const [state, setState] = useState<TransferFilter>('waiting');
  const [shift, setShift] = useState('');
  const [offset, setOffset] = useState(0);
  const shifts = useShifts();
  // A shift is its own span: with one chosen, the period does not narrow it.
  const transfers = useTransfers({
    ...(shift ? { shift } : periodRange(period)),
    state,
    limit: PAGE_SIZE,
    offset,
  });

  useEffect(() => {
    setOffset(0);
  }, [period, state, shift]);

  const rows = transfers.data?.results ?? [];
  const summary = transfers.data?.summary;

  // Marking the last row of the last page leaves that page empty.
  useEffect(() => {
    if (transfers.data && !transfers.isPlaceholderData && offset > 0 && transfers.data.results.length === 0) {
      setOffset(Math.max(0, offset - PAGE_SIZE));
    }
  }, [transfers.data, transfers.isPlaceholderData, offset]);

  return (
    <ManagerShell title={i18n.t('manager.transfers.title')} description={i18n.t('manager.transfers.pageDescription')}>
      <div className="flex flex-col gap-16">
        <div className="flex flex-wrap items-center gap-12">
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl<PeriodKey>
              ariaLabel={i18n.t('manager.period.label')}
              value={period}
              onChange={(next) => {
                setPeriod(next);
                setShift('');
              }}
              options={PERIOD_KEYS.map((key) => ({ value: key, label: i18n.t(`manager.period.${key}` as never) }))}
            />
          </div>
          <select
            className={inputClass}
            aria-label={i18n.t('manager.transfers.shift')}
            value={shift}
            onChange={(event) => setShift(event.target.value)}
          >
            <option value="">{i18n.t('manager.transfers.allShifts')}</option>
            {(shifts.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {`${row.name} · ${row.cashier_name} · ${formatDate(new Date(row.opened_at))}`}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-10 lg:grid-cols-4" role="group" aria-label={i18n.t('manager.transfers.filter')}>
          {FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={state === key}
              onClick={() => setState(key)}
              className={
                state === key
                  ? 'flex flex-col gap-4 rounded-lg border border-accent bg-surface p-14 text-start outline-none focus-visible:border-accent-pressed'
                  : 'flex flex-col gap-4 rounded-lg border border-line bg-surface p-14 text-start outline-none focus-visible:border-accent'
              }
            >
              <span className="text-ar-sm text-text-muted">{i18n.t(`manager.transfers.state.${key}` as never)}</span>
              <Numeric className="text-num-xl font-semibold">{summary ? i18n.money(BigInt(summary[`${key}_minor`])) : '—'}</Numeric>
              <span className="text-ar-xs text-text-muted">
                {summary ? i18n.plural('manager.transfers.count', summary[`${key}_count`]) : ''}
              </span>
            </button>
          ))}
        </div>

        {transfers.isLoading ? (
          <LoadingList rows={5} rowClassName="h-control-xl" />
        ) : !transfers.data ? (
          <ErrorState
            title={i18n.t('common.loadFailed')}
            detail={i18n.t(describeError(transfers.error))}
            retryLabel={i18n.t('common.retry')}
            onRetry={() => void transfers.refetch()}
            icon={<AlertTriangle size={30} />}
          />
        ) : rows.length === 0 ? (
          <EmptyState title={i18n.t(`manager.transfers.empty.${state}` as never)} icon={<Landmark size={30} />} />
        ) : (
          <div className="flex flex-col">
            {rows.map((row) => (
              <TransferRow key={row.id} row={row} />
            ))}
            <Pager window={pageWindow(transfers.data.total, PAGE_SIZE, offset)} onOffset={setOffset} busy={transfers.isFetching} />
          </div>
        )}
      </div>
    </ManagerShell>
  );
}

function TransferRow({ row }: { row: Transfer }) {
  const i18n = useI18n();
  const review = useReviewTransfer();
  const [copied, setCopied] = useState(false);
  const mark = (state: Transfer['state']) => review.mutate({ id: row.id, state });
  const taken = new Date(row.taken_at);

  return (
    <div className="flex flex-wrap items-center gap-x-16 gap-y-8 border-b border-line py-row-lg">
      <div className="flex min-w-0 flex-1 basis-field-min flex-col gap-4">
        <span className="flex flex-wrap items-center gap-8">
          <Numeric className="text-num-lg font-semibold">{i18n.money(BigInt(row.amount_minor))}</Numeric>
          <span className="text-ar-base text-text-muted">{i18n.t(row.method === 'bank' ? 'pos.payment.bank' : 'pos.payment.wallet')}</span>
          {row.duplicate ? <Badge label={i18n.t('manager.transfers.duplicate')} tone="danger" /> : null}
          {row.unconfirmed && row.state === 'waiting' ? <Badge label={i18n.t('pos.payment.unconfirmed')} tone="warning" /> : null}
        </span>
        {/* The reference is what gets pasted into the bank's own search. */}
        <button
          type="button"
          className="flex min-h-control-stepper items-center gap-6 self-start text-start text-text outline-none focus-visible:underline"
          aria-label={i18n.t('manager.transfers.copy', { reference: row.reference })}
          onClick={() => void navigator.clipboard?.writeText(row.reference).then(() => setCopied(true), () => undefined)}
        >
          <span className="numeric break-all text-num-base" dir="ltr">{row.reference || '—'}</span>
          {copied ? <Check size={16} className="text-success" /> : <Copy size={16} className="text-text-muted" />}
        </button>
        <span className="text-ar-sm text-text-muted">
          {[
            row.kind === 'payment'
              ? i18n.t('manager.transfers.onBill', { number: row.order_number })
              : i18n.t('manager.transfers.onAccount', { name: row.customer_name }),
            row.taken_by,
            row.shift_name,
            `${formatDate(taken)} ${formatTime(taken)}`,
          ].filter(Boolean).join(' · ')}
        </span>
        {row.state !== 'waiting' && row.reviewed_by ? (
          <span className="text-ar-xs text-text-muted">
            {i18n.t(row.state === 'received' ? 'manager.transfers.receivedBy' : 'manager.transfers.missingBy', { name: row.reviewed_by })}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-8">
        {row.state !== 'received' ? (
          <Button variant="secondary" disabled={review.isPending} onClick={() => mark('received')}>
            <span className="flex items-center gap-6"><Check size={16} />{i18n.t('manager.transfers.markReceived')}</span>
          </Button>
        ) : null}
        {row.state !== 'missing' ? (
          <Button variant="quietDanger" disabled={review.isPending} onClick={() => mark('missing')}>
            <span className="flex items-center gap-6"><X size={16} />{i18n.t('manager.transfers.markMissing')}</span>
          </Button>
        ) : null}
        {row.state !== 'waiting' ? (
          <Button variant="secondary" disabled={review.isPending} onClick={() => mark('waiting')}>
            <span className="flex items-center gap-6"><Undo2 size={16} />{i18n.t('manager.transfers.undo')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
