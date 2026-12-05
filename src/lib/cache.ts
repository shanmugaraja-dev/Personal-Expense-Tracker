import type {
  AccountTransfer,
  BankLedgerItem,
  BootstrapData,
  CardLedgerItem,
  ExpenseSplitItem,
  MonthlyReportResponse,
  SplitOverviewSummary,
  SplitPersonSummary,
  SplitSettlementItem,
  TrackerDetailSummary,
  UnifiedTransaction,
} from '../types';

export interface SplitsCacheData {
  summary: SplitOverviewSummary;
  people: SplitPersonSummary[];
  items: ExpenseSplitItem[];
  settlements: SplitSettlementItem[];
}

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
let splitsCache: { userId: number; data: SplitsCacheData } | null = null;
let splitsInFlightPromise: Promise<SplitsCacheData> | null = null;
let splitsInFlightUserId: number | null = null;
let trackerDetailCache: { userId: number; details: Map<number, TrackerDetailSummary> } | null = null;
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

export function getCachedSplits(userId: number): SplitsCacheData | null {
  if (splitsCache && splitsCache.userId === userId) {
    return splitsCache.data;
  }
  return null;
}

export function setCachedSplits(userId: number, data: SplitsCacheData): void {
  splitsCache = { userId, data };
}

export function getInFlightSplitsFetch(userId: number): Promise<SplitsCacheData> | null {
  if (splitsInFlightPromise && splitsInFlightUserId === userId) {
    return splitsInFlightPromise;
  }
  return null;
}

export function setInFlightSplitsFetch(
  userId: number,
  promise: Promise<SplitsCacheData> | null
): void {
  splitsInFlightUserId = promise ? userId : null;
  splitsInFlightPromise = promise;
}

export function getCachedTrackerDetail(
  userId: number,
  trackerId: number
): TrackerDetailSummary | null {
  if (trackerDetailCache && trackerDetailCache.userId === userId) {
    return trackerDetailCache.details.get(trackerId) || null;
  }
  return null;
}

export function setCachedTrackerDetail(
  userId: number,
  trackerId: number,
  detail: TrackerDetailSummary
): void {
  if (!trackerDetailCache || trackerDetailCache.userId !== userId) {
    trackerDetailCache = { userId, details: new Map() };
  }
  trackerDetailCache.details.set(trackerId, detail);
}

/** Patch tracker_id/tracker_name in-place inside cached transactions for instant link/unlink UI. */
export function patchCachedTransactionTrackers(
  userId: number,
  expenseIds: number[],
  trackerId: number | null,
  trackerName: string
): void {
  if (!txHistoryCache || txHistoryCache.userId !== userId || expenseIds.length === 0) return;
  const idSet = new Set(expenseIds);
  txHistoryCache = {
    ...txHistoryCache,
    transactions: txHistoryCache.transactions.map((tx) => {
      if (tx.tx_type !== 'expense' || !idSet.has(tx.id)) return tx;
      return {
        ...tx,
        tracker_id: trackerId,
        tracker_name: trackerId ? trackerName : '',
      };
    }),
  };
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
  splitsCache = null;
  splitsInFlightPromise = null;
  splitsInFlightUserId = null;
  trackerDetailCache = null;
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
