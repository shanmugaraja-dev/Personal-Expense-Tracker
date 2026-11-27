import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Plus,
  Minus,
  Building2,
  ArrowUpRight,
  ArrowDownRight,
  Sparkles,
  Calendar,
  Target,
  Search,
  Filter,
  Check,
  X,
  TrendingUp,
  TrendingDown,
  PiggyBank,
  Edit2,
  Loader2,
  BellRing,
  Clock,
  CheckCircle2,
  Trash2,
} from 'lucide-react';
import type {
  BootstrapData,
  CategorySummary,
  NavPage,
  RecurringBill,
  UnifiedTransaction,
} from '../types';
import { apiFetch, formatDateShort, formatINR, formatMonthLabel, roundMoney } from '../lib/format';

interface DashboardViewProps {
  data: BootstrapData;
  onNavigate: (page: NavPage, preselectedCategoryId?: number) => void;
  onOpenAiQuickExpense?: () => void;
  onMonthChange?: (month: string) => void;
  onRefresh?: () => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onNavigate,
  onOpenAiQuickExpense,
  onMonthChange,
  onRefresh,
}) => {
  const [showBankBreakdown, setShowBankBreakdown] = useState(false);
  const [showLifetimeTotals, setShowLifetimeTotals] = useState(false);

  // Set Target Budget Modal State
  const [budgetModalCategory, setBudgetModalCategory] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  // Recent Transactions Filter & Search State
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'expense' | 'income' | 'ai'>('all');
  const [txSearchQuery, setTxSearchQuery] = useState('');

  // Recurring Bills & Subscriptions State
  const [recurringBills, setRecurringBills] = useState<RecurringBill[]>([]);
  const [showAddBillModal, setShowAddBillModal] = useState(false);
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billCategoryId, setBillCategoryId] = useState<number>(0);
  const [billBankId, setBillBankId] = useState<number>(0);
  const [billDueDay, setBillDueDay] = useState<number>(1);
  const [billNotes, setBillNotes] = useState('');
  const [savingBill, setSavingBill] = useState(false);
  const [payingBillId, setPayingBillId] = useState<number | null>(null);
  const [billError, setBillError] = useState<string | null>(null);

  const fetchRecurringBills = useCallback(async () => {
    try {
      const res = await apiFetch<{ bills: RecurringBill[] }>('/api/recurring-bills');
      setRecurringBills(res.bills || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchRecurringBills();
  }, [fetchRecurringBills]);

  const handleOpenAddBillModal = () => {
    setBillTitle('');
    setBillAmount('');
    setBillCategoryId(data.categories[0]?.id ?? 0);
    setBillBankId(data.bankAccounts[0]?.id ?? 0);
    setBillDueDay(1);
    setBillNotes('');
    setBillError(null);
    setShowAddBillModal(true);
  };

  const handleCreateBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setBillError(null);
    if (!billTitle.trim()) {
      setBillError('Bill title is required.');
      return;
    }
    const amt = Number(billAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setBillError('Amount must be greater than zero.');
      return;
    }

    setSavingBill(true);
    try {
      await apiFetch('/api/recurring-bills', {
        method: 'POST',
        body: JSON.stringify({
          title: billTitle.trim(),
          amount: roundMoney(amt),
          category_id: billCategoryId,
          bank_account_id: billBankId,
          due_day: billDueDay,
          notes: billNotes.trim(),
        }),
      });
      setShowAddBillModal(false);
      await fetchRecurringBills();
      if (onRefresh) await onRefresh();
    } catch (err: any) {
      setBillError(err?.message || 'Failed to create recurring bill.');
    } finally {
      setSavingBill(false);
    }
  };

  const handlePayBill = async (billId: number) => {
    setPayingBillId(billId);
    try {
      await apiFetch(`/api/recurring-bills/${billId}/pay`, { method: 'POST' });
      await fetchRecurringBills();
      if (onRefresh) await onRefresh();
    } catch (err: any) {
      alert(err?.message || 'Failed to mark bill as paid.');
    } finally {
      setPayingBillId(null);
    }
  };

  const handleDeleteBill = async (billId: number) => {
    if (!window.confirm('Remove this recurring bill template?')) return;
    try {
      await apiFetch(`/api/recurring-bills/${billId}`, { method: 'DELETE' });
      await fetchRecurringBills();
    } catch (err: any) {
      alert(err?.message || 'Failed to delete bill.');
    }
  };

  const { bankAccounts, categories, totals, periodSummary, recentTransactions } = data;

  const currentMonthISO = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const selectedMonth = periodSummary?.selectedMonth || currentMonthISO;
  const availableMonths = periodSummary?.availableMonths || [currentMonthISO];

  const monthLabel = useMemo(() => {
    if (selectedMonth === 'all') return 'All Time';
    return formatMonthLabel(selectedMonth);
  }, [selectedMonth]);

  const currentMonthIndex = availableMonths.indexOf(selectedMonth);

  const handlePrevMonth = () => {
    if (currentMonthIndex < availableMonths.length - 1 && onMonthChange) {
      onMonthChange(availableMonths[currentMonthIndex + 1]);
    }
  };

  const handleNextMonth = () => {
    if (currentMonthIndex > 0 && onMonthChange) {
      onMonthChange(availableMonths[currentMonthIndex - 1]);
    }
  };

  const displayIncome = periodSummary?.periodIncome ?? totals.totalIncome;
  const displayExpenses = periodSummary?.periodExpenses ?? totals.totalExpenses;
  const displayNet = periodSummary?.periodNet ?? (totals.totalIncome - totals.totalExpenses);
  const displaySavingsRate = periodSummary?.savingsRate ?? 0;

  const handleOpenBudgetModal = (cat: CategorySummary) => {
    setBudgetModalCategory(cat);
    setBudgetInput(cat.monthly_budget > 0 ? String(cat.monthly_budget) : '');
    setBudgetError(null);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetModalCategory) return;
    const num = Number(budgetInput);
    if (!Number.isFinite(num) || num < 0) {
      setBudgetError('Budget must be zero or a positive amount.');
      return;
    }

    setSavingBudget(true);
    setBudgetError(null);
    try {
      await apiFetch(`/api/categories/${budgetModalCategory.id}/budget`, {
        method: 'PUT',
        body: JSON.stringify({ monthly_budget: roundMoney(num) }),
      });
      setBudgetModalCategory(null);
      if (onRefresh) await onRefresh();
    } catch (err: any) {
      setBudgetError(err?.message || 'Failed to update target budget.');
    } finally {
      setSavingBudget(false);
    }
  };

  const filteredTransactions = useMemo(() => {
    return recentTransactions.filter((tx) => {
      if (txTypeFilter === 'income' && tx.tx_type !== 'income') return false;
      if (txTypeFilter === 'expense' && tx.tx_type !== 'expense') return false;
      if (txTypeFilter === 'ai') {
        const isAi = tx.notes?.toLowerCase().includes('ai') || tx.description?.toLowerCase().includes('ai');
        if (!isAi) return false;
      }

      if (txSearchQuery.trim()) {
        const q = txSearchQuery.toLowerCase();
        const matchDesc = (tx.description || '').toLowerCase().includes(q);
        const matchSource = (tx.source || '').toLowerCase().includes(q);
        const matchCat = (tx.category_name || '').toLowerCase().includes(q);
        const matchBank = (tx.bank_name || '').toLowerCase().includes(q);
        const matchCode = (tx.tx_code || '').toLowerCase().includes(q);
        if (!matchDesc && !matchSource && !matchCat && !matchBank && !matchCode) return false;
      }

      return true;
    });
  }, [recentTransactions, txTypeFilter, txSearchQuery]);

  return (
    <div className="space-y-6">
      {/* ----------------- Month Switcher Bar ----------------- */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">Overview</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
              {monthLabel}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {selectedMonth === 'all'
              ? 'Showing all-time cumulative summary'
              : `Tracking metrics for ${monthLabel}`}
          </p>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {onMonthChange && (
            <>
              <button
                type="button"
                onClick={handlePrevMonth}
                disabled={currentMonthIndex >= availableMonths.length - 1}
                className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 rounded-xl text-slate-600 dark:text-slate-300 transition"
                title="Previous Month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                value={selectedMonth}
                onChange={(e) => onMonthChange(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 outline-none transition"
              >
                <option value={currentMonthISO}>Current Month ({formatMonthLabel(currentMonthISO)})</option>
                {availableMonths
                  .filter((m) => m !== currentMonthISO)
                  .map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                <option value="all">All Time (Lifetime)</option>
              </select>

              <button
                type="button"
                onClick={handleNextMonth}
                disabled={currentMonthIndex <= 0}
                className="p-2 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 rounded-xl text-slate-600 dark:text-slate-300 transition"
                title="Next Month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {selectedMonth !== currentMonthISO && (
                <button
                  type="button"
                  onClick={() => onMonthChange(currentMonthISO)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 rounded-xl transition"
                >
                  Today
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ----------------- Hero Total Balance + Streamlined Metrics ----------------- */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Total Bank Balance Card */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between shadow-xs">
          <div>
            <button
              type="button"
              onClick={() => setShowBankBreakdown((prev) => !prev)}
              aria-expanded={showBankBreakdown}
              className="w-full text-left group rounded-lg"
            >
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Bank Balance
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 group-hover:underline whitespace-nowrap shrink-0">
                  <span>
                    {showBankBreakdown ? 'Hide accounts' : `${bankAccounts.length} accounts`}
                  </span>
                  {showBankBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </span>
              </div>
              <div className="mt-2 text-3xl sm:text-4xl font-extrabold text-blue-600 dark:text-blue-400 font-mono-num tracking-tight">
                {formatINR(totals.totalBankBalance)}
              </div>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Holdings across {bankAccounts.length} bank account{bankAccounts.length === 1 ? '' : 's'}
              </p>
            </button>

            {showBankBreakdown && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                {bankAccounts.map((bank) => (
                  <div
                    key={bank.id}
                    className="flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="font-semibold text-slate-900 dark:text-white truncate">{bank.bank_name}</span>
                      {bank.nickname && <span className="text-slate-400">({bank.nickname})</span>}
                    </div>
                    <span className="font-bold text-blue-600 dark:text-blue-400 font-mono-num shrink-0">
                      {formatINR(bank.current_balance)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <button
              type="button"
              onClick={() => onNavigate('add-money')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Money</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('add-expense')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition"
            >
              <Minus className="w-3.5 h-3.5" />
              <span>Add Expense</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('vault')}
              className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition"
            >
              <span>Manage Vault</span>
            </button>
          </div>
        </div>

        {/* 3 Metric Cards */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 h-full">
            {/* 1. Period Income */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {selectedMonth === 'all' ? 'Total Income' : 'Month Inflow'}
                </span>
                <span className="p-1.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 rounded-lg">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono-num">
                  {formatINR(displayIncome)}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {selectedMonth === 'all' ? 'Lifetime inflows' : `Inflow in ${monthLabel}`}
                </p>
              </div>
            </div>

            {/* 2. Period Expenses */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {selectedMonth === 'all' ? 'Total Spent' : 'Month Outflow'}
                </span>
                <span className="p-1.5 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-lg">
                  <ArrowDownRight className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 font-mono-num">
                  {formatINR(displayExpenses)}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {selectedMonth === 'all' ? 'Lifetime outflows' : `Spent in ${monthLabel}`}
                </p>
              </div>
            </div>

            {/* 3. Net Cash Flow */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Net Cash Flow
                </span>
                <span
                  className={`p-1.5 rounded-lg ${
                    displayNet >= 0
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <PiggyBank className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div
                  className={`text-2xl font-extrabold font-mono-num ${
                    displayNet >= 0
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {displayNet >= 0 ? '+' : ''}
                  {formatINR(displayNet)}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                      displayNet >= 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {displayNet >= 0 ? `${displaySavingsRate}% Saved` : 'Deficit'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="text-right">
            <button
              type="button"
              onClick={() => setShowLifetimeTotals((prev) => !prev)}
              className="text-xs text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition"
            >
              {showLifetimeTotals ? 'Hide envelope details' : 'Show envelope details'}
            </button>
            {showLifetimeTotals && (
              <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 gap-4 text-xs text-left">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Total Lifetime Allocated:</span>
                  <span className="font-bold text-slate-900 dark:text-white font-mono-num">
                    {formatINR(totals.totalAllocated)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Total Unallocated Income:</span>
                  <span className="font-bold text-slate-900 dark:text-white font-mono-num">
                    {formatINR(totals.totalUnallocated)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ----------------- Upcoming Bills & Subscriptions Widget ----------------- */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Upcoming Bills & Subscriptions</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Track monthly recurring payments (Rent, Netflix, Broadband, EMIs)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenAddBillModal}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 rounded-xl transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ Add Subscription</span>
          </button>
        </div>

        {recurringBills.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">
            No recurring bills added yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {recurringBills.map((bill) => {
              const todayDay = new Date().getDate();
              const isOverdue = !bill.is_paid_this_month && todayDay > bill.due_day;
              return (
                <div
                  key={bill.id}
                  className={`p-3.5 rounded-xl border flex flex-col justify-between transition ${
                    bill.is_paid_this_month
                      ? 'bg-emerald-50/30 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60'
                      : isOverdue
                      ? 'bg-rose-50/30 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800/60'
                      : 'bg-slate-50/50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">{bill.title}</h4>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                          {bill.category_name} • via {bill.bank_name}
                        </span>
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white font-mono-num shrink-0">
                        {formatINR(bill.amount)}
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 text-[11px]">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>Due {bill.due_day}th of month</span>
                      </div>

                      {bill.is_paid_this_month ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-100/60 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Paid</span>
                        </span>
                      ) : isOverdue ? (
                        <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-100/60 dark:bg-rose-950/60 px-2 py-0.5 rounded-full">
                          Due
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 bg-slate-200/60 dark:bg-slate-700/60 px-2 py-0.5 rounded-full">
                          Upcoming
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteBill(bill.id)}
                      className="text-slate-400 hover:text-rose-600 p-1 text-xs"
                      title="Remove bill"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    {!bill.is_paid_this_month && (
                      <button
                        type="button"
                        onClick={() => handlePayBill(bill.id)}
                        disabled={payingBillId === bill.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition disabled:opacity-50"
                      >
                        {payingBillId === bill.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        <span>Mark as Paid</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ----------------- Category Budgets Quick Cards ----------------- */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
                Category Spending & Budgets
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Spending for <span className="font-semibold text-slate-700 dark:text-slate-300">{monthLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('vault')}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline self-start sm:self-auto"
          >
            All Budgets in Vault →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {categories.map((cat) => {
            const hasMonthlyBudget = cat.monthly_budget > 0;
            const spentThisPeriod = selectedMonth === 'all' ? cat.spent_amount : (cat.spent_in_period || 0);
            const pctOfBudget = hasMonthlyBudget
              ? Math.min(100, Math.round((spentThisPeriod / cat.monthly_budget) * 100))
              : 0;
            const isOverMonthlyBudget = hasMonthlyBudget && spentThisPeriod > cat.monthly_budget;

            return (
              <div
                key={cat.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between hover:shadow-xs transition"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white truncate">{cat.name}</h3>
                    <button
                      type="button"
                      onClick={() => onNavigate('add-expense', cat.id)}
                      className="px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition"
                    >
                      Spend
                    </button>
                  </div>

                  <div className="mt-2.5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Spent:</span>
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white font-mono-num">
                        {formatINR(spentThisPeriod)}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400">Target:</span>
                      <button
                        type="button"
                        onClick={() => handleOpenBudgetModal(cat)}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        title="Edit monthly budget"
                      >
                        {hasMonthlyBudget ? (
                          <>
                            <span className="font-mono-num">{formatINR(cat.monthly_budget)}</span>
                            <Edit2 className="w-3 h-3 text-slate-400" />
                          </>
                        ) : (
                          <span className="text-slate-400 underline decoration-dotted">
                            + Set Cap
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  {hasMonthlyBudget ? (
                    <div>
                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isOverMonthlyBudget
                              ? 'bg-rose-600'
                              : pctOfBudget >= 80
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pctOfBudget}%` }}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        <span>{isOverMonthlyBudget ? 'Over Budget' : `${100 - pctOfBudget}% left`}</span>
                        <span className="font-mono-num">{pctOfBudget}%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                      <span>Available:</span>
                      <span className={`font-mono-num font-bold ${cat.remaining_balance < 0 ? 'text-rose-500' : 'text-slate-700 dark:text-slate-300'}`}>
                        {formatINR(cat.remaining_balance)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ----------------- Recent Activity Section ----------------- */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">Recent Activity</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Transactions for <span className="font-semibold text-slate-700 dark:text-slate-300">{monthLabel}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search description, category..."
                value={txSearchQuery}
                onChange={(e) => setTxSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none w-44 sm:w-52"
              />
              {txSearchQuery && (
                <button
                  type="button"
                  onClick={() => setTxSearchQuery('')}
                  className="absolute right-2 top-2 text-slate-400"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTxTypeFilter('all')}
                className={`px-2.5 py-1 rounded-lg transition ${
                  txTypeFilter === 'all'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setTxTypeFilter('expense')}
                className={`px-2.5 py-1 rounded-lg transition ${
                  txTypeFilter === 'expense'
                    ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Expense
              </button>
              <button
                type="button"
                onClick={() => setTxTypeFilter('income')}
                className={`px-2.5 py-1 rounded-lg transition ${
                  txTypeFilter === 'income'
                    ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Income
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap ml-1"
            >
              Full Ledger →
            </button>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No transactions found matching your filters.
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            {/* Responsive List / Table */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredTransactions.map((tx) => (
                <div
                  key={tx.uid}
                  onClick={() => onNavigate('history')}
                  className="p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors flex items-center justify-between gap-3 text-xs"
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
                        {tx.description || tx.source}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {formatDateShort(tx.date)} • {tx.category_name || tx.source} • {tx.bank_name}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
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
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Target Monthly Budget Modal */}
      {budgetModalCategory && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Monthly Target: {budgetModalCategory.name}
              </h3>
              <button
                type="button"
                onClick={() => setBudgetModalCategory(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBudget} className="space-y-4">
              {budgetError && (
                <div className="p-3 text-xs bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 rounded-xl">
                  {budgetError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Budget Target (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="e.g. 5000"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono-num"
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBudgetModalCategory(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
                >
                  Save Target
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Recurring Bill Modal */}
      {showAddBillModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add Recurring Subscription</h3>
              <button
                type="button"
                onClick={() => setShowAddBillModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {billError && (
              <div className="p-3 rounded-xl bg-red-50 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {billError}
              </div>
            )}

            <form onSubmit={handleCreateBill} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Netflix, PG Rent, WiFi"
                  value={billTitle}
                  onChange={(e) => setBillTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    placeholder="7500"
                    value={billAmount}
                    onChange={(e) => setBillAmount(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Due Day</label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    required
                    value={billDueDay}
                    onChange={(e) => setBillDueDay(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Category</label>
                  <select
                    value={billCategoryId}
                    onChange={(e) => setBillCategoryId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Paid From</label>
                  <select
                    value={billBankId}
                    onChange={(e) => setBillBankId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddBillModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBill}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
                >
                  Save Subscription
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
