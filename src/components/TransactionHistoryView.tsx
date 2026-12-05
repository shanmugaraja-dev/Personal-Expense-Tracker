import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Pencil,
  Trash2,
  X,
  AlertCircle,
  CheckCircle2,
  Filter,
  CreditCard as CreditCardIcon,
} from 'lucide-react';
import { AppSelect, type AppSelectGroup } from './AppSelect';
import type {
  BankAccount,
  CategorySummary,
  CreditCard,
  ExpenseTracker,
  UnifiedTransaction,
} from '../types';
import {
  apiFetch,
  formatDateShort,
  formatINR,
  formatMonthLabel,
  todayISO,
} from '../lib/format';
import {
  getCachedTransactions,
  getInFlightTransactionsFetch,
  invalidateDataCaches,
  setCachedTransactions,
  setInFlightTransactionsFetch,
} from '../lib/cache';
import { getOfflineTransactions, saveOfflineTransactions } from '../lib/offlineDb';
import { useBackHandler } from '../lib/backNav';
import {
  buildAmountSearchTerms,
  buildDateSearchTerms,
  matchesSearchQuery,
} from '../lib/search';
import { BottomSheetModal } from './BottomSheetModal';
import { EditExpenseModal } from './EditExpenseModal';
import { EditIncomeModal } from './EditIncomeModal';

interface TransactionHistoryViewProps {
  userId: number;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  initialCardId?: number | 'all';
  initialBankId?: number;
  initialMonth?: string;
  categories: CategorySummary[];
  trackers?: ExpenseTracker[];
  splitContacts?: string[];
  refreshNonce?: number;
  onRefreshBootstrap: () => Promise<void>;
}

function extractMonths(txs: UnifiedTransaction[]): string[] {
  const mSet = new Set<string>();
  for (const t of txs) {
    if (t.month) mSet.add(t.month);
  }
  return Array.from(mSet).sort().reverse();
}

