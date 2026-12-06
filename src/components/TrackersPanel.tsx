import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plane,
  Stethoscope,
  Sparkles,
  Briefcase,
  Tag,
  FolderKanban,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Link2,
  Unlink,
  Check,
  Search,
} from 'lucide-react';
import type {
  ExpenseTracker,
  TrackerDetailSummary,
  TrackerKind,
  TrackerStatus,
  UnifiedTransaction,
} from '../types';
import { apiFetch, formatDateShort, formatINR, roundMoney } from '../lib/format';
import {
  getCachedTrackerDetail,
  getCachedTransactions,
  getInFlightTransactionsFetch,
  patchCachedTransactionTrackers,
  setCachedTrackerDetail,
} from '../lib/cache';
import { useBackHandler } from '../lib/backNav';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';
import { AppSelect } from './AppSelect';

interface TrackersPanelProps {
  userId: number;
  trackers: ExpenseTracker[];
  initialSelectedTrackerId?: number | null;
  onRefresh: () => Promise<void>;
  onAddExpenseToTracker: (trackerId: number) => void;
}

const KIND_OPTIONS: Array<{ value: TrackerKind; label: string }> = [
  { value: 'trip', label: 'Trip / Vacation' },
  { value: 'medical', label: 'Medical / Care' },
  { value: 'event', label: 'Event / Occasion' },
  { value: 'project', label: 'Home / Project' },
  { value: 'custom', label: 'Other / Custom' },
];

function computeDetailSummary(
  baseTracker: ExpenseTracker,
  expenses: UnifiedTransaction[]
): TrackerDetailSummary {
  const sorted = [...expenses].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.id - a.id;
  });

  const catMap = new Map<
    number,
    { category_id: number; category_name: string; total_paid: number; personal_spent: number; count: number }
  >();
  let totalPaid = 0;
  let personalSpent = 0;

  for (const tx of sorted) {
    const amt = roundMoney(Number(tx.amount || 0));
    const pers = roundMoney(Number(tx.personal_amount ?? tx.amount ?? 0));
    totalPaid = roundMoney(totalPaid + amt);
    personalSpent = roundMoney(personalSpent + pers);
    const catId = Number(tx.category_id);
    const cur = catMap.get(catId) || {
      category_id: catId,
      category_name: tx.category_name || 'Uncategorized',
      total_paid: 0,
      personal_spent: 0,
      count: 0,
    };
    cur.total_paid = roundMoney(cur.total_paid + amt);
    cur.personal_spent = roundMoney(cur.personal_spent + pers);
    cur.count += 1;
    catMap.set(catId, cur);
  }

  const categoryBreakdown = Array.from(catMap.values()).sort(
    (a, b) => b.personal_spent - a.personal_spent || b.total_paid - a.total_paid
  );

  return {
    tracker: {
      ...baseTracker,
      total_paid: totalPaid,
      personal_spent: personalSpent,
      expense_count: sorted.length,
    },
    categoryBreakdown,
    expenses: sorted,
  };
}

function KindIcon({ kind, className = 'w-4 h-4' }: { kind: TrackerKind; className?: string }) {
  switch (kind) {
    case 'trip':
      return <Plane className={className} />;
    case 'medical':
      return <Stethoscope className={className} />;
    case 'event':
      return <Sparkles className={className} />;
    case 'project':
      return <Briefcase className={className} />;
    default:
      return <Tag className={className} />;
  }
}

