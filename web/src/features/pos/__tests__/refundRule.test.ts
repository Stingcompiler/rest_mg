/** The manager's code on a refund, checked on the device (batch 85). */
import { describe, expect, it } from 'vitest';

import { hashPin } from '@/db';
import { MOST_TRIES, checkRefundCode, needsCode, readRefundRule, type CodeTries } from '../refundRule';

async function setUp() {
  const { pinHash, pinSalt } = await hashPin('246810');
  const rule = readRefundRule({ limit_minor: '5000', code_hash: pinHash, code_salt: pinSalt })!;
  let tries: CodeTries | undefined;
  const store = { get: async () => tries, set: async (next: CodeTries) => void (tries = next) };
  return { rule, store };
}

describe('a refund rule', () => {
  it('counts everything the bill has given back, so parts do not pass under it', async () => {
    const { rule } = await setUp();
    expect([needsCode(rule, 0n, 5_000n), needsCode(rule, 0n, 5_001n), needsCode(rule, 4_000n, 2_000n)]).toEqual([false, true, true]);
    expect(needsCode(null, 0n, 1_000_000n)).toBe(false);
  });
  it('is none when the manager set none, or it cannot be read', () => {
    for (const bad of [null, undefined, {}, { limit_minor: 'x', code_hash: 'a', code_salt: 'b' }]) expect(readRefundRule(bad)).toBeNull();
  });
});

describe('the code', () => {
  it('is taken when right, and refused when wrong', async () => {
    const { rule, store } = await setUp();
    await expect(checkRefundCode('111111', rule, store)).rejects.toMatchObject({ code: 'refund_code_wrong' });
    await expect(checkRefundCode('246810', rule, store)).resolves.toBeUndefined();
  });
  it('cannot be guessed at the till: a few tries, then a wait', async () => {
    const { rule, store } = await setUp();
    for (let n = 0; n < MOST_TRIES; n += 1) await checkRefundCode('111111', rule, store, 0).catch(() => undefined);
    await expect(checkRefundCode('246810', rule, store, 1_000)).rejects.toMatchObject({ code: 'refund_code_locked' });
    await expect(checkRefundCode('246810', rule, store, 11 * 60_000)).resolves.toBeUndefined();
  });
});
