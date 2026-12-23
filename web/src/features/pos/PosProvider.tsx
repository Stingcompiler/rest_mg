'use client';

/**
 * The cashier's state hub.
 *
 * It holds the live domain entities — a CartSession of open orders and the
 * active Shift — in refs, and re-renders by bumping a version. Every action
 * mutates the entity in memory (so the screen repaints immediately) and then
 * persists to IndexedDB in the background; nothing on this path awaits the
 * network, and nothing awaits a write before painting. Durability-critical
 * transitions (closing an order, closing the shift) do await their write, so a
 * receipt is never printed before the record is safe.
 *
 * There is no network here by construction, and the `no-network-in-pos` lint
 * rule keeps it that way.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import {
  fromMinor,
  kitchenHandoffRepository,
  menuRepository,
  openDatabase,
  orderRepository,
  pendingCount,
  settingsRepository,
  shiftRepository,
  customerRepository,
  type KitchenHandoffRecord,
  optionsToRecord,
} from '@/db';
import { keepStorage } from '@/lib/keepStorage';
import { runSync, startSyncPump, type SyncResult } from '@/sync';
import { hydrateOrder, orderToRecord, shiftRecordToSnapshot, shiftToRecord } from '@/db/mappers';
import {
  CartSession,
  CashCount,
  MenuItem,
  Order,
  Shift,
  newId,
  type KitchenSend,
  type NewPaymentInput,
  type NewCashMovement,
  type Money,
  type OrderType,
  type Choice,
} from '@/domain';
import {
  KITCHEN_PAPER_KEY,
  autoPrints,
  buildKitchenTicket,
  buildPrintContext,
  drainPrintQueue,
  getPrintService,
  printKitchenTicket,
  printReceipt,
  PRINTER_SETUP_KEY,
  dropPrintJobs,
  printTicketsHere,
  readPrinterSetup,
  setPrinterSetup,
  stuckPrintJobs,
  type PrinterSetup,
  readKitchenPaper,
  setRestaurantIdentity,
  startPrintPump,
  type KitchenPaper,
} from '@/print';
import { REFUND_RULE_KEY, RESTAURANT_IDENTITY_KEY, type BusyTable, type DeliveryArea, type RestaurantIdentity } from '@/sync';
import { readLocale, readNumerals } from '@/i18n/preferences';
import { useAuth } from '@/features/auth/AuthProvider';
import { seedCategories, seedItems } from './seed-data';
import { afterSave } from './durableStep';
import { loadMenu, shouldSeedDemoMenu, type PosMenuCategory } from './menuLoad';
import { recordSettlement, type TillSettlement } from './settlement';
import { onOtherTills } from './otherTills';
import { recordRefund, type TillRefund } from './refund';
import { REFUND_TRIES_KEY, checkRefundCode, needsCode, readRefundRule, type CodeTries, type RefundRule } from './refundRule';
import { closeShiftOnDevice } from './shiftClose';
import { nextOrderNumber as nextDeviceOrderNumber } from './orderNumber';

export type { PosMenuCategory } from './menuLoad';

/** The print context for the cashier's current language and numerals. */
function currentPrintContext() {
  return buildPrintContext(readLocale(), readNumerals());
}

// The provider listens; the printing helpers below live outside it.
let onStuck: (papers: number) => void = () => undefined;
function reportStuck() {
  void stuckPrintJobs().then((papers) => onStuck(papers)).catch(() => undefined);
}

/** Nudge the print queue to drain now rather than waiting for the interval. */
function kickPrintQueue(now?: number) {
  void drainPrintQueue(getPrintService(), now).then(reportStuck).catch((error) => console.error('[print] drain', error));
}

interface PosContextValue {
  ready: boolean;
  categories: PosMenuCategory[];
  itemById: Map<string, MenuItem>;

  cart: CartSession;
  activeOrder: Order | null;
  shift: Shift;

  /** Connection state and the unsynced-record count — always visible in the header. */
  online: boolean;
  pendingCount: number;
  /**
   * Customer delivery orders waiting to be confirmed, learned from the sync
   * loop. `/pos` never fetches — this arrives on the background run that was
   * already happening, which is the only way the till is allowed to know.
   */
  pendingDeliveries: string[] | null;
  /**
   * The till's orders the kitchen has marked ready, from the sync loop. The
   * kitchen board knew and the cashier did not (batch 12). Null until the
   * first answer.
   */
  kitchenReady: { id: string; number: string }[] | null;
  /** Tables with a bill open on another till, as of the last sync that got through. */
  busyTables: BusyTable[];
  /**
   * The server refused the session. Sales go on and are kept on the device,
   * but nothing syncs until someone signs in again, and the screen says so
   * instead of "offline".
   */
  sessionExpired: boolean;
  /** The device's own storage could not be opened. The till cannot start. */
  loadFailed: boolean;
  /** Force a sync now. Background sync makes this never *required*. */
  syncNow(): void;
  /**
   * A write to the device's storage failed. The screen says so until the
   * cashier acknowledges it: a bill that was not saved must not look saved.
   */
  saveFailed: boolean;
  dismissSaveFailure(): void;

