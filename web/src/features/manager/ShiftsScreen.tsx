'use client';

/**
 * Closed shifts: what each drawer should have held, what was counted, and what
 * was paid out of it (batch 74). The till printed a report nobody else could see.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Banknote } from 'lucide-react';

import { AmountRow, Badge, EmptyState, ErrorState, LoadingList, Numeric, SegmentedControl } from '@/components';
import { CASH_OUT_KINDS, isCashIn } from '@/domain';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { describeError } from '@/lib/describeError';
import { ManagerShell } from './ManagerShell';
import { useShifts } from './hooks';
import { PERIOD_KEYS, periodRange, type PeriodKey } from './period';
import type { ShiftSummary } from './api';

export function ShiftsScreen() {
  const i18n = useI18n();
  const [period, setPeriod] = useState<PeriodKey>('week');
  const shifts = useShifts(periodRange(period));
  const rows = useMemo(() => shifts.data ?? [], [shifts.data]);

  const spent = useMemo(() => {
    const live = rows.flatMap((shift) => shift.movements).filter((row) => !row.is_void);
    return [...CASH_OUT_KINDS, 'refund' as const].map((kind) => ({
      kind,
      total: live.filter((row) => row.kind === kind).reduce((sum, row) => sum + BigInt(row.amount_minor), 0n),
    })).filter((row) => row.total > 0n);
  }, [rows]);
  const spentTotal = spent.reduce((sum, row) => sum + row.total, 0n);

  return (
    <ManagerShell title={i18n.t('manager.shifts.title')} description={i18n.t('manager.shifts.pageDescription')}>
      <div className="flex flex-col gap-16">
        <div className="max-w-full overflow-x-auto">
          <SegmentedControl<PeriodKey>
            ariaLabel={i18n.t('manager.period.label')}
            value={period}
            onChange={setPeriod}
            options={PERIOD_KEYS.map((key) => ({ value: key, label: i18n.t(`manager.period.${key}` as never) }))}
          />
        </div>

        {spentTotal > 0n ? (
          <section className="flex flex-col gap-8 border-b border-line pb-16">
            <div className="flex items-baseline justify-between gap-12">
              <h2 className="text-ar-md font-medium">{i18n.t('manager.shifts.spent')}</h2>
              <Numeric className="text-num-xl font-semibold">{i18n.money(spentTotal)}</Numeric>
            </div>
            {spent.map((row) => (
              <AmountRow key={row.kind} label={i18n.t(`drawer.kind.${row.kind}` as const)} amount={i18n.money(row.total)} />
            ))}
          </section>
        ) : null}

        {shifts.isLoading ? (
          <LoadingList rows={4} rowClassName="h-control-2xl" />
        ) : !shifts.data ? (
          <ErrorState
            title={i18n.t('common.loadFailed')}
            detail={i18n.t(describeError(shifts.error))}
            retryLabel={i18n.t('common.retry')}
            onRetry={() => void shifts.refetch()}
            icon={<AlertTriangle size={30} />}
          />
        ) : rows.length === 0 ? (
          <EmptyState title={i18n.t('manager.shifts.empty')} icon={<Banknote size={30} />} />
        ) : (
          <div className="flex flex-col">
            {rows.map((shift) => <ShiftRow key={shift.id} shift={shift} />)}
          </div>
        )}
      </div>
    </ManagerShell>
  );
}

function ShiftRow({ shift }: { shift: ShiftSummary }) {
  const i18n = useI18n();
  const variance = BigInt(shift.variance_minor);
  const opened = new Date(shift.opened_at);
  const closed = shift.closed_at ? new Date(shift.closed_at) : null;
  return (
    <article className="flex flex-col gap-10 border-b border-line py-row-lg">
      <div className="flex flex-wrap items-baseline justify-between gap-x-16 gap-y-4">
        <h2 className="text-ar-md font-semibold">{[shift.cashier_name, shift.name].filter(Boolean).join(' · ')}</h2>
        <span className="text-ar-sm text-text-muted">
          {`${formatDate(opened)} ${formatTime(opened)}`}
          {closed ? ` – ${formatTime(closed)}` : ''}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-24 gap-y-8">
        <Figure label={i18n.t('pos.shift.expectedCash')} value={i18n.money(BigInt(shift.expected_cash_minor))} />
        <Figure label={i18n.t('pos.shift.counted')} value={i18n.money(BigInt(shift.counted_cash_minor))} />
        {variance === 0n ? (
          <Badge label={i18n.t('manager.shifts.balanced')} tone="success" />
        ) : (
          <Figure
            label={i18n.t(variance < 0n ? 'pos.shift.shortfall' : 'pos.shift.surplus')}
            value={i18n.money(variance)}
            tone={variance < 0n ? 'text-danger' : 'text-warning'}
          />
        )}
      </div>
      {shift.variance_reason ? (
        <p className="text-ar-sm text-text-muted">{`${i18n.t('pos.shift.reasonLabel')}: ${shift.variance_reason}`}</p>
      ) : null}
      {shift.movements.length > 0 ? (
        <ul className="flex flex-col gap-4">
          {shift.movements.map((row) => (
            <li key={row.id} className={row.is_void ? 'flex items-baseline justify-between gap-12 text-text-muted line-through' : 'flex items-baseline justify-between gap-12'}>
              <span className="min-w-0 break-words text-ar-sm">
                {[i18n.t(`drawer.kind.${row.kind}` as const), row.note, formatTime(new Date(row.taken_at))].filter(Boolean).join(' · ')}
              </span>
              <Numeric className="whitespace-nowrap text-num-sm">
                {i18n.money(isCashIn(row.kind) ? BigInt(row.amount_minor) : -BigInt(row.amount_minor))}
              </Numeric>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function Figure({ label, value, tone = 'text-text' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-ar-xs text-text-muted">{label}</span>
      <Numeric className={`self-start text-num-lg font-semibold ${tone}`}>{value}</Numeric>
    </div>
  );
}
