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

  // Enhancement 3: Set Target Budget Modal State
  const [budgetModalCategory, setBudgetModalCategory] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  // Enhancement 4: Recent Transactions Filter & Search State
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
    const amt = Number(billAmount);
    if (!billTitle.trim()) {
      setBillError('Please enter a bill title.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setBillError('Please enter a valid bill amount.');
      return;
    }

    setSavingBill(true);
    try {
      await apiFetch('/api/recurring-bills', {
        method: 'POST',
        body: JSON.stringify({
          title: billTitle.trim(),
          amount: amt,
          category_id: billCategoryId,
          bank_account_id: billBankId,
          due_day: billDueDay,
          notes: billNotes.trim(),
        }),
      });
      setShowAddBillModal(false);
      await fetchRecurringBills();
    } catch (err: any) {
      setBillError(err?.message || 'Failed to save recurring bill.');
    } finally {
      setSavingBill(false);
    }
  };

  const handlePayBill = async (billId: number) => {
    setPayingBillId(billId);
    try {
      await apiFetch(`/api/recurring-bills/${billId}/pay`, { method: 'POST' });
      await Promise.all([fetchRecurringBills(), onRefresh ? onRefresh() : Promise.resolve()]);
    } catch (err: any) {
      alert(err?.message || 'Failed to pay bill.');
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

  // Navigate months (Prev / Next)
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

  // Period Metrics (Enhancement 1 & 2)
  const displayIncome = periodSummary?.periodIncome ?? totals.totalIncome;
  const displayExpenses = periodSummary?.periodExpenses ?? totals.totalExpenses;
  const displayNet = periodSummary?.periodNet ?? (totals.totalIncome - totals.totalExpenses);
  const displaySavingsRate = periodSummary?.savingsRate ?? 0;

  // Enhancement 3: Save Category Monthly Budget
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

  // Enhancement 4: Filter & Search Transactions
  const filteredTransactions = useMemo(() => {
    return recentTransactions.filter((tx) => {
      // Type Filter
      if (txTypeFilter === 'income' && tx.tx_type !== 'income') return false;
      if (txTypeFilter === 'expense' && tx.tx_type !== 'expense') return false;
      if (txTypeFilter === 'ai') {
        const isAi = tx.notes?.toLowerCase().includes('ai') || tx.description?.toLowerCase().includes('ai');
        if (!isAi) return false;
      }

      // Search Query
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
    <div className="space-y-8">
      {/* ----------------- Enhancement 1: Period / Month Switcher ----------------- */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600" />
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">Dashboard</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-blue-50 text-blue-700 border border-blue-200">
              {monthLabel}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {selectedMonth === 'all'
              ? 'Showing all-time cumulative transactions and metrics'
              : `Tracking income, spending, and category budgets for ${monthLabel}`}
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
                className="p-2 border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg text-slate-600 transition"
                title="Previous Month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                value={selectedMonth}
                onChange={(e) => onMonthChange(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-800 hover:bg-white focus:ring-2 focus:ring-blue-600 outline-none transition"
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
                className="p-2 border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg text-slate-600 transition"
                title="Next Month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {selectedMonth !== currentMonthISO && (
                <button
                  type="button"
                  onClick={() => onMonthChange(currentMonthISO)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition"
                >
                  Jump to Today
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ----------------- Hero Balance + Streamlined Stat Cards (Enhancement 2) ----------------- */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Total Bank Balance Hero Card */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between shadow-xs">
          <div>
            <button
              type="button"
              onClick={() => setShowBankBreakdown((prev) => !prev)}
              aria-expanded={showBankBreakdown}
              className="w-full text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg"
            >
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Total Bank Balance
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 group-hover:text-blue-700 whitespace-nowrap shrink-0">
                  <span>
                    {showBankBreakdown ? 'Hide accounts' : `${bankAccounts.length} accounts`}
                  </span>
                  {showBankBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </span>
              </div>
              <div className="mt-2 text-3xl sm:text-4xl font-extrabold text-blue-600 font-mono-num tracking-tight">
                {formatINR(totals.totalBankBalance)}
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Real cash holdings across your {bankAccounts.length} bank {bankAccounts.length === 1 ? 'account' : 'accounts'}
              </p>
            </button>

            {showBankBreakdown && (
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
                {bankAccounts.map((bank) => (
                  <div
                    key={bank.id}
                    className="flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-lg bg-slate-50 text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="font-semibold text-slate-900 truncate">{bank.bank_name}</span>
                      {bank.nickname && <span className="text-slate-400">({bank.nickname})</span>}
                    </div>
                    <span className="font-bold text-blue-600 font-mono-num shrink-0">
                      {formatINR(bank.current_balance)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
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
            {onOpenAiQuickExpense && (
              <button
                type="button"
                onClick={onOpenAiQuickExpense}
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 rounded-xl shadow-xs transition"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>AI Quick Add</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('banks')}
              className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition"
            >
              <span>Banks</span>
            </button>
          </div>
        </div>

        {/* ----------------- Enhancement 2: 3 Streamlined Period Stat Cards ----------------- */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 h-full">
            {/* 1. Period Income */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {selectedMonth === 'all' ? 'Total Income' : 'Month Inflow'}
                </span>
                <span className="p-1.5 bg-emerald-50 text-emerald-600 rounded-lg">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-emerald-600 font-mono-num">
                  {formatINR(displayIncome)}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {selectedMonth === 'all' ? 'Lifetime inflows' : `Income in ${monthLabel}`}
                </p>
              </div>
            </div>

            {/* 2. Period Expenses */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {selectedMonth === 'all' ? 'Total Spent' : 'Month Outflow'}
                </span>
                <span className="p-1.5 bg-rose-50 text-rose-600 rounded-lg">
                  <ArrowDownRight className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-rose-600 font-mono-num">
                  {formatINR(displayExpenses)}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {selectedMonth === 'all' ? 'Lifetime outflows' : `Spent in ${monthLabel}`}
                </p>
              </div>
            </div>

            {/* 3. Net Savings / Cashflow */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Net Cash Flow
                </span>
                <span
                  className={`p-1.5 rounded-lg ${
                    displayNet >= 0 ? 'bg-blue-50 text-blue-600' : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  <PiggyBank className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div
                  className={`text-2xl font-extrabold font-mono-num ${
                    displayNet >= 0 ? 'text-blue-600' : 'text-amber-600'
                  }`}
                >
                  {displayNet >= 0 ? '+' : ''}
                  {formatINR(displayNet)}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                      displayNet >= 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {displayNet >= 0 ? `${displaySavingsRate}% Saved` : 'Deficit'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Toggle to inspect lifetime allocated / unallocated if needed */}
          <div className="text-right">
            <button
              type="button"
              onClick={() => setShowLifetimeTotals((prev) => !prev)}
              className="text-xs text-slate-500 hover:text-blue-600 transition"
            >
              {showLifetimeTotals ? 'Hide envelope allocation details' : 'Show envelope allocation details'}
            </button>
            {showLifetimeTotals && (
              <div className="mt-2 p-3 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 gap-4 text-xs text-left">
                <div>
                  <span className="text-slate-500 block">Total Lifetime Allocated:</span>
                  <span className="font-bold text-slate-900 font-mono-num">
                    {formatINR(totals.totalAllocated)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Unallocated Income:</span>
                  <span className="font-bold text-slate-900 font-mono-num">
                    {formatINR(totals.totalUnallocated)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ----------------- Recurring Bills & Subscriptions Widget ----------------- */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Upcoming Bills & Subscriptions</h2>
              <p className="text-xs text-slate-500">
                Track monthly recurring payments (Rent, Netflix, WiFi, EMIs, SIPs)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenAddBillModal}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ Add Subscription / Bill</span>
          </button>
        </div>

        {recurringBills.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            No recurring bills added yet. Click "+ Add Subscription / Bill" to track rent, streaming, or utility bill dates!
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
                      ? 'bg-emerald-50/30 border-emerald-200'
                      : isOverdue
                      ? 'bg-rose-50/30 border-rose-200'
                      : 'bg-slate-50/50 border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-slate-900 truncate">{bill.title}</h4>
                        <span className="text-[11px] text-slate-500 block truncate">
                          {bill.category_name} • via {bill.bank_name}
                        </span>
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 font-mono-num shrink-0">
                        {formatINR(bill.amount)}
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1 text-slate-500 text-[11px]">
                        <Clock className="w-3 h-3 text-slate-400" />
                        <span>Due {bill.due_day}th of month</span>
                      </div>

                      {bill.is_paid_this_month ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-100/60 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Paid</span>
                        </span>
                      ) : isOverdue ? (
                        <span className="text-[11px] font-semibold text-rose-700 bg-rose-100/60 px-2 py-0.5 rounded-full">
                          Due
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-600 bg-slate-200/60 px-2 py-0.5 rounded-full">
                          Upcoming
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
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

      {/* ----------------- Enhancement 3: Category Monthly Budgets & Spending ----------------- */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-indigo-600" />
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Category Spending & Monthly Budgets
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Spending for <span className="font-semibold text-slate-700">{monthLabel}</span> against your target budgets. Click any target to edit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('categories')}
            className="text-xs font-semibold text-blue-600 hover:text-blue-700 self-start sm:self-auto"
          >
            Manage Category Envelopes →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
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
                className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between hover:shadow-xs transition"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 truncate">{cat.name}</h3>
                    <button
                      type="button"
                      onClick={() => onNavigate('add-expense', cat.id)}
                      className="px-2 py-0.5 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-md transition"
                    >
                      Spend
                    </button>
                  </div>

                  {/* Spent in this period */}
                  <div className="mt-3">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-slate-500">Spent in period:</span>
                      <span className="text-base font-extrabold text-slate-900 font-mono-num">
                        {formatINR(spentThisPeriod)}
                      </span>
                    </div>

                    {/* Target Monthly Budget Row */}
                    <div className="mt-1 flex items-center justify-between text-xs">
                      <span className="text-slate-500">Monthly Target:</span>
                      <button
                        type="button"
                        onClick={() => handleOpenBudgetModal(cat)}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-800 transition"
                        title="Click to set/edit monthly budget"
                      >
                        {hasMonthlyBudget ? (
                          <>
                            <span className="font-mono-num">{formatINR(cat.monthly_budget)}</span>
                            <Edit2 className="w-3 h-3 text-slate-400 hover:text-indigo-600" />
                          </>
                        ) : (
                          <span className="text-slate-400 hover:text-indigo-600 underline decoration-dotted">
                            + Set Target
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="mt-3 pt-3 border-t border-slate-100">
                  {hasMonthlyBudget ? (
                    <div>
                      <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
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
                      <div className="mt-1.5 flex items-center justify-between text-[11px] font-medium">
                        <span
                          className={
                            isOverMonthlyBudget
                              ? 'text-rose-600'
                              : pctOfBudget >= 80
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }
                        >
                          {isOverMonthlyBudget
                            ? `Over by ${formatINR(spentThisPeriod - cat.monthly_budget)}`
                            : `${100 - pctOfBudget}% remaining`}
                        </span>
                        <span className="text-slate-400 font-mono-num">{pctOfBudget}%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-400 flex items-center justify-between">
                      <span>Remaining envelope:</span>
                      <span
                        className={`font-mono-num font-semibold ${
                          cat.remaining_balance < 0 ? 'text-rose-600' : 'text-slate-600'
                        }`}
                      >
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

      {/* ----------------- Enhancement 4: Recent Activity with Filters & Search ----------------- */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">Recent Activity</h2>
            <p className="text-xs text-slate-500">
              Showing entries for <span className="font-semibold text-slate-700">{monthLabel}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search description, category..."
                value={txSearchQuery}
                onChange={(e) => setTxSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:ring-2 focus:ring-blue-600 outline-none w-48 sm:w-56 transition"
              />
              {txSearchQuery && (
                <button
                  type="button"
                  onClick={() => setTxSearchQuery('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Quick Type Filter Pills */}
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTxTypeFilter('all')}
                className={`px-2.5 py-1 rounded-md transition ${
                  txTypeFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setTxTypeFilter('expense')}
                className={`px-2.5 py-1 rounded-md transition ${
                  txTypeFilter === 'expense'
                    ? 'bg-white text-rose-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Expenses
              </button>
              <button
                type="button"
                onClick={() => setTxTypeFilter('income')}
                className={`px-2.5 py-1 rounded-md transition ${
                  txTypeFilter === 'income'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Income
              </button>
              <button
                type="button"
                onClick={() => setTxTypeFilter('ai')}
                className={`px-2.5 py-1 rounded-md transition ${
                  txTypeFilter === 'ai'
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                AI Quick
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap ml-1"
            >
              Full History →
            </button>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
            <p className="text-sm text-slate-500">
              {txSearchQuery || txTypeFilter !== 'all'
                ? 'No transactions matched your filters.'
                : 'No transactions recorded for this period yet.'}
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            {/* Desktop Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/75 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4">Category / Source</th>
                    <th className="py-3 px-4">Bank</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredTransactions.map((tx) => (
                    <tr
                      key={tx.uid}
                      onClick={() => onNavigate('history')}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono-num text-slate-500 whitespace-nowrap">
                        {tx.tx_code}
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-600 whitespace-nowrap">
                        {formatDateShort(tx.date)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {tx.tx_type === 'income' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                            <ArrowUpRight className="w-3 h-3" />
                            Income
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                            <ArrowDownRight className="w-3 h-3" />
                            Expense
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-900 font-medium max-w-xs truncate">
                        {tx.description || tx.source}
                        {tx.notes?.includes('AI') && (
                          <span className="ml-1.5 text-[10px] px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded-full font-semibold">
                            AI
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 truncate">
                        {tx.category_name || tx.source || '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {tx.bank_name}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-bold font-mono-num whitespace-nowrap ${
                          tx.tx_type === 'income' ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {tx.tx_type === 'income' ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ----------------- Enhancement 3 Modal: Set Target Monthly Budget ----------------- */}
      {budgetModalCategory && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Set Monthly Target: {budgetModalCategory.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBudgetModalCategory(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBudget} className="p-5 space-y-4">
              {budgetError && (
                <div className="p-3 text-xs bg-rose-50 text-rose-700 border border-rose-200 rounded-lg">
                  {budgetError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Monthly Budget Target (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="e.g., 5000"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-bold text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-600 outline-none"
                  autoFocus
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Enter 0 to remove target budget. This target will compare against your monthly spending.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBudgetModalCategory(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5"
                >
                  {savingBudget && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Target</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Recurring Bill Modal */}
      {showAddBillModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <BellRing className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Add Recurring Bill</h3>
                  <p className="text-xs text-slate-500">Rent, Netflix, Broadband, EMI, SIP</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddBillModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {billError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {billError}
              </div>
            )}

            <form onSubmit={handleCreateBill} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bill Title <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., PG Rent, Netflix 4K, ACT Broadband"
                  value={billTitle}
                  onChange={(e) => setBillTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Amount (₹) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    placeholder="e.g., 7500"
                    value={billAmount}
                    onChange={(e) => setBillAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-semibold border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Due Day of Month
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    required
                    value={billDueDay}
                    onChange={(e) => setBillDueDay(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={billCategoryId}
                    onChange={(e) => setBillCategoryId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Paid From</label>
                  <select
                    value={billBankId}
                    onChange={(e) => setBillBankId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600"
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., Autopay active on 5th"
                  value={billNotes}
                  onChange={(e) => setBillNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddBillModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBill}
                  className="px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5"
                >
                  {savingBill && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Recurring Bill</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
