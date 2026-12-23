/**
 * The manager's code on a refund (batch 85).
 *
 * The manager sets a limit and a code. A refund that takes a bill past the limit
 * asks for the code, checked here against its hash, so it works with the line
 * down. It stops a refund nobody was asked about; it is not a lock on the tablet.
 */
import { verifyPin } from '@/db';
import { DomainError } from '@/domain';

export interface RefundRule {
  limitMinor: bigint;
  pinHash: string;
  pinSalt: string;
}

export function readRefundRule(value: unknown): RefundRule | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const { limit_minor: limit, code_hash: pinHash, code_salt: pinSalt } = row;
  if (typeof limit !== 'string' || !/^\d+$/.test(limit) || typeof pinHash !== 'string' || typeof pinSalt !== 'string') return null;
  return { limitMinor: BigInt(limit), pinHash, pinSalt };
}

/** All the bill has given back counts, or a large refund would pass as small ones. */
export function needsCode(rule: RefundRule | null, alreadyBack: bigint, amount: bigint): boolean {
  return rule !== null && amount > 0n && alreadyBack + amount > rule.limitMinor;
}

export const REFUND_TRIES_KEY = 'refundCodeTries';
export const MOST_TRIES = 5;
const WAIT_MS = 10 * 60_000;

export interface CodeTries {
  wrong: number;
  /** No code is looked at before this time. */
  until: number;
}

export interface TriesStore {
  get(): Promise<CodeTries | undefined>;
  set(tries: CodeTries): Promise<void>;
}

/** Throws unless the code is right. The count is on the device, so closing the page does not clear it. */
export async function checkRefundCode(code: string, rule: RefundRule, store: TriesStore, now = Date.now()): Promise<void> {
  const tries = (await store.get()) ?? { wrong: 0, until: 0 };
  if (now < tries.until) throw new DomainError('refund_code_locked', 'Too many wrong codes; wait before the next.');
  if (await verifyPin(code, rule)) {
    await store.set({ wrong: 0, until: 0 });
    return;
  }
  const wrong = tries.wrong + 1;
  await store.set(wrong >= MOST_TRIES ? { wrong: 0, until: now + WAIT_MS } : { wrong, until: 0 });
  throw new DomainError('refund_code_wrong', 'That is not the manager\'s code.');
}
