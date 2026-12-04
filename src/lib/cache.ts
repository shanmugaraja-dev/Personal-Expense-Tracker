import type {
  AccountTransfer,
  BankLedgerItem,
  BootstrapData,
  CardLedgerItem,
  MonthlyReportResponse,
  UnifiedTransaction,
} from '../types';

interface TxCacheEntry {
  userId: number;
  transactions: UnifiedTransaction[];
  months: string[];
  fetchedAt: number;
}

interface ReportCacheEntry {
  userId: number;
  reports: Map<string, MonthlyReportResponse>;
}

interface TransfersCacheEntry {
  userId: number;
  transfers: AccountTransfer[];
}

interface BootstrapMonthCacheEntry {
  userId: number;
  months: Map<string, BootstrapData>;
}

interface BankLedgerCacheEntry {
  userId: number;
  ledgers: Map<number, { items: BankLedgerItem[]; months: string[] }>;
}

interface CardLedgerCacheEntry {
  userId: number;
  ledgers: Map<string, { items: CardLedgerItem[]; months: string[] }>;
}

let txHistoryCache: TxCacheEntry | null = null;
let txInFlightPromise: Promise<{ transactions: UnifiedTransaction[]; months: string[] }> | null = null;
let txInFlightUserId: number | null = null;

let reportCache: ReportCacheEntry | null = null;
let transfersCache: TransfersCacheEntry | null = null;
let bootstrapMonthCache: BootstrapMonthCacheEntry | null = null;
let bankLedgerCache: BankLedgerCacheEntry | null = null;
let cardLedgerCache: CardLedgerCacheEntry | null = null;
let cacheVersion = 0;

export function getCacheVersion(): number {
  return cacheVersion;
}

export function getCachedTransactions(userId: number): TxCacheEntry | null {
  if (txHistoryCache && txHistoryCache.userId === userId) {
    return txHistoryCache;
  }
  return null;
}

export function setCachedTransactions(
  userId: number,
  transactions: UnifiedTransaction[],
  months: string[]
): void {
  txHistoryCache = {
    userId,
    transactions,
    months,
    fetchedAt: Date.now(),
  };
}

export function getInFlightTransactionsFetch(
  userId: number
): Promise<{ transactions: UnifiedTransaction[]; months: string[] }> | null {
  if (txInFlightPromise && txInFlightUserId === userId) {
    return txInFlightPromise;
  }
  return null;
}

export function setInFlightTransactionsFetch(
  userId: number,
  promise: Promise<{ transactions: UnifiedTransaction[]; months: string[] }> | null
): void {
  txInFlightUserId = promise ? userId : null;
  txInFlightPromise = promise;
}

export function getCachedReport(userId: number, monthKey: string): MonthlyReportResponse | null {
  if (reportCache && reportCache.userId === userId) {
    return reportCache.reports.get(monthKey) || null;
  }
  return null;
}

export function setCachedReport(
  userId: number,
  monthKey: string,
  data: MonthlyReportResponse
): void {
  if (!reportCache || reportCache.userId !== userId) {
    reportCache = { userId, reports: new Map() };
  }
  reportCache.reports.set(monthKey, data);
}

export function getCachedTransfers(userId: number): AccountTransfer[] | null {
  if (transfersCache && transfersCache.userId === userId) {
    return transfersCache.transfers;
  }
  return null;
}

export function setCachedTransfers(userId: number, transfers: AccountTransfer[]): void {
  transfersCache = { userId, transfers };
}

export function getCachedBankLedger(
  userId: number,
  bankId: number
): { items: BankLedgerItem[]; months: string[] } | null {
  if (bankLedgerCache && bankLedgerCache.userId === userId) {
    return bankLedgerCache.ledgers.get(bankId) || null;
  }
  return null;
}

export function setCachedBankLedger(
  userId: number,
  bankId: number,
  data: { items: BankLedgerItem[]; months: string[] }
): void {
  if (!bankLedgerCache || bankLedgerCache.userId !== userId) {
    bankLedgerCache = { userId, ledgers: new Map() };
  }
  bankLedgerCache.ledgers.set(bankId, data);
}

export function getCachedCardLedger(
  userId: number,
  cardKey: string
): { items: CardLedgerItem[]; months: string[] } | null {
  if (cardLedgerCache && cardLedgerCache.userId === userId) {
    return cardLedgerCache.ledgers.get(cardKey) || null;
  }
  return null;
}

export function setCachedCardLedger(
  userId: number,
  cardKey: string,
  data: { items: CardLedgerItem[]; months: string[] }
): void {
  if (!cardLedgerCache || cardLedgerCache.userId !== userId) {
    cardLedgerCache = { userId, ledgers: new Map() };
  }
  cardLedgerCache.ledgers.set(cardKey, data);
}

export function getCachedBootstrapMonth(userId: number, monthKey: string): BootstrapData | null {
  if (bootstrapMonthCache && bootstrapMonthCache.userId === userId) {
    return bootstrapMonthCache.months.get(monthKey) || null;
  }
  return null;
}

export function setCachedBootstrapMonth(
  userId: number,
  monthKey: string,
  data: BootstrapData
): void {
  if (!bootstrapMonthCache || bootstrapMonthCache.userId !== userId) {
    bootstrapMonthCache = { userId, months: new Map() };
  }
  bootstrapMonthCache.months.set(monthKey, data);
}

/** Invalidate derived data caches after any mutation (add/edit/delete/transfer/restore). */
export function invalidateDataCaches(): void {
  cacheVersion += 1;
  txHistoryCache = null;
  txInFlightPromise = null;
  txInFlightUserId = null;
  reportCache = null;
  transfersCache = null;
  bootstrapMonthCache = null;
  bankLedgerCache = null;
  cardLedgerCache = null;
}

/** Clear all in-memory and localStorage caches on sign-out. */
export function clearAllAppCaches(): void {
  invalidateDataCaches();
  try {
    localStorage.removeItem('mm_bootstrap_cache');
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith('mm_report_cache_')) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }
}
