import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  CreditCard as CreditCardIcon,
  ArrowUpRight,
  ArrowDownRight,
  Search,
  Loader2,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import { BottomSheetModal } from './BottomSheetModal';
import type {
  CardLedgerItem,
  CardTransactionsResponse,
  CreditCard,
} from '../types';
import {
  apiFetch,
  formatDateShort,
  formatINR,
  formatMonthLabel,
  roundMoney,
  todayISO,
} from '../lib/format';
import { getCachedTransactions } from '../lib/cache';

interface CardTransactionsSheetProps {
  userId: number;
  card?: CreditCard | null;
  cards?: CreditCard[];
  initialMonth?: string;
  onClose: () => void;
  onViewInActivity?: (cardId: number | 'all', month: string) => void;
}

type FilterMode = 'all' | 'spend' | 'payment';

function buildCachedCardFallback(
  userId: number,
  cardId: number | null
): {
  items: CardLedgerItem[];
  months: string[];
} {
  const items: CardLedgerItem[] = [];
  const cachedTx = getCachedTransactions(userId);
  if (cachedTx) {
    for (const tx of cachedTx.transactions) {
      const txCardId = tx.credit_card_id ? Number(tx.credit_card_id) : 0;
      if (!txCardId) continue;
      if (cardId !== null && txCardId !== cardId) continue;

      if (tx.tx_type === 'expense') {
        items.push({
          uid: tx.uid,
          id: tx.id,
          kind: 'expense',
          direction: 'DEBIT',
          credit_card_id: txCardId,
          card_name: tx.card_name || 'Credit Card',
          card_last4: tx.card_last4 || '',
          tx_code: tx.tx_code,
          date: tx.date,
          month: tx.month,
          amount: roundMoney(tx.amount),
          title: tx.description || tx.category_name || 'Expense',
          subtitle: tx.subcategory
            ? `${tx.category_name || 'Expense'} • ${tx.subcategory}`
            : tx.category_name || 'Expense',
          notes: tx.notes || '',
          created_at: tx.created_at,
        });
      } else if (tx.tx_type === 'cc_payment') {
        items.push({
          uid: tx.uid,
          id: tx.id,
          kind: 'cc_payment',
          direction: 'CREDIT',
          credit_card_id: txCardId,
          card_name: tx.card_name || 'Credit Card',
          card_last4: tx.card_last4 || '',
          bank_name: tx.bank_name || 'Bank',
          tx_code: tx.tx_code,
          date: tx.date,
          month: tx.month,
          amount: roundMoney(tx.amount),
          title: `Bill paid via ${tx.bank_name || 'Bank'}`,
          subtitle: 'Credit Card Bill Payment',
          notes: tx.notes || '',
          created_at: tx.created_at,
        });
      }
    }
  }

  items.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.created_at.localeCompare(a.created_at);
  });

  const mSet = new Set<string>();
  for (const item of items) {
    if (item.month) mSet.add(item.month);
  }
  return { items, months: Array.from(mSet).sort().reverse() };
}