  /** Tickets the last sync run could not deliver: the kitchen has not got them. */
  kitchenUnreached: KitchenHandoffRecord[];
  /** Print them on this device. False when the browser cannot print. */
  printUnreached(): boolean;
  /** The printers this till reaches inside the Android app (batch 84). */
  printers: PrinterSetup;
  setPrinters(setup: PrinterSetup): void;
  /** Papers a printer has refused and that are still waiting for it. */
  stuckPapers: number;
  retryPrinting(): void;
  /** Print the last printed tickets once more (a jam, a cancelled dialog). */
  reprintTickets(): void;
  kitchenPaper: KitchenPaper;
  setKitchenPaper(paper: KitchenPaper): void;

  // Order entry
  newCart(): Promise<void>;
  switchCart(orderId: string): void;
  parkActive(): void;
  addItem(itemId: string, choice?: Choice): void;
  /**
   * Step a line's quantity. Below one, a line the kitchen never saw is removed;
   * a line the kitchen has stays at one and must be voided with a reason.
   */
  changeQty(lineId: string, delta: number): void;
  /** Take a line the kitchen has off the bill, keeping it as an audit record. */
  voidLine(lineId: string, reason: string): void;
  /** A cook's note on a line; throws the entity's refusal for the caller to show. */
  noteLine(lineId: string, note: string): void;
  setOrderType(type: OrderType): void;
  applyDiscount(amountMinor: Money): void;
  /** The restaurant's areas and fees, from the last sync (batch 76). */
  deliveryAreas: DeliveryArea[];
  setDeliveryFee(amountMinor: Money): void;
  /** The restaurant's tables, from the last sync; empty when it named none (batch 82). */
  tables: string[];
  setTable(name: string): void;
  /** Send what the kitchen does not have yet. Null when nothing was sent. */
  sendToKitchen(): KitchenSend | null;

  // Payment
  addPayment(input: NewPaymentInput): void;
  /** Take a payment off the open bill (the wrong method or amount). */
  removePayment(paymentId: string): void;
  closeActiveOrder(): Promise<void>;

  // Open orders
  resumeOrder(orderId: string): void;
  cancelOrder(orderId: string, reason: string): Promise<void>;

  // Menu management
  setItemPrice(itemId: string, newPriceMinor: Money): Promise<void>;
  toggleItemAvailability(itemId: string): Promise<void>;
  bulkPriceChange(categoryId: string, percent: number, step?: bigint): Promise<void>;

  // Shift
  setDenominationCount(denominationMinor: Money, label: string, count: number): void;
  /** Coins are counted as one amount, not by face value. */
  setLumpAmount(label: string, amountMinor: Money): void;
  setVarianceReason(reason: string): void;
  /** What the drawer held when the shift started; asked once per shift. */
  setOpeningFloat(amountMinor: Money): Promise<void>;
  /** Cash out of the drawer, or into it, without a sale (batch 74). */
  moveCash(input: NewCashMovement): Promise<void>;
  /** Cancel a movement entered by mistake; it stays on the shift, marked. */
  voidMovement(id: string): Promise<void>;
  /** A customer repaying what they owe, at the till. */
  settleDebt(input: TillSettlement): Promise<void>;
  /** Money given back on a bill this device closed (batch 81). */
  refundOrder(orderId: string, input: TillRefund): Promise<void>;
  /** When a refund needs the manager's code; null when none does. */
  refundRule: RefundRule | null;
  closeShift(): Promise<void>;
}

const PosContext = createContext<PosContextValue | null>(null);

/**
 * Bring the device's bootstrap menu up to date before anything reads it.
 *
 * Two cases: a fresh device has no menu and gets one; a device seeded by an
 * early build has a menu whose ids are readable strings rather than UUIDs. The
 * server stores a menu-item reference as a UUID, so bills carrying those ids
 * were rejected on every sync attempt — for ever, and with nothing on screen to
 * explain it. Those rows are retired and a correct menu seeded in their place.
 *
 * Bills already taken are untouched: a line carries its own name and price, so
 * the record of what was sold and for how much is unaffected.
 */
