'use client';

/**
 * Customers and what they owe.
 *
 * Credit was always recorded on the bill; what was missing was somebody to point
 * at, and any way to collect. This is both: a list ordered by who owes most, a
 * statement showing every credit sale and every repayment, and the button that
 * records money coming back.
 *
 * Repayment never edits the sale. It is its own line, and the balance is the
 * difference — so a bill from last month still reads exactly as it happened.
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Receipt, UserPlus, Wallet, X } from 'lucide-react';

import { Button, ConfirmDialog, EmptyState, ErrorState, IconButton, LoadingList, Pager, SegmentedControl, TextField, required, useFieldErrors } from '@/components';
import { useModalDialog } from '@/lib/useModalDialog';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { pageWindow } from '@/lib/paging';
import { ManagerShell } from './ManagerShell';
import {
  useCreateCustomer,
  useCustomers,
  useRetireCustomer,
  useSettleCustomer,
  useStatement,
  useUpdateCustomer,
} from './hooks';
import { cn } from '@/lib/cn';
import { digitsOnly } from '@/lib/digits';
import type { Aging, Customer } from './api';
import { describeError } from '@/lib/describeError';

/** Receivables are worked from the top; a screenful at a time is enough. */
const PAGE_SIZE = 25;
/** A statement is read newest-first; a dozen lines fills the sheet. */
const STATEMENT_PAGE_SIZE = 12;

const inputClass =
  'min-h-control-lg rounded-md border border-line bg-surface px-12 text-ar-base text-text outline-none focus-visible:border-accent';

type Show = 'all' | 'owing' | 'late';

