import React, { useMemo, useState } from 'react';
import type { MonthlyReportResponse } from '../types';
import { formatINR, formatMonthLabel } from '../lib/format';

interface ReportChartsProps {
  report: MonthlyReportResponse;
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

export const ReportCharts: React.FC<ReportChartsProps> = ({ report }) => {
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);
  const [hoveredSliceIdx, setHoveredSliceIdx] = useState<number | null>(null);

  const trend = report.monthlyTrend;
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

  const allocationBars = useMemo(() => {
    return report.categoryBreakdown
      .filter((c) => c.allocated_in_period > 0 || c.spent_in_period > 0)
      .sort(
        (a, b) =>
          Math.max(b.allocated_in_period, b.spent_in_period) -
          Math.max(a.allocated_in_period, a.spent_in_period)
      )
      .slice(0, 10);
  }, [report.categoryBreakdown]);

  const maxCategoryBar = useMemo(() => {
    const m = allocationBars.reduce(
      (acc, c) => Math.max(acc, c.allocated_in_period, c.spent_in_period),
      0
    );
    return m > 0 ? m : 1;
  }, [allocationBars]);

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
        <div className="lg:col-span-7 bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Monthly Inflows vs. Outflows
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Month-by-month cashflow comparison
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                Income
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />
                Expenses
              </span>
            </div>
          </div>

          {trend.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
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
                        className="stroke-slate-100 dark:stroke-slate-800"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-400 text-[10px] font-mono-num"
                      >
                        {formatCompactINR(val)}
                      </text>
                    </g>
                  );
                })}

                {trend.map((row, idx) => {
                  const groupW = plotW / Math.max(trend.length, 1);
                  const centerX = padL + groupW * idx + groupW / 2;
                  const barW = Math.min(24, Math.max(10, groupW * 0.28));
                  const gap = 3;

                  const incH = (row.income / maxTrendVal) * plotH;
                  const expH = (row.expenses / maxTrendVal) * plotH;
                  const incY = padT + plotH - incH;
                  const expY = padT + plotH - expH;
                  const isHovered = hoveredMonthIdx === idx;
                  const shortMonth = row.month;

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
                      {isHovered && (
                        <rect
                          x={padL + groupW * idx + 2}
                          y={padT}
                          width={Math.max(groupW - 4, 12)}
                          height={plotH}
                          rx={6}
                          className="fill-slate-100/60 dark:fill-slate-800/60"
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
                        className="text-[10px] font-mono-num fill-slate-400"
                      >
                        {shortMonth}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs min-h-[30px]">
                {activeTrendRow ? (
                  <>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatMonthLabel(activeTrendRow.month)}
                    </span>
                    <div className="flex items-center gap-3 font-mono-num text-[11px]">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        In: {formatINR(activeTrendRow.income)}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">
                        Out: {formatINR(activeTrendRow.expenses)}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        Net: {activeTrendRow.net >= 0 ? '+' : ''}{formatINR(activeTrendRow.net)}
                      </span>
                    </div>
                  </>
                ) : (
                  <span className="text-slate-400 text-[11px]">
                    Tap a month to view exact figures.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Expense Donut Chart */}
        <div className="lg:col-span-5 bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Spending Share by Category
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Distribution for {formatMonthLabel(report.selectedMonth)}
            </p>
          </div>

          {totalPeriodSpent <= 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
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
                    className="stroke-slate-100 dark:stroke-slate-800"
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
                  <span className="text-[10px] text-slate-400 truncate max-w-[90px]">
                    {hoveredSliceIdx !== null && donutSegments[hoveredSliceIdx]
                      ? donutSegments[hoveredSliceIdx].name
                      : 'Total Outflow'}
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-mono-num">
                    {hoveredSliceIdx !== null && donutSegments[hoveredSliceIdx]
                      ? formatINR(donutSegments[hoveredSliceIdx].spent_in_period)
                      : formatCompactINR(totalPeriodSpent)}
                  </span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-1">
                {donutSegments.map((seg, idx) => (
                  <button
                    type="button"
                    key={seg.id + seg.name}
                    onMouseEnter={() => setHoveredSliceIdx(idx)}
                    onMouseLeave={() => setHoveredSliceIdx(null)}
                    onClick={() =>
                      setHoveredSliceIdx((prev) => (prev === idx ? null : idx))
                    }
                    className={`w-full min-h-[36px] flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors text-left ${
                      hoveredSliceIdx === idx ? 'bg-slate-100 dark:bg-slate-800/80' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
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
                      <span className="text-slate-500 dark:text-slate-400 w-8 text-right">
                        {Math.round(seg.fraction * 100)}%
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Category Bars & Bank Flows */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Category Allocated vs Spent */}
        <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Category Allocated vs. Spent
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Budget envelope utilization
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                Alloc
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-rose-500" />
                Spent
              </span>
            </div>
          </div>

          <div className="space-y-3">
            {allocationBars.map((c) => {
              const allocPct = Math.round((c.allocated_in_period / maxCategoryBar) * 100);
              const spentPct = Math.round((c.spent_in_period / maxCategoryBar) * 100);
              return (
                <div key={c.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{c.name}</span>
                    <div className="flex items-center gap-2 font-mono-num text-[11px] shrink-0">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {formatINR(c.allocated_in_period)}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">
                        {formatINR(c.spent_in_period)}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${allocPct}%` }}
                      />
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-rose-500 rounded-full"
                        style={{ width: `${spentPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bank Holdings & Flow */}
        <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Account Cashflows & Holdings
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Balances and net activity by bank
            </p>
          </div>

          <div className="space-y-3.5">
            {report.bankBreakdown.map((b) => {
              const balPct = Math.round((b.current_balance / maxBankVal) * 100);
              return (
                <div key={b.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{b.bank_name}</span>
                    <span className="font-mono-num font-bold text-blue-600 dark:text-blue-400">
                      {formatINR(b.current_balance)}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full"
                      style={{ width: `${balPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-400 font-mono-num">
                    <span className="text-emerald-600 dark:text-emerald-400">+{formatINR(b.inflow_in_period)}</span>
                    <span className="text-rose-600 dark:text-rose-400">-{formatINR(b.outflow_in_period)}</span>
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
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Spend by Payment Mode
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Bank/UPI/Cash vs. Credit Cards
                  </p>
                </div>

                <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#e2e8f0] dark:bg-slate-800">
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
              <div className="bg-[#f8fafc] dark:bg-[#111827] border border-slate-300/80 dark:border-white/[0.08] rounded-2xl p-5 shadow-xs space-y-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Credit Card Spend & Repayments
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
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
                          <span className="font-mono-num font-bold text-indigo-600 dark:text-indigo-400">
                            Due: {formatINR(c.current_outstanding)}
                          </span>
                        </div>
                        <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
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
                        <div className="flex justify-between text-[10px] text-slate-400 font-mono-num">
                          <span className="text-rose-600 dark:text-rose-400">
                            Spent: {formatINR(c.spent_in_period)}
                          </span>
                          <span className="text-emerald-600 dark:text-emerald-400">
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
