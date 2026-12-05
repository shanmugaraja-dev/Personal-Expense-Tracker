import React, { useEffect, useMemo, useState } from 'react';
import { Users, Plus, Trash2, ArrowUpRight, ArrowDownLeft, Calculator } from 'lucide-react';
import type { ExpenseSplitInput, SplitMode } from '../types';
import { formatINR, roundMoney } from '../lib/format';

interface SplitExpenseBuilderProps {
  totalAmount: number;
  splitMode: SplitMode;
  splits: ExpenseSplitInput[];
  contacts: string[];
  hasSettledSplits?: boolean;
  onChange: (next: {
    splitMode: SplitMode;
    personalAmount: number;
    splits: ExpenseSplitInput[];
  }) => void;
  onApplyShareAmount?: (shareAmount: number) => void;
}

function buildEqualSplits(
  totalAmount: number,
  totalPeople: number,
  existingNames: string[]
): { personalAmount: number; splits: ExpenseSplitInput[] } {
  const safePeople = Math.max(2, Math.min(20, Math.floor(totalPeople || 2)));
  const totalPaise = Math.round(Math.max(0, totalAmount) * 100);
  const basePaise = Math.floor(totalPaise / safePeople);
  const remPaise = totalPaise - basePaise * safePeople;

  // Give remainder paise to personal share so friends get clean rounded shares first
  const personalAmount = roundMoney((basePaise + remPaise) / 100);
  const friendShare = roundMoney(basePaise / 100);

  const friendsCount = safePeople - 1;
  const splits: ExpenseSplitInput[] = [];
  for (let i = 0; i < friendsCount; i++) {
    splits.push({
      person_name: existingNames[i]?.trim() || `Friend ${i + 1}`,
      split_amount: friendShare,
    });
  }
  return { personalAmount, splits };
}

