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
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import type { MonthlyReportResponse } from '../types';
import {
  apiFetch,
  downloadAuthorizedFile,
  formatINR,
  formatMonthLabel,
  getAuthToken,
} from '../lib/format';
import {
  getCachedReport,
  invalidateDataCaches,
  setCachedReport,
} from '../lib/cache';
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
  const skipNextFetchRef = useRef<string | null>(null);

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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Monthly Reports & Analytics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Insights, spending breakdowns, and database backup tools
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="report-month-select" className="text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0">
            Period:
          </label>
          <AppSelect
            id="report-month-select"
            title="Report Period"
            value={selectedMonth}
            onChange={(val) => setSelectedMonth(val)}
            className="min-w-[165px]"
            options={[
              { value: 'all', label: 'All Time (Cumulative)' },
              ...(report?.availableMonths.map((m) => ({
                value: m,
                label: formatMonthLabel(m),
              })) || []),
            ]}
          />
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
            {/* Insights Banner */}
            {report.insights && (
              <div className="bg-gradient-to-r from-blue-50/80 via-indigo-50/80 to-slate-50/80 dark:from-slate-900 dark:via-indigo-950/40 dark:to-slate-900 border border-blue-200/80 dark:border-indigo-800/60 rounded-2xl p-5 shadow-xs space-y-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
                    <Sparkles className="w-4 h-4 text-amber-300" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Financial Health & Insights
                  </h3>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                  {report.insights.summaryText}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="bg-[#f8fafc] dark:bg-slate-800/80 border border-slate-300/80 dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                        Vs Prev Month ({report.insights.prevMonth})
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

                  <div className="bg-[#f8fafc] dark:bg-slate-800/80 border border-slate-300/80 dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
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

                  <div className="bg-[#f8fafc] dark:bg-slate-800/80 border border-slate-300/80 dark:border-slate-700 rounded-xl p-3 flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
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
              </div>
            )}

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Total Income</div>
                <div className="mt-1 text-lg font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num">
                  {formatINR(report.summary.totalIncome)}
                </div>
              </div>
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Total Expenses</div>
                <div className="mt-1 text-lg font-extrabold text-rose-700 dark:text-rose-400 font-mono-num">
                  {formatINR(report.summary.totalExpenses)}
                </div>
              </div>
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Allocated to Envelopes</div>
                <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white font-mono-num">
                  {formatINR(report.summary.totalAllocated)}
                </div>
              </div>
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-4">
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

            {/* Visual Charts */}
            <ReportCharts report={report} />

            {/* Backup & Export Actions */}
            <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Data Backups & Export
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Safeguard your financial records by downloading backups or restoring existing archives.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void downloadAuthorizedFile('/api/reports/transactions-csv', 'transactions.csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-300 bg-[#edf2f7] dark:bg-slate-800 border border-slate-300/80 dark:border-slate-700 rounded-xl hover:bg-[#e2e8f0]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-500" />
                  <span>Download Transactions CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => void downloadAuthorizedFile('/api/backup/json', 'rupeeledger-backup.json')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-300 bg-[#edf2f7] dark:bg-slate-800 border border-slate-300/80 dark:border-slate-700 rounded-xl hover:bg-[#e2e8f0]"
                >
                  <Download className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                  <span>Download JSON Backup</span>
                </button>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-300 bg-[#edf2f7] dark:bg-slate-800 border border-slate-300/80 dark:border-slate-700 rounded-xl hover:bg-[#e2e8f0] cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{restoring ? 'Restoring...' : 'Restore Backup File'}</span>
                  <input
                    type="file"
                    accept=".json,.sqlite,.db"
                    onChange={handleRestoreUpload}
                    disabled={restoring}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
