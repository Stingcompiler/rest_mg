/**
 * Customers on the device.
 *
 * The server owns the list and it arrives with the menu pull. The till needs to
 * *name* who owes a credit sale, and to know about what they owe, with the line
 * down; it moves a balance by its own sales until the next pull corrects it.
 */
import { STORES } from '../schema';
import type { CustomerRecord } from '../records';
import { getAll, request, txDone } from '../idb';
import { openDatabase } from '../open';

export class CustomerRepository {
  constructor(private readonly dbName?: string) {}

  private db() {
    return openDatabase(this.dbName);
  }

  /** Replace what the pull sent, leaving anything it did not mention alone. */
  async applyPull(customers: CustomerRecord[]): Promise<void> {
    if (customers.length === 0) return;
    const db = await this.db();
    const tx = db.transaction(STORES.customers, 'readwrite');
    const store = tx.objectStore(STORES.customers);
    for (const customer of customers) store.put(customer);
    await txDone(tx);
  }

  /** The server's balances: everyone it does not name owes nothing. */
  async applyBalances(balances: ReadonlyMap<string, string>): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORES.customers, 'readwrite');
    const store = tx.objectStore(STORES.customers);
    for (const customer of await getAll<CustomerRecord>(store)) {
      const balanceMinor = balances.get(customer.id) ?? '0';
      if (customer.balanceMinor !== balanceMinor) store.put({ ...customer, balanceMinor });
    }
    await txDone(tx);
  }

  /** This till sold on credit or took a repayment: move the balance now, before the next sync. */
  async adjustBalance(id: string, byMinor: bigint): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORES.customers, 'readwrite');
    const store = tx.objectStore(STORES.customers);
    const customer = (await request(store.get(id))) as CustomerRecord | undefined;
    if (customer) store.put({ ...customer, balanceMinor: (BigInt(customer.balanceMinor ?? '0') + byMinor).toString() });
    await txDone(tx);
  }

  /** Active customers, by name. The picker shows these. */
  async list(): Promise<CustomerRecord[]> {
    const db = await this.db();
    const tx = db.transaction(STORES.customers, 'readonly');
    const all = await getAll<CustomerRecord>(tx.objectStore(STORES.customers).index('name'));
    return all.filter((customer) => customer.isActive);
  }
}

export const customerRepository = new CustomerRepository();
