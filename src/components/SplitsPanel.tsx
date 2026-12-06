import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeftRight,
  AlertCircle,
  Loader2,
  RotateCcw,
  X,
  ChevronDown,
  ChevronUp,
  Pencil,
} from 'lucide-react';
import type {
  BankAccount,
  CreditCard,
  ExpenseSplitItem,
  SplitDirection,
  SplitPersonSummary,
  SplitSettlementItem,
} from '../types';
import { apiFetch, formatDateShort, formatINR, roundMoney, todayISO } from '../lib/format';
import {
  getCachedSplits,
  getInFlightSplitsFetch,
  setCachedSplits,
  type SplitsCacheData,
} from '../lib/cache';
import { useBackHandler } from '../lib/backNav';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';
import { AppSelect, type AppSelectGroup } from './AppSelect';
import { useFeedback } from './AppFeedback';
import { InfiniteScrollTrigger } from './InfiniteScrollTrigger';

interface SplitsPanelProps {
  userId: number;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  onRefresh: () => Promise<void>;
}

type SplitsApiResponse = SplitsCacheData;

function recomputeSplitsState(items: ExpenseSplitItem[], settlements: SplitSettlementItem[]): SplitsApiResponse {
  const personMap = new Map<
    string,
    {
      person_name: string;
      receivable_pending: number;
      payable_pending: number;
      pending_count: number;
      items: ExpenseSplitItem[];
    }
  >();

  let totalReceivablePending = 0;
  let totalPayablePending = 0;

  for (const item of items) {
    const key = item.person_name.trim().toLowerCase();
    let entry = personMap.get(key);
    if (!entry) {
      entry = {
        person_name: item.person_name,
        receivable_pending: 0,
        payable_pending: 0,
        pending_count: 0,
        items: [],
      };
      personMap.set(key, entry);
    }
    const isOpen = item.status === 'PENDING' || item.status === 'PARTIAL';
    const rem = isOpen ? roundMoney(Math.max(0, item.remaining_amount)) : 0;
    if (item.direction === 'PAYABLE') {
      entry.payable_pending = roundMoney(entry.payable_pending + rem);
      totalPayablePending = roundMoney(totalPayablePending + rem);
    } else {
      entry.receivable_pending = roundMoney(entry.receivable_pending + rem);
      totalReceivablePending = roundMoney(totalReceivablePending + rem);
    }
    if (isOpen) entry.pending_count += 1;
    entry.items.push(item);
  }

  const people: SplitPersonSummary[] = Array.from(personMap.values())
    .map((p) => ({
      ...p,
      net_balance: roundMoney(p.receivable_pending - p.payable_pending),
    }))
    .sort((a, b) => {
      const aOpen = a.pending_count > 0 ? 0 : 1;
      const bOpen = b.pending_count > 0 ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return Math.abs(b.net_balance) - Math.abs(a.net_balance) || a.person_name.localeCompare(b.person_name);
    });

  return {
    summary: {
      totalReceivablePending,
      totalPayablePending,
      netBalance: roundMoney(totalReceivablePending - totalPayablePending),
      peopleCount: people.filter((p) => p.pending_count > 0).length,
    },
    people,
    items,
    settlements,
  };
}

