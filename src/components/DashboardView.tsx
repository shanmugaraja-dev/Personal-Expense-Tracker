import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowDownRight,
  Target,
  Search,
  X,
  PiggyBank,
  CreditCard as CreditCardIcon,
} from 'lucide-react';
import type {
  BootstrapData,
  NavPage,
} from '../types';
import { formatDateShort, formatINR, formatMonthLabel } from '../lib/format';

interface DashboardViewProps {
  data: BootstrapData;
  onNavigate: (page: NavPage, preselectedCategoryId?: number) => void;
  onOpenAiQuickExpense?: () => void;
  onOpenCards?: () => void;
  onMonthChange?: (month: string) => void;
  onRefresh?: () => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onNavigate,
  onOpenCards,
  onMonthChange,
}) => {
  // Recent Transactions Filter & Search State
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'expense' | 'income' | 'ai'>('all');
  const [txSearchQuery, setTxSearchQuery] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);

  const { categories, totals, periodSummary, recentTransactions } = data;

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

  const orderedCategories = useMemo(() => {
    return [...categories].sort((a, b) => {
      const aSpent = selectedMonth === 'all' ? a.spent_amount : (a.spent_in_period || 0);
      const bSpent = selectedMonth === 'all' ? b.spent_amount : (b.spent_in_period || 0);
      const aActive = aSpent > 0 || a.monthly_budget > 0 ? 1 : 0;
      const bActive = bSpent > 0 || b.monthly_budget > 0 ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return bSpent - aSpent;
    });
  }, [categories, selectedMonth]);

  const visibleCategories = showAllCategories ? orderedCategories : orderedCategories.slice(0, 6);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* ----------------- Modern Cash Flow Hero Card ----------------- */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-3xl p-4 sm:p-6 shadow-xs">
        {/* Top Header Row: Period & Month Switcher */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
              Cash Flow
            </span>
          </div>

          {/* Minimal Inline Month Stepper */}
          {onMonthChange && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handlePrevMonth}
                disabled={currentMonthIndex >= availableMonths.length - 1}
                className="w-8 h-8 flex items-center justify-center border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 rounded-xl text-slate-600 dark:text-slate-300 transition-all active:scale-95"
                title="Previous Month"
                aria-label="Previous Month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div className="relative">
                <select
                  value={selectedMonth}
                  onChange={(e) => onMonthChange(e.target.value)}
                  className="appearance-none pl-3 pr-7 py-1.5 text-xs font-bold bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-white/10 rounded-xl text-slate-900 dark:text-white outline-none cursor-pointer hover:border-slate-300 transition-all"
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
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-2 pointer-events-none" />
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                disabled={currentMonthIndex <= 0}
                className="w-8 h-8 flex items-center justify-center border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 rounded-xl text-slate-600 dark:text-slate-300 transition-all active:scale-95"
                title="Next Month"
                aria-label="Next Month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Focal Net Flow + Side-by-Side Inflow / Outflow */}
        <div className="pt-4 space-y-3.5">
          {/* Primary Focal Metric: Net Cash Flow */}
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <PiggyBank className="w-3.5 h-3.5 text-blue-500" />
                <span>Net Flow • {monthLabel}</span>
              </div>
              <div
                className={`mt-1 text-3xl sm:text-4xl font-black font-mono-num tracking-tight tabular-nums ${
                  displayNet >= 0
                    ? 'text-slate-900 dark:text-white'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {displayNet >= 0 ? '+' : ''}
                {formatINR(displayNet)}
              </div>
            </div>

            <span
              className={`text-xs font-bold px-2.5 py-1 rounded-full shrink-0 ${
                displayNet >= 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60'
                  : 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60'
              }`}
            >
              {displayNet >= 0 ? `${displaySavingsRate}% Saved` : 'Deficit'}
            </span>
          </div>

          {/* 2-Column Mobile Grid for Inflow / Outflow */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 pt-1">
            {/* Tile 1: Inflow */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-900/40">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Inflow
                </span>
              </div>
              <div className="mt-2 text-base sm:text-lg font-extrabold text-emerald-600 dark:text-emerald-400 font-mono-num tabular-nums truncate">
                +{formatINR(displayIncome)}
              </div>
            </div>

            {/* Tile 2: Outflow */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/60 dark:border-rose-900/40">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded-lg bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400">
                  <ArrowDownRight className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Outflow
                </span>
              </div>
              <div className="mt-2 text-base sm:text-lg font-extrabold text-rose-600 dark:text-rose-400 font-mono-num tabular-nums truncate">
                -{formatINR(displayExpenses)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ----------------- Compact Credit Card Watch ----------------- */}
      {data.creditCardSummary && ((data.creditCards && data.creditCards.length > 0) || data.creditCardSummary.overallMonthlyBudget > 0) && (() => {
        const ccSum = data.creditCardSummary;
        const cap = ccSum.overallMonthlyBudget;
        const pct = cap > 0 ? Math.min(100, Math.max(0, ccSum.overallBudgetPct)) : 0;
        const isOver = cap > 0 && ccSum.overallMonthSpent > cap;
        const nextDue = ccSum.nextDueCard;
        return (
          <div className="bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <CreditCardIcon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Credit Cards
                    </span>
                    <span
                      className={`text-xs font-extrabold font-mono-num ${
                        ccSum.totalStatementDue > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-indigo-600 dark:text-indigo-400'
                      }`}
                    >
                      {ccSum.totalStatementDue > 0
                        ? `${formatINR(ccSum.totalStatementDue)} due`
                        : ccSum.totalOutstanding > 0
                        ? `${formatINR(ccSum.totalOutstanding)} unbilled`
                        : 'All clear'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                    {nextDue
                      ? `${nextDue.card_name}: ${formatINR(nextDue.statement_due)} ${
                          nextDue.days_until_due < 0
                            ? `overdue ${Math.abs(nextDue.days_until_due)}d`
                            : nextDue.days_until_due === 0
                            ? 'due today'
                            : `due in ${nextDue.days_until_due}d`
                        }`
                      : `Available limit: ${formatINR(ccSum.totalAvailable)}`}
                  </div>
                </div>
              </div>

              {onOpenCards && (
                <button
                  type="button"
                  onClick={onOpenCards}
                  className="px-3 py-1.5 rounded-xl text-[11px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 shrink-0 transition-colors"
                >
                  {nextDue ? 'Pay / Cards →' : 'Cards →'}
                </button>
              )}
            </div>

            {cap > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono-num">
                  <span className="text-slate-600 dark:text-slate-300 font-sans font-medium">
                    Monthly CC Cap
                  </span>
                  <span
                    className={
                      isOver
                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                        : ccSum.overallBudgetPct >= 80
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 font-semibold'
                    }
                  >
                    {formatINR(ccSum.overallMonthSpent)} / {formatINR(cap)} •{' '}
                    {isOver
                      ? `Over ${formatINR(Math.abs(ccSum.overallBudgetRemaining))}`
                      : `${formatINR(ccSum.overallBudgetRemaining)} left`}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      isOver
                        ? 'bg-rose-500'
                        : ccSum.overallBudgetPct >= 80
                        ? 'bg-amber-500'
                        : 'bg-indigo-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ----------------- Category Spending Summary ----------------- */}
      <section>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Category Spending
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('vault')}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline py-1 px-2 -mr-2 rounded-lg"
          >
            Vault Budgets →
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3">
          {visibleCategories.map((cat) => {
            const hasMonthlyBudget = cat.monthly_budget > 0;
            const spentThisPeriod = selectedMonth === 'all' ? cat.spent_amount : (cat.spent_in_period || 0);
            const pctOfBudget = hasMonthlyBudget
              ? Math.min(100, Math.round((spentThisPeriod / cat.monthly_budget) * 100))
              : 0;
            const isOverMonthlyBudget = hasMonthlyBudget && spentThisPeriod > cat.monthly_budget;

            return (
              <div
                key={cat.id}
                onClick={() => onNavigate('add-expense', cat.id)}
                role="button"
                tabIndex={0}
                className="bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-3 sm:p-3.5 flex flex-col justify-between hover:border-slate-300 dark:hover:border-white/20 hover:shadow-xs transition-all active:scale-[0.98] cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                    {cat.name}
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white font-mono-num tabular-nums">
                    {formatINR(spentThisPeriod)}
                  </div>
                </div>

                <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                  {hasMonthlyBudget ? (
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isOverMonthlyBudget
                              ? 'bg-rose-500'
                              : pctOfBudget >= 80
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pctOfBudget}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono-num">
                        <span className={isOverMonthlyBudget ? 'text-rose-500 font-semibold' : 'text-slate-600 dark:text-slate-300'}>
                          {isOverMonthlyBudget ? 'Over' : `Cap ${formatINR(cat.monthly_budget)}`}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">{pctOfBudget}%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Envelope</span>
                      <span className={`font-mono-num font-semibold ${cat.remaining_balance < 0 ? 'text-rose-500 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200'}`}>
                        {formatINR(cat.remaining_balance)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {orderedCategories.length > 6 && (
          <div className="mt-2.5 flex justify-center">
            <button
              type="button"
              onClick={() => setShowAllCategories((prev) => !prev)}
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-full hover:bg-slate-50 dark:hover:bg-slate-800 transition-all active:scale-95"
            >
              {showAllCategories ? 'Show fewer categories' : `Show all ${orderedCategories.length} categories`}
            </button>
          </div>
        )}
      </section>

      {/* ----------------- Recent Activity Section ----------------- */}
      <section>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">Recent Activity</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Transactions for <span className="font-semibold text-slate-700 dark:text-slate-300">{monthLabel}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 py-1 px-2 -mr-2 rounded-lg active:bg-blue-50 dark:active:bg-blue-950/40"
          >
            Full Ledger →
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 mb-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search description, category..."
              value={txSearchQuery}
              onChange={(e) => setTxSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500/40 shadow-2xs"
            />
            {txSearchQuery && (
              <button
                type="button"
                onClick={() => setTxSearchQuery('')}
                className="absolute right-2.5 top-2 p-1 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-1 rounded-xl text-xs font-semibold shrink-0">
            <button
              type="button"
              onClick={() => setTxTypeFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition active:scale-95 ${
                txTypeFilter === 'all'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setTxTypeFilter('expense')}
              className={`px-3 py-1.5 rounded-lg transition active:scale-95 ${
                txTypeFilter === 'expense'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Expense
            </button>
            <button
              type="button"
              onClick={() => setTxTypeFilter('income')}
              className={`px-3 py-1.5 rounded-lg transition active:scale-95 ${
                txTypeFilter === 'income'
                  ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Income
            </button>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No transactions found matching your filters.
          </div>
        ) : (
          <div className="bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-xs">
            {/* Responsive List */}
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {filteredTransactions.map((tx) => {
                const isIncome = tx.tx_type === 'income';
                const isBillPay = tx.tx_type === 'cc_payment';
                const isCardExp = tx.tx_type === 'expense' && Boolean(tx.credit_card_id);
                return (
                <div
                  key={tx.uid}
                  onClick={() => onNavigate('history')}
                  className="p-3.5 hover:bg-slate-50 dark:hover:bg-white/[0.03] active:bg-slate-100 dark:active:bg-white/[0.05] cursor-pointer transition-colors flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isIncome
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                          : isBillPay
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                          : 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isIncome ? (
                        <ArrowUpRight className="w-4 h-4" />
                      ) : isBillPay ? (
                        <CreditCardIcon className="w-4 h-4" />
                      ) : (
                        <ArrowDownRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                        <span className="truncate">{tx.description || tx.source}</span>
                        {isCardExp && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                            Card
                          </span>
                        )}
                        {isBillPay && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                            Bill Pay
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                        {formatDateShort(tx.date)} •{' '}
                        {isBillPay
                          ? `${tx.bank_name} → ${tx.card_name}`
                          : isCardExp
                          ? `${tx.category_name} • ${tx.card_name}`
                          : `${tx.category_name || tx.source} • ${tx.bank_name}`}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`font-extrabold font-mono-num text-sm ${
                        isIncome
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isBillPay
                          ? 'text-indigo-600 dark:text-indigo-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isIncome ? '+' : isBillPay ? '' : '-'}
                      {formatINR(tx.amount)}
                    </div>
                    <div className={`text-[11px] font-mono-num ${tx.tx_code === 'PENDING' ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-slate-400 dark:text-slate-500'}`}>
                      {tx.tx_code === 'PENDING' ? 'Pending sync' : tx.tx_code}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