async function seedOrRepairMenu(): Promise<void> {
  const retired = await menuRepository.retireNonUuidRows();
  const categories = await menuRepository.listCategories();
  // Development only: in production a fresh till waits for the server's menu.
  const demo = shouldSeedDemoMenu({
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_DEMO_MENU: process.env.NEXT_PUBLIC_DEMO_MENU,
  });
  if (categories.length === 0 && demo) {
    await menuRepository.applyPull(seedCategories(), seedItems());
  }
  if (retired > 0) {
    console.info(`[pos] retired ${retired} legacy menu rows and re-seeded with UUID ids`);
  }
}

function nextOrderNumber(): Promise<string> {
  return nextDeviceOrderNumber(settingsRepository);
}

export function PosProvider({ children }: { children: React.ReactNode }) {
  // The signed-in cashier. Their name is snapshotted onto every order and
  // shift, so the day and night cashiers' work is attributable to each of them.
  const auth = useAuth();
  const cashierRef = useRef({ id: auth.user?.id ?? null, name: auth.user?.display_name ?? '' });
  cashierRef.current = { id: auth.user?.id ?? null, name: auth.user?.display_name ?? '' };

  const cartRef = useRef<CartSession>(new CartSession());
  const shiftRef = useRef<Shift | null>(null);
  const [categories, setCategories] = useState<PosMenuCategory[]>([]);
  const itemByIdRef = useRef<Map<string, MenuItem>>(new Map());
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  // null until a sync run has actually answered. Starting at [] would make
  // the first successful run look like three orders arriving at once.
  const [pendingDeliveries, setPendingDeliveries] = useState<string[] | null>(null);
  const [kitchenReady, setKitchenReady] = useState<{ id: string; number: string }[] | null>(null);
  const [busyTables, setBusyTables] = useState<BusyTable[]>([]);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [kitchenUnreached, setKitchenUnreached] = useState<KitchenHandoffRecord[]>([]);
  const [refundRule, setRefundRule] = useState<RefundRule | null>(null);
  const [printers, setPrintersState] = useState<PrinterSetup>(() => readPrinterSetup(undefined));
  const [stuckPapers, setStuckPapers] = useState(0);
  const [kitchenPaper, setKitchenPaperState] = useState<KitchenPaper>('ask');
  const kitchenPaperRef = useRef<KitchenPaper>('ask');
  const lastPrintedRef = useRef<KitchenHandoffRecord[]>([]);

  const bump = useCallback(() => setVersion((value) => value + 1), []);

  const reportSaveFailure = useCallback((error: unknown) => {
    console.error('[pos] save failed', error);
    setSaveFailed(true);
  }, []);
  const dismissSaveFailure = useCallback(() => setSaveFailed(false), []);

  // The menu as the device's storage holds it. Rebuilt after every pull that
  // changed something, so a new price or a sold-out dish shows without a
  // reload; bills already rung up keep the prices on their lines.
  const reloadMenu = useCallback(async () => {
    const menu = await loadMenu(menuRepository);
    itemByIdRef.current = menu.itemById;
    setCategories(menu.categories);
  }, []);

  // The receipt's header: the restaurant's profile, which every pull brings.
  const [deliveryAreas, setDeliveryAreas] = useState<DeliveryArea[]>([]);
  const [tables, setTables] = useState<string[]>([]);
  const refreshIdentity = useCallback(async () => {
    const identity = (await settingsRepository.get<RestaurantIdentity>(RESTAURANT_IDENTITY_KEY)) ?? null;
    setRestaurantIdentity(identity);
    setDeliveryAreas(identity?.deliveryAreas ?? []);
    setTables(identity?.tables ?? []);
    setRefundRule(readRefundRule(await settingsRepository.get(REFUND_RULE_KEY)));
  }, []);

  const refreshPending = useCallback(async () => {
    const db = await openDatabase();
    setPending(await pendingCount(db));
  }, []);

  // Until the server has them, today's bills exist only on this device.
  useEffect(() => void keepStorage(), []);

  const setKitchenPaper = useCallback((paper: KitchenPaper) => {
    kitchenPaperRef.current = paper;
    setKitchenPaperState(paper);
    void settingsRepository.set(KITCHEN_PAPER_KEY, paper);
  }, []);
  useEffect(() => {
    void settingsRepository.get(KITCHEN_PAPER_KEY).then((stored) => {
      kitchenPaperRef.current = readKitchenPaper(stored);
      setKitchenPaperState(kitchenPaperRef.current);
    });
  }, []);

  /** Print kitchen tickets here and stop reporting them as not delivered. */
  const printTickets = useCallback((rows: KitchenHandoffRecord[]): boolean => {
    if (rows.length === 0) return false;
    // Marked before the dialog opens: it blocks the page, and a sync finishing
    // behind it must not print the same tickets again.
    const at = new Date().toISOString();
    const ids = new Set(rows.map((row) => row.id));
    for (const row of rows) {
      cartRef.current.list().find((order) => order.id === row.orderId)?.markKitchenPrinted(at);
    }
    setKitchenUnreached((current) => current.filter((row) => !ids.has(row.id)));
    void kitchenHandoffRepository
      .markPrinted([...ids], at)
      .catch((error) => console.error('[print] mark printed', error));
    lastPrintedRef.current = rows;
    return printTicketsHere(rows.map((row) => row.ticket));
  }, []);

  const refreshUnreached = useCallback(
    async (startedAt: number) => {
      const rows = await kitchenHandoffRepository.list(startedAt);
      setKitchenUnreached(rows);
      if (rows.length > 0 && autoPrints(kitchenPaperRef.current, 'unreached')) printTickets(rows);
    },
    [printTickets],
  );

  const printUnreached = useCallback(() => printTickets(kitchenUnreached), [kitchenUnreached, printTickets]);
  const reprintTickets = useCallback(() => {
    printTicketsHere(lastPrintedRef.current.map((row) => row.ticket));
  }, []);

  // --- initial load from IndexedDB (no network) -----------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await seedOrRepairMenu();
      const menu = await loadMenu(menuRepository);
      await refreshIdentity();

      // Restore any open carts left on the device.
      const openRecords = await orderRepository.listOpen();
      const session = new CartSession();
      for (const record of openRecords) session.open(hydrateOrder(record));

      // Restore or open the shift, and re-attach its closed orders so expected
      // cash is correct after a reload.
      const activeShiftRecord = await shiftRepository.activeShift();
      let shift: Shift;
      if (activeShiftRecord) {
        shift = Shift.fromSnapshot(shiftRecordToSnapshot(activeShiftRecord));
        const closed = await orderRepository.listByStatus('closed');
        for (const record of closed) {
          if (record.shiftRef === shift.id) shift.addOrder(hydrateOrder(record));
        }
      } else {
        shift = Shift.open({
          cashierId: cashierRef.current.id,
          cashierName: cashierRef.current.name,
        });
        await shiftRepository.save(shiftToRecord(shift));
      }

      if (cancelled) return;
      cartRef.current = session;
      shiftRef.current = shift;
      itemByIdRef.current = menu.itemById;
      setCategories(menu.categories);
      setReady(true);
      void refreshPending();
    })().catch((error) => {
      // The skeleton used to stay up for ever, with the reason in the console.
      console.error('[pos] load failed', error);
      if (!cancelled) setLoadFailed(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Drain the print queue in the background — on an interval and on reconnect —
  // so any receipt or ticket left queued by an offline printer eventually goes.
  // It waits for the printers' addresses: the first drain would find none set.
  useEffect(() => {
    onStuck = setStuckPapers;
    let stop: (() => void) | undefined;
    let left = false;
    void settingsRepository
      .get(PRINTER_SETUP_KEY)
      .catch(() => undefined)
      .then((stored) => {
        if (left) return;
        const setup = readPrinterSetup(stored);
        setPrinterSetup(setup);
        setPrintersState(setup);
        stop = startPrintPump(getPrintService(), { onDrained: reportStuck });
      });
    return () => {
      left = true;
      stop?.();
    };
  }, []);

  const setPrinters = useCallback((setup: PrinterSetup) => {
    setPrinterSetup(setup);
    setPrintersState(setup);
    void (async () => {
      await settingsRepository.set(PRINTER_SETUP_KEY, setup);
      // A printer taken away will never print what waits for it.
      for (const destination of ['kitchen', 'cashier'] as const) if (!setup[destination]) await dropPrintJobs(destination);
      kickPrintQueue(Number.MAX_SAFE_INTEGER);
    })().catch(reportSaveFailure);
  }, [reportSaveFailure]);
  const retryPrinting = useCallback(() => kickPrintQueue(Number.MAX_SAFE_INTEGER), []);

  // The sync loop: push the outbox and pull menu deltas on an interval and on
  // reconnect. Its result drives the connection indicator and the unsynced
  // count; it never blocks anything the cashier does.
  const applySyncResult = useCallback(
    (result: SyncResult) => {
      if (!result.skipped) setOnline(result.online);
      setPending(result.pending);
      void refreshUnreached(result.startedAt).catch((error) => console.error('[pos] kitchen tickets', error));
      // Undefined means the run never reached the server. Keep the last known
      // list rather than clearing it, so a dropped connection does not read
      // as "nobody is waiting" — the rail's offline dot says the rest.
      if (result.pendingDeliveries) setPendingDeliveries(result.pendingDeliveries);
      if (result.kitchenReady) setKitchenReady(result.kitchenReady);
      if (result.busyTables) {
        void onOtherTills(result.busyTables, orderRepository)
          .then(setBusyTables)
          .catch((error) => console.error('[pos] tables', error));
      }
      if (!result.skipped) setSessionExpired(Boolean(result.sessionExpired));
      // A run that fails says why. This was silent, so a till that had stopped
      // syncing looked exactly like one with nothing to send — and the only
      // clue was an "offline" badge nobody could explain.
      if (result.error) console.error('[sync] run failed:', result.error);
      if (result.pulled > 0) {
        void reloadMenu().catch((error) => console.error('[pos] reload menu', error));
      }
      if (result.online) void refreshIdentity();
    },
    [refreshIdentity, refreshUnreached, reloadMenu],
  );

  useEffect(() => startSyncPump(applySyncResult), [applySyncResult]);

  // The browser's own connectivity signal, for the indicator between sync runs.
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const syncNow = useCallback(() => {
    void runSync().then((result) => {
      applySyncResult(result);
      bump();
    });
  }, [applySyncResult, bump]);

  // Paint first, persist after — but a failed write is shown, never only
  // logged: a bill the device did not record must not look recorded.
  const saveOrder = useCallback((order: Order) => orderRepository.save(orderToRecord(order)), []);
  const persistOrder = useCallback(
    (order: Order) => saveOrder(order).catch(reportSaveFailure),
    [reportSaveFailure, saveOrder],
  );

  const persistShift = useCallback(
    (shift: Shift) => {
      void shiftRepository.save(shiftToRecord(shift)).catch(reportSaveFailure);
    },
    [reportSaveFailure],
  );

  const ensureActiveOrder = useCallback(async (): Promise<Order> => {
    const existing = cartRef.current.active();
    if (existing) return existing;
    const number = await nextOrderNumber();
    const order = Order.create({
      number,
      cashierId: cashierRef.current.id,
      cashierName: cashierRef.current.name,
      shiftRef: shiftRef.current?.id ?? null,
    });
    cartRef.current.open(order);
    persistOrder(order);
    return order;
  }, [persistOrder]);

  // --- actions --------------------------------------------------------------

  const newCart = useCallback(async () => {
    const number = await nextOrderNumber();
    const order = Order.create({
      number,
      cashierId: cashierRef.current.id,
      cashierName: cashierRef.current.name,
      shiftRef: shiftRef.current?.id ?? null,
    });
    cartRef.current.open(order);
    persistOrder(order);
    bump();
  }, [bump, persistOrder]);

  const switchCart = useCallback(
    (orderId: string) => {
      cartRef.current.switchTo(orderId);
      bump();
    },
    [bump],
  );

  const parkActive = useCallback(() => {
    const order = cartRef.current.active();
    if (!order) return;
    cartRef.current.park(order.id);
    persistOrder(order);
    bump();
  }, [bump, persistOrder]);

  const addItem = useCallback(
    (itemId: string, choice?: Choice) => {
      const item = itemByIdRef.current.get(itemId);
      if (!item || !item.isAvailable()) return;
      const chosen = item.toLine(1, '', choice).toSnapshot();
      void ensureActiveOrder().then((order) => {
        // Tapping the same item again bumps the existing line rather than adding
        // a second — the design shows one line with a quantity, not duplicates.
        const existing = order
          .toSnapshot()
          .lines.find((line) => !line.isVoid && line.itemId === itemId && line.modifiersText === '' &&
            // Another size is another line; a plain dish keeps the price it was rung up at.
            (!choice || (line.nameAr === chosen.nameAr && line.unitPriceMinor === chosen.unitPriceMinor)));
        if (existing) {
          order.changeQty(existing.id, existing.qty + 1);
        } else {
          order.addLine(chosen);
        }
        persistOrder(order);
        bump();
      });
    },
    [bump, ensureActiveOrder, persistOrder],
  );

  const changeQty = useCallback(
    (lineId: string, delta: number) => {
      const order = cartRef.current.active();
      if (!order) return;
      const line = order.toSnapshot().lines.find((candidate) => candidate.id === lineId);
      if (!line) return;
      const next = line.qty + delta;
      if (next >= 1) {
        order.changeQty(lineId, next);
      } else if (!order.lineSentToKitchen(lineId)) {
        // Below one, the line goes: the way to correct a mistaken tap without
        // cancelling the whole bill. A line the kitchen has is voided with a
        // reason instead (voidLine); the screen asks for it.
        order.removeLine(lineId);
      } else {
        return;
      }
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const voidLine = useCallback(
    (lineId: string, reason: string) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.voidLine(lineId, reason);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const noteLine = useCallback(
    (lineId: string, note: string) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.noteLine(lineId, note);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const setOrderType = useCallback(
    (type: OrderType) => {
      const order = cartRef.current.active();
      if (!order || order.type === type) return;
      order.setType(type);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const applyDiscount = useCallback(
    (amountMinor: Money) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.applyDiscount(amountMinor);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const setDeliveryFee = useCallback(
    (amountMinor: Money) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.setDeliveryFee(amountMinor);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const setTable = useCallback(
    (name: string) => {
      const order = cartRef.current.active();
      if (!order || order.tableName === name) return;
      order.setTable(name);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const sendToKitchen = useCallback((): KitchenSend | null => {
    const order = cartRef.current.active();
    if (!order || order.kitchenChanges().length === 0) return null;
    const sent = order.send();
    // Persist first, then print and sync — a kitchen ticket is never sent for
    // work the device hasn't recorded, and if the write fails nothing goes out
    // and the screen says so. The sync must wait for the write too: the order
    // and its outbox entry land in one transaction, and syncing before that
    // commits would find an empty queue and leave the kitchen waiting a full
    // interval for its ticket. The print is queued durably and drained in the
    // background, so a dead printer never blocks the send.
    const context = currentPrintContext();
    // With a printer of its own the till prints every ticket itself; without
    // one, the ticket is kept until the kitchen screen can have it.
    const handoff = !getPrintService().reaches('kitchen')
      ? { number: order.toSnapshot().number, amendment: sent.amendment, ticket: buildKitchenTicket(order, context, sent) }
      : undefined;
    void afterSave(
      () => orderRepository.save(orderToRecord(order), handoff),
      () => {
        void refreshPending();
        if (handoff && autoPrints(kitchenPaperRef.current, 'send')) {
          void kitchenHandoffRepository
            .list()
            .then((rows) => printTickets(rows.filter((row) => row.orderId === order.id)))
            .catch((error) => console.error('[print] kitchen ticket', error));
        }
        // Nudge the sync so the kitchen display sees the ticket now rather than
        // at the next interval. If the line is down this does nothing and the
        // printed ticket carries the order, which is the point of printing it.
        syncNow();
        // An amendment prints only what changed: a second copy of the whole
        // order is cooked twice.
        void printKitchenTicket(order, context, sent)
          .then(() => kickPrintQueue())
          .catch((error) => console.error('[print] kitchen ticket', error));
      },
      reportSaveFailure,
    );
    bump();
    return sent;
  }, [bump, printTickets, refreshPending, reportSaveFailure, syncNow]);

  const addPayment = useCallback(
    (input: NewPaymentInput) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.addPayment(input);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const removePayment = useCallback(
    (paymentId: string) => {
      const order = cartRef.current.active();
      if (!order) return;
      order.removePayment(paymentId);
      persistOrder(order);
      bump();
    },
    [bump, persistOrder],
  );

  const closeActiveOrder = useCallback(async () => {
    const order = cartRef.current.active();
    const shift = shiftRef.current;
    if (!order || !shift) return;
    // Bind it to this shift before closing. An order created while the till was
    // still loading carries no shift, and one with no shift can never be
    // counted into any drawer — its cash vanishes from the close.
    order.attachToShift(shift.id);
    // Throws if an amount is still due — the caller surfaces the message.
    order.close();
    shift.addOrder(order);
    // Durability before the caller navigates or prints: await both writes.
    await orderRepository.save(orderToRecord(order));
    await shiftRepository.save(shiftToRecord(shift));
    // What they owe grows now, so a repayment a minute later is not refused.
    for (const payment of order.toSnapshot().payments) {
      if (payment.method === 'credit' && payment.customerId) {
        await customerRepository.adjustBalance(payment.customerId, payment.amountMinor).catch(reportSaveFailure);
      }
    }
    // Persist-before-print again: the order is saved above; the receipt is then
    // queued durably. A print failure is caught here and never blocks the close.
    try {
      await printReceipt(order, currentPrintContext());
      kickPrintQueue();
    } catch (error) {
      console.error('[print] receipt', error);
    }
    cartRef.current.close(order.id);
    bump();
    void refreshPending();
    // Push it now rather than at the next interval. A closed bill is the most
    // consequential record the till produces — it is money taken — and leaving
    // it to a timer meant a cashier could settle several bills, look at the
    // report, and be told none of them had reached the server, on a perfectly
    // good connection. If the line is down this is a no-op and the outbox
    // keeps them safely, exactly as before.
    syncNow();
  }, [bump, refreshPending, reportSaveFailure, syncNow]);

  const resumeOrder = useCallback(
    (orderId: string) => {
      cartRef.current.switchTo(orderId);
      bump();
    },
    [bump],
  );

  const cancelOrder = useCallback(
    async (orderId: string, reason: string) => {
      const order = cartRef.current.list().find((candidate) => candidate.id === orderId);
      if (!order) return;
      order.void(reason);
      // A void is terminal, so saving it queues it for sync — the server must
      // learn the order was cancelled, not just see it vanish.
      await orderRepository.save(orderToRecord(order));
      cartRef.current.close(orderId);
      bump();
      void refreshPending();
      // Same reasoning as closing: a cancellation is money *not* taken, and the
      // dashboard should not wait a minute to hear about it.
      syncNow();
    },
    [bump, refreshPending, syncNow],
  );

  const setItemPrice = useCallback(
    async (itemId: string, newPriceMinor: Money) => {
      const item = itemByIdRef.current.get(itemId);
      if (!item) return;
      const previous = item.priceMinor;
      if (newPriceMinor === previous) return;
      item.setPrice(newPriceMinor);
      const now = new Date().toISOString();
      // Records the change and queues a price_change for sync (decision 3).
      await menuRepository.recordPriceEdit({
        id: newId(),
        itemId,
        oldPriceMinor: fromMinor(previous),
        newPriceMinor: fromMinor(newPriceMinor),
        reason: 'manual',
        percent: null,
        appliedAt: now,
        createdAt: now,
        updatedAt: now,
        syncedAt: null,
      });
      bump();
      void refreshPending();
    },
    [bump, refreshPending],
  );

  const toggleItemAvailability = useCallback(
    async (itemId: string) => {
      const item = itemByIdRef.current.get(itemId);
      if (!item) return;
      const next = !item.availableFlag;
      item.setAvailable(next);
      await menuRepository.setAvailability(itemId, next);
      bump();
    },
    [bump],
  );

  const bulkPriceChange = useCallback(
    async (categoryId: string, percent: number, step: bigint = 1n) => {
      const category = categories.find((entry) => entry.id === categoryId);
      if (!category) return;
      const now = new Date().toISOString();
      for (const item of category.items) {
        const previous = item.priceMinor;
        const before = item.options ? JSON.stringify(optionsToRecord(item.options)) : '';
        item.raisePrice(percent, step);
        const options = item.options ? optionsToRecord(item.options) : undefined;
        if (item.priceMinor === previous && (!options || JSON.stringify(options) === before)) continue;
        await menuRepository.recordPriceEdit({
          id: newId(),
          itemId: item.id,
          oldPriceMinor: fromMinor(previous),
          newPriceMinor: fromMinor(item.priceMinor),
          reason: 'bulk_percent',
          percent: String(percent),
          ...(options ? { options } : {}),
          appliedAt: now,
          createdAt: now,
          updatedAt: now,
          syncedAt: null,
        });
      }
      bump();
      void refreshPending();
    },
    [bump, categories, refreshPending],
  );

  const replaceCountRow = useCallback(
    (label: string, row: CashCount | null) => {
      const shift = shiftRef.current;
      if (!shift) return;
      const rows = shift
        .toSnapshot()
        .counts.filter((existing) => existing.label !== label)
        .map((existing) => CashCount.fromSnapshot(existing));
      if (row) rows.push(row);
      shift.setCounts(rows);
      persistShift(shift);
      bump();
    },
    [bump, persistShift],
  );

  const setDenominationCount = useCallback(
    (denominationMinor: Money, label: string, count: number) =>
      replaceCountRow(label, count > 0 ? CashCount.forDenomination(denominationMinor, count, label) : null),
    [replaceCountRow],
  );

  // Coins used to be stored as a lump of zero whatever was counted, so the
  // drawer always read short by its coins.
  const setLumpAmount = useCallback(
    (label: string, amountMinor: Money) =>
      replaceCountRow(label, amountMinor > 0n ? CashCount.lump(amountMinor, label) : null),
    [replaceCountRow],
  );

  const setVarianceReason = useCallback(
    (reason: string) => {
      const shift = shiftRef.current;
      if (!shift) return;
      shift.setVarianceReason(reason);
      persistShift(shift);
      bump();
    },
    [bump, persistShift],
  );

  const setOpeningFloat = useCallback(
    async (amountMinor: Money) => {
      const shift = shiftRef.current;
      if (!shift) return;
      shift.setOpeningFloat(amountMinor);
      // Awaited: the float is what the close will be measured against.
      await shiftRepository.save(shiftToRecord(shift));
      bump();
      void refreshPending();
    },
    [bump, refreshPending],
  );

  // All three are awaited: the drawer's count is only as good as what is saved.
  const moveCash = useCallback(
    async (input: NewCashMovement) => {
      const shift = shiftRef.current;
      if (!shift) return;
      shift.moveCash(input);
      bump();
      await shiftRepository.save(shiftToRecord(shift)).catch(reportSaveFailure);
    },
    [bump, reportSaveFailure],
  );

  const voidMovement = useCallback(
    async (id: string) => {
      const shift = shiftRef.current;
      if (!shift) return;
      shift.voidMovement(id);
      bump();
      await shiftRepository.save(shiftToRecord(shift)).catch(reportSaveFailure);
    },
    [bump, reportSaveFailure],
  );

  const settleDebt = useCallback(
    async (input: TillSettlement) => {
      const shift = shiftRef.current;
      if (!shift) return;
      await recordSettlement(shift, input, { shifts: shiftRepository, customers: customerRepository });
      bump();
      void refreshPending();
      syncNow();
    },
    [bump, refreshPending, syncNow],
  );

  const refundOrder = useCallback(
    async (orderId: string, input: TillRefund) => {
      const shift = shiftRef.current;
      if (!shift) return;
      const { code = '', ...refund } = input;
      const back = ((await orderRepository.get(orderId))?.refunds ?? []).reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);
      const approved = refundRule !== null && needsCode(refundRule, back, refund.amountMinor);
      if (approved) {
        await checkRefundCode(code, refundRule, {
          get: () => settingsRepository.get<CodeTries>(REFUND_TRIES_KEY),
          set: (tries) => settingsRepository.set(REFUND_TRIES_KEY, tries),
        });
      }
      await recordRefund(shift, orderId, { ...refund, approved }, { orders: orderRepository, customers: customerRepository });
      bump();
      void refreshPending();
      syncNow();
    },
    [bump, refreshPending, refundRule, syncNow],
  );

  const closeShift = useCallback(async () => {
    const shift = shiftRef.current;
    if (!shift) return;
    // Throws shift_open_orders / shift_variance_needs_reason — surfaced by caller.
    // It also throws shift_already_closed, which is what stops a second press
    // from closing the same shift twice. Open bills are counted from storage,
    // not from the shift, which only ever held the bills it closed.
    //
    // The till must always have exactly one open shift. Without the next one the
    // closed shift stayed in memory and kept accepting sales — money landing in
    // a drawer that had already been counted and handed over.
    shiftRef.current = await closeShiftOnDevice(
      shift,
      { cashierId: cashierRef.current.id, cashierName: cashierRef.current.name },
      { orders: orderRepository, shifts: shiftRepository },
    );

    bump();
    // Sync runs on shift close, per the offline contract.
    syncNow();
  }, [bump, syncNow]);

  const value = useMemo<PosContextValue>(
    () => ({
      ready,
      categories,
      itemById: itemByIdRef.current,
      cart: cartRef.current,
      activeOrder: cartRef.current.active(),
      shift: shiftRef.current ?? Shift.open(),
      online,
      pendingCount: pending,
      pendingDeliveries,
      kitchenReady,
      busyTables,
      sessionExpired,
      loadFailed,
      syncNow,
      saveFailed,
      dismissSaveFailure,
      kitchenUnreached,
      printUnreached,
      printers,
      setPrinters,
      stuckPapers,
      retryPrinting,
      reprintTickets,
      kitchenPaper,
      setKitchenPaper,
      newCart,
      switchCart,
      parkActive,
      addItem,
      changeQty,
      voidLine,
      noteLine,
      setOrderType,
      applyDiscount,
      deliveryAreas,
      setDeliveryFee,
      tables,
      setTable,
      sendToKitchen,
      addPayment,
      removePayment,
      closeActiveOrder,
      resumeOrder,
      cancelOrder,
      setItemPrice,
      toggleItemAvailability,
      bulkPriceChange,
      setDenominationCount,
      setLumpAmount,
      setVarianceReason,
      setOpeningFloat,
      moveCash,
      voidMovement,
      settleDebt,
      refundOrder,
      refundRule,
      closeShift,
    }),
    // `version` changes on every mutation, giving the context value a new
    // identity so consumers re-render and read the mutated entities. The action
    // callbacks are stable, so these are the real deps.
    [
      ready,
      version,
      categories,
      deliveryAreas,
      tables,
      online,
      pending,
      pendingDeliveries,
      kitchenReady,
      busyTables,
      sessionExpired,
      loadFailed,
      syncNow,
      saveFailed,
      dismissSaveFailure,
      kitchenUnreached,
      printUnreached,
      printers,
      setPrinters,
      stuckPapers,
      retryPrinting,
      reprintTickets,
      kitchenPaper,
      setKitchenPaper,
    ],
  );

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}

export function usePos(): PosContextValue {
  const context = useContext(PosContext);
  if (!context) throw new Error('usePos must be used within a PosProvider.');
  return context;
}
