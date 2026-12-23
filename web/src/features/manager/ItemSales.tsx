'use client';

/**
 * What sold, over a period or any days the manager picks (batch 78).
 *
 * The till shows today's five best on its own; this covers every till, any days,
 * and the whole menu, because the dishes at the bottom matter as much.
 */
import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';

import { Button, ErrorState, LoadingList, Numeric, SegmentedControl } from '@/components';
import { describeError } from '@/lib/describeError';
import { useI18n } from '@/i18n';
import { useItemSales } from './hooks';
import { PERIOD_KEYS, customRange, periodRange, type PeriodKey } from './period';

/** A screenful; the rest is one tap away. */
const SHOWN = 10;

type Sort = 'qty' | 'total';

export function ItemSales() {
  const i18n = useI18n();
  const [period, setPeriod] = useState<PeriodKey | 'custom'>('week');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [sort, setSort] = useState<Sort>('qty');
  const [all, setAll] = useState(false);
  const range = period === 'custom' ? customRange(first, last) : periodRange(period);
  const sales = useItemSales(range);

  const rows = [...(range ? sales.data?.items ?? [] : [])];
  if (sort === 'total') rows.sort((a, b) => (BigInt(b.total_minor) > BigInt(a.total_minor) ? 1 : -1));
  const shown = all ? rows : rows.slice(0, SHOWN);

  const day = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="flex flex-col gap-6 text-ar-sm text-text-muted">
      {label}
      <input
        type="date"
        dir="ltr"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-control-lg rounded-md border border-line bg-surface px-12 text-ar-base text-text outline-none focus-visible:border-accent"
      />
    </label>
  );

  return (
    <section className="mb-32 flex flex-col gap-12" aria-labelledby="item-sales">
      <h2 id="item-sales" className="text-ar-lg font-semibold">{i18n.t('manager.items.title')}</h2>
      <div className="flex flex-wrap items-end gap-12">
        <SegmentedControl<PeriodKey | 'custom'>
          ariaLabel={i18n.t('manager.period.label')}
          value={period}
          onChange={setPeriod}
          options={PERIOD_KEYS.map((key) => ({ value: key, label: i18n.t(`manager.period.${key}` as never) }))}
        />
        {/* Its own button: a fifth choice in the bar broke every label in three on a phone. */}
        <Button variant={period === 'custom' ? 'primary' : 'secondary'} aria-pressed={period === 'custom'} onClick={() => setPeriod('custom')}>
          {i18n.t('manager.period.custom')}
        </Button>
        {period === 'custom' ? (
          <>
            {day(i18n.t('manager.audit.filterFrom'), first, setFirst)}
            {day(i18n.t('manager.audit.filterTo'), last, setLast)}
          </>
        ) : null}
        <SegmentedControl<Sort>
          ariaLabel={i18n.t('manager.items.sort')}
          value={sort}
          onChange={setSort}
          options={[
            { value: 'qty', label: i18n.t('manager.items.byQty') },
            { value: 'total', label: i18n.t('manager.items.byTotal') },
          ]}
        />
      </div>
      {range === null ? (
        <p className="text-ar-base text-text-muted">{i18n.t('manager.items.pickDays')}</p>
      ) : sales.isLoading ? (
        <LoadingList rows={5} rowClassName="h-control-lg" />
      ) : !sales.data ? (
        <ErrorState
          title={i18n.t('common.loadFailed')}
          detail={i18n.t(describeError(sales.error))}
          retryLabel={i18n.t('common.retry')}
          onRetry={() => void sales.refetch()}
          icon={<AlertTriangle size={30} />}
        />
      ) : rows.length === 0 ? (
        <p className="text-ar-base text-text-muted">{i18n.t('manager.items.empty')}</p>
      ) : (
        <>
          <ol className="flex flex-col">
            {shown.map((row, index) => (
              <li key={row.id ?? row.name_ar} className="flex flex-wrap items-baseline gap-x-12 gap-y-2 border-b border-line py-row">
                <Numeric className="text-num-sm text-text-muted">{i18n.int(index + 1)}</Numeric>
                <span className="min-w-0 flex-1 basis-field-min break-words text-ar-base font-medium">{row.name_ar}</span>
                <Numeric className="text-num-base">{`×${i18n.int(row.qty)}`}</Numeric>
                <Numeric className="text-num-md font-semibold">{i18n.money(BigInt(row.total_minor))}</Numeric>
                {row.left_minor === null ? null : (
                  <span className={BigInt(row.left_minor) < 0n ? 'basis-full text-ar-sm text-danger' : 'basis-full text-ar-sm text-text-muted'}>
                    {i18n.t('manager.items.left', { amount: i18n.money(BigInt(row.left_minor)) })}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {rows.length > SHOWN ? (
            <Button variant="secondary" className="self-start" onClick={() => setAll((value) => !value)}>
              {all ? i18n.t('manager.items.showTop') : i18n.t('manager.items.showAll', { count: i18n.int(rows.length) })}
            </Button>
          ) : null}
          <p className="text-ar-sm text-text-muted">{i18n.t('manager.items.note')}</p>
        </>
      )}
    </section>
  );
}
