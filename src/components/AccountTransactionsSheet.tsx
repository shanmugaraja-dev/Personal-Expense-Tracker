import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Building2,
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  ArrowLeftRight,
  CreditCard as CreditCardIcon,
  Search,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import { BottomSheetModal } from './BottomSheetModal';
import type {
  BankAccount,
  BankLedgerItem,
  BankTransactionsResponse,
} from '../types';
import {
  apiFetch,
  formatDateShort,
  formatINR,
  formatMonthLabel,
  roundMoney,
  todayISO,
} from '../lib/format';
import {
  getCachedBankLedger,
  getCachedTransactions,
  getCachedTransfers,
  setCachedBankLedger,
} from '../lib/cache';
import {
  buildAmountSearchTerms,
  buildDateSearchTerms,
  matchesSearchQuery,
} from '../lib/search';

interface AccountTransactionsSheetProps {
  userId: number;
  bank: BankAccount;
  onClose: () => void;
}

type FilterMode = 'all' | 'credit' | 'debit' | 'transfer';

function buildCachedFallback(userId: number, bankId: number): {
  items: BankLedgerItem[];
  months: string[];
} {
  const items: BankLedgerItem[] = [];
  const cachedTx = getCachedTransactions(userId);
  if (cachedTx) {
    for (const tx of cachedTx.transactions) {
      if (tx.bank_account_id !== bankId) continue;
      if (tx.tx_type === 'income') {
        items.push({
          uid: tx.uid,
          id: tx.id,
          kind: 'income',
          direction: 'CREDIT',
          tx_code: tx.tx_code,
          date: tx.date,
          month: tx.month,
          amount: roundMoney(tx.amount),
          title: tx.source ? `${tx.source} Income` : 'Income',
          subtitle: 'Income Deposit',
          notes: tx.notes || '',
          created_at: tx.created_at,
        });
      } else if (tx.tx_type === 'expense' && !tx.credit_card_id) {
        items.push({
          uid: tx.uid,
          id: tx.id,
          kind: 'expense',
          direction: 'DEBIT',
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
        const cardLabel = `${tx.card_name || 'Credit Card'}${tx.card_last4 ? ` ••${tx.card_last4}` : ''}`;
        items.push({
          uid: tx.uid,
          id: tx.id,
          kind: 'cc_payment',
          direction: 'DEBIT',
          tx_code: tx.tx_code,
          date: tx.date,
          month: tx.month,
          amount: roundMoney(tx.amount),
          title: `Paid ${cardLabel} bill`,
          subtitle: 'Credit Card Bill Payment',
          notes: tx.notes || '',
          created_at: tx.created_at,
        });
      }
    }
  }

  const cachedTransfers = getCachedTransfers(userId);
  if (cachedTransfers) {
    for (const trf of cachedTransfers) {
      if (trf.from_bank_id !== bankId && trf.to_bank_id !== bankId) continue;
      const isIncoming = trf.to_bank_id === bankId;
      const counterparty = isIncoming ? trf.from_bank_name : trf.to_bank_name;
      items.push({
        uid: `transfer-${isIncoming ? 'in' : 'out'}-${trf.id}`,
        id: trf.id,
        kind: isIncoming ? 'transfer_in' : 'transfer_out',
        direction: isIncoming ? 'CREDIT' : 'DEBIT',
        tx_code: trf.tx_code,
        date: trf.transfer_date,
        month: trf.month,
        amount: roundMoney(trf.amount),
        title: isIncoming ? `Transfer from ${counterparty}` : `Transfer to ${counterparty}`,
        subtitle: isIncoming ? 'Account Transfer In' : 'Account Transfer Out',
        notes: trf.notes || '',
        created_at: trf.created_at,
      });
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

export const AccountTransactionsSheet: React.FC<AccountTransactionsSheetProps> = ({
  userId,
  bank,
  onClose,
}) => {
  const preloaded = useMemo(() => {
    const ledgerCached = getCachedBankLedger(userId, bank.id);
    if (ledgerCached) {
      return { ...ledgerCached, isComplete: true };
    }
    const txCached = getCachedTransactions(userId);
    const trfCached = getCachedTransfers(userId);
    const built = buildCachedFallback(userId, bank.id);
    return {
      ...built,
      isComplete: Boolean(txCached && trfCached),
    };
  }, [userId, bank.id, bank.current_balance]);

  const [items, setItems] = useState<BankLedgerItem[]>(preloaded.items);
  const [months, setMonths] = useState<string[]>(preloaded.months);
  const [loading, setLoading] = useState<boolean>(
    !preloaded.isComplete && preloaded.items.length === 0
  );
  const [error, setError] = useState<string | null>(null);

  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [modeFilter, setModeFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(80);

  const isCash =
    bank.bank_name.toLowerCase().includes('cash') ||
    (bank.nickname && bank.nickname.toLowerCase().includes('cash'));

  useEffect(() => {
    if (preloaded.isComplete) {
      setLoading(false);
      return;
    }

    let active = true;
    setError(null);
    apiFetch<BankTransactionsResponse>(`/api/banks/${bank.id}/transactions?month=all`)
      .then((res) => {
        if (!active) return;
        const nextItems = res.transactions || [];
        const nextMonths = res.months || [];
        setItems(nextItems);
        setMonths(nextMonths);
        setCachedBankLedger(userId, bank.id, { items: nextItems, months: nextMonths });
      })
      .catch((err) => {
        if (!active) return;
        if (items.length === 0) {
          setError(err instanceof Error ? err.message : 'Failed to load account transactions.');
        }
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId, bank.id, bank.current_balance, preloaded.isComplete]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const monthItems = useMemo(() => {
    if (monthFilter === 'all') return items;
    return items.filter((t) => t.month === monthFilter);
  }, [items, monthFilter]);

  const summary = useMemo(() => {
    let credits = 0;
    let debits = 0;
    for (const item of monthItems) {
      if (item.direction === 'CREDIT') credits += item.amount;
      else debits += item.amount;
    }
    return {
      credits: roundMoney(credits),
      debits: roundMoney(debits),
    };
  }, [monthItems]);

  const filteredItems = useMemo(() => {
    return monthItems.filter((item) => {
      if (modeFilter === 'credit' && item.direction !== 'CREDIT') return false;
      if (modeFilter === 'debit' && item.direction !== 'DEBIT') return false;
      if (
        modeFilter === 'transfer' &&
        item.kind !== 'transfer_in' &&
        item.kind !== 'transfer_out' &&
        item.kind !== 'cc_payment'
      ) {
        return false;
      }
      const kindTerm =
        item.kind === 'income'
          ? 'income credit'
          : item.kind === 'cc_payment'
          ? 'bill payment credit card'
          : item.kind === 'transfer_in'
          ? 'transfer in credit'
          : item.kind === 'transfer_out'
          ? 'transfer out debit'
          : 'expense debit';
      return matchesSearchQuery(search, [
        item.title,
        item.subtitle,
        item.notes,
        kindTerm,
        buildAmountSearchTerms(item.amount),
        buildDateSearchTerms(item.date),
      ]);
    });
  }, [monthItems, modeFilter, search]);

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
      const delta = t.direction === 'CREDIT' ? t.amount : -t.amount;
      dayNetMap.set(t.date, roundMoney((dayNetMap.get(t.date) || 0) + delta));
    }

    const sliced = filteredItems.slice(0, visibleLimit);
    const groups: Array<{
      date: string;
      label: string;
      netTotal: number;
      rows: BankLedgerItem[];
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

  const renderBadge = (kind: BankLedgerItem['kind']) => {
    switch (kind) {
      case 'income':
        return (
          <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[9px] font-bold uppercase shrink-0">
            Income
          </span>
        );
      case 'cc_payment':
        return (
          <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
            Bill Pay
          </span>
        );
      case 'split_settlement':
        return (
          <span className="px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-500/15 text-teal-800 dark:text-teal-300 text-[9px] font-bold uppercase shrink-0">
            Split
          </span>
        );
      case 'transfer_in':
        return (
          <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 text-[9px] font-bold uppercase shrink-0">
            Transfer In
          </span>
        );
      case 'transfer_out':
        return (
          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[9px] font-bold uppercase shrink-0">
            Transfer Out
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-xl"
      maxHeightClass="max-h-[88dvh]"
      scrollableBody={false}
      ariaLabel={bank.bank_name}
    >
        {/* Sheet Header */}
        <div className="px-4 sm:px-5 pt-1 sm:pt-4 pb-3 border-b border-slate-200/80 dark:border-white/[0.08] space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isCash
                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                }`}
              >
                {isCash ? <Wallet className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                    {bank.bank_name}
                  </h3>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                  {bank.nickname ? `${bank.nickname} • ` : ''}
                  Opening:{' '}
                  <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                    {formatINR(bank.opening_balance)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-[#e8e3d8] dark:hover:bg-slate-800 transition-colors"
                aria-label="Close account ledger"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Account Balance + Period In/Out Summary */}
          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 rounded-2xl bg-[#ede9df] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-white/[0.06]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Balance
              </div>
              <div className="mt-0.5 text-sm font-black text-blue-700 dark:text-blue-400 font-mono-num tabular-nums truncate">
                {formatINR(bank.current_balance)}
              </div>
            </div>

            <div className="p-2.5 rounded-2xl bg-emerald-100/70 dark:bg-emerald-950/30 border border-emerald-300/70 dark:border-emerald-800/40">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Credits
              </div>
              <div className="mt-0.5 text-sm font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num tabular-nums truncate">
                +{formatINR(summary.credits)}
              </div>
            </div>

            <div className="p-2.5 rounded-2xl bg-rose-100/70 dark:bg-rose-950/30 border border-rose-300/70 dark:border-rose-800/40">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Debits
              </div>
              <div className="mt-0.5 text-sm font-extrabold text-rose-700 dark:text-rose-400 font-mono-num tabular-nums truncate">
                -{formatINR(summary.debits)}
              </div>
            </div>
          </div>

          {/* Filters: Search + Month + Mode Pills */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Search title, amount, notes..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full min-h-[38px] pl-8 pr-7 py-1.5 text-xs bg-[#ede9df] dark:bg-slate-800/90 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40"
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

            <div className="grid grid-cols-4 gap-1 p-1 bg-[#e4dfd3] dark:bg-slate-800/90 border border-[#d9d2c5] dark:border-transparent rounded-xl text-[11px] font-semibold">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'credit', label: 'Credits' },
                  { id: 'debit', label: 'Debits' },
                  { id: 'transfer', label: 'Transfers' },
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
              <span>Loading account statement...</span>
            </div>
          ) : grouped.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-600 dark:text-slate-400">
              {items.length === 0
                ? `No transactions recorded on ${bank.bank_name} yet.`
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
                      const isCredit = row.direction === 'CREDIT';
                      const isTransfer = row.kind === 'transfer_in' || row.kind === 'transfer_out';
                      const isBillPay = row.kind === 'cc_payment';

                      return (
                        <div
                          key={row.uid}
                          className="p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                isCredit
                                  ? 'bg-emerald-100/90 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                                  : isBillPay
                                  ? 'bg-indigo-100/90 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400'
                                  : isTransfer
                                  ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                                  : 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {isBillPay ? (
                                <CreditCardIcon className="w-4 h-4" />
                              ) : isTransfer ? (
                                <ArrowLeftRight className="w-4 h-4" />
                              ) : isCredit ? (
                                <ArrowUpRight className="w-4 h-4" />
                              ) : (
                                <ArrowDownRight className="w-4 h-4" />
                              )}
                            </div>

                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white truncate text-[13px] flex items-center gap-1.5">
                                <span className="truncate">{row.title}</span>
                                {renderBadge(row.kind)}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                {row.subtitle}
                                {row.notes ? ` • ${row.notes}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div
                              className={`font-extrabold font-mono-num text-sm ${
                                isCredit
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {isCredit ? '+' : '-'}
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