export function CustomersScreen() {
  const i18n = useI18n();
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [openStatement, setOpenStatement] = useState<Customer | null>(null);
  const [offset, setOffset] = useState(0);
  const customers = useCustomers({
    q: search || undefined,
    owing: show === 'owing' || undefined,
    late: show === 'late' || undefined,
    limit: PAGE_SIZE,
    offset,
  });

  // A new search is a different list; page 3 of the old one means nothing.
  useEffect(() => {
    setOffset(0);
  }, [search, show]);

  const rows = customers.data?.results ?? [];
  // From the server, covering every customer the filter matched. Adding up the
  // rows on screen would quietly drop everyone on the pages behind this one.
  const outstanding = BigInt(customers.data?.outstanding_minor ?? '0');

  return (
    <ManagerShell title={i18n.t('customers.title')} description={i18n.t('customers.pageDescription')}>
      <div className="flex flex-col gap-16">
        {/* The total and its filters as the head of the list, not a box of their own (batch 56). */}
        <div className="flex flex-wrap items-end justify-between gap-12 border-b border-line pb-16">
          <div className="flex flex-col gap-2">
            <span className="text-ar-sm text-text-muted">{i18n.t('customers.totalOutstanding')}</span>
            <span className="numeric text-num-2xl font-semibold text-credit">{i18n.money(outstanding)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-10">
            <TextField
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={i18n.t('customers.search')}
              aria-label={i18n.t('customers.search')}
            />
            <SegmentedControl
              options={[
                { value: 'all', label: i18n.t('customers.all') },
                { value: 'owing', label: i18n.t('customers.owingOnly') },
                { value: 'late', label: i18n.t('customers.lateOnly') },
              ]}
              value={show}
              onChange={(next) => setShow(next as Show)}
              ariaLabel={i18n.t('customers.show')}
            />
          </div>
        </div>

        {customers.data && outstanding > 0n ? <AgingBar aging={customers.data.aging} /> : null}

        <AddCustomerForm />

        {customers.isLoading ? (
          <LoadingList rows={4} rowClassName="h-control-xl" />
        ) : customers.isError ? (
          <ErrorState
          title={i18n.t('common.loadFailed')}
          detail={i18n.t(describeError(customers.error))}
          retryLabel={i18n.t('common.retry')}
          onRetry={() => void customers.refetch()}
          icon={<AlertTriangle size={30} />}
        />
        ) : rows.length === 0 ? (
          <EmptyState title={i18n.t(show === 'all' ? 'customers.empty' : show === 'late' ? 'customers.noneLate' : 'customers.noneOwing')} icon={<Wallet size={30} />} />
        ) : (
          <div className="flex flex-col">
            {rows.map((person) => (
              <CustomerRow key={person.id} person={person} onStatement={() => setOpenStatement(person)} />
            ))}
            <Pager
              window={pageWindow(customers.data?.total ?? 0, PAGE_SIZE, offset)}
              onOffset={setOffset}
              busy={customers.isFetching}
            />
          </div>
        )}
      </div>

      {openStatement ? (
        <StatementSheet customer={openStatement} onClose={() => setOpenStatement(null)} />
      ) : null}
    </ManagerShell>
  );
}

const AGES = ['week', 'month', 'two_months', 'older'] as const;

/** What is owed by how long it has been owed: old debt is the debt that is lost. */
function AgingBar({ aging }: { aging: Aging }) {
  const i18n = useI18n();
  return (
    <dl className="grid grid-cols-2 gap-x-16 gap-y-12 border-b border-line pb-16 sm:grid-cols-4">
      {AGES.map((age) => {
        const amount = BigInt(aging[age]);
        const old = age === 'two_months' || age === 'older';
        return (
          <div key={age} className="flex flex-col gap-2">
            <dt className="text-ar-sm text-text-muted">{i18n.t(`customers.age.${age}`)}</dt>
            <dd className={cn('numeric self-start text-num-lg font-semibold', amount === 0n ? 'text-text-muted' : old ? 'text-danger' : 'text-text')}>
              {i18n.money(amount)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function AddCustomerForm() {
  const i18n = useI18n();
  const create = useCreateCustomer();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The name is the one thing a customer cannot be without; the phone is for
  // a call or a statement and may come later (batch 62).
  const fields = useFieldErrors<{ name: string }>({ name: required(i18n.t('customers.nameRequired')) });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!fields.submit({ name })) return;
    create.mutate(
      { name: name.trim(), phone: phone.trim() },
      {
        onSuccess: () => {
          setName('');
          setPhone('');
          fields.clear();
        },
        onError: (caught) => setError(i18n.t(describeError(caught))),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-12 border-b border-line pb-16">
      <div className="min-w-0 flex-1">
        <TextField
          label={i18n.t('customers.name')}
          value={name}
          error={fields.errors.name}
          onChange={(e) => {
            setName(e.target.value);
            fields.change('name', e.target.value);
          }}
          onBlur={(e) => fields.blur('name', e.target.value)}
        />
      </div>
      <div className="min-w-0 flex-1">
        <TextField
          label={i18n.t('customers.phone')}
          requirement="optional"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          dir="ltr"
          inputMode="tel"
        />
      </div>
      {/* The label's height (and its error line) differ by field; the button
          is pushed below the label row so it sits level with the inputs. */}
      <Button type="submit" variant="primary" disabled={create.isPending} className="mt-28">
        <span className="flex items-center gap-6">
          <UserPlus size={18} />
          {i18n.t('customers.create')}
        </span>
      </Button>
      {error ? <span className="w-full text-ar-sm text-danger">{error}</span> : null}
    </form>
  );
}

function CustomerRow({ person, onStatement }: { person: Customer; onStatement: () => void }) {
  const i18n = useI18n();
  const retire = useRetireCustomer();
  // Stopping asks first: it is a quiet button now (batch 56), easy to press by mistake (batch 58).
  const [confirming, setConfirming] = useState(false);
  const balance = BigInt(person.balance_minor);

  return (
    // A line of a ledger, the whole name readable: it was a box and cut a long name to «…» (batch 56).
    <div className="flex flex-wrap items-center gap-x-16 gap-y-8 border-b border-line py-row-lg">
      <div className="flex min-w-0 flex-1 basis-field-min flex-col">
        <span className="break-words text-ar-base font-medium">{person.name}</span>
        {person.phone ? (
          <span className="numeric self-start text-ar-sm text-text-muted" dir="ltr">{person.phone}</span>
        ) : null}
        {typeof person.oldest_days === 'number' ? (
          <span className={person.oldest_days > 30 ? 'text-ar-sm text-danger' : 'text-ar-sm text-text-muted'}>
            {person.oldest_days === 0 ? i18n.t('customers.oldestToday') : i18n.plural('customers.oldest', person.oldest_days)}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col items-end">
        <span className="text-ar-xs text-text-muted">{i18n.t('customers.balance')}</span>
        <span className={balance > 0n ? 'numeric text-num-lg font-semibold text-credit' : 'numeric text-num-lg text-text-muted'}>
          {i18n.money(balance)}
        </span>
        {person.credit_limit_minor === null ? null : (
          <span className={person.over_limit ? 'text-ar-sm font-medium text-danger' : 'text-ar-sm text-text-muted'}>
            {i18n.t(person.over_limit ? 'customers.overLimit' : 'customers.limitOf', { amount: i18n.money(BigInt(person.credit_limit_minor)) })}
          </span>
        )}
      </div>
      <div className="flex gap-8">
        <Button variant="secondary" onClick={onStatement}>
          <span className="flex items-center gap-6">
            <Receipt size={16} />
            {i18n.t('customers.statement')}
          </span>
        </Button>
        {person.is_active ? (
          <Button variant="quietDanger" onClick={() => setConfirming(true)} disabled={retire.isPending}>
            {i18n.t('customers.retire')}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        title={i18n.t('customers.retireTitle', { name: person.name })}
        body={i18n.t('customers.retireBody')}
        confirmLabel={i18n.t('customers.retire')}
        cancelLabel={i18n.t('common.back')}
        pending={retire.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => retire.mutate(person.id, { onSuccess: () => setConfirming(false) })}
      />
    </div>
  );
}

function StatementSheet({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  // Focus in, Tab kept inside, Escape out (batch 15).
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);
  const i18n = useI18n();
  const [lineOffset, setLineOffset] = useState(0);
  const statement = useStatement(customer.id, {
    limit: STATEMENT_PAGE_SIZE,
    offset: lineOffset,
  });
  const settle = useSettleCustomer();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  // A transfer or a wallet payment is matched against the bank's statement
  // later, so its reference is asked for, as on a bill (batch 60).
  const [reference, setReference] = useState('');
  const needsReference = method === 'bank' || method === 'wallet';
  // One key per repayment being recorded: a retry of the same amount and
  // method reuses it, so a repayment whose answer was lost is recorded once
  // (batch 43); a recorded one, or a changed amount, starts a new attempt.
  const attempt = useRef<{ what: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const current = statement.data?.customer ?? customer;
  const balance = BigInt(current.balance_minor);

  const record = () => {
    setError(null);
    setDone(false);
    const digits = amount.replace(/[^\d]/g, '');
    if (!digits || BigInt(digits) <= 0n) {
      setError(i18n.t('error.payment_invalid'));
      return;
    }
    if (needsReference && !reference.trim()) {
      setError(i18n.t('error.payment_reference_required'));
      return;
    }
    const what = `${customer.id}|${digits}|${method}|${needsReference ? reference.trim() : ''}`;
    if (attempt.current?.what !== what) attempt.current = { what, key: crypto.randomUUID() };
    settle.mutate(
      {
        id: customer.id,
        body: { amount_minor: digits, method, ...(needsReference ? { reference: reference.trim() } : {}) },
        attempt: attempt.current.key,
      },
      {
        onSuccess: () => {
          attempt.current = null;
          setAmount('');
          setReference('');
          setDone(true);
        },
        onError: (caught) => setError(i18n.t(describeError(caught))),
      },
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('customers.close')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={current.name}
        className="relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-xl border border-line bg-surface sm:rounded-xl"
      >
        <div className="flex flex-none items-center justify-between border-b border-line px-16 py-12">
          <div className="flex flex-col">
            <span className="text-ar-lg font-semibold">{current.name}</span>
            <span className="text-ar-sm text-text-muted">{i18n.t('customers.statement')}</span>
          </div>
          <IconButton variant="quiet" label={i18n.t('customers.close')} onClick={onClose}>
            <X size={22} />
          </IconButton>
        </div>

        <div className="flex flex-none justify-between gap-12 border-b border-line bg-surface-2 px-16 py-12">
          <Figure label={i18n.t('customers.owed')} value={i18n.money(BigInt(current.owed_minor))} />
          <Figure label={i18n.t('customers.settled')} value={i18n.money(BigInt(current.settled_minor))} />
          <Figure label={i18n.t('customers.balance')} value={i18n.money(balance)} strong />
        </div>

        <LimitField key={current.credit_limit_minor ?? 'none'} customer={current} />

        <div className="min-h-0 flex-1 overflow-y-auto p-16">
          {statement.isLoading ? (
            <LoadingList rows={3} rowClassName="h-control-lg" />
          ) : (statement.data?.results.length ?? 0) === 0 ? (
            <EmptyState title={i18n.t('customers.empty')} />
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {(statement.data?.results ?? []).map((line) => {
                const at = new Date(line.at);
                const isCharge = line.kind === 'charge';
                return (
                  <li key={`${line.kind}-${line.id}`} className="flex items-center gap-12 py-10">
                    <span className={isCharge ? 'text-ar-base text-credit' : 'text-ar-base text-success'}>
                      {i18n.t(isCharge ? 'customers.charge' : line.method === 'refund' ? 'customers.refundLine' : 'customers.settlementLine')}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ar-sm text-text-muted">
                      {isCharge && line.order_number
                        ? `${i18n.t('customers.order')} ${line.order_number}`
                        : line.reference}
                    </span>
                    <span className="numeric text-ar-xs text-text-muted">
                      {formatDate(at)} {formatTime(at)}
                    </span>
                    <span className={isCharge ? 'numeric text-num-base text-credit' : 'numeric text-num-base text-success'}>
                      {isCharge ? '+' : '−'}
                      {i18n.money(BigInt(line.amount_minor))}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <Pager
            window={pageWindow(statement.data?.total ?? 0, STATEMENT_PAGE_SIZE, lineOffset)}
            onOffset={setLineOffset}
            busy={statement.isFetching}
          />
        </div>

        {balance > 0n ? (
          <div className="flex flex-none flex-col gap-10 border-t border-line bg-surface-2 p-16">
            <span className="text-ar-md font-medium">{i18n.t('customers.settle')}</span>
            <div className="flex flex-wrap items-end gap-10">
              <label className="flex min-w-0 flex-1 flex-col gap-6 text-ar-sm text-text-muted">
                {i18n.t('customers.settleAmount')}
                <TextField value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" dir="ltr" />
              </label>
              <label className="flex flex-col gap-6 text-ar-sm text-text-muted">
                {i18n.t('customers.settleMethod')}
                <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="cash">{i18n.t('pos.payment.cash')}</option>
                  <option value="bank">{i18n.t('pos.payment.bank')}</option>
                  <option value="wallet">{i18n.t('pos.payment.wallet')}</option>
                </select>
              </label>
              {needsReference ? (
                <label className="flex min-w-0 basis-full flex-col gap-6 text-ar-sm text-text-muted">
                  {i18n.t('pos.payment.referenceTitle')}
                  <TextField
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder={i18n.t('pos.payment.referencePlaceholder')}
                    dir="ltr"
                  />
                </label>
              ) : null}
              <Button variant="primary" onClick={record} disabled={settle.isPending}>
                {i18n.t('customers.settle')}
              </Button>
            </div>
            {method === 'cash' ? <span className="text-ar-sm text-text-muted">{i18n.t('customers.settleCashNote')}</span> : null}
            {error ? <span className="text-ar-sm text-danger">{error}</span> : null}
            {done && !error ? <span className="text-ar-sm text-success">{i18n.t('customers.settled_ok')}</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The most this customer may owe. The till refuses a credit sale that would pass it. */
function LimitField({ customer }: { customer: Customer }) {
  const i18n = useI18n();
  const update = useUpdateCustomer();
  const [raw, setRaw] = useState(customer.credit_limit_minor ?? '');
  const changed = raw !== (customer.credit_limit_minor ?? '');
  return (
    <form
      className="flex flex-none flex-wrap items-end gap-10 border-b border-line px-16 py-12"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) update.mutate({ id: customer.id, body: { credit_limit_minor: raw === '' ? null : raw } });
      }}
    >
      <TextField
        label={i18n.t('customers.limit')}
        inputMode="numeric"
        dir="ltr"
        size={10}
        value={raw}
        onChange={(event) => setRaw(digitsOnly(event.target.value).slice(0, 12))}
      />
      <Button type="submit" variant="secondary" disabled={!changed || update.isPending}>{i18n.t('customers.saveLimit')}</Button>
      <span className="basis-full text-ar-sm text-text-muted">{i18n.t('customers.limitHint')}</span>
    </form>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-ar-xs text-text-muted">{label}</span>
      <span className={strong ? 'numeric text-num-lg font-semibold text-credit' : 'numeric text-num-base'}>{value}</span>
    </div>
  );
}
