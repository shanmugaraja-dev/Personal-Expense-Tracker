import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Plus,
  Building2,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  Target,
  Search,
  Check,
  X,
  PiggyBank,
  Edit2,
  Wallet,
} from 'lucide-react';
import type {
  BootstrapData,
  CategorySummary,
  NavPage,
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

  // Set Target Budget Modal State
  const [budgetModalCategory, setBudgetModalCategory] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  // Recent Transactions Filter & Search State
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'expense' | 'income' | 'ai'>('all');
  const [txSearchQuery, setTxSearchQuery] = useState('');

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
      {/* ----------------- Modern Unified Executive Financial Hero ----------------- */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xs transition-all">
        {/* Top Header Row: Period & Month Switcher */}
        <div className="flex items-center justify-between gap-3 pb-3 sm:pb-4 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 truncate">
              {monthLabel} Overview
            </span>
          </div>

          {/* Minimal Inline Month Switcher */}
          {onMonthChange && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handlePrevMonth}
                disabled={currentMonthIndex >= availableMonths.length - 1}
                className="w-7 h-7 flex items-center justify-center border border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 rounded-lg text-slate-600 dark:text-slate-300 transition-all active:scale-95"
                title="Previous Month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div className="relative">
                <select
                  value={selectedMonth}
                  onChange={(e) => onMonthChange(e.target.value)}
                  className="appearance-none pl-2.5 pr-6 py-1 text-xs font-semibold bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-800 dark:text-slate-200 outline-none cursor-pointer hover:border-slate-300 transition-all"
                >
                  <option value={currentMonthISO}>{formatMonthLabel(currentMonthISO)}</option>
                  {availableMonths
                    .filter((m) => m !== currentMonthISO)
                    .map((m) => (
                      <option key={m} value={m}>
                        {formatMonthLabel(m)}
                      </option>
                    ))}
                  <option value="all">Lifetime</option>
                </select>
                <ChevronDown className="w-3 h-3 text-slate-400 absolute right-2 top-2 pointer-events-none" />
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                disabled={currentMonthIndex <= 0}
                className="w-7 h-7 flex items-center justify-center border border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 rounded-lg text-slate-600 dark:text-slate-300 transition-all active:scale-95"
                title="Next Month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Hero Balance Section */}
        <div className="py-4 sm:py-5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Total Available Balance
            </span>
            <button
              type="button"
              onClick={() => setShowBankBreakdown((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 rounded-full hover:bg-blue-100 active:scale-95 transition-all"
            >
              <span>{showBankBreakdown ? 'Hide accounts' : `${bankAccounts.length} accounts`}</span>
              {showBankBreakdown ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>

          <div className="mt-1 text-3xl sm:text-4xl lg:text-5xl font-black text-slate-900 dark:text-white font-mono-num tracking-tight tabular-nums">
            {formatINR(totals.totalBankBalance)}
          </div>

          {/* Collapsible Accounts List */}
          {showBankBreakdown && (
            <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 animate-in fade-in duration-150">
              {bankAccounts.map((bank) => (
                <div
                  key={bank.id}
                  className="flex items-center justify-between gap-2.5 py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-xs"
                >
                  <div className="flex items-center gap-2 truncate">
                    <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="font-semibold text-slate-900 dark:text-white truncate">{bank.bank_name}</span>
                    {bank.nickname && <span className="text-slate-400 text-[10px]">({bank.nickname})</span>}
                  </div>
                  <span className="font-bold text-slate-900 dark:text-white font-mono-num shrink-0 tabular-nums">
                    {formatINR(bank.current_balance)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Metrics Grid (Inflow / Outflow / Net) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
          {/* Tile 1: Inflow */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800/60 flex items-center justify-between sm:flex-col sm:items-start sm:justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="p-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Inflow
              </span>
            </div>
            <div className="text-right sm:text-left">
              <div className="text-base sm:text-lg font-extrabold text-emerald-600 dark:text-emerald-400 font-mono-num tabular-nums">
                +{formatINR(displayIncome)}
              </div>
              <p className="text-[10px] text-slate-400 truncate">Inflows in {monthLabel}</p>
            </div>
          </div>

          {/* Tile 2: Outflow */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800/60 flex items-center justify-between sm:flex-col sm:items-start sm:justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="p-1 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
                <ArrowDownRight className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Outflow
              </span>
            </div>
            <div className="text-right sm:text-left">
              <div className="text-base sm:text-lg font-extrabold text-rose-600 dark:text-rose-400 font-mono-num tabular-nums">
                -{formatINR(displayExpenses)}
              </div>
              <p className="text-[10px] text-slate-400 truncate">Spent in {monthLabel}</p>
            </div>
          </div>

          {/* Tile 3: Net Cash Flow */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800/60 flex items-center justify-between sm:flex-col sm:items-start sm:justify-between gap-2">
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-1.5">
                <span
                  className={`p-1 rounded-md ${
                    displayNet >= 0
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                      : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <PiggyBank className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Net Flow
                </span>
              </div>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                  displayNet >= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                }`}
              >
                {displayNet >= 0 ? `${displaySavingsRate}% Saved` : 'Deficit'}
              </span>
            </div>
            <div className="text-right sm:text-left">
              <div
                className={`text-base sm:text-lg font-extrabold font-mono-num tabular-nums ${
                  displayNet >= 0
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {displayNet >= 0 ? '+' : ''}
                {formatINR(displayNet)}
              </div>
              <p className="text-[10px] text-slate-400 truncate">Period Net Balance</p>
            </div>
          </div>
        </div>
      </div>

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
    </div>
  );
};
