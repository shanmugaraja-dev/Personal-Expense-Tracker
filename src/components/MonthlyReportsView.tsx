import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Upload,
  Database,
  FileSpreadsheet,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  TrendingUp,
  TrendingDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Loader2,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import { BottomSheetModal } from './BottomSheetModal';
import type { MonthlyReportResponse, UnifiedTransaction } from '../types';
import {
  apiFetch,
  downloadAuthorizedFile,
  formatDateShort,
  formatINR,
  formatMonthLabel,
  getAuthToken,
} from '../lib/format';
import {
  getCachedReport,
  getCachedTransactions,
  invalidateDataCaches,
  setCachedReport,
} from '../lib/cache';
import { useBackHandler } from '../lib/backNav';
import { ReportCharts } from './ReportCharts';

interface MonthlyReportsViewProps {
  userId: number;
  refreshNonce?: number;
  onRefreshBootstrap: () => Promise<void>;
}

function getFallbackReport(monthParam: string): MonthlyReportResponse | null {
  try {
    const rawReport = localStorage.getItem(`mm_report_cache_${monthParam || 'default'}`);
    if (rawReport) return JSON.parse(rawReport);

    const raw = localStorage.getItem('mm_bootstrap_cache');
    if (!raw) return null;
    const b = JSON.parse(raw);
    const month = monthParam || b?.periodSummary?.selectedMonth || new Date().toISOString().slice(0, 7);
    return {
      selectedMonth: month,
      availableMonths: b?.periodSummary?.availableMonths || [month],
      summary: {
        totalIncome: b?.periodSummary?.periodIncome || b?.totals?.totalIncome || 0,
        totalAllocated: b?.totals?.totalIncome || 0,
        unallocatedIncome: 0,
        totalExpenses: b?.periodSummary?.periodExpenses || b?.totals?.totalExpenses || 0,
        netSavings: b?.periodSummary?.periodNet || 0,
      },
      insights: undefined,
      categoryBreakdown: (b?.categories || []).map((c: any) => ({
        id: c.id,
        name: c.name,
        allocated_in_period: c.allocated_amount || 0,
        spent_in_period: c.spent_in_period || c.spent_amount || 0,
        cumulative_remaining: c.remaining_balance || 0,
      })),
      bankBreakdown: (b?.bankAccounts || []).map((bk: any) => ({
        id: bk.id,
        bank_name: bk.bank_name,
        nickname: bk.nickname || '',
        current_balance: bk.current_balance || 0,
        inflow_in_period: 0,
        outflow_in_period: 0,
      })),
      monthlyTrend: [],
    };
  } catch {
    return null;
  }
}

