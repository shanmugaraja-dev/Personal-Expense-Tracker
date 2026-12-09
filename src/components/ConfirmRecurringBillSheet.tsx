import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Building2,
  CreditCard as CreditCardIcon,
  CalendarClock,
  SkipForward,
  X,
  Loader2,
  Receipt,
} from 'lucide-react';
import type { BankAccount, CreditCard, RecurringBill } from '../types';
import { apiFetch, formatDateShort, formatINR, todayISO } from '../lib/format';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';
import { AppSelect } from './AppSelect';
import { useFeedback } from './AppFeedback';

interface ConfirmRecurringBillSheetProps {
  bill: RecurringBill;
  bankAccounts: BankAccount[];
  creditCards: CreditCard[];
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

function formatDueBadge(bill: RecurringBill): { text: string; toneClass: string } {
  if (bill.status === 'OVERDUE') {
    const d = Math.abs(bill.days_until_due);
    return {
      text: `Overdue ${d} ${d === 1 ? 'day' : 'days'}`,
      toneClass: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    };
  }
  if (bill.status === 'DUE_TODAY') {
    return {
      text: 'Due today',
      toneClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    };
  }
  if (bill.days_until_due > 0) {
    return {
      text: `Due in ${bill.days_until_due} ${bill.days_until_due === 1 ? 'day' : 'days'}`,
      toneClass: 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    };
  }
  return {
    text: formatDateShort(bill.due_date_this_month),
    toneClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  };
}

export const ConfirmRecurringBillSheet: React.FC<ConfirmRecurringBillSheetProps> = ({
  bill,
  bankAccounts,
  creditCards,
  onClose,
  onSuccess,
}) => {
  const { showToast } = useFeedback();
  const [amountInput, setAmountInput] = useState(String(bill.amount));
  const [paidDate, setPaidDate] = useState(() => todayISO());
  const [paymentMethod, setPaymentMethod] = useState<'BANK' | 'CREDIT_CARD'>(
    bill.payment_method === 'CREDIT_CARD' && creditCards.length > 0 ? 'CREDIT_CARD' : 'BANK'
  );
  const [bankAccountId, setBankAccountId] = useState<string>(() =>
    String(bill.bank_account_id || bankAccounts[0]?.id || '')
  );
  const [creditCardId, setCreditCardId] = useState<string>(() =>
    String(bill.credit_card_id || creditCards[0]?.id || '')
  );
  const [recordExpense, setRecordExpense] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAmountInput(String(bill.amount));
    setPaidDate(todayISO());
    setPaymentMethod(
      bill.payment_method === 'CREDIT_CARD' && creditCards.length > 0 ? 'CREDIT_CARD' : 'BANK'
    );
    setBankAccountId(String(bill.bank_account_id || bankAccounts[0]?.id || ''));
    setCreditCardId(String(bill.credit_card_id || creditCards[0]?.id || ''));
    setRecordExpense(true);
    setError(null);
  }, [bill, bankAccounts, creditCards]);

  const badge = formatDueBadge(bill);

  const handleConfirmPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }
    if (recordExpense) {
      if (paymentMethod === 'BANK' && !bankAccountId) {
        setError('Please select a bank account.');
        return;
      }
      if (paymentMethod === 'CREDIT_CARD' && !creditCardId) {
        setError('Please select a credit card.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ success: boolean; message: string }>(
        `/api/recurring-bills/${bill.id}/pay`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount: amt,
            paid_date: paidDate,
            payment_method: paymentMethod,
            bank_account_id: paymentMethod === 'BANK' ? Number(bankAccountId) : null,
            credit_card_id: paymentMethod === 'CREDIT_CARD' ? Number(creditCardId) : null,
            record_expense: recordExpense,
          }),
        }
      );
      hapticSuccess();
      showToast(res.message || `Confirmed ${bill.title}`);
      await onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSkipMonth = async () => {
    setSkipping(true);
    setError(null);
    try {
      await apiFetch(`/api/recurring-bills/${bill.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'skip' }),
      });
      showToast(`Skipped "${bill.title}" for this month`);
      await onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to skip this month.');
    } finally {
      setSkipping(false);
    }
  };

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-md"
      panelClassName="p-5 pt-2 sm:pt-5 space-y-4"
      ariaLabel={`Confirm payment for ${bill.title}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
              {bill.title}
            </h3>
            <span
              className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${badge.toneClass}`}
            >
              {badge.text}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {bill.category_name || 'Expense'} • Due {formatDateShort(bill.due_date_this_month)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close confirmation"
          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <form onSubmit={handleConfirmPaid} className="space-y-3.5">
        {/* Mode Switcher: Log Expense vs Mark Paid Only */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#ede9df] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setRecordExpense(true)}
            className={`min-h-[42px] px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              recordExpense
                ? 'bg-[#fcfbf8] dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Receipt className="w-3.5 h-3.5 shrink-0" />
            <span>Pay &amp; Log Expense</span>
          </button>
          <button
            type="button"
            onClick={() => setRecordExpense(false)}
            className={`min-h-[42px] px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              !recordExpense
                ? 'bg-[#fcfbf8] dark:bg-slate-900 text-indigo-700 dark:text-indigo-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Already Logged</span>
          </button>
        </div>

        {!recordExpense && (
          <p className="text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/60 rounded-xl px-3 py-2">
            Marks this bill as paid for the month without deducting your balance again.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Amount (₹)
            </label>
            <input
              type="number"
              step="any"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm font-bold font-mono-num bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Paid Date
            </label>
            <input
              type="date"
              required
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-xs font-semibold bg-[#ede9df]/60 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {recordExpense && (
          <div className="space-y-2.5">
            {creditCards.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('BANK')}
                  className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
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
                  className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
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
                label="Debit From Bank"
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
                label="Charge Credit Card"
                title="Select Credit Card"
                value={creditCardId}
                onChange={setCreditCardId}
                options={creditCards.map((c) => ({
                  value: String(c.id),
                  label: c.last4 ? `${c.card_name} ••${c.last4}` : c.card_name,
                  hint: `${formatINR(c.available_credit)} avail`,
                }))}
              />
            )}
          </div>
        )}

        <div className="pt-2 space-y-2">
          <button
            type="submit"
            disabled={submitting || skipping}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-all"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? 'Confirming...'
                : recordExpense
                ? `Confirm Paid (${formatINR(Number(amountInput) || bill.amount)})`
                : 'Mark Paid for This Month'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleSkipMonth()}
              disabled={submitting || skipping}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#d9d2c5] dark:border-slate-700 bg-[#ede9df]/60 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-[#e4dfd3] dark:hover:bg-slate-800"
            >
              {skipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SkipForward className="w-3.5 h-3.5" />
              )}
              <span>Skip This Month</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting || skipping}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-400 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Remind Later</span>
            </button>
          </div>
        </div>
      </form>
    </BottomSheetModal>
  );
};
