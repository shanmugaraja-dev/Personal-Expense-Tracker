import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Pencil,
  Trash2,
  X,
  Download,
  AlertCircle,
  CheckCircle2,
  Filter,
} from 'lucide-react';
import type {
  AuditLogEntry,
  BankAccount,
  CategorySummary,
  UnifiedTransaction,
} from '../types';
import {
  apiFetch,
  downloadAuthorizedFile,
  formatDateShort,
  formatINR,
  formatMonthLabel,
} from '../lib/format';
import { AddMoneyView } from './AddMoneyView';
import { AddExpenseView } from './AddExpenseView';

interface TransactionHistoryViewProps {
  bankAccounts: BankAccount[];
  categories: CategorySummary[];
  onRefreshBootstrap: () => Promise<void>;
}

export const TransactionHistoryView: React.FC<TransactionHistoryViewProps> = ({
  bankAccounts,
  categories,
  onRefreshBootstrap,
}) => {
  const [activeTab, setActiveTab] = useState<'ledger' | 'audit'>('ledger');

  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [bankFilter, setBankFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  const [transactions, setTransactions] = useState<UnifiedTransaction[]>([]);
  const [months, setMonths] = useState<string[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const [selectedTx, setSelectedTx] = useState<UnifiedTransaction | null>(null);
  const [editingTx, setEditingTx] = useState<UnifiedTransaction | null>(null);
  const [confirmDeleteTx, setConfirmDeleteTx] = useState<UnifiedTransaction | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('type', typeFilter);
      if (monthFilter) params.set('month', monthFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (bankFilter) params.set('bankId', bankFilter);
      if (categoryFilter) params.set('categoryId', categoryFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await apiFetch<{ transactions: UnifiedTransaction[]; months: string[] }>(
        `/api/transactions?${params.toString()}`
      );
      setTransactions(res.transactions);
      setMonths(res.months);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transaction history.');
    } finally {
      setLoading(false);
    }
  }, [typeFilter, monthFilter, startDate, endDate, bankFilter, categoryFilter, search]);

  const loadAuditLogs = useCallback(async () => {
    try {
      const res = await apiFetch<{ logs: AuditLogEntry[] }>('/api/audit-logs');
      setAuditLogs(res.logs);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions]);

  useEffect(() => {
    if (activeTab === 'audit') {
      void loadAuditLogs();
    }
  }, [activeTab, loadAuditLogs]);

  const handleDelete = async (tx: UnifiedTransaction) => {
    setError(null);
    setSuccess(null);
    setDeleting(true);
    try {
      const endpoint =
        tx.tx_type === 'income' ? `/api/income/${tx.id}` : `/api/expenses/${tx.id}`;
      await apiFetch(endpoint, { method: 'DELETE' });
      setConfirmDeleteTx(null);
      setSelectedTx(null);
      setSuccess(`Deleted ${tx.tx_code} successfully.`);
      await onRefreshBootstrap();
      await loadTransactions();
      await loadAuditLogs();
    } catch (err) {
      setConfirmDeleteTx(null);
      setError(err instanceof Error ? err.message : 'Failed to delete transaction.');
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setTypeFilter('all');
    setMonthFilter('all');
    setStartDate('');
    setEndDate('');
    setBankFilter('');
    setCategoryFilter('');
    setSearch('');
  };

  if (editingTx) {
    if (editingTx.tx_type === 'income') {
      return (
        <AddMoneyView
          bankAccounts={bankAccounts}
          categories={categories}
          editingIncome={editingTx}
          onCancelEdit={() => setEditingTx(null)}
          onSuccess={async () => {
            await onRefreshBootstrap();
            await loadTransactions();
            await loadAuditLogs();
            setSuccess(`Updated ${editingTx.tx_code}.`);
            setEditingTx(null);
          }}
        />
      );
    }
    return (
      <AddExpenseView
        bankAccounts={bankAccounts}
        categories={categories}
        editingExpense={editingTx}
        onCancelEdit={() => setEditingTx(null)}
        onSuccess={async () => {
          await onRefreshBootstrap();
          await loadTransactions();
          await loadAuditLogs();
          setSuccess(`Updated ${editingTx.tx_code}.`);
          setEditingTx(null);
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + View Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Transaction Activity
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Chronological ledger with filters and audit records
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                activeTab === 'ledger'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Ledger
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                activeTab === 'audit'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Audit Log
            </button>
          </div>

          <button
            type="button"
            onClick={() => void downloadAuthorizedFile('/api/reports/transactions-csv', 'transactions.csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export CSV</span>
          </button>
        </div>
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

      {activeTab === 'ledger' ? (
        <>
          {/* Search & Filter Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search code, description, merchant..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>

              {/* Type Filter Pills */}
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setTypeFilter('all')}
                  className={`px-3 py-1 rounded-lg ${
                    typeFilter === 'all'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setTypeFilter('expense')}
                  className={`px-3 py-1 rounded-lg ${
                    typeFilter === 'expense'
                      ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Expenses
                </button>
                <button
                  type="button"
                  onClick={() => setTypeFilter('income')}
                  className={`px-3 py-1 rounded-lg ${
                    typeFilter === 'income'
                      ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Income
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowMobileFilters(!showMobileFilters)}
                className="inline-flex sm:hidden items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>Filters</span>
              </button>
            </div>

            {/* Filter Dropdowns (Desktop & expandable mobile) */}
            <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 ${showMobileFilters ? 'block' : 'hidden sm:grid'}`}>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Month</label>
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  <option value="all">All Months</option>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Account</label>
                <select
                  value={bankFilter}
                  onChange={(e) => setBankFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  <option value="">All Accounts</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bank_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Category</label>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                >
                  <option value="">All Categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="w-full px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 rounded-lg transition"
                >
                  Reset Filters
                </button>
              </div>
            </div>
          </div>

          {/* Transactions List / Cards */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading transaction records...
              </div>
            ) : transactions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No transactions found matching your criteria.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {transactions.map((tx) => (
                  <div
                    key={tx.uid}
                    onClick={() => setSelectedTx(tx)}
                    className="p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 active:bg-slate-100 cursor-pointer transition-colors flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          tx.tx_type === 'income'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {tx.tx_type === 'income' ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                      </div>

                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {tx.tx_type === 'income' ? `${tx.source} Income` : tx.description || tx.category_name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {formatDateShort(tx.date)} • {tx.category_name || tx.source} • {tx.bank_name}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex items-center gap-2.5">
                      <div>
                        <div
                          className={`font-extrabold font-mono-num text-sm ${
                            tx.tx_type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {tx.tx_type === 'income' ? '+' : '-'}
                          {formatINR(tx.amount)}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono-num">
                          {tx.tx_code}
                        </div>
                      </div>

                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setEditingTx(tx)}
                          className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTx(tx)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Audit Log */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No audit records logged yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {log.action} {log.entity_type} {log.tx_code && `(${log.tx_code})`}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-num">
                      {new Date(log.timestamp).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <pre className="p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl text-[11px] font-mono-num overflow-x-auto text-slate-700 dark:text-slate-300">
                    {JSON.stringify(log.changed_values || log.original_values, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Transaction Detail Drawer / Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-end sm:items-center justify-center sm:p-4">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 pb-safe shadow-2xl">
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
                <span className="text-slate-500 dark:text-slate-400 block">Amount</span>
                <span className={`text-base font-extrabold font-mono-num ${selectedTx.tx_type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {selectedTx.tx_type === 'income' ? '+' : '-'} {formatINR(selectedTx.amount)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Account</span>
                <span className="font-semibold text-slate-900 dark:text-white">{selectedTx.bank_name}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Category</span>
                <span className="font-semibold text-slate-900 dark:text-white">{selectedTx.category_name || selectedTx.source}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Notes</span>
                <span className="text-slate-700 dark:text-slate-300">{selectedTx.notes || '—'}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const t = selectedTx;
                  setSelectedTx(null);
                  setConfirmDeleteTx(t);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = selectedTx;
                  setSelectedTx(null);
                  setEditingTx(t);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl"
              >
                Edit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-2xl">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Delete {confirmDeleteTx.tx_code}?</h4>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              This will refund or reverse {formatINR(confirmDeleteTx.amount)} and update balances across {confirmDeleteTx.bank_name}.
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
          </div>
        </div>
      )}
    </div>
  );
};
