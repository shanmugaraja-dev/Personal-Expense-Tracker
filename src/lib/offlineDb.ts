// IndexedDB Storage & Sync Queue for Money Manager Offline Mode
import type { BootstrapData, UnifiedTransaction } from '../types';
import { getCachedTransactions, setCachedTransactions } from './cache';
import { roundMoney } from './format';

export interface SyncQueueItem {
  id: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'DELETE';
  body: any;
  label: string;
  createdAt: number;
  lastError?: string;
}

const DB_NAME = 'MoneyManagerOfflineDB';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function getDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB not supported in this environment'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Meta key-value store (cached_bootstrap, user, etc.)
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }

      // Cached transactions list
      if (!db.objectStoreNames.contains('transactions')) {
        db.createObjectStore('transactions', { keyPath: 'uid' });
      }

      // Outbox queue for offline mutations
      if (!db.objectStoreNames.contains('sync_queue')) {
        const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id' });
        queueStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

/* -------------------- Meta / Bootstrap Storage -------------------- */

export async function saveOfflineBootstrap(data: BootstrapData): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    store.put({ key: 'bootstrap', value: data, updatedAt: Date.now() });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to save bootstrap:', err);
  }
}

export async function getOfflineBootstrap(): Promise<BootstrapData | null> {
  try {
    const db = await getDb();
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const req = store.get('bootstrap');
    const result = await new Promise<any>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return result?.value || null;
  } catch (err) {
    console.warn('[OfflineDB] Failed to read bootstrap:', err);
    return null;
  }
}

/* -------------------- Transactions Storage -------------------- */

export async function saveOfflineTransactions(txs: UnifiedTransaction[]): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    store.clear();
    for (const item of txs) {
      store.put(item);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to save transactions:', err);
  }
}

