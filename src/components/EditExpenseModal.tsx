import React, { useState } from 'react';
import { X, Calendar, Building2, Tag, FileText, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { BankAccount, CategorySummary, CreditCard, UnifiedTransaction } from '../types';
import { apiFetch, formatINR, roundMoney } from '../lib/format';

interface EditExpenseModalProps {
  expense: UnifiedTransaction;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  categories: CategorySummary[];
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export const EditExpenseModal: React.FC<EditExpenseModalProps> = ({
  expense,
  bankAccounts,
  creditCards = [],
  categories,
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
    const isCard = accountKey.startsWith('card:');
    const parsedId = Number(accountKey.split(':')[1] || 0);
    try {
      await apiFetch(`/api/expenses/${expense.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          expense_date: expenseDate,
          month,
          category_id: categoryId,
          subcategory: subcategory.trim() || undefined,
          payment_method: isCard ? 'CREDIT_CARD' : 'BANK',
          bank_account_id: isCard ? null : parsedId,
          credit_card_id: isCard ? parsedId : null,
          amount: roundMoney(num),
          description: description.trim(),
          notes: notes.trim(),
        }),
      });
      await onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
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
          {/* Amount Input */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Amount (₹)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2.5 text-base font-bold text-slate-400">₹</span>
              <input
                type="number"
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full pl-8 pr-4 py-2 text-lg font-bold font-mono-num bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-2xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Description / Title
            </label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Grocery shopping, Petrol, Electricity bill"
              className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Category & Bank Account Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Paid From Account / Card
              </label>
              <select
                value={accountKey}
                onChange={(e) => setAccountKey(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
              >
                <optgroup label="Bank & Cash Accounts">
                  {bankAccounts.map((b) => (
                    <option key={`bank-${b.id}`} value={`bank:${b.id}`}>
                      {b.bank_name} {b.nickname ? `(${b.nickname})` : ''} - {formatINR(b.current_balance)}
                    </option>
                  ))}
                </optgroup>
                {creditCards.length > 0 && (
                  <optgroup label="Credit Cards">
                    {creditCards.map((c) => (
                      <option key={`card-${c.id}`} value={`card:${c.id}`}>
                        {c.card_name} {c.last4 ? `••${c.last4}` : ''} (Avail: {formatINR(c.available_credit)})
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>

          {/* Date & Subcategory */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Expense Date
              </label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Subcategory (Optional)
              </label>
              <input
                type="text"
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                placeholder="e.g. Vegetables, Fuel, Wifi"
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional details..."
              className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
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
      </div>
    </div>
  );
};
