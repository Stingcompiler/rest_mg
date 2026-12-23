'use client';

/** Every amount given back: which bill, how much, why, and who gave it (batch 81). */
import { useState } from 'react';

import { Badge, Numeric, Pager } from '@/components';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { pageWindow } from '@/lib/paging';
import { useRefunds } from './hooks';

const PAGE_SIZE = 10;

export function RefundsList() {
  const i18n = useI18n();
  const [offset, setOffset] = useState(0);
  const refunds = useRefunds({ limit: PAGE_SIZE, offset });
  // Nothing given back is nothing to read: the section is not drawn.
  if (!refunds.data || refunds.data.total === 0) return null;
  return (
    <section className="mb-32 flex flex-col" aria-labelledby="refunds">
      <h2 id="refunds" className="pb-8 text-ar-lg font-semibold">{i18n.t('manager.refunds.title')}</h2>
      {refunds.data.results.map((row) => (
        <div key={row.id} className="flex flex-wrap items-baseline gap-x-12 gap-y-2 border-b border-line py-row">
          <span dir="ltr"><Numeric className="text-num-md font-semibold">{row.order_number}</Numeric></span>
          <span className="min-w-0 flex-1 basis-field-min break-words text-ar-base">{row.reason}</span>
          <Numeric className="text-num-md font-semibold text-danger">{i18n.money(BigInt(row.amount_minor))}</Numeric>
          <span className="basis-full text-ar-sm text-text-muted">
            {[
              i18n.t(row.method === 'credit' ? 'pos.refund.offDebt' : (`pos.payment.${row.method}` as const)),
              row.by_name,
              row.lines.map((line) => `${i18n.int(line.qty)}× ${line.name_ar}`).join('، '),
            ].filter(Boolean).join(' — ')}
          </span>
          {row.approved === null ? null : (
            <Badge label={i18n.t(row.approved ? 'manager.refunds.approved' : 'manager.refunds.unapproved')} tone={row.approved ? 'success' : 'danger'} />
          )}
          <Numeric className="whitespace-nowrap text-num-sm text-text-muted">
            {`${formatDate(new Date(row.taken_at))} ${formatTime(new Date(row.taken_at))}`}
          </Numeric>
        </div>
      ))}
      <Pager window={pageWindow(refunds.data.total, PAGE_SIZE, offset)} onOffset={setOffset} busy={refunds.isFetching} />
    </section>
  );
}