export const CardTransactionsSheet: React.FC<CardTransactionsSheetProps> = ({
  userId,
  card = null,
  cards = [],
  initialMonth = 'all',
  onClose,
  onViewInActivity,
}) => {
  const isAllCards = !card;
  const targetCardId = card ? card.id : null;

  const fallback = useMemo(
    () => buildCachedCardFallback(userId, targetCardId),
    [userId, targetCardId]
  );

  const [items, setItems] = useState<CardLedgerItem[]>(fallback.items);
  const [months, setMonths] = useState<string[]>(() => {
    const set = new Set(fallback.months);
    if (initialMonth && initialMonth !== 'all') set.add(initialMonth);
    return Array.from(set).sort().reverse();
  });
  const [loading, setLoading] = useState<boolean>(fallback.items.length === 0);
  const [refreshing, setRefreshing] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [monthFilter, setMonthFilter] = useState<string>(initialMonth || 'all');
  const [modeFilter, setModeFilter] = useState<FilterMode>('all');
  const [selectedCardChip, setSelectedCardChip] = useState<number | 'all'>('all');
  const [search, setSearch] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(80);

  const totalOutstandingKey = useMemo(
    () =>
      card
        ? String(card.current_outstanding)
        : cards.map((c) => `${c.id}:${c.current_outstanding}`).join(','),
    [card, cards]
  );

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    setError(null);
    const endpoint = targetCardId
      ? `/api/credit-cards/${targetCardId}/transactions?month=all`
      : '/api/credit-cards/transactions?month=all';

    apiFetch<CardTransactionsResponse>(endpoint)
      .then((res) => {
        if (!active) return;
        setItems(res.transactions || []);
        const mSet = new Set(res.months || []);
        if (initialMonth && initialMonth !== 'all') mSet.add(initialMonth);
        setMonths(Array.from(mSet).sort().reverse());
      })
      .catch((err) => {
        if (!active) return;
        if (items.length === 0) {
          setError(
            err instanceof Error ? err.message : 'Failed to load card transactions.'
          );
        }
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setRefreshing(false);
      });

    return () => {
      active = false;
    };
  }, [targetCardId, totalOutstandingKey, initialMonth]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Scope first by card chip (in All-Cards mode) and selected period
  const scopedPeriodItems = useMemo(() => {
    return items.filter((t) => {
      if (isAllCards && selectedCardChip !== 'all' && t.credit_card_id !== selectedCardChip) {
        return false;
      }
      if (monthFilter !== 'all' && t.month !== monthFilter) {
        return false;
      }
      return true;
    });
  }, [items, isAllCards, selectedCardChip, monthFilter]);

  const summary = useMemo(() => {
    let spends = 0;
    let payments = 0;
    for (const item of scopedPeriodItems) {
      if (item.kind === 'cc_payment') payments += item.amount;
      else spends += item.amount;
    }

    const activeCard =
      card ??
      (selectedCardChip !== 'all'
        ? cards.find((c) => c.id === selectedCardChip) || null
        : null);

    const outstanding = activeCard
      ? roundMoney(activeCard.current_outstanding)
      : roundMoney(cards.reduce((sum, c) => sum + Number(c.current_outstanding || 0), 0));

    const totalLimit = activeCard
      ? roundMoney(activeCard.credit_limit)
      : roundMoney(cards.reduce((sum, c) => sum + Number(c.credit_limit || 0), 0));

    return {
      outstanding,
      totalLimit,
      spends: roundMoney(spends),
      payments: roundMoney(payments),
    };
  }, [scopedPeriodItems, card, cards, selectedCardChip]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedPeriodItems.filter((item) => {
      if (modeFilter === 'spend' && item.kind !== 'expense') return false;
      if (modeFilter === 'payment' && item.kind !== 'cc_payment') return false;
      if (q) {
        const hay = [
          item.tx_code,
          item.title,
          item.subtitle,
          item.card_name,
          item.card_last4,
          item.bank_name || '',
          item.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedPeriodItems, modeFilter, search]);

  const todayStr = useMemo(() => todayISO(), []);
  const yesterdayStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const grouped = useMemo(() => {
    const dayNetMap = new Map<string, number>();
    for (const t of filteredItems) {
      const delta = t.kind === 'cc_payment' ? t.amount : -t.amount;
      dayNetMap.set(t.date, roundMoney((dayNetMap.get(t.date) || 0) + delta));
    }

    const sliced = filteredItems.slice(0, visibleLimit);
    const groups: Array<{
      date: string;
      label: string;
      netTotal: number;
      rows: CardLedgerItem[];
    }> = [];
    const byDate = new Map<string, (typeof groups)[number]>();

    for (const t of sliced) {
      let grp = byDate.get(t.date);
      if (!grp) {
        const label =
          t.date === todayStr
            ? 'Today'
            : t.date === yesterdayStr
            ? 'Yesterday'
            : formatDateShort(t.date);
        grp = {
          date: t.date,
          label,
          netTotal: dayNetMap.get(t.date) || 0,
          rows: [],
        };
        byDate.set(t.date, grp);
        groups.push(grp);
      }
      grp.rows.push(t);
    }
    return groups;
  }, [filteredItems, visibleLimit, todayStr, yesterdayStr]);

  const headerTitle = card ? card.card_name : 'All Credit Cards';
  const activeCardObj =
    card ??
    (selectedCardChip !== 'all'
      ? cards.find((c) => c.id === selectedCardChip) || null
      : null);

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-xl"
      maxHeightClass="max-h-[88dvh]"
      scrollableBody={false}
      ariaLabel={headerTitle}
    >
      {/* Sheet Header */}
      <div className="px-4 sm:px-5 pt-1 sm:pt-4 pb-3 border-b border-slate-200/80 dark:border-white/[0.08] space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-slate-800 to-indigo-900 dark:from-indigo-600/30 dark:to-slate-800 text-white flex items-center justify-center shrink-0 border border-white/10">
              <CreditCardIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                  {headerTitle}
                </h3>
                {card?.last4 && (
                  <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 shrink-0">
                    ••{card.last4}
                  </span>
                )}
                {refreshing && !loading && (
                  <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin shrink-0" />
                )}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {activeCardObj ? (
                  <>
                    {activeCardObj.network} • Limit:{' '}
                    <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                      {formatINR(activeCardObj.credit_limit)}
                    </span>
                    {activeCardObj.statement_due > 0 && (
                      <>
                        {' • Due: '}
                        <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                          {formatINR(activeCardObj.statement_due)}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {cards.length} {cards.length === 1 ? 'card' : 'cards'} • Combined Limit:{' '}
                    <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                      {formatINR(summary.totalLimit)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onViewInActivity && (
              <button
                type="button"
                onClick={() => {
                  const target = card
                    ? card.id
                    : selectedCardChip !== 'all'
                    ? selectedCardChip
                    : 'all';
                  onClose();
                  onViewInActivity(target, monthFilter);
                }}
                className="min-h-[34px] px-2.5 py-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-100/80 dark:bg-indigo-500/15 hover:bg-indigo-200/80 dark:hover:bg-indigo-500/25 rounded-xl inline-flex items-center gap-1 transition-colors"
                title="Open in Full Activity Tab"
              >
                <span>Activity</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-[#e8e3d8] dark:hover:bg-slate-800 transition-colors"
              aria-label="Close card statement"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Outstanding + Period Spends + Bill Paid Summary */}
        <div className="grid grid-cols-3 gap-2">
          <div className="p-2.5 rounded-2xl bg-[#ede9df] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-white/[0.06]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Outstanding
            </div>
            <div className="mt-0.5 text-sm font-black text-indigo-700 dark:text-indigo-400 font-mono-num tabular-nums truncate">
              {formatINR(summary.outstanding)}
            </div>
          </div>

          <div className="p-2.5 rounded-2xl bg-rose-100/70 dark:bg-rose-950/30 border border-rose-300/70 dark:border-rose-800/40">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Spends
            </div>
            <div className="mt-0.5 text-sm font-extrabold text-rose-700 dark:text-rose-400 font-mono-num tabular-nums truncate">
              -{formatINR(summary.spends)}
            </div>
          </div>

          <div className="p-2.5 rounded-2xl bg-emerald-100/70 dark:bg-emerald-950/30 border border-emerald-300/70 dark:border-emerald-800/40">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Bill Paid
            </div>
            <div className="mt-0.5 text-sm font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num tabular-nums truncate">
              +{formatINR(summary.payments)}
            </div>
          </div>
        </div>

        {/* Filters: Search + Month + Mode Pills (+ Card chips in All-Cards mode) */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search description, category, code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full min-h-[38px] pl-8 pr-7 py-1.5 text-xs bg-[#ede9df] dark:bg-slate-800/90 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-2 p-1 text-slate-500 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="w-[140px] shrink-0">
              <AppSelect
                title="Select Period"
                value={monthFilter}
                onChange={(val) => {
                  setMonthFilter(val);
                  setVisibleLimit(80);
                }}
                className="!min-h-[38px]"
                options={[
                  { value: 'all', label: 'All Time' },
                  ...months.map((m) => ({ value: m, label: formatMonthLabel(m) })),
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#e4dfd3] dark:bg-slate-800/90 border border-[#d9d2c5] dark:border-transparent rounded-xl text-[11px] font-semibold">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'spend', label: 'Spends' },
                { id: 'payment', label: 'Bill Pays' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setModeFilter(tab.id);
                  setVisibleLimit(80);
                }}
                className={`py-1.5 px-2 rounded-lg transition-all active:scale-95 truncate ${
                  modeFilter === tab.id
                    ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {isAllCards && cards.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedCardChip('all');
                  setVisibleLimit(80);
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 border transition-all ${
                  selectedCardChip === 'all'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                    : 'bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-[#d9d2c5] dark:border-white/[0.08]'
                }`}
              >
                All Cards ({cards.length})
              </button>
              {cards.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCardChip(c.id);
                    setVisibleLimit(80);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 border transition-all ${
                    selectedCardChip === c.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                      : 'bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-[#d9d2c5] dark:border-white/[0.08]'
                  }`}
                >
                  {c.card_name}
                  {c.last4 ? ` ••${c.last4}` : ''}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Ledger Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 overscroll-contain">
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading card statement...</span>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-600 dark:text-slate-400">
            {scopedPeriodItems.length === 0
              ? `No transactions recorded on ${
                  activeCardObj ? activeCardObj.card_name : 'your credit cards'
                }${monthFilter !== 'all' ? ` in ${formatMonthLabel(monthFilter)}` : ''} yet.`
              : 'No transactions match your current filters.'}
          </div>
        ) : (
          <>
            {grouped.map((grp) => (
              <div key={grp.date} className="space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  <span>{grp.label}</span>
                  <span
                    className={`font-mono-num ${
                      grp.netTotal >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {grp.netTotal >= 0 ? '+' : ''}
                    {formatINR(grp.netTotal)}
                  </span>
                </div>

                <div className="bg-[#ede9df]/65 dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl overflow-hidden divide-y divide-stone-200/80 dark:divide-white/[0.06]">
                  {grp.rows.map((row) => {
                    const isBillPay = row.kind === 'cc_payment';

                    return (
                      <div
                        key={row.uid}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                              isBillPay
                                ? 'bg-emerald-100/90 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                                : 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {isBillPay ? (
                              <ArrowUpRight className="w-4 h-4" />
                            ) : (
                              <ArrowDownRight className="w-4 h-4" />
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                              <span className="truncate">{row.title}</span>
                              {isBillPay && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                                  Bill Pay
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                              {isAllCards && selectedCardChip === 'all' && (
                                <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                                  {row.card_name}
                                  {row.card_last4 ? ` ••${row.card_last4}` : ''}
                                  {' • '}
                                </span>
                              )}
                              {row.subtitle}
                              {row.notes ? ` • ${row.notes}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`font-extrabold font-mono-num text-sm ${
                              isBillPay
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {isBillPay ? '+' : '-'}
                            {formatINR(row.amount)}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                            {row.tx_code}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {filteredItems.length > visibleLimit && (
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 80)}
                  className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-full hover:bg-[#e5dfd2] dark:hover:bg-slate-700 transition-colors"
                >
                  Show more ({filteredItems.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </BottomSheetModal>
  );
};
