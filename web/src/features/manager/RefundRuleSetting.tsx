'use client';

/** When the till asks for the manager's code before giving money back (batch 85). */
import { useState } from 'react';

import { Button, TextField } from '@/components';
import { useI18n } from '@/i18n';
import { describeError } from '@/lib/describeError';
import { digitsOnly } from '@/lib/digits';
import { useRefundRule, useSetRefundRule } from './hooks';
import type { RefundRule } from './api';

const SHORTEST = 6;

export function RefundRuleSetting() {
  const i18n = useI18n();
  const rule = useRefundRule();
  const [open, setOpen] = useState(false);
  if (!rule.data) return null;
  const limit = rule.data.limit_minor;
  return (
    <section className="mb-32 flex flex-col gap-12" aria-labelledby="refund-rule">
      <div className="flex flex-wrap items-center gap-x-16 gap-y-8">
        <div className="flex min-w-0 flex-1 basis-field-min flex-col">
          <h2 id="refund-rule" className="text-ar-lg font-semibold">{i18n.t('manager.refundRule.title')}</h2>
          <p className="text-ar-base text-text-muted">
            {limit === null ? i18n.t('manager.refundRule.off') : i18n.t('manager.refundRule.on', { amount: i18n.money(BigInt(limit)) })}
          </p>
        </div>
        {open ? null : <Button variant="secondary" onClick={() => setOpen(true)}>{i18n.t('manager.refundRule.change')}</Button>}
      </div>
      {open ? <RuleForm rule={rule.data} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function RuleForm({ rule, onClose }: { rule: RefundRule; onClose(): void }) {
  const i18n = useI18n();
  const save = useSetRefundRule();
  const [limit, setLimit] = useState(rule.limit_minor ?? '');
  const [code, setCode] = useState('');
  const codeReady = code === '' ? rule.has_code : code.length >= SHORTEST;
  const send = (next: Parameters<typeof save.mutate>[0]) => save.mutate(next, { onSuccess: onClose });
  return (
    <form
      noValidate
      className="flex max-w-lg flex-col gap-14"
      onSubmit={(event) => {
        event.preventDefault();
        if (limit !== '' && codeReady) send({ limit_minor: limit, ...(code ? { code } : {}) });
      }}
    >
      <TextField
        label={i18n.t('manager.refundRule.limit')}
        inputMode="numeric"
        dir="ltr"
        value={limit}
        onChange={(event) => setLimit(digitsOnly(event.target.value).slice(0, 12))}
      />
      <div className="flex flex-col gap-4">
        <TextField
          label={i18n.t(rule.has_code ? 'manager.refundRule.newCode' : 'manager.refundRule.code')}
          type="password"
          autoComplete="new-password"
          inputMode="numeric"
          dir="ltr"
          value={code}
          onChange={(event) => setCode(digitsOnly(event.target.value).slice(0, 12))}
        />
        <p className="text-ar-sm text-text-muted">{i18n.t('manager.refundRule.note')}</p>
      </div>
      {save.isError ? <p role="alert" className="text-ar-sm text-danger">{i18n.t(describeError(save.error))}</p> : null}
      <div className="flex flex-wrap gap-10">
        <Button type="submit" disabled={save.isPending || limit === '' || !codeReady}>{i18n.t('common.save')}</Button>
        <Button variant="secondary" onClick={onClose}>{i18n.t('common.cancel')}</Button>
        {rule.has_code ? (
          <Button variant="quietDanger" disabled={save.isPending} onClick={() => send({ limit_minor: null })}>{i18n.t('manager.refundRule.stop')}</Button>
        ) : null}
      </div>
    </form>
  );
}
