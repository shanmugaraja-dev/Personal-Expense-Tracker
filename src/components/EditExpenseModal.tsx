import React, { useState } from 'react';
import { X, Calendar, Building2, Tag, FileText, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AppSelect, type AppSelectGroup } from './AppSelect';
import type {
  BankAccount,
  CategorySummary,
  CreditCard,
  ExpenseSplitInput,
  ExpenseTracker,
  SplitMode,
  UnifiedTransaction,
} from '../types';
import { apiFetch, formatINR, roundMoney } from '../lib/format';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';
import { SplitExpenseBuilder } from './SplitExpenseBuilder';

interface EditExpenseModalProps {
  expense: UnifiedTransaction;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  categories: CategorySummary[];
  trackers?: ExpenseTracker[];
  splitContacts?: string[];
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export const EditExpenseModal: React.FC<EditExpenseModalProps> = ({
  expense,
  bankAccounts,
  creditCards = [],
  categories,
  trackers = [],
  splitContacts = [],
  onClose,
  onSuccess,
}) => {
  const [expenseDate, setExpenseDate] = useState(expense.date);
  const [month, setMonth] = useState(expense.month);
  const [amount, setAmount] = useState(String(expense.amount));
  const [categoryId, setCategoryId] = useState<number>(expense.category_id || categories[0]?.id || 1);
  const [accountKey, setAccountKey] = useState<string>(() =>
    expense.credit_card_id
      ? `card:${expense.credit_card_id}`
      : `bank:${expense.bank_account_id || bankAccounts[0]?.id || 1}`
  );
  const [description, setDescription] = useState(expense.description || '');
  const [subcategory, setSubcategory] = useState(expense.subcategory || '');
  const [notes, setNotes] = useState(expense.notes || '');
  const [trackerId, setTrackerId] = useState<number | null>(expense.tracker_id ?? null);
  const [splitMode, setSplitMode] = useState<SplitMode>(expense.split_mode || 'NONE');
  const [personalAmount, setPersonalAmount] = useState<number>(
    expense.personal_amount ?? expense.amount
  );
  const [splits, setSplits] = useState<ExpenseSplitInput[]>(() =>
    (expense.splits || []).map((s) => ({
      person_name: s.person_name,
      split_amount: s.split_amount,
      notes: s.notes,
    }))
  );
  const hasSettledSplits = Boolean(
    (expense.splits || []).some((s) => (s.settled_amount || 0) > 0)
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDateChange = (val: string) => {
    setExpenseDate(val);
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      setMonth(val.slice(0, 7));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }
    if (!description.trim()) {
      setError('Description is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const isFriendPaid = splitMode === 'FRIEND_PAID';
    const isCard = !isFriendPaid && accountKey.startsWith('card:');
    const parsedId = Number(accountKey.split(':')[1] || 0);
    const totalAmt = roundMoney(num);
    const effectivePersonal =
      splitMode === 'NONE' || splitMode === 'FRIEND_PAID'
        ? totalAmt
        : splitMode === 'FOR_OTHERS'
        ? 0
        : personalAmount;
    try {
      await apiFetch(`/api/expenses/${expense.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          expense_date: expenseDate,
          month,
          category_id: categoryId,
          subcategory: subcategory.trim() || undefined,
          tracker_id: trackerId,
          payment_method: isFriendPaid ? 'FRIEND_PAID' : isCard ? 'CREDIT_CARD' : 'BANK',
          bank_account_id: isFriendPaid || isCard ? null : parsedId,
          credit_card_id: !isFriendPaid && isCard ? parsedId : null,
          amount: totalAmt,
          ...(hasSettledSplits
            ? {}
            : {
                personal_amount: effectivePersonal,
                split_mode: splitMode,
                splits: splitMode === 'NONE' ? [] : splits,
              }),
          description: description.trim(),
          notes: notes.trim(),
        }),
      });
      hapticSuccess();
      await onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-lg"
      maxHeightClass="max-h-[92dvh]"
      panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
      ariaLabel="Edit Expense"
    >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 font-mono-num">
              {expense.tx_code}
            </span>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Edit Expense
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Minimal Hero Amount & Date */}
          <div className="pt-1 pb-2 text-center space-y-2 border-b border-[#d9d2c5]/60 dark:border-slate-800">
            <div className="inline-flex items-center justify-center">
              <span className="text-3xl font-bold text-rose-500 mr-1.5 select-none">₹</span>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
                className="w-44 text-center text-4xl font-black text-slate-900 dark:text-white bg-transparent outline-none font-mono-num tabular-nums tracking-tight"
              />
            </div>
            <div className="flex items-center justify-center">
              <label className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <Calendar className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <input
                  type="date"
                  required
                  value={expenseDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="bg-transparent outline-none font-mono-num text-xs cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              What was this for?
            </label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., Swiggy, Metro, Groceries"
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>

          {/* Category & Account Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <AppSelect
                title="Select Category"
                value={String(categoryId)}
                onChange={(val) => setCategoryId(Number(val))}
                options={categories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                }))}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Paid From
              </label>
              {splitMode === 'FRIEND_PAID' ? (
                <div className="px-3 py-2 text-xs rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200">
                  Paid by {splits[0]?.person_name || 'Friend'}
                </div>
              ) : (
                <AppSelect
                  title="Paid From"
                  value={accountKey}
                  onChange={(val) => setAccountKey(val)}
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
                      ...(creditCards.length > 0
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
              )}
            </div>
          </div>

          {trackers.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Collection (Optional)
              </label>
              <AppSelect
                title="Collection"
                value={trackerId ? String(trackerId) : ''}
                onChange={(val) => setTrackerId(val ? Number(val) : null)}
                options={[
                  { value: '', label: 'None' },
                  ...trackers.map((t) => ({
                    value: String(t.id),
                    label: t.name,
                    hint: t.status !== 'active' ? t.status : undefined,
                  })),
                ]}
              />
            </div>
          )}

          <SplitExpenseBuilder
            totalAmount={roundMoney(Number(amount) || 0)}
            splitMode={splitMode}
            splits={splits}
            contacts={splitContacts}
            hasSettledSplits={hasSettledSplits}
            onChange={({ splitMode: nextMode, personalAmount: nextPers, splits: nextSplits }) => {
              setSplitMode(nextMode);
              setPersonalAmount(nextPers);
              setSplits(nextSplits);
            }}
            onApplyShareAmount={(amt) => setAmount(String(amt))}
          />

          {/* Subcategory & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Subcategory (Optional)
              </label>
              <input
                type="text"
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                placeholder="e.g., Dinner, Fuel"
                className="w-full px-3 py-2 text-xs bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Additional details..."
                className="w-full px-3 py-2 text-xs bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#d9d2c5]/60 dark:border-slate-800/80">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-[#ede9df] dark:hover:bg-slate-800 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-95 rounded-xl transition-all shadow-xs"
            >
              {submitting ? 'Updating...' : 'Save Changes'}
            </button>
          </div>
        </form>
    </BottomSheetModal>
  );
};