export const SplitExpenseBuilder: React.FC<SplitExpenseBuilderProps> = ({
  totalAmount,
  splitMode,
  splits,
  contacts,
  hasSettledSplits = false,
  onChange,
  onApplyShareAmount,
}) => {
  const [expanded, setExpanded] = useState<boolean>(splitMode !== 'NONE');
  const [subStyle, setSubStyle] = useState<'equal' | 'custom'>('equal');
  const [peopleCount, setPeopleCount] = useState<number>(() =>
    splitMode === 'SPLIT' && splits.length > 0 ? splits.length + 1 : 2
  );
  const [billHelperTotal, setBillHelperTotal] = useState('');
  const [billHelperPeople, setBillHelperPeople] = useState('2');

  useEffect(() => {
    if (!expanded || hasSettledSplits) return;
    const roundedTotal = roundMoney(totalAmount);

    if (splitMode === 'SPLIT' && subStyle === 'equal') {
      const eq = buildEqualSplits(
        roundedTotal,
        peopleCount,
        splits.map((s) => s.person_name)
      );
      const changed =
        eq.splits.length !== splits.length ||
        eq.splits.some((s, i) => Math.abs((splits[i]?.split_amount || 0) - s.split_amount) > 0.009);
      if (changed) {
        onChange({
          splitMode: 'SPLIT',
          personalAmount: eq.personalAmount,
          splits: eq.splits,
        });
      }
    } else if (splitMode === 'FOR_OTHERS' && splits.length === 1) {
      if (Math.abs((splits[0]?.split_amount || 0) - roundedTotal) > 0.009) {
        onChange({
          splitMode: 'FOR_OTHERS',
          personalAmount: 0,
          splits: [{ ...splits[0], split_amount: roundedTotal }],
        });
      }
    } else if (splitMode === 'FRIEND_PAID' && splits.length === 1) {
      if (Math.abs((splits[0]?.split_amount || 0) - roundedTotal) > 0.009) {
        onChange({
          splitMode: 'FRIEND_PAID',
          personalAmount: roundedTotal,
          splits: [{ ...splits[0], split_amount: roundedTotal }],
        });
      }
    }
  }, [totalAmount, expanded, hasSettledSplits, splitMode, subStyle, peopleCount]);

  const splitsTotal = useMemo(
    () => roundMoney(splits.reduce((sum, s) => sum + (Number(s.split_amount) || 0), 0)),
    [splits]
  );

  const personalShare = useMemo(() => {
    if (splitMode === 'NONE' || splitMode === 'FRIEND_PAID') return roundMoney(totalAmount);
    if (splitMode === 'FOR_OTHERS') return 0;
    return roundMoney(Math.max(0, totalAmount - splitsTotal));
  }, [splitMode, totalAmount, splitsTotal]);

  const handleToggleOpen = () => {
    if (hasSettledSplits) return;
    if (expanded) {
      setExpanded(false);
      onChange({
        splitMode: 'NONE',
        personalAmount: roundMoney(totalAmount),
        splits: [],
      });
    } else {
      setExpanded(true);
      setSubStyle('equal');
      const eq = buildEqualSplits(
        totalAmount,
        peopleCount,
        splits.map((s) => s.person_name)
      );
      onChange({
        splitMode: 'SPLIT',
        personalAmount: eq.personalAmount,
        splits: eq.splits,
      });
    }
  };

  const selectMode = (mode: 'equal' | 'custom' | 'for_others' | 'friend_paid') => {
    if (hasSettledSplits) return;
    if (mode === 'equal') {
      setSubStyle('equal');
      const eq = buildEqualSplits(
        totalAmount,
        peopleCount,
        splits.map((s) => s.person_name)
      );
      onChange({
        splitMode: 'SPLIT',
        personalAmount: eq.personalAmount,
        splits: eq.splits,
      });
    } else if (mode === 'custom') {
      setSubStyle('custom');
      const currentSplits =
        splits.length > 0 && splitMode !== 'FRIEND_PAID'
          ? splits
          : [{ person_name: contacts[0] || 'Friend 1', split_amount: roundMoney(totalAmount / 2) }];
      const sum = roundMoney(currentSplits.reduce((s, r) => s + (r.split_amount || 0), 0));
      onChange({
        splitMode: 'SPLIT',
        personalAmount: roundMoney(Math.max(0, totalAmount - sum)),
        splits: currentSplits,
      });
    } else if (mode === 'for_others') {
      const friendName = splits[0]?.person_name || contacts[0] || 'Friend 1';
      onChange({
        splitMode: 'FOR_OTHERS',
        personalAmount: 0,
        splits: [{ person_name: friendName, split_amount: roundMoney(totalAmount) }],
      });
    } else {
      const payerName = splits[0]?.person_name || contacts[0] || 'Friend';
      onChange({
        splitMode: 'FRIEND_PAID',
        personalAmount: roundMoney(totalAmount),
        splits: [{ person_name: payerName, split_amount: roundMoney(totalAmount) }],
      });
    }
  };

  const handlePeopleStep = (nextPeople: number) => {
    if (hasSettledSplits) return;
    const clamped = Math.max(2, Math.min(20, nextPeople));
    setPeopleCount(clamped);
    const eq = buildEqualSplits(
      totalAmount,
      clamped,
      splits.map((s) => s.person_name)
    );
    onChange({
      splitMode: 'SPLIT',
      personalAmount: eq.personalAmount,
      splits: eq.splits,
    });
  };

  const updateSplitRow = (idx: number, patch: Partial<ExpenseSplitInput>) => {
    if (hasSettledSplits) return;
    const nextSplits = splits.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    const sum = roundMoney(nextSplits.reduce((s, r) => s + (Number(r.split_amount) || 0), 0));
    if (splitMode === 'FRIEND_PAID') {
      onChange({
        splitMode: 'FRIEND_PAID',
        personalAmount: roundMoney(totalAmount),
        splits: [{ ...nextSplits[0], split_amount: roundMoney(totalAmount) }],
      });
    } else if (splitMode === 'FOR_OTHERS') {
      onChange({
        splitMode: 'FOR_OTHERS',
        personalAmount: 0,
        splits: nextSplits,
      });
    } else {
      onChange({
        splitMode: 'SPLIT',
        personalAmount: roundMoney(Math.max(0, totalAmount - sum)),
        splits: nextSplits,
      });
    }
  };

  const addSplitRow = () => {
    if (hasSettledSplits) return;
    const nextSplits = [
      ...splits,
      { person_name: `Friend ${splits.length + 1}`, split_amount: 0 },
    ];
    const sum = roundMoney(nextSplits.reduce((s, r) => s + (Number(r.split_amount) || 0), 0));
    onChange({
      splitMode,
      personalAmount: splitMode === 'FOR_OTHERS' ? 0 : roundMoney(Math.max(0, totalAmount - sum)),
      splits: nextSplits,
    });
  };

  const removeSplitRow = (idx: number) => {
    if (hasSettledSplits || splits.length <= 1) return;
    const nextSplits = splits.filter((_, i) => i !== idx);
    const sum = roundMoney(nextSplits.reduce((s, r) => s + (Number(r.split_amount) || 0), 0));
    onChange({
      splitMode,
      personalAmount: splitMode === 'FOR_OTHERS' ? 0 : roundMoney(Math.max(0, totalAmount - sum)),
      splits: nextSplits,
    });
  };

  const activePill: 'equal' | 'custom' | 'for_others' | 'friend_paid' =
    splitMode === 'FRIEND_PAID'
      ? 'friend_paid'
      : splitMode === 'FOR_OTHERS'
      ? 'for_others'
      : subStyle;

  return (
    <div className="rounded-2xl border border-[#d9d2c5] dark:border-slate-700/80 bg-[#ede9df]/60 dark:bg-slate-800/40 overflow-hidden">
      <div className="px-3 py-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleToggleOpen}
          disabled={hasSettledSplits}
          className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200 disabled:opacity-60 text-left flex-1"
        >
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              expanded
                ? 'bg-indigo-600 text-white'
                : 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate">Split / Paid for Others</div>
            <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400 truncate">
              {hasSettledSplits
                ? 'Settlements recorded — reverse them before changing splits'
                : expanded
                ? splitMode === 'FRIEND_PAID'
                  ? `You owe ${splits[0]?.person_name || 'friend'} ${formatINR(totalAmount)}`
                  : `Your share: ${formatINR(personalShare)} • Owed: ${formatINR(splitsTotal)}`
                : 'Share a bill, pay for a friend, or log what a friend paid'}
            </div>
          </div>
        </button>

        {!hasSettledSplits && (
          <button
            type="button"
            onClick={handleToggleOpen}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
              expanded
                ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
            }`}
          >
            {expanded ? 'Off' : 'Enable'}
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-3 pb-3 pt-1 space-y-3 border-t border-[#d9d2c5]/70 dark:border-slate-700/70">
          {/* 4-Mode Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#e4dfd3] dark:bg-slate-800 rounded-xl text-[11px] font-semibold">
            <button
              type="button"
              disabled={hasSettledSplits}
              onClick={() => selectMode('equal')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                activePill === 'equal'
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Equal Split
            </button>
            <button
              type="button"
              disabled={hasSettledSplits}
              onClick={() => selectMode('custom')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                activePill === 'custom'
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Custom
            </button>
            <button
              type="button"
              disabled={hasSettledSplits}
              onClick={() => selectMode('for_others')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                activePill === 'for_others'
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              100% Others
            </button>
            <button
              type="button"
              disabled={hasSettledSplits}
              onClick={() => selectMode('friend_paid')}
              className={`py-1.5 px-2 rounded-lg transition-all ${
                activePill === 'friend_paid'
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-amber-700 dark:text-amber-300 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Friend Paid
            </button>
          </div>

          {/* Equal Split Controls */}
          {activePill === 'equal' && (
            <div className="flex items-center justify-between gap-2 bg-[#fcfbf8] dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-[#d9d2c5]/80 dark:border-slate-700/70">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Total People (incl. you)
              </span>
              <div className="flex items-center gap-1.5">
                {[2, 3, 4].map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={hasSettledSplits}
                    onClick={() => handlePeopleStep(n)}
                    className={`w-7 h-7 rounded-lg text-xs font-bold transition-all ${
                      peopleCount === n
                        ? 'bg-indigo-600 text-white'
                        : 'bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={hasSettledSplits || peopleCount <= 2}
                  onClick={() => handlePeopleStep(peopleCount - 1)}
                  className="w-7 h-7 rounded-lg bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold disabled:opacity-40"
                >
                  -
                </button>
                <span className="w-6 text-center text-xs font-mono-num font-bold text-slate-900 dark:text-white">
                  {peopleCount}
                </span>
                <button
                  type="button"
                  disabled={hasSettledSplits}
                  onClick={() => handlePeopleStep(peopleCount + 1)}
                  className="w-7 h-7 rounded-lg bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold"
                >
                  +
                </button>
              </div>
            </div>
          )}

          {/* Friend Paid Helper (Compute My Share from Full Bill) */}
          {activePill === 'friend_paid' && onApplyShareAmount && (
            <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <Calculator className="w-3.5 h-3.5 shrink-0" />
                <span>Quick bill divider (optional — sets your share above)</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Total bill ₹"
                  value={billHelperTotal}
                  onChange={(e) => setBillHelperTotal(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-white outline-none"
                />
                <span className="text-xs text-slate-500">÷</span>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={billHelperPeople}
                  onChange={(e) => setBillHelperPeople(e.target.value)}
                  className="w-14 px-2 py-1.5 text-xs font-mono-num text-center bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg text-slate-900 dark:text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const tot = Number(billHelperTotal);
                    const ppl = Math.max(1, Number(billHelperPeople) || 1);
                    if (Number.isFinite(tot) && tot > 0) {
                      const share = roundMoney(tot / ppl);
                      onApplyShareAmount(share);
                      onChange({
                        splitMode: 'FRIEND_PAID',
                        personalAmount: share,
                        splits: [{ person_name: splits[0]?.person_name || 'Friend', split_amount: share }],
                      });
                    }
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-amber-600 text-white rounded-lg shrink-0"
                >
                  Apply
                </button>
              </div>
            </div>
          )}

          {/* Recent Contact Quick Chips */}
          {contacts.length > 0 && !hasSettledSplits && (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                Recent:
              </span>
              {contacts.slice(0, 8).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    if (activePill === 'friend_paid' || splits.length === 1) {
                      updateSplitRow(0, { person_name: c });
                    } else {
                      const defaultIdx = splits.findIndex((s) => /^Friend \d+$/i.test(s.person_name));
                      if (defaultIdx >= 0) {
                        updateSplitRow(defaultIdx, { person_name: c });
                      } else if (!splits.some((s) => s.person_name.toLowerCase() === c.toLowerCase())) {
                        updateSplitRow(splits.length - 1, { person_name: c });
                      }
                    }
                  }}
                  className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-400 shrink-0"
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          {/* Split People Rows */}
          <div className="space-y-1.5">
            {splits.map((sp, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  disabled={hasSettledSplits}
                  placeholder={activePill === 'friend_paid' ? 'Friend who paid (e.g. Rahul)' : 'Friend name'}
                  value={sp.person_name}
                  onChange={(e) => updateSplitRow(idx, { person_name: e.target.value })}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#fcfbf8] dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
                {activePill !== 'friend_paid' && (
                  <div className="relative w-24 shrink-0">
                    <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">₹</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      disabled={hasSettledSplits || activePill === 'equal'}
                      value={sp.split_amount || ''}
                      onChange={(e) =>
                        updateSplitRow(idx, { split_amount: roundMoney(Number(e.target.value) || 0) })
                      }
                      className="w-full pl-6 pr-2 py-1.5 text-xs font-mono-num font-bold bg-[#fcfbf8] dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none disabled:opacity-75"
                    />
                  </div>
                )}
                {(activePill === 'custom' || activePill === 'for_others') &&
                  splits.length > 1 &&
                  !hasSettledSplits && (
                    <button
                      type="button"
                      onClick={() => removeSplitRow(idx)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      aria-label="Remove person"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
              </div>
            ))}

            {(activePill === 'custom' || activePill === 'for_others') && !hasSettledSplits && (
              <button
                type="button"
                onClick={addSplitRow}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline pt-0.5"
              >
                <Plus className="w-3 h-3" />
                <span>Add another person</span>
              </button>
            )}
          </div>

          {/* Live Financial Summary Strip */}
          <div
            className={`px-3 py-2 rounded-xl text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2 ${
              splitMode === 'FRIEND_PAID'
                ? 'bg-amber-100/80 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
                : 'bg-indigo-100/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
            }`}
          >
            {splitMode === 'FRIEND_PAID' ? (
              <>
                <span className="flex items-center gap-1">
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>Your Expense: {formatINR(totalAmount)}</span>
                </span>
                <span className="font-mono-num">
                  You owe {splits[0]?.person_name || 'friend'}: {formatINR(totalAmount)}
                </span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-1">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Your Expense: {formatINR(personalShare)}</span>
                </span>
                <span className="font-mono-num">
                  Owed to you: {formatINR(splitsTotal)}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
