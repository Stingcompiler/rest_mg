'use client';

/**
 * The drawer: cash that moves without a sale (batch 74).
 *
 * Fuel for the generator, a gas cylinder and an employee's advance all come out
 * of the till's drawer; a customer's repayment goes in. Until now none of it had
 * a place, so an honest shift closed short. Works with the line down: everything
 * here is saved on the device first.
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, HandCoins, Undo2, Wallet } from 'lucide-react';

import { AppHeader, Badge, Button, ConfirmDialog, EmptyState, Numeric, SegmentedControl, TextField } from '@/components';
import { customerRepository, orderRepository, type CustomerRecord, type SettlementRecord } from '@/db';
import {
  CASH_OUT_KINDS,
  DomainError,
  isCashIn,
  isUndoable,
  needsNote,
  signedAmount,
  type CashMovementKind,
  type CashMovementSnapshot,
} from '@/domain';
import { formatTime, useI18n } from '@/i18n';
import { digitsOnly } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';
import { MAX_REFERENCE_LENGTH, isUsableReference } from './paymentReference';
import { PosRail } from './PosRail';
import { usePos } from './PosProvider';

type OpenForm = 'out' | 'in' | 'settle' | null;

function useDescribe() {
  const i18n = useI18n();
  return (caught: unknown) =>
    i18n.t((caught instanceof DomainError ? `error.${caught.code}` : 'error.unknown') as Parameters<typeof i18n.t>[0]);
}

export function DrawerScreen() {
  const pos = usePos();
  const i18n = useI18n();
  const describe = useDescribe();
  const [form, setForm] = useState<OpenForm>(null);
  const [undoing, setUndoing] = useState<CashMovementSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shift = pos.shift;
  const movements = [...(shift.toSnapshot().movements ?? [])].reverse();

  const undo = async () => {
    if (!undoing) return;
    setError(null);
    try {
      await pos.voidMovement(undoing.id);
    } catch (caught) {
      setError(describe(caught));
    }
    setUndoing(null);
  };

  return (
    <div className="flex h-dvh bg-bg text-text" dir={i18n.dir}>
      <PosRail active="drawer" />
      <div className="flex min-w-0 flex-1 flex-col pb-mobile-nav md:pb-0">
        <AppHeader title={i18n.t('pos.drawer.title')} />
        <main className="min-h-0 flex-1 overflow-y-auto p-16">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-16">
            <div className="flex flex-col gap-4 border-b border-line pb-16">
              <span className="text-ar-sm text-text-muted">{i18n.t('pos.shift.expectedCash')}</span>
              <Numeric className="self-start text-num-4xl font-semibold">{i18n.money(shift.expectedCash())}</Numeric>
              <span className="text-ar-sm text-text-muted">{i18n.t('pos.drawer.description')}</span>
            </div>

            <div className="grid grid-cols-1 gap-10 sm:grid-cols-3">
              <Button variant="primary" size="xl" onClick={() => setForm('out')}>
                <span className="flex items-center justify-center gap-8"><ArrowUpFromLine size={20} />{i18n.t('pos.drawer.takeOut')}</span>
              </Button>
              <Button variant="secondary" size="xl" onClick={() => setForm('in')}>
                <span className="flex items-center justify-center gap-8"><ArrowDownToLine size={20} />{i18n.t('pos.drawer.putIn')}</span>
              </Button>
              <Button variant="secondary" size="xl" onClick={() => setForm('settle')}>
                <span className="flex items-center justify-center gap-8"><HandCoins size={20} />{i18n.t('pos.drawer.collect')}</span>
              </Button>
            </div>

            {error ? <p role="alert" className="text-ar-base text-danger">{error}</p> : null}

            {movements.length === 0 ? (
              <EmptyState title={i18n.t('pos.drawer.empty')} icon={<Wallet size={30} />} />
            ) : (
              <ul className="flex flex-col">
                {movements.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-12 gap-y-4 border-b border-line py-row-lg">
                    <div className="flex min-w-0 flex-1 basis-field-min flex-col">
                      <span className={row.isVoid ? 'text-ar-base text-text-muted line-through' : 'text-ar-base font-medium'}>
                        {i18n.t(`drawer.kind.${row.kind}` as const)}
                      </span>
                      <span className="break-words text-ar-sm text-text-muted">
                        {[row.note, formatTime(new Date(row.takenAt))].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    {row.isVoid ? <Badge label={i18n.t('pos.drawer.voided')} /> : null}
                    <Numeric
                      className={
                        row.isVoid
                          ? 'text-num-lg text-text-muted line-through'
                          : isCashIn(row.kind)
                            ? 'text-num-lg font-semibold text-success'
                            : 'text-num-lg font-semibold text-danger'
                      }
                    >
                      {i18n.money(row.isVoid ? row.amountMinor : signedAmount(row))}
                    </Numeric>
                    {!row.isVoid && isUndoable(row.kind) ? (
                      <Button variant="quietDanger" onClick={() => setUndoing(row)}>
                        <span className="flex items-center gap-6"><Undo2 size={16} />{i18n.t('pos.drawer.void')}</span>
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </main>
      </div>

      {form === 'out' || form === 'in' ? <MovementDialog direction={form} onClose={() => setForm(null)} /> : null}
      {form === 'settle' ? <SettleDialog onClose={() => setForm(null)} /> : null}
      <ConfirmDialog
        open={undoing !== null}
        title={i18n.t('pos.drawer.voidTitle')}
        body={undoing ? i18n.t('pos.drawer.voidBody', { amount: i18n.money(undoing.amountMinor) }) : undefined}
        confirmLabel={i18n.t('pos.drawer.void')}
        cancelLabel={i18n.t('common.back')}
        onCancel={() => setUndoing(null)}
        onConfirm={() => void undo()}
      />
    </div>
  );
}

function Sheet({ title, onClose, onSubmit, children }: { title: string; onClose(): void; onSubmit(): void; children: React.ReactNode }) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="relative flex max-h-[90vh] w-full max-w-md flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-16 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{title}</h2>
        {children}
      </form>
    </div>
  );
}

function MovementDialog({ direction, onClose }: { direction: 'out' | 'in'; onClose(): void }) {
  const pos = usePos();
  const i18n = useI18n();
  const describe = useDescribe();
  const [kind, setKind] = useState<CashMovementKind>(direction === 'in' ? 'deposit' : 'purchases');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await pos.moveCash({ kind, amountMinor: BigInt(amount || '0'), note });
      onClose();
    } catch (caught) {
      setError(describe(caught));
      setBusy(false);
    }
  };

  return (
    <Sheet title={i18n.t(direction === 'in' ? 'pos.drawer.putIn' : 'pos.drawer.takeOut')} onClose={onClose} onSubmit={() => void save()}>
      <TextField
        autoFocus
        label={i18n.t('pos.drawer.amount')}
        inputMode="numeric"
        dir="ltr"
        value={amount}
        onChange={(event) => setAmount(digitsOnly(event.target.value).slice(0, 12))}
      />
      {direction === 'out' ? (
        <div role="radiogroup" aria-label={i18n.t('pos.drawer.reason')} className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          {CASH_OUT_KINDS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={kind === option}
              onClick={() => setKind(option)}
              className={
                kind === option
                  ? 'min-h-control-lg rounded-md border border-accent bg-accent px-12 text-ar-base font-semibold text-text-on-accent'
                  : 'min-h-control-lg rounded-md border border-line bg-surface-2 px-12 text-ar-base'
              }
            >
              {i18n.t(`drawer.kind.${option}` as const)}
            </button>
          ))}
        </div>
      ) : null}
      <TextField
        label={i18n.t(kind === 'advance' ? 'pos.drawer.noteAdvance' : 'pos.drawer.note')}
        requirement={needsNote(kind) ? undefined : 'optional'}
        maxLength={120}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {error ? <p role="alert" className="text-ar-sm text-danger">{error}</p> : null}
      <div className="grid grid-cols-[1.4fr_1fr] gap-10">
        <Button type="submit" variant="primary" disabled={busy || !amount}>{i18n.t('pos.drawer.save')}</Button>
        <Button variant="secondary" onClick={onClose}>{i18n.t('common.cancel')}</Button>
      </div>
    </Sheet>
  );
}

function SettleDialog({ onClose }: { onClose(): void }) {
  const pos = usePos();
  const i18n = useI18n();
  const describe = useDescribe();
  const [owing, setOwing] = useState<CustomerRecord[] | null>(null);
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState<CustomerRecord | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SettlementRecord['method']>('cash');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The reference the cashier was told is already on a bill (batch 73).
  const [warned, setWarned] = useState('');

  useEffect(() => {
    void customerRepository
      .list()
      .then((all) => setOwing(all.filter((row) => BigInt(row.balanceMinor ?? '0') > 0n)))
      .catch(() => setOwing([]));
  }, []);

  const save = async () => {
    if (!customer || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (method !== 'cash' && warned !== reference) {
        const use = await orderRepository.findReference(reference).catch(() => null);
        if (use) {
          setWarned(reference);
          setError(i18n.t('pos.drawer.referenceRepeated', { number: use.orderNumber }));
          setBusy(false);
          return;
        }
      }
      await pos.settleDebt({ customer, amountMinor: BigInt(amount || '0'), method, reference });
      onClose();
    } catch (caught) {
      setError(describe(caught));
      setBusy(false);
    }
  };

  if (!customer) {
    const term = search.trim();
    const shown = (owing ?? []).filter((row) => !term || row.name.includes(term) || row.phone.includes(term));
    return (
      <Sheet title={i18n.t('pos.drawer.collect')} onClose={onClose} onSubmit={() => undefined}>
        <TextField label={i18n.t('pos.payment.searchCustomer')} value={search} onChange={(event) => setSearch(event.target.value)} />
        {owing !== null && shown.length === 0 ? (
          <p className="text-ar-base text-text-muted">{i18n.t('pos.drawer.nobodyOwes')}</p>
        ) : null}
        <div className="flex flex-col gap-6">
          {shown.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setCustomer(row)}
              className="flex min-h-control-xl items-center justify-between gap-12 rounded-lg border border-line bg-surface-2 px-14 text-start"
            >
              <span className="min-w-0 break-words text-ar-base font-medium">{row.name}</span>
              <Numeric className="text-num-base text-credit">{i18n.money(BigInt(row.balanceMinor ?? '0'))}</Numeric>
            </button>
          ))}
        </div>
        <Button variant="secondary" onClick={onClose}>{i18n.t('common.cancel')}</Button>
      </Sheet>
    );
  }

  const balance = BigInt(customer.balanceMinor ?? '0');
  return (
    <Sheet title={i18n.t('pos.drawer.collectFrom', { name: customer.name })} onClose={onClose} onSubmit={() => void save()}>
      <div className="flex items-baseline justify-between gap-12">
        <span className="text-ar-base text-text-muted">{i18n.t('customers.balance')}</span>
        <Numeric className="text-num-xl font-semibold text-credit">{i18n.money(balance)}</Numeric>
      </div>
      <TextField
        autoFocus
        label={i18n.t('customers.settleAmount')}
        inputMode="numeric"
        dir="ltr"
        value={amount}
        onChange={(event) => setAmount(digitsOnly(event.target.value).slice(0, 12))}
      />
      <Button variant="secondary" onClick={() => setAmount(balance.toString())}>{i18n.t('pos.drawer.wholeBalance')}</Button>
      <SegmentedControl<SettlementRecord['method']>
        ariaLabel={i18n.t('customers.settleMethod')}
        value={method}
        onChange={setMethod}
        options={(['cash', 'bank', 'wallet'] as const).map((value) => ({ value, label: i18n.t(`pos.payment.${value}` as const) }))}
      />
      {method === 'cash' ? null : (
        <TextField
          label={i18n.t('pos.payment.referenceTitle')}
          dir="ltr"
          maxLength={MAX_REFERENCE_LENGTH}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      )}
      <span className="text-ar-sm text-text-muted">{i18n.t(method === 'cash' ? 'pos.drawer.cashNote' : 'pos.drawer.transferNote')}</span>
      {error ? <p role="alert" className="text-ar-sm text-danger">{error}</p> : null}
      <div className="grid grid-cols-[1.4fr_1fr] gap-10">
        <Button type="submit" variant="primary" disabled={busy || !amount || (method !== 'cash' && !isUsableReference(reference))}>
          {i18n.t(warned && warned === reference ? 'pos.payment.referenceAnyway' : 'customers.settle')}
        </Button>
        <Button variant="secondary" onClick={onClose}>{i18n.t('common.cancel')}</Button>
      </div>
    </Sheet>
  );
}
