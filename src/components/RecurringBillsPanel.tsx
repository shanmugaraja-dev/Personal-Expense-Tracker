import React, { useMemo, useState } from 'react';
import {
  Repeat,
  Plus,
  CheckCircle2,
  Pencil,
  Trash2,
  Pause,
  Play,
  SkipForward,
  RotateCcw,
  Bell,
  Building2,
  CreditCard as CreditCardIcon,
  X,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type {
  BankAccount,
  CategorySummary,
  CreditCard,
  RecurringBill,
  RecurringBillSummary,
} from '../types';
import { apiFetch, formatDateShort, formatINR } from '../lib/format';
import { useBackHandler } from '../lib/backNav';
import { BottomSheetModal } from './BottomSheetModal';
import { AppSelect } from './AppSelect';
import { useFeedback } from './AppFeedback';
import { ConfirmRecurringBillSheet } from './ConfirmRecurringBillSheet';

interface RecurringBillsPanelProps {
  bills: RecurringBill[];
  summary?: RecurringBillSummary;
  bankAccounts: BankAccount[];
  creditCards: CreditCard[];
  categories: CategorySummary[];
  onRefresh: () => Promise<void>;
}

const REMIND_OPTIONS = [
  { value: '0', label: 'On due date only' },
  { value: '1', label: '1 day before due date' },
  { value: '2', label: '2 days before due date' },
  { value: '3', label: '3 days before due date' },
  { value: '5', label: '5 days before due date' },
  { value: '7', label: '7 days before due date' },
];

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

function statusPill(bill: RecurringBill): { label: string; classes: string } {
  switch (bill.status) {
    case 'OVERDUE':
      return {
        label: `Overdue ${Math.abs(bill.days_until_due)}d`,
        classes: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300',
      };
    case 'DUE_TODAY':
      return {
        label: 'Due Today',
        classes: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300',
      };
    case 'UPCOMING':
      return {
        label: `Due in ${bill.days_until_due}d`,
        classes: 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300',
      };
    case 'PAID':
      return {
        label: 'Paid This Month',
        classes: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
      };
    case 'SKIPPED':
      return {
        label: 'Skipped',
        classes: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
      };
    case 'PAUSED':
      return {
        label: 'Paused',
        classes: 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
      };
    default:
      return {
        label: `Due ${ordinalDay(bill.effective_due_day)}`,
        classes: 'bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
  }
}

export const RecurringBillsPanel: React.FC<RecurringBillsPanelProps> = ({
  bills,
  summary,
  bankAccounts,
  creditCards,
  categories,
  onRefresh,
}) => {
  const { showToast, confirm } = useFeedback();

  const [formOpen, setFormOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<RecurringBill | null>(null);
  const [confirmingBill, setConfirmingBill] = useState<RecurringBill | null>(null);
  useBackHandler(formOpen, () => setFormOpen(false));
  useBackHandler(Boolean(confirmingBill), () => setConfirmingBill(null));

  // Form state
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'BANK' | 'CREDIT_CARD'>('BANK');
  const [bankAccountId, setBankAccountId] = useState('');
  const [creditCardId, setCreditCardId] = useState('');
  const [dueDay, setDueDay] = useState('5');
  const [remindDaysBefore, setRemindDaysBefore] = useState('2');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const computedSummary = useMemo<RecurringBillSummary>(() => {
    if (summary) return summary;
    return bills.reduce<RecurringBillSummary>(
      (acc, b) => {
        if (b.is_active !== 1) return acc;
        acc.activeCount += 1;
        if (!b.is_skipped_this_month) acc.monthlyTotal += b.amount;
        if (b.is_paid_this_month) acc.paidTotal += b.last_paid_amount ?? b.amount;
        else if (!b.is_skipped_this_month) acc.remainingTotal += b.amount;
        if (b.needs_confirmation) {
          acc.dueCount += 1;
          if (b.status === 'OVERDUE') acc.overdueCount += 1;
        }
        return acc;
      },
      { activeCount: 0, monthlyTotal: 0, paidTotal: 0, remainingTotal: 0, dueCount: 0, overdueCount: 0 }
    );
  }, [bills, summary]);

  const openCreateModal = () => {
    setEditingBill(null);
    setTitle('');
    setAmount('');
    setCategoryId(String(categories[0]?.id || ''));
    setPaymentMethod('BANK');
    setBankAccountId(String(bankAccounts[0]?.id || ''));
    setCreditCardId(String(creditCards[0]?.id || ''));
    setDueDay('5');
    setRemindDaysBefore('2');
    setNotes('');
    setError(null);
    setFormOpen(true);
  };

  const openEditModal = (bill: RecurringBill) => {
    setEditingBill(bill);
    setTitle(bill.title);
    setAmount(String(bill.amount));
    setCategoryId(String(bill.category_id));
    setPaymentMethod(
      bill.payment_method === 'CREDIT_CARD' && creditCards.length > 0 ? 'CREDIT_CARD' : 'BANK'
    );
    setBankAccountId(String(bill.bank_account_id || bankAccounts[0]?.id || ''));
    setCreditCardId(String(bill.credit_card_id || creditCards[0]?.id || ''));
    setDueDay(String(bill.due_day));
    setRemindDaysBefore(String(bill.remind_days_before ?? 2));
    setNotes(bill.notes || '');
    setError(null);
    setFormOpen(true);
  };

  const handleSaveBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Bill or subscription name is required.');
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Amount must be greater than zero.');
      return;
    }
    if (!categoryId) {
      setError('Please select a category.');
      return;
    }
    if (paymentMethod === 'BANK' && !bankAccountId) {
      setError('Please select a bank account.');
      return;
    }
    if (paymentMethod === 'CREDIT_CARD' && !creditCardId) {
      setError('Please select a credit card.');
      return;
    }

    const payload = {
      title: title.trim(),
      amount: amt,
      category_id: Number(categoryId),
      payment_method: paymentMethod,
      bank_account_id: paymentMethod === 'BANK' ? Number(bankAccountId) : null,
      credit_card_id: paymentMethod === 'CREDIT_CARD' ? Number(creditCardId) : null,
      due_day: Math.min(31, Math.max(1, Math.floor(Number(dueDay) || 1))),
      remind_days_before: Math.min(14, Math.max(0, Math.floor(Number(remindDaysBefore) || 0))),
      notes: notes.trim(),
    };

    setSubmitting(true);
    try {
      if (editingBill) {
        await apiFetch(`/api/recurring-bills/${editingBill.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast(`Updated "${payload.title}"`);
      } else {
        await apiFetch('/api/recurring-bills', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(`Added recurring bill "${payload.title}"`);
      }
      setFormOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save recurring bill.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePatchAction = async (
    bill: RecurringBill,
    action: 'skip' | 'unskip' | 'toggle_active',
    successMsg: string
  ) => {
    setBusyId(bill.id);
    try {
      await apiFetch(`/api/recurring-bills/${bill.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      showToast(successMsg);
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteBill = async (bill: RecurringBill) => {
    const ok = await confirm({
      title: `Delete "${bill.title}"?`,
      message: 'Previously recorded expenses will remain in your transaction history.',
      confirmLabel: 'Delete Bill',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(bill.id);
    try {
      await apiFetch(`/api/recurring-bills/${bill.id}`, { method: 'DELETE' });
      showToast(`Deleted "${bill.title}"`);
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete bill.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const dueBills = bills.filter((b) => b.needs_confirmation);

  return (
    <div className="space-y-4">
      {/* Summary Hero Card */}
      <div className="bg-gradient-to-br from-[#fcfbf8] via-[#f6f2e8] to-[#ede7d9] dark:from-[#111827] dark:via-[#111827] dark:to-indigo-950/30 border border-[#d9d2c5] dark:border-white/[0.08] rounded-3xl p-4 sm:p-6 shadow-sm shadow-stone-300/30 dark:shadow-none space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
              <Repeat className="w-3.5 h-3.5" />
              <span>Recurring Payments</span>
            </div>
            <div className="text-2xl font-black font-mono-num text-slate-900 dark:text-white mt-1">
              {formatINR(computedSummary.monthlyTotal)}
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 ml-1.5">
                / month
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs active:scale-95 transition-all shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Bill</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#d9d2c5]/70 dark:border-white/[0.08]">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Paid</div>
            <div className="text-sm font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400">
              {formatINR(computedSummary.paidTotal)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Remaining</div>
            <div className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white">
              {formatINR(computedSummary.remainingTotal)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Needs Confirm</div>
            <div
              className={`text-sm font-extrabold font-mono-num ${
                computedSummary.overdueCount > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : computedSummary.dueCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              {computedSummary.dueCount} {computedSummary.dueCount === 1 ? 'bill' : 'bills'}
            </div>
          </div>
        </div>
      </div>

      {/* Due Confirmation Banner */}
      {dueBills.length > 0 && (
        <div className="bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800/60 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
            <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              {dueBills.length} {dueBills.length === 1 ? 'payment needs' : 'payments need'} paid
              confirmation
            </span>
          </div>
          <p className="text-[11px] text-amber-800/85 dark:text-amber-300/80">
            Tap Confirm Paid to log the expense (or mark it already logged) so balances stay accurate.
          </p>
        </div>
      )}

      {/* Bills List */}
      {bills.length === 0 ? (
        <div className="bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] rounded-2xl p-6 text-center space-y-3">
          <div className="w-11 h-11 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <Repeat className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No recurring payments yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
              Add rent, subscriptions, SIPs, or utility bills to get due reminders and one-tap paid
              confirmations.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Add First Recurring Bill</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {bills.map((bill) => {
            const pill = statusPill(bill);
            const isBusy = busyId === bill.id;
            const sourceLabel =
              bill.payment_method === 'CREDIT_CARD'
                ? bill.card_last4
                  ? `${bill.card_name} ••${bill.card_last4}`
                  : bill.card_name || 'Credit Card'
                : bill.bank_name || 'Bank Account';

            return (
              <div
                key={bill.id}
                className={`bg-[#fcfbf8] dark:bg-[#111827] border rounded-2xl p-3.5 sm:p-4 space-y-3 transition-all ${
                  bill.needs_confirmation
                    ? 'border-amber-300 dark:border-amber-700/70'
                    : 'border-[#d9d2c5] dark:border-white/[0.08]'
                } ${bill.is_active !== 1 ? 'opacity-70' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {bill.title}
                      </span>
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${pill.classes}`}>
                        {pill.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{bill.category_name || 'Expense'}</span>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1">
                        {bill.payment_method === 'CREDIT_CARD' ? (
                          <CreditCardIcon className="w-3 h-3" />
                        ) : (
                          <Building2 className="w-3 h-3" />
                        )}
                        <span>{sourceLabel}</span>
                      </span>
                      <span>•</span>
                      <span>
                        Every {ordinalDay(bill.due_day)} (remind {bill.remind_days_before}d prior)
                      </span>
                    </div>

                    {bill.is_paid_this_month && bill.last_paid_date && (
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        Confirmed on {formatDateShort(bill.last_paid_date)}
                        {bill.last_paid_amount !== null &&
                        bill.last_paid_amount !== bill.amount
                          ? ` (${formatINR(bill.last_paid_amount)})`
                          : ''}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-base font-extrabold font-mono-num text-slate-900 dark:text-white">
                      {formatINR(bill.amount)}
                    </div>
                  </div>
                </div>

                {/* Action Bar (44px friendly touch targets) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#d9d2c5]/60 dark:border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-2">
                    {bill.is_active === 1 && !bill.is_paid_this_month && !bill.is_skipped_this_month && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmingBill(bill)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition-all"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Confirm Paid</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePatchAction(
                              bill,
                              'skip',
                              `Skipped "${bill.title}" for this month`
                            )
                          }
                          className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold inline-flex items-center gap-1 hover:bg-[#e4dfd3] dark:hover:bg-slate-700"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          <span>Skip</span>
                        </button>
                      </>
                    )}

                    {bill.is_active === 1 && bill.is_skipped_this_month && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handlePatchAction(
                            bill,
                            'unskip',
                            `Restored "${bill.title}" for this month`
                          )
                        }
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#ede9df] dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Unskip Month</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1 ml-auto">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handlePatchAction(
                          bill,
                          'toggle_active',
                          bill.is_active === 1 ? `Paused "${bill.title}"` : `Resumed "${bill.title}"`
                        )
                      }
                      title={bill.is_active === 1 ? 'Pause reminders' : 'Resume reminders'}
                      aria-label={bill.is_active === 1 ? 'Pause' : 'Resume'}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-[#ede9df] dark:hover:bg-slate-800"
                    >
                      {bill.is_active === 1 ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditModal(bill)}
                      title="Edit bill"
                      aria-label="Edit bill"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-[#ede9df] dark:hover:bg-slate-800"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteBill(bill)}
                      title="Delete bill"
                      aria-label="Delete bill"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-[#ede9df] dark:hover:bg-slate-800"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Recurring Bill Sheet */}
      {formOpen && (
        <BottomSheetModal
          onClose={() => setFormOpen(false)}
          maxWidthClass="sm:max-w-md"
          panelClassName="p-5 pt-2 sm:pt-5 space-y-4"
          ariaLabel={editingBill ? 'Edit Recurring Payment' : 'Add Recurring Payment'}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
              {editingBill ? 'Edit Recurring Payment' : 'New Recurring Payment'}
            </h4>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSaveBill} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Bill / Subscription Name
              </label>
              <input
                type="text"
                required
                placeholder="e.g. House Rent, Netflix, Broadband"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Amount (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-bold font-mono-num bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Due Day (1–31)
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-bold font-mono-num bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <AppSelect
              label="Category"
              title="Select Category"
              value={categoryId}
              onChange={setCategoryId}
              searchable={categories.length > 6}
              options={categories.map((c) => ({
                value: String(c.id),
                label: c.name,
              }))}
            />

            {creditCards.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('BANK')}
                  className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    paymentMethod === 'BANK'
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Bank Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('CREDIT_CARD')}
                  className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    paymentMethod === 'CREDIT_CARD'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                      : 'border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <CreditCardIcon className="w-3.5 h-3.5" />
                  <span>Credit Card</span>
                </button>
              </div>
            )}

            {paymentMethod === 'BANK' ? (
              <AppSelect
                label="Payment Account"
                title="Select Bank Account"
                value={bankAccountId}
                onChange={setBankAccountId}
                options={bankAccounts.map((b) => ({
                  value: String(b.id),
                  label: b.nickname ? `${b.bank_name} (${b.nickname})` : b.bank_name,
                  hint: formatINR(b.current_balance),
                }))}
              />
            ) : (
              <AppSelect
                label="Payment Card"
                title="Select Credit Card"
                value={creditCardId}
                onChange={setCreditCardId}
                options={creditCards.map((c) => ({
                  value: String(c.id),
                  label: c.last4 ? `${c.card_name} ••${c.last4}` : c.card_name,
                }))}
              />
            )}

            <AppSelect
              label="Reminder Timing"
              title="Reminder Timing"
              value={remindDaysBefore}
              onChange={setRemindDaysBefore}
              options={REMIND_OPTIONS}
            />

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Auto-debit mandate or customer ID"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-xs bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-xl inline-flex items-center gap-1.5"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{editingBill ? 'Save Changes' : 'Save Recurring Bill'}</span>
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Paid Confirmation Sheet */}
      {confirmingBill && (
        <ConfirmRecurringBillSheet
          bill={confirmingBill}
          bankAccounts={bankAccounts}
          creditCards={creditCards}
          onClose={() => setConfirmingBill(null)}
          onSuccess={onRefresh}
        />
      )}
    </div>
  );
};
