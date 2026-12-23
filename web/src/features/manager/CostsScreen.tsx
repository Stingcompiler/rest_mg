'use client';

/**
 * What each dish costs to make and what is left of its price (batch 75).
 *
 * The cost is the manager's own estimate, typed here: there are no recipes and
 * no stock behind it, and the page says so. Dishes under the limit come first.
 */
import { useState } from 'react';
import { AlertTriangle, Calculator } from 'lucide-react';

import { Badge, EmptyState, ErrorState, LoadingList, Numeric, TextField } from '@/components';
import { formatDate, useI18n } from '@/i18n';
import { describeError } from '@/lib/describeError';
import { digitsOnly } from '@/lib/digits';
import { ManagerShell } from './ManagerShell';
import { useCosts, useSetCost, useSetMarginLimit } from './hooks';
import type { CostRow } from './api';

export function CostsScreen() {
  const i18n = useI18n();
  const costs = useCosts();
  const data = costs.data;

  return (
    <ManagerShell title={i18n.t('manager.costs.title')} description={i18n.t('manager.costs.pageDescription')}>
      {costs.isLoading ? (
        <LoadingList rows={6} rowClassName="h-control-xl" />
      ) : !data ? (
        <ErrorState
          title={i18n.t('common.loadFailed')}
          detail={i18n.t(describeError(costs.error))}
          retryLabel={i18n.t('common.retry')}
          onRetry={() => void costs.refetch()}
          icon={<AlertTriangle size={30} />}
        />
      ) : data.items.length === 0 ? (
        <EmptyState title={i18n.t('catalog.empty')} icon={<Calculator size={30} />} />
      ) : (
        <div className="flex flex-col gap-16">
          <div className="flex flex-wrap items-end justify-between gap-16 border-b border-line pb-16">
            <LimitField key={data.min_margin_percent ?? 'none'} value={data.min_margin_percent} />
            <div className="flex flex-wrap gap-8">
              {data.low_count > 0 ? <Badge label={i18n.plural('manager.costs.low', data.low_count)} tone="danger" /> : null}
              {data.without_cost > 0 ? <Badge label={i18n.plural('manager.costs.withoutCost', data.without_cost)} tone="warning" /> : null}
              {data.low_count === 0 && data.without_cost === 0 ? <Badge label={i18n.t('manager.costs.allGood')} tone="success" /> : null}
            </div>
          </div>
          <div className="flex flex-col">
            {data.items.map((row) => <Row key={`${row.id}:${row.cost_minor ?? ''}`} row={row} />)}
          </div>
        </div>
      )}
    </ManagerShell>
  );
}

function LimitField({ value }: { value: number | null }) {
  const i18n = useI18n();
  const save = useSetMarginLimit();
  const [raw, setRaw] = useState(value === null ? '' : String(value));
  const commit = () => {
    const next = raw === '' || Number(raw) === 0 ? null : Math.min(Number(raw), 95);
    if (next !== value) save.mutate(next);
  };
  return (
    <TextField
      label={i18n.t('manager.costs.limit')}
      inputMode="numeric"
      dir="ltr"
      value={raw}
      disabled={save.isPending}
      onChange={(event) => setRaw(digitsOnly(event.target.value).slice(0, 2))}
      onBlur={commit}
      onKeyDown={(event) => event.key === 'Enter' && commit()}
    />
  );
}

function Row({ row }: { row: CostRow }) {
  const i18n = useI18n();
  const save = useSetCost();
  const [raw, setRaw] = useState(row.cost_minor ?? '');
  const commit = () => {
    const next = raw === '' ? null : raw;
    if (next !== row.cost_minor) save.mutate({ id: row.id, cost: next });
  };
  return (
    <div className="flex flex-wrap items-center gap-x-16 gap-y-8 border-b border-line py-row">
      <div className="flex min-w-0 flex-1 basis-field-min flex-col">
        <span className="break-words text-ar-base font-medium">{row.name_ar}</span>
        <span className="text-ar-xs text-text-muted">
          {row.category_ar}
          {row.cost_updated_at ? (
            <> · <span className="whitespace-nowrap">{i18n.t('manager.costs.updated', { date: formatDate(new Date(row.cost_updated_at)) })}</span></>
          ) : null}
        </span>
      </div>
      <div className="flex flex-col">
        <span className="text-ar-xs text-text-muted">{i18n.t('catalog.price')}</span>
        <Numeric className="self-start text-num-base font-semibold">{i18n.money(BigInt(row.price_minor))}</Numeric>
      </div>
      <TextField
        size={8}
        aria-label={i18n.t('manager.costs.costOf', { name: row.name_ar })}
        placeholder={i18n.t('manager.costs.cost')}
        inputMode="numeric"
        dir="ltr"
        value={raw}
        disabled={save.isPending}
        onChange={(event) => setRaw(digitsOnly(event.target.value).slice(0, 12))}
        onBlur={commit}
        onKeyDown={(event) => event.key === 'Enter' && commit()}
      />
      <span className="w-price-field">
        {row.margin_percent === null ? (
          <span className="text-ar-sm text-text-muted">{i18n.t('manager.costs.noCost')}</span>
        ) : (
          <Badge
            label={i18n.t(row.margin_percent < 0 ? 'manager.costs.loss' : 'manager.costs.margin', { percent: i18n.int(Math.abs(row.margin_percent)) })}
            tone={row.low ? 'danger' : 'success'}
          />
        )}
      </span>
    </div>
  );
}