export async function getOfflineTransactions(): Promise<UnifiedTransaction[]> {
  try {
    const db = await getDb();
    const tx = db.transaction('transactions', 'readonly');
    const store = tx.objectStore('transactions');
    const req = store.getAll();
    const result = await new Promise<UnifiedTransaction[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return result;
  } catch (err) {
    console.warn('[OfflineDB] Failed to read transactions:', err);
    return [];
  }
}

/* -------------------- Sync Outbox Queue -------------------- */

export async function enqueueSyncItem(item: Omit<SyncQueueItem, 'id' | 'createdAt'>): Promise<string> {
  const db = await getDb();
  const id = `sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const syncItem: SyncQueueItem = {
    ...item,
    id,
    createdAt: Date.now(),
  };

  const tx = db.transaction('sync_queue', 'readwrite');
  const store = tx.objectStore('sync_queue');
  store.put(syncItem);

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return id;
}

export async function getSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readonly');
    const store = tx.objectStore('sync_queue');
    const index = store.index('createdAt');
    const req = index.getAll();
    const result = await new Promise<SyncQueueItem[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return result;
  } catch (err) {
    console.warn('[OfflineDB] Failed to get sync queue:', err);
    return [];
  }
}

export async function removeSyncItem(id: string): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    store.delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to remove sync item:', err);
  }
}

export async function updateSyncItemError(id: string, lastError: string): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    const req = store.get(id);
    req.onsuccess = () => {
      if (req.result) {
        store.put({ ...req.result, lastError });
      }
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to update sync item error:', err);
  }
}

export async function clearSyncQueue(): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    store.clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to clear sync queue:', err);
  }
}

export async function clearAllOfflineData(): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction(['meta', 'transactions', 'sync_queue'], 'readwrite');
    tx.objectStore('meta').clear();
    tx.objectStore('transactions').clear();
    tx.objectStore('sync_queue').clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to clear all offline data:', err);
  }
}

export type OptimisticOfflineAction =
  | {
      kind: 'expense';
      amount: number;
      personal_amount?: number;
      split_mode?: 'NONE' | 'SPLIT' | 'FOR_OTHERS' | 'FRIEND_PAID';
      tracker_id?: number | null;
      bank_account_id?: number | null;
      credit_card_id?: number | null;
      payment_method?: 'BANK' | 'CREDIT_CARD' | 'FRIEND_PAID';
      category_id: number;
      description: string;
      subcategory?: string;
      notes?: string;
      expense_date: string;
      month: string;
    }
  | {
      kind: 'income';
      total_amount: number;
      bank_account_id: number;
      source: string;
      notes?: string;
      income_date: string;
      month: string;
    }
  | {
      kind: 'transfer';
      from_bank_id: number;
      to_bank_id: number;
      amount: number;
    }
  | {
      kind: 'cc_payment';
      card_id: number;
      from_bank_id: number;
      amount: number;
      payment_date: string;
      month: string;
      notes?: string;
    };

export async function applyOptimisticOfflineUpdate(action: OptimisticOfflineAction): Promise<void> {
  try {
    let bootstrap: BootstrapData | null = null;
    try {
      const raw = localStorage.getItem('mm_bootstrap_cache');
      if (raw) bootstrap = JSON.parse(raw);
    } catch {
      // ignore
    }
    if (!bootstrap) {
      bootstrap = await getOfflineBootstrap();
    }
    if (!bootstrap) return;

    const nowIso = new Date().toISOString();
    const next: BootstrapData = {
      ...bootstrap,
      bankAccounts: bootstrap.bankAccounts.map((b) => ({ ...b })),
      creditCards: (bootstrap.creditCards || []).map((c) => ({ ...c })),
      creditCardSummary: bootstrap.creditCardSummary
        ? { ...bootstrap.creditCardSummary }
        : undefined,
      categories: bootstrap.categories.map((c) => ({ ...c })),
      totals: { ...bootstrap.totals },
      periodSummary: bootstrap.periodSummary ? { ...bootstrap.periodSummary } : undefined,
      recentTransactions: [...(bootstrap.recentTransactions || [])],
    };

    let optimisticTx: UnifiedTransaction | null = null;

    if (action.kind === 'expense') {
      const isFriendPaid = action.payment_method === 'FRIEND_PAID' || action.split_mode === 'FRIEND_PAID';
      const isCard = !isFriendPaid && Boolean(action.credit_card_id);
      const personalShare =
        action.personal_amount !== undefined ? roundMoney(action.personal_amount) : roundMoney(action.amount);
      const bank = !isFriendPaid && !isCard
        ? next.bankAccounts.find((b) => b.id === action.bank_account_id)
        : undefined;
      const card = isCard
        ? (next.creditCards || []).find((c) => c.id === action.credit_card_id)
        : undefined;

      if (card) {
        card.current_outstanding = roundMoney(card.current_outstanding + action.amount);
        card.available_credit = Math.max(0, roundMoney(card.credit_limit - card.current_outstanding));
        card.utilization_pct =
          card.credit_limit > 0
            ? Math.round((card.current_outstanding / card.credit_limit) * 100)
            : 0;
        card.unbilled_amount = roundMoney(card.unbilled_amount + action.amount);
        card.month_spent = roundMoney(card.month_spent + action.amount);
        if (next.creditCardSummary) {
          next.creditCardSummary.totalOutstanding = roundMoney(
            next.creditCardSummary.totalOutstanding + action.amount
          );
          next.creditCardSummary.totalAvailable = Math.max(
            0,
            roundMoney(next.creditCardSummary.totalAvailable - action.amount)
          );
          next.creditCardSummary.overallMonthSpent = roundMoney(
            next.creditCardSummary.overallMonthSpent + action.amount
          );
          if (next.creditCardSummary.overallMonthlyBudget > 0) {
            next.creditCardSummary.overallBudgetRemaining = roundMoney(
              next.creditCardSummary.overallMonthlyBudget - next.creditCardSummary.overallMonthSpent
            );
            next.creditCardSummary.overallBudgetPct = Math.round(
              (next.creditCardSummary.overallMonthSpent /
                next.creditCardSummary.overallMonthlyBudget) *
                100
            );
          }
        }
      } else if (!isFriendPaid) {
        if (bank) {
          bank.current_balance = roundMoney(bank.current_balance - action.amount);
        }
        next.totals.totalBankBalance = roundMoney(next.totals.totalBankBalance - action.amount);
      }

      const cat = next.categories.find((c) => c.id === action.category_id);
      if (cat) {
        cat.spent_amount = roundMoney(cat.spent_amount + personalShare);
        cat.spent_in_period = roundMoney((cat.spent_in_period || 0) + personalShare);
        cat.remaining_balance = roundMoney(cat.remaining_balance - personalShare);
      }
      next.totals.totalExpenses = roundMoney(next.totals.totalExpenses + personalShare);
      if (
        next.periodSummary &&
        (next.periodSummary.selectedMonth === 'all' || next.periodSummary.selectedMonth === action.month)
      ) {
        next.periodSummary.periodExpenses = roundMoney(
          next.periodSummary.periodExpenses + personalShare
        );
        next.periodSummary.periodNet = roundMoney(
          next.periodSummary.periodIncome - next.periodSummary.periodExpenses
        );
      }
      optimisticTx = {
        uid: `offline-exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        id: -Date.now(),
        tx_type: 'expense',
        tx_code: 'PENDING',
        date: action.expense_date,
        month: action.month,
        amount: action.amount,
        personal_amount: personalShare,
        split_mode: action.split_mode || 'NONE',
        tracker_id: action.tracker_id ?? null,
        bank_account_id: isFriendPaid || isCard ? null : action.bank_account_id ?? null,
        bank_name: isFriendPaid ? '' : isCard ? '' : bank?.bank_name || 'Account',
        bank_nickname: isFriendPaid ? '' : isCard ? '' : bank?.nickname || '',
        credit_card_id: isCard ? action.credit_card_id ?? null : null,
        card_name: card?.card_name || '',
        card_last4: card?.last4 || '',
        payment_method: isFriendPaid ? 'FRIEND_PAID' : isCard ? 'CREDIT_CARD' : 'BANK',
        category_id: action.category_id,
        category_name: cat?.name || 'Category',
        subcategory: action.subcategory || '',
        description: action.description || cat?.name || 'Expense',
        notes: action.notes || '',
        created_at: nowIso,
        updated_at: nowIso,
      };
    } else if (action.kind === 'income') {
      const bank = next.bankAccounts.find((b) => b.id === action.bank_account_id);
      if (bank) {
        bank.current_balance = roundMoney(bank.current_balance + action.total_amount);
      }
      next.totals.totalBankBalance = roundMoney(next.totals.totalBankBalance + action.total_amount);
      next.totals.totalIncome = roundMoney(next.totals.totalIncome + action.total_amount);
      next.totals.totalUnallocated = roundMoney(next.totals.totalUnallocated + action.total_amount);
      if (
        next.periodSummary &&
        (next.periodSummary.selectedMonth === 'all' || next.periodSummary.selectedMonth === action.month)
      ) {
        next.periodSummary.periodIncome = roundMoney(
          next.periodSummary.periodIncome + action.total_amount
        );
        next.periodSummary.periodNet = roundMoney(
          next.periodSummary.periodIncome - next.periodSummary.periodExpenses
        );
      }
      optimisticTx = {
        uid: `offline-inc-${Date.now()}`,
        id: -Date.now(),
        tx_type: 'income',
        tx_code: 'PENDING',
        date: action.income_date,
        month: action.month,
        amount: action.total_amount,
        bank_account_id: action.bank_account_id,
        bank_name: bank?.bank_name || 'Account',
        bank_nickname: bank?.nickname || '',
        source: action.source,
        unallocated_amount: action.total_amount,
        allocations: [],
        notes: action.notes || '',
        created_at: nowIso,
        updated_at: nowIso,
      };
    } else if (action.kind === 'transfer') {
      const fromBank = next.bankAccounts.find((b) => b.id === action.from_bank_id);
      const toBank = next.bankAccounts.find((b) => b.id === action.to_bank_id);
      if (fromBank) fromBank.current_balance = roundMoney(fromBank.current_balance - action.amount);
      if (toBank) toBank.current_balance = roundMoney(toBank.current_balance + action.amount);
    } else if (action.kind === 'cc_payment') {
      const bank = next.bankAccounts.find((b) => b.id === action.from_bank_id);
      const card = (next.creditCards || []).find((c) => c.id === action.card_id);
      if (bank) {
        bank.current_balance = roundMoney(bank.current_balance - action.amount);
      }
      next.totals.totalBankBalance = roundMoney(next.totals.totalBankBalance - action.amount);
      if (card) {
        card.current_outstanding = Math.max(0, roundMoney(card.current_outstanding - action.amount));
        card.available_credit = Math.max(0, roundMoney(card.credit_limit - card.current_outstanding));
        card.statement_due = Math.max(0, roundMoney(card.statement_due - action.amount));
        card.utilization_pct =
          card.credit_limit > 0
            ? Math.round((card.current_outstanding / card.credit_limit) * 100)
            : 0;
      }
      if (next.creditCardSummary) {
        next.creditCardSummary.totalOutstanding = Math.max(
          0,
          roundMoney(next.creditCardSummary.totalOutstanding - action.amount)
        );
        next.creditCardSummary.totalAvailable = Math.min(
          next.creditCardSummary.totalLimit,
          roundMoney(next.creditCardSummary.totalAvailable + action.amount)
        );
        next.creditCardSummary.totalStatementDue = Math.max(
          0,
          roundMoney(next.creditCardSummary.totalStatementDue - action.amount)
        );
      }
      optimisticTx = {
        uid: `offline-ccp-${Date.now()}`,
        id: -Date.now(),
        tx_type: 'cc_payment',
        tx_code: 'PENDING',
        date: action.payment_date,
        month: action.month,
        amount: action.amount,
        bank_account_id: action.from_bank_id,
        bank_name: bank?.bank_name || 'Bank',
        credit_card_id: action.card_id,
        card_name: card?.card_name || 'Card',
        card_last4: card?.last4 || '',
        payment_method: 'BANK',
        category_name: 'Card Bill Payment',
        description: `Paid ${card?.card_name || 'Card'} bill`,
        notes: action.notes || '',
        created_at: nowIso,
        updated_at: nowIso,
      };
    }

    if (optimisticTx) {
      next.recentTransactions = [optimisticTx, ...next.recentTransactions].slice(0, 15);
      const existingTxs = await getOfflineTransactions();
      const updatedTxs = [optimisticTx, ...existingTxs];
      await saveOfflineTransactions(updatedTxs);
      const userId = next.user?.id;
      if (userId) {
        const memCached = getCachedTransactions(userId);
        const months = Array.from(
          new Set([optimisticTx.month, ...(memCached?.months || [])])
        )
          .sort()
          .reverse();
        setCachedTransactions(userId, updatedTxs, months);
      }
    }

    try {
      localStorage.setItem('mm_bootstrap_cache', JSON.stringify(next));
    } catch {
      // ignore
    }
    await saveOfflineBootstrap(next);
  } catch (err) {
    console.warn('[OfflineDB] Failed to apply optimistic update:', err);
  }
}