export const MonthlyReportsView: React.FC<MonthlyReportsViewProps> = ({
  userId,
  refreshNonce,
  onRefreshBootstrap,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [report, setReport] = useState<MonthlyReportResponse | null>(() => {
    return getCachedReport(userId, '') || getFallbackReport('');
  });
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedReport(userId, '') && !getFallbackReport('')
  );
  const [restoring, setRestoring] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showBackups, setShowBackups] = useState<boolean>(false);
  const skipNextFetchRef = useRef<string | null>(null);

  // Interactive Category Drill-Down Sheet
  const [catSheet, setCatSheet] = useState<{ id: number; name: string } | null>(null);
  const [catSheetItems, setCatSheetItems] = useState<UnifiedTransaction[]>([]);
  const [catSheetLoading, setCatSheetLoading] = useState<boolean>(false);

  useBackHandler(Boolean(catSheet), () => setCatSheet(null));

  const openCategorySheet = async (catId: number, catName: string) => {
    setCatSheet({ id: catId, name: catName });
    const periodKey = selectedMonth || report?.selectedMonth || 'all';
    const cached = getCachedTransactions(userId);
    if (cached) {
      const prefiltered = cached.transactions.filter(
        (t) =>
          t.tx_type === 'expense' &&
          t.category_id === catId &&
          (periodKey === 'all' || t.month === periodKey)
      );
      setCatSheetItems(prefiltered);
      setCatSheetLoading(false);
    } else {
      setCatSheetItems([]);
      setCatSheetLoading(true);
    }

    try {
      const qs = new URLSearchParams({
        type: 'expense',
        month: periodKey,
        categoryId: String(catId),
      });
      const res = await apiFetch<{ transactions: UnifiedTransaction[] }>(
        `/api/transactions?${qs.toString()}`
      );
      setCatSheetItems(res.transactions || []);
    } catch {
      // keep cached fallback if offline
    } finally {
      setCatSheetLoading(false);
    }
  };

  const loadReport = useCallback(
    async (monthParam: string) => {
      const cached = getCachedReport(userId, monthParam) || getFallbackReport(monthParam);
      if (cached) {
        setReport(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const qs = monthParam ? `?month=${encodeURIComponent(monthParam)}` : '';
        const res = await apiFetch<MonthlyReportResponse>(`/api/reports/monthly${qs}`);
        setCachedReport(userId, monthParam, res);
        try {
          localStorage.setItem(`mm_report_cache_${monthParam || 'default'}`, JSON.stringify(res));
        } catch {
          // ignore
        }
        if (!monthParam) {
          setCachedReport(userId, res.selectedMonth, res);
          try {
            localStorage.setItem(`mm_report_cache_${res.selectedMonth}`, JSON.stringify(res));
          } catch {
            // ignore
          }
        }
        setReport(res);
        if (!monthParam && res.selectedMonth) {
          // Prevent useEffect from firing a duplicate fetch when initializing selectedMonth
          skipNextFetchRef.current = res.selectedMonth;
          setSelectedMonth(res.selectedMonth);
        }
      } catch (err) {
        if (!cached) {
          setError(err instanceof Error ? err.message : 'Failed to load monthly report.');
        }
      } finally {
        setLoading(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    if (skipNextFetchRef.current && skipNextFetchRef.current === selectedMonth) {
      skipNextFetchRef.current = null;
      return;
    }
    void loadReport(selectedMonth);
  }, [selectedMonth, loadReport, refreshNonce]);

  const handleRestoreUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setRestoring(true);
    try {
      if (file.name.endsWith('.json')) {
        const text = await file.text();
        await apiFetch('/api/restore/json', {
          method: 'POST',
          body: text,
        });
      } else {
        const buf = await file.arrayBuffer();
        const token = getAuthToken();
        const res = await fetch('/api/restore/sqlite', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: buf,
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to restore database.');
        }
      }
      invalidateDataCaches();
      setSuccess('Database backup restored successfully.');
      await onRefreshBootstrap();
      await loadReport('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore backup.');
    } finally {
      setRestoring(false);
      e.target.value = '';
    }
  };

  const availMonths = report?.availableMonths || [];
  const activeMonthKey = selectedMonth || report?.selectedMonth || '';
  const activeMonthIdx = availMonths.indexOf(activeMonthKey);

  const handlePrevMonth = () => {
    if (activeMonthKey === 'all' && availMonths.length > 0) {
      setSelectedMonth(availMonths[0]);
    } else if (activeMonthIdx >= 0 && activeMonthIdx < availMonths.length - 1) {
      setSelectedMonth(availMonths[activeMonthIdx + 1]);
    }
  };

  const handleNextMonth = () => {
    if (activeMonthIdx > 0) {
      setSelectedMonth(availMonths[activeMonthIdx - 1]);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Reports &amp; Analytics
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Cashflow trends, category budgets, and top expenses
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrevMonth}
            disabled={
              activeMonthKey !== 'all' &&
              (activeMonthIdx < 0 || activeMonthIdx >= availMonths.length - 1)
            }
            className="w-9 h-9 flex items-center justify-center bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-white/10 hover:bg-[#e8e3d8] dark:hover:bg-slate-700 disabled:opacity-30 rounded-xl text-slate-700 dark:text-slate-300 transition-all active:scale-95 shrink-0"
            title="Previous Month"
            aria-label="Previous Month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex-1 sm:flex-none min-w-[165px]">
            <AppSelect
              id="report-month-select"
              title="Report Period"
              value={activeMonthKey}
              onChange={(val) => setSelectedMonth(val)}
              options={[
                { value: 'all', label: 'All Time (Cumulative)' },
                ...(availMonths.map((m) => ({
                  value: m,
                  label: formatMonthLabel(m),
                })) || []),
              ]}
            />
          </div>

          <button
            type="button"
            onClick={handleNextMonth}
            disabled={activeMonthIdx <= 0}
            className="w-9 h-9 flex items-center justify-center bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-white/10 hover:bg-[#e8e3d8] dark:hover:bg-slate-700 disabled:opacity-30 rounded-xl text-slate-700 dark:text-slate-300 transition-all active:scale-95 shrink-0"
            title="Next Month"
            aria-label="Next Month"
          >
            <ChevronRight className="w-4 h-4" />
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

      {loading && !report ? (
        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">Loading monthly report...</div>
      ) : (
        report && (
          <>
            {/* Insights Banner (Monthly OR All-Time Highlights) */}
            {report.insights && (
              <div className="bg-gradient-to-r from-[#f7f3e9] via-[#f2ede0] to-[#ebe4d4] dark:from-slate-900 dark:via-indigo-950/40 dark:to-slate-900 border border-[#d9d2c5] dark:border-indigo-800/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
                    <Sparkles className="w-4 h-4 text-amber-300" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {report.insights.isAllTime ? 'All-Time Financial Highlights' : 'Financial Health & Insights'}
                  </h3>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                  {report.insights.summaryText}
                </p>

                {report.insights.isAllTime ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Avg Monthly Spend
                        </span>
                        <span className="text-xs font-bold font-mono-num text-slate-900 dark:text-white">
                          {formatINR(report.insights.avgMonthlySpend || 0)}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold font-mono-num text-blue-700 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-950/60 px-2 py-0.5 rounded-full">
                        {report.insights.monthsTracked || 0} mo
                      </span>
                    </div>

                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Highest Spend Month
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                          {report.insights.highestSpendMonth?.label || '—'}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold font-mono-num text-rose-700 dark:text-rose-300 shrink-0">
                        {report.insights.highestSpendMonth
                          ? formatINR(report.insights.highestSpendMonth.amount)
                          : '—'}
                      </span>
                    </div>

                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Best Net Month
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                          {report.insights.bestSavingsMonth?.label || '—'}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-bold font-mono-num shrink-0 ${
                          (report.insights.bestSavingsMonth?.net || 0) >= 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {report.insights.bestSavingsMonth
                          ? `${report.insights.bestSavingsMonth.net >= 0 ? '+' : ''}${formatINR(
                              report.insights.bestSavingsMonth.net
                            )}`
                          : '—'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Vs {report.insights.prevMonthLabel || report.insights.prevMonth}
                        </span>
                        <span className="text-xs font-bold font-mono-num text-slate-900 dark:text-white">
                          {report.insights.prevExpenses > 0
                            ? `${report.insights.expenseDiff >= 0 ? '+' : ''}${formatINR(report.insights.expenseDiff)}`
                            : 'No prev data'}
                        </span>
                      </div>
                      {report.insights.prevExpenses > 0 && (
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-0.5 ${
                            report.insights.expenseDiff <= 0
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {report.insights.expenseDiff <= 0 ? (
                            <TrendingDown className="w-3 h-3" />
                          ) : (
                            <TrendingUp className="w-3 h-3" />
                          )}
                          <span>{Math.abs(report.insights.expenseDiffPct)}%</span>
                        </span>
                      )}
                    </div>

                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Top Spend Category
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                          {report.insights.topCategoryName}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold font-mono-num text-indigo-800 dark:text-indigo-300 bg-indigo-100/80 dark:bg-indigo-950/60 px-2 py-0.5 rounded-full shrink-0">
                        {report.insights.topCategoryPct}%
                      </span>
                    </div>

                    <div className="bg-[#fcfbf8] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                          Savings Rate
                        </span>
                        <span className="text-xs font-bold font-mono-num text-slate-900 dark:text-white">
                          {report.insights.savingsRate}% of income
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          report.insights.savingsRate >= 20
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {report.insights.savingsRate >= 20 ? 'Healthy' : 'Low'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Total Income</div>
                <div className="mt-1 text-lg font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num">
                  {formatINR(report.summary.totalIncome)}
                </div>
              </div>

              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Total Expenses</div>
                <div className="mt-1 text-lg font-extrabold text-rose-700 dark:text-rose-400 font-mono-num">
                  {formatINR(report.summary.totalExpenses)}
                </div>
                {report.selectedMonth !== 'all' && (report.summary.avgDailySpend || 0) > 0 && (
                  <div className="mt-0.5 text-[10px] font-mono-num text-slate-600 dark:text-slate-400">
                    Avg {formatINR(report.summary.avgDailySpend || 0)}/day
                  </div>
                )}
              </div>

              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4">
                {report.selectedMonth !== 'all' && report.summary.isCurrentMonth ? (
                  <>
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Projected Month-End
                    </div>
                    <div className="mt-1 text-lg font-extrabold text-amber-700 dark:text-amber-400 font-mono-num">
                      {formatINR(report.summary.projectedMonthSpend || report.summary.totalExpenses)}
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-num text-slate-600 dark:text-slate-400">
                      Day {report.summary.elapsedDays || 1} of {report.summary.daysInMonth || 30}
                    </div>
                  </>
                ) : report.budgetSummary && report.budgetSummary.totalMonthlyBudget > 0 ? (
                  <>
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Monthly Budget Cap
                    </div>
                    <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white font-mono-num">
                      {formatINR(report.budgetSummary.totalMonthlyBudget)}
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono-num text-slate-600 dark:text-slate-400">
                      {report.budgetSummary.cappedCount} capped categories
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Savings Rate
                    </div>
                    <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white font-mono-num">
                      {report.insights?.savingsRate ?? 0}%
                    </div>
                  </>
                )}
              </div>

              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Net Cash Flow</div>
                <div
                  className={`mt-1 text-lg font-extrabold font-mono-num ${
                    report.summary.netSavings >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {report.summary.netSavings >= 0 ? '+' : ''}
                  {formatINR(report.summary.netSavings)}
                </div>
              </div>
            </div>

            {/* Visual Charts (with Interactive Category Drill-Down) */}
            <ReportCharts report={report} onInspectCategory={openCategorySheet} />

            {/* Trip & Event Trackers Breakdown */}
            {report.trackerBreakdown && report.trackerBreakdown.length > 0 && (
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Trip &amp; Event Trackers
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Spending grouped by active and completed trackers in{' '}
                    {report.selectedMonth === 'all' ? 'All Time' : formatMonthLabel(report.selectedMonth)}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {report.trackerBreakdown.map((tr) => (
                    <div
                      key={tr.id}
                      className="p-3 rounded-xl bg-[#ede9df]/60 dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-700/80 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">{tr.name}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {tr.expense_count} items
                          {Math.abs(tr.total_paid_in_period - tr.spent_in_period) > 0.01
                            ? ` • Paid ${formatINR(tr.total_paid_in_period)}`
                            : ''}
                        </div>
                      </div>
                      <span className="font-mono-num font-extrabold text-indigo-700 dark:text-indigo-300 shrink-0">
                        {formatINR(tr.spent_in_period)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Top 5 Highest Expenses in Period */}
            {report.topExpenses && report.topExpenses.length > 0 && (
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-rose-500" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Top Expenses
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Largest single spends in {report.selectedMonth === 'all' ? 'All Time' : formatMonthLabel(report.selectedMonth)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                  {report.topExpenses.map((exp, i) => {
                    const isCard = Boolean(exp.credit_card_id);
                    const accountLabel = isCard
                      ? `${exp.card_name || 'Card'}${exp.card_last4 ? ` ••${exp.card_last4}` : ''}`
                      : exp.bank_name || 'Bank';
                    return (
                      <div key={exp.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-6 h-6 rounded-lg bg-[#e8e3d8] dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono-num text-[11px] font-bold flex items-center justify-center shrink-0">
                            {i + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                              <span className="truncate">{exp.description || exp.category_name}</span>
                              {isCard && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                                  Card
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                              {formatDateShort(exp.expense_date)} • {exp.category_name} • {accountLabel}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-extrabold font-mono-num text-rose-700 dark:text-rose-400 text-sm">
                            -{formatINR(exp.amount)}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                            {exp.tx_code}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Collapsible Backup & Export Tools */}
            <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-xs">
              <button
                type="button"
                onClick={() => setShowBackups((prev) => !prev)}
                className="w-full p-4 sm:px-5 flex items-center justify-between gap-3 text-left hover:bg-[#ede9df]/60 dark:hover:bg-white/[0.02] transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Database className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Data Backups &amp; Export
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      CSV export, JSON backup, or database restore
                    </p>
                  </div>
                </div>
                {showBackups ? (
                  <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                )}
              </button>

              {showBackups && (
                <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-slate-200/80 dark:border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => void downloadAuthorizedFile('/api/reports/transactions-csv', 'transactions.csv')}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl hover:bg-[#e8e3d8] dark:hover:bg-slate-700 transition-colors"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span>Transactions CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadAuthorizedFile('/api/backup/json', 'rupeeledger-backup.json')}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl hover:bg-[#e8e3d8] dark:hover:bg-slate-700 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>JSON Backup</span>
                  </button>
                  <label className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl hover:bg-[#e8e3d8] dark:hover:bg-slate-700 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-400" />
                    <span>{restoring ? 'Restoring...' : 'Restore Backup'}</span>
                    <input
                      type="file"
                      accept=".json,.sqlite,.db"
                      onChange={handleRestoreUpload}
                      disabled={restoring}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>
          </>
        )
      )}

      {/* Category Spends Drill-Down Sheet */}
      {catSheet && (
        <BottomSheetModal
          onClose={() => setCatSheet(null)}
          maxWidthClass="sm:max-w-md"
          maxHeightClass="max-h-[82dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-4"
          ariaLabel={catSheet.name}
        >
          <div className="flex items-start justify-between gap-3 shrink-0">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {catSheet.name}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {report?.selectedMonth === 'all' ? 'All Time' : formatMonthLabel(report?.selectedMonth || '')} •{' '}
                {catSheetItems.length} {catSheetItems.length === 1 ? 'expense' : 'expenses'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCatSheet(null)}
              className="p-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded-lg"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto -mx-1 px-1 overscroll-contain">
            {catSheetLoading && catSheetItems.length === 0 ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading expenses...</span>
              </div>
            ) : catSheetItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No expenses recorded in {catSheet.name} for this period.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                {catSheetItems.map((item) => {
                  const isCard = Boolean(item.credit_card_id);
                  const accountText = isCard
                    ? `${item.card_name || 'Card'}${item.card_last4 ? ` ••${item.card_last4}` : ''}`
                    : item.bank_name || 'Bank';
                  return (
                    <div key={item.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                          <span className="truncate">{item.description || catSheet.name}</span>
                          {isCard && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                              Card
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                          {formatDateShort(item.date)} • {accountText}
                          {item.subcategory ? ` • ${item.subcategory}` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-bold font-mono-num text-rose-700 dark:text-rose-400 text-sm">
                          -{formatINR(item.amount)}
                        </div>
                        <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                          {item.tx_code}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </BottomSheetModal>
      )}
    </div>
  );
};
