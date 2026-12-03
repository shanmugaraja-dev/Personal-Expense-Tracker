import React, { useMemo, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { MonthlyReportResponse } from '../types';
import { formatINR, formatMonthLabel } from '../lib/format';

interface ReportChartsProps {
  report: MonthlyReportResponse;
  onInspectCategory?: (catId: number, catName: string) => void;
}

const DONUT_COLORS = [
  '#f43f5e',
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#6366f1',
  '#8b5cf6',
  '#64748b',
];

function formatCompactINR(val: number): string {
  if (val >= 10000000) return `₹${(val / 10000000).toFixed(1)}Cr`;
  if (val >= 100000) return `₹${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `₹${(val / 1000).toFixed(0)}K`;
  return `₹${Math.round(val)}`;
}

function formatShortMonthAxis(ym: string, index: number): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [yy, mm] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(yy, mm - 1, 1));
  const mon = d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
  if (index === 0 || mm === 1) {
    return `${mon} '${String(yy).slice(2)}`;
  }
  return mon;
}

export const ReportCharts: React.FC<ReportChartsProps> = ({ report, onInspectCategory }) => {
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);
  const [hoveredSliceIdx, setHoveredSliceIdx] = useState<number | null>(null);
  const [trendRange, setTrendRange] = useState<'6m' | '12m' | 'all'>('6m');

  const trend = useMemo(() => {
    const all = report.monthlyTrend || [];
    if (trendRange === '6m') return all.slice(-6);
    if (trendRange === '12m') return all.slice(-12);
    return all;
  }, [report.monthlyTrend, trendRange]);

  const maxTrendVal = useMemo(() => {
    const m = trend.reduce((acc, row) => Math.max(acc, row.income, row.expenses), 0);
    return m > 0 ? m * 1.15 : 10000;
  }, [trend]);

  const spendingCategories = useMemo(() => {
    const filtered = report.categoryBreakdown
      .filter((c) => c.spent_in_period > 0)
      .sort((a, b) => b.spent_in_period - a.spent_in_period);

    if (filtered.length <= 6) return filtered;
    const top = filtered.slice(0, 6);
    const otherSum = filtered.slice(6).reduce((s, c) => s + c.spent_in_period, 0);
    return [
      ...top,
      {
        id: -1,
        name: 'Other Categories',
        allocated_in_period: 0,
        spent_in_period: otherSum,
        cumulative_remaining: 0,
      },
    ];
  }, [report.categoryBreakdown]);

  const totalPeriodSpent = useMemo(
    () => spendingCategories.reduce((s, c) => s + c.spent_in_period, 0),
    [spendingCategories]
  );

  const budgetBars = useMemo(() => {
    const withBudget = report.categoryBreakdown.filter(
      (c) => (c.monthly_budget || 0) > 0 || c.spent_in_period > 0
    );
    return withBudget
      .slice()
      .sort((a, b) => {
        const aPct = (a.monthly_budget || 0) > 0 ? a.spent_in_period / (a.monthly_budget || 1) : 0;
        const bPct = (b.monthly_budget || 0) > 0 ? b.spent_in_period / (b.monthly_budget || 1) : 0;
        if (Math.abs(bPct - aPct) > 0.01) return bPct - aPct;
        return b.spent_in_period - a.spent_in_period;
      })
      .slice(0, 8);
  }, [report.categoryBreakdown]);

  const maxBankVal = useMemo(() => {
    const m = report.bankBreakdown.reduce(
      (acc, b) => Math.max(acc, b.current_balance, b.inflow_in_period, b.outflow_in_period),
      0
    );
    return m > 0 ? m : 1;
  }, [report.bankBreakdown]);

  const chartW = 640;
  const chartH = 260;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 36;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const donutSize = 184;
  const donutR = 66;
  const donutStroke = 24;
  const circumference = 2 * Math.PI * donutR;

  const donutSegments = useMemo(() => {
    if (totalPeriodSpent <= 0) return [];
    let offset = 0;
    return spendingCategories.map((c, idx) => {
      const fraction = c.spent_in_period / totalPeriodSpent;
      const len = fraction * circumference;
      const seg = {
        ...c,
        fraction,
        len,
        offset,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      };
      offset += len;
      return seg;
    });
  }, [spendingCategories, totalPeriodSpent, circumference]);

  const activeTrendRow =
    hoveredMonthIdx !== null ? trend[hoveredMonthIdx] ?? null : null;

  return (
    <section className="space-y-5">
      {/* Row 1: Bar Chart & Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Income vs Expenses Bar Chart */}
        <div className="lg:col-span-7 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2.5 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Monthly Inflows vs. Outflows
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Month-by-month cashflow comparison
              </p>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex items-center gap-2.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                  In
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />
                  Out
                </span>
              </div>
              {report.monthlyTrend.length > 6 && (
                <div className="flex items-center p-0.5 bg-[#e4dfd3] dark:bg-slate-800 rounded-lg text-[10px] font-bold">
                  {(['6m', '12m', 'all'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setTrendRange(r);
                        setHoveredMonthIdx(null);
                      }}
                      className={`px-2 py-0.5 rounded-md uppercase transition-all ${
                        trendRange === r
                          ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {trend.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 bg-[#ede9df] dark:bg-slate-800/40 rounded-xl border border-dashed border-[#d9d2c5] dark:border-slate-800">
              No trend records available yet.
            </div>
          ) : (
            <div className="relative">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="w-full h-auto overflow-visible"
                role="img"
              >
                {yTicks.map((t) => {
                  const y = padT + plotH * (1 - t);
                  const val = maxTrendVal * t;
                  return (
                    <g key={t}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        className="stroke-slate-200/90 dark:stroke-slate-800"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-num"
                      >
                        {formatCompactINR(val)}
                      </text>
                    </g>
                  );
                })}

                {trend.map((row, idx) => {
                  const groupW = plotW / Math.max(trend.length, 1);
                  const centerX = padL + groupW * idx + groupW / 2;
                  const barW = Math.min(26, Math.max(10, groupW * 0.28));
                  const gap = 3;

                  const incH = (row.income / maxTrendVal) * plotH;
                  const expH = (row.expenses / maxTrendVal) * plotH;
                  const incY = padT + plotH - incH;
                  const expY = padT + plotH - expH;
                  const isHovered = hoveredMonthIdx === idx;
                  const shortMonth = formatShortMonthAxis(row.month, idx);

                  return (
                    <g
                      key={row.month}
                      onMouseEnter={() => setHoveredMonthIdx(idx)}
                      onMouseLeave={() => setHoveredMonthIdx(null)}
                      onClick={() =>
                        setHoveredMonthIdx((prev) => (prev === idx ? null : idx))
                      }
                      className="cursor-pointer"
                    >
                      <rect
                        x={padL + groupW * idx}
                        y={padT}
                        width={groupW}
                        height={plotH + padB}
                        fill="transparent"
                      />
                      {isHovered && (
                        <rect
                          x={padL + groupW * idx + 2}
                          y={padT}
                          width={Math.max(groupW - 4, 12)}
                          height={plotH}
                          rx={6}
                          className="fill-slate-200/70 dark:fill-slate-800/60"
                        />
                      )}

                      <rect
                        x={centerX - barW - gap / 2}
                        y={incY}
                        width={barW}
                        height={Math.max(incH, row.income > 0 ? 2 : 0)}
                        rx={3}
                        className="fill-emerald-500"
                      />

                      <rect
                        x={centerX + gap / 2}
                        y={expY}
                        width={barW}
                        height={Math.max(expH, row.expenses > 0 ? 2 : 0)}
                        rx={3}
                        className="fill-rose-500"
                      />

                      <text
                        x={centerX}
                        y={chartH - 12}
                        textAnchor="middle"
                        className={`text-[10px] font-mono-num ${
                          isHovered
                            ? 'fill-slate-900 dark:fill-white font-bold'
                            : 'fill-slate-600 dark:fill-slate-400'
                        }`}
                      >
                        {shortMonth}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs min-h-[30px]">
                {activeTrendRow ? (
                  <>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatMonthLabel(activeTrendRow.month)}
                    </span>
                    <div className="flex items-center gap-3 font-mono-num text-[11px]">
                      <span className="text-emerald-700 dark:text-emerald-400">
                        In: {formatINR(activeTrendRow.income)}
                      </span>
                      <span className="text-rose-700 dark:text-rose-400">
                        Out: {formatINR(activeTrendRow.expenses)}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        Net: {activeTrendRow.net >= 0 ? '+' : ''}{formatINR(activeTrendRow.net)}
                      </span>
                    </div>
                  </>
                ) : (
                  <span className="text-slate-600 dark:text-slate-400 text-[11px]">
                    Tap a bar group to inspect exact In, Out &amp; Net.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Expense Donut Chart */}
        <div className="lg:col-span-5 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Spending Share by Category
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Distribution for {report.selectedMonth === 'all' ? 'All Time' : formatMonthLabel(report.selectedMonth)}
            </p>
          </div>

          {totalPeriodSpent <= 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 bg-[#ede9df] dark:bg-slate-800/40 rounded-xl border border-dashed border-[#d9d2c5] dark:border-slate-800">
              No spending logged in this period.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-5 my-auto">
              <div className="relative shrink-0">
                <svg
                  width={donutSize}
                  height={donutSize}
                  viewBox={`0 0 ${donutSize} ${donutSize}`}
                >
                  <circle
                    cx={donutSize / 2}
                    cy={donutSize / 2}
                    r={donutR}
                    fill="none"
                    className="stroke-slate-200 dark:stroke-slate-800"
                    strokeWidth={donutStroke}
                  />
                  <g transform={`rotate(-90 ${donutSize / 2} ${donutSize / 2})`}>
                    {donutSegments.map((seg, idx) => (
                      <circle
                        key={seg.id + seg.name}
                        cx={donutSize / 2}
                        cy={donutSize / 2}
                        r={donutR}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={hoveredSliceIdx === idx ? donutStroke + 3 : donutStroke}
                        strokeDasharray={`${seg.len} ${circumference}`}
                        strokeDashoffset={-seg.offset}
                        onMouseEnter={() => setHoveredSliceIdx(idx)}
                        onMouseLeave={() => setHoveredSliceIdx(null)}
                        onClick={() =>
                          setHoveredSliceIdx((prev) => (prev === idx ? null : idx))
                        }
                        className="cursor-pointer transition-all duration-150"
                      />
                    ))}
                  </g>
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-2">
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 truncate max-w-[92px]">
                    {hoveredSliceIdx !== null && donutSegments[hoveredSliceIdx]
                      ? donutSegments[hoveredSliceIdx].name
                      : 'Total Outflow'}
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-mono-num">
                    {hoveredSliceIdx !== null && donutSegments[hoveredSliceIdx]
                      ? formatINR(donutSegments[hoveredSliceIdx].spent_in_period)
                      : formatCompactINR(totalPeriodSpent)}
                  </span>
                  {hoveredSliceIdx !== null && donutSegments[hoveredSliceIdx] && (
                    <span className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 font-mono-num">
                      {Math.round(donutSegments[hoveredSliceIdx].fraction * 100)}%
                    </span>
                  )}
                </div>
              </div>

              <div className="flex-1 w-full space-y-1">
                {donutSegments.map((seg, idx) => (
                  <button
                    type="button"
                    key={seg.id + seg.name}
                    onMouseEnter={() => setHoveredSliceIdx(idx)}
                    onMouseLeave={() => setHoveredSliceIdx(null)}
                    onClick={() => {
                      if (seg.id > 0 && onInspectCategory) {
                        onInspectCategory(seg.id, seg.name);
                      } else {
                        setHoveredSliceIdx((prev) => (prev === idx ? null : idx));
                      }
                    }}
                    className={`w-full min-h-[36px] flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors text-left ${
                      hoveredSliceIdx === idx ? 'bg-[#e8e3d8] dark:bg-slate-800/80' : 'hover:bg-[#ede9df] dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: seg.color }}
                      />
                      <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                        {seg.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono-num shrink-0 text-[11px]">
                      <span className="text-slate-900 dark:text-white font-semibold">
                        {formatINR(seg.spent_in_period)}
                      </span>
                      <span className="text-slate-600 dark:text-slate-400 w-8 text-right">
                        {Math.round(seg.fraction * 100)}%
                      </span>
                      {seg.id > 0 && onInspectCategory && (
                        <ArrowUpRight className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Category Budgets vs. Spent & Bank Flows */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Category Monthly Budget vs Spent */}
        <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Category Budgets vs. Spent
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {report.budgetSummary && report.budgetSummary.cappedCount > 0
                  ? `${report.budgetSummary.onTrackCount} on track • ${report.budgetSummary.nearLimitCount} near limit • ${report.budgetSummary.overBudgetCount} over cap`
                  : 'Period spend by category (set caps in Vault → Budgets)'}
              </p>
            </div>
          </div>

          {budgetBars.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No category spending or budgets set for this period.
            </div>
          ) : (
            <div className="space-y-3">
              {budgetBars.map((c) => {
                const cap = c.monthly_budget || 0;
                const spent = c.spent_in_period || 0;
                const pct = cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
                const rawPct = cap > 0 ? Math.round((spent / cap) * 100) : 0;
                const isOver = cap > 0 && spent > cap;
                const isNear = !isOver && cap > 0 && rawPct >= 80;

                return (
                  <button
                    type="button"
                    key={c.id}
                    onClick={() => onInspectCategory?.(c.id, c.name)}
                    className={`w-full text-left space-y-1.5 p-2 -mx-2 rounded-xl transition-colors ${
                      onInspectCategory ? 'hover:bg-[#ede9df] dark:hover:bg-white/[0.03] cursor-pointer' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {c.name}
                      </span>
                      <div className="flex items-center gap-1.5 font-mono-num text-[11px] shrink-0">
                        <span
                          className={`font-bold ${
                            isOver
                              ? 'text-rose-700 dark:text-rose-400'
                              : isNear
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {formatINR(spent)}
                        </span>
                        {cap > 0 && (
                          <span className="text-slate-600 dark:text-slate-400">
                            / {formatINR(cap)} ({rawPct}%)
                          </span>
                        )}
                      </div>
                    </div>
                    {cap > 0 ? (
                      <div className="h-2 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isOver ? 'bg-rose-500' : isNear ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    ) : (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        No monthly cap set
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bank Holdings & Flow */}
        <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Account Cashflows & Holdings
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Balances, inflows, expenses &amp; card bill payments
            </p>
          </div>

          <div className="space-y-3.5">
            {report.bankBreakdown.map((b) => {
              const balPct = Math.round((b.current_balance / maxBankVal) * 100);
              const billPaid = b.card_bill_paid_in_period || 0;
              return (
                <div key={b.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{b.bank_name}</span>
                    <span className="font-mono-num font-bold text-blue-700 dark:text-blue-400">
                      {formatINR(b.current_balance)}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 dark:bg-blue-500 rounded-full"
                      style={{ width: `${balPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between items-center text-[10px] text-slate-600 dark:text-slate-400 font-mono-num">
                    <span className="text-emerald-700 dark:text-emerald-400">+{formatINR(b.inflow_in_period)}</span>
                    <span className="text-rose-700 dark:text-rose-400">
                      -{formatINR(b.outflow_in_period)}
                      {billPaid > 0 ? ` (incl. ${formatINR(billPaid)} bills)` : ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 3: Credit Card & Payment Mode Breakdown */}
      {((report.creditCardBreakdown && report.creditCardBreakdown.length > 0) ||
        (report.paymentModeBreakdown &&
          report.paymentModeBreakdown.bankAndCash + report.paymentModeBreakdown.creditCard > 0)) && (() => {
        const pm = report.paymentModeBreakdown;
        const totalPm = pm ? pm.bankAndCash + pm.creditCard : 0;
        const ccPct = totalPm > 0 ? Math.round((pm!.creditCard / totalPm) * 100) : 0;
        const bankPct = totalPm > 0 ? 100 - ccPct : 0;
        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {pm && totalPm > 0 && (
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Spend by Payment Mode
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Bank/UPI/Cash vs. Credit Cards
                  </p>
                </div>

                <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#e8e3d8] dark:bg-slate-800">
                  <div
                    className="h-full bg-blue-600 dark:bg-blue-500 transition-all"
                    style={{ width: `${bankPct}%` }}
                  />
                  <div
                    className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all"
                    style={{ width: `${ccPct}%` }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-blue-100/70 dark:bg-blue-950/30 border border-blue-300/65 dark:border-blue-800/40">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-400">
                      Bank & Cash ({bankPct}%)
                    </div>
                    <div className="mt-1 text-base font-extrabold text-blue-700 dark:text-blue-400 font-mono-num">
                      {formatINR(pm.bankAndCash)}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono-num">
                      {pm.bankCount} transactions
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-indigo-100/70 dark:bg-indigo-950/30 border border-indigo-300/65 dark:border-indigo-800/40">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-400">
                      Credit Cards ({ccPct}%)
                    </div>
                    <div className="mt-1 text-base font-extrabold text-indigo-700 dark:text-indigo-400 font-mono-num">
                      {formatINR(pm.creditCard)}
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono-num">
                      {pm.cardCount} transactions
                    </div>
                  </div>
                </div>
              </div>
            )}

            {report.creditCardBreakdown && report.creditCardBreakdown.length > 0 && (
              <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Credit Card Spend & Repayments
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Period usage, bill payments, and active outstanding
                  </p>
                </div>

                <div className="space-y-3">
                  {report.creditCardBreakdown.map((c) => {
                    const utilPct =
                      c.credit_limit > 0
                        ? Math.min(100, Math.round((c.current_outstanding / c.credit_limit) * 100))
                        : 0;
                    return (
                      <div key={c.id} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {c.card_name}
                            {c.last4 ? ` ••${c.last4}` : ''}
                          </span>
                          <span className="font-mono-num font-bold text-indigo-700 dark:text-indigo-400">
                            Due: {formatINR(c.current_outstanding)}
                          </span>
                        </div>
                        <div className="h-2 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              utilPct >= 70
                                ? 'bg-rose-500'
                                : utilPct >= 30
                                ? 'bg-amber-500'
                                : 'bg-indigo-500'
                            }`}
                            style={{ width: `${utilPct}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-600 dark:text-slate-400 font-mono-num">
                          <span className="text-rose-700 dark:text-rose-400">
                            Spent: {formatINR(c.spent_in_period)}
                          </span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Paid: {formatINR(c.paid_in_period)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </section>
  );
};
