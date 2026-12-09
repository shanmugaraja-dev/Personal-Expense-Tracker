import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowDownRight,
  Target,
  Search,
  X,
  PiggyBank,
  CreditCard as CreditCardIcon,
  Loader2,
  Tag,
  Users,
  Bell,
  CheckCircle2,
  Repeat,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import type {
  BootstrapData,
  CategorySummary,
  NavPage,
  RecurringBill,
} from '../types';
import { apiFetch, formatDateShort, formatINR, formatMonthLabel } from '../lib/format';
import { getCachedTransactions } from '../lib/cache';
import {
  buildAmountSearchTerms,
  buildDateSearchTerms,
  matchesSearchQuery,
} from '../lib/search';
import { useBackHandler } from '../lib/backNav';
import { BottomSheetModal } from './BottomSheetModal';
import { CardTransactionsSheet } from './CardTransactionsSheet';
import { SplitsPanel } from './SplitsPanel';
import { TrackersPanel } from './TrackersPanel';
import { InfiniteScrollTrigger } from './InfiniteScrollTrigger';

interface DashboardViewProps {
  data: BootstrapData;
  onNavigate: (page: NavPage, preselectedCategoryId?: number) => void;
  onOpenAiQuickExpense?: () => void;
  onOpenCards?: () => void;
  onOpenTrackers?: (trackerId?: number) => void;
  onOpenSplits?: () => void;
  onOpenRecurring?: () => void;
  onConfirmRecurringBill?: (bill: RecurringBill) => void;
  onAddExpenseToTag?: (tagId: number) => void;
  onMonthChange?: (month: string) => void;
  onRefresh?: () => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onNavigate,
  onOpenCards,
  onOpenTrackers,
  onOpenSplits,
  onOpenRecurring,
  onConfirmRecurringBill,
  onAddExpenseToTag,
  onMonthChange,
  onRefresh,
}) => {
  // Recent Transactions Filter & Search State
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'expense' | 'income' | 'ai'>('all');
  const [txSearchQuery, setTxSearchQuery] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [snoozedBillIds, setSnoozedBillIds] = useState<number[]>([]);

  // Home Quick Popups (Categories, Cards, Splits, Tags)
  const [categorySheetCat, setCategorySheetCat] = useState<CategorySummary | null>(null);
  const [categorySheetLimit, setCategorySheetLimit] = useState(40);
  useBackHandler(Boolean(categorySheetCat), () => setCategorySheetCat(null));
  const [allCardsSheetOpen, setAllCardsSheetOpen] = useState(false);
  useBackHandler(allCardsSheetOpen, () => setAllCardsSheetOpen(false));
  const [homeSplitsOpen, setHomeSplitsOpen] = useState(false);
  useBackHandler(homeSplitsOpen, () => setHomeSplitsOpen(false));
  const [homeTagId, setHomeTagId] = useState<number | null>(null);
  useBackHandler(Boolean(homeTagId), () => setHomeTagId(null));
  const [categorySheetItems, setCategorySheetItems] = useState<
    Array<{
      id: number;
      tx_code: string;
      expense_date: string;
      amount: number;
      description: string;
      bank_name?: string;
      card_name?: string;
      card_last4?: string;
      credit_card_id?: number | null;
      subcategory?: string;
    }>
  >([]);
  const [loadingCategorySheet, setLoadingCategorySheet] = useState(false);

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
        const typeKeyword =
          tx.tx_type === 'income'
            ? 'income credit'
            : tx.tx_type === 'cc_payment'
            ? 'bill payment credit card'
            : tx.credit_card_id
            ? 'expense credit card'
            : 'expense bank';
        const matched = matchesSearchQuery(txSearchQuery, [
          tx.description,
          tx.source,
          tx.category_name,
          tx.subcategory,
          tx.bank_name,
          tx.bank_nickname,
          tx.card_name,
          tx.card_last4,
          tx.notes,
          typeKeyword,
          ...(tx.allocations ?? []).map((a) => a.category_name),
          buildAmountSearchTerms(tx.amount),
          buildDateSearchTerms(tx.date),
        ]);
        if (!matched) return false;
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

  const openCategorySpends = async (cat: CategorySummary) => {
    setCategorySheetCat(cat);
    setCategorySheetLimit(40);

    // Pre-populate instantly from cached transactions or recentTransactions if available
    const fullCache = getCachedTransactions(data.user.id);
    const cachedTxs = fullCache?.transactions ?? recentTransactions;
    const localMatches = cachedTxs
      .filter(
        (t) =>
          t.tx_type === 'expense' &&
          t.category_id === cat.id &&
          (selectedMonth === 'all' || t.month === selectedMonth)
      )
      .map((t) => ({
        id: t.id,
        tx_code: t.tx_code,
        expense_date: t.date,
        amount: t.amount,
        description: t.description || cat.name,
        bank_name: t.bank_name,
        card_name: t.card_name,
        card_last4: t.card_last4,
        credit_card_id: t.credit_card_id,
        subcategory: t.subcategory,
      }));
    setCategorySheetItems(localMatches);
    if (fullCache) {
      setLoadingCategorySheet(false);
      return;
    }
    setLoadingCategorySheet(localMatches.length === 0);

    try {
      const qs = selectedMonth !== 'all' ? `?month=${encodeURIComponent(selectedMonth)}` : '';
      const res = await apiFetch<{ expenses: any[] }>(`/api/categories/${cat.id}/history${qs}`);
      if (Array.isArray(res.expenses)) {
        setCategorySheetItems(res.expenses);
      }
    } catch {
      // Keep local matches cleanly when offline
    } finally {
      setLoadingCategorySheet(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* ----------------- Modern Cash Flow Hero Card ----------------- */}
      <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-3xl p-4 sm:p-6 shadow-sm shadow-stone-300/30 dark:shadow-none">
        {/* Top Header Row: Period & Month Switcher */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-500 shrink-0" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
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
                className="w-8 h-8 flex items-center justify-center bg-[#ede9df] dark:bg-transparent border border-[#d9d2c5] dark:border-white/10 hover:bg-[#e4dfd3] dark:hover:bg-slate-800 disabled:opacity-30 rounded-xl text-slate-700 dark:text-slate-300 transition-all active:scale-95"
                title="Previous Month"
                aria-label="Previous Month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <AppSelect
                title="Select Month"
                value={selectedMonth}
                onChange={(val) => onMonthChange(val)}
                className="min-w-[138px] !min-h-[32px] !py-1"
                options={[
                  { value: currentMonthISO, label: formatMonthLabel(currentMonthISO) },
                  ...availableMonths
                    .filter((m) => m !== currentMonthISO)
                    .map((m) => ({ value: m, label: formatMonthLabel(m) })),
                  { value: 'all', label: 'Lifetime' },
                ]}
              />

              <button
                type="button"
                onClick={handleNextMonth}
                disabled={currentMonthIndex <= 0}
                className="w-8 h-8 flex items-center justify-center bg-[#ede9df] dark:bg-transparent border border-[#d9d2c5] dark:border-white/10 hover:bg-[#e4dfd3] dark:hover:bg-slate-800 disabled:opacity-30 rounded-xl text-slate-700 dark:text-slate-300 transition-all active:scale-95"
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
                  ? 'bg-emerald-100/80 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-800/60'
                  : 'bg-rose-100/80 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-300/70 dark:border-rose-800/60'
              }`}
            >
              {displayNet >= 0 ? `${displaySavingsRate}% Saved` : 'Deficit'}
            </span>
          </div>

          {/* 2-Column Mobile Grid for Inflow / Outflow */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 pt-1">
            {/* Tile 1: Inflow */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-emerald-100/65 dark:bg-emerald-950/20 border border-emerald-300/65 dark:border-emerald-900/40">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded-lg bg-emerald-200/80 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Inflow
                </span>
              </div>
              <div className="mt-2 text-base sm:text-lg font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num tabular-nums truncate">
                +{formatINR(displayIncome)}
              </div>
            </div>

            {/* Tile 2: Outflow */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-rose-100/65 dark:bg-rose-950/20 border border-rose-300/65 dark:border-rose-900/40">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded-lg bg-rose-200/80 dark:bg-rose-950/80 text-rose-700 dark:text-rose-400">
                  <ArrowDownRight className="w-3.5 h-3.5" />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Outflow
                </span>
              </div>
              <div className="mt-2 text-base sm:text-lg font-extrabold text-rose-700 dark:text-rose-400 font-mono-num tabular-nums truncate">
                -{formatINR(displayExpenses)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ----------------- Recurring Payment Reminders & Confirmation ----------------- */}
      {(() => {
        const allBills = data.recurringBills ?? [];
        const dueBills = allBills.filter(
          (b) => b.needs_confirmation && !snoozedBillIds.includes(b.id)
        );
        const activeBills = allBills.filter((b) => b.is_active === 1);
        const recSummary = data.recurringSummary;

        if (dueBills.length === 0 && activeBills.length === 0) return null;

        if (dueBills.length === 0) {
          return (
            <button
              type="button"
              onClick={() => onOpenRecurring?.()}
              className="w-full bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl px-4 py-3 shadow-sm shadow-stone-300/20 dark:shadow-none flex items-center justify-between gap-3 hover:border-indigo-400/80 dark:hover:border-indigo-500/40 active:scale-[0.99] transition-all text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Repeat className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Recurring Bills
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono-num">
                    {formatINR(recSummary?.paidTotal ?? 0)} paid •{' '}
                    {formatINR(recSummary?.remainingTotal ?? 0)} upcoming
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
                Manage →
              </span>
            </button>
          );
        }

        return (
          <div className="bg-amber-50/85 dark:bg-[#111827] border border-amber-300/90 dark:border-amber-600/40 rounded-2xl p-4 shadow-sm shadow-stone-300/25 dark:shadow-none space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-[13px] font-bold text-slate-900 dark:text-white">
                  Confirm Recurring Payments ({dueBills.length})
                </span>
              </div>
              {onOpenRecurring && (
                <button
                  type="button"
                  onClick={onOpenRecurring}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                >
                  All Bills →
                </button>
              )}
            </div>

            <div className="space-y-2">
              {dueBills.slice(0, 3).map((bill) => {
                const whenText =
                  bill.days_until_due < 0
                    ? `Overdue ${Math.abs(bill.days_until_due)}d`
                    : bill.days_until_due === 0
                    ? 'Due today'
                    : `Due in ${bill.days_until_due}d`;
                const sourceText =
                  bill.payment_method === 'CREDIT_CARD'
                    ? bill.card_name || 'Card'
                    : bill.bank_name || 'Bank';

                return (
                  <div
                    key={bill.id}
                    className="bg-[#fcfbf8] dark:bg-slate-900/80 border border-[#d9d2c5]/90 dark:border-white/[0.08] rounded-xl p-3 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {bill.title}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                            bill.days_until_due < 0
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : bill.days_until_due === 0
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                          }`}
                        >
                          {whenText}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num mt-0.5 truncate">
                        {formatINR(bill.amount)} • {sourceText}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onConfirmRecurringBill?.(bill)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 active:scale-95 transition-all"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Paid?</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSnoozedBillIds((prev) => [...prev, bill.id])}
                        title="Snooze for this session"
                        aria-label={`Snooze ${bill.title}`}
                        className="min-w-[34px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ----------------- Minimal Credit Card Watch ----------------- */}
      {data.creditCardSummary && ((data.creditCards && data.creditCards.length > 0) || data.creditCardSummary.overallMonthlyBudget > 0) && (() => {
        const ccSum = data.creditCardSummary;
        const cap = ccSum.overallMonthlyBudget;
        const pct = cap > 0 ? Math.min(100, Math.max(0, ccSum.overallBudgetPct)) : 0;
        const isOver = cap > 0 && ccSum.overallMonthSpent > cap;
        const nextDue = ccSum.nextDueCard;
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={() => setAllCardsSheetOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setAllCardsSheetOpen(true);
              }
            }}
            className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4 shadow-sm shadow-stone-300/25 dark:shadow-none space-y-3 hover:border-indigo-400/80 dark:hover:border-indigo-500/40 hover:bg-[#f3efe6] dark:hover:bg-[#161f33] active:scale-[0.99] transition-all cursor-pointer text-left"
          >
            {/* Row 1: Title + Cards Link */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CreditCardIcon className="w-4 h-4 text-indigo-500 shrink-0" />
                <span className="text-[13px] font-bold text-slate-900 dark:text-white">
                  Credit Cards
                </span>
              </div>
              {onOpenCards && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCards();
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline py-0.5 px-1"
                >
                  {nextDue ? 'Pay / Cards →' : 'Cards →'}
                </button>
              )}
            </div>

            {/* Row 2: Status + Optional Monthly Cap */}
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div
                  className={`text-lg font-extrabold font-mono-num leading-tight ${
                    ccSum.totalStatementDue > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {ccSum.totalStatementDue > 0
                    ? `${formatINR(ccSum.totalStatementDue)} due`
                    : ccSum.totalOutstanding > 0
                    ? `${formatINR(ccSum.totalOutstanding)} unbilled`
                    : 'All clear'}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {nextDue
                    ? `${nextDue.card_name} ${
                        nextDue.days_until_due < 0
                          ? `overdue ${Math.abs(nextDue.days_until_due)}d`
                          : nextDue.days_until_due === 0
                          ? 'due today'
                          : `due in ${nextDue.days_until_due}d`
                      }`
                    : 'No statement due'}
                </div>
              </div>

              {cap > 0 && (
                <div className="text-right shrink-0">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Monthly Cap
                  </div>
                  <div
                    className={`text-xs font-bold font-mono-num mt-0.5 ${
                      isOver
                        ? 'text-rose-600 dark:text-rose-400'
                        : ccSum.overallBudgetPct >= 80
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {formatINR(ccSum.overallMonthSpent)} / {formatINR(cap)}
                  </div>
                </div>
              )}
            </div>

            {cap > 0 && (
              <div className="space-y-1">
                <div className="w-full h-1.5 bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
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
                <div className="flex justify-between text-[11px] font-mono-num text-slate-600 dark:text-slate-400">
                  <span>{ccSum.overallBudgetPct}% used</span>
                  <span>
                    {isOver
                      ? `Over by ${formatINR(Math.abs(ccSum.overallBudgetRemaining))}`
                      : `${formatINR(ccSum.overallBudgetRemaining)} left`}
                  </span>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ----------------- Collections & Split Balances Watch ----------------- */}
      {(() => {
        const activeTrackers = (data.trackers ?? []).filter((t) => t.status === 'active');
        const splitSum = data.splitSummary;
        const hasPendingSplits =
          splitSum && (splitSum.totalReceivablePending > 0 || splitSum.totalPayablePending > 0);
        if (activeTrackers.length === 0 && !hasPendingSplits) return null;

        const bothVisible = activeTrackers.length > 0 && Boolean(hasPendingSplits);

        return (
          <div className={`grid grid-cols-1 ${bothVisible ? 'sm:grid-cols-2' : ''} gap-3`}>
            {hasPendingSplits && splitSum && (
              <button
                type="button"
                onClick={() => setHomeSplitsOpen(true)}
                className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4 shadow-sm shadow-stone-300/25 dark:shadow-none text-left hover:border-emerald-400 dark:hover:border-emerald-500/40 hover:bg-[#f3efe6] dark:hover:bg-[#161f33] active:scale-[0.99] transition-all space-y-2.5 flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="inline-flex items-center gap-2 text-[13px] font-bold text-slate-900 dark:text-white">
                    <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Friends &amp; Splits</span>
                  </span>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    View &amp; Settle →
                  </span>
                </div>

                <div>
                  <div
                    className={`text-lg font-extrabold font-mono-num leading-tight ${
                      splitSum.netBalance > 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : splitSum.netBalance < 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {splitSum.netBalance > 0
                      ? `+${formatINR(splitSum.netBalance)} net`
                      : splitSum.netBalance < 0
                      ? `-${formatINR(Math.abs(splitSum.netBalance))} net`
                      : 'Balanced'}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span>
                      {splitSum.peopleCount} {splitSum.peopleCount === 1 ? 'person' : 'people'}
                    </span>
                    {splitSum.totalReceivablePending > 0 && (
                      <span className="font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">
                        • Owed +{formatINR(splitSum.totalReceivablePending)}
                      </span>
                    )}
                    {splitSum.totalPayablePending > 0 && (
                      <span className="font-mono-num text-amber-700 dark:text-amber-400 font-semibold">
                        • You owe -{formatINR(splitSum.totalPayablePending)}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )}

            {activeTrackers.length > 0 && (
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4 shadow-sm shadow-stone-300/25 dark:shadow-none space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[13px] font-bold text-slate-900 dark:text-white">
                    <Tag className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Tags ({activeTrackers.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenTrackers?.()}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    View all →
                  </button>
                </div>

                <div className="space-y-1.5">
                  {activeTrackers.slice(0, 3).map((tr) => {
                    const hasBudget = tr.budget_amount > 0;
                    const pct = hasBudget
                      ? Math.min(100, Math.round((tr.personal_spent / tr.budget_amount) * 100))
                      : 0;
                    const isOver = hasBudget && tr.personal_spent > tr.budget_amount;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => setHomeTagId(tr.id)}
                        className="w-full px-3 py-2 rounded-xl bg-[#ede9df]/65 dark:bg-slate-800/60 hover:bg-[#e4dfd3] dark:hover:bg-slate-800 border border-[#d9d2c5]/70 dark:border-white/[0.06] text-left transition-all space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="font-bold text-slate-900 dark:text-white truncate">
                              {tr.name}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                              • {tr.expense_count} {tr.expense_count === 1 ? 'item' : 'items'}
                            </span>
                          </div>
                          <span className="font-mono-num font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                            {formatINR(tr.personal_spent)}
                          </span>
                        </div>
                        {hasBudget && (
                          <div className="h-1 w-full bg-[#dcd6c8] dark:bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                isOver ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-indigo-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                      </button>
                    );
                  })}
                  {activeTrackers.length > 3 && (
                    <button
                      type="button"
                      onClick={() => onOpenTrackers?.()}
                      className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 px-1"
                    >
                      +{activeTrackers.length - 3} more active tags
                    </button>
                  )}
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
                onClick={() => void openCategorySpends(cat)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void openCategorySpends(cat);
                  }
                }}
                className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-3 sm:p-3.5 flex flex-col justify-between hover:border-stone-400 dark:hover:border-white/20 hover:bg-[#f3efe6] dark:hover:bg-[#161f33] hover:shadow-xs transition-all active:scale-[0.98] cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                    {cat.name}
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white font-mono-num tabular-nums">
                    {formatINR(spentThisPeriod)}
                  </div>
                </div>

                <div className="mt-2.5 pt-2 border-t border-slate-200/80 dark:border-white/[0.06]">
                  {hasMonthlyBudget ? (
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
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
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-full hover:bg-[#ede9df] dark:hover:bg-slate-800 transition-all active:scale-95"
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
              placeholder="Search spends, categories, accounts..."
              value={txSearchQuery}
              onChange={(e) => setTxSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-800 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40 shadow-2xs"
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

          <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-[#e4dfd3] dark:bg-slate-800/90 border border-[#d9d2c5] dark:border-transparent p-1 rounded-xl text-xs font-semibold shrink-0">
            <button
              type="button"
              onClick={() => setTxTypeFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition active:scale-95 ${
                txTypeFilter === 'all'
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs font-bold'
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
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-rose-700 dark:text-rose-400 shadow-2xs font-bold'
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
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-emerald-700 dark:text-emerald-400 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Income
            </button>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-8 text-center text-xs text-slate-600 dark:text-slate-400">
            No transactions found matching your filters.
          </div>
        ) : (
          <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-xs">
            {/* Responsive List */}
            <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
              {filteredTransactions.map((tx) => {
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
                  className="p-3.5 flex items-center justify-between gap-3 text-xs"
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
                        <span className="truncate">{tx.description || tx.source}</span>
                        {tx.tracker_name && (
                          <span className="px-1.5 py-0.5 rounded-md bg-indigo-100/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold shrink-0">
                            {tx.tracker_name}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {formatDateShort(tx.date)} •{' '}
                        {isBillPay
                          ? `${tx.bank_name} → ${tx.card_name}`
                          : isSettlement
                          ? `${tx.category_name} • ${tx.credit_card_id ? tx.card_name : tx.bank_name}`
                          : isFriendPaid
                          ? `${tx.category_name} • ${tx.splits?.[0]?.person_name || 'Friend'} paid`
                          : isCardExp
                          ? `${tx.category_name} • ${tx.card_name}${tx.card_last4 ? ` ••${tx.card_last4}` : ''}`
                          : `${tx.category_name || tx.source} • ${tx.bank_name}`}
                        {tx.subcategory ? ` • ${tx.subcategory}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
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
                    {tx.tx_code === 'PENDING' ? (
                      <div className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">
                        Pending sync
                      </div>
                    ) : hasSplit && !isFriendPaid && Math.abs(tx.amount - displayAmt) > 0.01 ? (
                      <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                        of {formatINR(tx.amount)}
                      </div>
                    ) : null}
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Category Spends Detail Bottom Sheet */}
      {categorySheetCat && (
        <BottomSheetModal
          onClose={() => setCategorySheetCat(null)}
          maxWidthClass="sm:max-w-md"
          maxHeightClass="max-h-[82dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-4"
          ariaLabel={categorySheetCat.name}
        >
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {categorySheetCat.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {monthLabel} • Spent{' '}
                  <strong className="font-mono-num text-slate-900 dark:text-white">
                    {formatINR(
                      selectedMonth === 'all'
                        ? categorySheetCat.spent_amount
                        : categorySheetCat.spent_in_period || 0
                    )}
                  </strong>
                  {categorySheetCat.monthly_budget > 0
                    ? ` of ${formatINR(categorySheetCat.monthly_budget)} cap`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCategorySheetCat(null)}
                className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto -mx-1 px-1">
              {loadingCategorySheet && categorySheetItems.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading expenses...</span>
                </div>
              ) : categorySheetItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No expenses recorded in {categorySheetCat.name} for {monthLabel}.
                </div>
              ) : (
                <>
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {categorySheetItems.slice(0, categorySheetLimit).map((item) => {
                    const isCard = Boolean(item.credit_card_id);
                    const accountText = isCard
                      ? `${item.card_name || 'Card'}${item.card_last4 ? ` ••${item.card_last4}` : ''}`
                      : item.bank_name || 'Bank';
                    return (
                      <div key={item.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate text-[13px]">
                            {item.description || categorySheetCat.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {formatDateShort(item.expense_date)} • {accountText}
                            {item.subcategory ? ` • ${item.subcategory}` : ''}
                          </div>
                        </div>
                        <div className="font-bold font-mono-num text-rose-600 dark:text-rose-400 text-sm shrink-0">
                          -{formatINR(item.amount)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <InfiniteScrollTrigger
                  visibleCount={categorySheetLimit}
                  totalCount={categorySheetItems.length}
                  onLoadMore={() => setCategorySheetLimit((p) => p + 40)}
                  label="expenses"
                />
                </>
              )}
            </div>
        </BottomSheetModal>
      )}

      {/* Friends & Splits Quick Popup on Home */}
      {homeSplitsOpen && (
        <BottomSheetModal
          onClose={() => setHomeSplitsOpen(false)}
          maxWidthClass="sm:max-w-lg"
          maxHeightClass="max-h-[90dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-3"
          ariaLabel="Friends & Splits"
        >
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Friends &amp; Splits
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {onOpenSplits && (
                <button
                  type="button"
                  onClick={() => {
                    setHomeSplitsOpen(false);
                    onOpenSplits();
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Open in Vault →
                </button>
              )}
              <button
                type="button"
                onClick={() => setHomeSplitsOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto pr-1">
            <SplitsPanel
              userId={data.user.id}
              bankAccounts={data.bankAccounts}
              creditCards={data.creditCards ?? []}
              onRefresh={async () => {
                if (onRefresh) await onRefresh();
              }}
            />
          </div>
        </BottomSheetModal>
      )}

      {/* Tag Breakdown Popup on Home */}
      {homeTagId !== null && (
        <TrackersPanel
          userId={data.user.id}
          trackers={data.trackers ?? []}
          initialSelectedTrackerId={homeTagId}
          modalOnly
          onCloseModalOnly={() => setHomeTagId(null)}
          onOpenAllTags={() => {
            setHomeTagId(null);
            onOpenTrackers?.();
          }}
          onRefresh={async () => {
            if (onRefresh) await onRefresh();
          }}
          onAddExpenseToTracker={(tid) => {
            setHomeTagId(null);
            if (onAddExpenseToTag) {
              onAddExpenseToTag(tid);
            } else {
              onOpenTrackers?.(tid);
            }
          }}
        />
      )}

      {/* All Credit Cards Statement Sheet (Home Period Scoped) */}
      {allCardsSheetOpen && (
        <CardTransactionsSheet
          key={`all-cards-${selectedMonth}`}
          userId={data.user.id}
          cards={data.creditCards ?? []}
          initialMonth={selectedMonth}
          onClose={() => setAllCardsSheetOpen(false)}
        />
      )}
    </div>
  );
};