export const SplitsPanel: React.FC<SplitsPanelProps> = ({
  userId,
  bankAccounts,
  creditCards = [],
  onRefresh,
}) => {
  const { showToast, confirm } = useFeedback();
  const initialCached = getCachedSplits(userId);
  const [data, setData] = useState<SplitsApiResponse | null>(initialCached);
  const [loading, setLoading] = useState(!initialCached);
  const [viewMode, setViewMode] = useState<'people' | 'items' | 'history'>('people');
  const [expandedPerson, setExpandedPerson] = useState<string | null>(() => {
    const pendingPeople = (initialCached?.people || []).filter((p) => p.pending_count > 0);
    return pendingPeople.length === 1 ? pendingPeople[0].person_name : null;
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [openItemsLimit, setOpenItemsLimit] = useState(40);
  const [historyLimit, setHistoryLimit] = useState(40);
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Settle Modal (supports single split OR per-person FIFO settle)
  const [settleModal, setSettleModal] = useState<{
    mode: 'split' | 'person';
    splitId?: number;
    personName: string;
    direction: SplitDirection;
    maxAmount: number;
    title: string;
  } | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleAccountKey, setSettleAccountKey] = useState<string>(() =>
    bankAccounts[0] ? `bank:${bankAccounts[0].id}` : ''
  );
  const [settleDate, setSettleDate] = useState(todayISO());
  const [settleNotes, setSettleNotes] = useState('');

  useBackHandler(Boolean(settleModal), () => setSettleModal(null));
  useBackHandler(Boolean(renameTarget), () => setRenameTarget(null));

  const loadSplits = useCallback(
    async (background = false) => {
      if (!background && !getCachedSplits(userId)) {
        setLoading(true);
      }
      try {
        const inFlight = getInFlightSplitsFetch(userId);
        const res = inFlight
          ? await inFlight
          : await apiFetch<SplitsApiResponse>('/api/splits');
        setCachedSplits(userId, res);
        setData(res);
        setExpandedPerson((prev) => {
          if (prev) return prev;
          const pending = res.people.filter((p) => p.pending_count > 0);
          return pending.length === 1 ? pending[0].person_name : null;
        });
      } catch (err) {
        if (!background) {
          setError(err instanceof Error ? err.message : 'Failed to load splits.');
        }
      } finally {
        setLoading(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    const hasCache = Boolean(getCachedSplits(userId));
    void loadSplits(hasCache);
  }, [loadSplits, userId]);

  useEffect(() => {
    if (!settleAccountKey && bankAccounts[0]) {
      setSettleAccountKey(`bank:${bankAccounts[0].id}`);
    }
  }, [bankAccounts, settleAccountKey]);

  const openSettleSplit = (item: ExpenseSplitItem) => {
    setSettleModal({
      mode: 'split',
      splitId: item.id,
      personName: item.person_name,
      direction: item.direction,
      maxAmount: item.remaining_amount,
      title:
        item.direction === 'RECEIVABLE'
          ? `Receive from ${item.person_name}`
          : `Pay back ${item.person_name}`,
    });
    setSettleAmount(String(item.remaining_amount));
    setSettleAccountKey(bankAccounts[0] ? `bank:${bankAccounts[0].id}` : '');
    setSettleDate(todayISO());
    setSettleNotes(item.description ? `For ${item.description}` : '');
    setError(null);
  };

  const openSettlePerson = (person: SplitPersonSummary, direction: SplitDirection) => {
    const maxAmt =
      direction === 'RECEIVABLE' ? person.receivable_pending : person.payable_pending;
    setSettleModal({
      mode: 'person',
      personName: person.person_name,
      direction,
      maxAmount: maxAmt,
      title:
        direction === 'RECEIVABLE'
          ? `Receive from ${person.person_name}`
          : `Pay back ${person.person_name}`,
    });
    setSettleAmount(String(maxAmt));
    setSettleAccountKey(bankAccounts[0] ? `bank:${bankAccounts[0].id}` : '');
    setSettleDate(todayISO());
    setSettleNotes('');
    setError(null);
  };

  const handleConfirmSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleModal || !data) return;
    const amt = roundMoney(Number(settleAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Please enter a valid positive settlement amount.');
      return;
    }
    const isCard = settleAccountKey.startsWith('card:');
    const targetId = Number(settleAccountKey.split(':')[1] || 0);
    if (!targetId) {
      setError('Please choose an account.');
      return;
    }

    const modalSnapshot = settleModal;
    const prevData = data;
    setError(null);

    // Apply optimistic FIFO settlement update for instant 0ms response
    let remainingToApply = amt;
    const personKey = modalSnapshot.personName.trim().toLowerCase();
    const nextItems = data.items.map((item) => {
      if (remainingToApply <= 0) return item;
      const matchesTarget =
        modalSnapshot.mode === 'split'
          ? item.id === modalSnapshot.splitId
          : item.person_name.trim().toLowerCase() === personKey &&
            item.direction === modalSnapshot.direction &&
            (item.status === 'PENDING' || item.status === 'PARTIAL');
      if (!matchesTarget) return item;
      const applyAmt = roundMoney(Math.min(remainingToApply, item.remaining_amount));
      if (applyAmt <= 0) return item;
      remainingToApply = roundMoney(remainingToApply - applyAmt);
      const nextSettled = roundMoney(item.settled_amount + applyAmt);
      const nextRemaining = roundMoney(Math.max(0, item.split_amount - nextSettled));
      return {
        ...item,
        settled_amount: nextSettled,
        remaining_amount: nextRemaining,
        status: nextRemaining <= 0.005 ? ('SETTLED' as const) : ('PARTIAL' as const),
      };
    });

    const nextData = recomputeSplitsState(nextItems, data.settlements);
    setData(nextData);
    setCachedSplits(userId, nextData);
    hapticSuccess();
    setSettleModal(null);
    showToast(
      modalSnapshot.direction === 'RECEIVABLE'
        ? `Received ${formatINR(amt)} from ${modalSnapshot.personName}`
        : `Paid ${formatINR(amt)} to ${modalSnapshot.personName}`
    );

    const endpoint =
      modalSnapshot.mode === 'split'
        ? `/api/splits/${modalSnapshot.splitId}/settle`
        : '/api/splits/settle-person';

    try {
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...(modalSnapshot.mode === 'person'
            ? { person_name: modalSnapshot.personName, direction: modalSnapshot.direction }
            : {}),
          amount: amt,
          bank_account_id: isCard ? null : targetId,
          credit_card_id: isCard ? targetId : null,
          settlement_date: settleDate,
          notes: settleNotes.trim(),
        }),
      });
      await Promise.all([loadSplits(true), onRefresh()]);
    } catch (err) {
      setData(prevData);
      setCachedSplits(userId, prevData);
      showToast(err instanceof Error ? err.message : 'Failed to record settlement.', 'error');
    }
  };

  const handleNetPerson = async (person: SplitPersonSummary) => {
    if (!data) return;
    const offset = roundMoney(Math.min(person.receivable_pending, person.payable_pending));
    if (offset <= 0) return;
    const ok = await confirm({
      title: `Net off with ${person.person_name}?`,
      message: `Cancel out ${formatINR(offset)} between what ${person.person_name} owes you and what you owe back.`,
      confirmLabel: `Net ${formatINR(offset)}`,
      tone: 'primary',
    });
    if (!ok) return;

    const prevData = data;
    setError(null);

    const personKey = person.person_name.trim().toLowerCase();
    let remRec = offset;
    let remPay = offset;
    const nextItems = data.items.map((item) => {
      if (item.person_name.trim().toLowerCase() !== personKey) return item;
      if (item.status !== 'PENDING' && item.status !== 'PARTIAL') return item;
      if (item.direction === 'RECEIVABLE' && remRec > 0) {
        const apply = roundMoney(Math.min(remRec, item.remaining_amount));
        remRec = roundMoney(remRec - apply);
        const nextSettled = roundMoney(item.settled_amount + apply);
        const nextRem = roundMoney(Math.max(0, item.split_amount - nextSettled));
        return {
          ...item,
          settled_amount: nextSettled,
          remaining_amount: nextRem,
          status: nextRem <= 0.005 ? ('SETTLED' as const) : ('PARTIAL' as const),
        };
      }
      if (item.direction === 'PAYABLE' && remPay > 0) {
        const apply = roundMoney(Math.min(remPay, item.remaining_amount));
        remPay = roundMoney(remPay - apply);
        const nextSettled = roundMoney(item.settled_amount + apply);
        const nextRem = roundMoney(Math.max(0, item.split_amount - nextSettled));
        return {
          ...item,
          settled_amount: nextSettled,
          remaining_amount: nextRem,
          status: nextRem <= 0.005 ? ('SETTLED' as const) : ('PARTIAL' as const),
        };
      }
      return item;
    });

    const nextData = recomputeSplitsState(nextItems, data.settlements);
    setData(nextData);
    setCachedSplits(userId, nextData);
    hapticSuccess();
    showToast(`Netted off ${formatINR(offset)} with ${person.person_name}`);

    try {
      await apiFetch('/api/splits/net-person', {
        method: 'POST',
        body: JSON.stringify({
          person_name: person.person_name,
          settlement_date: todayISO(),
        }),
      });
      await Promise.all([loadSplits(true), onRefresh()]);
    } catch (err) {
      setData(prevData);
      setCachedSplits(userId, prevData);
      showToast(err instanceof Error ? err.message : 'Failed to net balances.', 'error');
    }
  };

  const handleWriteOff = async (item: ExpenseSplitItem) => {
    if (!data) return;
    const msg =
      item.direction === 'RECEIVABLE'
        ? `Write off ${formatINR(item.remaining_amount)} from ${item.person_name}? This will absorb it into your personal expense.`
        : `Mark ${formatINR(item.remaining_amount)} owed to ${item.person_name} as waived?`;
    const ok = await confirm({
      title: 'Waive balance?',
      message: msg,
      confirmLabel: 'Waive',
      tone: 'amber',
    });
    if (!ok) return;

    const prevData = data;
    setError(null);

    const nextItems = data.items.map((it) =>
      it.id === item.id ? { ...it, remaining_amount: 0, status: 'WRITTEN_OFF' as const } : it
    );
    const nextData = recomputeSplitsState(nextItems, data.settlements);
    setData(nextData);
    setCachedSplits(userId, nextData);
    showToast(`Closed split with ${item.person_name}`);

    try {
      await apiFetch(`/api/splits/${item.id}/write-off`, { method: 'POST' });
      await Promise.all([loadSplits(true), onRefresh()]);
    } catch (err) {
      setData(prevData);
      setCachedSplits(userId, prevData);
      showToast(err instanceof Error ? err.message : 'Failed to write off split.', 'error');
    }
  };

  const handleReverseSettlement = async (st: SplitSettlementItem) => {
    if (!data) return;
    const ok = await confirm({
      title: 'Reverse settlement?',
      message: `Reverse ${formatINR(st.amount)} (${st.person_name}) and restore balances?`,
      confirmLabel: 'Reverse',
      tone: 'danger',
    });
    if (!ok) return;

    const prevData = data;
    setError(null);

    const nextSettlements = data.settlements.filter((s) => s.id !== st.id);
    const nextData = { ...data, settlements: nextSettlements };
    setData(nextData);
    setCachedSplits(userId, nextData);
    setSubmitting(true);

    try {
      await apiFetch(`/api/splits/settlements/${st.id}/reverse`, { method: 'POST' });
      showToast('Settlement reversed');
      await Promise.all([loadSplits(true), onRefresh()]);
    } catch (err) {
      setData(prevData);
      setCachedSplits(userId, prevData);
      showToast(err instanceof Error ? err.message : 'Failed to reverse settlement.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenamePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    const oldName = renameTarget;
    const newName = renameValue.trim();
    if (oldName.toLowerCase() === newName.toLowerCase() && oldName === newName) {
      setRenameTarget(null);
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/splits/rename-person', {
        method: 'POST',
        body: JSON.stringify({ old_name: oldName, new_name: newName }),
      });
      hapticSuccess();
      setRenameTarget(null);
      showToast(`Updated "${oldName}" to "${newName}"`);
      await Promise.all([loadSplits(true), onRefresh()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to rename friend.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const [showSettledPeople, setShowSettledPeople] = useState(false);

  const summary = data?.summary ?? {
    totalReceivablePending: 0,
    totalPayablePending: 0,
    netBalance: 0,
    peopleCount: 0,
  };
  const people = data?.people ?? [];
  const pendingPeople = people.filter((p) => p.pending_count > 0);
  const settledPeople = people.filter((p) => p.pending_count === 0);
  const openItems = (data?.items ?? []).filter(
    (i) => i.status === 'PENDING' || i.status === 'PARTIAL'
  );
  const settlements = data?.settlements ?? [];

  if (loading && !data) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading splits & balances...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 2-Tier Clean Summary */}
      <div className="rounded-2xl bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Net Position
            </div>
            <div
              className={`mt-0.5 text-2xl font-black font-mono-num tracking-tight ${
                summary.netBalance > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : summary.netBalance < 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {summary.netBalance > 0 ? '+' : ''}
              {formatINR(summary.netBalance)}
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
            {summary.peopleCount} {summary.peopleCount === 1 ? 'person' : 'people'} active
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-200/70 dark:border-white/[0.06]">
          <div className="p-2.5 rounded-xl bg-emerald-100/50 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              <span>Owed to You</span>
            </div>
            <div className="mt-0.5 text-base font-black font-mono-num text-emerald-700 dark:text-emerald-400">
              {formatINR(summary.totalReceivablePending)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-amber-100/50 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/50">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
              <span>You Owe</span>
            </div>
            <div className="mt-0.5 text-base font-black font-mono-num text-amber-700 dark:text-amber-400">
              {formatINR(summary.totalPayablePending)}
            </div>
          </div>
        </div>
      </div>

      {/* View Mode Switcher */}
      <div className="p-1 bg-[#e4dfd3] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-transparent rounded-2xl flex items-center w-full sm:w-auto sm:inline-flex text-xs font-bold">
        <button
          type="button"
          onClick={() => setViewMode('people')}
          className={`flex-1 sm:flex-initial px-3.5 py-2 rounded-xl transition-all ${
            viewMode === 'people'
              ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          By Person ({people.filter((p) => p.pending_count > 0).length})
        </button>
        <button
          type="button"
          onClick={() => setViewMode('items')}
          className={`flex-1 sm:flex-initial px-3.5 py-2 rounded-xl transition-all ${
            viewMode === 'items'
              ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Open Items ({openItems.length})
        </button>
        <button
          type="button"
          onClick={() => setViewMode('history')}
          className={`flex-1 sm:flex-initial px-3.5 py-2 rounded-xl transition-all ${
            viewMode === 'history'
              ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Settlements ({settlements.length})
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* VIEW: BY PERSON */}
      {viewMode === 'people' && (
        people.length === 0 ? (
          <div className="p-8 text-center bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl space-y-2">
            <Users className="w-7 h-7 mx-auto text-indigo-500 opacity-80" />
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              No split expenses yet
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Tap "+ Split Bill" when adding an expense to track shared bills and balances.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {pendingPeople.length === 0 && (
              <div className="p-5 text-center bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl text-xs text-slate-500 dark:text-slate-400">
                All split balances are settled.
              </div>
            )}

            {pendingPeople.map((p) => {
              const isExpanded = expandedPerson === p.person_name;
              const canNet = p.receivable_pending > 0 && p.payable_pending > 0;
              return (
                <div
                  key={p.person_name}
                  className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-xs"
                >
                  <div className="p-4 space-y-3">
                    <button
                      type="button"
                      onClick={() => setExpandedPerson(isExpanded ? null : p.person_name)}
                      className="w-full flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-bold text-sm shrink-0">
                          {p.person_name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {p.person_name}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                            {p.receivable_pending > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                Owes you {formatINR(p.receivable_pending)}
                              </span>
                            )}
                            {p.payable_pending > 0 && (
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                You owe {formatINR(p.payable_pending)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {Math.abs(p.net_balance) > 0.01 && (
                        <div
                          className={`text-sm font-black font-mono-num shrink-0 ${
                            p.net_balance > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {p.net_balance > 0 ? '+' : '-'}
                          {formatINR(Math.abs(p.net_balance))}
                        </div>
                      )}
                    </button>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                      <div className="flex flex-wrap items-center gap-2">
                        {canNet && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleNetPerson(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 rounded-xl"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            <span>
                              Net {formatINR(Math.min(p.receivable_pending, p.payable_pending))}
                            </span>
                          </button>
                        )}
                        {p.receivable_pending > 0 && (
                          <button
                            type="button"
                            onClick={() => openSettlePerson(p, 'RECEIVABLE')}
                            className="px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl active:scale-95"
                          >
                            Receive {formatINR(p.receivable_pending)}
                          </button>
                        )}
                        {p.payable_pending > 0 && (
                          <button
                            type="button"
                            onClick={() => openSettlePerson(p, 'PAYABLE')}
                            className="px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl active:scale-95"
                          >
                            Pay {formatINR(p.payable_pending)}
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(p.person_name);
                          setRenameValue(p.person_name);
                        }}
                        className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg"
                        title="Rename or merge friend"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-200/80 dark:border-white/[0.06] divide-y divide-slate-200/80 dark:divide-white/[0.06] bg-[#ede9df]/35 dark:bg-slate-900/40">
                      {p.items.map((item) => {
                        const isOpen = item.status === 'PENDING' || item.status === 'PARTIAL';
                        return (
                          <div
                            key={item.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                                    item.direction === 'PAYABLE'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  }`}
                                >
                                  {item.direction === 'PAYABLE' ? 'You Owe' : 'Owes You'}
                                </span>
                                <span className="truncate">{item.description}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {formatDateShort(item.expense_date || '')} • {item.category_name}
                                {item.tracker_name ? ` • ${item.tracker_name}` : ''}
                                {item.settled_amount > 0
                                  ? ` • Settled ${formatINR(item.settled_amount)} of ${formatINR(item.split_amount)}`
                                  : ''}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono-num font-bold text-slate-900 dark:text-white mr-0.5">
                                {formatINR(isOpen ? item.remaining_amount : item.split_amount)}
                              </span>
                              {isOpen ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openSettleSplit(item)}
                                    className="px-2.5 py-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 rounded-lg"
                                  >
                                    Settle
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleWriteOff(item)}
                                    className="px-2 py-1 text-[10px] font-semibold text-slate-500 hover:text-rose-600 rounded-lg"
                                    title="Write off"
                                  >
                                    Waive
                                  </button>
                                </>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                                  {item.status === 'WRITTEN_OFF' ? 'Waived' : 'Settled'}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {settledPeople.length > 0 && (
              <div className="pt-1 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowSettledPeople((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <span>Settled contacts ({settledPeople.length})</span>
                  {showSettledPeople ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showSettledPeople && (
                  <div className="space-y-2">
                    {settledPeople.map((p) => {
                      const isExpanded = expandedPerson === p.person_name;
                      return (
                        <div
                          key={p.person_name}
                          className="bg-[#fcfbf8]/75 dark:bg-[#111827]/70 border border-[#d9d2c5]/80 dark:border-white/[0.06] rounded-2xl overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedPerson(isExpanded ? null : p.person_name)}
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center font-bold text-xs shrink-0">
                                {p.person_name.charAt(0).toUpperCase()}
                              </div>
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                                {p.person_name}
                              </span>
                            </div>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                              Settled
                            </span>
                          </button>
                          {isExpanded && (
                            <div className="border-t border-slate-200/70 dark:border-white/[0.06] divide-y divide-slate-200/70 dark:divide-white/[0.06] bg-[#ede9df]/25 dark:bg-slate-900/30">
                              {p.items.map((item) => (
                                <div key={item.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                                  <div className="min-w-0 truncate text-slate-600 dark:text-slate-300">
                                    {item.description} • {formatDateShort(item.expense_date || '')}
                                  </div>
                                  <span className="font-mono-num font-semibold text-slate-500 shrink-0">
                                    {formatINR(item.split_amount)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      )}

      {/* VIEW: ALL OPEN ITEMS */}
      {viewMode === 'items' && (
        openItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl">
            All split balances are settled.
          </div>
        ) : (
          <div className="space-y-2">
            <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl divide-y divide-slate-200/80 dark:divide-white/[0.06]">
              {openItems.slice(0, openItemsLimit).map((item) => (
                <div key={item.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                          item.direction === 'PAYABLE'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {item.direction === 'PAYABLE' ? `Pay ${item.person_name}` : `${item.person_name} owes`}
                      </span>
                      <span className="truncate">{item.description}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatDateShort(item.expense_date || '')} • {item.category_name}
                      {item.tracker_name ? ` • ${item.tracker_name}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono-num font-bold text-sm text-slate-900 dark:text-white mr-0.5">
                      {formatINR(item.remaining_amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => openSettleSplit(item)}
                      className="px-3 py-1.5 text-[11px] font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl"
                    >
                      Settle
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleWriteOff(item)}
                      className="px-2 py-1.5 text-[10px] font-semibold text-slate-500 hover:text-rose-600 rounded-lg"
                      title="Write off"
                    >
                      Waive
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <InfiniteScrollTrigger
              visibleCount={openItemsLimit}
              totalCount={openItems.length}
              onLoadMore={() => setOpenItemsLimit((p) => p + 40)}
              label="open splits"
            />
          </div>
        )
      )}

      {/* VIEW: SETTLEMENTS HISTORY */}
      {viewMode === 'history' && (
        settlements.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl">
            No settlements recorded yet.
          </div>
        ) : (
          <div className="space-y-2">
            <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl divide-y divide-slate-200/80 dark:divide-white/[0.06]">
              {settlements.slice(0, historyLimit).map((st) => (
                <div key={st.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {st.payment_method === 'NET_OFFSET'
                        ? `Netted off with ${st.person_name}`
                        : st.direction === 'PAYABLE'
                        ? `Paid ${st.person_name}`
                        : `Received from ${st.person_name}`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {formatDateShort(st.settlement_date)} •{' '}
                      {st.payment_method === 'NET_OFFSET'
                        ? 'Mutual Net-Off'
                        : st.payment_method === 'CREDIT_CARD'
                        ? st.card_name
                        : st.bank_name}
                      {st.expense_description ? ` • ${st.expense_description}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className={`font-mono-num font-bold ${
                        st.payment_method === 'NET_OFFSET'
                          ? 'text-indigo-600 dark:text-indigo-400'
                          : st.direction === 'PAYABLE'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {st.payment_method === 'NET_OFFSET'
                        ? ''
                        : st.direction === 'PAYABLE'
                        ? '-'
                        : '+'}
                      {formatINR(st.amount)}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleReverseSettlement(st)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      title="Reverse settlement"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <InfiniteScrollTrigger
              visibleCount={historyLimit}
              totalCount={settlements.length}
              onLoadMore={() => setHistoryLimit((p) => p + 40)}
              label="settlements"
            />
          </div>
        )
      )}

      {/* Rename / Merge Friend Modal */}
      {renameTarget && (
        <BottomSheetModal
          onClose={() => setRenameTarget(null)}
          maxWidthClass="sm:max-w-sm"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel="Rename or Merge Friend"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Rename / Merge Friend
            </h3>
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Update <strong>{renameTarget}</strong> across all splits. Entering an existing friend name merges their balances together.
          </p>
          <form onSubmit={handleRenamePerson} className="space-y-3">
            <input
              type="text"
              required
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Friend name"
              className="w-full px-3.5 py-2 text-xs sm:text-sm bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !renameValue.trim()}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl"
              >
                {submitting ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Settle Modal */}
      {settleModal && (
        <BottomSheetModal
          onClose={() => setSettleModal(null)}
          maxWidthClass="sm:max-w-md"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel={settleModal.title}
        >
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {settleModal.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pending: <strong className="font-mono-num">{formatINR(settleModal.maxAmount)}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSettleModal(null)}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleConfirmSettle} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Amount (₹) *
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSettleAmount(String(roundMoney(settleModal.maxAmount / 2)))}
                      className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-[#e4dfd3] dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:opacity-80"
                    >
                      Half
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettleAmount(String(settleModal.maxAmount))}
                      className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 hover:opacity-80"
                    >
                      Full
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  max={settleModal.maxAmount}
                  required
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num font-bold bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Date *
                </label>
                <input
                  type="date"
                  required
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {settleModal.direction === 'RECEIVABLE'
                  ? 'Deposit Received Into'
                  : 'Pay From Account / Card'}
              </label>
              <AppSelect
                title="Select Account"
                value={settleAccountKey}
                onChange={(val) => setSettleAccountKey(val)}
                groups={
                  [
                    {
                      label: 'Bank & Cash Accounts',
                      options: bankAccounts.map((b) => ({
                        value: `bank:${b.id}`,
                        label: `${b.bank_name}${b.nickname ? ` (${b.nickname})` : ''}`,
                        hint: formatINR(b.current_balance),
                      })),
                    },
                    ...(settleModal.direction === 'PAYABLE' && creditCards.length > 0
                      ? [
                          {
                            label: 'Credit Cards',
                            options: creditCards.map((c) => ({
                              value: `card:${c.id}`,
                              label: `${c.card_name}${c.last4 ? ` ••${c.last4}` : ''}`,
                              hint: `Avail ${formatINR(c.available_credit)}`,
                            })),
                          },
                        ]
                      : []),
                  ] satisfies AppSelectGroup[]
                }
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes (optional)
              </label>
              <input
                type="text"
                placeholder="e.g., Paid via GPay / Cash"
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettleModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-5 py-2 text-xs font-bold text-white rounded-xl ${
                  settleModal.direction === 'RECEIVABLE'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {submitting ? 'Saving...' : 'Confirm Settlement'}
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}
    </div>
  );
};