export const TrackersPanel: React.FC<TrackersPanelProps> = ({
  userId,
  trackers,
  initialSelectedTrackerId = null,
  onRefresh,
  onAddExpenseToTracker,
}) => {
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'all'>('active');
  const [collectionSearch, setCollectionSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add / Edit Collection Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingTracker, setEditingTracker] = useState<ExpenseTracker | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TrackerKind>('trip');
  const [budgetAmount, setBudgetAmount] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');

  // Detail Sheet
  const [detailTrackerId, setDetailTrackerId] = useState<number | null>(initialSelectedTrackerId);
  const [detail, setDetail] = useState<TrackerDetailSummary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Link Existing Expenses Modal
  const [linkOpen, setLinkOpen] = useState(false);
  const [allExpenses, setAllExpenses] = useState<UnifiedTransaction[]>([]);
  const [loadingLinkList, setLoadingLinkList] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkOnlyUnassigned, setLinkOnlyUnassigned] = useState(true);
  const [selectedExpIds, setSelectedExpIds] = useState<Set<number>>(new Set());

  // Instant optimistic stats overlay so cards & sheets update at 0ms
  const [optimisticStats, setOptimisticStats] = useState<
    Record<number, { total_paid?: number; personal_spent?: number; expense_count?: number; status?: TrackerStatus }>
  >({});
  const trackersRef = useRef(trackers);
  trackersRef.current = trackers;

  useBackHandler(formOpen, () => setFormOpen(false));
  useBackHandler(linkOpen, () => setLinkOpen(false));
  useBackHandler(Boolean(detailTrackerId) && !linkOpen, () => setDetailTrackerId(null));

  const effectiveTrackers = useMemo(
    () =>
      trackers.map((t) => {
        const ov = optimisticStats[t.id];
        return ov ? { ...t, ...ov } : t;
      }),
    [trackers, optimisticStats]
  );

  // Clear optimistic stats once fresh server trackers arrive
  useEffect(() => {
    setOptimisticStats({});
  }, [trackers]);

  useEffect(() => {
    if (initialSelectedTrackerId) {
      setDetailTrackerId(initialSelectedTrackerId);
    }
  }, [initialSelectedTrackerId]);

  const loadDetail = useCallback(
    async (id: number, background = false) => {
      if (!background) setLoadingDetail(true);
      try {
        const res = await apiFetch<TrackerDetailSummary>(`/api/trackers/${id}/summary`);
        setCachedTrackerDetail(userId, id, res);
        setDetail((prev) => (prev && prev.tracker.id !== id ? prev : res));
      } catch (err) {
        if (!background) {
          setError(err instanceof Error ? err.message : 'Failed to load collection details.');
        }
      } finally {
        if (!background) setLoadingDetail(false);
      }
    },
    [userId]
  );

  useEffect(() => {
    if (!detailTrackerId) {
      setDetail(null);
      setLoadingDetail(false);
      return;
    }

    const tracker = trackersRef.current.find((t) => t.id === detailTrackerId);
    const cachedDetail = getCachedTrackerDetail(userId, detailTrackerId);

    if (cachedDetail) {
      setDetail(
        tracker
          ? {
              ...cachedDetail,
              tracker: { ...tracker, ...cachedDetail.tracker },
            }
          : cachedDetail
      );
      setLoadingDetail(false);
      if (
        !tracker ||
        (cachedDetail.tracker.expense_count === tracker.expense_count &&
          Math.abs(cachedDetail.tracker.personal_spent - tracker.personal_spent) < 0.01)
      ) {
        return;
      }
      void loadDetail(detailTrackerId, true);
      return;
    }

    if (tracker && tracker.expense_count === 0) {
      const emptyDetail: TrackerDetailSummary = {
        tracker,
        categoryBreakdown: [],
        expenses: [],
      };
      setCachedTrackerDetail(userId, detailTrackerId, emptyDetail);
      setDetail(emptyDetail);
      setLoadingDetail(false);
      return;
    }

    const cachedTxs = getCachedTransactions(userId);
    if (tracker && cachedTxs) {
      const matched = cachedTxs.transactions.filter(
        (tx) => tx.tx_type === 'expense' && tx.tracker_id === detailTrackerId
      );
      const derived = computeDetailSummary(tracker, matched);
      setCachedTrackerDetail(userId, detailTrackerId, derived);
      setDetail(derived);
      setLoadingDetail(false);
      if (matched.length === tracker.expense_count) {
        return;
      }
      void loadDetail(detailTrackerId, true);
      return;
    }

    setDetail(null);
    void loadDetail(detailTrackerId, false);
  }, [detailTrackerId, userId, loadDetail]);

  const filteredTrackers = useMemo(() => {
    const byStatus =
      statusFilter === 'all'
        ? effectiveTrackers
        : effectiveTrackers.filter((t) => t.status === statusFilter);
    const q = collectionSearch.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((t) =>
      `${t.name} ${t.kind} ${t.notes || ''}`.toLowerCase().includes(q)
    );
  }, [effectiveTrackers, statusFilter, collectionSearch]);

  const statusCounts = useMemo(
    () => ({
      active: effectiveTrackers.filter((t) => t.status === 'active').length,
      completed: effectiveTrackers.filter((t) => t.status === 'completed').length,
      all: effectiveTrackers.length,
    }),
    [effectiveTrackers]
  );

  const openCreateModal = () => {
    setEditingTracker(null);
    setName('');
    setKind('trip');
    setBudgetAmount('');
    setStartDate('');
    setEndDate('');
    setNotes('');
    setError(null);
    setFormOpen(true);
  };

  const openEditModal = (t: ExpenseTracker) => {
    setEditingTracker(t);
    setName(t.name);
    setKind(t.kind);
    setBudgetAmount(t.budget_amount > 0 ? String(t.budget_amount) : '');
    setStartDate(t.start_date || '');
    setEndDate(t.end_date || '');
    setNotes(t.notes || '');
    setError(null);
    setFormOpen(true);
  };

  const handleSaveTracker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Collection name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const payload = {
        name: name.trim(),
        kind,
        budget_amount: budgetAmount === '' ? 0 : Number(budgetAmount),
        start_date: startDate,
        end_date: endDate,
        notes: notes.trim(),
      };
      if (editingTracker) {
        await apiFetch(`/api/trackers/${editingTracker.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSuccess(`Updated "${payload.name}".`);
      } else {
        await apiFetch('/api/trackers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSuccess(`Created "${payload.name}".`);
      }
      hapticSuccess();
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save collection.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (t: ExpenseTracker, nextStatus: TrackerStatus) => {
    setError(null);
    setOptimisticStats((prev) => ({
      ...prev,
      [t.id]: { ...(prev[t.id] || {}), status: nextStatus },
    }));
    setDetail((prev) =>
      prev && prev.tracker.id === t.id
        ? { ...prev, tracker: { ...prev.tracker, status: nextStatus } }
        : prev
    );
    setSuccess(`Marked "${t.name}" as ${nextStatus}.`);
    try {
      await apiFetch(`/api/trackers/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      void onRefresh();
    } catch (err) {
      setOptimisticStats((prev) => {
        const next = { ...prev };
        delete next[t.id];
        return next;
      });
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleDeleteTracker = async (t: ExpenseTracker) => {
    if (!window.confirm(`Delete "${t.name}"? Your expenses will remain in Activity.`)) {
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/trackers/${t.id}`, { method: 'DELETE' });
      if (detailTrackerId === t.id) setDetailTrackerId(null);
      setSuccess(`Deleted "${t.name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete collection.');
    }
  };

  const openLinkExpenses = async () => {
    setLinkOpen(true);
    setLinkSearch('');
    setSelectedExpIds(new Set());
    const cached = getCachedTransactions(userId);
    if (cached) {
      setAllExpenses(cached.transactions.filter((t) => t.tx_type === 'expense'));
      setLoadingLinkList(false);
      return;
    }
    const inFlight = getInFlightTransactionsFetch(userId);
    setLoadingLinkList(true);
    try {
      const res = inFlight
        ? await inFlight
        : await apiFetch<{ transactions: UnifiedTransaction[] }>(
            '/api/transactions?type=expense&month=all'
          );
      setAllExpenses((res.transactions || []).filter((t) => t.tx_type === 'expense'));
    } catch {
      // ignore
    } finally {
      setLoadingLinkList(false);
    }
  };

  const handleLinkSelected = () => {
    if (!detailTrackerId || !detail || selectedExpIds.size === 0) return;
    const trackerId = detailTrackerId;
    const ids = Array.from(selectedExpIds);
    const idSet = new Set(ids);
    const prevDetail = detail;
    const prevExpenses = allExpenses;

    const existingIds = new Set(detail.expenses.map((e) => e.id));
    const newlyLinked = allExpenses
      .filter((tx) => idSet.has(tx.id) && !existingIds.has(tx.id))
      .map((tx) => ({ ...tx, tracker_id: trackerId, tracker_name: detail.tracker.name }));

    const nextDetail = computeDetailSummary(detail.tracker, [...detail.expenses, ...newlyLinked]);
    setDetail(nextDetail);
    setCachedTrackerDetail(userId, trackerId, nextDetail);
    setAllExpenses((prev) =>
      prev.map((tx) =>
        idSet.has(tx.id) ? { ...tx, tracker_id: trackerId, tracker_name: detail.tracker.name } : tx
      )
    );
    patchCachedTransactionTrackers(userId, ids, trackerId, detail.tracker.name);
    setOptimisticStats((prev) => ({
      ...prev,
      [trackerId]: {
        ...(prev[trackerId] || {}),
        total_paid: nextDetail.tracker.total_paid,
        personal_spent: nextDetail.tracker.personal_spent,
        expense_count: nextDetail.tracker.expense_count,
      },
    }));
    hapticSuccess();
    setLinkOpen(false);
    setSelectedExpIds(new Set());
    setSuccess(`Added ${ids.length} ${ids.length === 1 ? 'expense' : 'expenses'} to ${detail.tracker.name}.`);

    void apiFetch(`/api/trackers/${trackerId}/link-expenses`, {
      method: 'POST',
      body: JSON.stringify({ expenseIds: ids, action: 'link' }),
    })
      .then(() => {
        void onRefresh();
      })
      .catch((err) => {
        setDetail(prevDetail);
        setCachedTrackerDetail(userId, trackerId, prevDetail);
        setAllExpenses(prevExpenses);
        setError(err instanceof Error ? err.message : 'Failed to link expenses.');
      });
  };

  const handleUnlinkExpense = (expenseId: number) => {
    if (!detailTrackerId || !detail) return;
    const trackerId = detailTrackerId;
    const prevDetail = detail;

    const nextExpenses = detail.expenses.filter((tx) => tx.id !== expenseId);
    const nextDetail = computeDetailSummary(detail.tracker, nextExpenses);
    setDetail(nextDetail);
    setCachedTrackerDetail(userId, trackerId, nextDetail);
    patchCachedTransactionTrackers(userId, [expenseId], null, '');
    setAllExpenses((prev) =>
      prev.map((tx) => (tx.id === expenseId ? { ...tx, tracker_id: null, tracker_name: '' } : tx))
    );
    setOptimisticStats((prev) => ({
      ...prev,
      [trackerId]: {
        ...(prev[trackerId] || {}),
        total_paid: nextDetail.tracker.total_paid,
        personal_spent: nextDetail.tracker.personal_spent,
        expense_count: nextDetail.tracker.expense_count,
      },
    }));

    void apiFetch(`/api/trackers/${trackerId}/link-expenses`, {
      method: 'POST',
      body: JSON.stringify({ expenseIds: [expenseId], action: 'unlink' }),
    })
      .then(() => {
        void onRefresh();
      })
      .catch((err) => {
        setDetail(prevDetail);
        setCachedTrackerDetail(userId, trackerId, prevDetail);
        patchCachedTransactionTrackers(userId, [expenseId], trackerId, prevDetail.tracker.name);
        setError(err instanceof Error ? err.message : 'Failed to remove expense.');
      });
  };

  const linkCandidates = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    return allExpenses
      .filter((tx) => tx.tracker_id !== detailTrackerId)
      .filter((tx) => (linkOnlyUnassigned ? !tx.tracker_id : true))
      .filter((tx) => {
        if (!q) return true;
        return `${tx.description || ''} ${tx.category_name || ''} ${tx.subcategory || ''} ${tx.amount}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 60);
  }, [allExpenses, detailTrackerId, linkSearch, linkOnlyUnassigned]);

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="p-1 bg-[#e4dfd3] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-transparent rounded-2xl flex items-center w-full sm:w-auto text-xs font-bold">
          {(['active', 'completed', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`flex-1 sm:flex-initial px-3.5 py-2 rounded-xl capitalize transition-all ${
                statusFilter === tab
                  ? 'bg-[#fcfbf8] dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab} ({statusCounts[tab]})
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs active:scale-95 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Collection</span>
        </button>
      </div>

      {effectiveTrackers.length > 4 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search collections..."
            value={collectionSearch}
            onChange={(e) => setCollectionSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-2 text-xs bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {filteredTrackers.length === 0 ? (
        <div className="p-8 text-center bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl space-y-2">
          <FolderKanban className="w-7 h-7 mx-auto text-indigo-500 opacity-80" />
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            No {statusFilter === 'all' ? '' : statusFilter} collections yet
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            Group expenses for a trip, project, or special occasion while keeping your category totals intact.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredTrackers.map((t) => {
            const hasBudget = t.budget_amount > 0;
            const pct = hasBudget ? Math.min(100, Math.round((t.personal_spent / t.budget_amount) * 100)) : 0;
            const isOver = hasBudget && t.personal_spent > t.budget_amount;
            const hasOutOfPocketDiff = Math.abs(t.total_paid - t.personal_spent) > 0.01;
            const dateLabel =
              t.start_date && t.end_date
                ? `${formatDateShort(t.start_date)} – ${formatDateShort(t.end_date)}`
                : t.start_date
                ? `From ${formatDateShort(t.start_date)}`
                : '';

            return (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                onClick={() => setDetailTrackerId(t.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDetailTrackerId(t.id);
                  }
                }}
                className="p-4 rounded-2xl bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] shadow-xs flex flex-col justify-between gap-3 hover:border-indigo-400 dark:hover:border-indigo-500/40 active:scale-[0.99] transition-all cursor-pointer text-left"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                        <KindIcon kind={t.kind} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-slate-900 dark:text-white truncate">
                          {t.name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                          <span className="capitalize">{t.kind}</span>
                          <span>•</span>
                          <span>{t.expense_count} {t.expense_count === 1 ? 'item' : 'items'}</span>
                          {dateLabel && (
                            <>
                              <span>•</span>
                              <span className="truncate">{dateLabel}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditModal(t);
                        }}
                        className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg"
                        title="Edit Collection"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteTracker(t);
                        }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                        title="Delete Collection"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="text-xl font-black font-mono-num text-slate-900 dark:text-white">
                      {formatINR(t.personal_spent)}
                    </div>
                    {hasOutOfPocketDiff && (
                      <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                        Total paid: {formatINR(t.total_paid)}
                      </div>
                    )}
                  </div>

                  {hasBudget && (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            isOver ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-indigo-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                        <span className={isOver ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                          {pct}% of {formatINR(t.budget_amount)}
                        </span>
                        <span>
                          {isOver
                            ? `Over ${formatINR(t.personal_spent - t.budget_amount)}`
                            : `${formatINR(t.budget_amount - t.personal_spent)} left`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-2.5 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between text-[11px]">
                  {statusFilter === 'all' ? (
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold capitalize ${
                        t.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {t.status}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                      Tap for breakdown
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddExpenseToTracker(t.id);
                    }}
                    className="inline-flex items-center gap-1 font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Expense</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Collection Modal */}
      {formOpen && (
        <BottomSheetModal
          onClose={() => setFormOpen(false)}
          maxWidthClass="sm:max-w-md"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel={editingTracker ? 'Edit Collection' : 'New Collection'}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {editingTracker ? 'Edit Collection' : 'New Collection'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveTracker} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Collection Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Goa Trip, Home Repair, Wedding"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Type
                </label>
                <AppSelect
                  title="Collection Type"
                  value={kind}
                  onChange={(v) => setKind(v as TrackerKind)}
                  options={KIND_OPTIONS}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Budget Cap (₹, optional)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="e.g., 15000"
                  value={budgetAmount}
                  onChange={(e) => setBudgetAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Start Date (optional)
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  End Date (optional)
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes (optional)
              </label>
              <input
                type="text"
                placeholder="Optional notes or details"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
              >
                {submitting ? 'Saving...' : editingTracker ? 'Save Changes' : 'Create Collection'}
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Collection Detail Sheet */}
      {detailTrackerId && (
        <BottomSheetModal
          onClose={() => setDetailTrackerId(null)}
          maxWidthClass="sm:max-w-lg"
          maxHeightClass="max-h-[88dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-4"
          ariaLabel="Collection Breakdown"
        >
          {loadingDetail && !detail ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading collection...</span>
            </div>
          ) : detail ? (
            <>
              <div className="flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                      <KindIcon kind={detail.tracker.kind} className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                      {detail.tracker.name}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Your Spend:{' '}
                    <strong className="font-mono-num text-slate-900 dark:text-white">
                      {formatINR(detail.tracker.personal_spent)}
                    </strong>
                    {detail.tracker.budget_amount > 0
                      ? ` of ${formatINR(detail.tracker.budget_amount)}`
                      : ''}
                    {Math.abs(detail.tracker.total_paid - detail.tracker.personal_spent) > 0.01
                      ? ` • Total paid ${formatINR(detail.tracker.total_paid)}`
                      : ''}
                  </p>
                  {detail.tracker.budget_amount > 0 && (() => {
                    const bPct = Math.min(
                      100,
                      Math.round((detail.tracker.personal_spent / detail.tracker.budget_amount) * 100)
                    );
                    const bOver = detail.tracker.personal_spent > detail.tracker.budget_amount;
                    return (
                      <div className="mt-2 h-1.5 w-full bg-[#e8e3d8] dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            bOver ? 'bg-rose-500' : bPct >= 80 ? 'bg-amber-500' : 'bg-indigo-500'
                          }`}
                          style={{ width: `${bPct}%` }}
                        />
                      </div>
                    );
                  })()}
                  {detail.tracker.notes && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                      {detail.tracker.notes}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(detail.tracker)}
                    className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg"
                    title="Edit Collection"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteTracker(detail.tracker)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                    title="Delete Collection"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTrackerId(null)}
                    className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Uniform Action Strip */}
              <div className="grid grid-cols-3 gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const id = detail.tracker.id;
                    setDetailTrackerId(null);
                    onAddExpenseToTracker(id);
                  }}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => void openLinkExpenses()}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl"
                >
                  <Link2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="truncate">Link</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleToggleStatus(
                      detail.tracker,
                      detail.tracker.status === 'active' ? 'completed' : 'active'
                    )
                  }
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">
                    {detail.tracker.status === 'active' ? 'Complete' : 'Reopen'}
                  </span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-4 pr-1">
                {/* Category Breakdown inside Tracker */}
                {detail.categoryBreakdown.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-[#ede9df]/70 dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-700/80 space-y-2.5">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Breakdown by Category
                    </div>
                    {detail.categoryBreakdown.map((cat) => {
                      const sharePct =
                        detail.tracker.personal_spent > 0
                          ? Math.round((cat.personal_spent / detail.tracker.personal_spent) * 100)
                          : 0;
                      return (
                        <div key={cat.category_id} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {cat.category_name}{' '}
                              <span className="text-[10px] text-slate-500 font-normal">({cat.count})</span>
                            </span>
                            <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                              {formatINR(cat.personal_spent)}{' '}
                              <span className="text-[10px] text-slate-500 font-normal">({sharePct}%)</span>
                            </span>
                          </div>
                          <div className="h-1.5 bg-[#dcd6c8] dark:bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-500 rounded-full"
                              style={{ width: `${Math.min(100, sharePct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Linked Expenses List */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Expenses ({detail.expenses.length})
                  </div>
                  {detail.expenses.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No expenses linked yet. Tap "Add Expense" or "Link Existing".
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06] bg-[#fcfbf8] dark:bg-slate-900/40 rounded-2xl border border-[#d9d2c5] dark:border-white/[0.06]">
                      {detail.expenses.map((tx) => {
                        const personal = tx.personal_amount ?? tx.amount;
                        const isSplit = tx.split_mode && tx.split_mode !== 'NONE';
                        return (
                          <div key={tx.uid} className="p-3 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white truncate">
                                {tx.description}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {formatDateShort(tx.date)} • {tx.category_name}
                                {tx.subcategory ? ` • ${tx.subcategory}` : ''}
                                {isSplit ? ` • Paid ${formatINR(tx.amount)}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">
                                -{formatINR(personal)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleUnlinkExpense(tx.id)}
                                className="p-1 text-slate-400 hover:text-amber-600 rounded-lg"
                                title="Remove from collection"
                              >
                                <Unlink className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </BottomSheetModal>
      )}

      {/* Link Existing Expenses Modal */}
      {linkOpen && (
        <BottomSheetModal
          onClose={() => setLinkOpen(false)}
          maxWidthClass="sm:max-w-md"
          maxHeightClass="max-h-[82dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-3"
          ariaLabel="Link Existing Expenses"
        >
          <div className="flex items-center justify-between shrink-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Link Existing Expenses
            </h3>
            <button
              type="button"
              onClick={() => setLinkOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search description, category, amount..."
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
              />
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLinkOnlyUnassigned(true)}
                  className={`px-2.5 py-1 rounded-full font-semibold border transition-colors ${
                    linkOnlyUnassigned
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-[#fcfbf8] dark:bg-slate-800 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Unlinked only
                </button>
                <button
                  type="button"
                  onClick={() => setLinkOnlyUnassigned(false)}
                  className={`px-2.5 py-1 rounded-full font-semibold border transition-colors ${
                    !linkOnlyUnassigned
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-[#fcfbf8] dark:bg-slate-800 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  All expenses
                </button>
              </div>
              {linkCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedExpIds.size > 0) {
                      setSelectedExpIds(new Set());
                    } else {
                      setSelectedExpIds(new Set(linkCandidates.map((tx) => tx.id)));
                    }
                  }}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {selectedExpIds.size > 0 ? 'Clear' : 'Select all'}
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
            {loadingLinkList ? (
              <div className="py-8 text-center text-xs text-slate-500">Loading expenses...</div>
            ) : linkCandidates.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No matching expenses found.</div>
            ) : (
              linkCandidates.map((tx) => {
                const checked = selectedExpIds.has(tx.id);
                return (
                  <button
                    key={tx.uid}
                    type="button"
                    onClick={() => {
                      setSelectedExpIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(tx.id)) next.delete(tx.id);
                        else next.add(tx.id);
                        return next;
                      });
                    }}
                    className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 text-xs transition-all ${
                      checked
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500'
                        : 'bg-[#fcfbf8] dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                          checked
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {tx.description}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {formatDateShort(tx.date)} • {tx.category_name}
                          {tx.tracker_name ? ` • In: ${tx.tracker_name}` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono-num font-bold text-slate-900 dark:text-white shrink-0">
                      {formatINR(tx.personal_amount ?? tx.amount)}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 shrink-0">
            <span className="text-xs text-slate-500">{selectedExpIds.size} selected</span>
            <button
              type="button"
              disabled={selectedExpIds.size === 0}
              onClick={handleLinkSelected}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl"
            >
              Add to Collection{selectedExpIds.size > 0 ? ` (${selectedExpIds.size})` : ''}
            </button>
          </div>
        </BottomSheetModal>
      )}
    </div>
  );
};
