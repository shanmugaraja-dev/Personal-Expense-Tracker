import type {
  AccountTransfer,
  BootstrapData,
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

let txHistoryCache: TxCacheEntry | null = null;
let txInFlightPromise: Promise<{ transactions: UnifiedTransaction[]; months: string[] }> | null = null;
let txInFlightUserId: number | null = null;

let reportCache: ReportCacheEntry | null = null;
let transfersCache: TransfersCacheEntry | null = null;
let bootstrapMonthCache: BootstrapMonthCacheEntry | null = null;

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
  txHistoryCache = null;
  txInFlightPromise = null;
  txInFlightUserId = null;
  reportCache = null;
  transfersCache = null;
  bootstrapMonthCache = null;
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
