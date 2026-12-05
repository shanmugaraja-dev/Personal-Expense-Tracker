import React, { useEffect, useMemo, useState } from 'react';
import {
  Plane,
  Stethoscope,
  Sparkles,
  Briefcase,
  Tag,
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
import { apiFetch, formatDateShort, formatINR } from '../lib/format';
import { getCachedTransactions } from '../lib/cache';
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
  { value: 'medical', label: 'Medical / Treatment' },
  { value: 'event', label: 'Event / Function' },
  { value: 'project', label: 'Project / Home' },
  { value: 'custom', label: 'Custom Tracker' },
];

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
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add / Edit Tracker Modal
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
  const [selectedExpIds, setSelectedExpIds] = useState<Set<number>>(new Set());

  useBackHandler(formOpen, () => setFormOpen(false));
  useBackHandler(linkOpen, () => setLinkOpen(false));
  useBackHandler(Boolean(detailTrackerId) && !linkOpen, () => setDetailTrackerId(null));

  useEffect(() => {
    if (initialSelectedTrackerId) {
      setDetailTrackerId(initialSelectedTrackerId);
    }
  }, [initialSelectedTrackerId]);

  const loadDetail = async (id: number) => {
    setLoadingDetail(true);
    try {
      const res = await apiFetch<TrackerDetailSummary>(`/api/trackers/${id}/summary`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tracker details.');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    if (detailTrackerId) {
      void loadDetail(detailTrackerId);
    } else {
      setDetail(null);
    }
  }, [detailTrackerId, trackers]);

  const filteredTrackers = useMemo(() => {
    if (statusFilter === 'all') return trackers;
    return trackers.filter((t) => t.status === statusFilter);
  }, [trackers, statusFilter]);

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
      setError('Tracker name is required.');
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
        setSuccess(`Created tracker "${payload.name}".`);
      }
      hapticSuccess();
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tracker.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (t: ExpenseTracker, nextStatus: TrackerStatus) => {
    setError(null);
    try {
      await apiFetch(`/api/trackers/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      setSuccess(`Marked "${t.name}" as ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tracker status.');
    }
  };

  const handleDeleteTracker = async (t: ExpenseTracker) => {
    if (!window.confirm(`Delete tracker "${t.name}"? Linked expenses will remain in your ledger.`)) {
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/trackers/${t.id}`, { method: 'DELETE' });
      if (detailTrackerId === t.id) setDetailTrackerId(null);
      setSuccess(`Deleted tracker "${t.name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete tracker.');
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
    setLoadingLinkList(true);
    try {
      const res = await apiFetch<{ transactions: UnifiedTransaction[] }>(
        '/api/transactions?type=expense&month=all'
      );
      setAllExpenses(res.transactions || []);
    } catch {
      // ignore
    } finally {
      setLoadingLinkList(false);
    }
  };

  const handleLinkSelected = async () => {
    if (!detailTrackerId || selectedExpIds.size === 0) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/trackers/${detailTrackerId}/link-expenses`, {
        method: 'POST',
        body: JSON.stringify({ expenseIds: Array.from(selectedExpIds), action: 'link' }),
      });
      hapticSuccess();
      setLinkOpen(false);
      await Promise.all([onRefresh(), loadDetail(detailTrackerId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link expenses.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlinkExpense = async (expenseId: number) => {
    if (!detailTrackerId) return;
    try {
      await apiFetch(`/api/trackers/${detailTrackerId}/link-expenses`, {
        method: 'POST',
        body: JSON.stringify({ expenseIds: [expenseId], action: 'unlink' }),
      });
      await Promise.all([onRefresh(), loadDetail(detailTrackerId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlink expense.');
    }
  };

  const linkCandidates = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    return allExpenses
      .filter((tx) => tx.tracker_id !== detailTrackerId)
      .filter((tx) => {
        if (!q) return true;
        return `${tx.description || ''} ${tx.category_name || ''} ${tx.subcategory || ''} ${tx.amount}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 60);
  }, [allExpenses, detailTrackerId, linkSearch]);

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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
              {tab}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs active:scale-95 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Trip / Event Tracker</span>
        </button>
      </div>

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
          <Plane className="w-7 h-7 mx-auto text-indigo-500 opacity-80" />
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            No {statusFilter === 'all' ? '' : statusFilter} trackers yet
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            Group expenses for a trip (e.g. Tirupati Trip), medical treatment (e.g. Dental), or event while keeping food, travel & ticket breakdowns intact.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredTrackers.map((t) => {
            const hasBudget = t.budget_amount > 0;
            const pct = hasBudget ? Math.min(100, Math.round((t.personal_spent / t.budget_amount) * 100)) : 0;
            const isOver = hasBudget && t.personal_spent > t.budget_amount;
            const hasOutOfPocketDiff = Math.abs(t.total_paid - t.personal_spent) > 0.01;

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
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <span className="capitalize">{t.kind}</span>
                          <span>•</span>
                          <span>{t.expense_count} items</span>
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
                        title="Edit Tracker"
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
                        title="Delete Tracker"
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
                        Paid out-of-pocket: {formatINR(t.total_paid)}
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

                <div className="pt-2 border-t border-slate-200/80 dark:border-white/[0.06] flex items-center justify-between text-[11px]">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold capitalize ${
                      t.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {t.status}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddExpenseToTracker(t.id);
                    }}
                    className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    + Add Expense
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Tracker Modal */}
      {formOpen && (
        <BottomSheetModal
          onClose={() => setFormOpen(false)}
          maxWidthClass="sm:max-w-md"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel={editingTracker ? 'Edit Tracker' : 'New Tracker'}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {editingTracker ? 'Edit Tracker' : 'New Trip / Event Tracker'}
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
                Tracker Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Tirupati Trip, Dental Treatment"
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
                  title="Tracker Type"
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
                placeholder="Itinerary, clinic name, etc."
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
                {submitting ? 'Saving...' : editingTracker ? 'Save Changes' : 'Create Tracker'}
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Tracker Detail Sheet */}
      {detailTrackerId && (
        <BottomSheetModal
          onClose={() => setDetailTrackerId(null)}
          maxWidthClass="sm:max-w-lg"
          maxHeightClass="max-h-[88dvh]"
          scrollableBody={false}
          panelClassName="p-5 pt-1 sm:pt-5 space-y-4"
          ariaLabel="Tracker Breakdown"
        >
          {loadingDetail && !detail ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading breakdown...</span>
            </div>
          ) : detail ? (
            <>
              <div className="flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <KindIcon kind={detail.tracker.kind} className="w-4 h-4 text-indigo-500 shrink-0" />
                    <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                      {detail.tracker.name}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Personal Total:{' '}
                    <strong className="font-mono-num text-slate-900 dark:text-white">
                      {formatINR(detail.tracker.personal_spent)}
                    </strong>
                    {detail.tracker.budget_amount > 0
                      ? ` of ${formatINR(detail.tracker.budget_amount)} budget`
                      : ''}
                    {Math.abs(detail.tracker.total_paid - detail.tracker.personal_spent) > 0.01
                      ? ` • Paid ${formatINR(detail.tracker.total_paid)}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailTrackerId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Action Strip */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const id = detail.tracker.id;
                    setDetailTrackerId(null);
                    onAddExpenseToTracker(id);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Expense</span>
                </button>
                <button
                  type="button"
                  onClick={() => void openLinkExpenses()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl"
                >
                  <Link2 className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Link Existing</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleToggleStatus(
                      detail.tracker,
                      detail.tracker.status === 'active' ? 'completed' : 'active'
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl"
                >
                  <span>{detail.tracker.status === 'active' ? 'Mark Completed' : 'Reopen'}</span>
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
                                onClick={() => void handleUnlinkExpense(tx.id)}
                                className="p-1 text-slate-400 hover:text-amber-600 rounded-lg"
                                title="Remove from tracker"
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

          <div className="relative shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search description, category, amount..."
              value={linkSearch}
              onChange={(e) => setLinkSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
            />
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
                          {tx.tracker_name ? ` • Currently: ${tx.tracker_name}` : ''}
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
              disabled={submitting || selectedExpIds.size === 0}
              onClick={() => void handleLinkSelected()}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl"
            >
              {submitting ? 'Linking...' : 'Attach to Tracker'}
            </button>
          </div>
        </BottomSheetModal>
      )}
    </div>
  );
};