export const TransactionHistoryView: React.FC<TransactionHistoryViewProps> = ({
  userId,
  bankAccounts,
  creditCards = [],
  initialCardId,
  initialBankId,
  initialMonth,
  categories,
  trackers = [],
  splitContacts = [],
  refreshNonce,
  onRefreshBootstrap,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [monthFilter, setMonthFilter] = useState<string>(() => initialMonth || 'all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [bankFilter, setBankFilter] = useState<string>(() =>
    initialCardId === 'all'
      ? 'card:all'
      : initialCardId
      ? `card:${initialCardId}`
      : initialBankId
      ? `bank:${initialBankId}`
      : ''
  );
  const [paymentModeFilter, setPaymentModeFilter] = useState<'all' | 'bank' | 'credit_card' | 'cc_payment'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [trackerFilter, setTrackerFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  useEffect(() => {
    if (initialCardId === 'all') {
      setBankFilter('card:all');
      setTypeFilter('all');
    } else if (initialCardId) {
      setBankFilter(`card:${initialCardId}`);
      setTypeFilter('all');
    } else if (initialBankId) {
      setBankFilter(`bank:${initialBankId}`);
      setTypeFilter('all');
    }
  }, [initialCardId, initialBankId]);

  useEffect(() => {
    if (initialMonth !== undefined) {
      setMonthFilter(initialMonth || 'all');
    }
  }, [initialMonth]);

  const [allTransactions, setAllTransactions] = useState<UnifiedTransaction[]>(() => {
    return getCachedTransactions(userId)?.transactions || [];
  });
  const [months, setMonths] = useState<string[]>(() => {
    return getCachedTransactions(userId)?.months || [];
  });
  const [loading, setLoading] = useState<boolean>(() => !getCachedTransactions(userId));
  const hasDataRef = useRef<boolean>(allTransactions.length > 0);
  hasDataRef.current = allTransactions.length > 0;

  const [selectedTx, setSelectedTx] = useState<UnifiedTransaction | null>(null);
  const [editingTx, setEditingTx] = useState<UnifiedTransaction | null>(null);
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<UnifiedTransaction | null>(null);
  const [deleting, setDeleting] = useState(false);

  useBackHandler(Boolean(selectedTx), () => setSelectedTx(null));
  useBackHandler(Boolean(confirmDeleteTx), () => setConfirmDeleteTx(null));
  useBackHandler(Boolean(editingTx), () => setEditingTx(null));

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);
  const [visibleLimit, setVisibleLimit] = useState<number>(60);

  const loadAllTransactions = useCallback(
    async (forceRefresh = false) => {
      const memCached = !forceRefresh ? getCachedTransactions(userId) : null;
      if (memCached) {
        setAllTransactions(memCached.transactions);
        setMonths(memCached.months);
        setLoading(false);
      } else {
        // Check IndexedDB offline cache before showing loading state
        const offlineTxs = await getOfflineTransactions();
        if (offlineTxs.length > 0 && !forceRefresh) {
          setAllTransactions((prev) => (prev.length > 0 ? prev : offlineTxs));
          setMonths((prev) => (prev.length > 0 ? prev : extractMonths(offlineTxs)));
          setLoading(false);
        }
      }

      try {
        let reqPromise = !forceRefresh ? getInFlightTransactionsFetch(userId) : null;
        if (!reqPromise) {
          reqPromise = apiFetch<{ transactions: UnifiedTransaction[]; months: string[] }>(
            '/api/transactions?type=all&month=all'
          )
            .then((res) => {
              setCachedTransactions(userId, res.transactions, res.months);
              void saveOfflineTransactions(res.transactions);
              return res;
            })
            .finally(() => {
              setInFlightTransactionsFetch(userId, null);
            });
          setInFlightTransactionsFetch(userId, reqPromise);
        }

        const res = await reqPromise;
        setAllTransactions(res.transactions);
        setMonths(res.months);
      } catch (err) {
        if (!memCached && !hasDataRef.current) {
          setError(err instanceof Error ? err.message : 'Failed to load transaction history.');
        }
      } finally {
        setLoading(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadAllTransactions(false);
  }, [loadAllTransactions]);

  useEffect(() => {
    if (refreshNonce && refreshNonce > 0) {
      void loadAllTransactions(true);
    }
  }, [refreshNonce, loadAllTransactions]);

  // Instant 0ms client-side filtering across tabs, month, dates, account, card, category, and search
  const transactions = useMemo(() => {
    const catIdNum = categoryFilter ? Number(categoryFilter) : 0;
    const trackerIdNum = trackerFilter ? Number(trackerFilter) : 0;
    const searchLower = search.trim().toLowerCase();
    const isCardFilter = bankFilter.startsWith('card:');
    const isAllCardsFilter = bankFilter === 'card:all';
    const isBankFilter = bankFilter.startsWith('bank:');
    const filterTargetId = bankFilter.includes(':') && !isAllCardsFilter
      ? Number(bankFilter.split(':')[1] || 0)
      : bankFilter && !isAllCardsFilter
      ? Number(bankFilter)
      : 0;

    return allTransactions.filter((item) => {
      if (typeFilter === 'income' && item.tx_type !== 'income') return false;
      if (typeFilter === 'expense' && item.tx_type !== 'expense') return false;
      if (paymentModeFilter === 'credit_card') {
        if (item.tx_type !== 'expense' || !item.credit_card_id) return false;
      } else if (paymentModeFilter === 'bank') {
        if (item.tx_type === 'cc_payment' || Boolean(item.credit_card_id)) return false;
      } else if (paymentModeFilter === 'cc_payment') {
        if (item.tx_type !== 'cc_payment') return false;
      }

      if (monthFilter && monthFilter !== 'all' && item.month !== monthFilter) return false;
      if (startDate && item.date < startDate) return false;
      if (endDate && item.date > endDate) return false;

      if (isAllCardsFilter) {
        if (!item.credit_card_id) return false;
      } else if (filterTargetId > 0) {
        if (isCardFilter) {
          if (item.credit_card_id !== filterTargetId) return false;
        } else if (isBankFilter || bankFilter) {
          if (item.bank_account_id !== filterTargetId) return false;
        }
      }

      if (catIdNum > 0) {
        if (item.tx_type === 'expense') {
          if (item.category_id !== catIdNum) return false;
        } else if (item.tx_type === 'income') {
          const hasCat = (item.allocations ?? []).some((a) => a.category_id === catIdNum);
          if (!hasCat) return false;
        } else {
          return false;
        }
      }
      if (trackerIdNum > 0) {
        if (item.tx_type !== 'expense' || item.tracker_id !== trackerIdNum) return false;
      }
      if (searchLower) {
        const modeKeyword =
          item.tx_type === 'income'
            ? 'income credit'
            : item.tx_type === 'cc_payment'
            ? 'bill pay payment credit card'
            : item.credit_card_id
            ? 'expense credit card'
            : 'expense bank cash';
        const matched = matchesSearchQuery(search, [
          item.bank_name,
          item.bank_nickname,
          item.card_name,
          item.card_last4,
          item.notes,
          item.source,
          item.description,
          item.category_name,
          item.subcategory,
          item.tracker_name,
          modeKeyword,
          ...(item.splits ?? []).map((s) => s.person_name),
          ...(item.allocations ?? []).map((a) => a.category_name),
          buildAmountSearchTerms(item.amount),
          buildDateSearchTerms(item.date),
        ]);
        if (!matched) return false;
      }
      return true;
    });
  }, [
    allTransactions,
    typeFilter,
    paymentModeFilter,
    monthFilter,
    startDate,
    endDate,
    bankFilter,
    categoryFilter,
    trackerFilter,
    search,
  ]);

  const handleDelete = async (tx: UnifiedTransaction) => {
    setError(null);
    setSuccess(null);
    setDeleting(true);
    try {
      const endpoint =
        tx.tx_type === 'income'
          ? `/api/income/${tx.id}`
          : tx.tx_type === 'cc_payment'
          ? `/api/credit-cards/payments/${tx.id}/reverse`
          : tx.tx_type === 'split_settlement'
          ? `/api/splits/settlements/${tx.id}/reverse`
          : `/api/expenses/${tx.id}`;
      const method =
        tx.tx_type === 'cc_payment' || tx.tx_type === 'split_settlement' ? 'POST' : 'DELETE';
      await apiFetch(endpoint, { method });
      invalidateDataCaches();
      setConfirmDeleteTx(null);
      setSelectedTx(null);
      setSuccess(
        tx.tx_type === 'cc_payment' || tx.tx_type === 'split_settlement'
          ? `Reversed ${tx.tx_code} successfully.`
          : `Deleted ${tx.tx_code} successfully.`
      );
      await Promise.all([onRefreshBootstrap(), loadAllTransactions(true)]);
    } catch (err) {
      setConfirmDeleteTx(null);
      setError(err instanceof Error ? err.message : 'Failed to delete transaction.');
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setTypeFilter('all');
    setPaymentModeFilter('all');
    setMonthFilter('all');
    setStartDate('');
    setEndDate('');
    setBankFilter('');
    setCategoryFilter('');
    setTrackerFilter('');
    setSearch('');
  };

  const todayStr = useMemo(() => todayISO(), []);
  const yesterdayStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const groupedTransactions = useMemo(() => {
    const dailyTotals = new Map<string, number>();
    for (const tx of transactions) {
      const delta =
        tx.tx_type === 'income'
          ? tx.amount
          : tx.tx_type === 'expense'
          ? -(tx.personal_amount ?? tx.amount)
          : 0;
      dailyTotals.set(tx.date, (dailyTotals.get(tx.date) || 0) + delta);
    }

    const sliced = transactions.slice(0, visibleLimit);
    const groups: Array<{
      date: string;
      label: string;
      netTotal: number;
      items: UnifiedTransaction[];
    }> = [];
    const byDate = new Map<string, typeof groups[number]>();

    for (const tx of sliced) {
      let grp = byDate.get(tx.date);
      if (!grp) {
        const label =
          tx.date === todayStr
            ? 'Today'
            : tx.date === yesterdayStr
            ? 'Yesterday'
            : formatDateShort(tx.date);
        grp = { date: tx.date, label, netTotal: dailyTotals.get(tx.date) || 0, items: [] };
        byDate.set(tx.date, grp);
        groups.push(grp);
      }
      grp.items.push(tx);
    }
    return groups;
  }, [transactions, visibleLimit, todayStr, yesterdayStr]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (monthFilter !== 'all') {
      chips.push({
        key: 'month',
        label: formatMonthLabel(monthFilter),
        onClear: () => setMonthFilter('all'),
      });
    }
    if (bankFilter) {
      if (bankFilter === 'card:all') {
        chips.push({
          key: 'account',
          label: 'All Credit Cards',
          onClear: () => setBankFilter(''),
        });
      } else if (bankFilter.startsWith('card:')) {
        const cId = Number(bankFilter.split(':')[1] || 0);
        const card = creditCards.find((c) => c.id === cId);
        chips.push({
          key: 'account',
          label: card ? `${card.card_name} (Card)` : 'Credit Card',
          onClear: () => setBankFilter(''),
        });
      } else {
        const bId = bankFilter.startsWith('bank:') ? bankFilter.split(':')[1] : bankFilter;
        const bank = bankAccounts.find((b) => String(b.id) === bId);
        chips.push({
          key: 'bank',
          label: bank?.bank_name || 'Account',
          onClear: () => setBankFilter(''),
        });
      }
    }
    if (paymentModeFilter !== 'all') {
      const modeLabels: Record<string, string> = {
        bank: 'Bank & Cash',
        credit_card: 'Credit Cards',
        cc_payment: 'Card Bill Payments',
      };
      chips.push({
        key: 'mode',
        label: modeLabels[paymentModeFilter] || paymentModeFilter,
        onClear: () => setPaymentModeFilter('all'),
      });
    }
    if (categoryFilter) {
      const cat = categories.find((c) => String(c.id) === categoryFilter);
      chips.push({
        key: 'category',
        label: cat?.name || 'Category',
        onClear: () => setCategoryFilter(''),
      });
    }
    if (trackerFilter) {
      const tr = trackers.find((t) => String(t.id) === trackerFilter);
      chips.push({
        key: 'tracker',
        label: tr?.name || 'Collection',
        onClear: () => setTrackerFilter(''),
      });
    }
    if (search.trim()) {
      chips.push({
        key: 'search',
        label: `"${search.trim()}"`,
        onClear: () => setSearch(''),
      });
    }
    return chips;
  }, [monthFilter, bankFilter, paymentModeFilter, categoryFilter, trackerFilter, search, bankAccounts, creditCards, categories, trackers]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
          Transaction Activity
        </h2>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono-num">
          {transactions.length} {transactions.length === 1 ? 'record' : 'records'}
        </span>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search title, category, amount, notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm bg-[#ede9df] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2.5 p-1 text-slate-500 dark:text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Type Filter Pills */}
            <div className="flex-1 sm:flex-none flex items-center p-1 bg-[#e4dfd3] dark:bg-slate-800 border border-[#d9d2c5] dark:border-transparent rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTypeFilter('all')}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                  typeFilter === 'all'
                    ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs font-bold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('expense')}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                  typeFilter === 'expense'
                    ? 'bg-[#fcfbf8] dark:bg-slate-700 text-rose-700 dark:text-rose-400 shadow-2xs font-bold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Expenses
              </button>
              <button
                type="button"
                onClick={() => setTypeFilter('income')}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                  typeFilter === 'income'
                    ? 'bg-[#fcfbf8] dark:bg-slate-700 text-emerald-700 dark:text-emerald-400 shadow-2xs font-bold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Income
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowMobileFilters(!showMobileFilters)}
              className={`inline-flex sm:hidden items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border transition-all active:scale-95 touch-target ${
                showMobileFilters || monthFilter !== 'all' || bankFilter || categoryFilter
                  ? 'bg-blue-100/80 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border-blue-300 dark:border-blue-800 font-bold'
                  : 'bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-[#d9d2c5] dark:border-transparent'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filters</span>
            </button>
          </div>
        </div>

        {/* Filter Dropdowns (Desktop & expandable mobile — full column per select to avoid text overlap) */}
        <div className={`grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2.5 border-t border-slate-200/80 dark:border-white/[0.06] ${showMobileFilters ? 'grid' : 'hidden sm:grid'}`}>
          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Month</label>
            <AppSelect
              title="Select Month"
              value={monthFilter}
              onChange={(val) => setMonthFilter(val)}
              options={[
                { value: 'all', label: 'All Months' },
                ...months.map((m) => ({ value: m, label: formatMonthLabel(m) })),
              ]}
            />
          </div>

          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Account / Card</label>
            <AppSelect
              title="Filter by Account or Card"
              value={bankFilter}
              onChange={(val) => setBankFilter(val)}
              options={[{ value: '', label: 'All Accounts & Cards' }]}
              groups={
                [
                  {
                    label: 'Bank & Cash',
                    options: bankAccounts.map((b) => ({
                      value: `bank:${b.id}`,
                      label: b.bank_name,
                      hint: formatINR(b.current_balance),
                    })),
                  },
                  ...(creditCards.length > 0
                    ? [
                        {
                          label: 'Credit Cards',
                          options: [
                            { value: 'card:all', label: 'All Credit Cards', hint: `${creditCards.length} cards` },
                            ...creditCards.map((c) => ({
                              value: `card:${c.id}`,
                              label: c.card_name,
                              hint: 'Card',
                            })),
                          ],
                        },
                      ]
                    : []),
                ] satisfies AppSelectGroup[]
              }
            />
          </div>

          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Payment Mode</label>
            <AppSelect
              title="Payment Mode"
              value={paymentModeFilter}
              onChange={(val) => setPaymentModeFilter(val as any)}
              options={[
                { value: 'all', label: 'All Modes' },
                { value: 'bank', label: 'Bank / Cash' },
                { value: 'credit_card', label: 'Credit Cards' },
                { value: 'cc_payment', label: 'Card Bills' },
              ]}
            />
          </div>

          <div className="min-w-0">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Category</label>
            <AppSelect
              title="Filter by Category"
              value={categoryFilter}
              onChange={(val) => setCategoryFilter(val)}
              options={[
                { value: '', label: 'All Categories' },
                ...categories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                })),
              ]}
            />
          </div>

          {trackers.length > 0 && (
            <div className="min-w-0">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Collection</label>
              <AppSelect
                title="Filter by Collection"
                value={trackerFilter}
                onChange={(val) => setTrackerFilter(val)}
                options={[
                  { value: '', label: 'All Collections' },
                  ...trackers.map((t) => ({
                    value: String(t.id),
                    label: t.name,
                  })),
                ]}
              />
            </div>
          )}

          <div className="col-span-2 sm:col-span-1 flex items-end">
            <button
              type="button"
              onClick={resetFilters}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white bg-[#e4dfd3] hover:bg-[#d8d2c3] dark:bg-slate-800 rounded-xl transition active:scale-95"
            >
              Reset Filters
            </button>
          </div>
        </div>

        {/* Active Filter Chips */}
        {activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {activeFilterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onClear}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/60 active:scale-95 transition-all"
              >
                <span>{chip.label}</span>
                <X className="w-3 h-3" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Date-Grouped Transactions List */}
      {loading ? (
        <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-8 text-center text-xs text-slate-600 dark:text-slate-400">
          Loading transaction records...
        </div>
      ) : groupedTransactions.length === 0 ? (
        <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-8 text-center text-xs text-slate-600 dark:text-slate-400">
          No transactions found matching your criteria.
        </div>
      ) : (
        <div className="space-y-3.5">
          {groupedTransactions.map((group) => (
            <div key={group.date} className="space-y-1.5">
              <div className="flex items-center justify-between px-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <span>{group.label}</span>
                <span
                  className={`font-mono-num ${
                    group.netTotal >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {group.netTotal >= 0 ? '+' : ''}
                  {formatINR(group.netTotal)}
                </span>
              </div>

              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-xs divide-y divide-stone-200/80 dark:divide-white/[0.06]">
                {group.items.map((tx) => {
                  const isIncome = tx.tx_type === 'income';
                  const isBillPay = tx.tx_type === 'cc_payment';
                  const isSettlement = tx.tx_type === 'split_settlement';
                  const isSettlementIn = isSettlement && tx.split_direction !== 'PAYABLE';
                  const isCardExp = tx.tx_type === 'expense' && Boolean(tx.credit_card_id);
                  const isFriendPaid = tx.tx_type === 'expense' && tx.payment_method === 'FRIEND_PAID';
                  const hasSplit = tx.tx_type === 'expense' && tx.split_mode && tx.split_mode !== 'NONE';
                  const displayAmt =
                    tx.tx_type === 'expense' ? tx.personal_amount ?? tx.amount : tx.amount;
                  return (
                  <div
                    key={tx.uid}
                    onClick={() => setSelectedTx(tx)}
                    className="p-3.5 hover:bg-[#f3efe6] dark:hover:bg-white/[0.03] active:bg-[#e8e3d8] dark:active:bg-white/[0.05] cursor-pointer transition-colors flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isIncome || isSettlementIn
                            ? 'bg-emerald-100/85 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                            : isBillPay
                            ? 'bg-indigo-100/85 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400'
                            : isSettlement
                            ? 'bg-amber-100/85 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                            : 'bg-rose-100/85 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {isIncome || isSettlementIn ? (
                          <ArrowUpRight className="w-4 h-4" />
                        ) : isBillPay ? (
                          <CreditCardIcon className="w-4 h-4" />
                        ) : (
                          <ArrowDownRight className="w-4 h-4" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                          <span className="truncate">
                            {isIncome ? `${tx.source} Income` : tx.description || tx.category_name}
                          </span>
                          {isCardExp && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                              Card
                            </span>
                          )}
                          {isBillPay && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                              Bill Pay
                            </span>
                          )}
                          {tx.tracker_name && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold shrink-0">
                              {tx.tracker_name}
                            </span>
                          )}
                          {hasSplit && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[9px] font-bold uppercase shrink-0">
                              {isFriendPaid ? 'Friend Paid' : 'Split'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                          {isBillPay
                            ? `Bill Payment • ${tx.bank_name} → ${tx.card_name}`
                            : isSettlement
                            ? `${tx.category_name} • ${tx.credit_card_id ? tx.card_name : tx.bank_name}`
                            : isFriendPaid
                            ? `${tx.category_name} • Paid by ${tx.splits?.[0]?.person_name || 'Friend'}`
                            : isCardExp
                            ? `${tx.category_name} • ${tx.card_name}${tx.card_last4 ? ` ••${tx.card_last4}` : ''}`
                            : `${tx.category_name || tx.source} • ${tx.bank_name}`}
                          {hasSplit && !isFriendPaid ? ` • Paid ${formatINR(tx.amount)}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex items-center gap-2.5">
                      <div>
                        <div
                          className={`font-extrabold font-mono-num text-sm ${
                            isIncome || isSettlementIn
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isBillPay
                              ? 'text-indigo-600 dark:text-indigo-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {isIncome || isSettlementIn ? '+' : isBillPay ? '' : '-'}
                          {formatINR(displayAmt)}
                        </div>
                        <div className={`text-[11px] font-mono-num ${tx.tx_code === 'PENDING' ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-slate-400 dark:text-slate-500'}`}>
                          {tx.tx_code === 'PENDING' ? 'Pending sync' : tx.tx_code}
                        </div>
                      </div>

                      {tx.tx_code !== 'PENDING' && (
                        <div className="hidden sm:flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {!isBillPay && !isSettlement && (
                            <button
                              type="button"
                              onClick={() => setEditingTx(tx)}
                              className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTx(tx)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                            title={isBillPay || isSettlement ? 'Reverse' : 'Delete'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          ))}

          {transactions.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 60)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-full hover:bg-[#ede9df] dark:hover:bg-slate-800 active:scale-95 transition-all"
              >
                Load more ({transactions.length - visibleLimit} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Transaction Detail Drawer / Modal */}
      {selectedTx && (
        <BottomSheetModal
          onClose={() => setSelectedTx(null)}
          maxWidthClass="sm:max-w-lg"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel="Transaction Details"
        >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                  {selectedTx.tx_code} • {formatDateShort(selectedTx.date)}
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                  {selectedTx.tx_type === 'income' ? `${selectedTx.source} Income` : selectedTx.description}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">
                  {selectedTx.tx_type === 'expense' && selectedTx.split_mode && selectedTx.split_mode !== 'NONE'
                    ? 'Your Share / Paid'
                    : 'Amount'}
                </span>
                <span className={`text-base font-extrabold font-mono-num ${
                  selectedTx.tx_type === 'income' || (selectedTx.tx_type === 'split_settlement' && selectedTx.split_direction !== 'PAYABLE')
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}>
                  {selectedTx.tx_type === 'income' || (selectedTx.tx_type === 'split_settlement' && selectedTx.split_direction !== 'PAYABLE') ? '+' : '-'}{' '}
                  {formatINR(
                    selectedTx.tx_type === 'expense'
                      ? selectedTx.personal_amount ?? selectedTx.amount
                      : selectedTx.amount
                  )}
                </span>
                {selectedTx.tx_type === 'expense' &&
                  selectedTx.split_mode &&
                  selectedTx.split_mode !== 'NONE' &&
                  selectedTx.payment_method !== 'FRIEND_PAID' && (
                    <span className="block text-[10px] text-slate-500 font-mono-num">
                      Total Paid: {formatINR(selectedTx.amount)}
                    </span>
                  )}
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">
                  {selectedTx.credit_card_id && selectedTx.tx_type === 'expense' ? 'Credit Card' : 'Account'}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {selectedTx.tx_type === 'cc_payment'
                    ? `${selectedTx.bank_name} → ${selectedTx.card_name}`
                    : selectedTx.payment_method === 'FRIEND_PAID'
                    ? `Paid by ${selectedTx.splits?.[0]?.person_name || 'Friend'}`
                    : selectedTx.credit_card_id
                    ? `${selectedTx.card_name}${selectedTx.card_last4 ? ` ••${selectedTx.card_last4}` : ''} (Card)`
                    : selectedTx.bank_name}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Category</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {selectedTx.category_name || selectedTx.source}
                  {selectedTx.tracker_name ? ` • ${selectedTx.tracker_name}` : ''}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Notes</span>
                <span className="text-slate-700 dark:text-slate-300">{selectedTx.notes || '—'}</span>
              </div>
            </div>

            {selectedTx.splits && selectedTx.splits.length > 0 && (
              <div className="p-3 rounded-xl bg-[#ede9df]/60 dark:bg-slate-800/50 space-y-1.5 text-xs">
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  {selectedTx.split_mode === 'FRIEND_PAID' ? 'You Owe' : 'Split Breakdown'}
                </div>
                {selectedTx.splits.map((sp) => (
                  <div key={sp.id} className="flex items-center justify-between">
                    <span className="text-slate-700 dark:text-slate-300">
                      {sp.person_name}{' '}
                      <span className="text-[10px] text-slate-500">({sp.status.toLowerCase()})</span>
                    </span>
                    <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                      {formatINR(sp.split_amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {selectedTx.tx_code !== 'PENDING' && (
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const t = selectedTx;
                    setSelectedTx(null);
                    setConfirmDeleteTx(t);
                  }}
                  className="px-4 py-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl active:scale-95"
                >
                  {selectedTx.tx_type === 'cc_payment' || selectedTx.tx_type === 'split_settlement'
                    ? 'Reverse'
                    : 'Delete'}
                </button>
                {selectedTx.tx_type !== 'cc_payment' && selectedTx.tx_type !== 'split_settlement' && (
                  <button
                    type="button"
                    onClick={() => {
                      const t = selectedTx;
                      setSelectedTx(null);
                      setEditingTx(t);
                    }}
                    className="px-5 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl active:scale-95"
                  >
                    Edit
                  </button>
                )}
              </div>
            )}
        </BottomSheetModal>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteTx && (
        <BottomSheetModal
          onClose={() => setConfirmDeleteTx(null)}
          maxWidthClass="sm:max-w-sm"
          panelClassName="p-5 pt-1 sm:pt-5 space-y-3"
          ariaLabel="Confirm Delete"
        >
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Delete {confirmDeleteTx.tx_code}?</h4>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              This will refund or reverse {formatINR(confirmDeleteTx.amount)} and update balances across{' '}
              {confirmDeleteTx.credit_card_id
                ? confirmDeleteTx.card_name || 'your credit card'
                : confirmDeleteTx.bank_name}
              .
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteTx(null)}
                className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => handleDelete(confirmDeleteTx)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl"
              >
                {deleting ? 'Deleting...' : 'Confirm'}
              </button>
            </div>
        </BottomSheetModal>
      )}
      {/* Edit Expense Modal */}
      {editingTx && editingTx.tx_type === 'expense' && (
        <EditExpenseModal
          expense={editingTx}
          bankAccounts={bankAccounts}
          creditCards={creditCards}
          categories={categories}
          trackers={trackers}
          splitContacts={splitContacts}
          onClose={() => setEditingTx(null)}
          onSuccess={async () => {
            invalidateDataCaches();
            setSuccess(`Updated ${editingTx.tx_code}.`);
            setEditingTx(null);
            await Promise.all([onRefreshBootstrap(), loadAllTransactions(true)]);
          }}
        />
      )}

      {/* Edit Income Modal (Without category budget allocation) */}
      {editingTx && editingTx.tx_type === 'income' && (
        <EditIncomeModal
          income={editingTx}
          bankAccounts={bankAccounts}
          onClose={() => setEditingTx(null)}
          onSuccess={async () => {
            invalidateDataCaches();
            setSuccess(`Updated ${editingTx.tx_code}.`);
            setEditingTx(null);
            await Promise.all([onRefreshBootstrap(), loadAllTransactions(true)]);
          }}
        />
      )}
    </div>
  );
};
